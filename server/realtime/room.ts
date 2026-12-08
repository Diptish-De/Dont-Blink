// Authoritative room and match state machine.
//
//   waiting ──(2nd player joins)──▶ lobby ──(both ready)──▶ countdown ──(3 s)──▶ live
//      ▲                              ▲  ◀──(un-ready / drop)──┘                     │
//      │                              └──────(both accept rematch)── result ◀───────┘
//      └──(private room: opponent leaves)                               (blink / forfeit / timeout)
//
// Clients only *report* (camera state, readiness, tracking heartbeats, blink
// events). Every transition, every timer and the winner are decided here.
import { randomUUID } from 'node:crypto';
import {
  GAME,
  type Avatar,
  type BlinkKind,
  type CameraStatus,
  type EndReason,
  type MatchResult,
  type PlayerPublic,
  type RoomKind,
  type RoomPhase,
  type RoomSnapshot,
  type TrackingState,
} from '#shared/game.ts';
import type { ErrorCode, RoomEventKind, RoomLeftReason, RtcSignal, ServerMessage } from '#shared/protocol.ts';
import type { MatchEndInput } from '../services/results.ts';

export interface PlayerProfile {
  userId: string;
  username: string;
  avatar: Avatar;
  isGuest: boolean;
}

export interface RoomDeps {
  send(userId: string, msg: ServerMessage): void;
  /** Server-measured round-trip time to the user's socket, in ms. */
  rttOf(userId: string): number;
  /** Persists the result. Must resolve (fall back to an unsaved result on failure). */
  finishMatch(input: MatchEndInput): Promise<MatchResult>;
  onSeatRemoved(room: Room, userId: string): void;
  onClosed(room: Room): void;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

export type ActionResult = { ok: true } | { ok: false; code: ErrorCode; message: string };
const ok: ActionResult = { ok: true };
const fail = (code: ErrorCode, message: string): ActionResult => ({ ok: false, code, message });

interface Seat extends PlayerProfile {
  connected: boolean;
  camera: CameraStatus;
  shareVideo: boolean;
  calibrated: boolean;
  ready: boolean;
  tracking: TrackingState;
  rematch: boolean | null;
  lastHeartbeatAt: number;
  uncertainSince: number | null;
  hiddenSince: number | null;
  lastBlinkSeq: number;
}

interface BlinkReport {
  kind: BlinkKind;
  receivedAt: number;
  estimatedAt: number;
  confidence: number;
}

interface LiveMatch {
  id: string;
  number: number;
  startsAt: number;
  startedAt: number | null;
  blinks: Map<string, BlinkReport>;
  ending: boolean;
}

type TimerName = 'phase' | 'idle' | 'adjudicate' | 'max' | `disconnect:${string}`;

/** Extra slack before the server backstop forfeits a player stuck in "uncertain". */
const UNCERTAIN_BACKSTOP_MS = 1500;
const WATCHDOG_INTERVAL_MS = 250;

export class Room {
  readonly id = randomUUID();
  readonly createdAt = Date.now();
  phase: RoomPhase;
  hostId: string;
  match: LiveMatch | null = null;
  lastResult: MatchResult | null = null;
  deadline: number | null = null;
  private matchCount = 0;
  private readonly seats = new Map<string, Seat>();
  private readonly timers = new Map<TimerName, ReturnType<typeof setTimeout>>();
  private watchdog: ReturnType<typeof setInterval> | null = null;

  readonly code: string;
  readonly kind: RoomKind;
  readonly createdBy: string;
  private readonly deps: RoomDeps;

  constructor(code: string, kind: RoomKind, createdBy: string, deps: RoomDeps) {
    this.code = code;
    this.kind = kind;
    this.createdBy = createdBy;
    this.deps = deps;
    this.phase = 'waiting';
    this.hostId = createdBy;
    if (kind === 'private') this.touch();
  }

  // ─── Queries ────────────────────────────────────────────────────────────────

  get closed(): boolean {
    return this.phase === 'closed';
  }

