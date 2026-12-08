// REST API response shapes shared by the server routes and the web client.
import type { Avatar, EndReason, Outcome, RoomKind, SessionUser } from './game.ts';

export interface PlayerStats {
  wins: number;
  losses: number;
  draws: number;
  matches: number;
  currentStreak: number;
  bestStreak: number;
  bestDurationMs: number;
  totalStareMs: number;
}

export interface MatchSummary {
  matchId: string;
  kind: RoomKind;
  endedAt: string;
  durationMs: number;
  endReason: EndReason;
  outcome: Outcome;
  opponent: { username: string; avatar: Avatar } | null;
}

export interface MeResponse {
  user: SessionUser;
  stats: PlayerStats;
  recentMatches: MatchSummary[];
}

export type LeaderboardBoard = 'wins' | 'duration';

export interface LeaderboardEntry {
  position: number;
  username: string;
  avatar: Avatar;
  value: number;
  isSelf: boolean;
}

export interface LeaderboardResponse {
  board: LeaderboardBoard;
  entries: LeaderboardEntry[];
  /** The viewer's own row when they are ranked but outside the returned entries. */
  self: LeaderboardEntry | null;
}

export interface ClientConfig {
  iceServers: { urls: string | string[]; username?: string; credential?: string }[];
  version: string;
}

export interface ApiError {
  error: { code: string; message: string; field?: string };
}
