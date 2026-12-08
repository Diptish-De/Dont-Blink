import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME, type RoomKind } from '#shared/game.ts';
import type { ServerMessage } from '#shared/protocol.ts';
import { Room, type PlayerProfile } from '../server/realtime/room.ts';
import { computeMatchResult, type MatchEndInput } from '../server/services/results.ts';

const profile = (id: string): PlayerProfile => ({
  userId: id,
  username: id.toUpperCase(),
  avatar: { hue: 0, style: 0 },
  isGuest: true,
});

function harness(kind: RoomKind = 'private') {
  const sent: { to: string; msg: ServerMessage }[] = [];
  const rtt = new Map<string, number>();
  const finished: MatchEndInput[] = [];
  const state = { closed: false };
  const room = new Room('ABC234', kind, 'a', {
    send: (to, msg) => sent.push({ to, msg }),
    rttOf: (u) => rtt.get(u) ?? 0,
    finishMatch: async (input) => {
      finished.push(input);
      return computeMatchResult(input, new Map(), true).result;
    },
    onSeatRemoved: () => {},
    onClosed: () => {
      state.closed = true;
    },
  });
  const of = <T extends ServerMessage['type']>(type: T, to?: string) =>
    sent.filter((s) => s.msg.type === type && (!to || s.to === to)).map((s) => s.msg as Extract<ServerMessage, { type: T }>);

  const seatBoth = () => {
    room.join(profile('a'));
    room.join(profile('b'));
    for (const id of ['a', 'b']) room.setCameraStatus(id, { camera: 'granted', shareVideo: true, calibrated: true });
  };
  const goLive = () => {
    seatBoth();
    room.setReady('a', true);
    room.setReady('b', true);
    vi.advanceTimersByTime(GAME.COUNTDOWN_MS);
    expect(room.phase).toBe('live');
    return room.match!.id;
  };
  const heartbeat = (id: string, state: 'tracking' | 'uncertain' | 'hidden' | 'lost' = 'tracking') =>
    room.trackingStatus(id, { matchId: room.match?.id ?? null, state, quality: 1 });

  /** Advances time while both players keep sending healthy heartbeats. */
  const stare = (ms: number) => {
    for (let t = 0; t < ms; t += 250) {
      heartbeat('a');
      heartbeat('b');
      vi.advanceTimersByTime(Math.min(250, ms - t));
    }
  };

  return { room, sent, rtt, finished, state, of, seatBoth, goLive, heartbeat, stare };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('room membership', () => {
  it('moves from waiting to lobby when the second player joins and rejects a third', () => {
    const { room } = harness();
    expect(room.join(profile('a'))).toEqual({ ok: true });
    expect(room.phase).toBe('waiting');
    room.join(profile('b'));
    expect(room.phase).toBe('lobby');
    expect(room.join(profile('c'))).toMatchObject({ ok: false, code: 'room-full' });
  });

  it('requires a granted, calibrated camera before readying up', () => {
    const { room } = harness();
    room.join(profile('a'));
    room.join(profile('b'));
    expect(room.setReady('a', true)).toMatchObject({ ok: false, code: 'not-ready' });
    room.setCameraStatus('a', { camera: 'granted', shareVideo: false, calibrated: false });
    expect(room.setReady('a', true)).toMatchObject({ ok: false, code: 'not-ready' });
    room.setCameraStatus('a', { camera: 'granted', shareVideo: false, calibrated: true });
    expect(room.setReady('a', true)).toEqual({ ok: true });
  });

  it('aborts the countdown when a player un-readies', () => {
    const { room, seatBoth, of } = harness();
    seatBoth();
    room.setReady('a', true);
    room.setReady('b', true);
    expect(room.phase).toBe('countdown');
    room.setReady('b', false);
    expect(room.phase).toBe('lobby');
    expect(of('room:event').some((m) => m.event === 'countdown-aborted')).toBe(true);
    vi.advanceTimersByTime(GAME.COUNTDOWN_MS * 2);
    expect(room.phase).toBe('lobby');
  });

  it('aborts the countdown when a player loses calibration', () => {
    const { room, seatBoth } = harness();
    seatBoth();
    room.setReady('a', true);
    room.setReady('b', true);
    room.setCameraStatus('a', { camera: 'granted', shareVideo: true, calibrated: false });
    expect(room.phase).toBe('lobby');
  });
});

describe('blink adjudication', () => {
  it('ends the match for the player who blinked, after the adjudication window', async () => {
    const { room, goLive, stare, of, rtt } = harness();
    rtt.set('a', 80);
    const matchId = goLive();
    stare(5_000);
    expect(room.blinkEvent('a', { matchId, seq: 1, kind: 'blink', confidence: 0.9 })).toBe('accepted');
    expect(of('match:blink-received')).toHaveLength(2);
    expect(room.phase).toBe('live');
    await vi.advanceTimersByTimeAsync(GAME.ADJUDICATION_WINDOW_MS);
    expect(room.phase).toBe('result');
    const ends = of('match:end');
    expect(ends).toHaveLength(2);
    const [r1, r2] = ends.map((e) => e.result);
    expect(r1).toEqual(r2);
    expect(r1!.loserId).toBe('a');
    expect(r1!.winnerId).toBe('b');
    expect(r1!.endReason).toBe('blink');
    expect(r1!.durationMs).toBe(5_000 - 40); // half of the 80 ms round trip credited
    expect(room.lastResult?.matchId).toBe(matchId);
  });

  it('ignores duplicate, stale and pre-start reports', async () => {
    const { room, seatBoth, goLive } = harness();
    seatBoth();
    room.setReady('a', true);
    room.setReady('b', true);
    const countdownId = room.match!.id;
    expect(room.blinkEvent('a', { matchId: countdownId, seq: 1, kind: 'blink', confidence: 1 })).toBe('stale');
    vi.advanceTimersByTime(GAME.COUNTDOWN_MS);
    const matchId = room.match!.id;
    expect(room.blinkEvent('a', { matchId: 'other-match', seq: 1, kind: 'blink', confidence: 1 })).toBe('stale');
    expect(room.blinkEvent('a', { matchId, seq: 2, kind: 'blink', confidence: 1 })).toBe('accepted');
    expect(room.blinkEvent('a', { matchId, seq: 2, kind: 'blink', confidence: 1 })).toBe('duplicate');
    expect(room.blinkEvent('a', { matchId, seq: 3, kind: 'blink', confidence: 1 })).toBe('duplicate');
    await vi.advanceTimersByTimeAsync(GAME.ADJUDICATION_WINDOW_MS);
    expect(room.blinkEvent('b', { matchId, seq: 1, kind: 'blink', confidence: 1 })).toBe('stale');
    void goLive;
  });

  it('declares a draw when both blink within the tolerance', async () => {
    const { room, goLive, of, stare } = harness();
    const matchId = goLive();
    stare(2_000);
    room.blinkEvent('a', { matchId, seq: 1, kind: 'blink', confidence: 1 });
    vi.advanceTimersByTime(GAME.DRAW_TOLERANCE_MS - 10);
    room.blinkEvent('b', { matchId, seq: 1, kind: 'blink', confidence: 1 });
    await vi.advanceTimersByTimeAsync(0);
    const result = of('match:end')[0]!.result;
    expect(result.endReason).toBe('double-blink');
    expect(result.winnerId).toBeNull();
    expect(result.players.every((p) => p.outcome === 'draw')).toBe(true);
  });

  it('compensates latency: the earlier blink loses even if its report arrives later', async () => {
    const { room, goLive, of, rtt, stare } = harness();
    rtt.set('a', 20);
    rtt.set('b', 400); // credit capped at MAX_LATENCY_COMP_MS (250)
    const matchId = goLive();
    stare(3_000);
    room.blinkEvent('a', { matchId, seq: 1, kind: 'blink', confidence: 1 }); // est. 2990
    vi.advanceTimersByTime(100);
    room.blinkEvent('b', { matchId, seq: 1, kind: 'blink', confidence: 1 }); // est. 3100 − 200 = 2900
    await vi.advanceTimersByTimeAsync(0);
    const result = of('match:end')[0]!.result;
    expect(result.loserId).toBe('b');
    expect(result.durationMs).toBe(2_900);
  });

  it('treats a reported tracking loss as a loss, never a draw', async () => {
    const { room, goLive, of, stare } = harness();
    const matchId = goLive();
    stare(3_000);
    room.blinkEvent('a', { matchId, seq: 1, kind: 'tracking-lost', confidence: 1 });
    room.blinkEvent('b', { matchId, seq: 1, kind: 'blink', confidence: 1 });
    await vi.advanceTimersByTimeAsync(0);
    const result = of('match:end')[0]!.result;
    expect(result.endReason).toBe('tracking-lost');
    expect(result.loserId).toBe('a');
  });
});

describe('live match safeguards', () => {
  it('forfeits a player whose heartbeats stop', async () => {
    const { room, goLive, heartbeat, of } = harness();
    goLive();
    for (let t = 0; t < GAME.HEARTBEAT_TIMEOUT_MS + 1_000; t += 500) {
      heartbeat('a');
      await vi.advanceTimersByTimeAsync(500);
    }
    const result = of('match:end')[0]!.result;
    expect(result.endReason).toBe('disconnect');
    expect(result.loserId).toBe('b');
    expect(room.phase).toBe('result');
  });

  it('forfeits on a reported tracking loss', async () => {
    const { goLive, heartbeat, of } = harness();
    goLive();
    heartbeat('a', 'lost');
    await vi.advanceTimersByTimeAsync(0);
    expect(of('match:end')[0]!.result).toMatchObject({ endReason: 'tracking-lost', loserId: 'a' });
  });

  it('forfeits a player whose tab stays hidden beyond the grace period', async () => {
    const { goLive, heartbeat, of } = harness();
    goLive();
    for (let t = 0; t <= GAME.TRACKING_GRACE_MS + 500; t += 250) {
      heartbeat('a', 'hidden');
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(of('match:end')[0]!.result).toMatchObject({ endReason: 'tracking-lost', loserId: 'a' });
  });

  it('tolerates brief uncertainty', async () => {
    const { room, goLive, heartbeat, of } = harness();
    goLive();
    for (let t = 0; t < 3_000; t += 250) {
      heartbeat('a', t < 1_500 ? 'uncertain' : 'tracking');
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(of('match:end')).toHaveLength(0);
    expect(room.phase).toBe('live');
  });

  it('lets a player reconnect within the grace period', async () => {
    const { room, goLive, heartbeat, of } = harness();
    goLive();
    room.setConnected('a', false);
    expect(of('player:disconnect', 'b')[0]).toMatchObject({ userId: 'a', graceMs: GAME.LIVE_DISCONNECT_GRACE_MS });
    for (let t = 0; t < 2_000; t += 250) {
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(250);
    }
    room.setConnected('a', true);
    for (let t = 0; t < GAME.LIVE_DISCONNECT_GRACE_MS; t += 250) {
      heartbeat('a');
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(room.phase).toBe('live');
  });

  it('forfeits a player who stays disconnected', async () => {
    const { room, goLive, heartbeat, of } = harness();
    goLive();
    room.setConnected('a', false);
    for (let t = 0; t <= GAME.LIVE_DISCONNECT_GRACE_MS; t += 250) {
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(of('match:end')[0]!.result).toMatchObject({ endReason: 'disconnect', loserId: 'a' });
  });

  it('ends in a draw at the time limit', async () => {
    const { goLive, heartbeat, of } = harness();
    goLive();
    for (let t = 0; t < GAME.MAX_MATCH_MS + 500; t += 500) {
      heartbeat('a');
      heartbeat('b');
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(of('match:end')[0]!.result).toMatchObject({ endReason: 'time-limit', winnerId: null, durationMs: GAME.MAX_MATCH_MS });
  });
});

describe('leaving and rematches', () => {
  it('forfeits a player who leaves mid-match and keeps a private room open', async () => {
    const { room, goLive, of } = harness('private');
    goLive();
    vi.advanceTimersByTime(1_000);
    room.leave('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(of('match:end', 'a')[0]!.result).toMatchObject({ endReason: 'forfeit', loserId: 'a', winnerId: 'b' });
    expect(of('match:end', 'b')).toHaveLength(1);
    expect(room.phase).toBe('waiting');
    expect(room.hostId).toBe('b');
    expect(room.join(profile('c'))).toEqual({ ok: true });
    expect(room.phase).toBe('lobby');
  });

  it('closes a quick room when a player leaves', () => {
    const { room, state, of } = harness('quick');
    room.join(profile('a'));
    room.join(profile('b'));
    room.leave('a');
    expect(state.closed).toBe(true);
    expect(of('room:left', 'b')[0]).toMatchObject({ reason: 'opponent-left' });
  });

  it('closes a quick lobby when nobody readies in time', () => {
    const { room, state, of } = harness('quick');
    room.join(profile('a'));
    room.join(profile('b'));
    vi.advanceTimersByTime(GAME.QUICK_LOBBY_TIMEOUT_MS + 1);
    expect(state.closed).toBe(true);
    expect(of('room:left', 'a')[0]).toMatchObject({ reason: 'lobby-timeout' });
  });

  it('starts a new round only when both accept a rematch', async () => {
    const { room, goLive } = harness();
    const matchId = goLive();
    room.blinkEvent('b', { matchId, seq: 1, kind: 'blink', confidence: 1 });
    await vi.advanceTimersByTimeAsync(GAME.ADJUDICATION_WINDOW_MS);
    expect(room.phase).toBe('result');
    room.rematch('a', true);
    expect(room.phase).toBe('result');
    room.rematch('b', true);
    expect(room.phase).toBe('lobby');
    expect(room.snapshot().players.every((p) => !p.ready)).toBe(true);
    // camera state survives, so both can ready straight away
    expect(room.setReady('a', true)).toEqual({ ok: true });
  });
});
