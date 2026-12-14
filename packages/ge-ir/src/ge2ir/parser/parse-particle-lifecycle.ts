import type {
  IRParticleAxisExpressions, IRParticleColorOverLifetime, IRParticleScalarExpression,
  IRParticleSizeExpression, IRParticleTrail, IRParticleVelocityOverLifetime,
} from '@galacean/animation-ir';
import { ParticleEmitterShapeType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord } from '../../common/json-normalization';
import {
  pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from './particle-parse-context';
import { parseGEParticleGradient255 } from '../../common/particle-color';
import {
  clampIRParticleScalarRange, hasPositiveParticleScalarValues, isConstantParticleScalar,
  parseValidGEParticleScalarExpression, scaleIRParticleScalar,
} from '../../common/particle-expression';
import {
  convertGEVectorToIRPixels, isNonZeroVec3, readFiniteNumber, readGEVec3,
} from '../../common/particle-math';
import { mapBlendModeToIR } from '../mapping';

export function parseGEParticleVelocity(
  rawMotion: unknown,
  rawShapeType: unknown,
  parseCtx: ParticleModuleParseContext,
): {
  startSpeed?: IRParticleScalarExpression;
  velocityOverLifetime?: IRParticleVelocityOverLifetime;
} {
  if (!isRecord(rawMotion)) {
    return {};
  }

  const ratio = parseCtx.ratio;
  const rawSpeed = parseValidGEParticleScalarExpression(rawMotion['startSpeed']);
  // GE omitted `shape` and `ShapeNone` (`type: 0`) both yield `direction = [0, 0, 0]`, making `startSpeed` a no-op.
  const hasEffectiveDirection =
    rawShapeType != null && rawShapeType !== ParticleEmitterShapeType.NONE;
  const startSpeed =
    rawSpeed != null &&
    hasEffectiveDirection &&
    !isConstantParticleScalar(rawSpeed, 0)
      ? scaleIRParticleScalar(rawSpeed, 1 / ratio)
      : undefined;

  const rawLinearX = parseValidGEParticleScalarExpression(rawMotion['linearX']);
  const rawLinearY = parseValidGEParticleScalarExpression(rawMotion['linearY']);
  const rawLinearZ = parseValidGEParticleScalarExpression(rawMotion['linearZ']);
  const hasLinear =
    (rawLinearX != null && !isConstantParticleScalar(rawLinearX, 0)) ||
    (rawLinearY != null && !isConstantParticleScalar(rawLinearY, 0)) ||
    (rawLinearZ != null && !isConstantParticleScalar(rawLinearZ, 0));
  let linear: IRParticleAxisExpressions | undefined;

  if (hasLinear) {
    if (rawMotion['asMovement'] === true) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_LINEAR_MOVEMENT_UNSUPPORTED',
        severity: 'warning',
        action: 'unsupported',
        subpath: 'positionOverLifetime.asMovement',
        feature: 'particle-velocity',
        message:
          'GE positionOverLifetime.asMovement displaces particles directly by curve value rather than velocity; ' +
          'retained in preservedData.',
      });
    } else {
      linear = {
        ...(rawLinearX != null && !isConstantParticleScalar(rawLinearX, 0) && {
          x: scaleIRParticleScalar(rawLinearX, 1 / ratio),
        }),
        ...(rawLinearY != null && !isConstantParticleScalar(rawLinearY, 0) && {
          y: scaleIRParticleScalar(rawLinearY, -1 / ratio),
        }),
        ...(rawLinearZ != null && !isConstantParticleScalar(rawLinearZ, 0) && {
          z: scaleIRParticleScalar(rawLinearZ, -1 / ratio),
        }),
      };
    }
  }

  const rawOrbX = parseValidGEParticleScalarExpression(rawMotion['orbitalX']);
  const rawOrbY = parseValidGEParticleScalarExpression(rawMotion['orbitalY']);
  const rawOrbZ = parseValidGEParticleScalarExpression(rawMotion['orbitalZ']);
  const hasOrbX = rawOrbX != null && !isConstantParticleScalar(rawOrbX, 0);
  const hasOrbY = rawOrbY != null && !isConstantParticleScalar(rawOrbY, 0);
  const hasOrbZ = rawOrbZ != null && !isConstantParticleScalar(rawOrbZ, 0);
  const activeOrbAxes = (hasOrbX ? 1 : 0) + (hasOrbY ? 1 : 0) + (hasOrbZ ? 1 : 0);
  let orbital: IRParticleVelocityOverLifetime['orbital'];

  if (activeOrbAxes > 0) {
    if (rawMotion['asRotation'] === true) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_ORBITAL_ROTATION_UNSUPPORTED',
        severity: 'warning',
        action: 'unsupported',
        subpath: 'positionOverLifetime.asRotation',
        feature: 'particle-velocity',
        message:
          'GE positionOverLifetime.asRotation evaluates cumulative orbital angles rather than angular velocity; ' +
          'retained in preservedData.',
      });
    } else {
      if (activeOrbAxes >= 2) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
          severity: 'info',
          action: 'approximated',
          subpath: 'positionOverLifetime.orbital',
          feature: 'particle-velocity',
          message:
            'GE multi-axis orbital velocity integrates in Rz * Ry * Rx order whereas IR specifies Rx * Ry * Rz.',
        });
      }

      const rawCenter = readGEVec3(rawMotion['orbCenter']) ?? [0, 0, 0];
      const followParent = parseCtx.particleFollowParent;
      const localCenterWorld = followParent ? rawCenter : parseCtx.mapWorldToEmitterLocal(rawCenter);

      if (!followParent && parseCtx.emitterPositionDynamic) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_ORBITAL_WORLD_CENTER_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'positionOverLifetime.orbCenter',
          feature: 'particle-velocity',
          message:
            'GE orbCenter is evaluated in world space when particleFollowParent is false; ' +
            'parented or animated emitter motion was approximated against initial local position.',
        });
      }
      const center = isNonZeroVec3(localCenterWorld)
        ? convertGEVectorToIRPixels(localCenterWorld, ratio)
        : undefined;

      orbital = {
        ...(hasOrbX && rawOrbX != null && { x: scaleIRParticleScalar(rawOrbX, -1) }),
        ...(hasOrbY && rawOrbY != null && { y: rawOrbY }),
        ...(hasOrbZ && rawOrbZ != null && { z: rawOrbZ }),
        ...(center != null && { center }),
      };
    }
  }

  const rawSpeedModifier = parseValidGEParticleScalarExpression(rawMotion['speedOverLifetime']);
  const speedModifier =
    rawSpeedModifier != null && !isConstantParticleScalar(rawSpeedModifier, 1)
      ? rawSpeedModifier
      : undefined;

  const rawGravity = readGEVec3(rawMotion['gravity']);
  const hasGravity = rawGravity != null && isNonZeroVec3(rawGravity);
  const rawGravityModifier = parseValidGEParticleScalarExpression(rawMotion['gravityOverLifetime']);
  const gravity = hasGravity ? convertGEVectorToIRPixels(rawGravity, ratio) : undefined;
  let gravityModifier: IRParticleScalarExpression | undefined;

  if (hasGravity) {
    if (rawGravityModifier == null) {
      // GE defaults an omitted `gravityOverLifetime` to 0 rather than 1.
      gravityModifier = { type: 'constant', value: 0 };
    } else if (!isConstantParticleScalar(rawGravityModifier, 1)) {
      gravityModifier = rawGravityModifier;
    }
  }

  if (rawMotion['forceTarget'] === true) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_FORCE_TARGET_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'positionOverLifetime.forceTarget',
      feature: 'particle-velocity',
      message: 'GE forceTarget position convergence is not represented in Animation IR and was kept in preservedData.',
    });
  }

  const velocityOverLifetime: IRParticleVelocityOverLifetime | undefined =
    linear != null || orbital != null || speedModifier != null || gravity != null || gravityModifier != null
      ? {
          ...(linear != null && { linear }),
          ...(orbital != null && { orbital }),
          ...(speedModifier != null && { speedModifier }),
          ...(gravity != null && { gravity }),
          ...(gravityModifier != null && { gravityModifier }),
        }
      : undefined;

  return {
    ...(startSpeed != null && { startSpeed }),
    ...(velocityOverLifetime != null && { velocityOverLifetime }),
  };
}

