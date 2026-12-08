// Request hardening: origin checks for state-changing requests and a small
// in-memory fixed-window rate limiter (single-instance deployments).
import type { FastifyReply, FastifyRequest } from 'fastify';

export function makeOriginCheck(appOrigin: string) {
  return function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
    if (!origin) return true;
    if (origin === appOrigin) return true;
    try {
      return !!host && new URL(origin).host === host;
    } catch {
      return false;
    }
  };
}

/**
 * Rejects cross-site state-changing requests. SameSite=Lax cookies already stop
 * most CSRF; this adds an explicit Origin / Fetch-Metadata check.
 */
export function csrfGuard(isAllowedOrigin: (origin: string | undefined, host: string | undefined) => boolean) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    const allowed = origin ? isAllowedOrigin(origin, req.headers.host) : site !== 'cross-site';
    if (!allowed) {
      await reply.code(403).send({ error: { code: 'forbidden', message: 'Cross-site request blocked.' } });
    }
  };
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** Returns true if the action is allowed. */
  take(key: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) this.prune(now);
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  private prune(now: number) {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }
}

export function apiError(reply: FastifyReply, status: number, code: string, message: string, field?: string) {
  return reply.code(status).send({ error: { code, message, ...(field ? { field } : {}) } });
}
