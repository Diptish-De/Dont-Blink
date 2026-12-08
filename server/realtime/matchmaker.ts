// Quick-match queue: pairs players first-come, first-served.
import { GAME } from '#shared/game.ts';
import type { ServerMessage } from '#shared/protocol.ts';
import type { PlayerProfile } from './room.ts';

interface Ticket {
  profile: PlayerProfile;
  since: number;
}

export interface MatchmakerDeps {
  send(userId: string, msg: ServerMessage): void;
  /** Creates the room for a pair and notifies both players. */
  pair(a: PlayerProfile, b: PlayerProfile): void;
}

const TICK_MS = 1000;

export class Matchmaker {
  private readonly queue = new Map<string, Ticket>();
  private readonly interval: ReturnType<typeof setInterval>;

  private readonly deps: MatchmakerDeps;

  constructor(deps: MatchmakerDeps) {
    this.deps = deps;
    this.interval = setInterval(() => this.tick(), TICK_MS);
    this.interval.unref?.();
  }

  get size(): number {
    return this.queue.size;
  }

  isQueued(userId: string): boolean {
    return this.queue.has(userId);
  }

  join(profile: PlayerProfile): void {
    const existing = this.queue.get(profile.userId);
    const since = existing?.since ?? Date.now();
    this.queue.set(profile.userId, { profile, since });
    this.deps.send(profile.userId, {
      type: 'matchmaking:searching',
      since,
      timeoutAt: since + GAME.MATCHMAKING_TIMEOUT_MS,
    });
    this.match();
  }

  leave(userId: string): boolean {
    return this.queue.delete(userId);
  }

  stop(): void {
    clearInterval(this.interval);
    this.queue.clear();
  }

  tick(): void {
    const now = Date.now();
    for (const [userId, t] of this.queue) {
      if (now - t.since >= GAME.MATCHMAKING_TIMEOUT_MS) {
        this.queue.delete(userId);
        this.deps.send(userId, { type: 'matchmaking:timeout' });
      }
    }
    this.match();
  }

  private match(): void {
    // Map iteration order is insertion order, so the longest-waiting pair goes first.
    const waiting = [...this.queue.values()];
    for (let i = 0; i + 1 < waiting.length; i += 2) {
      const a = waiting[i]!;
      const b = waiting[i + 1]!;
      this.queue.delete(a.profile.userId);
      this.queue.delete(b.profile.userId);
      this.deps.pair(a.profile, b.profile);
    }
  }
}
