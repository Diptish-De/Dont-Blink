// Builds the Fastify application: players (in memory), REST API, WebSocket
// gateway and (in production) the static web app. Nothing is stored on disk.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { Config } from './config.ts';
import { registerApiRoutes } from './http/routes.ts';
import { csrfGuard, makeOriginCheck } from './http/security.ts';
import { parseCookies, PLAYER_COOKIE, PlayerRegistry } from './players.ts';
import { Realtime } from './realtime/gateway.ts';

export interface App {
  app: FastifyInstance;
  realtime: Realtime;
  players: PlayerRegistry;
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
  const players = new PlayerRegistry();
  const isAllowedOrigin = makeOriginCheck(config.appOrigin);

  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.isProd ? 'info' : 'warn' },
    bodyLimit: 16 * 1024,
    trustProxy: config.isProd,
  });
  const log = (msg: string, data?: Record<string, unknown>) => app.log.info(data ?? {}, msg);

  const realtime = new Realtime({
    loadProfile: async (userId) => {
      const p = players.get(userId);
      return p ? { userId: p.id, username: p.username, avatar: p.avatar } : null;
    },
    log,
  });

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

  registerApiRoutes(app, { config, players });

  realtime.register(app, async (cookieHeader, origin, host) => {
    if (!isAllowedOrigin(origin, host)) return null;
    return players.fromToken(parseCookies(cookieHeader)[PLAYER_COOKIE]);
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

  // Forget long-idle players so memory stays flat on a long-running server.
  const sweep = setInterval(() => {
    players.sweep((id) => realtime.isOnline(id) || !!realtime.rooms.roomOf(id) || realtime.matchmaker.isQueued(id));
  }, 10 * 60_000);
  sweep.unref();

  return {
    app,
    realtime,
    players,
    close: async () => {
      clearInterval(sweep);
      realtime.shutdown();
      await app.close();
    },
  };
}
