// Builds the Fastify application: database, sessions, REST API, WebSocket
// gateway and (in production) the static web app.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { MatchResult } from '#shared/game.ts';
import type { Config } from './config.ts';
import { openDatabase, type Database } from './db/client.ts';
import { parseCookies, SESSION_COOKIE, SessionStore } from './auth/sessions.ts';
import { registerAuthRoutes } from './auth/routes.ts';
import { registerApiRoutes } from './http/routes.ts';
import { csrfGuard, makeOriginCheck } from './http/security.ts';
import type { AppContext } from './http/context.ts';
import { Realtime } from './realtime/gateway.ts';
import { computeMatchResult, markRoomClosed, markRoomCreated, persistMatchResult, type MatchEndInput } from './services/results.ts';
import { getUserById, toSessionUser, touchLastSeen } from './services/users.ts';

export interface App {
  app: FastifyInstance;
  realtime: Realtime;
  database: Database;
  close: () => Promise<void>;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export async function buildApp(config: Config, opts: { logger?: boolean } = {}): Promise<App> {
  const database = await openDatabase({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
  const { db } = database;
  const sessions = new SessionStore(db, config.isProd);
  const isAllowedOrigin = makeOriginCheck(config.appOrigin);

  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.isProd ? 'info' : 'warn' },
    bodyLimit: 16 * 1024,
    trustProxy: config.isProd,
  });
  const log = (msg: string, data?: Record<string, unknown>) => app.log.info(data ?? {}, msg);

  const finishMatch = async (input: MatchEndInput): Promise<MatchResult> => {
    try {
      return await persistMatchResult(db, input);
    } catch (err) {
      app.log.error({ err, matchId: input.matchId }, 'failed to persist match result');
      return computeMatchResult(input, new Map(), false).result;
    }
  };

  const realtime = new Realtime({
    loadProfile: async (userId) => {
      const u = await getUserById(db, userId);
      if (!u) return null;
      void touchLastSeen(db, userId).catch(() => {});
      return {
        userId: u.id,
        username: u.username,
        avatar: { hue: u.avatarHue, style: u.avatarStyle },
        isGuest: u.isGuest,
      };
    },
    finishMatch,
    onRoomCreated: (room) =>
      void markRoomCreated(db, { id: room.id, code: room.code, kind: room.kind, createdBy: room.createdBy }).catch((err) =>
        app.log.warn({ err }, 'room insert failed'),
      ),
    onRoomClosed: (room) => void markRoomClosed(db, room.id).catch((err) => app.log.warn({ err }, 'room close failed')),
    log,
  });

  const ctx: AppContext = { config, db, sessions, realtime, isAllowedOrigin };

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.addHook('onRequest', csrfGuard(isAllowedOrigin));
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    if (config.isProd && !req.url.startsWith('/api/')) reply.header('Content-Security-Policy', CSP);
    return payload;
  });

  registerAuthRoutes(app, ctx);
  registerApiRoutes(app, ctx);

  realtime.register(app, async (cookieHeader, origin, host) => {
    if (!isAllowedOrigin(origin, host)) return null;
    const user = await sessions.resolve(parseCookies(cookieHeader)[SESSION_COOKIE]);
    return user ? toSessionUser(user) : null;
  });

  // Production: serve the built single-page app with an index.html fallback.
  const indexHtml = join(config.webDist, 'index.html');
  if (existsSync(indexHtml)) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      wildcard: false,
      setHeaders(res, path) {
        if (/[\/]assets[\/]/.test(path)) {
          (res as unknown as import('node:http').ServerResponse).setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/ws')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: { code: 'not-found', message: 'Not found.' } });
    });
  }

  const purge = setInterval(() => void sessions.purgeExpired().catch(() => {}), 6 * 60 * 60_000);
  purge.unref();

  return {
    app,
    realtime,
    database,
    close: async () => {
      clearInterval(purge);
      realtime.shutdown();
      await app.close();
      await database.close();
    },
  };
}
