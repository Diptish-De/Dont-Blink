import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import { normalizeRoomCode, ROOM_CODE_RE, type PlayerPublic, type RoomSnapshot } from '#shared/game.ts';
import type { RoomEventKind, RoomLeftReason } from '#shared/protocol.ts';
import { Avatar } from '../components/brand/Avatar.tsx';
import { Button } from '../components/ui/Button.tsx';
import { IconArrowLeft, IconCheck, IconVolume, IconVolumeOff, IconX } from '../components/ui/icons.tsx';
import { Badge, Dialog } from '../components/ui/primitives.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { useToast } from '../components/ui/Toast.tsx';
import {
  ConnectionBadge,
  CountdownOverlay,
  InvitePanel,
  LocalTile,
  MatchClock,
  OpponentTile,
  ResultPanel,
} from '../features/arena/components.tsx';
import { useDetectionReady, useMatchController, usePeer, useServerNow } from '../features/arena/hooks.ts';
import { useSession } from '../features/auth/session.tsx';
import { camera } from '../features/camera/camera.ts';
import { engine } from '../features/detection/engine.ts';
import { preloadLandmarker } from '../features/detection/landmarker.ts';
import { game } from '../features/realtime/socket.ts';
import { prefs } from '../lib/prefs.ts';
import { sfx } from '../lib/sound.ts';
import { useStore } from '../lib/store.ts';

const EVENT_TOAST: Partial<Record<RoomEventKind, { title: string; tone: 'info' | 'success' | 'warning' }>> = {
  'opponent-joined': { title: 'Opponent joined', tone: 'success' },
  'opponent-left': { title: 'Your opponent left the room', tone: 'warning' },
  'opponent-disconnected': { title: 'Opponent lost connection — waiting for them', tone: 'warning' },
  'opponent-reconnected': { title: 'Opponent is back', tone: 'success' },
  'countdown-aborted': { title: 'Countdown cancelled — someone wasn’t ready', tone: 'warning' },
  'rematch-declined': { title: 'Rematch declined', tone: 'info' },
};

const LEFT_COPY: Record<RoomLeftReason, { title: string; body: string }> = {
  left: { title: 'You left the room', body: '' },
  'opponent-left': { title: 'Your opponent left', body: 'They walked away before the stare-down. Find someone braver.' },
  'lobby-timeout': { title: 'Nobody got ready in time', body: 'Quick-match lobbies close if both players aren’t ready within 90 seconds.' },
  idle: { title: 'This room expired', body: 'Private rooms close after 30 minutes without activity.' },
  'rematch-expired': { title: 'Rematch window closed', body: 'Nobody accepted a rematch in time.' },
  disconnected: { title: 'You were away too long', body: 'Your seat was released after you lost connection.' },
};

