// Turns MediaPipe Face Landmarker output into the per-frame measurements the
// blink detector works with. Pure and DOM-free so it can be unit-tested.

export interface Landmark {
  x: number; // normalised 0–1 (image width)
  y: number; // normalised 0–1 (image height)
  z?: number;
}

export interface BlendshapeCategory {
  categoryName: string;
  score: number;
}

export interface FrameMetrics {
  /** Frame timestamp in ms (performance.now). */
  t: number;
  faceCount: number;
  /** Eye aspect ratio per eye (pixel-space, so independent of video aspect). NaN without a face. */
  earLeft: number;
  earRight: number;
  /** MediaPipe blink blendshape per eye, 0–1. NaN when unavailable. */
  blinkLeft: number;
  blinkRight: number;
  /** Distance between the outer eye corners as a fraction of frame width. */
  faceSize: number;
  faceCenterX: number;
  faceCenterY: number;
  /** Horizontal nose offset from the eye midpoint, in inter-ocular units. ~0 when facing the camera. */
  yaw: number;
  /** Vertical nose offset below the eye line, in inter-ocular units (compared against calibration). */
  pitch: number;
  /** Mean luma 0–255 of the frame, NaN when not sampled this frame. */
  brightness: number;
}

// Face-mesh indices. "Right"/"left" are the subject's own eyes.
const RIGHT_EYE = { outer: 33, inner: 133, pairs: [[159, 145], [160, 144], [158, 153]] as const };
const LEFT_EYE = { outer: 263, inner: 362, pairs: [[386, 374], [385, 380], [387, 373]] as const };
const NOSE_TIP = 1;

type Pt = { x: number; y: number };

function px(l: Landmark, w: number, h: number): Pt {
  return { x: l.x * w, y: l.y * h };
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function eyeAspectRatio(lm: Landmark[], eye: typeof RIGHT_EYE | typeof LEFT_EYE, w: number, h: number): number {
  const at = (i: number) => {
    const l = lm[i];
    return l ? px(l, w, h) : null;
  };
  const outer = at(eye.outer);
  const inner = at(eye.inner);
  if (!outer || !inner) return NaN;
  const width = dist(outer, inner);
  if (width <= 0) return NaN;
  let vertical = 0;
  for (const [u, d] of eye.pairs) {
    const a = at(u);
    const b = at(d);
    if (!a || !b) return NaN;
    vertical += dist(a, b);
  }
  return vertical / eye.pairs.length / width;
}

/** Empty metrics for a frame with no usable face. */
export function noFaceMetrics(t: number, faceCount = 0, brightness = NaN): FrameMetrics {
  return {
    t,
    faceCount,
    earLeft: NaN,
    earRight: NaN,
    blinkLeft: NaN,
    blinkRight: NaN,
    faceSize: 0,
    faceCenterX: NaN,
    faceCenterY: NaN,
    yaw: NaN,
    pitch: NaN,
    brightness,
  };
}

export function computeMetrics(input: {
  t: number;
  faces: Landmark[][];
  blendshapes: BlendshapeCategory[][];
  width: number;
  height: number;
  brightness?: number;
}): FrameMetrics {
  const { t, faces, width: w, height: h } = input;
  const brightness = input.brightness ?? NaN;
  if (faces.length === 0 || w <= 0 || h <= 0) return noFaceMetrics(t, 0, brightness);

  // Use the largest face (closest to the camera) as the player.
  let best = -1;
  let bestSize = 0;
  faces.forEach((lm, i) => {
    const a = lm[RIGHT_EYE.outer];
    const b = lm[LEFT_EYE.outer];
    if (!a || !b) return;
    const size = dist(px(a, w, h), px(b, w, h));
    if (size > bestSize) {
      bestSize = size;
      best = i;
    }
  });
  const lm = faces[best];
  if (!lm || bestSize <= 0) return noFaceMetrics(t, faces.length, brightness);

  const rOuter = px(lm[RIGHT_EYE.outer]!, w, h);
  const lOuter = px(lm[LEFT_EYE.outer]!, w, h);
  const nose = lm[NOSE_TIP] ? px(lm[NOSE_TIP], w, h) : null;
  const mid = { x: (rOuter.x + lOuter.x) / 2, y: (rOuter.y + lOuter.y) / 2 };

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of lm) {
    if (l.x < minX) minX = l.x;
    if (l.x > maxX) maxX = l.x;
    if (l.y < minY) minY = l.y;
    if (l.y > maxY) maxY = l.y;
  }

  const shapes = input.blendshapes[best] ?? [];
  const score = (name: string) => shapes.find((c) => c.categoryName === name)?.score ?? NaN;

  return {
    t,
    faceCount: faces.length,
    earLeft: eyeAspectRatio(lm, LEFT_EYE, w, h),
    earRight: eyeAspectRatio(lm, RIGHT_EYE, w, h),
    blinkLeft: score('eyeBlinkLeft'),
    blinkRight: score('eyeBlinkRight'),
    faceSize: bestSize / w,
    faceCenterX: (minX + maxX) / 2,
    faceCenterY: (minY + maxY) / 2,
    yaw: nose ? (nose.x - mid.x) / bestSize : NaN,
    pitch: nose ? (nose.y - mid.y) / bestSize : NaN,
    brightness,
  };
}
