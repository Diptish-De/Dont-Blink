// Hero composition: two eyes locked on each other, a red scan line sweeping
// across them and viewfinder HUD labels. Gaze follows the pointer via CSS
// custom properties (no React re-render per mouse move).
import { useEffect, useRef, useState } from 'react';
import { Eye } from './Eye.tsx';

function useNearBlink() {
  // Every few seconds one eye flickers almost-shut — tension, never a full blink.
  const [lid, setLid] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      t = setTimeout(
        () => {
          const which = Math.random() < 0.5 ? 0 : 1;
          setLid(which === 0 ? [0.42, 0] : [0, 0.42]);
          setTimeout(() => setLid([0, 0]), 140);
          loop();
        },
        3500 + Math.random() * 4000,
      );
    };
    loop();
    return () => clearTimeout(t);
  }, []);
  return lid;
}

function useStareClock() {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => setMs(performance.now() - start), 100);
    return () => clearInterval(id);
  }, []);
  return ms;
}

export function EyesHero() {
  const ref = useRef<HTMLDivElement>(null);
  const lid = useNearBlink();
  const ms = useStareClock();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let saccade = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    const apply = () => {
      raf = 0;
      // Left eye looks right (toward its opponent), right eye looks left.
      el.style.setProperty('--l-x', String(0.55 + target.x * 0.35 + saccade.x));
      el.style.setProperty('--r-x', String(-0.55 + target.x * 0.35 + saccade.x));
      el.style.setProperty('--look-y', String(target.y * 0.6 + saccade.y));
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      target.x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      target.y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 1.2)));
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const jitter = setInterval(() => {
      saccade = { x: (Math.random() - 0.5) * 0.12, y: (Math.random() - 0.5) * 0.2 };
      if (!raf) raf = requestAnimationFrame(apply);
    }, 1400);
    apply();
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      clearInterval(jitter);
      cancelAnimationFrame(raf);
    };
  }, []);

  const clock = `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;

  return (
    <div ref={ref} className="relative mx-auto w-full max-w-4xl select-none" aria-hidden>
      <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
        <figure className="viewfinder relative p-3 sm:p-5">
          <Eye className="w-full drop-shadow-[0_20px_50px_rgba(255,52,52,0.25)]" closed={lid[0]} style={{ ['--look-x' as string]: 'var(--l-x)' }} />
          <figcaption className="absolute -bottom-6 left-0 flex w-full justify-between font-mono text-[0.6rem] uppercase tracking-[0.2em] text-fog-500 sm:text-[0.65rem]">
            <span>P1 · eyes open</span>
            <span className="text-mint-400">● tracking</span>
          </figcaption>
        </figure>

        <div className="flex flex-col items-center gap-2">
          <span className="h-10 w-px bg-gradient-to-b from-transparent to-blood-500 sm:h-16" />
          <span className="font-display text-3xl text-blood-500 sm:text-5xl">VS</span>
          <span className="tabular font-mono text-[0.6rem] text-fog-400 sm:text-xs">{clock}</span>
          <span className="h-10 w-px bg-gradient-to-t from-transparent to-blood-500 sm:h-16" />
        </div>

        <figure className="viewfinder relative p-3 sm:p-5">
          <Eye className="w-full drop-shadow-[0_20px_50px_rgba(255,52,52,0.25)]" closed={lid[1]} style={{ ['--look-x' as string]: 'var(--r-x)' }} />
          <figcaption className="absolute -bottom-6 left-0 flex w-full justify-between font-mono text-[0.6rem] uppercase tracking-[0.2em] text-fog-500 sm:text-[0.65rem]">
            <span>P2 · eyes open</span>
            <span className="text-mint-400">● tracking</span>
          </figcaption>
        </figure>
      </div>

      {/* Scan line */}
      <div className="pointer-events-none absolute inset-x-[-4%] top-0 h-full overflow-hidden">
        <div className="animate-scan h-[10%] w-full">
          <div className="h-px w-full bg-blood-500 shadow-[0_0_18px_4px_rgba(255,52,52,0.55)]" />
        </div>
      </div>
    </div>
  );
}
