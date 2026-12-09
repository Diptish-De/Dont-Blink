// REST API: health, client config, and the player's name for this visit.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AVATAR_STYLES, isValidPlayerName, normalizePlayerName } from '#shared/game.ts';
import type { ClientConfig, SessionResponse } from '#shared/api.ts';
import type { Config } from '../config.ts';
import { PLAYER_COOKIE, PLAYER_COOKIE_MAX_AGE_S, type PlayerRegistry } from '../players.ts';
import { apiError, RateLimiter } from './security.ts';

const VERSION = '0.3.0';

const NAME_HINT = 'Use 2–16 letters or numbers.';

const playerBody = z
  .object({
    name: z
      .string()
      .max(64)
      .transform(normalizePlayerName)
      .refine(isValidPlayerName, NAME_HINT),
    avatar: z
      .object({
        hue: z.number().int().min(0).max(359),
        style: z.number().int().min(0).max(AVATAR_STYLES - 1),
      })
      .optional(),
  })
  .strict();

export function registerApiRoutes(app: FastifyInstance, deps: { config: Config; players: PlayerRegistry }) {
  const { config, players } = deps;
  // Generous: a whole group on one Wi-Fi network shares an address.
  const newPlayerLimiter = new RateLimiter(100, 10 * 60_000);

  const current = (req: FastifyRequest) => players.fromToken(req.cookies?.[PLAYER_COOKIE]);
  const setCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(PLAYER_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      path: '/',
      maxAge: PLAYER_COOKIE_MAX_AGE_S,
    });

  app.get('/api/health', async () => ({ ok: true, version: VERSION }));

  app.get('/api/config', async (): Promise<ClientConfig> => ({ iceServers: config.iceServers, version: VERSION }));

  app.get('/api/session', async (req): Promise<SessionResponse> => ({ user: current(req) }));

  /** Sets this browser's name (and optionally avatar), creating the player on first use. */
  app.put('/api/player', async (req, reply) => {
    const parsed = playerBody.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return apiError(reply, 400, 'invalid', issue?.message ?? NAME_HINT, String(issue?.path[0] ?? 'name'));
    }
    const { name, avatar } = parsed.data;
    const existing = current(req);
    if (existing) return { user: players.update(existing.id, { username: name, ...(avatar ? { avatar } : {}) }) };

    if (!newPlayerLimiter.take(req.ip)) {
      return apiError(reply, 429, 'rate-limited', 'Too many new players from this network. Try again in a few minutes.');
    }
    const { user, token } = players.create(name, avatar);
    setCookie(reply, token);
    return { user };
  });
}
