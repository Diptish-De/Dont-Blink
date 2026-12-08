# STARE OFF — Architecture

## 1. Overview

```
 Browser A                                   Server (one Node process)                  Browser B
┌──────────────────────────┐          ┌────────────────────────────────────┐      ┌──────────────────────────┐
│ Camera ─▶ Face Landmarker │          │ Fastify                            │      │                          │
│   (MediaPipe, local)      │  REST    │  /api/*  auth, stats, leaderboard  │      │       (same as A)        │
│      ▼                    │◀────────▶│  /ws     WebSocket gateway         │◀────▶│                          │
│ BlinkDetector (state m/c) │  WS      │   ├─ Matchmaker (FIFO)             │  WS  │                          │
│      ▼                    │  events  │   ├─ RoomManager → Room (authority)│      │                          │
│ Match controller ─────────┼─────────▶│   └─ RTT probe (ws ping/pong)      │      │                          │
│                           │          │ Drizzle ORM → Postgres / PGlite    │      │                          │
│ PeerLink (WebRTC) ◀───────┼──────────┼─── signalling relay only ──────────┼─────▶│ PeerLink                 │
│        ▲                  │          └────────────────────────────────────┘      │        ▲                 │
│        └──────────── encrypted P2P video (optional, never via server) ───────────┼────────┘                 │
└──────────────────────────┘                                                       └──────────────────────────┘
```

- **The client detects; the server decides.** Each browser turns its own camera into blink events. The server owns every phase change, timer, timestamp and verdict, and never accepts a client-reported winner.
- **One package, one language.** TypeScript end to end. Node 24 runs the server’s `.ts` files natively (type stripping), so there is no server build step. `shared/` holds types, constants and zod schemas used by both sides.

### Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Web | React 19, React Router 8, Vite 7, Tailwind v4, motion | Fast iteration; code-split routes keep the landing page light |
| Vision | `@mediapipe/tasks-vision` Face Landmarker (VIDEO mode, blendshapes) | Accurate 478-point mesh and per-eye blink scores; GPU with CPU fallback |
| Realtime | WebSocket (`@fastify/websocket`), zod-validated messages | Simple, ordered, bidirectional; one connection per player |
| Video | WebRTC, one-way offer/answer per session | P2P, end-to-end encrypted, zero server bandwidth; offers can never collide |
| Server | Fastify 5 | Fast, typed, first-class WebSocket and static plugins |
| Data | Drizzle ORM + Postgres (node-postgres) or PGlite | Typed schema and migrations; zero-setup local database |
| Tests | Vitest | Unit, simulation and full-stack tests in one runner |

## 2. Routes

| Path | Shell | Gate | Screen |
| --- | --- | --- | --- |
| `/` | — | — | Landing: hero and how it works |
| `/login`, `/signup` | App | — | Email auth; signup upgrades the current guest in place |
| `/home` | App | user | Play button, play a friend, practice, wins / losses / best stare, recent matches |
| `/play` | Focus | user | Quick Match: queue, search animation, camera check in parallel, timeout recovery |
| `/friend` | Focus | user | Create a private room or join by code |
| `/room/:code` | Focus | user | Lobby → countdown → live arena → result, rematch |
| `/practice` | Focus | user | Solo stare against your own best time (local only) |
| `/leaderboard` | App | — | Most wins and longest stare |
| `/settings` | App | user | Name and avatar, video sharing, leaderboard visibility, sound, camera test, account |
| `/privacy` | App | — | What is processed, transmitted and stored |

“user” means a guest profile is created automatically on first visit; no sign-up wall.

## 3. Realtime protocol (`shared/protocol.ts`, version 1)

All messages are JSON with a `type` field. Client messages are validated with zod and rate-limited by a token bucket per connection. Invalid input gets an `error` and, if repeated, disconnection.

**Client → server**

| Message | Notes |
| --- | --- |
| `ping {t}` | Clock sync (client estimates server offset) |
| `matchmaking:join` / `matchmaking:leave` | Quick Match queue |
| `room:create` / `room:join {code}` / `room:leave` | Private rooms |
| `player:camera-status {camera, shareVideo, calibrated}` | Lobby readiness inputs |
| `player:ready {ready}` | Only accepted when camera is on and calibrated |
| `player:tracking-status {matchId, state, quality}` | Heartbeat every 500 ms during a match; states `good · uncertain · lost · hidden` |
| `player:blink-event {matchId, seq, kind, confidence}` | **No client timestamp**; `seq` is monotonic per player |
| `match:rematch {accept}` | After a result |
| `rtc:signal {data}` | `hello`, or an SDP description or ICE candidate tagged with a session id; relayed to the opponent only. One side always offers, every offer starts a fresh connection on both sides, and signals for an older session are dropped |

