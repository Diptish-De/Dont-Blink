// Blink detection state machine. Pure and DOM-free: feed it FrameMetrics, read
// back its state and events. See docs/ARCHITECTURE.md § Blink detection.
//
//            ┌────────────── tracking good ──────────────┐
//            ▼                                           │
//  searching ─▶ calibrating ─▶ ready ──arm()──▶ armed ◀──┴── uncertain ──(grace exceeded)──▶ lost ■
//                   │  ▲                         │  ▲          ▲
//                   │  └─(failed: retry)         │  └─flicker   └── tracking poor (armed/closing)
//                   ▼                            ▼
//             calibration-failed              closing ──(reopened after ≥2 frames)──▶ blinked ■ (blink)
//                                                      └─(closed ≥ EYES_CLOSED_MS)──▶ blinked ■ (eyes-closed)
//
// Signal: per-eye closure fuses the eye aspect ratio (relative to the player's
// own calibrated open-eye baseline) with MediaPipe's blink blendshape. The two
// eyes are averaged, smoothed with a time-based EMA, and compared against
// hysteresis thresholds. Frames with poor tracking never count as a blink.
import type { FrameMetrics } from './metrics.ts';

export const DETECTION = {
  /** Good-quality frames needed to calibrate. */
  CALIBRATION_FRAMES: 20,
  /** Calibration must also span at least this long. */
  CALIBRATION_MIN_MS: 1200,
  /** Give up calibrating (with a reason) after this long. */
  CALIBRATION_TIMEOUT_MS: 10_000,
  /** Eye aspect ratio below which eyes are considered not measurable at all. */
  MIN_OPEN_EAR: 0.12,
  /** EAR at this fraction of the open baseline counts as fully closed. */
  CLOSED_EAR_RATIO: 0.5,
  /** Blendshape score treated as fully closed. */
  BLENDSHAPE_CLOSED: 0.75,
  /** Smoothing time constant (ms) for the closure signal. */
  SMOOTHING_TAU_MS: 35,
  /** Hysteresis: enter "closing" at or above, return to "open" below. */
  CLOSE_ENTER: 0.55,
  OPEN_EXIT: 0.3,
  /** A blink needs at least this many frames and milliseconds of closure. */
  MIN_CLOSED_FRAMES: 2,
  MIN_CLOSED_MS: 40,
  /** Closure sustained this long counts even without reopening (eyes held shut). */
  EYES_CLOSED_MS: 300,
  /** Continuous poor tracking tolerated during a match. Matches GAME.TRACKING_GRACE_MS. */
  TRACKING_GRACE_MS: 2500,
  /** Consecutive good frames required to leave "uncertain". */
  RESTORE_FRAMES: 3,
  /** Slow adaptation of the open-eye baseline while clearly open (per frame). */
  BASELINE_ADAPT_RATE: 0.003,
  BASELINE_ADAPT_MAX_CLOSURE: 0.15,
} as const;

export type DetectorState =
  | 'searching'
  | 'calibrating'
  | 'ready'
  | 'armed'
  | 'closing'
  | 'uncertain'
  | 'blinked'
  | 'lost';

export type QualityIssue =
  | 'no-face'
  | 'multiple-faces'
  | 'too-far'
  | 'too-close'
  | 'off-center'
  | 'head-turned'
  | 'head-tilted'
  | 'too-dark'
  | 'too-bright'
  | 'eyes-not-visible';

export type QualityLevel = 'good' | 'fair' | 'poor';

export interface Quality {
  level: QualityLevel;
  /** 0–1 */
  score: number;
  issues: QualityIssue[];
}

export type DetectorEvent =
  | { type: 'calibrated'; t: number }
  | { type: 'calibration-failed'; t: number; reason: QualityIssue | 'timeout' }
  | { type: 'blink'; t: number; durationMs: number; confidence: number }
  | { type: 'eyes-closed'; t: number; durationMs: number; confidence: number }
  | { type: 'tracking-uncertain'; t: number }
  | { type: 'tracking-restored'; t: number }
  | { type: 'tracking-lost'; t: number };

export interface Calibration {
  earLeft: number;
  earRight: number;
  blinkLeft: number;
  blinkRight: number;
  pitch: number;
  /** Spread of the open-eye EAR ratio during calibration (robust std estimate). */
  noise: number;
}