  get playerIds(): string[] {
    return [...this.seats.keys()];
  }

  has(userId: string): boolean {
    return this.seats.has(userId);
  }

  get size(): number {
    return this.seats.size;
  }

  snapshot(): RoomSnapshot {
    return {
      id: this.id,
      code: this.code,
      kind: this.kind,
      phase: this.phase,
      hostId: this.hostId,
      players: [...this.seats.values()].map(publicSeat),
      match: this.match
        ? {
            id: this.match.id,
            number: this.match.number,
            startsAt: this.match.startsAt,
            startedAt: this.match.startedAt,
            adjudicating: this.match.blinks.size > 0 && !this.match.ending,
          }
        : null,
      lastResult: this.lastResult,
      deadline: this.deadline,
      serverTime: Date.now(),
    };
  }

  // ─── Membership ─────────────────────────────────────────────────────────────

  join(profile: PlayerProfile): ActionResult {
    if (this.closed) return fail('room-closed', 'This room has closed.');
    if (this.seats.has(profile.userId)) {
      this.setConnected(profile.userId, true);
      return ok;
    }
    if (this.seats.size >= 2 || this.phase !== 'waiting') return fail('room-full', 'This room already has two players.');

    this.seats.set(profile.userId, newSeat(profile));
    this.touch();
    if (this.seats.size === 2) {
      this.enterLobby();
      this.emitEvent('opponent-joined', profile.userId, profile.userId);
    }
    this.broadcastState();
    return ok;
  }

  leave(userId: string, reason: RoomLeftReason = 'left'): ActionResult {
    const seat = this.seats.get(userId);
    if (!seat) return fail('not-in-room', 'You are not in this room.');

    if (this.phase === 'live') this.forfeit(userId, reason === 'disconnected' ? 'disconnect' : 'forfeit');
    if (this.phase === 'countdown') this.abortCountdown();

    this.clearTimer(`disconnect:${userId}`);
    this.seats.delete(userId);
    this.deps.onSeatRemoved(this, userId);
    this.deps.send(userId, { type: 'room:left', code: this.code, reason });

    if (this.seats.size === 0) {
      this.close(null);
      return ok;
    }
    if (this.kind === 'quick') {
      // Quick-match rooms are single-use pairings: the remaining player is released.
      this.close('opponent-left');
      return ok;
    }
    // Private room: the remaining player keeps the room and can invite someone else.
    const [remaining] = this.seats.values();
    if (remaining) {
      this.hostId = remaining.userId;
      remaining.ready = false;
      remaining.rematch = null;
    }
    // A result still being saved is delivered to both players via match:end.
    this.match = null;
    this.lastResult = null;
    this.phase = 'waiting';
    this.deadline = null;
    this.clearTimer('phase');
    this.touch();
    this.emitEvent('opponent-left', userId);
    this.broadcastState();
    return ok;
  }

  setConnected(userId: string, connected: boolean): void {
    const seat = this.seats.get(userId);
    if (!seat || this.closed) return;
    if (seat.connected === connected) {
      if (connected) this.deps.send(userId, { type: 'room:state', room: this.snapshot() });
      return;
    }
    seat.connected = connected;

    if (connected) {
      this.clearTimer(`disconnect:${userId}`);
      this.emitEvent('opponent-reconnected', userId, userId);
      this.broadcastState();
      return;
    }

    this.emitEvent('opponent-disconnected', userId, userId);
    if (this.phase === 'live') {
      this.broadcast({ type: 'player:disconnect', userId, graceMs: GAME.LIVE_DISCONNECT_GRACE_MS }, userId);
      const matchId = this.match?.id;
      this.timer(`disconnect:${userId}`, GAME.LIVE_DISCONNECT_GRACE_MS, () => {
        if (this.phase === 'live' && this.match?.id === matchId && !this.seats.get(userId)?.connected) {
          this.forfeit(userId, 'disconnect');
        }
      });
    } else {
      seat.ready = false;
      if (this.phase === 'countdown') this.abortCountdown();
      this.broadcast({ type: 'player:disconnect', userId, graceMs: GAME.LOBBY_DISCONNECT_GRACE_MS }, userId);
      this.timer(`disconnect:${userId}`, GAME.LOBBY_DISCONNECT_GRACE_MS, () => {
        if (this.seats.get(userId) && !this.seats.get(userId)?.connected) this.leave(userId, 'disconnected');
      });
    }
    this.broadcastState();
  }

