import type { IRValidationErrorCode } from './contract.js';
import type { ValidationContext } from './context.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Accept strings containing non-whitespace characters; preserve surrounding whitespace for exact identity matching. */
export function isIRId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isNumberTuple(value: unknown, length: number): value is number[] {
  if (!Array.isArray(value) || value.length !== length) {
    return false;
  }
  for (const element of value) {
    if (!isFiniteNumber(element)) {
      return false;
    }
  }

  return true;
}

export function isNormalizedNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 1;
}

export function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

export function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isNormalizedColor(value: unknown): value is number[] {
  return isNumberTuple(value, 4) && value.every(isNormalizedNumber);
}

export function isOneOfConst<T extends Record<string, string>>(value: unknown, constants: T): boolean {
  return typeof value === 'string' && Object.values(constants).includes(value);
}

export function validateOptionalFiniteNumber(
  ctx: ValidationContext,
  value: unknown,
  code: IRValidationErrorCode,
  path: string,
  options: { min?: number; max?: number } = {},
  layerId?: string,
): void {
  if (value === undefined) {
    return;
  }

  if (
    !isFiniteNumber(value) ||
    (options.min != null && value < options.min) ||
    (options.max != null && value > options.max)
  ) {
    ctx.error(code, path, 'must be a finite number in the supported range', layerId);
  }
}

export function validateOptionalPositiveFiniteNumber(
  ctx: ValidationContext,
  value: unknown,
  code: IRValidationErrorCode,
  path: string,
  layerId?: string,
): void {
  if (value !== undefined && !isPositiveFiniteNumber(value)) {
    ctx.error(code, path, 'must be a finite number greater than 0', layerId);
  }
}

export function validateColor(
  ctx: ValidationContext,
  value: unknown,
  code: IRValidationErrorCode,
  path: string,
  layerId?: string,
): void {
  if (!isNormalizedColor(value)) {
    ctx.error(code, path, 'must be an RGBA tuple with every channel in the 0..1 range', layerId);
  }
}

export function validateSourceRect(
  ctx: ValidationContext,
  value: unknown,
  code: IRValidationErrorCode,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error(code, path, 'must be an object', layerId);

    return;
  }

  const u = value['u'];
  const v = value['v'];
  const width = value['width'];
  const height = value['height'];
  const rotated = value['rotated'];

  const uValid = isFiniteNumber(u) && u >= 0 && u < 1;
  const vValid = isFiniteNumber(v) && v >= 0 && v < 1;
  const widthValid = isFiniteNumber(width) && width > 0 && width <= 1;
  const heightValid = isFiniteNumber(height) && height > 0 && height <= 1;

  if (!uValid) {
    ctx.error(code, `${path}.u`, 'must be a finite number in [0, 1)', layerId);
  }
  if (!vValid) {
    ctx.error(code, `${path}.v`, 'must be a finite number in [0, 1)', layerId);
  }
  if (!widthValid) {
    ctx.error(code, `${path}.width`, 'must be a finite number in (0, 1]', layerId);
  }
  if (!heightValid) {
    ctx.error(code, `${path}.height`, 'must be a finite number in (0, 1]', layerId);
  }
  if (uValid && widthValid && u + width > 1 + 1e-6) {
    ctx.error(code, `${path}.width`, 'u + width must not exceed 1', layerId);
  }
  if (vValid && heightValid && v + height > 1 + 1e-6) {
    ctx.error(code, `${path}.height`, 'v + height must not exceed 1', layerId);
  }
  if (rotated !== undefined && typeof rotated !== 'boolean') {
    ctx.error(code, `${path}.rotated`, 'must be boolean when present', layerId);
  }
}

export function validateGradientColorStops(
  ctx: ValidationContext,
  value: unknown,
  code: IRValidationErrorCode,
  path: string,
  layerId?: string,
): void {
  if (!Array.isArray(value) || value.length === 0) {
    ctx.error(code, path, 'must be a non-empty array', layerId);

    return;
  }
  let previousPosition = Number.NEGATIVE_INFINITY;

  for (const [index, stop] of value.entries()) {
    const stopPath = `${path}[${index}]`;

    if (!isNumberTuple(stop, 5)) {
      ctx.error(code, stopPath, 'must be [position, r, g, b, a]', layerId);
      continue;
    }
    if (!stop.every(isNormalizedNumber)) {
      ctx.error(code, stopPath, 'must contain values in the 0..1 range', layerId);
    }
    if (isNormalizedNumber(stop[0])) {
      if (stop[0] < previousPosition) {
        ctx.error(code, `${stopPath}[0]`, 'positions must be sorted in ascending order', layerId);
      }
      previousPosition = stop[0];
    }
  }
}

export function validateSpriteSheetGrid(
  ctx: ValidationContext,
  value: Record<string, unknown>,
  code: IRValidationErrorCode,
  path: string,
  layerId?: string,
): number | undefined {
  const rows = value['rows'];
  const columns = value['columns'];
  const totalFrames = value['totalFrames'];
  const rowsValid = isPositiveSafeInteger(rows);
  const columnsValid = isPositiveSafeInteger(columns);

  if (!rowsValid) {
    ctx.error(code, `${path}.rows`, 'must be a positive safe integer', layerId);
  }
  if (!columnsValid) {
    ctx.error(code, `${path}.columns`, 'must be a positive safe integer', layerId);
  }
  const maxFrames = rowsValid && columnsValid ? rows * columns : undefined;

  if (totalFrames === undefined) {
    return maxFrames;
  }
  if (!isPositiveSafeInteger(totalFrames)) {
    ctx.error(code, `${path}.totalFrames`, 'must be a positive safe integer', layerId);

    return undefined;
  }
  if (maxFrames !== undefined && totalFrames > maxFrames) {
    ctx.error(code, `${path}.totalFrames`, 'must not exceed rows * columns', layerId);

    return undefined;
  }

  return totalFrames;
}
