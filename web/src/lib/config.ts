// Server-provided client configuration (ICE servers, enabled sign-in options).
// Fetched once per page load and shared.
import { useEffect, useState } from 'react';
import type { ClientConfig } from '#shared/api.ts';
import { api } from './api.ts';

const FALLBACK: ClientConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], version: '' };

let cache: Promise<ClientConfig> | null = null;

export function useClientConfig(): ClientConfig | null {
  const [config, setConfig] = useState<ClientConfig | null>(null);
  useEffect(() => {
    cache ??= api.config().catch((err: unknown) => {
      cache = null;
      throw err;
    });
    let alive = true;
    cache.then(
      (c) => alive && setConfig(c),
      () => alive && setConfig(FALLBACK),
    );
    return () => {
      alive = false;
    };
  }, []);
  return config;
}
