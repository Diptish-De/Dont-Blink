// Runs the face landmarker on the local camera video and feeds the blink
// detector. Frames are processed entirely in this browser tab.
import { Store } from '../../lib/store.ts';
import { camera } from '../camera/camera.ts';
import { BlinkDetector, type DetectorEvent, type DetectorSnapshot } from './blinkDetector.ts';
import { loadLandmarker, type Delegate, type LoadedLandmarker } from './landmarker.ts';
import { computeMetrics } from './metrics.ts';

export interface EngineState {
  status: 'idle' | 'loading' | 'running' | 'error';
  error: 'model-missing' | 'unsupported' | 'crashed' | null;
  delegate: Delegate | null;
  fps: number;
  hidden: boolean;
  detector: DetectorSnapshot;
}

/** Process at most ~30 fps; more adds CPU/battery cost without helping detection. */
const MIN_FRAME_INTERVAL_MS = 30;
/** No processed frame for this long → treat as a tracking gap. */
const STALL_MS = 450;
const BRIGHTNESS_EVERY_N_FRAMES = 12;

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export class DetectionEngine {
  readonly detector = new BlinkDetector();
  readonly store: Store<EngineState>;

  private video: VideoWithRvfc | null = null;
  private loaded: LoadedLandmarker | null = null;
  private running = false;
  private rvfcHandle: number | null = null;
  private rafHandle: number | null = null;
  private stallTimer: ReturnType<typeof setInterval> | null = null;
  private lastProcessed = 0;
  private lastVideoTime = -1;
  private frameCount = 0;
  private brightness = NaN;
  private fpsWindow: number[] = [];
  private notifyScheduled = false;
  private canvas: HTMLCanvasElement | null = null;
  private generation = 0;
  /** Camera the current calibration belongs to. */
  private sourceKey: string | null = null;

  constructor() {
    // Turning the camera off on purpose ends the calibration's validity: the
    // player may sit differently next time. (Automatic re-acquires never pass
    // through 'idle', so they keep it.)
    camera.store.subscribe(() => {
      if (camera.store.get().status === 'idle') this.sourceKey = null;
    });
    this.store = new Store<EngineState>({
      status: 'idle',
      error: null,
      delegate: null,
      fps: 0,
      hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
      detector: this.detector.snapshot(),
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.store.patch({ hidden: document.visibilityState === 'hidden' });
      });
    }
  }

  onEvent(fn: (e: DetectorEvent) => void): () => void {
    return this.detector.onEvent(fn);
  }

  isAttachedTo(video: HTMLVideoElement): boolean {
    return this.video === video;
  }

  /** Attach to a playing <video> showing the camera stream and start processing. */
  async start(video: HTMLVideoElement): Promise<void> {
    if (this.running && this.video === video) return;
    this.stop();
    // A different camera needs a fresh calibration; the same camera re-acquired
    // after a brief drop keeps it (quality gating still guards every frame).
    const stream = video.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks()[0];
    const sourceKey = track?.getSettings().deviceId || track?.label || stream?.id || null;
    if (sourceKey !== this.sourceKey) {
      this.detector.reset();
      this.sourceKey = sourceKey;
    }
    const generation = ++this.generation;
    this.video = video as VideoWithRvfc;
    this.store.patch({ status: 'loading', error: null });
    try {
      this.loaded = await loadLandmarker();
    } catch (err) {
      if (generation !== this.generation) return;
      const missing = err instanceof Error && err.message === 'model-missing';
      this.store.patch({ status: 'error', error: missing ? 'model-missing' : 'unsupported' });
      return;
    }
    if (generation !== this.generation) return; // stopped or restarted while loading
    this.running = true;
    this.store.patch({ status: 'running', delegate: this.loaded.delegate });
    this.stallTimer = setInterval(() => this.checkStall(), 200);
    this.schedule();
  }

  stop(): void {
    this.generation++;
    this.running = false;
    if (this.video && this.rvfcHandle !== null) this.video.cancelVideoFrameCallback?.(this.rvfcHandle);
    if (this.rafHandle !== null) cancelAnimationFrame(this.rafHandle);
    if (this.stallTimer) clearInterval(this.stallTimer);
    this.rvfcHandle = null;
    this.rafHandle = null;
    this.stallTimer = null;
    this.video = null;
    this.lastVideoTime = -1;
    this.fpsWindow = [];
    if (this.store.get().status !== 'error') this.store.patch({ status: 'idle', fps: 0 });
  }

  /** Full reset: forget the calibration (e.g. after switching cameras). */
  recalibrate(): void {
    this.detector.reset();
    this.notify();
  }

  private schedule(): void {
    const v = this.video;
    if (!this.running || !v) return;
    if (v.requestVideoFrameCallback) this.rvfcHandle = v.requestVideoFrameCallback(() => this.tick());
    else this.rafHandle = requestAnimationFrame(() => this.tick());
  }

  private tick(): void {
    const v = this.video;
    if (!this.running || !v || !this.loaded) return;
    const now = performance.now();
    if (
      v.readyState >= 2 &&
      v.videoWidth > 0 &&
      v.currentTime !== this.lastVideoTime &&
      now - this.lastProcessed >= MIN_FRAME_INTERVAL_MS
    ) {
      this.lastVideoTime = v.currentTime;
      this.lastProcessed = now;
      try {
        const result = this.loaded.landmarker.detectForVideo(v, now);
        if (this.frameCount++ % BRIGHTNESS_EVERY_N_FRAMES === 0) this.brightness = this.measureBrightness(v);
        this.detector.update(
          computeMetrics({
            t: now,
            faces: result.faceLandmarks,
            blendshapes: result.faceBlendshapes.map((c) => c.categories),
            width: v.videoWidth,
            height: v.videoHeight,
            brightness: this.brightness,
          }),
        );
        this.fpsWindow.push(now);
        while (this.fpsWindow.length && now - this.fpsWindow[0]! > 1000) this.fpsWindow.shift();
        this.notify();
      } catch (err) {
        console.error('[detection] frame processing failed', err);
        this.running = false;
        this.store.patch({ status: 'error', error: 'crashed' });
        return;
      }
    }
    this.schedule();
  }

  private checkStall(): void {
    if (!this.running) return;
    const now = performance.now();
    if (now - this.lastProcessed > STALL_MS) {
      this.detector.noFrame(now);
      this.notify();
    }
  }

  private measureBrightness(v: HTMLVideoElement): number {
    try {
      this.canvas ??= Object.assign(document.createElement('canvas'), { width: 32, height: 24 });
      const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return NaN;
      ctx.drawImage(v, 0, 0, 32, 24);
      const data = ctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
      return sum / (data.length / 4);
    } catch {
      return NaN;
    }
  }

  /** Coalesce UI updates to one per animation frame. */
  private notify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    requestAnimationFrame(() => {
      this.notifyScheduled = false;
      this.store.patch({ detector: this.detector.snapshot(), fps: this.fpsWindow.length });
    });
  }
}

/** One engine per tab: keeps the calibration across lobby → arena → rematch. */
export const engine = new DetectionEngine();