  // ─── Pre-match ──────────────────────────────────────────────────────────────

  setCameraStatus(userId: string, s: { camera: CameraStatus; shareVideo: boolean; calibrated: boolean }): ActionResult {
    const seat = this.seats.get(userId);
    if (!seat) return fail('not-in-room', 'You are not in this room.');
    this.touch();
    seat.shareVideo = s.shareVideo;
    if (this.phase === 'live') {
      // Mid-match only the video-sharing preference can change.
      this.broadcastState();
      return ok;
    }
    seat.camera = s.camera;
    seat.calibrated = s.camera === 'granted' && s.calibrated;
    if (!seat.calibrated && seat.ready) {
      seat.ready = false;
      if (this.phase === 'countdown') this.abortCountdown();
    }
    this.broadcastState();
    return ok;
  }

  setReady(userId: string, ready: boolean): ActionResult {
    const seat = this.seats.get(userId);
    if (!seat) return fail('not-in-room', 'You are not in this room.');
    if (this.phase !== 'lobby' && this.phase !== 'countdown') {
      return fail('invalid-state', 'You can only ready up in the lobby.');
    }
    if (ready && !(seat.connected && seat.camera === 'granted' && seat.calibrated)) {
      return fail('not-ready', 'Finish the camera check before readying up.');
    }
    this.touch();
    seat.ready = ready;
    if (this.phase === 'countdown' && !ready) {
      this.abortCountdown();
    } else if (this.phase === 'lobby' && this.seats.size === 2 && [...this.seats.values()].every((s) => s.ready)) {
      this.startCountdown();
      return ok;
    }
    this.broadcastState();
    return ok;
  }

  // ─── Live match reports ─────────────────────────────────────────────────────

  trackingStatus(userId: string, s: { matchId: string | null; state: TrackingState; quality: number }): ActionResult {
    const seat = this.seats.get(userId);
    if (!seat) return fail('not-in-room', 'You are not in this room.');
    const now = Date.now();
    const changed = seat.tracking !== s.state;
    seat.tracking = s.state;

    if (this.phase === 'live' && this.match && s.matchId === this.match.id && !this.match.ending) {
      seat.lastHeartbeatAt = now;
      seat.hiddenSince = s.state === 'hidden' ? (seat.hiddenSince ?? now) : null;
      seat.uncertainSince = s.state === 'uncertain' ? (seat.uncertainSince ?? now) : null;
      if (s.state === 'lost') {
        this.forfeit(userId, 'tracking-lost');
        return ok;
      }
    }
    if (changed) this.broadcast({ type: 'player:tracking', userId, state: s.state }, userId);
    return ok;
  }

  /** Returns why a report was ignored, for logging/tests; never throws. */
  blinkEvent(
    userId: string,
    e: { matchId: string; seq: number; kind: BlinkKind; confidence: number },
  ): 'accepted' | 'stale' | 'duplicate' | 'not-in-room' {
    const seat = this.seats.get(userId);
    if (!seat) return 'not-in-room';
    const match = this.match;
    const now = Date.now();
    if (this.phase !== 'live' || !match || match.id !== e.matchId || match.startedAt === null || match.ending) return 'stale';
    if (now < match.startedAt) return 'stale';
    if (e.seq <= seat.lastBlinkSeq || match.blinks.has(userId)) return 'duplicate';
    seat.lastBlinkSeq = e.seq;

    // Credit the reporter with (half) the measured round trip, bounded, so a
    // slower connection does not decide who blinked first.
    const latencyCredit = Math.min(Math.max(this.deps.rttOf(userId), 0) / 2, GAME.MAX_LATENCY_COMP_MS);
    const estimatedAt = Math.max(match.startedAt, now - latencyCredit);
    match.blinks.set(userId, { kind: e.kind, receivedAt: now, estimatedAt, confidence: e.confidence });
    this.deps.log?.('blink report', { room: this.code, userId, kind: e.kind, atMs: estimatedAt - match.startedAt });

    this.broadcast({ type: 'match:blink-received', matchId: match.id, userId });
    if (match.blinks.size >= this.seats.size) {
      this.adjudicate();
    } else if (match.blinks.size === 1) {
      this.timer('adjudicate', GAME.ADJUDICATION_WINDOW_MS, () => this.adjudicate());
    }
    return 'accepted';
  }

