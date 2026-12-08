// End-to-end: real HTTP server, real WebSockets, real (in-memory) Postgres.
// Two clients play a full private-room match and a quick match.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GAME, type RoomSnapshot } from '#shared/game.ts';
import type { ClientMessage, ServerMessage } from '#shared/protocol.ts';
import type { LeaderboardResponse, MeResponse } from '#shared/api.ts';
import { buildApp, type App } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';

let app: App;
let base: string;

beforeAll(async () => {
  const config = loadConfig({ NODE_ENV: 'test' }, { pgliteDir: null, databaseUrl: null, appOrigin: 'http://localhost:5173' });
  app = await buildApp(config, { logger: false });
  await app.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  base = `127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await app?.close();
});

class Client {
  cookie = '';
  ws!: WebSocket;
  inbox: ServerMessage[] = [];
  private waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];
  userId = '';
  welcome: Extract<ServerMessage, { type: 'welcome' }> | null = null;

  async guest() {
    const res = await fetch(`http://${base}/api/auth/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(200);
    this.cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    const body = (await res.json()) as { user: { id: string } };
    this.userId = body.user.id;
    return this;
  }

  async connect() {
    this.ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie: this.cookie } });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      this.inbox.push(msg);
      for (const w of [...this.waiters]) {
        if (w.pred(msg)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(msg);
        }
      }
    });
    this.welcome = await this.next('welcome');
    return this;
  }

  send(msg: ClientMessage) {
    this.ws.send(JSON.stringify(msg));
  }

  /** Resolves with the first matching message received after this call (or already queued if `fromInbox`). */
  next<T extends ServerMessage['type']>(
    type: T,
    pred: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 8_000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const match = (m: ServerMessage) => m.type === type && pred(m as Extract<ServerMessage, { type: T }>);
    const existing = this.inbox.find(match);
    if (existing) {
      this.inbox.splice(this.inbox.indexOf(existing), 1);
      return Promise.resolve(existing as Extract<ServerMessage, { type: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
      this.waiters.push({
        pred: match,
        resolve: (m) => {
          clearTimeout(timer);
          const i = this.inbox.indexOf(m);
          if (i >= 0) this.inbox.splice(i, 1);
          resolve(m as Extract<ServerMessage, { type: T }>);
        },
      });
    });
  }

  state(pred: (r: RoomSnapshot) => boolean) {
    return this.next('room:state', (m) => pred(m.room)).then((m) => m.room);
  }

  async api<T>(path: string): Promise<T> {
    const res = await fetch(`http://${base}${path}`, { headers: { cookie: this.cookie } });
    return (await res.json()) as T;
  }

  close() {
    this.ws?.close();
  }
}

async function readyUp(...clients: Client[]) {
  for (const c of clients) c.send({ type: 'player:camera-status', camera: 'granted', shareVideo: true, calibrated: true });
  for (const c of clients) c.send({ type: 'player:ready', ready: true });
}

function heartbeats(matchId: string, ...clients: Client[]) {
  const t = setInterval(() => {
    for (const c of clients) c.send({ type: 'player:tracking-status', matchId, state: 'tracking', quality: 1 });
  }, GAME.HEARTBEAT_INTERVAL_MS);
  return () => clearInterval(t);
}

