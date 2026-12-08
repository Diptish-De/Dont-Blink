import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/ui/Button.tsx';
import { IconAlert, IconCamera, IconCheck, IconEye, IconLock, IconRefresh } from '../../components/ui/icons.tsx';
import { Toggle } from '../../components/ui/primitives.tsx';
import { Spinner } from '../../components/ui/Spinner.tsx';
import { prefs } from '../../lib/prefs.ts';
import { useStore } from '../../lib/store.ts';
import type { QualityIssue } from '../detection/blinkDetector.ts';
import { engine } from '../detection/engine.ts';
import { camera, cameraSupport, type CameraError } from './camera.ts';

export const ISSUE_TEXT: Record<QualityIssue, string> = {
  'no-face': 'Can’t see your face — look straight at the camera',
  'multiple-faces': 'More than one face in view — we’ll track the closest',
  'too-far': 'Move a little closer',
  'too-close': 'Move back a little',
  'off-center': 'Center your face in the frame',
  'head-turned': 'Face the camera straight on',
  'head-tilted': 'Keep your head level',
  'too-dark': 'Too dark — add light in front of you',
  'too-bright': 'Strong backlight — avoid bright light behind you',
  'eyes-not-visible': 'We can’t see your eyes clearly — remove sunglasses or add light',
};

const ERROR_COPY: Record<CameraError, { title: string; body: string; action?: 'retry' | 'reload' }> = {
  denied: {
    title: 'Camera access is blocked',
    body: 'Allow the camera for this site using the camera icon in your address bar (or your browser’s site settings), then try again.',
    action: 'retry',
  },
  'not-found': { title: 'No camera found', body: 'Connect a camera or switch to a device that has one, then try again.', action: 'retry' },
  'in-use': {
    title: 'Your camera is busy',
    body: 'Another app or browser tab is using it. Close video apps (Zoom, Teams, other tabs) and try again.',
    action: 'retry',
  },
  insecure: {
    title: 'Secure connection required',
    body: 'Browsers only allow camera access on HTTPS pages. Open STARE OFF using its https:// address.',
  },
  unsupported: {
    title: 'This browser can’t use a camera',
    body: 'Try the latest Chrome, Edge, Firefox or Safari.',
  },
  disconnected: { title: 'Camera disconnected', body: 'Your camera stopped sending video. Reconnect it and try again.', action: 'retry' },
  unknown: { title: 'Camera didn’t start', body: 'Something went wrong starting your camera.', action: 'retry' },
};

const ENGINE_ERROR: Record<string, string> = {
  'model-missing': 'The eye-tracking model isn’t installed on this server. (Operator: run `pnpm setup`.)',
  unsupported: 'This browser can’t run the eye tracker. Try the latest Chrome, Edge, Safari or Firefox.',
  crashed: 'The eye tracker stopped unexpectedly.',
};

/** The local camera <video>, mirrored, also driving the detection engine. */
export function LocalVideo({ className = '', process = true }: { className?: string; process?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { stream } = useStore(camera.store);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = stream;
    if (!stream) return;
    void v.play().catch(() => {});
    if (process) void engine.start(v);
    return () => {
      if (process && engine.isAttachedTo(v)) engine.stop();
    };
  }, [stream, process]);
  return <video ref={ref} muted playsInline autoPlay className={`mirror h-full w-full object-cover ${className}`} />;
}

/** Auto-start the camera only if permission was already granted earlier. */
export function useAutoStartCamera(enabled = true) {
  const cam = useStore(camera.store);
  useEffect(() => {
    if (enabled && cam.permission === 'granted' && cam.status === 'idle') void camera.start();
  }, [enabled, cam.permission, cam.status]);
}

export function PrivacyPoints({ multiplayer }: { multiplayer: boolean }) {
  return (
    <ul className="space-y-2.5 text-sm text-fog-400">
      <li className="flex gap-2.5">
        <IconEye size={18} className="mt-0.5 shrink-0 text-mint-400" />
        Blink detection runs locally in this browser tab.
      </li>
      <li className="flex gap-2.5">
        <IconLock size={18} className="mt-0.5 shrink-0 text-mint-400" />
        Your video is never recorded or sent to our servers.
      </li>
      {multiplayer && (
        <li className="flex gap-2.5">
          <IconCamera size={18} className="mt-0.5 shrink-0 text-mint-400" />
          Your opponent sees your video only if you allow it — sent directly between your browsers, encrypted.
        </li>
      )}
    </ul>
  );
}

