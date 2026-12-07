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