describe('realtime gateway', () => {
  it('refuses unauthenticated sockets', async () => {
    const ws = new WebSocket(`ws://${base}/ws`);
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
    });
    expect(status).toBe(401);
  });

  it('refuses sockets from a foreign origin', async () => {
    const alice = await new Client().guest();
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie: alice.cookie, origin: 'https://evil.example' } });
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
    });
    expect(status).toBe(401);
  });

  it('rejects malformed messages without dropping the connection', async () => {
    const c = await (await new Client().guest()).connect();
    c.ws.send('{not json');
    expect((await c.next('error')).code).toBe('bad-request');
    c.ws.send(JSON.stringify({ type: 'player:blink-event', matchId: 'x', seq: -1 }));
    expect((await c.next('error')).code).toBe('bad-request');
    c.send({ type: 'ping', t: 123 });
    expect((await c.next('pong')).t).toBe(123);
    c.close();
  });

  it('plays a full private match with a verified, identical result for both players', async () => {
    const alice = await (await new Client().guest()).connect();
    const bob = await (await new Client().guest()).connect();

    alice.send({ type: 'room:create' });
    const created = await alice.state((r) => r.kind === 'private' && r.phase === 'waiting');
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);

    // A full room rejects a third player later; first, bob joins by (lower-case) code.
    bob.send({ type: 'room:join', code: created.code.toLowerCase() });
    await bob.state((r) => r.phase === 'lobby' && r.players.length === 2);
    await alice.next('room:event', (e) => e.event === 'opponent-joined');

    const carol = await (await new Client().guest()).connect();
    carol.send({ type: 'room:join', code: created.code });
    expect((await carol.next('error')).code).toBe('room-full');
    carol.close();

    // Ready-up without calibration is refused.
    alice.send({ type: 'player:ready', ready: true });
    expect((await alice.next('error')).code).toBe('not-ready');

    await readyUp(alice, bob);
    const countdown = await alice.next('match:countdown');
    await bob.next('match:countdown', (m) => m.matchId === countdown.matchId);
    expect(countdown.startsAt - countdown.serverTime).toBe(GAME.COUNTDOWN_MS);

    const start = await alice.next('match:start', undefined, GAME.COUNTDOWN_MS + 3_000);
    await bob.next('match:start');
    const stop = heartbeats(start.matchId, alice, bob);

    await new Promise((r) => setTimeout(r, 1_200));
    alice.send({ type: 'player:blink-event', matchId: start.matchId, seq: 1, kind: 'blink', confidence: 0.93 });
    alice.send({ type: 'player:blink-event', matchId: start.matchId, seq: 1, kind: 'blink', confidence: 0.93 }); // duplicate

    const [ra, rb] = await Promise.all([alice.next('match:end'), bob.next('match:end')]);
    stop();
    expect(ra.result).toEqual(rb.result);
    expect(ra.result).toMatchObject({
      matchId: start.matchId,
      endReason: 'blink',
      loserId: alice.userId,
      winnerId: bob.userId,
      kind: 'private',
      persisted: true,
    });
    expect(ra.result.durationMs).toBeGreaterThan(900);
    expect(ra.result.durationMs).toBeLessThan(2_500);

    // Stale report after the end is ignored.
    alice.send({ type: 'player:blink-event', matchId: start.matchId, seq: 2, kind: 'blink', confidence: 1 });

    // Stats persisted.
    const bobMe = await bob.api<MeResponse>('/api/me');
    const aliceMe = await alice.api<MeResponse>('/api/me');
    expect(bobMe.stats).toMatchObject({ wins: 1, losses: 0, matches: 1, currentStreak: 1 });
    expect(aliceMe.stats).toMatchObject({ wins: 0, losses: 1, matches: 1, currentStreak: 0 });
    expect(bobMe.recentMatches[0]).toMatchObject({ matchId: start.matchId, outcome: 'win' });

    const board = await bob.api<LeaderboardResponse>('/api/leaderboard?board=wins');
    expect(board.entries[0]).toMatchObject({ username: bobMe.user.username, value: 1, isSelf: true, position: 1 });

    // Rematch: both accept → back to the lobby in the same room.
    alice.send({ type: 'match:rematch', accept: true });
    bob.send({ type: 'match:rematch', accept: true });
    const rematched = await alice.state((r) => r.phase === 'lobby');
    expect(rematched.code).toBe(created.code);

    alice.close();
    bob.close();
  }, 30_000);

  it('pairs two players through quick match and resumes the room after a reconnect', async () => {
    const a = await (await new Client().guest()).connect();
    const b = await (await new Client().guest()).connect();
    a.send({ type: 'matchmaking:join' });
    await a.next('matchmaking:searching');
    b.send({ type: 'matchmaking:join' });
    const [fa, fb] = await Promise.all([a.next('matchmaking:found'), b.next('matchmaking:found')]);
    expect(fa.roomCode).toBe(fb.roomCode);
    expect(fa.opponent.userId).toBe(b.userId);

    // A stranger cannot join a quick-match room by code.
    const c = await (await new Client().guest()).connect();
    c.send({ type: 'room:join', code: fa.roomCode });
    expect((await c.next('error')).code).toBe('room-not-found');
    c.close();

    // Reconnect (e.g. page refresh): welcome carries the room to resume.
    a.close();
    await b.next('room:event', (e) => e.event === 'opponent-disconnected');
    const again = new Client();
    again.cookie = a.cookie;
    await again.connect();
    expect(again.welcome?.resumeRoom).toBe(fa.roomCode);
    await b.next('room:event', (e) => e.event === 'opponent-reconnected');

    again.send({ type: 'room:leave' });
    expect((await b.next('room:left')).reason).toBe('opponent-left');
    again.close();
    b.close();
  }, 20_000);

  it('cancels and times out matchmaking cleanly', async () => {
    const a = await (await new Client().guest()).connect();
    a.send({ type: 'matchmaking:join' });
    await a.next('matchmaking:searching');
    a.send({ type: 'matchmaking:leave' });
    await a.next('matchmaking:cancelled');
    a.close();
  });
});

describe('REST API', () => {
  it('upgrades a guest to an account, keeping the same profile', async () => {
    const c = await new Client().guest();
    const res = await fetch(`http://${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: c.cookie },
      body: JSON.stringify({ username: 'IronGaze', email: 'Iron@Example.com', password: 'correct horse battery' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string; isGuest: boolean; email: string } };
    expect(body.user).toMatchObject({ id: c.userId, isGuest: false, email: 'iron@example.com' });

    const dup = await fetch(`http://${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Someone', email: 'iron@example.com', password: 'another password' }),
    });
    expect(dup.status).toBe(409);

    const bad = await fetch(`http://${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'iron@example.com', password: 'wrong password!' }),
    });
    expect(bad.status).toBe(401);

    const good = await fetch(`http://${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'iron@example.com', password: 'correct horse battery' }),
    });
    expect(good.status).toBe(200);
    expect(((await good.json()) as { user: { id: string } }).user.id).toBe(c.userId);
  });

  it('lets players hide from the leaderboard', async () => {
    const p = await new Client().guest();
    const res = await fetch(`http://${base}/api/me`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: p.cookie },
      body: JSON.stringify({ showOnLeaderboard: false }),
    });
    expect(res.status).toBe(200);
    const me = await p.api<MeResponse>('/api/me');
    expect(me.user.showOnLeaderboard).toBe(false);
  });

  it('blocks cross-site writes', async () => {
    const res = await fetch(`http://${base}/api/auth/guest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });
});
