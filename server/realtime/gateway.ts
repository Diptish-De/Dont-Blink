// WebSocket gateway: authenticates sockets, validates every message against the
// shared protocol, rate-limits, measures latency and routes to the matchmaker
// and the room a player is seated in.
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { normalizeRoomCode, ROOM_CODE_RE, type SessionUser } from '#shared/game.ts';
import {
  clientMessageSchema,
  PROTOCOL_VERSION,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '#shared/protocol.ts';
import type { MatchResult } from '#shared/game.ts';
import type { MatchEndInput } from '../services/results.ts';
import { Matchmaker } from './matchmaker.ts';
import type { PlayerProfile, Room } from './room.ts';
import { RoomManager } from './rooms.ts';

interface Conn {
  id: number;
  ws: WebSocket;
  userId: string;
  rtt: number;
  rttSamples: number;
  pingSentAt: number;
  missedPongs: number;
  tokens: number;
  refilledAt: number;
  violations: number;
}

export interface RealtimeDeps {
  loadProfile(userId: string): Promise<PlayerProfile | null>;
  finishMatch(input: MatchEndInput): Promise<MatchResult>;
  onRoomCreated?: (room: Room) => void;
  onRoomClosed?: (room: Room) => void;
  log: (msg: string, data?: Record<string, unknown>) => void;
}

const PING_INTERVAL_MS = 2000;
const MAX_MISSED_PONGS = 3;
const BUCKET_CAPACITY = 60;
const BUCKET_REFILL_PER_SEC = 30;
const MAX_VIOLATIONS = 20;
const DEFAULT_RTT_MS = 100;

export class Realtime {
  readonly rooms: RoomManager;
  readonly matchmaker: Matchmaker;
  private readonly conns = new Map<string, Conn>();
  private nextConnId = 1;
  private readonly pinger: ReturnType<typeof setInterval>;

  private readonly deps: RealtimeDeps;

  constructor(deps: RealtimeDeps) {
    this.deps = deps;
    this.rooms = new RoomManager({
      send: (userId, msg) => this.send(userId, msg),
      rttOf: (userId) => this.rttOf(userId),
      finishMatch: deps.finishMatch,
      onRoomCreated: deps.onRoomCreated,
      onRoomClosed: deps.onRoomClosed,
      log: deps.log,
    });
    this.matchmaker = new Matchmaker({
      send: (userId, msg) => this.send(userId, msg),
      pair: (a, b) => this.pair(a, b),
    });
    this.pinger = setInterval(() => this.pingAll(), PING_INTERVAL_MS);
    this.pinger.unref?.();
  }

  get onlineCount(): number {
    return this.conns.size;
  }

  isOnline(userId: string): boolean {
    return this.conns.has(userId);
  }

  send(userId: string, msg: ServerMessage): void {
    const conn = this.conns.get(userId);
    if (conn && conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  }

  rttOf(userId: string): number {
    return this.conns.get(userId)?.rtt ?? DEFAULT_RTT_MS;
  }

  /** Disconnects all sockets of a user (logout, account deletion). */
  disconnectUser(userId: string): void {
    this.conns.get(userId)?.ws.close(4401, 'signed out');
  }

  shutdown(): void {
    clearInterval(this.pinger);
    this.matchmaker.stop();
    this.rooms.closeAll();
    for (const c of this.conns.values()) c.ws.close(1001, 'server shutting down');
    this.conns.clear();
  }

  register(
    app: FastifyInstance,
    authenticate: (cookieHeader: string | undefined, origin: string | undefined, host: string | undefined) => Promise<SessionUser | null>,
  ): void {
    app.get(
      '/ws',
      {
        websocket: true,
        preValidation: async (req, reply) => {
          const user = await authenticate(req.headers.cookie, req.headers.origin, req.headers.host);
          if (!user) {
            await reply.code(401).send({ error: { code: 'unauthorized', message: 'Sign in or play as a guest first.' } });
            return;
          }
          (req as unknown as { stareUser: SessionUser }).stareUser = user;
        },
      },
      (socket, req) => {
        const user = (req as unknown as { stareUser: SessionUser }).stareUser;
        this.attach(socket, user);
      },
    );
  }

  attach(ws: WebSocket, user: SessionUser): void {
    const conn: Conn = {
      id: this.nextConnId++,
      ws,
      userId: user.id,
      rtt: DEFAULT_RTT_MS,
      rttSamples: 0,
      pingSentAt: 0,
      missedPongs: 0,
      tokens: BUCKET_CAPACITY,
      refilledAt: Date.now(),
      violations: 0,
    };

    const previous = this.conns.get(user.id);
    this.conns.set(user.id, conn);
    if (previous) {
      // Latest tab wins; the previous socket's close is ignored below.
      this.sendTo(previous, { type: 'error', code: 'superseded', message: 'STARE OFF was opened in another tab.' });
      previous.ws.close(4000, 'superseded');
    }

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return this.violation(conn, 'bad-request', 'Binary frames are not supported.');
      void this.onMessage(conn, raw.toString());
    });
    ws.on('pong', () => {
      if (conn.pingSentAt) {
        const sample = Date.now() - conn.pingSentAt;
        conn.rtt = conn.rttSamples === 0 ? sample : conn.rtt * 0.7 + sample * 0.3;
        conn.rttSamples += 1;
      }
      conn.missedPongs = 0;
    });
    ws.on('close', () => {
      if (this.conns.get(user.id)?.id !== conn.id) return;
      this.conns.delete(user.id);
      this.matchmaker.leave(user.id);
      this.rooms.roomOf(user.id)?.setConnected(user.id, false);
    });
    ws.on('error', (err) => this.deps.log('socket error', { userId: user.id, error: err.message }));

    const room = this.rooms.roomOf(user.id);
    this.sendTo(conn, {
      type: 'welcome',
      protocol: PROTOCOL_VERSION,
      user,
      serverTime: Date.now(),
      resumeRoom: room?.code ?? null,
      queued: this.matchmaker.isQueued(user.id),
    });
    room?.setConnected(user.id, true);
    // Kick off latency measurement immediately rather than waiting for the interval.
    this.ping(conn);
  }

  // ─── Message handling ─────────────────────────────────────────────────────

  private async onMessage(conn: Conn, raw: string): Promise<void> {
    if (!this.consumeToken(conn)) return this.violation(conn, 'rate-limited', 'Slow down.');
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.violation(conn, 'bad-request', 'Malformed JSON.');
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) return this.violation(conn, 'bad-request', 'Unrecognised or invalid message.');
    try {
      await this.handle(conn, parsed.data);
    } catch (err) {
      this.deps.log('message handler failed', { type: parsed.data.type, error: String(err) });
      this.error(conn, 'internal', 'Something went wrong. Please try again.', parsed.data.type);
    }
  }

  private async handle(conn: Conn, msg: ClientMessage): Promise<void> {
    const userId = conn.userId;
    switch (msg.type) {
      case 'ping':
        return this.sendTo(conn, { type: 'pong', t: msg.t, serverTime: Date.now() });

      case 'matchmaking:join': {
        if (this.rooms.roomOf(userId)) return this.error(conn, 'already-in-room', 'Leave your current room first.', msg.type);
        const profile = await this.deps.loadProfile(userId);
        if (!profile) return this.error(conn, 'unauthorized', 'Your account no longer exists.', msg.type);
        if (this.rooms.roomOf(userId)) return; // joined a room while loading
        this.matchmaker.join(profile);
        return;
      }
      case 'matchmaking:leave':
        this.matchmaker.leave(userId);
        return this.sendTo(conn, { type: 'matchmaking:cancelled' });

      case 'room:create': {
        if (this.rooms.roomOf(userId)) return this.error(conn, 'already-in-room', 'Leave your current room first.', msg.type);
        this.matchmaker.leave(userId);
        const profile = await this.deps.loadProfile(userId);
        if (!profile) return this.error(conn, 'unauthorized', 'Your account no longer exists.', msg.type);
        if (this.rooms.roomOf(userId)) return;
        this.rooms.createPrivate(profile);
        return;
      }
      case 'room:join': {
        const code = normalizeRoomCode(msg.code);
        if (!ROOM_CODE_RE.test(code)) return this.error(conn, 'room-not-found', 'That room code is not valid.', msg.type);
        this.matchmaker.leave(userId);
        const profile = await this.deps.loadProfile(userId);
        if (!profile) return this.error(conn, 'unauthorized', 'Your account no longer exists.', msg.type);
        const result = this.rooms.join(code, profile);
        if (!result.ok) return this.error(conn, result.code, result.message, msg.type);
        return;
      }
      case 'room:leave': {
        this.rooms.leave(userId);
        return;
      }
      case 'rtc:signal': {
        const room = this.rooms.roomOf(userId);
        if (room) room.relaySignal(userId, msg.data);
        return;
      }
      case 'player:blink-event': {
        const status = this.rooms.roomOf(userId)?.blinkEvent(userId, msg) ?? 'not-in-room';
        if (status !== 'accepted') this.deps.log('blink report ignored', { userId, status });
        return;
      }
    }

    const room = this.rooms.roomOf(userId);
    if (!room) return this.error(conn, 'not-in-room', 'You are not in a room.', msg.type);
    let result;
    switch (msg.type) {
      case 'player:camera-status':
        result = room.setCameraStatus(userId, msg);
        break;
      case 'player:ready':
        result = room.setReady(userId, msg.ready);
        break;
      case 'player:tracking-status':
        result = room.trackingStatus(userId, msg);
        break;
      case 'match:rematch':
        result = room.rematch(userId, msg.accept);
        break;
    }
    if (result && !result.ok) this.error(conn, result.code, result.message, msg.type);
  }

  private pair(a: PlayerProfile, b: PlayerProfile): void {
    // Both must still be online and free; otherwise return the other to the queue.
    const aFree = this.isOnline(a.userId) && !this.rooms.roomOf(a.userId);
    const bFree = this.isOnline(b.userId) && !this.rooms.roomOf(b.userId);
    if (!aFree || !bFree) {
      if (aFree) this.matchmaker.join(a);
      if (bFree) this.matchmaker.join(b);
      return;
    }
    const room = this.rooms.createQuick(a, b);
    const opponentOf = (p: PlayerProfile) => ({ userId: p.userId, username: p.username, avatar: p.avatar });
    this.send(a.userId, { type: 'matchmaking:found', roomCode: room.code, opponent: opponentOf(b) });
    this.send(b.userId, { type: 'matchmaking:found', roomCode: room.code, opponent: opponentOf(a) });
    this.deps.log('quick match paired', { room: room.code });
  }

  // ─── Plumbing ─────────────────────────────────────────────────────────────

  private sendTo(conn: Conn, msg: ServerMessage): void {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  }

  private error(conn: Conn, code: ErrorCode, message: string, context?: ClientMessage['type']): void {
    this.sendTo(conn, { type: 'error', code, message, context });
  }

  private violation(conn: Conn, code: ErrorCode, message: string): void {
    conn.violations += 1;
    this.error(conn, code, message);
    if (conn.violations > MAX_VIOLATIONS) conn.ws.close(4008, 'too many invalid messages');
  }

  private consumeToken(conn: Conn): boolean {
    const now = Date.now();
    conn.tokens = Math.min(BUCKET_CAPACITY, conn.tokens + ((now - conn.refilledAt) / 1000) * BUCKET_REFILL_PER_SEC);
    conn.refilledAt = now;
    if (conn.tokens < 1) return false;
    conn.tokens -= 1;
    return true;
  }

  private ping(conn: Conn): void {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    conn.pingSentAt = Date.now();
    conn.ws.ping();
  }

  private pingAll(): void {
    for (const conn of this.conns.values()) {
      if (conn.pingSentAt && conn.missedPongs >= MAX_MISSED_PONGS) {
        conn.ws.terminate();
        continue;
      }
      conn.missedPongs += 1;
      this.ping(conn);
    }
  }
}
