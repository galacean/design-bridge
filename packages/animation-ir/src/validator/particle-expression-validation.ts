import { IRParticleColorExpressionType, IRParticleExpressionType } from '../schema/particle.js';
import type { IRValidationErrorCode } from './contract.js';
import type { ValidationContext } from './context.js';
import { isFiniteNumber, isRecord, validateColor, validateGradientColorStops } from './value-validation.js';

export const PARTICLE_AXES = ['x', 'y', 'z'] as const;

export interface ExpressionRange {
  min?: number;
  minExclusive?: boolean;
  max?: number;
}

function validateExpressionValue(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  range: ExpressionRange,
  layerId?: string,
): void {
  if (!isFiniteNumber(value)) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'must be a finite number', layerId);

    return;
  }
  if (range.min !== undefined && (range.minExclusive === true ? value <= range.min : value < range.min)) {
    const comparison = range.minExclusive === true ? 'greater than' : 'greater than or equal to';

    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, `must be a finite number ${comparison} ${range.min}`, layerId);

    return;
  }
  if (range.max !== undefined && value > range.max) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, `must be less than or equal to ${range.max}`, layerId);
  }
}

function validateProgress(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  normalized: boolean,
  layerId?: string,
): value is number {
  if (!isFiniteNumber(value) || (normalized && (value < 0 || value > 1))) {
    ctx.error(
      'IR_PARTICLE_EXPRESSION_INVALID',
      path,
      normalized ? 'must be a finite number in the 0..1 range' : 'must be finite',
      layerId,
    );

    return false;
  }

  return true;
}

function validateCurvePoint(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  range: ExpressionRange,
  normalizedProgress: boolean,
  layerId?: string,
): number | undefined {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'must be an object', layerId);

    return undefined;
  }

  const progress = value['progress'];

  validateProgress(ctx, progress, `${path}.progress`, normalizedProgress, layerId);
  if (normalizedProgress) {
    validateExpressionValue(ctx, value['value'], `${path}.value`, range, layerId);
  } else if (!isFiniteNumber(value['value'])) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', `${path}.value`, 'must be finite', layerId);
  }

  return isFiniteNumber(progress) ? progress : undefined;
}

export function validateCurveKeyframes(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  range: ExpressionRange,
  layerId?: string,
): void {
  if (!Array.isArray(value) || value.length === 0) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'must be a non-empty array', layerId);

    return;
  }

  let previousProgress = -Infinity;

  for (const [index, keyframe] of value.entries()) {
    const keyframePath = `${path}[${index}]`;

    if (!isRecord(keyframe)) {
      ctx.error('IR_PARTICLE_EXPRESSION_INVALID', keyframePath, 'must be an object', layerId);
      continue;
    }

    const progress = validateCurvePoint(ctx, keyframe, keyframePath, range, true, layerId);

    if (progress != null) {
      if (progress <= previousProgress) {
        ctx.error(
          'IR_PARTICLE_EXPRESSION_INVALID',
          `${keyframePath}.progress`,
          'must be greater than the preceding keyframe progress',
          layerId,
        );
      }
      previousProgress = progress;
    }
    if (keyframe['hold'] !== undefined && typeof keyframe['hold'] !== 'boolean') {
      ctx.error('IR_PARTICLE_EXPRESSION_INVALID', `${keyframePath}.hold`, 'must be boolean when present', layerId);
    }
    if (keyframe['inControl'] !== undefined) {
      validateCurvePoint(ctx, keyframe['inControl'], `${keyframePath}.inControl`, range, false, layerId);
    }
    if (keyframe['outControl'] !== undefined) {
      validateCurvePoint(ctx, keyframe['outControl'], `${keyframePath}.outControl`, range, false, layerId);
    }
  }
}

export function validateParticleScalarExpression(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  range: ExpressionRange = {},
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'must be an object', layerId);

    return;
  }

  switch (value['type']) {
    case IRParticleExpressionType.Constant:
      validateExpressionValue(ctx, value['value'], `${path}.value`, range, layerId);

      break;
    case IRParticleExpressionType.RandomBetweenConstants:
      validateExpressionValue(ctx, value['min'], `${path}.min`, range, layerId);
      validateExpressionValue(ctx, value['max'], `${path}.max`, range, layerId);
      if (isFiniteNumber(value['min']) && isFiniteNumber(value['max']) && value['max'] < value['min']) {
        ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'max must be greater than or equal to min', layerId);
      }

      break;
    case IRParticleExpressionType.Curve:
      validateCurveKeyframes(ctx, value['keyframes'], `${path}.keyframes`, range, layerId);

      break;
    default:
      ctx.error(
        'IR_PARTICLE_EXPRESSION_INVALID',
        `${path}.type`,
        'must be constant, randomBetweenConstants, or curve',
        layerId,
      );
  }
}

