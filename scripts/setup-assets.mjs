// Prepares self-hosted computer-vision assets so the browser never has to fetch
// code or models from a third-party CDN at runtime:
//   1. copies the MediaPipe Tasks Vision WASM runtime out of node_modules
//   2. downloads the Face Landmarker model once and verifies its SHA-256
//
// Runs automatically after `pnpm install`; re-run with `pnpm setup`.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = join(root, 'web', 'public', 'mediapipe', 'wasm');
const modelDest = join(root, 'web', 'public', 'models', 'face_landmarker.task');

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function copyWasm() {
  if (!(await exists(wasmSrc))) {
    console.warn('[setup] @mediapipe/tasks-vision not installed yet — skipping WASM copy');
    return;
  }
  await mkdir(wasmDest, { recursive: true });
  const files = await readdir(wasmSrc);
  await Promise.all(files.map((f) => copyFile(join(wasmSrc, f), join(wasmDest, f))));
  console.log(`[setup] copied ${files.length} MediaPipe WASM files → web/public/mediapipe/wasm`);
}

async function fetchModel() {
  if (await exists(modelDest)) {
    const current = sha256(await readFile(modelDest));
    if (current === MODEL_SHA256) {
      console.log('[setup] face landmarker model present and verified');
      return;
    }
    console.warn('[setup] face landmarker model checksum mismatch — downloading again');
  }
  console.log('[setup] downloading face landmarker model (~3.7 MB)…');
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const digest = sha256(buf);
  if (digest !== MODEL_SHA256) {
    throw new Error(`model checksum mismatch: expected ${MODEL_SHA256}, got ${digest}`);
  }
  await mkdir(dirname(modelDest), { recursive: true });
  await writeFile(modelDest, buf);
  console.log('[setup] model saved → web/public/models/face_landmarker.task');
}

try {
  await copyWasm();
  await fetchModel();
} catch (err) {
  // Never break `pnpm install`; the app shows a clear error if assets are missing.
  console.error(`[setup] ${err instanceof Error ? err.message : err}`);
  console.error('[setup] blink detection will not work until `pnpm setup` succeeds');
}