export function parseGEParticleSizeOverLifetime(
  rawSize: unknown,
  parseCtx: ParticleModuleParseContext,
): IRParticleSizeExpression | undefined {
  if (!isRecord(rawSize)) {
    return undefined;
  }

  if (rawSize['separateAxes'] === true) {
    // In `effects-core@2.11.0`, `separateAxes: true` calls `createValueGetter(x)` without `|| 1` (defaulting to `0`).
    const rawX = parseValidGEParticleScalarExpression(rawSize['x']) ?? { type: 'constant', value: 0 };
    const rawY = parseValidGEParticleScalarExpression(rawSize['y']) ?? { type: 'constant', value: 0 };
    const clampedX = clampIRParticleScalarRange(rawX, 0);
    const clampedY = clampIRParticleScalarRange(rawY, 0);

    if (clampedX.clamped || clampedY.clamped) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_SIZE_CLAMPED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'sizeOverLifetime',
        feature: 'particle-size',
        message: 'Negative GE sizeOverLifetime multipliers were clamped to 0 in Animation IR.',
      });
    }
    if (isConstantParticleScalar(clampedX.expression, 1) && isConstantParticleScalar(clampedY.expression, 1)) {
      return undefined;
    }

    return {
      x: clampedX.expression,
      y: clampedY.expression,
    };
  }

  const rawUniformField = 'size' in rawSize
    ? (rawSize['size'] === 0 ? 1 : rawSize['size'])
    : rawSize['x'];
  const rawUniform = parseValidGEParticleScalarExpression(rawUniformField);

  if (rawUniform == null) {
    return undefined;
  }
  const clamped = clampIRParticleScalarRange(rawUniform, 0);

  if (clamped.clamped) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_SIZE_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'sizeOverLifetime',
      feature: 'particle-size',
      message: 'Negative GE sizeOverLifetime multipliers were clamped to 0 in Animation IR.',
    });
  }

  return isConstantParticleScalar(clamped.expression, 1) ? undefined : clamped.expression;
}

