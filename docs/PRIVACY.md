# STARE OFF — Privacy & data flows

This document describes exactly what the software does with camera data and personal data. The in-app page at `/privacy` says the same thing in player-facing language; keep the two in sync when behaviour changes.

## Camera

| Question | Answer |
| --- | --- |
| When is the camera requested? | Only on screens that need it: Quick Match, a room, Practice, and the Settings preview. It’s auto-started only if permission was granted earlier. |
| When is it released? | When the player leaves those screens. `AppShell` and Landing call `camera.stop()` on mount, Settings stops the preview on unmount, and Practice stops on unmount. |
| Where are frames processed? | In the browser tab, by MediaPipe Face Landmarker (WASM, GPU or CPU), served from the app’s own origin. |
| Are frames stored? | No. Frames go to the landmarker and are discarded. Nothing is written to disk, IndexedDB or local storage. |
| Are frames sent to the server? | **No.** The server never receives images, video, audio, landmarks or eye measurements. |
| Are frames sent anywhere? | Only if **Show my video to opponents** is on (the default): the live video track goes peer-to-peer to the current opponent over WebRTC (DTLS-SRTP, end-to-end encrypted). If a direct path fails and the operator configured a TURN server in `ICE_SERVERS`, the encrypted media may traverse that relay, which can’t decrypt it. With the toggle off, no video is sent: the connection’s video sender has no camera track attached (it is swapped out immediately if the toggle is switched off mid-session). |

We do **not** claim that video is never transmitted: it is transmitted to the opponent when the player allows it. That is disclosed:

- in the camera panel, before the camera is turned on
- in Settings
- on `/privacy`

## Sent to the game server

Over the WebSocket:

- **Game events:**
  - `player:blink-event`: match id, sequence number, `blink` or `eyes-closed`, and a 0–1 confidence score. No timestamp.
  - `player:tracking-status`: match id, coarse state (`good`, `uncertain`, `lost` or `hidden`) and a 0–1 quality score, every 500 ms during a match.
  - `player:camera-status`: camera on or off, whether video sharing is on, and whether the player is calibrated.
  - `player:ready`, matchmaking and room commands.
- **WebRTC signalling** (`rtc:signal`): SDP and ICE candidates, which contain network addresses. These are relayed to the opponent only and never stored.

Over REST: the player’s name and avatar (`PUT /api/player`), and reads of the current player and the client config.

## Kept on the server

There is no database. The server process keeps, in memory only:

| Data | Lifetime |
| --- | --- |
| Player: random id, name, avatar (hue and style index; no images), the random cookie token, last-seen time | Until 12 hours without activity (if not connected, seated or queued), or a server restart |
| Room: code, kind, seats, phase, the last match result (blink time in ms, stare length, outcome) | Until the room closes |
| Matchmaking queue entry | Until matched or cancelled |

Nothing is written to disk. Not kept at all: camera data, tracking telemetry, chat (there is none) and analytics.

## Elsewhere

- **Server logs:** Fastify request logs (method, URL, status, remote address) go to stdout at `info` level in production. Retention is up to the operator’s hosting setup.
- **Browser local storage:** the last name used (to prefill the name box), sound settings, camera choice, video-sharing preference and the practice best time. Only the name is ever sent, and only when the player presses Play or Save.
- **Cookies:**
  - `so_pid` (player) is HttpOnly, SameSite=Lax, Secure in production, and expires after 7 days. It holds a random token and nothing else.
  - There are no third-party or tracking cookies.

## Player controls

| Control | Where | Effect |
| --- | --- | --- |
| Show my video to opponents | Camera panel, Settings | No video is sent. Opponents see the avatar plus live status |
| Change name or look | Settings | Updates the in-memory player |
| Clear site data | Browser settings | Drops the cookie and local preferences; the server forgets the orphaned player within 12 hours |

## Fair-play disclosure

Detection runs on each player’s device, so a modified client could send false events. The server validates everything it can observe, but this is a **casual game**, and the UI says so on:

- the landing page
- the privacy page
- this repository’s README