export interface DetectorSnapshot {
  state: DetectorState;
  /** Smoothed closure 0 (open) – 1 (closed). */
  closure: number;
  quality: Quality;
  /** 0–1 during calibration. */
  calibrationProgress: number;
  calibration: Calibration | null;
  /** When uncertain, ms remaining before the grace period expires. */
  graceRemainingMs: number | null;
  lastMetrics: FrameMetrics | null;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const median = (xs: number[]) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function assessQuality(m: FrameMetrics, cal: Calibration | null): Quality {
  if (m.faceCount === 0 || !Number.isFinite(m.earLeft) || !Number.isFinite(m.earRight)) {
    return { level: 'poor', score: 0, issues: ['no-face'] };
  }
  const issues: QualityIssue[] = [];
  let poor = false;
  const flag = (issue: QualityIssue, isPoor: boolean) => {
    issues.push(issue);
    if (isPoor) poor = true;
  };

  if (m.faceCount > 1) flag('multiple-faces', false);
  if (m.faceSize < 0.05) flag('too-far', true);
  else if (m.faceSize < 0.07) flag('too-far', false);
  if (m.faceSize > 0.5) flag('too-close', true);
  else if (m.faceSize > 0.36) flag('too-close', false);

  const offX = Math.abs(m.faceCenterX - 0.5);
  const offY = Math.abs(m.faceCenterY - 0.5);
  if (offX > 0.45 || offY > 0.45) flag('off-center', true);
  else if (offX > 0.33 || offY > 0.36) flag('off-center', false);

  if (Number.isFinite(m.yaw)) {
    const yaw = Math.abs(m.yaw);
    if (yaw > 0.42) flag('head-turned', true);
    else if (yaw > 0.26) flag('head-turned', false);
  }
  if (cal && Number.isFinite(m.pitch) && Number.isFinite(cal.pitch)) {
    const dp = Math.abs(m.pitch - cal.pitch);
    if (dp > 0.32) flag('head-tilted', true);
    else if (dp > 0.18) flag('head-tilted', false);
  }
  if (Number.isFinite(m.brightness)) {
    if (m.brightness < 14) flag('too-dark', true);
    else if (m.brightness < 38) flag('too-dark', false);
    else if (m.brightness > 238) flag('too-bright', false);
  }

  if (poor) return { level: 'poor', score: 0, issues };
  const score = clamp01(1 - issues.length * 0.25);
  return { level: issues.length ? 'fair' : 'good', score, issues };
}

export class BlinkDetector {
  private _state: DetectorState = 'searching';
  private cal: Calibration | null = null;
  private baseline: Calibration | null = null; // slowly adapted copy of `cal`
  private smoothed = 0;
  private lastT: number | null = null;
  private quality: Quality = { level: 'poor', score: 0, issues: ['no-face'] };
  private lastMetrics: FrameMetrics | null = null;

  // calibration
  private calSamples: FrameMetrics[] = [];
  private calStartedAt: number | null = null;
  private calIssueCounts = new Map<QualityIssue, number>();

  // closing / uncertainty
  private closingSince = 0;
  private closingFrames = 0;
  private closingPeak = 0;
  private uncertainSince: number | null = null;
  private goodStreak = 0;
  private lastQualityScore = 1;

  private readonly listeners = new Set<(e: DetectorEvent) => void>();

  get state(): DetectorState {
    return this._state;
  }

  get calibration(): Calibration | null {
    return this.cal;
  }