export function parseGEParticleColorOverLifetime(
  rawColorOverLifetime: unknown,
  parseCtx: ParticleModuleParseContext,
): IRParticleColorOverLifetime | undefined {
  if (!isRecord(rawColorOverLifetime)) {
    return undefined;
  }

  const rawColor = rawColorOverLifetime['color'];
  const color = rawColor != null ? parseGEParticleGradient255(rawColor) : undefined;

  if (rawColor != null && color == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_COLOR_OVER_LIFETIME_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'colorOverLifetime.color',
      feature: 'particle-color',
      message: 'GE colorOverLifetime.color uses an unsupported encoding and was kept in preservedData.',
    });
  }

  const rawOpacityField = rawColorOverLifetime['opacity'];
  const rawOpacity = parseValidGEParticleScalarExpression(rawOpacityField);

  if (rawOpacityField != null && rawOpacity == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_COLOR_OVER_LIFETIME_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'colorOverLifetime.opacity',
      feature: 'particle-color',
      message: 'GE colorOverLifetime.opacity uses an unsupported expression and was kept in preservedData.',
    });
  }

  let opacity: IRParticleScalarExpression | undefined;

  if (rawOpacity != null) {
    const clamped = clampIRParticleScalarRange(rawOpacity, 0, 1);

    if (clamped.clamped) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_OPACITY_CLAMPED',
        severity: 'info',
        action: 'normalized',
        subpath: 'colorOverLifetime.opacity',
        feature: 'particle-color',
        message: 'GE particle opacity over lifetime values outside [0, 1] were clamped to match shader evaluation.',
      });
    }
    if (!isConstantParticleScalar(clamped.expression, 1)) {
      opacity = clamped.expression;
    }
  }

  if (color == null && opacity == null) {
    return undefined;
  }

  return {
    ...(color != null && { color }),
    ...(opacity != null && { opacity }),
  };
}

