// Real-time event contracts between the browser and the authoritative server.
//
// Client → server messages are validated with zod on the server; anything that
// does not parse is rejected. Server → client messages are plain types: the
// server is the source of truth and the client renders what it is told.
//
// Transport: one WebSocket at /ws, JSON text frames `{ "type": ..., ...payload }`.
// Authentication: the session cookie sent with the upgrade request.
import { z } from 'zod';
import type { MatchResult, RoomSnapshot, SessionUser, Avatar, TrackingState } from './game.ts';

export const PROTOCOL_VERSION = 1;

const cameraStatus = z.enum(['pending', 'granted', 'denied', 'unavailable']);
const trackingState = z.enum(['idle', 'tracking', 'uncertain', 'lost', 'hidden']);
const id = z.string().min(1).max(64);

/** Identifies one WebRTC negotiation; signals from an older session are dropped. */
const rtcSession = z.string().min(1).max(32);

const rtcSignal = z.discriminatedUnion('kind', [
  /** "I'm ready for video": asks the calling side to start a fresh session. */
  z.object({ kind: z.literal('hello') }),
  z.object({
    kind: z.literal('description'),
    session: rtcSession,
    description: z.object({
      type: z.enum(['offer', 'answer']),
      sdp: z.string().max(32_000),
    }),
  }),
  z.object({
    kind: z.literal('candidate'),
    session: rtcSession,
    candidate: z
      .object({
        candidate: z.string().max(2_000),
        sdpMid: z.string().max(64).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
        usernameFragment: z.string().max(256).nullable().optional(),
      })
      .nullable(),
  }),
]);
export type RtcSignal = z.infer<typeof rtcSignal>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  /** Application-level clock sync. */
  z.object({ type: z.literal('ping'), t: z.number().finite() }),

  z.object({ type: z.literal('matchmaking:join') }),
  z.object({ type: z.literal('matchmaking:leave') }),

  z.object({ type: z.literal('room:create') }),
  z.object({ type: z.literal('room:join'), code: z.string().min(1).max(16) }),
  z.object({ type: z.literal('room:leave') }),

  /** Camera permission, video-sharing consent and calibration state. */
  z.object({
    type: z.literal('player:camera-status'),
    camera: cameraStatus,
    shareVideo: z.boolean(),
    calibrated: z.boolean(),
  }),
  z.object({ type: z.literal('player:ready'), ready: z.boolean() }),

  /** Heartbeat during a match (every GAME.HEARTBEAT_INTERVAL_MS) and on state changes. */
  z.object({
    type: z.literal('player:tracking-status'),
    matchId: id.nullable(),
    state: trackingState,
    /** 0–1 tracking quality score from the local detector. */
    quality: z.number().min(0).max(1),
  }),

  /**
   * The local detector confirmed a blink, sustained eye closure, or a tracking
   * loss beyond the grace period. `seq` increases per match; duplicates and
   * stale reports are ignored by the server.
   */
  z.object({
    type: z.literal('player:blink-event'),
    matchId: id,
    seq: z.number().int().min(1).max(1_000_000),
    kind: z.enum(['blink', 'eyes-closed', 'tracking-lost']),
    /** Detector confidence 0–1 (informational; the server records it). */
    confidence: z.number().min(0).max(1),
  }),

  z.object({ type: z.literal('match:rematch'), accept: z.boolean() }),

  /** WebRTC signalling, relayed only to the other player in the same room. */
  z.object({ type: z.literal('rtc:signal'), data: rtcSignal }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ClientMessageType = ClientMessage['type'];

export type ErrorCode =
  | 'bad-request'
  | 'unauthorized'
  | 'room-not-found'
  | 'room-full'
  | 'room-closed'
  | 'already-in-room'
  | 'already-queued'
  | 'not-in-room'
  | 'invalid-state'
  | 'not-ready'
  | 'rate-limited'
  | 'superseded'
  | 'internal';

export type RoomLeftReason =
  | 'left' // you left
  | 'opponent-left' // quick match: your opponent left before or after the match
  | 'lobby-timeout' // quick match: nobody got ready in time
  | 'idle' // private room expired
  | 'rematch-expired' // nobody accepted a rematch in time
  | 'disconnected'; // you were away longer than the grace period

export type RoomEventKind =
  | 'opponent-joined'
  | 'opponent-left'
  | 'opponent-disconnected'
  | 'opponent-reconnected'
  | 'countdown-aborted'
  | 'rematch-declined';

export type ServerMessage =
  | {
      type: 'welcome';
      protocol: number;
      user: SessionUser;
      serverTime: number;
      /** Room the user is still seated in (e.g. after a refresh). */
      resumeRoom: string | null;
      queued: boolean;
    }
  | { type: 'pong'; t: number; serverTime: number }
  | { type: 'matchmaking:searching'; since: number; timeoutAt: number }
  | {
      type: 'matchmaking:found';
      roomCode: string;
      opponent: { userId: string; username: string; avatar: Avatar };
    }
  | { type: 'matchmaking:timeout' }
  | { type: 'matchmaking:cancelled' }
  | { type: 'room:state'; room: RoomSnapshot }
  | { type: 'room:left'; code: string; reason: RoomLeftReason }
  | { type: 'room:event'; event: RoomEventKind; userId: string | null }
  | { type: 'match:countdown'; matchId: string; startsAt: number; serverTime: number }
  | { type: 'match:start'; matchId: string; startedAt: number }
  /** A blink report was accepted and is being adjudicated (instant feedback). */
  | { type: 'match:blink-received'; matchId: string; userId: string }
  | { type: 'match:end'; result: MatchResult }
  | { type: 'player:disconnect'; userId: string; graceMs: number }
  | { type: 'player:tracking'; userId: string; state: TrackingState }
  | { type: 'rtc:signal'; from: string; data: RtcSignal }
  | { type: 'error'; code: ErrorCode; message: string; context?: ClientMessageType };

export type ServerMessageType = ServerMessage['type'];
export type ServerMessageOf<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>;