export function validateStartDelayExpression(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', path, 'must be an object', layerId);

    return;
  }
  if (
    value['type'] !== IRParticleExpressionType.Constant &&
    value['type'] !== IRParticleExpressionType.RandomBetweenConstants
  ) {
    ctx.error('IR_PARTICLE_EXPRESSION_INVALID', `${path}.type`, 'must be constant or randomBetweenConstants', layerId);

    return;
  }

  validateParticleScalarExpression(ctx, value, path, { min: 0 }, layerId);
}

export function validateParticleColorExpression(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_COLOR_INVALID', path, 'must be an object', layerId);

    return;
  }

  switch (value['type']) {
    case IRParticleColorExpressionType.Constant:
      validateColor(ctx, value['color'], 'IR_PARTICLE_COLOR_INVALID', `${path}.color`, layerId);

      break;
    case IRParticleColorExpressionType.RandomBetweenColors:
      validateColor(ctx, value['min'], 'IR_PARTICLE_COLOR_INVALID', `${path}.min`, layerId);
      validateColor(ctx, value['max'], 'IR_PARTICLE_COLOR_INVALID', `${path}.max`, layerId);

      break;
    case IRParticleColorExpressionType.RandomFromPalette: {
      const colors = value['colors'];

      if (!Array.isArray(colors) || colors.length === 0) {
        ctx.error('IR_PARTICLE_COLOR_INVALID', `${path}.colors`, 'must be a non-empty color array', layerId);
      } else {
        for (const [index, color] of colors.entries()) {
          validateColor(ctx, color, 'IR_PARTICLE_COLOR_INVALID', `${path}.colors[${index}]`, layerId);
        }
      }

      break;
    }
    case IRParticleColorExpressionType.Gradient:
      validateGradientColorStops(ctx, value['stops'], 'IR_PARTICLE_COLOR_INVALID', `${path}.stops`, layerId);

      break;
    default:
      ctx.error(
        'IR_PARTICLE_COLOR_INVALID',
        `${path}.type`,
        'must be constant, randomBetweenColors, randomFromPalette, or gradient',
        layerId,
      );
  }
}

export function validateParticleSizeExpression(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_SIZE_INVALID', path, 'must be a scalar expression or { x, y, z? } object', layerId);

    return;
  }
  if (value['type'] !== undefined) {
    if (PARTICLE_AXES.some(axis => value[axis] !== undefined)) {
      ctx.error('IR_PARTICLE_SIZE_INVALID', path, 'cannot mix scalar expression and per-axis fields', layerId);
    }
    validateParticleScalarExpression(ctx, value, path, { min: 0 }, layerId);

    return;
  }

  if (value['x'] === undefined || value['y'] === undefined) {
    ctx.error('IR_PARTICLE_SIZE_INVALID', path, 'per-axis size must define both x and y', layerId);
  }
  if (value['x'] !== undefined) {
    validateParticleScalarExpression(ctx, value['x'], `${path}.x`, { min: 0 }, layerId);
  }
  if (value['y'] !== undefined) {
    validateParticleScalarExpression(ctx, value['y'], `${path}.y`, { min: 0 }, layerId);
  }
  if (value['z'] !== undefined) {
    validateParticleScalarExpression(ctx, value['z'], `${path}.z`, { min: 0 }, layerId);
  }
}

export function validateAxisExpressions(
  ctx: ValidationContext,
  value: Record<string, unknown>,
  path: string,
  errorCode: IRValidationErrorCode,
  range: ExpressionRange,
  layerId?: string,
): void {
  if (!PARTICLE_AXES.some(axis => value[axis] !== undefined)) {
    ctx.error(errorCode, path, 'must define at least one of x, y, or z', layerId);
  }
  for (const axis of PARTICLE_AXES) {
    if (value[axis] !== undefined) {
      validateParticleScalarExpression(ctx, value[axis], `${path}.${axis}`, range, layerId);
    }
  }
}

export function validateParticleScalarOrAxisExpressions(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  errorCode: IRValidationErrorCode,
  range: ExpressionRange,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error(errorCode, path, 'must be a scalar expression or { x?, y?, z? } object', layerId);

    return;
  }
  if (value['type'] !== undefined) {
    if (PARTICLE_AXES.some(axis => value[axis] !== undefined)) {
      ctx.error(errorCode, path, 'cannot mix scalar expression and per-axis fields', layerId);
    }
    validateParticleScalarExpression(ctx, value, path, range, layerId);

    return;
  }
  validateAxisExpressions(ctx, value, path, errorCode, range, layerId);
}