  // ─── Post-match ─────────────────────────────────────────────────────────────

  rematch(userId: string, accept: boolean): ActionResult {
    const seat = this.seats.get(userId);
    if (!seat) return fail('not-in-room', 'You are not in this room.');
    if (this.phase !== 'result' || !this.lastResult) return fail('invalid-state', 'There is no finished match to rematch.');
    if (this.seats.size < 2) return fail('invalid-state', 'Your opponent has left.');
    this.touch();
    seat.rematch = accept;
    if (!accept) {
      this.emitEvent('rematch-declined', userId, userId);
      this.broadcastState();
      return ok;
    }
    if ([...this.seats.values()].every((s) => s.rematch === true)) {
      this.enterLobby();
    }
    this.broadcastState();
    return ok;
  }

  relaySignal(fromUserId: string, data: RtcSignal): ActionResult {
    if (!this.seats.has(fromUserId)) return fail('not-in-room', 'You are not in this room.');
    for (const id of this.seats.keys()) {
      if (id !== fromUserId) this.deps.send(id, { type: 'rtc:signal', from: fromUserId, data });
    }
    return ok;
  }

  /** Server shutdown or administrative close. */
  close(reason: RoomLeftReason | null): void {
    if (this.closed) return;
    this.phase = 'closed';
    this.stopWatchdog();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const id of [...this.seats.keys()]) {
      if (reason) this.deps.send(id, { type: 'room:left', code: this.code, reason });
      this.deps.onSeatRemoved(this, id);
    }
    this.seats.clear();
    this.deps.onClosed(this);
  }

  // ─── Transitions ────────────────────────────────────────────────────────────

  private enterLobby(): void {
    this.phase = 'lobby';
    this.match = null;
    for (const s of this.seats.values()) {
      s.ready = false;
      s.rematch = null;
    }
    if (this.kind === 'quick') {
      this.deadline = Date.now() + GAME.QUICK_LOBBY_TIMEOUT_MS;
      this.timer('phase', GAME.QUICK_LOBBY_TIMEOUT_MS, () => {
        if (this.phase === 'lobby') this.close('lobby-timeout');
      });
    } else {
      this.deadline = null;
      this.clearTimer('phase');
    }
  }

  private startCountdown(): void {
    const now = Date.now();
    this.matchCount += 1;
    this.match = {
      id: randomUUID(),
      number: this.matchCount,
      startsAt: now + GAME.COUNTDOWN_MS,
      startedAt: null,
      blinks: new Map(),
      ending: false,
    };
    this.phase = 'countdown';
    this.deadline = null;
    this.clearTimer('phase');
    this.broadcast({ type: 'match:countdown', matchId: this.match.id, startsAt: this.match.startsAt, serverTime: now });
    this.broadcastState();
    this.timer('phase', GAME.COUNTDOWN_MS, () => this.goLive());
  }

  private abortCountdown(): void {
    if (this.phase !== 'countdown') return;
    this.clearTimer('phase');
    this.match = null;
    this.phase = 'lobby';
    if (this.kind === 'quick') {
      this.deadline = Date.now() + GAME.QUICK_LOBBY_TIMEOUT_MS;
      this.timer('phase', GAME.QUICK_LOBBY_TIMEOUT_MS, () => {
        if (this.phase === 'lobby') this.close('lobby-timeout');
      });
    }
    this.emitEvent('countdown-aborted', null);
    this.broadcastState();
  }

