// Game rules and timing shared by the client and the authoritative server.
// Changing a value here changes behaviour on both sides — keep them in sync by
// construction rather than by convention.

export const GAME = {
  /** 3-2-1 countdown before the stare begins. */
  COUNTDOWN_MS: 3000,
  /** Hard cap on one match. Reaching it ends the match as a draw ("nobody flinched"). */
  MAX_MATCH_MS: 180_000,

  /**
   * After the first blink report arrives the server waits this long for the
   * other player's report before deciding, so a near-simultaneous blink from a
   * player with a slower connection is not lost.
   */
  ADJUDICATION_WINDOW_MS: 300,
  /** Two blinks whose estimated times are this close end the match as a draw. */
  DRAW_TOLERANCE_MS: 60,
  /** Upper bound on the one-way latency credit applied to a blink report. */
  MAX_LATENCY_COMP_MS: 250,

  /** Clients send a tracking heartbeat this often during a live match. */
  HEARTBEAT_INTERVAL_MS: 500,
  /** A live player with no heartbeat for this long forfeits (camera/tab/network gone). */
  HEARTBEAT_TIMEOUT_MS: 3500,
  /** Continuous tracking uncertainty tolerated before a player forfeits. */
  TRACKING_GRACE_MS: 2500,
  /** A live player whose socket drops has this long to come back. */
  LIVE_DISCONNECT_GRACE_MS: 4000,
  /** Outside a live match, a dropped player keeps their seat this long. */
  LOBBY_DISCONNECT_GRACE_MS: 30_000,

  /** Quick-match lobby: both players must be ready within this window. */
  QUICK_LOBBY_TIMEOUT_MS: 90_000,
  /** Private rooms close after this long without activity. */
  PRIVATE_ROOM_IDLE_MS: 30 * 60_000,
  /** After a result, rematch offers stay open this long. */
  REMATCH_WINDOW_MS: 120_000,
  /** Quick-match search gives up (with recovery options) after this long. */
  MATCHMAKING_TIMEOUT_MS: 60_000,
} as const;

export type RoomKind = 'quick' | 'private';
export type RoomPhase = 'waiting' | 'lobby' | 'countdown' | 'live' | 'result' | 'closed';
export type CameraStatus = 'pending' | 'granted' | 'denied' | 'unavailable';
/** Detection health as reported by a player's own device. */
export type TrackingState = 'idle' | 'tracking' | 'uncertain' | 'lost' | 'hidden';
export type BlinkKind = 'blink' | 'eyes-closed' | 'tracking-lost';
export type Outcome = 'win' | 'loss' | 'draw';

/** Why a match ended. */
export type EndReason =
  | 'blink' // a player blinked (or held their eyes closed)
  | 'double-blink' // both blinked within DRAW_TOLERANCE_MS — draw
  | 'tracking-lost' // a player's face could not be tracked beyond the grace period
  | 'disconnect' // a player's connection or heartbeat was lost
  | 'forfeit' // a player left the arena
  | 'time-limit'; // MAX_MATCH_MS reached — draw

export interface Avatar {
  /** 0–359 */
  hue: number;
  /** Index into the eye-glyph set rendered by the client. */
  style: number;
}

export const AVATAR_STYLES = 6;

/** A player's identity for this visit: a typed name and a generated avatar. Held in server memory only. */
export interface SessionUser {
  id: string;
  username: string;
  avatar: Avatar;
}

export interface PlayerPublic {
  userId: string;
  username: string;
  avatar: Avatar;
  connected: boolean;
  camera: CameraStatus;
  /** Whether this player sends their camera video to the opponent (peer-to-peer). */
  shareVideo: boolean;
  calibrated: boolean;
  ready: boolean;
  tracking: TrackingState;
  /** null = no answer yet (only meaningful in the result phase). */
  rematch: boolean | null;
}

export interface MatchInfo {
  id: string;
  number: number;
  /** Server clock (ms epoch) at which the stare begins. */
  startsAt: number;
  startedAt: number | null;
  /** A blink report is being adjudicated. */
  adjudicating: boolean;
}

export interface MatchPlayerResult {
  userId: string;
  username: string;
  avatar: Avatar;
  outcome: Outcome;
  /** Server-estimated blink time relative to match start, if this player blinked. */
  blinkAtMs: number | null;
}

export interface MatchResult {
  matchId: string;
  roomCode: string;
  kind: RoomKind;
  endReason: EndReason;
  winnerId: string | null;
  loserId: string | null;
  durationMs: number;
  endedAt: number;
  players: MatchPlayerResult[];
}

export interface RoomSnapshot {
  id: string;
  code: string;
  kind: RoomKind;
  phase: RoomPhase;
  hostId: string;
  players: PlayerPublic[];
  match: MatchInfo | null;
  lastResult: MatchResult | null;
  /** Server clock deadline for the current phase, if any (lobby ready-up, rematch). */
  deadline: number | null;
  serverTime: number;
}

/** Display names: 2–16 letters (any language), digits, spaces and _ - . ' (not unique). */
export const PLAYER_NAME_MAX = 16;
const PLAYER_NAME_RE = /^[\p{L}\p{M}\p{N} _.'-]{2,16}$/u;

/** Trims and collapses whitespace, so "  Sam   K " becomes "Sam K". */
export function normalizePlayerName(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Valid names have at least one letter or digit, so "--" or "''" don't count. */
export function isValidPlayerName(name: string): boolean {
  return PLAYER_NAME_RE.test(name) && /[\p{L}\p{N}]/u.test(name);
}

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}
