import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { EyesHero } from '../components/brand/EyesHero.tsx';
import { Logo } from '../components/brand/Logo.tsx';
import { Button, ButtonLink } from '../components/ui/Button.tsx';
import { IconBolt, IconCamera, IconTarget, IconUsers } from '../components/ui/icons.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { useSession } from '../features/auth/session.tsx';
import { camera } from '../features/camera/camera.ts';
import { unlockAudio } from '../lib/sound.ts';

function usePlayNow() {
  const { ensureUser } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (to = '/play') => {
    unlockAudio();
    setBusy(true);
    try {
      await ensureUser();
      navigate(to);
    } catch (err) {
      toast({ title: 'Couldn’t start a session', description: err instanceof Error ? err.message : undefined, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return { go, busy };
}

const reveal = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.6, ease: [0.2, 0.7, 0.2, 1] as const },
};

export function Landing() {
  const { user } = useSession();
  const { go, busy } = usePlayNow();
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
          <nav className="flex items-center gap-2" aria-label="Main">
            <Link to="/leaderboard" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-fog-400 hover:text-fog-50 sm:block">
              Leaderboard
            </Link>
            {user ? (
              <ButtonLink to="/home" variant="secondary" size="sm">
                Dashboard
              </ButtonLink>
            ) : (
              <ButtonLink to="/login" variant="secondary" size="sm">
                Sign in
              </ButtonLink>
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
            className="mt-8 flex w-full max-w-md flex-col gap-3 sm:w-auto sm:max-w-none sm:flex-row"
          >
            <Button size="xl" onClick={() => void go('/play')} loading={busy} icon={<IconBolt size={22} />}>
              Play now
            </Button>
            <Button size="xl" variant="outline" onClick={() => void go('/friend')}>
              Play a friend
            </Button>
          </motion.div>
          <p className="mt-5 text-center text-sm text-fog-500">Free · No download · Blink detection runs on your device</p>
          <a href="#how" className="mt-6 text-sm text-fog-400 underline-offset-4 hover:text-fog-50 hover:underline">
            How it works
          </a>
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
                  icon: IconCamera,
                  title: 'Turn on your camera',
                  body: 'Your eyes are tracked right in your browser. Nothing is recorded.',
                },
                {
                  icon: IconUsers,
                  title: 'Face your opponent',
                  body: 'Get matched with a stranger, or send a friend a link.',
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
            <Link to="/leaderboard" className="hover:text-fog-50">
              Leaderboard
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
