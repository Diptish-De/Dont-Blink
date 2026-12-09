// Gate for multiplayer screens: a player needs a name before they can be matched
// or join a room. A name this browser used before is reused without asking.
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { normalizeRoomCode, PLAYER_NAME_MAX } from '#shared/game.ts';
import { Logo } from '../brand/Logo.tsx';
import { Button } from '../ui/Button.tsx';
import { IconArrowLeft, IconArrowRight } from '../ui/icons.tsx';
import { Field } from '../ui/primitives.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { checkName, useSession } from '../../features/auth/session.tsx';
import { ApiError } from '../../lib/api.ts';
import { prefs } from '../../lib/prefs.ts';

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center">{children}</div>;
}

export function RequirePlayer({ children }: { children: ReactNode }) {
  const { user, loading, setPlayer } = useSession();
  // Reusing the remembered name happens at most once per visit to the gate.
  const [autoTried, setAutoTried] = useState(false);

  useEffect(() => {
    if (loading || user || autoTried) return;
    const saved = checkName(prefs.get().playerName);
    if (saved.error) {
      setAutoTried(true);
      return;
    }
    setPlayer(saved.name)
      .catch(() => undefined) // fall back to the form, which shows errors
      .finally(() => setAutoTried(true));
  }, [loading, user, autoTried, setPlayer]);

  if (user) return <>{children}</>;
  if (loading || !autoTried) {
    return (
      <Centered>
        <Spinner className="size-7 text-blood-500" label="Loading" />
      </Centered>
    );
  }
  return <NameGate />;
}

function NameGate() {
  const { setPlayer } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { code } = useParams();
  const [name, setName] = useState(prefs.get().playerName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const roomCode = code ? normalizeRoomCode(code) : null;
  const heading = roomCode ? 'You’re invited.' : 'Who’s staring?';
  const sub = roomCode ? (
    <>
      Enter a name to join room <span className="font-mono text-fog-200">{roomCode}</span>.
    </>
  ) : pathname === '/friend' ? (
    'Your friend will see this name.'
  ) : (
    'Your opponent will see this name.'
  );

  const submit = async () => {
    const checked = checkName(name);
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setPlayer(checked.name);
      // RequirePlayer now renders the screen behind the gate.
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-10 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <button onClick={() => navigate('/')} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-fog-400 hover:text-fog-50">
          <IconArrowLeft size={18} /> Back
        </button>
        <Logo to={null} className="!text-xl" />
        <span className="w-16" />
      </header>

      <main id="main" className="flex flex-1 flex-col items-center justify-center py-8">
        <h1 className="font-display text-center text-[clamp(3.2rem,10vw,5.5rem)]">{heading}</h1>
        <p className="mt-3 text-center text-fog-400">{sub}</p>
        <form
          className="surface mt-10 w-full max-w-sm space-y-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field
            autoFocus
            label="Your name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            maxLength={PLAYER_NAME_MAX}
            autoComplete="nickname"
            enterKeyHint="go"
            placeholder="e.g. Priya"
            error={error}
          />
          <Button type="submit" size="lg" className="w-full" loading={busy} icon={<IconArrowRight size={20} />}>
            Continue
          </Button>
        </form>
        <p className="mt-6 max-w-sm text-center text-xs text-fog-500">No sign-up, no account. The server forgets you after you leave.</p>
      </main>
    </div>
  );
}
