import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Logo } from '../components/brand/Logo.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconArrowLeft, IconPlay, IconRefresh } from '../components/ui/icons.tsx';
import { Badge } from '../components/ui/primitives.tsx';
import { CameraPanel, ISSUE_TEXT } from '../features/camera/CameraPanel.tsx';
import { camera } from '../features/camera/camera.ts';
import { engine } from '../features/detection/engine.ts';
import { preloadLandmarker } from '../features/detection/landmarker.ts';
import { formatClock, formatStare } from '../lib/format.ts';
import { prefs } from '../lib/prefs.ts';
import { sfx, unlockAudio } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';

type Mode = 'idle' | 'countdown' | 'live' | 'done';
type Outcome = { kind: 'blink' | 'eyes-closed'; ms: number; newBest: boolean } | { kind: 'void'; reason: string };

const COUNTDOWN_MS = 3000;

export default function Practice() {
  const navigate = useNavigate();
  const eng = useStore(engine.store);
  const cam = useStore(camera.store);
  const { practiceBestMs } = useStore(prefs);
  const [mode, setMode] = useState<Mode>('idle');
  const [countdownEnd, setCountdownEnd] = useState(0);
  const [liveStart, setLiveStart] = useState(0);
  const [now, setNow] = useState(performance.now());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const liveStartRef = useRef(0);

  const det = eng.detector;
  const calibrated = det.calibration !== null && eng.status === 'running';
  const canStart = calibrated && det.quality.level !== 'poor';

  useEffect(() => preloadLandmarker(), []);

  // Leaving practice turns everything off.
  useEffect(
    () => () => {
      engine.detector.disarm();
      engine.stop();
      camera.stop();
    },
    [],
  );

  // Clock for countdown / live timer.
  useEffect(() => {
    if (mode !== 'countdown' && mode !== 'live') return;
    const id = setInterval(() => setNow(performance.now()), 50);
    return () => clearInterval(id);
  }, [mode]);

  // Countdown ticks → arm.
  useEffect(() => {
    if (mode !== 'countdown') return;
    sfx.tick();
    const timers = [1000, 2000].map((ms) => setTimeout(() => sfx.tick(), ms));
    const go = setTimeout(() => {
      if (!engine.detector.calibration) {
        setOutcome({ kind: 'void', reason: 'Calibration was lost before the start. Recalibrate and try again.' });
        setMode('done');
        return;
      }
      const t = performance.now();
      engine.detector.arm(t);
      liveStartRef.current = t;
      setLiveStart(t);
      sfx.go();
      setMode('live');
    }, COUNTDOWN_MS);
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(go);
    };
  }, [mode, countdownEnd]);

  // Detector events while live.
  useEffect(
    () =>
      engine.onEvent((e) => {
        if (modeRef.current === 'live') {
          if (e.type === 'blink' || e.type === 'eyes-closed') {
            // Credit the stare up to the moment the eyes started closing.
            const ms = Math.max(0, e.t - e.durationMs - liveStartRef.current);
            const best = prefs.get().practiceBestMs;
            const newBest = ms > best;
            if (newBest) prefs.patch({ practiceBestMs: Math.round(ms) });
            engine.detector.disarm();
            sfx.blink();
            setOutcome({ kind: e.type, ms, newBest });
            setMode('done');
          } else if (e.type === 'tracking-lost') {
            engine.detector.disarm();
            sfx.lose();
            setOutcome({ kind: 'void', reason: 'We lost track of your eyes for too long, so this run doesn’t count. Stay centred and well lit.' });
            setMode('done');
          }
        }
      }),
    [],
  );

  // Switching tabs voids a run; losing calibration aborts.
  useEffect(() => {
    if ((mode === 'live' || mode === 'countdown') && eng.hidden) {
      engine.detector.disarm();
      setOutcome({ kind: 'void', reason: 'You switched tabs, so the run was stopped. No peeking!' });
      setMode('done');
    }
    if (mode === 'live' && det.calibration === null) {
      setMode('idle');
    }
  }, [eng.hidden, det.calibration, mode]);

  const start = () => {
    unlockAudio();
    engine.detector.disarm();
    setOutcome(null);
    setCountdownEnd(performance.now() + COUNTDOWN_MS);
    setNow(performance.now());
    setMode('countdown');
  };

  const stop = () => {
    engine.detector.disarm();
    setMode('idle');
  };

  const elapsed = mode === 'live' ? now - liveStart : 0;
  const countdownLeft = Math.max(0, Math.ceil((countdownEnd - now) / 1000));

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-10 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <button onClick={() => navigate('/home')} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-fog-400 hover:text-fog-50">
          <IconArrowLeft size={18} /> Back
        </button>
        <Logo to={null} className="!text-xl" />
        <span className="w-16" />
      </header>

      <div className="mb-6">
        <h1 className="font-display text-5xl sm:text-6xl">Practice</h1>
        <p className="mt-2 text-fog-400">Just you and the camera. Your best time is saved in this browser.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <CameraPanel multiplayer={false} tall />

        <section className="surface relative flex flex-col overflow-hidden p-6" aria-live="polite">
            <div className="flex items-center justify-between text-sm">
              <span className="text-fog-400">Your best</span>
              <span className="font-mono text-lg tabular">{practiceBestMs ? formatStare(practiceBestMs) : '—'}</span>
            </div>

            <div className="flex min-h-56 flex-1 flex-col items-center justify-center py-6 text-center">
              {mode === 'countdown' ? (
                <motion.p key={countdownLeft} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="font-display text-[8rem] leading-none text-blood-500">
                  {countdownLeft || 'GO'}
                </motion.p>
              ) : mode === 'live' ? (
                <>
                  <p className="eyebrow text-blood-400">Don’t blink</p>
                  <p className="font-display mt-2 text-7xl tabular sm:text-8xl">{formatClock(elapsed)}</p>
                  {det.state === 'uncertain' && (
                    <p className="mt-3 text-sm text-amber-400">
                      Tracking unsure — {det.quality.issues[0] ? ISSUE_TEXT[det.quality.issues[0]] : 'stay in frame'} ({((det.graceRemainingMs ?? 0) / 1000).toFixed(1)}s)
                    </p>
                  )}
                  {practiceBestMs > 0 && elapsed > practiceBestMs && <p className="mt-3 text-sm font-semibold text-mint-400">New personal best territory</p>}
                </>
              ) : mode === 'done' && outcome ? (
                outcome.kind === 'void' ? (
                  <>
                    <p className="font-display text-5xl">Run voided</p>
                    <p className="mt-3 max-w-sm text-fog-400">{outcome.reason}</p>
                  </>
                ) : (
                  <>
                    {outcome.newBest && <Badge tone="green">New personal best</Badge>}
                    <p className="font-display mt-3 text-7xl tabular">{formatStare(outcome.ms)}</p>
                    <p className="mt-2 text-fog-400">{outcome.kind === 'blink' ? 'Blink detected. The eyes win again.' : 'Eyes closed. That counts, sadly.'}</p>
                  </>
                )
              ) : (
                <>
                  <p className="text-fog-300">
                    {calibrated
                      ? 'Calibrated and ready.'
                      : cam.status !== 'active'
                        ? 'Turn on your camera to begin.'
                        : det.state === 'calibrating'
                          ? `Calibrating… ${Math.round(det.calibrationProgress * 100)}% — hold still, eyes open.`
                          : 'Look straight at the camera to calibrate.'}
                  </p>
                </>
              )}
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              {mode === 'live' || mode === 'countdown' ? (
                <Button variant="secondary" onClick={stop}>
                  Stop
                </Button>
              ) : (
                <Button size="lg" onClick={start} disabled={!canStart} icon={mode === 'done' ? <IconRefresh size={18} /> : <IconPlay size={18} />}>
                  {mode === 'done' ? 'Go again' : 'Start'}
                </Button>
              )}
            </div>
            {!canStart && calibrated && mode !== 'live' && mode !== 'countdown' && (
              <p className="mt-3 text-center text-sm text-amber-400">{det.quality.issues[0] ? ISSUE_TEXT[det.quality.issues[0]] : 'Adjust your position'}</p>
            )}
        </section>
      </div>
    </div>
  );
}
