import { describe, expect, it } from 'vitest';
import { isValidPlayerName, normalizePlayerName, normalizeRoomCode, ROOM_CODE_RE } from '#shared/game.ts';
import { PlayerRegistry } from '../server/players.ts';
import { buildMatchResult, type MatchEndInput } from '../server/realtime/results.ts';

const baseInput = (over: Partial<MatchEndInput> = {}): MatchEndInput => ({
  matchId: 'm1',
  roomCode: 'ABC234',
  kind: 'quick',
  endReason: 'blink',
  winnerId: 'a',
  loserId: 'b',
  endedAt: 13_000,
  durationMs: 12_000.4,
  players: [
    { userId: 'a', username: 'A', avatar: { hue: 0, style: 0 }, blinkAtMs: null },
    { userId: 'b', username: 'B', avatar: { hue: 0, style: 0 }, blinkAtMs: 11_999.6 },
  ],
  ...over,
});

describe('room codes', () => {
  it('normalises user-typed codes', () => {
    expect(normalizeRoomCode(' abc-234 ')).toBe('ABC234');
    expect(ROOM_CODE_RE.test('ABC234')).toBe(true);
    expect(ROOM_CODE_RE.test('ABC10I')).toBe(false); // ambiguous characters excluded
  });
});

describe('player names', () => {
  it('tidies whitespace and accepts names in any script', () => {
    expect(normalizePlayerName('  Sam \t  K  ')).toBe('Sam K');
    for (const name of ['Sam', 'Sam K', "O'Neil", 'dev_42', 'प्रिया', 'José', '李雷']) expect(isValidPlayerName(name), name).toBe(true);
  });

  it('rejects empty, oversized and symbol-only names', () => {
    for (const name of ['', 'A', 'x'.repeat(17), '--', '<script>', 'a@b']) expect(isValidPlayerName(name), name).toBe(false);
  });
});

describe('buildMatchResult', () => {
  it('marks the winner and loser and rounds times', () => {
    const r = buildMatchResult(baseInput());
    expect(r.durationMs).toBe(12_000);
    expect(r.players).toEqual([
      expect.objectContaining({ userId: 'a', outcome: 'win', blinkAtMs: null }),
      expect.objectContaining({ userId: 'b', outcome: 'loss', blinkAtMs: 12_000 }),
    ]);
  });

  it('gives both players a draw when there is no winner', () => {
    const r = buildMatchResult(baseInput({ endReason: 'time-limit', winnerId: null, loserId: null }));
    expect(r.players.map((p) => p.outcome)).toEqual(['draw', 'draw']);
  });
});

describe('PlayerRegistry', () => {
  it('finds players by cookie token and applies renames', () => {
    const reg = new PlayerRegistry();
    const { user, token } = reg.create('Sam');
    expect(reg.fromToken(token)).toEqual(user);
    expect(reg.fromToken('nope')).toBeNull();
    expect(reg.update(user.id, { username: 'Samira' })?.username).toBe('Samira');
    expect(reg.get(user.id)?.username).toBe('Samira');
  });

  it('forgets idle players unless they are still connected or seated', () => {
    const reg = new PlayerRegistry();
    const idle = reg.create('Idle');
    const busy = reg.create('Busy');
    const later = Date.now() + 13 * 60 * 60_000;
    expect(reg.sweep((id) => id === busy.user.id, later)).toBe(1);
    expect(reg.fromToken(idle.token)).toBeNull();
    expect(reg.fromToken(busy.token)?.username).toBe('Busy');
  });
});
