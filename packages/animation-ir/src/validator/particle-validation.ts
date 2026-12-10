import { IRBlendMode } from '../schema/layer.js';
import {
  IRParticleArcMode, IRParticleConeEmitFrom, IRParticleRenderMode, IRParticleShapeType,
  IRParticleSideMode,
} from '../schema/particle.js';
import type { IRValidationErrorCode } from './contract.js';
import type { ValidationContext } from './context.js';
import {
  validateAxisExpressions, validateParticleColorExpression, validateParticleScalarExpression,
  validateParticleScalarOrAxisExpressions, validateParticleSizeExpression, validateStartDelayExpression,
} from './particle-expression-validation.js';
import {
  isFiniteNumber, isIRId, isNonNegativeSafeInteger, isNormalizedNumber, isNumberTuple,
  isOneOfConst, isPositiveFiniteNumber, isPositiveSafeInteger, isRecord,
  validateGradientColorStops, validateSourceRect,
} from './value-validation.js';

const MAX_UINT32 = 0xFFFFFFFF;

function validateBursts(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerDurationFrames: number,
  layerId?: string,
): void {
  if (value === undefined) {
    return;
  }
  if (!Array.isArray(value)) {
    ctx.error('IR_PARTICLE_BURST_INVALID', path, 'must be an array when present', layerId);

    return;
  }

  for (const [index, burst] of value.entries()) {
    const burstPath = `${path}[${index}]`;

    if (!isRecord(burst)) {
      ctx.error('IR_PARTICLE_BURST_INVALID', burstPath, 'must be an object', layerId);
      continue;
    }

    const frameOffset = burst['frameOffset'];
    const cycleCount = burst['cycleCount'];
    const repeatIntervalFrames = burst['repeatIntervalFrames'];

    if (!isFiniteNumber(frameOffset) || frameOffset < 0 || frameOffset >= layerDurationFrames) {
      ctx.error(
        'IR_PARTICLE_BURST_INVALID',
        `${burstPath}.frameOffset`,
        'must be a finite frame offset within the Layer visible range',
        layerId,
      );
    }
    if (!isNonNegativeSafeInteger(burst['count'])) {
      ctx.error('IR_PARTICLE_BURST_INVALID', `${burstPath}.count`, 'must be a non-negative safe integer', layerId);
    }
    if (cycleCount !== 'infinite' && !isPositiveSafeInteger(cycleCount)) {
      ctx.error(
        'IR_PARTICLE_BURST_INVALID',
        `${burstPath}.cycleCount`,
        "must be a positive safe integer or 'infinite'",
        layerId,
      );
    }
    if (!isFiniteNumber(repeatIntervalFrames) || repeatIntervalFrames < 0) {
      ctx.error(
        'IR_PARTICLE_BURST_INVALID',
        `${burstPath}.repeatIntervalFrames`,
        'must be a non-negative finite frame count',
        layerId,
      );
    }
    if (
      (cycleCount === 'infinite' || (isPositiveSafeInteger(cycleCount) && cycleCount > 1)) &&
      repeatIntervalFrames === 0
    ) {
      ctx.error(
        'IR_PARTICLE_BURST_INVALID',
        `${burstPath}.repeatIntervalFrames`,
        'must be greater than 0 when the burst has repeated cycles',
        layerId,
      );
    }
    if (
      isFiniteNumber(frameOffset) && frameOffset < layerDurationFrames &&
      isPositiveSafeInteger(cycleCount) &&
      isFiniteNumber(repeatIntervalFrames) && repeatIntervalFrames >= 0 &&
      frameOffset + (cycleCount - 1) * repeatIntervalFrames >= layerDurationFrames
    ) {
      ctx.error(
        'IR_PARTICLE_BURST_INVALID',
        burstPath,
        'finite burst cycles must finish within the Layer visible range',
        layerId,
      );
    }
    if (burst['probability'] !== undefined && !isNormalizedNumber(burst['probability'])) {
      ctx.error('IR_PARTICLE_BURST_INVALID', `${burstPath}.probability`, 'must be in the 0..1 range', layerId);
    }
    if (burst['offset'] !== undefined && !isNumberTuple(burst['offset'], 3)) {
      ctx.error('IR_PARTICLE_BURST_INVALID', `${burstPath}.offset`, 'must be a finite [dx, dy, dz] tuple', layerId);
    }
  }
}

function validateNonNegativeDimension(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  errorCode: IRValidationErrorCode,
  layerId?: string,
): void {
  if (!isFiniteNumber(value) || value < 0) {
    ctx.error(errorCode, path, 'must be a finite non-negative number', layerId);
  }
}

