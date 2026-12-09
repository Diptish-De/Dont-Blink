// Typed REST client. A cookie identifies the player for this visit; JSON in, JSON out.
import type { ClientConfig, SessionResponse } from '#shared/api.ts';
import type { Avatar, SessionUser } from '#shared/game.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;

  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', 'Can’t reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON (e.g. proxy error page)
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; field?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'http', err?.message ?? `Request failed (${res.status}).`, err?.field);
  }
  return data as T;
}

export const api = {
  config: () => request<ClientConfig>('GET', '/api/config'),
  session: () => request<SessionResponse>('GET', '/api/session'),
  /** Sets this browser's name (and optionally avatar); the first call creates the player. */
  setPlayer: (body: { name: string; avatar?: Avatar }) => request<{ user: SessionUser }>('PUT', '/api/player', body),
};
