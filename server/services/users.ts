// User accounts: guests, credential accounts and profile data.
import { eq } from 'drizzle-orm';
import { AVATAR_STYLES, type SessionUser } from '#shared/game.ts';
import { generateGuestName } from '#shared/names.ts';
import type { PlayerStats } from '#shared/api.ts';
import type { DB } from '../db/client.ts';
import { playerStats, users } from '../db/schema.ts';
import type { UserRow } from '../auth/sessions.ts';

export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    if (typeof e === 'object' && e !== null && 'code' in e && (e as { code: unknown }).code === '23505') return true;
    e = typeof e === 'object' && e !== null && 'cause' in e ? (e as { cause: unknown }).cause : null;
  }
  return false;
}

export function toSessionUser(u: UserRow): SessionUser {
  return {
    id: u.id,
    username: u.username,
    isGuest: u.isGuest,
    email: u.email,
    avatar: { hue: u.avatarHue, style: u.avatarStyle },
    showOnLeaderboard: u.showOnLeaderboard,
    createdAt: u.createdAt.toISOString(),
  };
}

export function randomAvatar(random: () => number = Math.random) {
  return { avatarHue: Math.floor(random() * 360), avatarStyle: Math.floor(random() * AVATAR_STYLES) };
}

interface NewUser {
  username: string;
  email?: string | null;
  passwordHash?: string | null;
  isGuest: boolean;
}

/** Inserts a user plus their stats row. Throws on username/email conflicts. */
export async function insertUser(db: DB, input: NewUser): Promise<UserRow> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({
        username: input.username,
        usernameLower: input.username.toLowerCase(),
        email: input.email ?? null,
        passwordHash: input.passwordHash ?? null,
        isGuest: input.isGuest,
        ...randomAvatar(),
      })
      .returning();
    if (!row) throw new Error('user insert returned no row');
    await tx.insert(playerStats).values({ userId: row.id });
    return row;
  });
}

export async function createGuest(db: DB): Promise<UserRow> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await insertUser(db, { username: generateGuestName(), isGuest: true });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw new Error('could not allocate a unique guest name');
}

export async function getUserById(db: DB, id: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export async function getUserByUsername(db: DB, username: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.usernameLower, username.toLowerCase())).limit(1);
  return row ?? null;
}

export async function getUserByEmail(db: DB, email: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  return row ?? null;
}

const EMPTY_STATS: PlayerStats = {
  wins: 0,
  losses: 0,
  draws: 0,
  matches: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestDurationMs: 0,
  totalStareMs: 0,
};

export async function getStats(db: DB, userId: string): Promise<PlayerStats> {
  const [row] = await db.select().from(playerStats).where(eq(playerStats.userId, userId)).limit(1);
  if (!row) return { ...EMPTY_STATS };
  return {
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    matches: row.matches,
    currentStreak: row.currentStreak,
    bestStreak: row.bestStreak,
    bestDurationMs: row.bestDurationMs,
    totalStareMs: row.totalStareMs,
  };
}

export async function touchLastSeen(db: DB, userId: string): Promise<void> {
  await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, userId));
}
