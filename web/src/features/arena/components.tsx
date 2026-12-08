import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { GAME, type MatchResult, type PlayerPublic, type RoomSnapshot } from '#shared/game.ts';
import { Avatar } from '../../components/brand/Avatar.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { IconAlert, IconCamera, IconCameraOff, IconCheck, IconCopy, IconLink, IconShare, IconTrophy } from '../../components/ui/icons.tsx';
import { Badge, StatusDot } from '../../components/ui/primitives.tsx';
import { Spinner } from '../../components/ui/Spinner.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { formatClock, formatStare } from '../../lib/format.ts';
import { sfx } from '../../lib/sound.ts';
import { useStore } from '../../lib/store.ts';
import { camera } from '../camera/camera.ts';
import { CameraPanel, ISSUE_TEXT, LocalVideo } from '../camera/CameraPanel.tsx';
import { engine } from '../detection/engine.ts';
import { game } from '../realtime/socket.ts';
import type { PeerState } from '../webrtc/peer.ts';
import { resultCopy } from './copy.ts';
import { useServerNow, type LocalVerdict } from './hooks.ts';

// ─── Tiles ────────────────────────────────────────────────────────────────────

function NamePlate({ player, label, you }: { player: PlayerPublic | null; label: string; you?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 rounded-full bg-black/55 py-1 pl-1 pr-3.5 backdrop-blur-md">
      {player ? <Avatar avatar={player.avatar} size={28} /> : <span className="size-7 rounded-full bg-white/10" />}
      <div className="leading-tight">
        <p className="max-w-[9rem] truncate text-sm font-semibold">{player?.username ?? '—'}</p>
        <p className="font-mono text-[0.6rem] uppercase tracking-[0.18em] text-fog-400">
          {label}
        </p>
      </div>
    </div>
  );
}

function TileFrame({ children, className = '', alert = false }: { children: ReactNode; className?: string; alert?: boolean }) {
  return (
    <div
      className={`relative overflow-hidden rounded-[1.4rem] bg-ink-900 ring-1 transition-shadow duration-300 ${
        alert ? 'ring-blood-500 shadow-[0_0_0_4px_rgba(255,52,52,0.25)]' : 'ring-white/[0.08]'
      } ${className}`}
    >
      {children}
      <div className="viewfinder pointer-events-none absolute inset-3 opacity-70" />
    </div>
  );
}