export function CameraPanel({
  multiplayer = true,
  className = '',
  footer,
  tall = false,
}: {
  multiplayer?: boolean;
  className?: string;
  footer?: ReactNode;
  tall?: boolean;
}) {
  const cam = useStore(camera.store);
  const eng = useStore(engine.store);
  const { shareVideo } = useStore(prefs);
  const [calError, setCalError] = useState<string | null>(null);
  const support = cameraSupport();
  useAutoStartCamera();

  useEffect(
    () =>
      engine.onEvent((e) => {
        if (e.type === 'calibration-failed') setCalError(e.reason === 'timeout' ? 'Calibration timed out — hold still and look at the camera.' : ISSUE_TEXT[e.reason]);
        if (e.type === 'calibrated') setCalError(null);
      }),
    [],
  );

  const det = eng.detector;
  const calibrated = det.calibration !== null;
  const quality = det.quality;
  const guideTone = !calibrated && det.state !== 'calibrating' ? 'idle' : quality.level;

  // ── Not started / error states ──
  if (support || cam.status !== 'active') {
    const err = support ?? cam.error;
    const copy = err ? ERROR_COPY[err] : null;
    return (
      <div className={`surface p-6 sm:p-7 ${className}`}>
        {copy ? (
          <>
            <div className="flex items-center gap-3 text-blood-400">
              <IconAlert size={22} />
              <p className="font-semibold">{copy.title}</p>
            </div>
            <p className="mt-3 leading-relaxed text-fog-400">{copy.body}</p>
            {copy.action === 'retry' && (
              <Button className="mt-6" onClick={() => void camera.start()} icon={<IconRefresh size={18} />}>
                Try again
              </Button>
            )}
          </>
        ) : cam.status === 'requesting' ? (
          <div className="flex flex-col items-center py-6 text-center">
            <div className="relative mb-5 grid size-16 place-items-center rounded-full bg-blood-500/10 text-blood-500">
              <span className="animate-pulse-ring absolute inset-0 rounded-full bg-blood-500/20" />
              <IconCamera size={28} />
            </div>
            <p className="font-semibold">{cam.permission === 'granted' ? 'Starting camera…' : 'Waiting for camera permission'}</p>
            {cam.permission !== 'granted' && <p className="mt-1.5 text-sm text-fog-400">Choose “Allow” in your browser’s prompt.</p>}
          </div>
        ) : (
          <>
            <div className="mb-5 flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-xl bg-blood-500/12 text-blood-500">
                <IconCamera size={22} />
              </span>
              <div>
                <p className="font-semibold">Your camera watches your eyes</p>
                <p className="text-sm text-fog-400">It’s how we know who blinked first.</p>
              </div>
            </div>
            <PrivacyPoints multiplayer={multiplayer} />
            {multiplayer && (
              <div className="mt-5 rounded-xl bg-ink-900 p-4 ring-1 ring-white/[0.06]">
                <Toggle
                  checked={shareVideo}
                  onChange={(v) => prefs.patch({ shareVideo: v })}
                  label="Show my video to my opponent"
                  description="Off: they see your avatar and live status instead."
                />
              </div>
            )}
            <Button className="mt-6 w-full" size="lg" onClick={() => void camera.start()} icon={<IconCamera size={20} />}>
              Turn on camera
            </Button>
          </>
        )}
      </div>
    );
  }

  // ── Active camera ──
  return (
    <div className={`surface overflow-hidden ${className}`}>
      <div className={`relative bg-black ${tall ? 'aspect-[3/4] sm:aspect-[4/3]' : 'aspect-[4/3]'}`}>
        <LocalVideo />
        {/* Face guide */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className={`h-[72%] w-[46%] rounded-[50%] border-2 border-dashed transition-colors duration-300 ${
              guideTone === 'good'
                ? 'border-mint-400/80'
                : guideTone === 'fair'
                  ? 'border-amber-400/80'
                  : guideTone === 'poor'
                    ? 'border-blood-500/80'
                    : 'border-white/40'
            }`}
          />
        </div>
        <div className="viewfinder pointer-events-none absolute inset-3" />
        {/* Status overlay */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent p-4 pt-10">
          <AnimatePresence mode="wait">
            <motion.div key={`${eng.status}-${det.state}-${calibrated}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {eng.status === 'loading' ? (
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Spinner className="size-4 text-blood-500" /> Loading the eye tracker…
                </p>
              ) : eng.status === 'error' ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-blood-300">{ENGINE_ERROR[eng.error ?? 'crashed']}</p>
                  {eng.error === 'crashed' && (
                    <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
                      Reload
                    </Button>
                  )}
                </div>
              ) : det.state === 'calibrating' ? (
                <div>
                  <p className="text-sm font-semibold">Calibrating — hold still, eyes open</p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
                    <div className="h-full rounded-full bg-blood-500 transition-[width] duration-150" style={{ width: `${Math.round(det.calibrationProgress * 100)}%` }} />
                  </div>
                </div>
              ) : calibrated ? (
                <p className="flex items-center gap-2 text-sm font-semibold text-mint-400">
                  <IconCheck size={18} /> Eyes locked in
                </p>
              ) : (
                <p className="text-sm font-medium text-amber-400">{quality.issues[0] ? ISSUE_TEXT[quality.issues[0]] : 'Look at the camera'}</p>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {calError && !calibrated && <p className="text-sm text-amber-400">{calError}</p>}
        {calibrated && quality.issues.length > 0 && (
          <ul className="space-y-1">
            {quality.issues.map((i) => (
              <li key={i} className={`flex items-center gap-2 text-sm ${quality.level === 'poor' ? 'text-blood-300' : 'text-amber-400'}`}>
                <IconAlert size={15} /> {ISSUE_TEXT[i]}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {calibrated && (
            <Button size="sm" variant="ghost" onClick={() => engine.recalibrate()} icon={<IconRefresh size={16} />}>
              Recalibrate
            </Button>
          )}
          {cam.devices.length > 1 && (
            <select
              aria-label="Camera"
              value={cam.deviceId ?? ''}
              onChange={(e) => void camera.switchTo(e.target.value)}
              className="h-9 max-w-[14rem] rounded-lg bg-ink-800 px-2 text-sm text-fog-300 ring-1 ring-white/10"
            >
              {cam.devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          )}
          {multiplayer && (
            <button
              onClick={() => prefs.patch({ shareVideo: !shareVideo })}
              className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-fog-400 ring-1 ring-white/10 hover:text-fog-50"
              aria-pressed={shareVideo}
            >
              <span className={`size-2 rounded-full ${shareVideo ? 'bg-mint-400' : 'bg-fog-500'}`} />
              {shareVideo ? 'Opponent can see you' : 'Video hidden from opponent'}
            </button>
          )}
        </div>
        {footer}
      </div>
    </div>
  );
}