export default function Room({ code: rawCode }: { code: string }) {
  const code = normalizeRoomCode(rawCode);
  const validCode = ROOM_CODE_RE.test(code);
  const { user } = useSession();
  const g = useStore(game.store);
  const { soundOn } = useStore(prefs);
  const navigate = useNavigate();
  const toast = useToast();
  const room = g.room && g.room.code === code ? g.room : null;
  const result = g.result && g.result.roomCode === code ? g.result : null;
  const left = g.left?.code === code ? g.left : null;
  const [joinError, setJoinError] = useState<{ code: string; message: string } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [slowJoin, setSlowJoin] = useState(false);
  const leaving = useRef(false);

  useEffect(() => preloadLandmarker(), []);

  // Join (or re-join after a reconnect) while connected and not seated here.
  useEffect(() => {
    if (!validCode || g.status !== 'open' || room || left || leaving.current) return;
    setJoinError(null);
    game.send({ type: 'room:join', code });
  }, [validCode, g.status, code, !!room, !!left]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (room) return setSlowJoin(false);
    const t = setTimeout(() => setSlowJoin(true), 12_000);
    return () => clearTimeout(t);
  }, [!!room]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () =>
      game.on('error', (e) => {
        if (e.context === 'room:join') setJoinError({ code: e.code, message: e.message });
        else if (e.context === 'player:ready' || e.context === 'match:rematch') toast({ title: e.message, tone: 'warning' });
      }),
    [toast],
  );

  useEffect(
    () =>
      game.on('room:event', (e) => {
        const t = EVENT_TOAST[e.event];
        if (!t) return;
        if (e.event === 'opponent-joined') sfx.found();
        toast({ title: t.title, tone: t.tone, durationMs: 3000 });
      }),
    [toast],
  );

  const { localVerdict } = useMatchController(room);
  const { remoteStream, peerState } = usePeer(room, user?.id);

  const phase = room?.phase;
  const me = room?.players.find((p) => p.userId === user?.id) ?? null;
  const opponent = room?.players.find((p) => p.userId !== user?.id) ?? null;
  const inMatch = phase === 'live' || phase === 'countdown';

  // Guard against accidental exits.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !!room && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (inMatch) setConfirmLeave(true);
    else {
      leaving.current = true;
      game.send({ type: 'room:leave' });
      blocker.proceed();
    }
  }, [blocker.state]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!inMatch) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [inMatch]);

  const leave = (to: string, keepCamera = false) => {
    leaving.current = true;
    if (room) game.send({ type: 'room:leave' });
    game.clearResult();
    game.clearLeft();
    if (!keepCamera) {
      engine.stop();
      camera.stop();
    }
    if (blocker.state === 'blocked') blocker.reset();
    navigate(to);
  };

  const playAgain = () => {
    if (result?.kind === 'private' && room && opponent) {
      game.send({ type: 'match:rematch', accept: true });
      return;
    }
    leave(result?.kind === 'private' ? '/friend' : '/play', true);
  };

  // ── Terminal screens ──
  if (!validCode) {
    return (
      <Message title="That room code isn’t valid" body="Room codes are 6 letters and numbers, like K7Q2XM.">
        <Button onClick={() => leave('/friend')}>Enter a code</Button>
        <Button variant="secondary" onClick={() => leave('/home')}>
          Home
        </Button>
      </Message>
    );
  }
  if (joinError && !room) {
    const copy: Record<string, { title: string; body: string }> = {
      'room-not-found': { title: 'Room not found', body: 'This room doesn’t exist or has already closed. Ask for a fresh invite link.' },
      'room-full': { title: 'This room is full', body: 'Two players are already facing off in here.' },
      'room-closed': { title: 'This room has closed', body: 'Start a new one and send the link.' },
      'already-in-room': { title: 'You’re already in another room', body: 'Leave that room first, then join this one.' },
    };
    const c = copy[joinError.code] ?? { title: 'Couldn’t join the room', body: joinError.message };
    return (
      <Message title={c.title} body={c.body}>
        {joinError.code === 'already-in-room' ? (
          <Button
            onClick={() => {
              game.send({ type: 'room:leave' });
              setTimeout(() => game.send({ type: 'room:join', code }), 300);
              setJoinError(null);
            }}
          >
            Leave it and join this room
          </Button>
        ) : (
          <Button onClick={() => leave('/friend')}>Create a room</Button>
        )}
        <Button variant="secondary" onClick={() => leave('/play', true)}>
          Quick match instead
        </Button>
      </Message>
    );
  }
  if (left && !result) {
    const c = LEFT_COPY[left.reason];
    return (
      <Message title={c.title} body={c.body}>
        <Button onClick={() => leave('/play', true)}>Find a new opponent</Button>
        <Button variant="secondary" onClick={() => leave('/home')}>
          Home
        </Button>
      </Message>
    );
  }
  if (!room && !result) {
    return (
      <Message title={slowJoin ? 'Still connecting…' : 'Entering the arena'} body={slowJoin ? 'The game server is taking a while to answer. Check your connection.' : ''} spinner={!slowJoin}>
        {slowJoin && (
          <>
            <Button onClick={() => window.location.reload()}>Retry</Button>
            <Button variant="secondary" onClick={() => leave('/home')}>
              Home
            </Button>
          </>
        )}
      </Message>
    );
  }

  const showResult = !!result && user && (!room || room.phase === 'result');
  const verifying = room?.phase === 'result' && !result;

  return (
    <div className="relative mx-auto flex min-h-dvh max-w-7xl flex-col px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
      {/* Header */}
      <header className="flex h-16 items-center justify-between gap-3">
        <button
          onClick={() => (inMatch ? setConfirmLeave(true) : leave('/home'))}
          className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-fog-400 hover:text-fog-50"
        >
          <IconArrowLeft size={18} /> {inMatch ? 'Forfeit' : 'Leave'}
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <Badge tone={room?.kind === 'quick' ? 'red' : 'neutral'}>{room?.kind === 'quick' ? 'Quick match' : `Room ${code}`}</Badge>
          {room?.match && <span className="hidden font-mono text-xs text-fog-500 sm:inline">Round {room.match.number}</span>}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden md:block">
            <ConnectionBadge peerState={peerState} hasOpponent={!!opponent} />
          </span>
          <button
            onClick={() => prefs.patch({ soundOn: !soundOn })}
            className="grid size-9 place-items-center rounded-lg text-fog-400 hover:bg-white/[0.05] hover:text-fog-50"
            aria-label={soundOn ? 'Mute sounds' : 'Unmute sounds'}
            aria-pressed={!soundOn}
          >
            {soundOn ? <IconVolume size={18} /> : <IconVolumeOff size={18} />}
          </button>
        </div>
      </header>

      {room && (
        <div className="grid flex-1 content-center items-center gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,17rem)_minmax(0,1fr)] lg:gap-6">
          <div className="order-3 lg:order-1">
            <LocalTile me={me} room={room} verdict={localVerdict} />
          </div>
          <div className="order-2 flex min-h-[8rem] items-center justify-center">
            <CenterColumn room={room} me={me} opponent={opponent} />
          </div>
          <div className="order-1 lg:order-3">
            <OpponentTile opponent={opponent} stream={remoteStream} peerState={peerState} room={room} waitingSlot={<InvitePanel code={code} />} />
          </div>
        </div>
      )}
      <div className="mt-4 flex justify-center md:hidden">
        <ConnectionBadge peerState={peerState} hasOpponent={!!opponent} />
      </div>

      <VersusSplash room={room} myId={user?.id} />

      {/* Result overlay */}
      <AnimatePresence>
        {(showResult || verifying) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ delay: showResult ? 0.5 : 0 }}
            className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-ink-950/75 p-4 backdrop-blur-md"
          >
            {showResult && result && user ? (
              <ResultPanel
                result={result}
                myId={user.id}
                room={room}
                onRematch={() => game.send({ type: 'match:rematch', accept: true })}
                onPlayAgain={playAgain}
                onExit={() => leave('/home')}
              />
            ) : (
              <div className="flex flex-col items-center gap-3">
                <Spinner className="size-8 text-blood-500" />
                <p className="eyebrow">Verifying result</p>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <Dialog open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Forfeit the match?">
        <p className="text-fog-400">Leaving now counts as a loss. Your opponent wins by forfeit.</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              setConfirmLeave(false);
              if (blocker.state === 'blocked') blocker.reset();
            }}
          >
            Keep staring
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmLeave(false);
              leave('/home');
            }}
          >
            Forfeit
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function CenterColumn({ room, me, opponent }: { room: RoomSnapshot; me: PlayerPublic | null; opponent: PlayerPublic | null }) {
  const detectionReady = useDetectionReady();
  const now = useServerNow(room.phase === 'lobby' && room.deadline !== null);

  if (room.phase === 'countdown' && room.match) return <CountdownOverlay startsAt={room.match.startsAt} />;
  if ((room.phase === 'live' || room.phase === 'result') && room.match?.startedAt) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <MatchClock startedAt={room.match.startedAt} frozenAt={room.phase === 'result' ? (room.lastResult?.endedAt ?? null) : null} />
        <p className="text-sm text-fog-400">{room.match.adjudicating ? 'Blink detected — verifying…' : 'First blink loses.'}</p>
      </div>
    );
  }
  if (room.phase === 'waiting') {
    return (
      <div className="text-center">
        <p className="font-display text-5xl text-blood-500">VS</p>
        <p className="mt-2 max-w-[15rem] text-sm text-fog-400">Get your camera ready while you wait. The match starts when you’re both ready.</p>
      </div>
    );
  }
  if (room.phase !== 'lobby' || !me) return null;

  const camOk = me.camera === 'granted';
  const calOk = me.calibrated && detectionReady;
  const canReady = camOk && calOk;
  const secondsLeft = room.deadline ? Math.max(0, Math.ceil((room.deadline - now) / 1000)) : null;

  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-4 text-center">
      <p className="font-display text-5xl text-blood-500">VS</p>
      <ul className="w-full space-y-2 text-left text-sm">
        <Check ok={camOk} label="Camera on" />
        <Check ok={calOk} label="Eyes locked in" />
        <Check ok={!!opponent?.ready} label={opponent ? `${opponent.username} ready` : 'Opponent ready'} pending />
      </ul>
      <Button
        size="lg"
        className="w-full"
        variant={me.ready ? 'secondary' : 'primary'}
        disabled={!canReady && !me.ready}
        onClick={() => game.send({ type: 'player:ready', ready: !me.ready })}
        icon={me.ready ? <IconCheck size={18} /> : undefined}
      >
        {me.ready ? 'Ready — tap to cancel' : 'I’m ready'}
      </Button>
      <p className="text-xs text-fog-500">
        {!canReady ? 'Finish the camera check to ready up.' : me.ready ? 'Waiting for your opponent…' : 'Countdown starts when you’re both ready.'}
        {secondsLeft !== null && ` · ${secondsLeft}s left`}
      </p>
    </div>
  );
}

