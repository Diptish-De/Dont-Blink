// REST API response shapes shared by the server routes and the web client.
import type { SessionUser } from './game.ts';

export interface SessionResponse {
  /** The player for this browser, or null until they enter a name. */
  user: SessionUser | null;
}

export interface ClientConfig {
  iceServers: { urls: string | string[]; username?: string; credential?: string }[];
  version: string;
}

export interface ApiError {
  error: { code: string; message: string; field?: string };
}
