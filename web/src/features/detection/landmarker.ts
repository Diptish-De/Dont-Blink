// Loads MediaPipe Face Landmarker once. The WASM runtime and model are served
// from this app's own origin (see scripts/setup-assets.mjs) — no third-party CDN.
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

export type Delegate = 'GPU' | 'CPU';

export interface LoadedLandmarker {
  landmarker: FaceLandmarker;
  delegate: Delegate;
}

const WASM_BASE = '/mediapipe/wasm';
const MODEL_PATH = '/models/face_landmarker.task';

let loading: Promise<LoadedLandmarker> | null = null;

async function create(delegate: Delegate): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numFaces: 2,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: false,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

/** Resolves the shared landmarker, preferring the GPU delegate and falling back to CPU. */
export function loadLandmarker(): Promise<LoadedLandmarker> {
  loading ??= (async () => {
    const head = await fetch(MODEL_PATH, { method: 'HEAD' }).catch(() => null);
    if (!head?.ok) throw new Error('model-missing');
    try {
      return { landmarker: await create('GPU'), delegate: 'GPU' as const };
    } catch (gpuError) {
      console.warn('[detection] GPU delegate unavailable, using CPU', gpuError);
      return { landmarker: await create('CPU'), delegate: 'CPU' as const };
    }
  })().catch((err: unknown) => {
    loading = null; // allow a retry
    throw err;
  });
  return loading;
}

/** Starts downloading the model early (e.g. while the player reads instructions). */
export function preloadLandmarker(): void {
  void loadLandmarker().catch(() => {});
}
