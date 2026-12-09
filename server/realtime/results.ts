// Match results, computed in memory when a match ends. Nothing is saved: the
// result goes to both players and lives on in the room until it closes.
import type { Avatar, EndReason, MatchResult, Outcome, RoomKind } from '#shared/game.ts';

export interface MatchEndPlayer {
  userId: string;
  username: string;
  avatar: Avatar;
  /** Server-estimated blink time relative to match start, if this player blinked. */
  blinkAtMs: number | null;
}

export interface MatchEndInput {
  matchId: string;
  roomCode: string;
  kind: RoomKind;
  endReason: EndReason;
  winnerId: string | null;
  loserId: string | null;
  endedAt: number;
  durationMs: number;
  players: MatchEndPlayer[];
}

export function buildMatchResult(input: MatchEndInput): MatchResult {
  const outcome = (userId: string): Outcome => (input.winnerId === null ? 'draw' : input.winnerId === userId ? 'win' : 'loss');
  return {
    matchId: input.matchId,
    roomCode: input.roomCode,
    kind: input.kind,
    endReason: input.endReason,
    winnerId: input.winnerId,
    loserId: input.loserId,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    endedAt: input.endedAt,
    players: input.players.map((p) => ({
      userId: p.userId,
      username: p.username,
      avatar: p.avatar,
      outcome: outcome(p.userId),
      blinkAtMs: p.blinkAtMs === null ? null : Math.round(p.blinkAtMs),
    })),
  };
}