function BlinkFlash({ show, text }: { show: boolean; text: string }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-blood-500/35 backdrop-grayscale"
        >
          <motion.span
            initial={{ scale: 1.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 400, damping: 18 }}
            className="font-display text-[clamp(3rem,9vw,7rem)] text-white drop-shadow-[0_6px_30px_rgba(0,0,0,0.6)]"
          >
            {text}
          </motion.span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function LocalTile({ me, room, verdict, className = '' }: { me: PlayerPublic | null; room: RoomSnapshot; verdict: LocalVerdict; className?: string }) {
  const cam = useStore(camera.store);
  const eng = useStore(engine.store);
  const det = eng.detector;
  const live = room.phase === 'live';
  const uncertain = live && det.state === 'uncertain';
  const blinkPending = useStore(game.store).blinkPending;
  const iBlinked = verdict !== null || (blinkPending?.userId === me?.userId && live);

  if (cam.status !== 'active') {
    return (
      <div className={className}>
        <CameraPanel className="h-full" />
      </div>
    );
  }

  return (
    <TileFrame className={`aspect-[4/3] ${className}`} alert={uncertain || iBlinked}>
      <LocalVideo />
      <div className="absolute left-3 top-3 z-20">
        <NamePlate player={me} label="You" you />
      </div>
      <div className="absolute right-3 top-3 z-20">
        <DetectionChip />
      </div>
      {room.phase !== 'live' && room.phase !== 'countdown' && det.calibration === null && (
        <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 to-transparent p-4 pt-10">
          {det.state === 'calibrating' ? (
            <>
              <p className="text-sm font-semibold">Calibrating — hold still, eyes open</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-blood-500 transition-[width]" style={{ width: `${Math.round(det.calibrationProgress * 100)}%` }} />
              </div>
            </>
          ) : eng.status === 'loading' ? (
            <p className="flex items-center gap-2 text-sm">
              <Spinner className="size-4 text-blood-500" /> Loading the eye tracker…
            </p>
          ) : (
            <p className="text-sm font-medium text-amber-400">{det.quality.issues[0] ? ISSUE_TEXT[det.quality.issues[0]] : 'Look at the camera'}</p>
          )}
        </div>
      )}
      {uncertain && (
        <div className="absolute inset-x-0 bottom-0 z-20 bg-blood-600/90 px-4 py-3 text-center">
          <p className="font-display-wide text-sm">Tracking lost — look at the camera</p>
          <p className="tabular font-mono text-xs text-white/80">{((det.graceRemainingMs ?? 0) / 1000).toFixed(1)}s before you forfeit</p>
        </div>
      )}
      <BlinkFlash show={iBlinked && (live || room.phase === 'result')} text={verdict === 'tracking-lost' ? 'Lost you' : 'Blink!'} />
    </TileFrame>
  );
}

export function DetectionChip() {
  const eng = useStore(engine.store);
  const st = eng.detector.state;
  const q = eng.detector.quality.level;
  let tone: 'green' | 'amber' | 'red' | 'gray' = 'gray';
  let text = 'Starting';
  if (eng.status === 'error') [tone, text] = ['red', 'Tracker error'];
  else if (st === 'calibrating') [tone, text] = ['amber', 'Calibrating'];
  else if (st === 'searching') [tone, text] = ['amber', 'Finding face'];
  else if (st === 'uncertain') [tone, text] = ['red', 'Tracking lost'];
  else if (st === 'blinked') [tone, text] = ['red', 'Blink detected'];
  else if (st === 'lost') [tone, text] = ['red', 'Lost'];
  else if (st === 'armed' || st === 'closing') [tone, text] = ['green', 'Eyes open'];
  else if (st === 'ready') [tone, text] = [q === 'good' ? 'green' : 'amber', q === 'good' ? 'Locked in' : 'Locked in · check tips'];
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium backdrop-blur-md" role="status" aria-live="polite">
      <StatusDot tone={tone} pulse={st === 'armed' || st === 'closing'} />
      {text}
    </span>
  );
}

function RemoteVideo({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = stream;
    void v.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} muted playsInline autoPlay className="h-full w-full object-cover" />;
}

const TRACKING_LABEL: Record<PlayerPublic['tracking'], { tone: 'green' | 'amber' | 'red' | 'gray'; text: string }> = {
  idle: { tone: 'gray', text: 'Setting up' },
  tracking: { tone: 'green', text: 'Eyes open' },
  uncertain: { tone: 'amber', text: 'Tracking unsteady' },
  lost: { tone: 'red', text: 'Tracking lost' },
  hidden: { tone: 'red', text: 'Tab hidden' },
};

