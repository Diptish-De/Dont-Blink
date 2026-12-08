// Registry of live rooms and of which room each player is seated in.
import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type RoomKind } from '#shared/game.ts';
import { Room, type ActionResult, type PlayerProfile, type RoomDeps } from './room.ts';

export type RoomManagerDeps = Omit<RoomDeps, 'onSeatRemoved' | 'onClosed'> & {
  onRoomCreated?: (room: Room) => void;
  onRoomClosed?: (room: Room) => void;
};

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly byUser = new Map<string, Room>();

  private readonly deps: RoomManagerDeps;

  constructor(deps: RoomManagerDeps) {
    this.deps = deps;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  roomOf(userId: string): Room | undefined {
    return this.byUser.get(userId);
  }

  get activeRooms(): number {
    return this.rooms.size;
  }

  /** Number of players currently in a countdown or live match. */
  get playersInMatch(): number {
    let n = 0;
    for (const room of this.rooms.values()) if (room.phase === 'live' || room.phase === 'countdown') n += room.size;
    return n;
  }

  createPrivate(host: PlayerProfile): Room {
    const room = this.create('private', host.userId);
    room.join(host);
    this.byUser.set(host.userId, room);
    return room;
  }

  createQuick(a: PlayerProfile, b: PlayerProfile): Room {
    const room = this.create('quick', a.userId);
    room.join(a);
    this.byUser.set(a.userId, room);
    room.join(b);
    this.byUser.set(b.userId, room);
    return room;
  }

  join(code: string, profile: PlayerProfile): ActionResult & { room?: Room } {
    const room = this.rooms.get(code);
    if (!room || room.closed) return { ok: false, code: 'room-not-found', message: 'That room does not exist or has closed.' };
    if (room.kind !== 'private' && !room.has(profile.userId)) {
      return { ok: false, code: 'room-not-found', message: 'That room is not open to join.' };
    }
    const current = this.byUser.get(profile.userId);
    if (current && current !== room) {
      return { ok: false, code: 'already-in-room', message: 'Leave your current room first.' };
    }
    const result = room.join(profile);
    if (result.ok) this.byUser.set(profile.userId, room);
    return { ...result, room };
  }

  leave(userId: string): ActionResult {
    const room = this.byUser.get(userId);
    if (!room) return { ok: false, code: 'not-in-room', message: 'You are not in a room.' };
    return room.leave(userId, 'left');
  }

  closeAll(): void {
    for (const room of [...this.rooms.values()]) room.close(null);
  }

  private create(kind: RoomKind, createdBy: string): Room {
    const code = this.uniqueCode();
    const room = new Room(code, kind, createdBy, {
      ...this.deps,
      onSeatRemoved: (r, userId) => {
        if (this.byUser.get(userId) === r) this.byUser.delete(userId);
      },
      onClosed: (r) => {
        this.rooms.delete(r.code);
        for (const [userId, seated] of this.byUser) if (seated === r) this.byUser.delete(userId);
        this.deps.onRoomClosed?.(r);
      },
    });
    this.rooms.set(code, room);
    this.deps.onRoomCreated?.(room);
    return room;
  }

  private uniqueCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }
}
