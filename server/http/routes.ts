// REST API: the signed-in player's data and the leaderboards.
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AVATAR_STYLES, USERNAME_RE } from '#shared/game.ts';
import type { ClientConfig, MeResponse } from '#shared/api.ts';
import { users } from '../db/schema.ts';
import { leaderboard, recentMatches } from '../services/queries.ts';
import { getStats, isUniqueViolation, toSessionUser } from '../services/users.ts';
import { currentUser, type AppContext } from './context.ts';
import { apiError } from './security.ts';

const VERSION = '0.2.0';

const patchMeBody = z
  .object({
    username: z.string().trim().regex(USERNAME_RE, 'Use 3–20 letters, numbers or underscores.').optional(),
    avatar: z
      .object({
        hue: z.number().int().min(0).max(359),
        style: z.number().int().min(0).max(AVATAR_STYLES - 1),
      })
      .optional(),
    showOnLeaderboard: z.boolean().optional(),
  })
  .strict();

const leaderboardQuery = z.object({
  board: z.enum(['wins', 'duration']).default('wins'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function registerApiRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/health', async () => ({ ok: true, version: VERSION }));

  app.get('/api/config', async (): Promise<ClientConfig> => ({ iceServers: ctx.config.iceServers, version: VERSION }));

  app.get('/api/me', async (req, reply) => {
    const user = await currentUser(ctx, req);
    if (!user) return apiError(reply, 401, 'unauthorized', 'Not signed in.');
    const [stats, recent] = await Promise.all([getStats(ctx.db, user.id), recentMatches(ctx.db, user.id, 10)]);
    const body: MeResponse = { user: toSessionUser(user), stats, recentMatches: recent };
    return body;
  });

  app.patch('/api/me', async (req, reply) => {
    const user = await currentUser(ctx, req);
    if (!user) return apiError(reply, 401, 'unauthorized', 'Not signed in.');
    const parsed = patchMeBody.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return apiError(reply, 400, 'invalid', issue?.message ?? 'Invalid profile update.', String(issue?.path[0] ?? ''));
    }
    const p = parsed.data;
    const set: Partial<typeof users.$inferInsert> = {};
    if (p.username !== undefined) {
      set.username = p.username;
      set.usernameLower = p.username.toLowerCase();
    }
    if (p.avatar) {
      set.avatarHue = p.avatar.hue;
      set.avatarStyle = p.avatar.style;
    }
    if (p.showOnLeaderboard !== undefined) set.showOnLeaderboard = p.showOnLeaderboard;
    if (Object.keys(set).length === 0) return { user: toSessionUser(user) };
    try {
      const [updated] = await ctx.db.update(users).set(set).where(eq(users.id, user.id)).returning();
      return { user: toSessionUser(updated!) };
    } catch (err) {
      if (isUniqueViolation(err)) return apiError(reply, 409, 'username-taken', 'That username is taken.', 'username');
      throw err;
    }
  });

  app.delete('/api/me', async (req, reply) => {
    const user = await currentUser(ctx, req);
    if (!user) return apiError(reply, 401, 'unauthorized', 'Not signed in.');
    ctx.realtime.matchmaker.leave(user.id);
    ctx.realtime.rooms.leave(user.id);
    ctx.realtime.disconnectUser(user.id);
    // Cascades to sessions, stats and match participations.
    await ctx.db.delete(users).where(eq(users.id, user.id));
    ctx.sessions.clearCookie(reply);
    return { ok: true };
  });

  app.get('/api/leaderboard', async (req, reply) => {
    const parsed = leaderboardQuery.safeParse(req.query);
    if (!parsed.success) return apiError(reply, 400, 'invalid', 'Unknown leaderboard.');
    const viewer = await currentUser(ctx, req);
    return leaderboard(ctx.db, { ...parsed.data, viewerId: viewer?.id ?? null });
  });
}
