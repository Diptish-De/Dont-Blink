// Server configuration from environment variables. See .env.example.
import { join } from 'node:path';
import type { ClientConfig } from '#shared/api.ts';

export interface Config {
  port: number;
  host: string;
  isProd: boolean;
  /** Public origin of the web app (used for Origin checks). */
  appOrigin: string;
  iceServers: ClientConfig['iceServers'];
  /** Directory containing the built web app, served in production. */
  webDist: string;
}

function parseIceServers(raw: string | undefined): ClientConfig['iceServers'] {
  const fallback = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('ICE_SERVERS must be a JSON array');
    return parsed as ClientConfig['iceServers'];
  } catch (err) {
    console.error(`[config] invalid ICE_SERVERS, using default STUN: ${(err as Error).message}`);
    return fallback;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const isProd = env.NODE_ENV === 'production';
  const root = process.cwd();
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? (isProd ? '0.0.0.0' : '127.0.0.1'),
    isProd,
    // Render provides the service's public URL as RENDER_EXTERNAL_URL.
    appOrigin: (env.APP_ORIGIN || env.RENDER_EXTERNAL_URL || (isProd ? `http://localhost:${env.PORT ?? 8787}` : 'http://localhost:5173')).replace(/\/$/, ''),
    iceServers: parseIceServers(env.ICE_SERVERS),
    webDist: join(root, 'dist', 'web'),
    ...overrides,
  };
}