function Check({ ok, label, pending }: { ok: boolean; label: string; pending?: boolean }) {
  return (
    <li className="flex items-center gap-2.5 rounded-xl bg-ink-850 px-3 py-2.5 ring-1 ring-white/[0.06]">
      <span className={`grid size-5 place-items-center rounded-full ${ok ? 'bg-mint-400 text-ink-950' : 'bg-white/10 text-fog-500'}`}>
        {ok ? <IconCheck size={13} strokeWidth={3} /> : pending ? <Spinner className="size-3" /> : <IconX size={12} />}
      </span>
      <span className={ok ? 'text-fog-50' : 'text-fog-400'}>{label}</span>
    </li>
  );
}

/** "FACE-OFF" splash when two players first meet in the lobby. */
function VersusSplash({ room, myId }: { room: RoomSnapshot | null; myId?: string }) {
  const [show, setShow] = useState(false);
  const shownFor = useRef<string | null>(null);
  const pair = room && room.players.length === 2 ? room.players.map((p) => p.userId).sort().join(':') : null;
  useEffect(() => {
    if (!pair || shownFor.current === pair || room?.phase !== 'lobby') return;
    shownFor.current = pair;
    setShow(true);
    const t = setTimeout(() => setShow(false), 1600);
    return () => clearTimeout(t);
  }, [pair]); // eslint-disable-line react-hooks/exhaustive-deps
  const me = room?.players.find((p) => p.userId === myId);
  const opp = room?.players.find((p) => p.userId !== myId);
  return (
    <AnimatePresence>
      {show && me && opp && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-ink-950/85 backdrop-blur-sm"
          aria-hidden
        >
          <div className="flex flex-col items-center gap-4 px-6 sm:flex-row sm:gap-12">
            <motion.div initial={{ x: -120, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }} className="flex flex-col items-center gap-3">
              <Avatar avatar={me.avatar} size={96} ring />
              <p className="font-display max-w-[80vw] truncate text-3xl sm:max-w-[18rem]">{me.username}</p>
            </motion.div>
            <motion.p initial={{ scale: 2.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.2, type: 'spring', stiffness: 300, damping: 15 }} className="font-display text-6xl text-blood-500 sm:text-8xl">
              VS
            </motion.p>
            <motion.div initial={{ x: 120, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }} className="flex flex-col items-center gap-3">
              <Avatar avatar={opp.avatar} size={96} />
              <p className="font-display max-w-[80vw] truncate text-3xl sm:max-w-[18rem]">{opp.username}</p>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Message({ title, body, children, spinner }: { title: string; body?: string; children?: ReactNode; spinner?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      {spinner && <Spinner className="mb-2 size-8 text-blood-500" />}
      <h1 className="font-display text-[clamp(2.8rem,8vw,4.5rem)]">{title}</h1>
      {body && <p className="max-w-md text-fog-400">{body}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-3">{children}</div>}
    </div>
  );
}
