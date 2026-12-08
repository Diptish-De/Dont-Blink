import { describe, expect, it } from 'vitest';
import { BlinkDetector, DETECTION, type DetectorEvent } from '../web/src/features/detection/blinkDetector.ts';
import { computeMetrics, type FrameMetrics, type Landmark } from '../web/src/features/detection/metrics.ts';

interface FrameOpts {
  ear?: number;
  bs?: number;
  face?: boolean;
  faces?: number;
  size?: number;
  yaw?: number;
  pitch?: number;
  brightness?: number;
}

function frame(t: number, o: FrameOpts = {}): FrameMetrics {
  const face = o.face ?? true;
  const ear = o.ear ?? 0.3;
  const bs = o.bs ?? 0.04;
  return {
    t,
    faceCount: face ? (o.faces ?? 1) : 0,
    earLeft: face ? ear : NaN,
    earRight: face ? ear : NaN,
    blinkLeft: face ? bs : NaN,
    blinkRight: face ? bs : NaN,
    faceSize: face ? (o.size ?? 0.12) : 0,
    faceCenterX: 0.5,
    faceCenterY: 0.5,
    yaw: o.yaw ?? 0,
    pitch: o.pitch ?? 0.6,
    brightness: o.brightness ?? 120,
  };
}

/** Simple deterministic PRNG for reproducible noise. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

class Sim {
  det = new BlinkDetector();
  events: DetectorEvent[] = [];
  t = 0;
  fps: number;
  constructor(fps = 30) {
    this.fps = fps;
    this.det.onEvent((e) => this.events.push(e));
  }
  get dt() {
    return 1000 / this.fps;
  }
  run(ms: number, o: FrameOpts | ((i: number) => FrameOpts) = {}) {
    const n = Math.round(ms / this.dt);
    for (let i = 0; i < n; i++) {
      this.t += this.dt;
      this.det.update(frame(this.t, typeof o === 'function' ? o(i) : o));
    }
  }
  calibrate() {
    this.run(1600);
    expect(this.det.state).toBe('ready');
    return this;
  }
  armed() {
    this.calibrate();
    this.det.arm(this.t);
    this.run(500);
    expect(this.det.state).toBe('armed');
    return this;
  }
  types() {
    return this.events.map((e) => e.type);
  }
}

describe('calibration', () => {
  it('calibrates from good frames and reports the baseline', () => {
    const s = new Sim();
    s.run(1600);
    expect(s.types()).toContain('calibrated');
    expect(s.det.calibration!.earLeft).toBeCloseTo(0.3, 3);
    expect(s.det.state).toBe('ready');
  });

  it('is not skewed by blinks during calibration', () => {
    const s = new Sim();
    s.run(1800, (i) => (i % 15 < 3 ? { ear: 0.09, bs: 0.8 } : {}));
    expect(s.det.calibration!.earLeft).toBeCloseTo(0.3, 3);
    expect(s.det.calibration!.blinkLeft).toBeLessThan(0.1);
  });

  it('fails clearly when the eyes cannot be measured', () => {
    const s = new Sim();
    s.run(1600, { ear: 0.08 });
    const failed = s.events.find((e) => e.type === 'calibration-failed');
    expect(failed).toMatchObject({ reason: 'eyes-not-visible' });
    expect(s.det.calibration).toBeNull();
  });

  it('times out with the dominant positioning problem', () => {
    const s = new Sim();
    s.det.startCalibration(0);
    s.run(DETECTION.CALIBRATION_TIMEOUT_MS + 100, { size: 0.03 });
    expect(s.events.find((e) => e.type === 'calibration-failed')).toMatchObject({ reason: 'too-far' });
  });

  it('adapts to each player: narrow eyes calibrate to a lower baseline', () => {
    const s = new Sim();
    s.run(1600, { ear: 0.19 });
    expect(s.det.state).toBe('ready');
    s.det.arm(s.t);
    s.run(3000, { ear: 0.19 });
    expect(s.det.state).toBe('armed'); // 0.19 is "open" for this player
    s.run(100, { ear: 0.07, bs: 0.85 });
    s.run(200);
    expect(s.types()).toContain('blink');
  });
});

describe('blink detection', () => {
  it('detects a normal blink (open → closed → open)', () => {
    const s = new Sim().armed();
    s.run(120, { ear: 0.08, bs: 0.85 });
    s.run(200);
    const blink = s.events.find((e) => e.type === 'blink');
    expect(blink).toBeDefined();
    expect(s.det.state).toBe('blinked');
    if (blink?.type === 'blink') expect(blink.confidence).toBeGreaterThan(0.6);
  });

  it('rejects a single-frame spike as noise', () => {
    const s = new Sim().armed();
    s.run(34, { ear: 0.05, bs: 0.9 }); // exactly one frame
    s.run(1000);
    expect(s.types()).not.toContain('blink');
    expect(s.det.state).toBe('armed');
  });

  it('ignores a partial squint', () => {
    const s = new Sim().armed();
    s.run(3000, { ear: 0.23, bs: 0.25 });
    expect(s.types()).not.toContain('blink');
    expect(s.types()).not.toContain('eyes-closed');
  });

  it('catches eyes held closed without waiting for them to reopen', () => {
    const s = new Sim().armed();
    s.run(500, { ear: 0.06, bs: 0.9 });
    expect(s.types()).toContain('eyes-closed');
  });

  it('detects blinks at a low frame rate', () => {
    const s = new Sim(15).armed();
    s.run(133, { ear: 0.08, bs: 0.85 }); // two frames at 15 fps
    s.run(300);
    expect(s.types()).toContain('blink');
  });

  it('produces no false positives from noisy (e.g. glasses) open-eye signals over a minute', () => {
    const s = new Sim().armed();
    const r = rng(42);
    s.run(60_000, () => ({ ear: 0.3 * (1 + (r() - 0.5) * 0.24), bs: 0.04 + r() * 0.12 }));
    expect(s.types()).not.toContain('blink');
    expect(s.types()).not.toContain('eyes-closed');
  });

  it('works when blendshapes are unavailable (EAR only)', () => {
    const s = new Sim().armed();
    s.run(120, { ear: 0.08, bs: NaN });
    s.run(200, { bs: NaN });
    expect(s.types()).toContain('blink');
  });

  it('counts closure at the moment of arming', () => {
    const s = new Sim().calibrate();
    s.run(200, { ear: 0.06, bs: 0.9 });
    s.det.arm(s.t);
    s.run(400, { ear: 0.06, bs: 0.9 });
    expect(s.types()).toContain('eyes-closed');
  });
});

describe('tracking uncertainty', () => {
  it('treats a brief tracking loss as uncertainty, not a blink', () => {
    const s = new Sim().armed();
    s.run(200, { face: false });
    expect(s.det.state).toBe('uncertain');
    s.run(500);
    expect(s.det.state).toBe('armed');
    expect(s.types()).toEqual(expect.arrayContaining(['tracking-uncertain', 'tracking-restored']));
    expect(s.types()).not.toContain('blink');
  });

  it('never confirms a blink from frames with lost tracking', () => {
    const s = new Sim().armed();
    s.run(66, { ear: 0.08, bs: 0.85 }); // closing begins
    s.run(300, { face: false }); // then the face disappears
    s.run(300);
    expect(s.types()).not.toContain('blink');
  });

  it('reports tracking lost after the grace period', () => {
    const s = new Sim().armed();
    s.run(DETECTION.TRACKING_GRACE_MS + 200, { face: false });
    expect(s.types()).toContain('tracking-lost');
    expect(s.det.state).toBe('lost');
  });

  it('treats a turned head as uncertain rather than a blink', () => {
    const s = new Sim().armed();
    s.run(400, { yaw: 0.6, ear: 0.12 });
    expect(s.det.state).toBe('uncertain');
    expect(s.types()).not.toContain('blink');
  });

  it('flags poor positioning and lighting', () => {
    const s = new Sim().calibrate();
    s.run(100, { brightness: 25, faces: 2 });
    const q = s.det.snapshot().quality;
    expect(q.level).toBe('fair');
    expect(q.issues).toEqual(expect.arrayContaining(['too-dark', 'multiple-faces']));
  });

  it('stays alive through camera stalls only within the grace period', () => {
    const s = new Sim().armed();
    s.det.noFrame(s.t + 400);
    expect(s.det.state).toBe('uncertain');
  });
});

describe('landmark metrics', () => {
  it('computes an aspect-corrected eye aspect ratio and head pose proxies', () => {
    // Build a minimal 478-point face with eyes 0.2 wide (normalised) and lids 0.06 apart.
    const lm: Landmark[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    const eye = (outer: number, inner: number, pairs: [number, number][], cx: number) => {
      lm[outer] = { x: cx - 0.05, y: 0.4 };
      lm[inner] = { x: cx + 0.05, y: 0.4 };
      for (const [u, d] of pairs) {
        lm[u] = { x: cx, y: 0.37 };
        lm[d] = { x: cx, y: 0.43 };
      }
    };
    eye(33, 133, [[159, 145], [160, 144], [158, 153]], 0.4);
    eye(263, 362, [[386, 374], [385, 380], [387, 373]], 0.6);
    lm[33] = { x: 0.35, y: 0.4 };
    lm[263] = { x: 0.65, y: 0.4 };
    lm[1] = { x: 0.5, y: 0.55 };
    const m = computeMetrics({
      t: 1,
      faces: [lm],
      blendshapes: [[{ categoryName: 'eyeBlinkLeft', score: 0.1 }, { categoryName: 'eyeBlinkRight', score: 0.2 }]],
      width: 640,
      height: 480,
    });
    // vertical 0.06*480 = 28.8 px; right eye width between 33 (0.35) and 133 (0.45) = 64 px
    expect(m.earRight).toBeCloseTo(28.8 / 64, 3);
    expect(m.blinkLeft).toBe(0.1);
    expect(m.faceCount).toBe(1);
    expect(m.yaw).toBeCloseTo(0, 5);
    expect(m.faceSize).toBeCloseTo(0.3, 5);
  });

  it('reports no face cleanly', () => {
    const m = computeMetrics({ t: 1, faces: [], blendshapes: [], width: 640, height: 480 });
    expect(m.faceCount).toBe(0);
    expect(Number.isNaN(m.earLeft)).toBe(true);
  });
});