**Server → client:**

- **Connection:** `welcome` (user, server time, room to resume) and `pong`.
- **Matchmaking:** `matchmaking:searching`, `found`, `timeout` and `cancelled`.
- **Room:** `room:state` (the full snapshot, sent on every change), `room:left` (with a reason) and `room:event` (the toast-worthy events).
- **Match:** `match:countdown`, `match:start`, `match:blink-received` and `match:end` (the full result).
- **Players:** `player:disconnect` and `player:tracking`.
- **Relays and errors:** `rtc:signal` (relayed) and `error`.

Only the latest tab per user is connected. Opening a second tab supersedes the first (close code 4000), and the old tab shows “Play here instead”.

## 4. Room state machine (`server/realtime/room.ts`)

```
waiting ──(2nd player)──▶ lobby ──(both ready)──▶ countdown ──(3 s)──▶ live ──(verdict)──▶ result
   ▲                        ▲  ◀──(un-ready / drop)──┘                                      │
   │                        └───────────────(both accept rematch, 2 min window)─────────────┘
   └──(private room: opponent leaves)          quick room: a leave closes the room
```

| Rule | Value |
| --- | --- |
| Countdown | 3 s; un-ready, a camera drop or calibration loss aborts it |
| Blink timing | `estimatedAt = receivedAt − min(RTT/2, 250 ms)`, where RTT is measured by the server’s own WebSocket pings, so a slow link doesn’t lose by lag |
| Adjudication window | 300 ms after the first blink report, to catch a near-simultaneous opponent blink |
| Draw | Both blinks within 60 ms of each other (`double-blink`) |
| Heartbeat | No tracking report for 3.5 s means a forfeit (`disconnect`) |
| Tracking lost | The client reports `lost` after a 2.5 s grace, or the server sees `hidden`/`uncertain` for too long; either way it is a forfeit (`tracking-lost`) |
| Network drop | 4 s to reconnect during a match, 30 s in the lobby |
| Time limit | 3 min; both players “win” the stare and the match is a draw (`time-limit`) |
| Stale or duplicate events | Rejected: wrong match id, wrong phase, before start, `seq` not increasing, or already reported |

Results are persisted in one transaction (with row locks on both players’ stats). If the database write fails, players still get the verdict, marked “not saved”.

## 5. Blink detection (`web/src/features/detection/`)

**Pipeline per frame** (requestVideoFrameCallback, at most ~30 fps):

1. **Face Landmarker → `metrics.ts`:** eye aspect ratio (EAR) per eye from six landmarks, the MediaPipe `eyeBlinkLeft/Right` blendshapes, face size, centre, yaw and pitch proxies, and brightness (sampled every 12 frames).
2. **Quality assessment:** no face, multiple faces, too far, too close, off-centre, head turned or tilted (relative to calibration), too dark, too bright, eyes not measurable. The level is `good`, `fair` or `poor`.
3. **Closure signal:**
   - Per eye: `0.5 × EAR closure` (relative to the player’s calibrated open-eye baseline; 50 % of baseline counts as closed) plus `0.5 × blendshape closure`.
   - The two eyes are averaged, then smoothed with a time-based EMA (τ = 35 ms) so behaviour is frame-rate independent.
4. **State machine (`BlinkDetector`):**

```
searching ─▶ calibrating ─▶ ready ──arm()──▶ armed ◀──flicker──┐
                │  ▲                           │                │
     (failed: retry)                           ├─▶ closing ─────┘ (reopened too fast)
                                               │      ├─(reopened after ≥2 frames & ≥40 ms)──▶ blinked ■ blink
                                               │      └─(closed ≥300 ms)───────────────────▶ blinked ■ eyes-closed
                                               └─▶ uncertain ──(tracking good again)──▶ armed
                                                        └──(2.5 s grace exceeded)──▶ lost ■
```