export function OpponentTile({
  opponent,
  stream,
  peerState,
  room,
  className = '',
  waitingSlot,
}: {
  opponent: PlayerPublic | null;
  stream: MediaStream | null;
  peerState: PeerState;
  room: RoomSnapshot;
  className?: string;
  waitingSlot?: ReactNode;
}) {
  const blinkPending = useStore(game.store).blinkPending;
  const theyBlinked =
    (blinkPending && opponent && blinkPending.userId === opponent.userId && room.phase === 'live') ||
    (room.phase === 'result' && room.lastResult && room.lastResult.loserId === opponent?.userId && room.lastResult.endReason === 'blink');

  if (!opponent) {
    return <TileFrame className={`aspect-[4/3] ${className}`}>{waitingSlot}</TileFrame>;
  }
  const tracking = TRACKING_LABEL[opponent.tracking];
  return (
    <TileFrame className={`aspect-[4/3] ${className}`} alert={!!theyBlinked}>
      {stream ? (
        <RemoteVideo stream={stream} />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_50%_40%,rgba(255,255,255,0.05),transparent_60%)] p-6 text-center">
          <Avatar avatar={opponent.avatar} size={112} />
          <p className="flex items-center gap-2 text-sm text-fog-400">
            {opponent.shareVideo ? (
              peerState === 'failed' ? (
                <>
                  <IconAlert size={16} /> Video couldn’t connect on this network
                </>
              ) : (
                <>
                  <Spinner className="size-4" /> Connecting video…
                </>
              )
            ) : (
              <>
                <IconCameraOff size={16} /> {opponent.username} keeps their camera private
              </>
            )}
          </p>
        </div>
      )}
      <div className="absolute left-3 top-3 z-20">
        <NamePlate player={opponent} label="Opponent" />
      </div>
      <div className="absolute right-3 top-3 z-20 flex flex-col items-end gap-1.5">
        {!opponent.connected ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium text-amber-400 backdrop-blur-md">
            <Spinner className="size-3" /> Reconnecting
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium backdrop-blur-md">
            <StatusDot tone={tracking.tone} pulse={opponent.tracking === 'tracking' && room.phase === 'live'} />
            {room.phase === 'live' || opponent.calibrated ? tracking.text : opponent.camera === 'granted' ? 'Calibrating' : 'Camera off'}
          </span>
        )}
      </div>
      {(room.phase === 'lobby' || room.phase === 'waiting') && opponent.ready && (
        <div className="absolute inset-x-0 bottom-0 z-20 flex justify-center bg-gradient-to-t from-black/80 to-transparent p-4 pt-10">
          <Badge tone="green">
            <IconCheck size={13} /> Ready
          </Badge>
        </div>
      )}
      <BlinkFlash show={!!theyBlinked} text="Blink!" />
    </TileFrame>
  );
}

// ─── Center column pieces ─────────────────────────────────────────────────────

export function CountdownOverlay({ startsAt }: { startsAt: number }) {
  const now = useServerNow(true);
  const remaining = startsAt - now;
  const n = Math.ceil(remaining / 1000);
  const label = remaining > 0 ? String(Math.min(3, Math.max(1, n))) : 'Stare!';
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === label) return;
    last.current = label;
    if (label === 'Stare!') sfx.go();
    else sfx.tick();
  }, [label]);
  return (
    <div className="flex flex-col items-center" aria-live="assertive">
      <p className="eyebrow mb-2">Get ready</p>
      <AnimatePresence mode="popLayout">
        <motion.span
          key={label}
          initial={{ scale: 1.8, opacity: 0, filter: 'blur(8px)' }}
          animate={{ scale: 1, opacity: 1, filter: 'blur(0px)' }}
          exit={{ scale: 0.6, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20 }}
          className={`font-display tabular leading-none ${label === 'Stare!' ? 'text-[clamp(3.5rem,9vw,6.5rem)] text-blood-500' : 'text-[clamp(6rem,16vw,12rem)]'}`}
        >
          {label}
        </motion.span>
      </AnimatePresence>
      <p className="mt-2 text-sm text-fog-400">Eyes open. Don’t blink.</p>
    </div>
  );
}

export function MatchClock({ startedAt, frozenAt }: { startedAt: number; frozenAt?: number | null }) {
  const now = useServerNow(!frozenAt);
  const elapsed = Math.max(0, (frozenAt ?? now) - startedAt);
  const remaining = GAME.MAX_MATCH_MS - elapsed;
  // Heartbeat thump every ~1.2 s while staring.
  const beat = useRef(0);
  useEffect(() => {
    if (frozenAt) return;
    const n = Math.floor(elapsed / 1200);
    if (n > beat.current) {
      beat.current = n;
      sfx.heartbeat();
    }
  }, [elapsed, frozenAt]);
  return (
    <div className="flex flex-col items-center">
      <p className="eyebrow">Staring</p>
      <p className="font-mono tabular mt-1 text-[clamp(2.4rem,6vw,4rem)] font-semibold leading-none tracking-tight">{formatClock(elapsed)}</p>
      {remaining < 30_000 && !frozenAt && <p className="mt-2 font-mono text-xs text-amber-400">Time limit in {Math.ceil(remaining / 1000)}s</p>}
    </div>
  );
}

