import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { PLAYER_NAME_MAX } from '#shared/game.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { EyesHero } from '../components/brand/EyesHero.tsx';
import { Logo } from '../components/brand/Logo.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconBolt, IconCamera, IconSettings, IconTarget, IconUsers } from '../components/ui/icons.tsx';
import { checkName, useSession } from '../features/auth/session.tsx';
import { camera } from '../features/camera/camera.ts';
import { ApiError } from '../lib/api.ts';
import { prefs } from '../lib/prefs.ts';
import { unlockAudio } from '../lib/sound.ts';

type Destination = '/play' | '/friend';

/** The name box on the first screen, and the two ways in. */
function StartForm() {
  const { user, setPlayer } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState(() => prefs.get().playerName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Destination | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The session can arrive after first paint; fill in its name if nothing was typed.
  useEffect(() => {
    if (user) setName((n) => n || user.username);
  }, [user]);

  const start = async (to: Destination) => {
    unlockAudio();
    const checked = checkName(name);
    if (checked.error) {
      setError(checked.error);
      inputRef.current?.focus();
      return;
    }
    setBusy(to);
    setError(null);
    try {
      if (user?.username !== checked.name) await setPlayer(checked.name);
      navigate(to);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Couldn’t start. Try again.');
      setBusy(null);
    }
  };

  return (
    <form
      className="w-full max-w-md"
      onSubmit={(e) => {
        e.preventDefault();
        void start('/play');
      }}
    >
      <label htmlFor="player-name" className="sr-only">
        Your name
      </label>
      <input
        ref={inputRef}
        id="player-name"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        maxLength={PLAYER_NAME_MAX}
        autoComplete="nickname"
        enterKeyHint="go"
        placeholder="Your name"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? 'player-name-error' : undefined}
        className={`h-14 w-full rounded-2xl bg-ink-900/80 px-5 text-center text-lg font-medium text-fog-50 ring-1 backdrop-blur transition placeholder:text-fog-500 focus:outline-none focus:ring-2 ${
          error ? 'ring-blood-500/70 focus:ring-blood-500' : 'ring-white/10 focus:ring-blood-500/70'
        }`}
      />
      {error && (
        <p id="player-name-error" role="alert" className="mt-2 text-center text-sm text-blood-300">
          {error}
        </p>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Button type="submit" size="lg" loading={busy === '/play'} disabled={busy !== null} icon={<IconBolt size={20} />}>
          Play now
        </Button>
        <Button size="lg" variant="outline" loading={busy === '/friend'} disabled={busy !== null} onClick={() => void start('/friend')}>
          Play a friend
        </Button>
      </div>
    </form>
  );
}

const reveal = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.6, ease: [0.2, 0.7, 0.2, 1] as const },
};

export function Landing() {
  const { user } = useSession();
  const location = useLocation();

  // The camera is only ever on inside game screens.
  useEffect(() => camera.stop(), []);

  useEffect(() => {
    if (location.hash === '#how') document.getElementById('how')?.scrollIntoView({ behavior: 'smooth' });
  }, [location.hash]);

  return (
    <div className="grain min-h-dvh overflow-x-clip">
      {/* ─── Top bar ─── */}
      <header className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo to="/" />
          <nav className="flex items-center" aria-label="Main">
            {user ? (
              <Link to="/settings" className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 transition hover:bg-white/[0.05]" aria-label={`Settings for ${user.username}`}>
                <Avatar avatar={user.avatar} size={30} />
                <span className="hidden max-w-[9rem] truncate text-sm font-medium sm:block">{user.username}</span>
              </Link>
            ) : (
              <Link to="/settings" className="grid size-10 place-items-center rounded-full text-fog-400 transition hover:bg-white/[0.05] hover:text-fog-50" aria-label="Settings">
                <IconSettings size={20} />
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        {/* ─── Hero ─── */}
        <section className="vignette-red relative flex min-h-[100svh] flex-col items-center justify-center px-4 pb-12 pt-20 sm:px-6">
          <motion.p
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="eyebrow mb-6 flex items-center gap-2"
          >
            <span className="inline-block size-1.5 animate-blink-cursor rounded-full bg-blood-500" />
            Real-time multiplayer staring contest
          </motion.p>

          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.9, ease: [0.2, 0.7, 0.2, 1] }} className="w-full">
            <EyesHero />
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25, duration: 0.7, ease: [0.2, 0.7, 0.2, 1] }}
            className="font-display mt-10 text-center text-[clamp(4.5rem,16vw,11.5rem)] text-fog-50"
          >
            Stare off<span className="text-blood-500">.</span>
          </motion.h1>
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="font-display-wide mt-3 text-center text-[clamp(0.95rem,2.4vw,1.5rem)] text-fog-300"
          >
            Don’t blink. <span className="text-blood-500">Don’t lose.</span>
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.65 }}
            className="mt-8 flex w-full justify-center"
          >
            <StartForm />
          </motion.div>
          <p className="mt-5 text-center text-sm text-fog-500">Free · No sign-up · Blink detection runs on your device</p>
          <div className="mt-6 flex gap-6 text-sm text-fog-400">
            <Link to="/practice" className="underline-offset-4 hover:text-fog-50 hover:underline">
              Practice solo
            </Link>
            <a href="#how" className="underline-offset-4 hover:text-fog-50 hover:underline">
              How it works
            </a>
          </div>
        </section>

        {/* ─── How it works ─── */}
        <section id="how" className="scroll-mt-8 border-t hairline px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-5xl">
            <motion.div {...reveal}>
              <h2 className="font-display text-center text-[clamp(3rem,8vw,5.5rem)]">Three steps. One rule.</h2>
            </motion.div>
            <ol className="mt-12 grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: IconUsers,
                  title: 'Pick a name',
                  body: 'No sign-up. Get matched with a stranger, or share a room code with a friend.',
                },
                {
                  icon: IconCamera,
                  title: 'Turn on your camera',
                  body: 'Your eyes are tracked right in your browser. Nothing is recorded.',
                },
                {
                  icon: IconTarget,
                  title: 'Don’t blink',
                  body: 'Three, two, one, stare. The first one to blink loses.',
                },
              ].map((s, i) => (
                <motion.li key={s.title} {...reveal} transition={{ ...reveal.transition, delay: i * 0.08 }} className="surface relative overflow-hidden p-7">
                  <span className="font-display absolute -right-2 -top-6 text-[9rem] text-white/[0.04]">{i + 1}</span>
                  <s.icon size={28} className="text-blood-500" />
                  <h3 className="mt-6 text-xl font-semibold">{s.title}</h3>
                  <p className="mt-2 leading-relaxed text-fog-400">{s.body}</p>
                </motion.li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="border-t hairline px-4 py-10 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 text-sm text-fog-500 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <Logo className="!text-xl" to={null} />
            <span>A casual game — not a cheat-proof competitive system.</span>
          </div>
          <nav className="flex gap-5" aria-label="Footer">
            <Link to="/privacy" className="hover:text-fog-50">
              Privacy &amp; camera
            </Link>
            <Link to="/settings" className="hover:text-fog-50">
              Settings
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
