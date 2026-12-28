/** Round a number to the given decimal precision. */
export function roundNumber(value: number, precision = 4): number {
  const factor = 10 ** precision;

  return Math.round(value * factor) / factor;
}

/** Interpolate linearly between `a` and `b`. */
export function lerp(a: number, b: number, factor: number): number {
  return (1 - factor) * a + factor * b;
}

/** Clamp `value` into `[min, max]`. */
export function clampToRange(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Clamp `value` into `[0, 1]`. */
export function clampUnit(value: number): number {
  return clampToRange(value, 0, 1);
}

/** Clamp `value` to `>= 0`. */
export function clampNonNegative(value: number): number {
  return Math.max(0, value);
}

/** Clamp `value` into `[0, 100]`. */
export function clampPercentage(value: number): number {
  return clampToRange(value, 0, 100);
}

/** Snap floating-point drift within `1e-9` of a 6-decimal coordinate while keeping intentional precision. */
export function cleanNormalizedCoordinate(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;

  return Math.abs(rounded - value) < 1e-9 ? rounded : value;
}
