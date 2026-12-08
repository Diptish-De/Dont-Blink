import { describe, expect, it } from 'vitest';
import { normalizeRoomCode, ROOM_CODE_RE } from '#shared/game.ts';
import type { PlayerStats } from '#shared/api.ts';
import { generateGuestName } from '#shared/names.ts';
import { computeMatchResult, type MatchEndInput } from '../server/services/results.ts';

const baseInput = (over: Partial<MatchEndInput> = {}): MatchEndInput => ({
  matchId: 'm1',
  roomId: 'r1',
  roomCode: 'ABC234',
  roomCreatedBy: 'a',
  kind: 'quick',
  endReason: 'blink',
  winnerId: 'a',
  loserId: 'b',
  startedAt: 1_000,
  endedAt: 13_000,
  durationMs: 12_000,
  players: [
    { userId: 'a', username: 'A', avatar: { hue: 0, style: 0 }, blinkAtMs: null, blinkConfidence: null },
    { userId: 'b', username: 'B', avatar: { hue: 0, style: 0 }, blinkAtMs: 12_000, blinkConfidence: 0.9 },
  ],
  ...over,
});

const stats = (over: Partial<PlayerStats> = {}): PlayerStats => ({
  wins: 0,
  losses: 0,
  draws: 0,
  matches: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestDurationMs: 0,
  totalStareMs: 0,
  ...over,
});

describe('room codes and names', () => {
  it('normalises user-typed codes', () => {
    expect(normalizeRoomCode(' abc-234 ')).toBe('ABC234');
    expect(ROOM_CODE_RE.test('ABC234')).toBe(true);
    expect(ROOM_CODE_RE.test('ABC10I')).toBe(false); // ambiguous characters excluded
  });
  it('generates valid guest usernames', () => {
    for (let i = 0; i < 50; i++) expect(generateGuestName()).toMatch(/^[A-Za-z0-9_]{3,20}$/);
  });
});

describe('computeMatchResult', () => {
  it('applies a win and a loss', () => {
    const current = new Map([
      ['a', stats({ wins: 2, matches: 2, currentStreak: 2 })],
      ['b', stats()],
    ]);
    const { result, updates } = computeMatchResult(baseInput(), current, true);
    const a = updates.get('a')!;
    const b = updates.get('b')!;
    expect(a.outcome).toBe('win');
    expect(b.outcome).toBe('loss');
    expect(a.stats).toMatchObject({ wins: 3, matches: 3, currentStreak: 3, bestStreak: 3 });
    expect(b.stats).toMatchObject({ losses: 1, matches: 1, currentStreak: 0 });
    expect(a.stats.bestDurationMs).toBe(12_000);
    expect(b.stats.bestDurationMs).toBe(12_000);
    expect(result.players.find((p) => p.userId === 'a')!.personalBest).toBe(true);
  });

  it('records draws without breaking streaks', () => {
    const current = new Map([['a', stats({ currentStreak: 2, wins: 2, matches: 2 })]]);
    const { updates } = computeMatchResult(
      baseInput({
        endReason: 'double-blink',
        winnerId: null,
        loserId: null,
        players: baseInput().players.map((p) => ({ ...p, blinkAtMs: 8_000 })),
        durationMs: 8_000,
      }),
      current,
      true,
    );
    expect(updates.get('a')!.outcome).toBe('draw');
    expect(updates.get('a')!.stats.currentStreak).toBe(2);
    expect(updates.get('a')!.stats.draws).toBe(1);
  });

  it('does not credit a stare to a player who forfeited', () => {
    const { updates } = computeMatchResult(
      baseInput({ endReason: 'disconnect', players: baseInput().players.map((p) => ({ ...p, blinkAtMs: null })) }),
      new Map(),
      true,
    );
    expect(updates.get('b')!.stareMs).toBeNull();
    expect(updates.get('a')!.stareMs).toBe(12_000);
  });

  it('claims no personal best when the result was not saved', () => {
    const { result } = computeMatchResult(baseInput(), new Map(), false);
    expect(result.persisted).toBe(false);
    for (const p of result.players) expect(p.personalBest).toBe(false);
  });
});