- **Calibration:** 20 good-quality frames spanning at least 1.2 s, with a 10 s timeout that reports the reason. Baselines use robust percentiles of the frames, and the open-eye baseline adapts slowly (bounded) while the eyes are clearly open.
- **Hysteresis:** enter `closing` at 0.55, return to open below 0.30. A squint or a single noisy frame never counts.
- **Uncertainty is not a blink.** Frames with poor tracking never advance the blink logic; they start a grace timer instead. That separates “lost your face” from “blinked”, and the server rules on it differently.
- **Glasses and lighting:** EAR and blendshapes fail in different ways, so fusing them is robust. The per-player baseline absorbs narrow eyes and glasses. Brightness guidance tells the player how to fix bad light.

`tests/detector.test.ts` drives the detector with synthetic frame streams, checking:

- blinks, flicker and squints
- held-closed eyes
- 15 fps input
- head turns and tracking loss
- a 60 s noise run with no false positives

## 6. Data model (`server/db/schema.ts`)

| Table | Holds |
| --- | --- |
| `users` | Guests and accounts in one table, plus avatar (hue and style) and the leaderboard opt-out. A guest becomes an account in place, so their stats carry over |
| `sessions` | sha256 of the session token, plus expiry |
| `player_stats` | Wins, losses, draws, streaks, best stare and total stare |
| `rooms` | Code, kind, creator, created and closed timestamps |
| `matches` | Kind, end reason, winner, duration and timestamps |
| `match_participants` | Per-player outcome, blink time, stare length and blink confidence |

The two leaderboards (most wins, longest stare) are computed with SQL window functions (`RANK()`). Players who hide themselves are left out.

## 7. Security

- **Sessions:** a random 32-byte token in an `HttpOnly; SameSite=Lax` cookie (`Secure` in production). Only its hash is stored, and sessions renew on use.
- **Passwords:** scrypt (N = 2^15) with a per-user salt. Login uses constant-time comparison and a dummy hash for unknown emails.
- **CSRF:** Origin and `Sec-Fetch-Site` checks on state-changing requests and on the WebSocket upgrade.
- **Rate limits:** per IP on guest creation, signup and login, and a token bucket per WebSocket connection.
- **Headers:** security headers on all responses and a strict CSP in production.
- **Secrets:** the repository contains no secrets; deployment settings come from environment variables.
- **Limits of anti-cheat:** the server validates membership, phase, ordering and duplicates, and measures latency itself. It can’t verify a camera, so the product states that this is a casual game.

## 8. Failure handling

| Situation | Behaviour |
| --- | --- |
| Camera denied, missing, busy, insecure or unsupported | A specific explanation plus a recovery action (retry or instructions); the camera is never required outside game screens |
| Camera drops (USB hiccup, driver reset, unplugged) | One automatic re-acquire of the same device after 800 ms, keeping the calibration. If it’s really gone, a specific error with Retry. Mid-match, the gap counts against the tracking grace; past 2.5 s the match ends as `tracking-lost` |
| No face, too close or far, dark, backlit | Live guidance on the camera tile; Ready stays disabled until calibrated |
| Tab hidden during a match | Reported as `hidden`; a forfeit after the grace period |
| Network drop | Automatic reconnect with backoff and resume into the room; the opponent sees a countdown |
| Refresh during a match | The server resumes the seat; the page rejoins the same room |
| Navigating away from an open room | A banner offers Rejoin or Leave; quick match shows the same choice |
| Matchmaking timeout (60 s) | Keep searching or invite a friend |
| Opponent leaves, room full, room closed, bad code | A dedicated screen with next actions |
| Duplicate or late events | Ignored by `seq` and phase checks |
| Database write fails | The verdict is still shown, flagged “result not saved” |
| Vision model missing | An operator-facing message (`pnpm setup`) instead of a hang |

## 9. Milestones

1. ✅ Audit, architecture, design system
2. ✅ Server: auth, data model and migrations, REST API
3. ✅ Realtime: gateway, matchmaker, authoritative rooms, results
4. ✅ Detection: metrics, calibrated detector state machine, engine, simulation tests
5. ✅ Frontend: landing, home, matchmaking, arena, results, leaderboard, settings, practice, privacy
6. ✅ Integration: two-browser QA in Chrome with fake media
7. Next:
   - multi-instance scaling (a shared room store)
   - TURN deployment
   - optional server-side replay of tracking telemetry for dispute review