export function parseGEParticleTrails(
  rawTrails: unknown,
  parseCtx: ParticleModuleParseContext,
): IRParticleTrail | undefined {
  if (!isRecord(rawTrails)) {
    return undefined;
  }

  const { frameRate, ratio } = parseCtx;
  const rawLifetime = parseValidGEParticleScalarExpression(rawTrails['lifetime']);

  if (rawLifetime == null || !hasPositiveParticleScalarValues(rawLifetime)) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_LIFETIME_INVALID',
      severity: 'warning',
      action: 'dropped',
      subpath: 'trails.lifetime',
      feature: 'particle-trails',
      message: 'GE trails.lifetime is missing or non-positive and was omitted from IR (kept in preservedData).',
    });

    return undefined;
  }

  const lifetime = scaleIRParticleScalar(rawLifetime, frameRate);
  const sizeAffectsWidth = rawTrails['sizeAffectsWidth'] === true;
  const rawWidthField = rawTrails['widthOverTrail'];
  const parsedWidth = parseValidGEParticleScalarExpression(rawWidthField);

  if (rawWidthField != null && parsedWidth == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_WIDTH_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.widthOverTrail',
      feature: 'particle-trails',
      message: 'GE trails.widthOverTrail uses an unsupported or invalid expression and fell back to 1 in IR.',
    });
  }
  const rawWidth = parsedWidth ?? { type: 'constant', value: 1 };
  const clampedWidth = clampIRParticleScalarRange(rawWidth, 0);

  if (clampedWidth.clamped) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_WIDTH_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'trails.widthOverTrail',
      feature: 'particle-trails',
      message: 'Negative GE trails.widthOverTrail values were clamped to 0 in Animation IR.',
    });
  }
  const widthOverTrail = sizeAffectsWidth
    ? clampedWidth.expression
    : scaleIRParticleScalar(clampedWidth.expression, 1 / ratio);

  const rawMaxPoints = readFiniteNumber(rawTrails['maxPointPerTrail']);
  const roundedMaxPoints = rawMaxPoints != null ? Math.round(rawMaxPoints) : undefined;
  const maxPoints =
    roundedMaxPoints != null && Number.isSafeInteger(roundedMaxPoints) && roundedMaxPoints > 0
      ? Math.max(2, roundedMaxPoints)
      : undefined;
  const rawMinDist = readFiniteNumber(rawTrails['minimumVertexDistance']);
  // GE uses `trails.minimumVertexDistance || 0.02`, so `0` also falls back to `0.02`.
  const worldMinDist = rawMinDist != null && rawMinDist > 0 ? rawMinDist : 0.02;
  const minVertexDistance = normalizeZero(worldMinDist / ratio);
  const dieWithParticles = rawTrails['dieWithParticles'] === false ? false : undefined;
  const inheritParticleColor = rawTrails['inheritParticleColor'] === true ? true : undefined;

  const rawColorOverTrail = rawTrails['colorOverTrail'];
  const colorOverTrail = rawColorOverTrail != null
    ? parseGEParticleGradient255(rawColorOverTrail, false)
    : undefined;

  if (rawColorOverTrail != null && colorOverTrail == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_COLOR_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.colorOverTrail',
      feature: 'particle-trails',
      message: 'GE trails.colorOverTrail uses an unsupported encoding and was kept in preservedData.',
    });
  }

  const rawColorOverLifetime = rawTrails['colorOverLifetime'];
  const colorOverLifetime = rawColorOverLifetime != null
    ? parseGEParticleGradient255(rawColorOverLifetime, false)
    : undefined;

  if (rawColorOverLifetime != null && colorOverLifetime == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_COLOR_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.colorOverLifetime',
      feature: 'particle-trails',
      message: 'GE trails.colorOverLifetime uses an unsupported encoding and was kept in preservedData.',
    });
  }

  const rawOpacityField = rawTrails['opacityOverLifetime'];
  const rawOpacity = parseValidGEParticleScalarExpression(rawOpacityField);

  if (rawOpacityField != null && rawOpacity == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_OPACITY_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.opacityOverLifetime',
      feature: 'particle-trails',
      message: 'GE trails.opacityOverLifetime uses an unsupported or invalid expression and was kept in preservedData.',
    });
  }
  let opacityOverLifetime: IRParticleScalarExpression | undefined;

  if (rawOpacity != null) {
    const clampedOpacity = clampIRParticleScalarRange(rawOpacity, 0, 1);

    if (clampedOpacity.clamped) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_OPACITY_CLAMPED',
        severity: 'info',
        action: 'normalized',
        subpath: 'trails.opacityOverLifetime',
        feature: 'particle-trails',
        message: 'GE trails.opacityOverLifetime values outside [0, 1] were clamped to [0, 1].',
      });
    }
    if (!isConstantParticleScalar(clampedOpacity.expression, 1)) {
      opacityOverLifetime = clampedOpacity.expression;
    }
  }

  const assetId = parseCtx.resolveTextureAssetId(rawTrails['texture']);
  const blendMode = typeof rawTrails['blending'] === 'number' && Number.isFinite(rawTrails['blending'])
    ? mapBlendModeToIR(rawTrails['blending'])
    : undefined;

  if (rawTrails['sizeAffectsLifetime'] === true) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_SIZE_AFFECTS_LIFETIME_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.sizeAffectsLifetime',
      feature: 'particle-trails',
      message: 'GE trails.sizeAffectsLifetime is not represented in Animation IR and was kept in preservedData.',
    });
  }
  if (rawTrails['parentAffectsPosition'] === true) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TRAIL_PARENT_POSITION_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'trails.parentAffectsPosition',
      feature: 'particle-trails',
      message: 'GE trails.parentAffectsPosition is not represented in Animation IR and was kept in preservedData.',
    });
  }

  return {
    lifetime,
    widthOverTrail,
    ...(maxPoints != null && maxPoints !== 32 && { maxPoints }),
    minVertexDistance,
    ...(dieWithParticles != null && { dieWithParticles }),
    ...(sizeAffectsWidth && { sizeAffectsWidth: true }),
    ...(inheritParticleColor != null && { inheritParticleColor }),
    ...(colorOverTrail != null && { colorOverTrail }),
    ...(colorOverLifetime != null && { colorOverLifetime }),
    ...(opacityOverLifetime != null && { opacityOverLifetime }),
    ...(assetId != null && { assetId }),
    ...(blendMode != null && { blendMode }),
  };
}
