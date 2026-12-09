// The player for this visit (a name and an avatar, held in server memory only),
// and the bridge that keeps the game socket connected once someone has a name.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isValidPlayerName, normalizePlayerName, type Avatar, type SessionUser } from '#shared/game.ts';
import { api } from '../../lib/api.ts';
import { prefs } from '../../lib/prefs.ts';
import { game } from '../realtime/socket.ts';

export const NAME_HINT = 'Use 2–16 letters or numbers.';

/** Tidies a typed name and says what's wrong with it, if anything. */
export function checkName(raw: string): { name: string; error: string | null } {
  const name = normalizePlayerName(raw);
  if (!name) return { name, error: 'Enter a name to play.' };
  return { name, error: isValidPlayerName(name) ? null : NAME_HINT };
}

interface SessionContextValue {
  user: SessionUser | null;
  loading: boolean;
  /** Sets this browser's name (creating the player the first time) and remembers it locally. */
  setPlayer: (name: string, avatar?: Avatar) => Promise<SessionUser>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setUser((await api.session()).user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep the realtime connection alive while there's a player.
  useEffect(() => {
    if (user) game.connect();
    else game.disconnect();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A socket refused as unauthorized means the server forgot us (restart or long idle).
  useEffect(
    () =>
      game.store.subscribe(() => {
        if (game.store.get().status === 'unauthorized') void refresh();
      }),
    [refresh],
  );

  const setPlayer = useCallback(async (name: string, avatar?: Avatar) => {
    const { user: u } = await api.setPlayer({ name, avatar });
    prefs.patch({ playerName: u.username });
    setUser(u);
    return u;
  }, []);

  const value = useMemo<SessionContextValue>(() => ({ user, loading, setPlayer }), [user, loading, setPlayer]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
