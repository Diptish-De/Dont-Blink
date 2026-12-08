// Session state for the whole app, and the bridge that keeps the game socket
// connected while someone is signed in (guest or account).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SessionUser } from '#shared/game.ts';
import { api } from '../../lib/api.ts';
import { game } from '../realtime/socket.ts';

interface SessionContextValue {
  user: SessionUser | null;
  loading: boolean;
  /** Returns the current user, creating a guest profile if needed. */
  ensureUser: () => Promise<SessionUser>;
  setUser: (user: SessionUser | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { user: u } = await api.session();
      setUserState(u);
    } catch {
      setUserState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep the realtime connection alive for signed-in players.
  useEffect(() => {
    if (user) game.connect();
    else game.disconnect();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A socket rejected as unauthorized means the session expired.
  useEffect(
    () =>
      game.store.subscribe(() => {
        if (game.store.get().status === 'unauthorized') void refresh();
      }),
    [refresh],
  );

  const ensureUser = useCallback(async () => {
    if (user) return user;
    const { user: u } = await api.guest();
    setUserState(u);
    return u;
  }, [user]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    game.disconnect();
    setUserState(null);
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ user, loading, ensureUser, setUser: setUserState, refresh, logout }),
    [user, loading, ensureUser, refresh, logout],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