  private goLive(): void {
    const match = this.match;
    if (this.phase !== 'countdown' || !match) return;
    const now = Date.now();
    match.startedAt = now;
    this.phase = 'live';
    for (const s of this.seats.values()) {
      s.lastHeartbeatAt = now;
      s.uncertainSince = null;
      s.hiddenSince = null;
      s.lastBlinkSeq = 0;
    }
    this.broadcast({ type: 'match:start', matchId: match.id, startedAt: now });
    this.broadcastState();
    this.startWatchdog();
    this.timer('max', GAME.MAX_MATCH_MS, () => {
      if (this.phase === 'live' && this.match === match && match.blinks.size === 0) {
        this.endMatch({ winnerId: null, loserId: null, endReason: 'time-limit', durationMs: GAME.MAX_MATCH_MS });
      }
    });
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.watchdog = setInterval(() => this.watchdogTick(), WATCHDOG_INTERVAL_MS);
  }

  private stopWatchdog(): void {
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
  }

  private watchdogTick(): void {
    const match = this.match;
    if (this.phase !== 'live' || !match || match.ending || match.blinks.size > 0) return;
    const now = Date.now();
    for (const s of this.seats.values()) {
      if (!s.connected) continue; // the disconnect grace timer owns this case
      if (now - s.lastHeartbeatAt > GAME.HEARTBEAT_TIMEOUT_MS) return this.forfeit(s.userId, 'disconnect');
      if (s.hiddenSince !== null && now - s.hiddenSince > GAME.TRACKING_GRACE_MS) return this.forfeit(s.userId, 'tracking-lost');
      if (s.uncertainSince !== null && now - s.uncertainSince > GAME.TRACKING_GRACE_MS + UNCERTAIN_BACKSTOP_MS) {
        return this.forfeit(s.userId, 'tracking-lost');
      }
    }
  }

  private adjudicate(): void {
    const match = this.match;
    if (this.phase !== 'live' || !match || match.ending || match.startedAt === null) return;
    this.clearTimer('adjudicate');
    const reports = [...match.blinks.entries()].sort((a, b) => a[1].estimatedAt - b[1].estimatedAt);
    const first = reports[0];
    if (!first) return;
    const second = reports[1];
    const startedAt = match.startedAt;

    if (
      second &&
      first[1].kind !== 'tracking-lost' &&
      second[1].kind !== 'tracking-lost' &&
      second[1].estimatedAt - first[1].estimatedAt <= GAME.DRAW_TOLERANCE_MS
    ) {
      this.endMatch({ winnerId: null, loserId: null, endReason: 'double-blink', durationMs: first[1].estimatedAt - startedAt });
      return;
    }
    const [loserId, report] = first;
    this.endMatch({
      winnerId: this.otherPlayer(loserId),
      loserId,
      endReason: report.kind === 'tracking-lost' ? 'tracking-lost' : 'blink',
      durationMs: report.estimatedAt - startedAt,
    });
  }

  private forfeit(userId: string, reason: Extract<EndReason, 'forfeit' | 'disconnect' | 'tracking-lost'>): void {
    const match = this.match;
    if (this.phase !== 'live' || !match || match.ending || match.startedAt === null) return;
    // A blink already under adjudication stands; it was reported first.
    if (match.blinks.size > 0) return;
    this.endMatch({
      winnerId: this.otherPlayer(userId),
      loserId: userId,
      endReason: reason,
      durationMs: Date.now() - match.startedAt,
    });
  }