  onEvent(fn: (e: DetectorEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Begin (or restart) calibration. The player should look at the camera with eyes open. */
  startCalibration(t: number): void {
    this._state = 'calibrating';
    this.calSamples = [];
    this.calStartedAt = t;
    this.calIssueCounts.clear();
  }

  /** Reuse a previous calibration (e.g. between rematches on the same device). */
  restoreCalibration(cal: Calibration): void {
    this.cal = { ...cal };
    this.baseline = { ...cal };
    this._state = 'ready';
  }

  /** Start counting blinks (match start). */
  arm(t: number): void {
    if (!this.cal) throw new Error('cannot arm before calibration');
    this._state = 'armed';
    this.uncertainSince = null;
    this.goodStreak = 0;
    if (this.quality.level === 'poor') {
      this.enterUncertain(t);
    } else if (this.smoothed >= DETECTION.CLOSE_ENTER) {
      this.enterClosing(t);
    }
  }

  /** Stop counting (match over / aborted). Keeps the calibration. */
  disarm(): void {
    if (this.cal) this._state = 'ready';
    else this._state = 'searching';
    this.uncertainSince = null;
  }

  reset(): void {
    this._state = 'searching';
    this.cal = null;
    this.baseline = null;
    this.smoothed = 0;
    this.lastT = null;
    this.calSamples = [];
    this.calStartedAt = null;
    this.uncertainSince = null;
  }

  snapshot(): DetectorSnapshot {
    const t = this.lastT ?? 0;
    return {
      state: this._state,
      closure: this.smoothed,
      quality: this.quality,
      calibrationProgress:
        this._state === 'calibrating'
          ? Math.min(
              this.calSamples.length / DETECTION.CALIBRATION_FRAMES,
              this.calStartedAt === null || this.calSamples.length === 0
                ? 0
                : (t - this.calSamples[0]!.t) / DETECTION.CALIBRATION_MIN_MS,
              1,
            )
          : this.cal
            ? 1
            : 0,
      calibration: this.cal,
      graceRemainingMs:
        this._state === 'uncertain' && this.uncertainSince !== null
          ? Math.max(0, DETECTION.TRACKING_GRACE_MS - (t - this.uncertainSince))
          : null,
      lastMetrics: this.lastMetrics,
    };
  }

  /** Called when no camera frame has arrived for a while (stall, hidden tab). */
  noFrame(t: number): void {
    this.update({
      t,
      faceCount: 0,
      earLeft: NaN,
      earRight: NaN,
      blinkLeft: NaN,
      blinkRight: NaN,
      faceSize: 0,
      faceCenterX: NaN,
      faceCenterY: NaN,
      yaw: NaN,
      pitch: NaN,
      brightness: NaN,
    });
  }

  update(m: FrameMetrics): void {
    const dt = this.lastT === null ? 33 : Math.max(1, Math.min(250, m.t - this.lastT));
    this.lastT = m.t;
    this.lastMetrics = m;
    this.quality = assessQuality(m, this.cal);
    const usable = this.quality.level !== 'poor';

    // Closure is only computed when tracking is usable; otherwise it holds.
    let raw = NaN;
    if (usable && this.baseline) {
      raw = this.rawClosure(m, this.baseline);
      const alpha = 1 - Math.exp(-dt / DETECTION.SMOOTHING_TAU_MS);
      this.smoothed += alpha * (raw - this.smoothed);
    }

    switch (this._state) {
      case 'searching':
        if (usable) this.startCalibration(m.t);
        // startCalibration() changes the state; re-read it rather than the narrowed type.
        if ((this._state as DetectorState) === 'calibrating') this.calibrateStep(m);
        break;
      case 'calibrating':
        this.calibrateStep(m);
        break;
      case 'ready':
        if (usable && Number.isFinite(raw)) this.adaptBaseline(m);
        break;
      case 'armed':
        if (!usable) {
          this.enterUncertain(m.t);
        } else if (this.smoothed >= DETECTION.CLOSE_ENTER) {
          this.enterClosing(m.t);
        } else {
          this.adaptBaseline(m);
          this.lastQualityScore = this.quality.score;
        }
        break;
      case 'closing':
        if (!usable) {
          // Never confirm a blink from frames we cannot trust.
          this.enterUncertain(m.t);
          break;
        }
        if (this.smoothed >= DETECTION.OPEN_EXIT) {
          this.closingFrames += 1;
          this.closingPeak = Math.max(this.closingPeak, this.smoothed);
          if (m.t - this.closingSince >= DETECTION.EYES_CLOSED_MS) {
            this.finish('eyes-closed', m.t);
          }
        } else {
          const duration = m.t - this.closingSince;
          if (this.closingFrames >= DETECTION.MIN_CLOSED_FRAMES && duration >= DETECTION.MIN_CLOSED_MS) {
            this.finish('blink', m.t);
          } else {
            this._state = 'armed'; // single-frame flicker: rejected as noise
          }
        }
        break;
      case 'uncertain':
        if (usable) {
          this.goodStreak += 1;
          if (this.goodStreak >= DETECTION.RESTORE_FRAMES) {
            this._state = 'armed';
            this.uncertainSince = null;
            this.emit({ type: 'tracking-restored', t: m.t });
            if (this.smoothed >= DETECTION.CLOSE_ENTER) this.enterClosing(m.t);
          }
        } else {
          this.goodStreak = 0;
          if (this.uncertainSince !== null && m.t - this.uncertainSince >= DETECTION.TRACKING_GRACE_MS) {
            this._state = 'lost';
            this.emit({ type: 'tracking-lost', t: m.t });
          }
        }
        break;
      case 'blinked':
      case 'lost':
        break; // terminal until disarm()/reset()
    }
  }

  // ─── internals ──────────────────────────────────────────────────────────────

  private rawClosure(m: FrameMetrics, b: Calibration): number {
    const eye = (ear: number, earBase: number, bs: number, bsBase: number) => {
      const earClosure = clamp01((1 - ear / earBase) / (1 - DETECTION.CLOSED_EAR_RATIO));
      if (!Number.isFinite(bs) || !Number.isFinite(bsBase)) return earClosure;
      const bsClosure = clamp01((bs - bsBase) / Math.max(0.25, DETECTION.BLENDSHAPE_CLOSED - bsBase));
      return 0.5 * earClosure + 0.5 * bsClosure;
    };
    return (eye(m.earLeft, b.earLeft, m.blinkLeft, b.blinkLeft) + eye(m.earRight, b.earRight, m.blinkRight, b.blinkRight)) / 2;
  }

  private calibrateStep(m: FrameMetrics): void {
    const started = this.calStartedAt ?? m.t;
    if (this.quality.level === 'poor') {
      for (const issue of this.quality.issues) this.calIssueCounts.set(issue, (this.calIssueCounts.get(issue) ?? 0) + 1);
    } else {
      this.calSamples.push(m);
    }

    const enough =
      this.calSamples.length >= DETECTION.CALIBRATION_FRAMES &&
      m.t - this.calSamples[0]!.t >= DETECTION.CALIBRATION_MIN_MS;
    if (enough) {
      const result = this.computeCalibration(this.calSamples);
      if ('error' in result) {
        this.failCalibration(m.t, result.error);
      } else {
        this.cal = result;
        this.baseline = { ...result };
        this.smoothed = 0;
        this._state = 'ready';
        this.emit({ type: 'calibrated', t: m.t });
      }
      return;
    }
    if (m.t - started >= DETECTION.CALIBRATION_TIMEOUT_MS) {
      let worst: QualityIssue | 'timeout' = 'timeout';
      let max = 0;
      for (const [issue, n] of this.calIssueCounts) {
        if (n > max) {
          max = n;
          worst = issue;
        }
      }
      this.failCalibration(m.t, worst);
    }
  }

  private failCalibration(t: number, reason: QualityIssue | 'timeout'): void {
    this._state = 'searching';
    this.calSamples = [];
    this.calStartedAt = null;
    this.emit({ type: 'calibration-failed', t, reason });
  }

  private computeCalibration(samples: FrameMetrics[]): Calibration | { error: QualityIssue } {
    // Drop the lowest 40% of EAR samples so blinks during calibration don't skew the baseline.
    const openSet = (xs: number[]) => [...xs].sort((a, b) => a - b).slice(Math.floor(xs.length * 0.4));
    const lowSet = (xs: number[]) => [...xs].sort((a, b) => a - b).slice(0, Math.ceil(xs.length * 0.6));
    const earL = openSet(samples.map((s) => s.earLeft));
    const earR = openSet(samples.map((s) => s.earRight));
    const bsL = samples.map((s) => s.blinkLeft).filter(Number.isFinite);
    const bsR = samples.map((s) => s.blinkRight).filter(Number.isFinite);

    const cal: Calibration = {
      earLeft: median(earL),
      earRight: median(earR),
      blinkLeft: bsL.length ? median(lowSet(bsL)) : NaN,
      blinkRight: bsR.length ? median(lowSet(bsR)) : NaN,
      pitch: median(samples.map((s) => s.pitch).filter(Number.isFinite)),
      noise: 0,
    };
    if (!(cal.earLeft >= DETECTION.MIN_OPEN_EAR) || !(cal.earRight >= DETECTION.MIN_OPEN_EAR)) {
      return { error: 'eyes-not-visible' };
    }
    if ((cal.blinkLeft + cal.blinkRight) / 2 > 0.55) return { error: 'eyes-not-visible' };
    const ratios = [...earL.map((e) => e / cal.earLeft), ...earR.map((e) => e / cal.earRight)];
    const mad = median(ratios.map((r) => Math.abs(r - 1)));
    cal.noise = mad * 1.4826;
    return cal;
  }

  private adaptBaseline(m: FrameMetrics): void {
    if (!this.cal || !this.baseline || this.smoothed > DETECTION.BASELINE_ADAPT_MAX_CLOSURE || this.quality.level !== 'good') {
      return;
    }
    const r = DETECTION.BASELINE_ADAPT_RATE;
    const bound = (v: number, ref: number) => Math.min(ref * 1.25, Math.max(ref * 0.8, v));
    this.baseline.earLeft = bound(this.baseline.earLeft + r * (m.earLeft - this.baseline.earLeft), this.cal.earLeft);
    this.baseline.earRight = bound(this.baseline.earRight + r * (m.earRight - this.baseline.earRight), this.cal.earRight);
  }

  private enterClosing(t: number): void {
    this._state = 'closing';
    this.closingSince = t;
    this.closingFrames = 1;
    this.closingPeak = this.smoothed;
  }

  private enterUncertain(t: number): void {
    this._state = 'uncertain';
    this.uncertainSince = t;
    this.goodStreak = 0;
    this.emit({ type: 'tracking-uncertain', t });
  }

  private finish(kind: 'blink' | 'eyes-closed', t: number): void {
    this._state = 'blinked';
    const confidence = clamp01(Math.min(1, this.closingPeak) * (0.5 + 0.5 * this.lastQualityScore));
    this.emit({ type: kind, t, durationMs: t - this.closingSince, confidence });
  }

  private emit(e: DetectorEvent): void {
    for (const fn of this.listeners) fn(e);
  }
}
