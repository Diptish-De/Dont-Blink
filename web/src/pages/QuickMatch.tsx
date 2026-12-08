import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Logo } from '../components/brand/Logo.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconArrowLeft, IconUsers } from '../components/ui/icons.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import { CameraPanel } from '../features/camera/CameraPanel.tsx';
import { camera } from '../features/camera/camera.ts';
import { engine } from '../features/detection/engine.ts';
import { preloadLandmarker } from '../features/detection/landmarker.ts';
import { game } from '../features/realtime/socket.ts';
import { sfx } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';

export default function QuickMatch() {
  const g = useStore(game.store);
  const navigate = useNavigate();
  const toast = useToast();
  const [now, setNow] = useState(Date.now());

  useEffect(() => preloadLandmarker(), []);

  // Enter the queue once connected (and again after a reconnect).
  useEffect(() => {
    if (g.status !== 'open' || g.room || g.found || g.matchmakingTimedOut) return;
    if (!g.queue) game.send({ type: 'matchmaking:join' });
  }, [g.status, !!g.room, !!g.found, g.matchmakingTimedOut]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leave the queue when navigating away.
  useEffect(
    () => () => {
      if (game.store.get().queue) game.send({ type: 'matchmaking:leave' });
    },
    [],
  );

  useEffect(
    () =>
      game.on('error', (e) => {
        // already-in-room is shown as its own state below.
        if (e.context === 'matchmaking:join' && e.code !== 'already-in-room') toast({ title: e.message, tone: 'error' });
      }),
    [toast],
  );

  // Opponent found → reveal, then into the arena.
  useEffect(() => {
    if (!g.found) return;
    sfx.found();
    const code = g.found.roomCode;
    const t = setTimeout(() => {
      game.clearFound();
      navigate(`/room/${code}`);
    }, 1700);
    return () => clearTimeout(t);
  }, [g.found?.roomCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const searchingFor = g.queue ? Math.max(0, now - (g.queue.since - g.clockOffset)) : 0;
  const cancel = () => {
    game.send({ type: 'matchmaking:leave' });
    game.clearFound();
    engine.stop();
    camera.stop();
    navigate('/home');
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-8 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <button onClick={cancel} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-fog-400 hover:text-fog-50">
          <IconArrowLeft size={18} /> Cancel
        </button>
        <Logo to={null} className="!text-xl" />
        <span className="w-20" />
      </header>

      <div className="grid flex-1 items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
        {/* Search status */}
        <section className="flex flex-col items-center text-center" aria-live="polite">
          <AnimatePresence mode="wait">
            {g.found ? (
              <motion.div key="found" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center">
                <p className="eyebrow text-mint-400">Opponent found</p>
                <motion.div initial={{ scale: 0.3, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }} className="mt-6">
                  <Avatar avatar={g.found.opponent.avatar} size={140} ring />
                </motion.div>
                <h1 className="font-display mt-6 text-6xl sm:text-7xl">{g.found.opponent.username}</h1>
                <p className="mt-6 text-sm text-fog-500">Entering the arena…</p>
              </motion.div>
            ) : g.room ? (
              <motion.div key="in-room" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex max-w-md flex-col items-center">
                <h1 className="font-display text-6xl sm:text-7xl">Still in a room</h1>
                <p className="mt-3 text-fog-400">
                  You’re seated in room <span className="font-mono text-fog-200">{g.room.code}</span>. Head back, or leave it to search for a new opponent.
                </p>
                <div className="mt-8 flex w-full flex-col gap-3 sm:flex-row sm:justify-center">
                  <Button size="lg" onClick={() => navigate(`/room/${g.room!.code}`)}>
                    Back to room
                  </Button>
                  <Button size="lg" variant="secondary" onClick={() => game.send({ type: 'room:leave' })}>
                    Leave &amp; search
                  </Button>
                </div>
              </motion.div>
            ) : g.matchmakingTimedOut ? (
              <motion.div key="timeout" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex max-w-md flex-col items-center">
                <h1 className="font-display text-6xl sm:text-7xl">Nobody’s around</h1>
                <p className="mt-3 text-fog-400">No one else is searching right now. Keep looking, or invite a friend.</p>
                <div className="mt-8 flex w-full flex-col gap-3 sm:flex-row sm:justify-center">
                  <Button
                    size="lg"
                    onClick={() => {
                      game.clearFound();
                      game.send({ type: 'matchmaking:join' });
                    }}
                  >
                    Keep searching
                  </Button>
                  <Button size="lg" variant="secondary" icon={<IconUsers size={18} />} onClick={() => navigate('/friend')}>
                    Invite a friend
                  </Button>
                </div>
              </motion.div>
            ) : (
              <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center">
                <div className="relative grid size-48 place-items-center sm:size-56">
                  <span className="animate-pulse-ring absolute inset-8 rounded-full border border-blood-500/50" />
                  <span className="animate-pulse-ring absolute inset-8 rounded-full border border-blood-500/40 [animation-delay:0.6s]" />
                  <span className="animate-pulse-ring absolute inset-8 rounded-full border border-blood-500/30 [animation-delay:1.2s]" />
                  <span className="absolute inset-0 rounded-full border border-white/[0.06]" />
                  <span className="absolute inset-10 rounded-full border border-white/[0.06]" />
                  <span className="absolute inset-0 animate-[spin_3s_linear_infinite] rounded-full bg-[conic-gradient(from_0deg,transparent_0deg,rgba(255,52,52,0.35)_40deg,transparent_70deg)]" />
                  <span className="relative size-5 rounded-full bg-blood-500 shadow-[0_0_30px_rgba(255,52,52,0.9)]" />
                </div>
                <h1 className="font-display mt-8 text-6xl sm:text-7xl">{g.status === 'open' ? 'Searching' : 'Connecting'}</h1>
                <p className="mt-3 font-mono tabular text-fog-400">{g.queue ? `${Math.floor(searchingFor / 1000)}s` : '…'}</p>
                <p className="mt-6 max-w-sm text-sm text-fog-500">Get your camera ready while we find someone.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Camera check runs in parallel */}
        <section aria-label="Camera check">
          <CameraPanel />
        </section>
      </div>
    </div>
  );
}
