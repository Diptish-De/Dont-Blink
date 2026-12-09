# STARE OFF

**Don’t blink. Don’t lose.** A real-time multiplayer staring contest in the browser. Two players face each other on camera; the first blink detected loses.

- **Real blink detection.** MediaPipe Face Landmarker runs locally in each player’s browser, with per-player calibration, smoothing, hysteresis and tracking-quality gating.
- **Authoritative server.** Clients only report events; the server runs the match state machine, the timers, latency compensation and the verdict.
- **Quick Match** against a stranger, **private friend rooms** (code or invite link, rematches) and a solo **Practice** mode.
- **Optional peer-to-peer opponent video** over WebRTC. Video never passes through the game server.
- **No sign-up, nothing saved.** Type a name and play. To play a friend, share the room code. Players live only in server memory and are forgotten when they leave.

> **A casual game.** Blinks are detected on each player’s own device. The server referees everything it can (timing, order, duplicates, disconnects, tab switching), but it can’t see anyone’s camera, so a modified client could cheat. Don’t play for stakes.

## Quick start

Requirements: **Node.js 24+** (the server runs TypeScript directly) and **pnpm 10**.

```bash
pnpm install        # also downloads the face-landmark model (see below)
pnpm dev            # API + WebSocket on :8787, web app on http://localhost:5173
```

Open <http://localhost:5173>, type a name, click **Play now**, then open a second browser profile (or a private window) to play yourself.

### The vision model

`pnpm install` runs `scripts/setup-assets.mjs`, which:

- copies the MediaPipe WASM runtime into `web/public/mediapipe/wasm`
- downloads `face_landmarker.task` (about 3.6 MB) into `web/public/models`, verifying its SHA-256

Both are served from this app’s own origin; no third-party CDN is used at runtime. If the download failed (for example, offline), run `pnpm setup` again. Until then, the app shows a clear “model isn’t installed” message instead of starting a match.

### Testing on a phone (HTTPS on your LAN)

Browsers only allow the camera on `https://` or `localhost`. To test from a phone on the same network:

```bash
pnpm dev:https      # Vite with a self-signed certificate, listening on your LAN IP
```

Open `https://<your-computer-ip>:5173` on the phone and accept the certificate warning.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | API server (auto-restart on change) + Vite dev server |
| `pnpm dev:https` | Same, with HTTPS on the LAN for phone testing |
| `pnpm build` | Production build of the web app into `dist/web` |
| `pnpm start` | Run the server; in production it also serves `dist/web` |
| `pnpm test` | Unit, detector-simulation and end-to-end server tests (Vitest) |
| `pnpm typecheck` | Type-check web and server |
| `pnpm setup` | Re-fetch the vision model and WASM runtime |

## Configuration

Copy `.env.example` to `.env`. Every variable is optional for local development; the server loads `.env` itself at startup.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP / WebSocket port |
| `APP_ORIGIN` | `http://localhost:5173` (dev) | Public origin of the web app, used for Origin checks |
| `NODE_ENV` | `development` | `production` enables secure cookies, CSP and static serving |
| `ICE_SERVERS` | Google public STUN | JSON array of WebRTC ICE servers. Add TURN for players behind strict NATs |

No credentials are included in this repository.

## Deploy to Render

The repository includes a `Dockerfile` and a Render Blueprint (`render.yaml`) for a single web service. There is no database to set up.

1. In the [Render dashboard](https://dashboard.render.com), choose **New → Blueprint** and pick this repository.
2. Approve the plan. Render builds the image and starts it. The public address is detected automatically.
3. Open the `onrender.com` address once the health check passes. Every push to `main` redeploys.

Notes:

- Change `region` in `render.yaml` to the one closest to your players.
- The free plan sleeps when idle, so the first visit after a quiet spell takes up to a minute. Sleeping or redeploying clears everyone’s name and any open rooms, which is fine for a game with nothing to keep.
- If you add a custom domain, set `APP_ORIGIN` to it.
- Add `ICE_SERVERS` with a TURN relay for reliable opponent video on mobile networks.

**Why not Vercel or Netlify?** The game needs a long-running server that holds WebSocket connections and live rooms in memory. Serverless and static hosts can’t do that. The same `Dockerfile` works on Railway, Fly.io or any VPS.

## Production (any host)

```bash
pnpm install --frozen-lockfile
pnpm build
NODE_ENV=production APP_ORIGIN=https://stareoff.example pnpm start
```

- Put it behind a TLS-terminating reverse proxy that forwards WebSocket upgrades on `/ws`. The camera requires HTTPS.
- One server process holds players, live rooms and matchmaking in memory. Scale up rather than out, or add sticky routing plus a shared room store before running multiple instances.
- For reliable opponent video across networks, run a TURN server (for example coturn) and add it to `ICE_SERVERS`. Gameplay never depends on video.

## Windows note

Windows **Smart App Control** blocks the unsigned native binaries that Rollup and Rolldown normally use. This repo therefore:

- pins Vite 7 / Vitest 4
- overrides `rollup` with `@rollup/wasm-node` (see `pnpm.overrides` in `package.json`)

Builds are a little slower but work everywhere. On other platforms you can remove the override if you prefer the native binary.

## Project layout

```
shared/     Game constants, protocol schemas (zod), API types
server/     Fastify app: players (in memory), REST API, WebSocket gateway, rooms, matchmaker
web/        React app (Vite, Tailwind v4): pages, arena, camera, detection engine, WebRTC
tests/      Vitest: match results, room state machine, blink-detector simulation, full server integration
scripts/    Asset setup (vision model + WASM)
docs/       Architecture and privacy details
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design and [docs/PRIVACY.md](docs/PRIVACY.md) for exactly what is transmitted and stored.