export function ConnectionBadge({ peerState, hasOpponent }: { peerState: PeerState; hasOpponent: boolean }) {
  const g = useStore(game.store);
  const tone = g.status === 'open' ? (g.rtt !== null && g.rtt > 250 ? 'amber' : 'green') : g.status === 'reconnecting' ? 'amber' : 'red';
  return (
    <div className="flex items-center gap-3 text-xs text-fog-400">
      <span className="inline-flex items-center gap-1.5" title="Connection to the game server">
        <StatusDot tone={tone} pulse={g.status !== 'open'} />
        {g.status === 'open' ? (g.rtt !== null ? `${Math.round(g.rtt)} ms` : 'Online') : g.status === 'reconnecting' ? 'Reconnecting…' : 'Offline'}
      </span>
      {hasOpponent && (
        <span className="inline-flex items-center gap-1.5" title="Peer-to-peer video">
          <IconCamera size={14} />
          {peerState === 'connected' ? 'Video live' : peerState === 'failed' ? 'Video unavailable' : peerState === 'closed' || peerState === 'new' ? 'No video' : 'Video connecting'}
        </span>
      )}
    </div>
  );
}

export function InvitePanel({ code }: { code: string }) {
  const toast = useToast();
  const link = `${location.origin}/room/${code}`;
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${what} copied`, tone: 'success', durationMs: 2000 });
    } catch {
      toast({ title: 'Couldn’t copy', description: text, tone: 'warning' });
    }
  };
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'STARE OFF', text: 'I challenge you to a staring contest. Don’t blink.', url: link });
        return;
      } catch {
        return; // cancelled
      }
    }
    void copy(link, 'Invite link');
  };
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="relative grid size-16 place-items-center">
        <span className="animate-pulse-ring absolute inset-0 rounded-full bg-blood-500/25" />
        <span className="animate-pulse-ring absolute inset-0 rounded-full bg-blood-500/20 [animation-delay:0.6s]" />
        <span className="relative size-4 rounded-full bg-blood-500" />
      </div>
      <div>
        <p className="font-display text-4xl">Waiting for your rival</p>
        <p className="mt-1 text-sm text-fog-400">Send them the code or link.</p>
      </div>
      <button
        onClick={() => void copy(code, 'Room code')}
        className="group rounded-2xl bg-black/30 px-6 py-3 ring-1 ring-white/10 transition hover:ring-white/30"
        aria-label={`Room code ${code.split('').join(' ')}. Copy`}
      >
        <span className="font-mono text-4xl font-semibold tracking-[0.3em] text-fog-50">{code}</span>
        <span className="mt-1 flex items-center justify-center gap-1.5 text-xs text-fog-500 group-hover:text-fog-300">
          <IconCopy size={13} /> Tap to copy
        </span>
      </button>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" variant="secondary" icon={<IconLink size={16} />} onClick={() => void copy(link, 'Invite link')}>
          Copy link
        </Button>
        <Button size="sm" icon={<IconShare size={16} />} onClick={() => void share()}>
          Share invite
        </Button>
      </div>
    </div>
  );
}

// ─── Result ───────────────────────────────────────────────────────────────────

export function ResultPanel({
  result,
  myId,
  room,
  onRematch,
  onPlayAgain,
  onExit,
}: {
  result: MatchResult;
  myId: string;
  room: RoomSnapshot | null;
  onRematch: () => void;
  onPlayAgain: () => void;
  onExit: () => void;
}) {
  const copy = resultCopy(result, myId);
  const me = result.players.find((p) => p.userId === myId);
  const opp = result.players.find((p) => p.userId !== myId);
  const mySeat = room?.players.find((p) => p.userId === myId);
  const oppSeat = room?.players.find((p) => p.userId !== myId);
  const opponentHere = !!room && room.phase === 'result' && !!oppSeat;
  const iAccepted = mySeat?.rematch === true;
  const theyAccepted = oppSeat?.rematch === true;
  const theyDeclined = oppSeat?.rematch === false;

  useEffect(() => {
    if (copy.outcome === 'win') sfx.win();
    else if (copy.outcome === 'loss') sfx.lose();
  }, [result.matchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const outcomeColor = copy.outcome === 'win' ? 'text-mint-400' : copy.outcome === 'loss' ? 'text-blood-500' : 'text-amber-400';

  return (
    <motion.div
      initial={{ opacity: 0, y: 20, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 220, damping: 24 }}
      className="surface relative w-full max-w-xl overflow-hidden p-6 text-center shadow-2xl shadow-black/70 sm:p-9"
      role="dialog"
      aria-label="Match result"
    >
      <div
        className={`pointer-events-none absolute inset-0 ${
          copy.outcome === 'win'
            ? 'bg-[radial-gradient(70%_50%_at_50%_0%,rgba(66,211,146,0.18),transparent)]'
            : copy.outcome === 'loss'
              ? 'bg-[radial-gradient(70%_50%_at_50%_0%,rgba(255,52,52,0.2),transparent)]'
              : 'bg-[radial-gradient(70%_50%_at_50%_0%,rgba(255,176,32,0.16),transparent)]'
        }`}
      />
      <motion.div initial={{ scale: 0.4, rotate: -8, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ delay: 0.12, type: 'spring', stiffness: 260, damping: 14 }}>
        <span className={`font-display-wide inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm ring-1 ${outcomeColor} ring-current`}>
          {copy.outcome === 'win' && <IconTrophy size={16} />}
          {copy.badge}
        </span>
      </motion.div>
      <h2 className="font-display mt-5 text-[clamp(2.8rem,8vw,4.6rem)]">{copy.headline}</h2>
      <p className="mt-2 text-fog-400">{copy.detail}</p>

      <dl className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/[0.06] text-left">
        <div className="bg-ink-850 p-4">
          <dt className="text-xs uppercase tracking-wider text-fog-500">Stare</dt>
          <dd className="font-mono tabular mt-1 text-2xl font-semibold">{formatStare(result.durationMs)}</dd>
        </div>
        <div className="bg-ink-850 p-4">
          <dt className="text-xs uppercase tracking-wider text-fog-500">Opponent</dt>
          <dd className="mt-1 flex items-center gap-2 truncate text-base font-semibold">
            {opp && <Avatar avatar={opp.avatar} size={24} />}
            <span className="truncate">{opp?.username ?? '—'}</span>
          </dd>
        </div>
      </dl>

      {me?.personalBest && (
        <p className="mt-4 rounded-xl bg-mint-400/10 px-4 py-2.5 text-sm font-semibold text-mint-400 ring-1 ring-mint-400/25">New personal best!</p>
      )}
      {!result.persisted && <p className="mt-4 text-sm text-amber-400">This result couldn’t be saved, so your stats weren’t updated.</p>}

      <div className="mt-8 flex flex-col gap-3">
        {opponentHere ? (
          <Button size="lg" onClick={onRematch} disabled={iAccepted || theyDeclined} loading={iAccepted && !theyAccepted}>
            {theyDeclined ? 'Rematch declined' : iAccepted ? 'Waiting for opponent…' : theyAccepted ? 'Accept rematch' : 'Rematch'}
          </Button>
        ) : (
          <p className="text-sm text-fog-500">Your opponent has left.</p>
        )}
        {theyAccepted && !iAccepted && <p className="-mt-1 text-sm font-medium text-mint-400">{opp?.username} wants a rematch!</p>}
        <Button variant="secondary" size="lg" onClick={onPlayAgain}>
          {result.kind === 'quick' ? 'Find a new opponent' : 'Play again'}
        </Button>
        <button onClick={onExit} className="mt-1 text-sm text-fog-500 hover:text-fog-50">
          Back home
        </button>
      </div>
    </motion.div>
  );
}
