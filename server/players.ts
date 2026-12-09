// Players exist only in server memory: a typed name, a generated avatar and a
// random token in a cookie that lets a refresh (or a dropped connection) pick
// up the same seat. Nothing is written to disk. A player is forgotten after a
// long idle spell, and everyone is forgotten when the server restarts.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { AVATAR_STYLES, type Avatar, type SessionUser } from '#shared/game.ts';

export const PLAYER_COOKIE = 'so_pid';
/** How long the browser keeps the cookie. The name itself is also remembered client-side. */
export const PLAYER_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60;
/** Idle players (no socket, no room) are dropped after this long. */
const FORGET_AFTER_MS = 12 * 60 * 60_000;

interface PlayerRecord {
  user: SessionUser;
  lastSeen: number;
}

export function randomAvatar(): Avatar {
  return { hue: randomInt(360), style: randomInt(AVATAR_STYLES) };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // ignore malformed values
    }
  }
  return out;
}

export class PlayerRegistry {
  private readonly byToken = new Map<string, PlayerRecord>();
  private readonly byId = new Map<string, PlayerRecord>();

  get size(): number {
    return this.byId.size;
  }

  create(username: string, avatar: Avatar = randomAvatar()): { user: SessionUser; token: string } {
    const token = randomBytes(24).toString('base64url');
    const record: PlayerRecord = { user: { id: randomUUID(), username, avatar }, lastSeen: Date.now() };
    this.byToken.set(token, record);
    this.byId.set(record.user.id, record);
    return { user: record.user, token };
  }

  /** The player behind a cookie token, or null if unknown (never issued, forgotten, or the server restarted). */
  fromToken(token: string | undefined): SessionUser | null {
    if (!token || token.length > 64) return null;
    const record = this.byToken.get(token);
    if (!record) return null;
    record.lastSeen = Date.now();
    return record.user;
  }

  get(id: string): SessionUser | null {
    return this.byId.get(id)?.user ?? null;
  }

  /** Changes take effect from the next room; a room already joined keeps the old name. */
  update(id: string, changes: { username?: string; avatar?: Avatar }): SessionUser | null {
    const record = this.byId.get(id);
    if (!record) return null;
    record.user = { ...record.user, ...changes };
    record.lastSeen = Date.now();
    return record.user;
  }

  /** Forgets idle players. `inUse` protects anyone still connected or seated. */
  sweep(inUse: (id: string) => boolean, now = Date.now()): number {
    let removed = 0;
    for (const [token, record] of this.byToken) {
      if (now - record.lastSeen < FORGET_AFTER_MS || inUse(record.user.id)) continue;
      this.byToken.delete(token);
      this.byId.delete(record.user.id);
      removed++;
    }
    return removed;
  }
}
