// Camera access. The stream is requested only when the player reaches a
// screen that needs it, kept across lobby → arena → rematch, and stopped as
// soon as they leave. Frames never leave the device except as the optional
// peer-to-peer video to the opponent (see docs/PRIVACY.md).
import { Store } from '../../lib/store.ts';
import { prefs } from '../../lib/prefs.ts';

export type CameraError =
  | 'denied' // permission refused (by the user or a browser/OS policy)
  | 'not-found' // no camera available
  | 'in-use' // another app or tab holds the camera
  | 'insecure' // page not served over HTTPS
  | 'unsupported' // browser lacks getUserMedia
  | 'disconnected' // camera unplugged or revoked mid-session
  | 'unknown';

export interface CameraState {
  status: 'idle' | 'requesting' | 'active' | 'error';
  stream: MediaStream | null;
  error: CameraError | null;
  deviceId: string | null;
  label: string | null;
  devices: { deviceId: string; label: string }[];
  permission: PermissionState | 'unknown';
}

function mapError(err: unknown): CameraError {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'not-found';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'in-use';
    default:
      return 'unknown';
  }
}

export function cameraSupport(): CameraError | null {
  if (typeof window === 'undefined') return 'unsupported';
  if (!window.isSecureContext) return 'insecure';
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
  return null;
}

/** At most one automatic re-acquire per this window; a camera that keeps dropping surfaces an error. */
const AUTO_RESTART_COOLDOWN_MS = 15_000;
const AUTO_RESTART_DELAY_MS = 800;

class CameraStore {
  readonly store = new Store<CameraState>({
    status: 'idle',
    stream: null,
    error: null,
    deviceId: null,
    label: null,
    devices: [],
    permission: 'unknown',
  });
  private requestId = 0;
  private lastAutoRestart = 0;

  constructor() {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => void this.refreshDevices());
    }
    void this.watchPermission();
  }

  /** Request the camera (no-op if already active with the same device). */
  async start(deviceId: string | null = prefs.get().cameraId): Promise<boolean> {
    const unsupported = cameraSupport();
    if (unsupported) {
      this.store.patch({ status: 'error', error: unsupported });
      return false;
    }
    const current = this.store.get();
    if (current.status === 'active' && current.stream && (!deviceId || current.deviceId === deviceId)) return true;

    const id = ++this.requestId;
    this.store.patch({ status: 'requesting', error: null });
    const constraints = (device: string | null): MediaStreamConstraints => ({
      audio: false,
      video: {
        ...(device ? { deviceId: { exact: device } } : { facingMode: 'user' }),
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
    });

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId));
    } catch (err) {
      // A remembered camera may be gone: retry with the default before failing.
      if (deviceId && mapError(err) === 'not-found') return this.start(null);
      if (id !== this.requestId) return false;
      this.store.patch({ status: 'error', error: mapError(err), stream: null });
      void this.watchPermission();
      return false;
    }
    if (id !== this.requestId) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.release(false);
    const track = stream.getVideoTracks()[0];
    track?.addEventListener('ended', () => {
      if (this.store.get().stream !== stream) return;
      // The browser ended the track (USB hiccup, driver reset, OS privacy
      // toggle, unplugged). Re-acquire the same camera once; if that fails,
      // start() reports the specific reason (e.g. not-found when unplugged).
      const now = Date.now();
      if (now - this.lastAutoRestart > AUTO_RESTART_COOLDOWN_MS) {
        this.lastAutoRestart = now;
        const id = this.requestId;
        this.store.patch({ status: 'requesting', stream: null, error: null });
        // Give a re-enumerating device a moment to come back.
        setTimeout(() => {
          if (this.requestId === id) void this.start(settings?.deviceId ?? deviceId);
        }, AUTO_RESTART_DELAY_MS);
        return;
      }
      this.store.patch({ status: 'error', error: 'disconnected', stream: null });
    });
    const settings = track?.getSettings();
    this.store.patch({
      status: 'active',
      stream,
      error: null,
      deviceId: settings?.deviceId ?? deviceId,
      label: track?.label ?? null,
      permission: 'granted',
    });
    void this.refreshDevices();
    return true;
  }

  async switchTo(deviceId: string): Promise<boolean> {
    prefs.patch({ cameraId: deviceId });
    this.release(true);
    return this.start(deviceId);
  }

  /** Stop the camera completely (turns the camera light off). */
  stop(): void {
    this.requestId++;
    this.release(true);
  }

  async refreshDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const devices = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      this.store.patch({ devices });
    } catch {
      // ignore
    }
  }

  private release(resetStatus: boolean): void {
    const { stream } = this.store.get();
    stream?.getTracks().forEach((t) => t.stop());
    if (resetStatus) this.store.patch({ status: 'idle', stream: null, error: null });
  }

  private async watchPermission(): Promise<void> {
    try {
      const status = await navigator.permissions?.query({ name: 'camera' as PermissionName });
      if (!status) return;
      this.store.patch({ permission: status.state });
      status.onchange = () => this.store.patch({ permission: status.state });
    } catch {
      // Firefox/Safari may not support querying camera permission.
    }
  }
}

export const camera = new CameraStore();