  private endMatch(d: { winnerId: string | null; loserId: string | null; endReason: EndReason; durationMs: number }): void {
    const match = this.match;
    if (!match || match.ending || match.startedAt === null) return;
    match.ending = true;
    this.stopWatchdog();
    this.clearTimer('max');
    this.clearTimer('adjudicate');
    const endedAt = Date.now();
    const startedAt = match.startedAt;

    const input: MatchEndInput = {
      matchId: match.id,
      roomId: this.id,
      roomCode: this.code,
      roomCreatedBy: this.createdBy,
      kind: this.kind,
      endReason: d.endReason,
      winnerId: d.winnerId,
      loserId: d.loserId,
      startedAt,
      endedAt,
      durationMs: Math.max(0, Math.min(d.durationMs, GAME.MAX_MATCH_MS)),
      players: [...this.seats.values()].map((s) => {
        const b = match.blinks.get(s.userId);
        return {
          userId: s.userId,
          username: s.username,
          avatar: s.avatar,
          blinkAtMs: b && b.kind !== 'tracking-lost' ? b.estimatedAt - startedAt : null,
          blinkConfidence: b ? b.confidence : null,
        };
      }),
    };
    this.deps.log?.('match end', { room: this.code, reason: d.endReason, winner: d.winnerId, ms: input.durationMs });

    this.phase = 'result';
    this.deadline = null;
    this.lastResult = null;
    for (const s of this.seats.values()) {
      s.ready = false;
      s.rematch = null;
    }
    this.broadcastState();

    const recipients = input.players.map((p) => p.userId);
    void this.deps
      .finishMatch(input)
      .catch((err: unknown) => {
        this.deps.log?.('finishMatch rejected', { error: String(err) });
        return null;
      })
      .then((result) => {
        if (!result) return;
        // Deliver to both participants even if one has since left the room.
        for (const id of recipients) this.deps.send(id, { type: 'match:end', result });
        if (this.closed || this.match?.id !== match.id) return;
        this.lastResult = result;
        if (this.kind === 'quick') {
          this.deadline = Date.now() + GAME.REMATCH_WINDOW_MS;
          this.timer('phase', GAME.REMATCH_WINDOW_MS, () => {
            if (this.phase === 'result') this.close('rematch-expired');
          });
        }
        this.broadcastState();
      });
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private otherPlayer(userId: string): string | null {
    for (const id of this.seats.keys()) if (id !== userId) return id;
    return null;
  }

  private touch(): void {
    if (this.kind !== 'private' || this.closed) return;
    this.timer('idle', GAME.PRIVATE_ROOM_IDLE_MS, () => {
      if (this.phase !== 'live' && this.phase !== 'countdown') this.close('idle');
      else this.touch();
    });
  }

  private emitEvent(event: RoomEventKind, userId: string | null, except?: string): void {
    this.broadcast({ type: 'room:event', event, userId }, except);
  }

  private broadcast(msg: ServerMessage, except?: string): void {
    for (const id of this.seats.keys()) if (id !== except) this.deps.send(id, msg);
  }

  broadcastState(): void {
    if (this.closed) return;
    this.broadcast({ type: 'room:state', room: this.snapshot() });
  }

  private timer(name: TimerName, ms: number, fn: () => void): void {
    this.clearTimer(name);
    this.timers.set(
      name,
      setTimeout(() => {
        this.timers.delete(name);
        if (!this.closed) fn();
      }, ms),
    );
  }

  private clearTimer(name: TimerName): void {
    const t = this.timers.get(name);
    if (t) clearTimeout(t);
    this.timers.delete(name);
  }
}

function newSeat(p: PlayerProfile): Seat {
  return {
    ...p,
    connected: true,
    camera: 'pending',
    shareVideo: false,
    calibrated: false,
    ready: false,
    tracking: 'idle',
    rematch: null,
    lastHeartbeatAt: 0,
    uncertainSince: null,
    hiddenSince: null,
    lastBlinkSeq: 0,
  };
}

function publicSeat(s: Seat): PlayerPublic {
  return {
    userId: s.userId,
    username: s.username,
    avatar: s.avatar,
    isGuest: s.isGuest,
    connected: s.connected,
    camera: s.camera,
    shareVideo: s.shareVideo,
    calibrated: s.calibrated,
    ready: s.ready,
    tracking: s.tracking,
    rematch: s.rematch,
  };
}