function validateShapeArc(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (value !== undefined && (!isFiniteNumber(value) || value < 0 || value > 360)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', path, 'must be a finite angle in the 0..360 range', layerId);
  }
}

function validateShapeThickness(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (value !== undefined && !isNormalizedNumber(value)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', path, 'must be a finite number in the 0..1 range', layerId);
  }
}

function validateParticleShape(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', path, 'must be an object', layerId);

    return;
  }
  if (!isOneOfConst(value['type'], IRParticleShapeType)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.type`, 'is invalid', layerId);

    return;
  }
  if (value['offset'] !== undefined && !isNumberTuple(value['offset'], 3)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.offset`, 'must be a finite [x, y, z] tuple', layerId);
  }
  if (value['rotation'] !== undefined && !isNumberTuple(value['rotation'], 3)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.rotation`, 'must be a finite [rx, ry, rz] tuple', layerId);
  }
  if (value['arcMode'] !== undefined && !isOneOfConst(value['arcMode'], IRParticleArcMode)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.arcMode`, 'is invalid', layerId);
  }
  if (value['alignToDirection'] !== undefined && typeof value['alignToDirection'] !== 'boolean') {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.alignToDirection`, 'must be boolean when present', layerId);
  }
  if (value['upDirection'] !== undefined) {
    const up = value['upDirection'];

    if (!isNumberTuple(up, 3) || Math.hypot(up[0], up[1], up[2]) === 0) {
      ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.upDirection`, 'must be a non-zero finite [x, y, z] tuple', layerId);
    }
  }
  if (value['spread'] !== undefined && (!isFiniteNumber(value['spread']) || value['spread'] < 0 || value['spread'] > 180)) {
    ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.spread`, 'must be a finite angle in the 0..180 range', layerId);
  }

  switch (value['type']) {
    case IRParticleShapeType.Point:
      break;
    case IRParticleShapeType.Line:
      validateNonNegativeDimension(ctx, value['length'], `${path}.length`, 'IR_PARTICLE_SHAPE_INVALID', layerId);

      break;
    case IRParticleShapeType.Circle:
    case IRParticleShapeType.Sphere:
    case IRParticleShapeType.Hemisphere:
      validateNonNegativeDimension(ctx, value['radius'], `${path}.radius`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      validateShapeThickness(ctx, value['thickness'], `${path}.thickness`, layerId);
      validateShapeArc(ctx, value['arc'], `${path}.arc`, layerId);

      break;
    case IRParticleShapeType.Rectangle:
      validateNonNegativeDimension(ctx, value['width'], `${path}.width`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      validateNonNegativeDimension(ctx, value['height'], `${path}.height`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      validateShapeThickness(ctx, value['thickness'], `${path}.thickness`, layerId);

      break;
    case IRParticleShapeType.Cone:
      if (!isFiniteNumber(value['angle']) || value['angle'] < 0 || value['angle'] > 90) {
        ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.angle`, 'must be a finite angle in the 0..90 range', layerId);
      }
      validateNonNegativeDimension(ctx, value['radius'], `${path}.radius`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      if (value['length'] !== undefined) {
        validateNonNegativeDimension(ctx, value['length'], `${path}.length`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      }
      if (value['emitFrom'] !== undefined && !isOneOfConst(value['emitFrom'], IRParticleConeEmitFrom)) {
        ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.emitFrom`, "must be 'base' or 'volume'", layerId);
      }
      validateShapeArc(ctx, value['arc'], `${path}.arc`, layerId);

      break;
    case IRParticleShapeType.Torus:
      validateNonNegativeDimension(ctx, value['radius'], `${path}.radius`, 'IR_PARTICLE_SHAPE_INVALID', layerId);
      validateNonNegativeDimension(
        ctx, value['tubeRadius'], `${path}.tubeRadius`, 'IR_PARTICLE_SHAPE_INVALID', layerId,
      );
      validateShapeThickness(ctx, value['thickness'], `${path}.thickness`, layerId);
      validateShapeArc(ctx, value['arc'], `${path}.arc`, layerId);

      break;
    case IRParticleShapeType.Points: {
      const points = value['points'];

      if (!Array.isArray(points) || points.length === 0) {
        ctx.error(
          'IR_PARTICLE_SHAPE_INVALID', `${path}.points`, 'must be a non-empty array of 2D or 3D point tuples', layerId,
        );
      } else {
        for (const [index, point] of points.entries()) {
          if (!isNumberTuple(point, 2) && !isNumberTuple(point, 3)) {
            ctx.error(
              'IR_PARTICLE_SHAPE_INVALID',
              `${path}.points[${index}]`,
              'must be a finite [x, y] or [x, y, z] tuple',
              layerId,
            );
          }
        }
      }
      if (value['assetId'] !== undefined && !isIRId(value['assetId'])) {
        ctx.error('IR_PARTICLE_SHAPE_INVALID', `${path}.assetId`, 'must be a valid Asset ID', layerId);
      }

      break;
    }
  }
}

function validateParticleRenderer(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', path, 'must be an object', layerId);

    return;
  }
  if (value['assetId'] !== undefined && !isIRId(value['assetId'])) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', `${path}.assetId`, 'must be a valid Asset ID', layerId);
  }
  if (value['sourceRect'] !== undefined) {
    validateSourceRect(ctx, value['sourceRect'], 'IR_PARTICLE_RENDERER_INVALID', `${path}.sourceRect`, layerId);
  }
  if (value['renderMode'] !== undefined && !isOneOfConst(value['renderMode'], IRParticleRenderMode)) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', `${path}.renderMode`, 'is invalid', layerId);
  }
  if (value['blendMode'] !== undefined && !isOneOfConst(value['blendMode'], IRBlendMode)) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', `${path}.blendMode`, 'is invalid', layerId);
  }
  if (value['pivot'] !== undefined && !isNumberTuple(value['pivot'], 2)) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', `${path}.pivot`, 'must be a finite [x, y] tuple', layerId);
  }
  if (value['side'] !== undefined && !isOneOfConst(value['side'], IRParticleSideMode)) {
    ctx.error('IR_PARTICLE_RENDERER_INVALID', `${path}.side`, 'is invalid', layerId);
  }
}

function validateParticleVelocityOverLifetime(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_VELOCITY_INVALID', path, 'must be an object', layerId);

    return;
  }
  for (const scalarField of ['speedModifier', 'gravityModifier'] as const) {
    if (value[scalarField] !== undefined) {
      validateParticleScalarExpression(ctx, value[scalarField], `${path}.${scalarField}`, {}, layerId);
    }
  }
  if (value['gravity'] !== undefined && !isNumberTuple(value['gravity'], 3)) {
    ctx.error('IR_PARTICLE_VELOCITY_INVALID', `${path}.gravity`, 'must be a finite [gx, gy, gz] tuple', layerId);
  }
  if (value['linear'] !== undefined) {
    const linear = value['linear'];

    if (!isRecord(linear)) {
      ctx.error('IR_PARTICLE_VELOCITY_INVALID', `${path}.linear`, 'must be an object', layerId);
    } else {
      validateAxisExpressions(ctx, linear, `${path}.linear`, 'IR_PARTICLE_VELOCITY_INVALID', {}, layerId);
    }
  }
  if (value['orbital'] !== undefined) {
    const orbital = value['orbital'];

    if (!isRecord(orbital)) {
      ctx.error('IR_PARTICLE_VELOCITY_INVALID', `${path}.orbital`, 'must be an object', layerId);
    } else {
      if (orbital['center'] !== undefined && !isNumberTuple(orbital['center'], 3)) {
        ctx.error(
          'IR_PARTICLE_VELOCITY_INVALID', `${path}.orbital.center`, 'must be a finite [x, y, z] tuple', layerId,
        );
      }
      if (orbital['radial'] !== undefined) {
        validateParticleScalarExpression(ctx, orbital['radial'], `${path}.orbital.radial`, {}, layerId);
      }
      const hasAxis = orbital['x'] !== undefined || orbital['y'] !== undefined || orbital['z'] !== undefined;

      if (!hasAxis && orbital['radial'] === undefined) {
        ctx.error('IR_PARTICLE_VELOCITY_INVALID', `${path}.orbital`, 'must define at least one axis or radial', layerId);
      } else if (hasAxis) {
        validateAxisExpressions(ctx, orbital, `${path}.orbital`, 'IR_PARTICLE_VELOCITY_INVALID', {}, layerId);
      }
    }
  }
}

function validateParticleColorOverLifetime(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_COLOR_INVALID', path, 'must be an object', layerId);

    return;
  }
  if (value['color'] === undefined && value['opacity'] === undefined) {
    ctx.error('IR_PARTICLE_COLOR_INVALID', path, 'must define color, opacity, or both', layerId);

    return;
  }
  if (value['color'] !== undefined) {
    validateGradientColorStops(ctx, value['color'], 'IR_PARTICLE_COLOR_INVALID', `${path}.color`, layerId);
  }
  if (value['opacity'] !== undefined) {
    validateParticleScalarExpression(ctx, value['opacity'], `${path}.opacity`, { min: 0, max: 1 }, layerId);
  }
}

function validateParticleTextureSheetAnimation(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_TEXTURE_SHEET_INVALID', path, 'must be an object', layerId);

    return;
  }
  const rows = value['rows'];
  const columns = value['columns'];
  const validRows = isPositiveSafeInteger(rows);
  const validColumns = isPositiveSafeInteger(columns);

  if (!validRows) {
    ctx.error('IR_PARTICLE_TEXTURE_SHEET_INVALID', `${path}.rows`, 'must be a positive safe integer', layerId);
  }
  if (!validColumns) {
    ctx.error('IR_PARTICLE_TEXTURE_SHEET_INVALID', `${path}.columns`, 'must be a positive safe integer', layerId);
  }
  const maxFrames = validRows && validColumns ? rows * columns : undefined;
  let activeFrames = maxFrames;

  if (value['totalFrames'] !== undefined) {
    const total = value['totalFrames'];

    if (!isPositiveSafeInteger(total)) {
      ctx.error(
        'IR_PARTICLE_TEXTURE_SHEET_INVALID', `${path}.totalFrames`, 'must be a positive safe integer', layerId,
      );
      activeFrames = undefined;
    } else if (maxFrames !== undefined && total > maxFrames) {
      ctx.error(
        'IR_PARTICLE_TEXTURE_SHEET_INVALID',
        `${path}.totalFrames`,
        'must not exceed rows * columns',
        layerId,
      );
      activeFrames = undefined;
    } else {
      activeFrames = total;
    }
  }
  if (value['startFrame'] !== undefined) {
    validateParticleScalarExpression(
      ctx,
      value['startFrame'],
      `${path}.startFrame`,
      { min: 0, ...(activeFrames !== undefined && { max: activeFrames - 1 }) },
      layerId,
    );
  }
  if (value['frameOverLifetime'] !== undefined) {
    validateParticleScalarExpression(
      ctx, value['frameOverLifetime'], `${path}.frameOverLifetime`, { min: 0, max: 1 }, layerId,
    );
  }
  if (value['cycles'] !== undefined && (!isFiniteNumber(value['cycles']) || value['cycles'] < 0)) {
    ctx.error('IR_PARTICLE_TEXTURE_SHEET_INVALID', `${path}.cycles`, 'must be a finite non-negative number', layerId);
  }
}

function validateParticleTrail(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_TRAIL_INVALID', path, 'must be an object', layerId);

    return;
  }
  validateParticleScalarExpression(
    ctx, value['lifetime'], `${path}.lifetime`, { min: 0, minExclusive: true }, layerId,
  );
  validateParticleScalarExpression(ctx, value['widthOverTrail'], `${path}.widthOverTrail`, { min: 0 }, layerId);
  if (value['maxPoints'] !== undefined && (!isPositiveSafeInteger(value['maxPoints']) || value['maxPoints'] < 2)) {
    ctx.error('IR_PARTICLE_TRAIL_INVALID', `${path}.maxPoints`, 'must be a safe integer greater than or equal to 2', layerId);
  }
  if (value['minVertexDistance'] !== undefined) {
    validateNonNegativeDimension(
      ctx, value['minVertexDistance'], `${path}.minVertexDistance`, 'IR_PARTICLE_TRAIL_INVALID', layerId,
    );
  }
  for (const flag of ['dieWithParticles', 'sizeAffectsWidth', 'inheritParticleColor'] as const) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      ctx.error('IR_PARTICLE_TRAIL_INVALID', `${path}.${flag}`, 'must be boolean when present', layerId);
    }
  }
  for (const rampField of ['colorOverTrail', 'colorOverLifetime'] as const) {
    if (value[rampField] !== undefined) {
      validateGradientColorStops(ctx, value[rampField], 'IR_PARTICLE_TRAIL_INVALID', `${path}.${rampField}`, layerId);
    }
  }
  if (value['opacityOverLifetime'] !== undefined) {
    validateParticleScalarExpression(
      ctx, value['opacityOverLifetime'], `${path}.opacityOverLifetime`, { min: 0, max: 1 }, layerId,
    );
  }
  if (value['assetId'] !== undefined && !isIRId(value['assetId'])) {
    ctx.error('IR_PARTICLE_TRAIL_INVALID', `${path}.assetId`, 'must be a valid Asset ID', layerId);
  }
  if (value['blendMode'] !== undefined && !isOneOfConst(value['blendMode'], IRBlendMode)) {
    ctx.error('IR_PARTICLE_TRAIL_INVALID', `${path}.blendMode`, 'is invalid', layerId);
  }
}

export function validateParticleContent(
  ctx: ValidationContext,
  value: unknown,
  path: string,
  layerDurationFrames: number,
  layerId?: string,
): void {
  if (!isRecord(value)) {
    ctx.error('IR_PARTICLE_CONTENT_INVALID', path, 'must be an object', layerId);

    return;
  }

  if (!isPositiveSafeInteger(value['maxParticles'])) {
    ctx.error('IR_PARTICLE_CONTENT_INVALID', `${path}.maxParticles`, 'must be a positive safe integer', layerId);
  }
  if (value['duration'] !== undefined && !isPositiveFiniteNumber(value['duration'])) {
    ctx.error('IR_PARTICLE_CONTENT_INVALID', `${path}.duration`, 'must be a finite number greater than 0', layerId);
  }
  if (value['looping'] !== undefined && typeof value['looping'] !== 'boolean') {
    ctx.error('IR_PARTICLE_CONTENT_INVALID', `${path}.looping`, 'must be boolean when present', layerId);
  }
  if (value['startDelay'] !== undefined) {
    validateStartDelayExpression(ctx, value['startDelay'], `${path}.startDelay`, layerId);
  }
  validateParticleScalarExpression(
    ctx,
    value['startLifetime'],
    `${path}.startLifetime`,
    { min: 0, minExclusive: true },
    layerId,
  );
  if (value['startSpeed'] !== undefined) {
    validateParticleScalarExpression(ctx, value['startSpeed'], `${path}.startSpeed`, {}, layerId);
  }
  if (value['startSize'] !== undefined) {
    validateParticleSizeExpression(ctx, value['startSize'], `${path}.startSize`, layerId);
  }
  if (value['startRotation'] !== undefined) {
    validateParticleScalarOrAxisExpressions(
      ctx, value['startRotation'], `${path}.startRotation`, 'IR_PARTICLE_ROTATION_INVALID', {}, layerId,
    );
  }
  if (value['startColor'] !== undefined) {
    validateParticleColorExpression(ctx, value['startColor'], `${path}.startColor`, layerId);
  }
  if (value['randomSeed'] !== undefined) {
    const seed = value['randomSeed'];

    if (!isNonNegativeSafeInteger(seed) || seed > MAX_UINT32) {
      ctx.error(
        'IR_PARTICLE_CONTENT_INVALID', `${path}.randomSeed`, 'must be an unsigned 32-bit integer', layerId,
      );
    }
  }

  const emission = value['emission'];

  if (!isRecord(emission)) {
    ctx.error('IR_PARTICLE_EMISSION_INVALID', `${path}.emission`, 'must be an object', layerId);
  } else {
    validateParticleScalarExpression(
      ctx,
      emission['rateOverTime'],
      `${path}.emission.rateOverTime`,
      { min: 0 },
      layerId,
    );
    if (emission['rateOverDistance'] !== undefined) {
      validateParticleScalarExpression(
        ctx, emission['rateOverDistance'], `${path}.emission.rateOverDistance`, { min: 0 }, layerId,
      );
    }
    validateBursts(ctx, emission['bursts'], `${path}.emission.bursts`, layerDurationFrames, layerId);
  }

  if (value['shape'] !== undefined) {
    validateParticleShape(ctx, value['shape'], `${path}.shape`, layerId);
  }
  if (value['renderer'] !== undefined) {
    validateParticleRenderer(ctx, value['renderer'], `${path}.renderer`, layerId);
  }
  if (value['velocityOverLifetime'] !== undefined) {
    validateParticleVelocityOverLifetime(ctx, value['velocityOverLifetime'], `${path}.velocityOverLifetime`, layerId);
  }
  if (value['sizeOverLifetime'] !== undefined) {
    validateParticleSizeExpression(ctx, value['sizeOverLifetime'], `${path}.sizeOverLifetime`, layerId);
  }
  if (value['rotationOverLifetime'] !== undefined) {
    validateParticleScalarOrAxisExpressions(
      ctx, value['rotationOverLifetime'], `${path}.rotationOverLifetime`, 'IR_PARTICLE_ROTATION_INVALID', {}, layerId,
    );
  }
  if (value['colorOverLifetime'] !== undefined) {
    validateParticleColorOverLifetime(ctx, value['colorOverLifetime'], `${path}.colorOverLifetime`, layerId);
  }
  if (value['textureSheetAnimation'] !== undefined) {
    validateParticleTextureSheetAnimation(
      ctx, value['textureSheetAnimation'], `${path}.textureSheetAnimation`, layerId,
    );
  }
  if (value['trails'] !== undefined) {
    validateParticleTrail(ctx, value['trails'], `${path}.trails`, layerId);
  }
}
