// Match results: the pure outcome computation (stats) and its persistence in a
// single transaction.
import { and, eq, inArray } from 'drizzle-orm';
import type { Avatar, EndReason, MatchResult, Outcome, RoomKind } from '#shared/game.ts';
import type { PlayerStats } from '#shared/api.ts';
import type { DB } from '../db/client.ts';
import { matches, matchParticipants, playerStats, rooms, users } from '../db/schema.ts';

export interface MatchEndPlayer {
  userId: string;
  username: string;
  avatar: Avatar;
  blinkAtMs: number | null;
  blinkConfidence: number | null;
}

export interface MatchEndInput {
  matchId: string;
  roomId: string;
  roomCode: string;
  roomCreatedBy: string;
  kind: RoomKind;
  endReason: EndReason;
  winnerId: string | null;
  loserId: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  players: MatchEndPlayer[];
}

export interface PlayerUpdate {
  outcome: Outcome;
  stareMs: number | null;
  stats: PlayerStats;
  personalBest: boolean;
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

/** End reasons where the match was decided by eyes, so the stare time is credited to both players. */
const STARE_REASONS: ReadonlySet<EndReason> = new Set(['blink', 'double-blink', 'time-limit']);

export function computeMatchResult(
  input: MatchEndInput,
  current: ReadonlyMap<string, PlayerStats>,
  persisted: boolean,
): { result: MatchResult; updates: Map<string, PlayerUpdate> } {
  const updates = new Map<string, PlayerUpdate>();

  for (const p of input.players) {
    const stats: PlayerStats = { ...(current.get(p.userId) ?? EMPTY_STATS) };
    const outcome: Outcome = input.winnerId === null ? 'draw' : input.winnerId === p.userId ? 'win' : 'loss';
    const stareMs = STARE_REASONS.has(input.endReason)
      ? Math.max(0, Math.round(p.blinkAtMs ?? input.durationMs))
      : outcome === 'win'
        ? Math.max(0, Math.round(input.durationMs))
        : null;
    const personalBest = stareMs !== null && stareMs > 0 && stareMs > stats.bestDurationMs;

    stats.matches += 1;
    if (outcome === 'win') {
      stats.wins += 1;
      stats.currentStreak += 1;
    } else if (outcome === 'loss') {
      stats.losses += 1;
      stats.currentStreak = 0;
    } else {
      stats.draws += 1;
    }
    stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
    if (stareMs !== null) {
      stats.bestDurationMs = Math.max(stats.bestDurationMs, stareMs);
      stats.totalStareMs += stareMs;
    }
    updates.set(p.userId, { outcome, stareMs, stats, personalBest });
  }

  const result: MatchResult = {
    matchId: input.matchId,
    roomCode: input.roomCode,
    kind: input.kind,
    endReason: input.endReason,
    winnerId: input.winnerId,
    loserId: input.loserId,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    endedAt: input.endedAt,
    persisted,
    players: input.players.map((p) => {
      const u = updates.get(p.userId)!;
      return {
        userId: p.userId,
        username: p.username,
        avatar: p.avatar,
        outcome: u.outcome,
        personalBest: persisted && u.personalBest,
        blinkAtMs: p.blinkAtMs === null ? null : Math.round(p.blinkAtMs),
      };
    }),
  };
  return { result, updates };
}

/** Saves a finished match and applies both players' stats atomically. */
export async function persistMatchResult(db: DB, input: MatchEndInput): Promise<MatchResult> {
  return db.transaction(async (tx) => {
    const ids = input.players.map((p) => p.userId);

    const userRows = await tx.select({ id: users.id }).from(users).where(inArray(users.id, ids)).for('update');
    const statRows = await tx.select().from(playerStats).where(inArray(playerStats.userId, ids)).for('update');

    const current = new Map<string, PlayerStats>();
    for (const id of ids) {
      if (!userRows.some((r) => r.id === id)) continue; // account deleted mid-match: still recorded for the other player
      const s = statRows.find((r) => r.userId === id);
      current.set(id, {
        wins: s?.wins ?? 0,
        losses: s?.losses ?? 0,
        draws: s?.draws ?? 0,
        matches: s?.matches ?? 0,
        currentStreak: s?.currentStreak ?? 0,
        bestStreak: s?.bestStreak ?? 0,
        bestDurationMs: s?.bestDurationMs ?? 0,
        totalStareMs: s?.totalStareMs ?? 0,
      });
    }

    const { result, updates } = computeMatchResult(input, current, true);
    const present = input.players.filter((p) => current.has(p.userId));

    await tx
      .insert(rooms)
      .values({
        id: input.roomId,
        code: input.roomCode,
        kind: input.kind,
        createdBy: current.has(input.roomCreatedBy) ? input.roomCreatedBy : null,
      })
      .onConflictDoNothing();

    await tx.insert(matches).values({
      id: input.matchId,
      roomId: input.roomId,
      kind: input.kind,
      endReason: input.endReason,
      winnerId: input.winnerId && current.has(input.winnerId) ? input.winnerId : null,
      durationMs: result.durationMs,
      startedAt: new Date(input.startedAt),
      endedAt: new Date(input.endedAt),
    });

    for (const p of present) {
      const u = updates.get(p.userId)!;
      await tx.insert(matchParticipants).values({
        matchId: input.matchId,
        userId: p.userId,
        outcome: u.outcome,
        blinkAtMs: p.blinkAtMs === null ? null : Math.round(p.blinkAtMs),
        stareMs: u.stareMs,
        blinkConfidence: p.blinkConfidence === null ? null : Math.round(p.blinkConfidence * 100),
      });
      await tx
        .insert(playerStats)
        .values({ userId: p.userId, ...u.stats, updatedAt: new Date() })
        .onConflictDoUpdate({ target: playerStats.userId, set: { ...u.stats, updatedAt: new Date() } });
    }
    return result;
  });
}

export async function markRoomCreated(db: DB, room: { id: string; code: string; kind: RoomKind; createdBy: string }) {
  await db.insert(rooms).values(room).onConflictDoNothing();
}

export async function markRoomClosed(db: DB, roomId: string) {
  await db.update(rooms).set({ closedAt: new Date() }).where(and(eq(rooms.id, roomId)));
}
