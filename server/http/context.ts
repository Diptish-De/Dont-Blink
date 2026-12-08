import type { FastifyRequest } from 'fastify';
import type { Config } from '../config.ts';
import type { DB } from '../db/client.ts';
import type { SessionStore, UserRow } from '../auth/sessions.ts';
import type { Realtime } from '../realtime/gateway.ts';

export interface AppContext {
  config: Config;
  db: DB;
  sessions: SessionStore;
  realtime: Realtime;
  isAllowedOrigin: (origin: string | undefined, host: string | undefined) => boolean;
}

/** Resolves (and caches per request) the signed-in user. */
export async function currentUser(ctx: AppContext, req: FastifyRequest): Promise<UserRow | null> {
  const cache = req as unknown as { _user?: UserRow | null };
  if (cache._user !== undefined) return cache._user;
  cache._user = await ctx.sessions.resolve(ctx.sessions.tokenFrom(req));
  return cache._user;
}

export function clientIp(req: FastifyRequest): string {
  return req.ip;
}
