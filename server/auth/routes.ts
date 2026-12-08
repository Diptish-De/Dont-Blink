// Authentication endpoints: guest play, email sign-up (which can claim a guest
// profile, keeping its stats), email sign-in and sign-out.
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { USERNAME_RE } from '#shared/game.ts';
import { users } from '../db/schema.ts';
import { apiError, RateLimiter } from '../http/security.ts';
import { clientIp, currentUser, type AppContext } from '../http/context.ts';
import { createGuest, getUserByEmail, insertUser, isUniqueViolation, toSessionUser } from '../services/users.ts';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './passwords.ts';

const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email address.');
const password = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, 'That password is too long.');
const username = z.string().trim().regex(USERNAME_RE, 'Use 3–20 letters, numbers or underscores.');

const signupBody = z.object({ username, email, password });
const loginBody = z.object({ email, password: z.string().min(1).max(PASSWORD_MAX) });

// A fixed hash so a login for an unknown email costs the same as a real one.
const DUMMY_HASH_PROMISE = hashPassword('timing-equaliser-not-a-real-password');

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  const guestLimiter = new RateLimiter(20, 10 * 60_000);
  const loginLimiter = new RateLimiter(10, 10 * 60_000);
  const signupLimiter = new RateLimiter(10, 60 * 60_000);

  app.get('/api/session', async (req) => {
    const user = await currentUser(ctx, req);
    return { user: user ? toSessionUser(user) : null };
  });

  app.post('/api/auth/guest', async (req, reply) => {
    const existing = await currentUser(ctx, req);
    if (existing) return { user: toSessionUser(existing) };
    if (!guestLimiter.take(clientIp(req))) {
      return apiError(reply, 429, 'rate-limited', 'Too many new guest profiles from this network. Try again later.');
    }
    const user = await createGuest(ctx.db);
    ctx.sessions.setCookie(reply, await ctx.sessions.create(user.id));
    return { user: toSessionUser(user) };
  });

  app.post('/api/auth/signup', async (req, reply) => {
    const parsed = signupBody.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return apiError(reply, 400, 'invalid', issue?.message ?? 'Invalid sign-up details.', String(issue?.path[0] ?? ''));
    }
    if (!signupLimiter.take(clientIp(req))) {
      return apiError(reply, 429, 'rate-limited', 'Too many sign-ups from this network. Try again later.');
    }
    const { username: name, email: mail, password: pw } = parsed.data;
    const passwordHash = await hashPassword(pw);
    const current = await currentUser(ctx, req);

    try {
      let user;
      if (current?.isGuest) {
        // Claim the guest profile: same user row, so stats and history carry over.
        const [updated] = await ctx.db
          .update(users)
          .set({ username: name, usernameLower: name.toLowerCase(), email: mail, passwordHash, isGuest: false })
          .where(eq(users.id, current.id))
          .returning();
        user = updated!;
      } else {
        user = await insertUser(ctx.db, { username: name, email: mail, passwordHash, isGuest: false });
      }
      // Rotate the session on privilege change.
      await ctx.sessions.destroy(ctx.sessions.tokenFrom(req));
      ctx.sessions.setCookie(reply, await ctx.sessions.create(user.id));
      return { user: toSessionUser(user) };
    } catch (err) {
      if (isUniqueViolation(err)) {
        const byEmail = await getUserByEmail(ctx.db, mail);
        return byEmail
          ? apiError(reply, 409, 'email-taken', 'An account with this email already exists. Sign in instead.', 'email')
          : apiError(reply, 409, 'username-taken', 'That username is taken.', 'username');
      }
      throw err;
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return apiError(reply, 400, 'invalid', 'Enter your email and password.');
    const { email: mail, password: pw } = parsed.data;
    if (!loginLimiter.take(`${clientIp(req)}:${mail}`)) {
      return apiError(reply, 429, 'rate-limited', 'Too many attempts. Wait a few minutes and try again.');
    }
    const user = await getUserByEmail(ctx.db, mail);
    const valid = user?.passwordHash
      ? await verifyPassword(pw, user.passwordHash)
      : (await verifyPassword(pw, await DUMMY_HASH_PROMISE), false);
    if (!user || !valid) return apiError(reply, 401, 'invalid-credentials', 'Email or password is incorrect.');

    await ctx.sessions.destroy(ctx.sessions.tokenFrom(req));
    ctx.sessions.setCookie(reply, await ctx.sessions.create(user.id));
    return { user: toSessionUser(user) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const user = await currentUser(ctx, req);
    await ctx.sessions.destroy(ctx.sessions.tokenFrom(req));
    ctx.sessions.clearCookie(reply);
    if (user) {
      ctx.realtime.matchmaker.leave(user.id);
      ctx.realtime.rooms.leave(user.id);
      ctx.realtime.disconnectUser(user.id);
    }
    return { ok: true };
  });

}
