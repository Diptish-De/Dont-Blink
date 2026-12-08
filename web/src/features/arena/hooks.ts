// Glue between the local detector, the camera, WebRTC and the game server.
import { useEffect, useRef, useState } from 'react';
import { GAME, type CameraStatus, type RoomSnapshot, type TrackingState } from '#shared/game.ts';
import { useClientConfig } from '../../lib/config.ts';
import { prefs } from '../../lib/prefs.ts';
import { useStore } from '../../lib/store.ts';
import { camera } from '../camera/camera.ts';
import { engine } from '../detection/engine.ts';
import { game } from '../realtime/socket.ts';
import { PeerLink, type PeerState } from '../webrtc/peer.ts';

const ARMED_STATES = new Set(['armed', 'closing', 'uncertain', 'blinked', 'lost']);

export type LocalVerdict = 'blink' | 'eyes-closed' | 'tracking-lost' | null;

/** Is the local detector calibrated and running well enough to play? */
export function useDetectionReady(): boolean {
  const eng = useStore(engine.store);
  return eng.status === 'running' && eng.detector.calibration !== null && eng.detector.quality.level !== 'poor';
}

function cameraStatusFor(cam: ReturnType<typeof camera.store.get>): CameraStatus {
  if (cam.status === 'active') return 'granted';
  if (cam.status === 'error') return cam.error === 'denied' ? 'denied' : 'unavailable';
  return 'pending';
}

/**
 * Reports camera/calibration state, arms the detector for the live match,
 * sends heartbeats and forwards blink events (once per match).
 */
export function useMatchController(room: RoomSnapshot | null): { localVerdict: LocalVerdict } {
  const cam = useStore(camera.store);
  const eng = useStore(engine.store);
  const { shareVideo } = useStore(prefs);
  const socketStatus = useStore(game.store).status;
  const [localVerdict, setLocalVerdict] = useState<LocalVerdict>(null);

  const phase = room?.phase ?? null;
  const matchId = room?.match?.id ?? null;
  // Keyed on the calibration (which survives brief engine restarts), so a
  // re-attach during the countdown never un-readies the player.
  const calibrated = eng.status !== 'error' && eng.detector.calibration !== null;
  const cameraStatus = cameraStatusFor(cam);

  const seq = useRef(0);
  const reportedFor = useRef<string | null>(null);
  const armedFor = useRef<string | null>(null);

  // Camera permission, consent and calibration → server (also re-sent after reconnects).
  useEffect(() => {
    if (!room || socketStatus !== 'open') return;
    game.send({ type: 'player:camera-status', camera: cameraStatus, shareVideo, calibrated });
  }, [room?.code, socketStatus, cameraStatus, shareVideo, calibrated]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-match tracking state for the opponent's lobby view (only on change).
  const lobbyTracking: TrackingState = !calibrated ? 'idle' : eng.detector.quality.level === 'poor' ? 'uncertain' : 'tracking';
  useEffect(() => {
    if (!room || socketStatus !== 'open' || phase === 'live') return;
    game.send({ type: 'player:tracking-status', matchId: null, state: lobbyTracking, quality: eng.detector.quality.score });
  }, [room?.code, socketStatus, phase, lobbyTracking]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arm on the live phase; disarm otherwise.
  useEffect(() => {
    if (phase === 'live' && matchId) {
      if (armedFor.current === matchId) return;
      armedFor.current = matchId;
      setLocalVerdict(null);
      if (engine.detector.calibration && engine.store.get().status === 'running') {
        engine.detector.arm(performance.now());
      } else {
        // No working detector (e.g. the page was refreshed mid-match): concede
        // honestly rather than sit in the arena unobserved.
        game.send({ type: 'player:tracking-status', matchId, state: 'lost', quality: 0 });
      }
    } else if (ARMED_STATES.has(engine.detector.state)) {
      engine.detector.disarm();
    }
    if (phase !== 'live') armedFor.current = null;
  }, [phase, matchId]);

  // Detector verdicts → server, exactly once per match.
  useEffect(
    () =>
      engine.onEvent((e) => {
        if (e.type !== 'blink' && e.type !== 'eyes-closed' && e.type !== 'tracking-lost') return;
        const r = game.store.get().room;
        const mid = r?.match?.id;
        if (r?.phase !== 'live' || !mid || reportedFor.current === mid) return;
        reportedFor.current = mid;
        setLocalVerdict(e.type);
        game.send({
          type: 'player:blink-event',
          matchId: mid,
          seq: ++seq.current,
          kind: e.type,
          confidence: 'confidence' in e ? e.confidence : 1,
        });
      }),
    [],
  );

  // Heartbeats while live (also immediately when the tab is hidden/shown).
  useEffect(() => {
    if (phase !== 'live' || !matchId) return;
    const beat = () => {
      const st = engine.detector.state;
      const state: TrackingState =
        document.visibilityState === 'hidden' ? 'hidden' : st === 'uncertain' ? 'uncertain' : st === 'lost' ? 'lost' : 'tracking';
      game.send({ type: 'player:tracking-status', matchId, state, quality: engine.store.get().detector.quality.score });
    };
    beat();
    const id = setInterval(beat, GAME.HEARTBEAT_INTERVAL_MS);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [phase, matchId]);

  useEffect(() => {
    if (phase === 'lobby' || phase === 'countdown') setLocalVerdict(null);
  }, [phase]);

  return { localVerdict };
}

/** Peer-to-peer opponent video for the current room. */
export function usePeer(room: RoomSnapshot | null, myId: string | undefined) {
  const config = useClientConfig();
  const cam = useStore(camera.store);
  const { shareVideo } = useStore(prefs);
  const socketStatus = useStore(game.store).status;
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [peerState, setPeerState] = useState<PeerState>('new');
  const linkRef = useRef<PeerLink | null>(null);

  const opponent = room?.players.find((p) => p.userId !== myId) ?? null;
  const opponentId = opponent?.userId ?? null;
  const opponentOnline = !!opponent?.connected;

  useEffect(() => {
    if (!room || !myId || !opponentId || !opponentOnline || !config || socketStatus !== 'open') return;
    const link = new PeerLink({
      iceServers: config.iceServers as RTCIceServer[],
      caller: myId > opponentId,
      send: (data) => game.send({ type: 'rtc:signal', data }),
      onRemoteStream: setRemoteStream,
      onState: setPeerState,
    });
    linkRef.current = link;
    const off = game.on('rtc:signal', (m) => {
      if (m.from === opponentId) void link.handleSignal(m.data);
    });
    const { stream } = camera.store.get();
    link.setLocalStream(prefs.get().shareVideo && stream ? stream : null);
    link.start();
    return () => {
      off();
      link.close();
      linkRef.current = null;
      setRemoteStream(null);
    };
  }, [room?.code, myId, opponentId, opponentOnline, config, socketStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Start/stop sending our video when consent or the camera changes.
  useEffect(() => {
    linkRef.current?.setLocalStream(shareVideo && cam.stream ? cam.stream : null);
  }, [shareVideo, cam.stream]);

  return { remoteStream: opponent?.shareVideo ? remoteStream : null, peerState };
}

/** Milliseconds on the server clock, re-rendering every animation frame while `active`. */
export function useServerNow(active: boolean): number {
  const [now, setNow] = useState(() => game.serverNow());
  useEffect(() => {
    if (!active) return;
    let raf = requestAnimationFrame(function loop() {
      setNow(game.serverNow());
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return now;
}
