// WebSocket client for the game server: reconnects with backoff, keeps a
// server-clock offset for synchronised countdowns/timers, mirrors the
// authoritative room snapshot, and exposes one-off events for effects.
import type { MatchResult, RoomSnapshot, SessionUser } from '#shared/game.ts';
import type { ClientMessage, ErrorCode, RoomLeftReason, ServerMessage, ServerMessageOf, ServerMessageType } from '#shared/protocol.ts';
import { Store } from '../../lib/store.ts';

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'superseded' | 'unauthorized';

export interface GameState {
  status: SocketStatus;
  user: SessionUser | null;
  room: RoomSnapshot | null;
  queue: { since: number; timeoutAt: number } | null;
  matchmakingTimedOut: boolean;
  found: ServerMessageOf<'matchmaking:found'> | null;
  /** Latest verified result (kept after the room closes). */
  result: MatchResult | null;
  left: { code: string; reason: RoomLeftReason } | null;
  resumeRoom: string | null;
  /** serverTime − localTime, in ms. */
  clockOffset: number;
  rtt: number | null;
  lastError: { code: ErrorCode; message: string; context?: string; at: number } | null;
  /** A blink report is being adjudicated (instant feedback before the result). */
  blinkPending: { matchId: string; userId: string } | null;
}

const INITIAL: GameState = {
  status: 'idle',
  user: null,
  room: null,
  queue: null,
  matchmakingTimedOut: false,
  found: null,
  result: null,
  left: null,
  resumeRoom: null,
  clockOffset: 0,
  rtt: null,
  lastError: null,
  blinkPending: null,
};

type Handler<T extends ServerMessageType> = (msg: ServerMessageOf<T>) => void;

class GameSocket {
  readonly store = new Store<GameState>(INITIAL);
  private ws: WebSocket | null = null;
  private wanted = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private bestRtt = Infinity;
  private readonly handlers = new Map<ServerMessageType, Set<(msg: ServerMessage) => void>>();

  /** Server clock now (ms epoch). */
  serverNow(): number {
    return Date.now() + this.store.get().clockOffset;
  }

  connect(): void {
    this.wanted = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.open();
  }

  disconnect(): void {
    this.wanted = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.reconnectTimer = null;
    this.syncTimer = null;
    this.ws?.close(1000, 'client disconnect');
    this.ws = null;
    this.store.set({ ...INITIAL });
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  on<T extends ServerMessageType>(type: T, handler: Handler<T>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler as (msg: ServerMessage) => void);
    return () => set.delete(handler as (msg: ServerMessage) => void);
  }

  clearResult(): void {
    this.store.patch({ result: null, blinkPending: null });
  }

  clearLeft(): void {
    this.store.patch({ left: null });
  }

  clearFound(): void {
    this.store.patch({ found: null, matchmakingTimedOut: false });
  }

  private open(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.store.patch({ status: this.attempt === 0 ? 'connecting' : 'reconnecting' });

    ws.onopen = () => {
      this.attempt = 0;
      this.bestRtt = Infinity;
      this.syncClock(5);
      if (this.syncTimer) clearInterval(this.syncTimer);
      this.syncTimer = setInterval(() => this.syncClock(2), 20_000);
    };
    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      this.reduce(msg);
      this.handlers.get(msg.type)?.forEach((h) => h(msg));
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.syncTimer) clearInterval(this.syncTimer);
      if (ev.code === 4000) return this.store.patch({ status: 'superseded' });
      if (ev.code === 4401 || ev.code === 1008) return this.store.patch({ status: 'unauthorized' });
      if (!this.wanted) return this.store.patch({ status: 'idle' });
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose follows; nothing else to do
    };
  }

  private scheduleReconnect(): void {
    this.store.patch({ status: 'reconnecting' });
    const delay = Math.min(8000, 500 * 2 ** this.attempt) + Math.random() * 250;
    this.attempt += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wanted) this.open();
    }, delay);
  }

  /** Resumes after "opened in another tab". */
  takeOver(): void {
    this.attempt = 0;
    this.wanted = true;
    this.open();
  }

  private syncClock(samples: number): void {
    for (let i = 0; i < samples; i++) {
      setTimeout(() => this.send({ type: 'ping', t: Date.now() }), i * 150);
    }
  }

  private reduce(msg: ServerMessage): void {
    const s = this.store;
    switch (msg.type) {
      case 'welcome':
        s.patch({
          status: 'open',
          user: msg.user,
          resumeRoom: msg.resumeRoom,
          clockOffset: msg.serverTime - Date.now(),
          queue: msg.queued ? s.get().queue : null,
        });
        break;
      case 'pong': {
        const now = Date.now();
        const rtt = now - msg.t;
        if (rtt <= this.bestRtt * 1.5 || this.bestRtt === Infinity) {
          this.bestRtt = Math.min(this.bestRtt, rtt);
          s.patch({ rtt, clockOffset: msg.serverTime - (msg.t + rtt / 2) });
        } else {
          s.patch({ rtt });
        }
        break;
      }
      case 'matchmaking:searching':
        s.patch({ queue: { since: msg.since, timeoutAt: msg.timeoutAt }, matchmakingTimedOut: false, found: null });
        break;
      case 'matchmaking:found':
        s.patch({ queue: null, found: msg, result: null, left: null });
        break;
      case 'matchmaking:timeout':
        s.patch({ queue: null, matchmakingTimedOut: true });
        break;
      case 'matchmaking:cancelled':
        s.patch({ queue: null });
        break;
      case 'room:state': {
        const prev = s.get().room;
        // A new match started: clear the previous round's transient state.
        const newRound = msg.room.match && prev?.match?.id !== msg.room.match.id;
        s.patch({
          room: msg.room,
          resumeRoom: null,
          left: null,
          ...(newRound ? { blinkPending: null, result: null } : {}),
        });
        break;
      }
      case 'room:left':
        if (s.get().room?.code === msg.code || !s.get().room) s.patch({ room: null, left: { code: msg.code, reason: msg.reason } });
        break;
      case 'match:blink-received':
        s.patch({ blinkPending: { matchId: msg.matchId, userId: msg.userId } });
        break;
      case 'match:end':
        s.patch({ result: msg.result, blinkPending: null });
        break;
      case 'error':
        s.patch({ lastError: { code: msg.code, message: msg.message, context: msg.context, at: Date.now() } });
        if (msg.code === 'superseded') s.patch({ status: 'superseded' });
        break;
      default:
        break;
    }
  }
}

export const game = new GameSocket();
