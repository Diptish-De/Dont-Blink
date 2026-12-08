// Gate for screens that need a player identity. Visitors without a session get
// a guest profile automatically, so invite links and PLAY NOW work in one tap.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from '../../features/auth/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Spinner } from '../ui/Spinner.tsx';

export function RequireUser({ children }: { children: ReactNode }) {
  const { user, loading, ensureUser } = useSession();
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);

  const tryGuest = () => {
    setError(null);
    ensureUser().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not start a guest session.'));
  };

  useEffect(() => {
    if (!loading && !user && !attempted.current) {
      attempted.current = true;
      tryGuest();
    }
  }, [loading, user]); // eslint-disable-line react-hooks/exhaustive-deps

  if (user) return <>{children}</>;
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 px-6 text-center">
      {error ? (
        <>
          <p className="font-display text-4xl">Couldn’t get you in</p>
          <p className="max-w-sm text-fog-400">{error}</p>
          <Button onClick={tryGuest}>Try again</Button>
        </>
      ) : (
        <>
          <Spinner className="size-7 text-blood-500" />
          <p className="eyebrow">Preparing your player profile</p>
        </>
      )}
    </div>
  );
}
