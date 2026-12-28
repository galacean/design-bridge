export interface Point2D {
  x: number;
  y: number;
}

/** Clamps a numeric value to `>= 0`. */
export function clampNonNegative(value: number): number {
  return Math.max(0, value);
}

/** Rounds a finite number to `precision` decimal places (normalizing `-0` to `0`); non-finite numbers map to `0`. */
export function roundLottieNumber(value: number, precision = 6): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;

  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Clamps a numeric channel into `[0, 1]` rounded to Lottie's 6-decimal precision. */
export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return roundLottieNumber(Math.min(1, Math.max(0, value)));
}

/** Solves `3*(1-u)^2*u*ox + 3*(1-u)*u^2*ix + u^3 = targetX` for `u` in `[0, 1]` via monotonic bisection. */
export function solveCubicBezierParameterForX(ox: number, ix: number, targetX: number): number {
  if (targetX <= 0) {
    return 0;
  }
  if (targetX >= 1) {
    return 1;
  }

  const clampedOx = Math.min(1, Math.max(0, ox));
  const clampedIx = Math.min(1, Math.max(0, ix));
  let low = 0;
  let high = 1;

  for (let iter = 0; iter < 44; iter++) {
    const mid = 0.5 * (low + high);
    const inv = 1 - mid;
    const x = 3 * inv * inv * mid * clampedOx + 3 * inv * mid * mid * clampedIx + mid * mid * mid;

    if (x < targetX) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return 0.5 * (low + high);
}

/** Evaluates cubic-Bezier easing `y(x)` at `progress` in `[0, 1]`. */
export function solveCubicBezierY(ox: number, oy: number, ix: number, iy: number, progress: number): number {
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  if (Math.abs(ox - oy) <= 1e-6 && Math.abs(ix - iy) <= 1e-6) {
    return progress;
  }

  const u = solveCubicBezierParameterForX(ox, ix, progress);
  const inv = 1 - u;

  return 3 * inv * inv * u * oy + 3 * inv * u * u * iy + u * u * u;
}

/** Computes interior `x''(u) = 0` inflection parameter `u` in `(0, 1)`, if present. */
export function computeBezierXInflectionParameter(ox: number, ix: number): number | undefined {
  const denom = 3 * ox - 3 * ix + 1;

  if (Math.abs(denom) <= 1e-12) {
    return undefined;
  }
  const u = (2 * ox - ix) / denom;

  return u > 1e-6 && u < 1 - 1e-6 ? u : undefined;
}

function lerpPoint2D(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Evaluates a 2D cubic Bezier curve at parameter `u` in `[0, 1]`. */
export function evalCubicBezierPoint(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, u: number): Point2D {
  const inv = 1 - u;
  const c0 = inv * inv * inv;
  const c1 = 3 * inv * inv * u;
  const c2 = 3 * inv * u * u;
  const c3 = u * u * u;

  return {
    x: c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x,
    y: c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y,
  };
}

/** Splits a 2D cubic Bezier curve at parameter `u` via De Casteljau subdivision. */
function splitCubicBezierAt(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  u: number,
): { left: [Point2D, Point2D, Point2D, Point2D]; right: [Point2D, Point2D, Point2D, Point2D] } {
  const p01 = lerpPoint2D(p0, p1, u);
  const p12 = lerpPoint2D(p1, p2, u);
  const p23 = lerpPoint2D(p2, p3, u);
  const p012 = lerpPoint2D(p01, p12, u);
  const p123 = lerpPoint2D(p12, p23, u);
  const p0123 = lerpPoint2D(p012, p123, u);

  return {
    left: [p0, p01, p012, p0123],
    right: [p0123, p123, p23, p3],
  };
}

/** Extracts the cubic Bezier sub-curve on `[u0, u1]` within `[0, 1]`. */
export function splitCubicBezierSlice(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  u0: number,
  u1: number,
): [Point2D, Point2D, Point2D, Point2D] {
  const clampedU0 = Math.min(1, Math.max(0, u0));
  const clampedU1 = Math.min(1, Math.max(clampedU0, u1));

  if (clampedU0 <= 1e-9 && clampedU1 >= 1 - 1e-9) {
    return [p0, p1, p2, p3];
  }
  if (clampedU1 <= 1e-9) {
    return [p0, p0, p0, p0];
  }
  const { left } = splitCubicBezierAt(p0, p1, p2, p3, clampedU1);

  if (clampedU0 <= 1e-9) {
    return left;
  }

  return splitCubicBezierAt(left[0], left[1], left[2], left[3], clampedU0 / clampedU1).right;
}
