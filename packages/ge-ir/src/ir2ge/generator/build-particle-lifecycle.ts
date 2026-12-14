import type {
  IRParticleColorOverLifetime, IRParticleContent, IRParticleRotationExpression,
  IRParticleScalarExpression, IRParticleSizeExpression, IRParticleTrail,
  IRParticleVelocityOverLifetime, IRVec3,
} from '@galacean/animation-ir';
import { BlendingMode, ValueType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import {
  parseGEParticleGradient255, restoreGEParticleGradient255,
} from '../../common/particle-color';
import {
  convertIRParticleScalarExpressionToGE, hasPositiveParticleScalarValues, isConstantParticleScalar,
  parseValidGEParticleScalarExpression, restoreGEParticleScalarExpression, scaleIRParticleScalar,
} from '../../common/particle-expression';
import {
  areIRValuesClose, convertIRParticleEulerToGE,
  convertIRVectorToGEWorld, estimateMeanPositiveScalar, isNonZeroVec3, readGEVec3,
} from '../../common/particle-math';
import {
  parseGEParticleRotationOverLifetime, parseParticleStartRotation, parseParticleStartSize,
} from '../../common/parse-particle-fields';
import { isMappedGEBlendingMode, mapBlendModeToGE } from '../mapping';
import {
  convertIRAngularVelocityToGECumulativeAngle, pushParticleExportDiagnostic,
  resolveParticleTextureDataPath, restoreScaledDimension, type ParticleModuleBuildContext,
} from './particle-build-context';

function restoreFixedParticleModifierExpression(
  expression: IRParticleScalarExpression,
  preservedRaw: unknown,
  subpath: string,
  buildCtx: ParticleModuleBuildContext,
): unknown {
  if (expression.type === 'randomBetweenConstants') {
    const mid = roundNumber((expression.min + expression.max) * 0.5, 6);

    if (Math.abs(expression.max - expression.min) > 1e-6) {
      pushParticleExportDiagnostic(buildCtx, {
        code: 'GE_PARTICLE_FIXED_MODIFIER_RANDOM_APPROXIMATED',
        severity: 'warning',
        action: 'approximated',
        subpath,
        feature: 'particle-velocity',
        message:
          `GE ${subpath} accepts FixedNumberExpression only (no per-particle RANDOM); ` +
          `midpoint (${mid}) was exported.`,
      });
    }

    return [ValueType.CONSTANT, normalizeZero(mid)];
  }
  const restored = restoreGEParticleScalarExpression(expression, preservedRaw);

  if (Array.isArray(restored) && restored[0] === ValueType.RANDOM) {
    return convertIRParticleScalarExpressionToGE(expression);
  }

  return restored;
}

export function buildGEParticlePositionOverLifetime(
  startSpeed: IRParticleContent['startSpeed'],
  velocity: IRParticleVelocityOverLifetime | undefined,
  rawPreservedMotion: unknown,
  buildCtx: ParticleModuleBuildContext,
): Record<string, unknown> | undefined {
  const preservedMotion = isRecord(rawPreservedMotion) ? rawPreservedMotion : undefined;
  const out: Record<string, unknown> = preservedMotion != null ? normalizeJSONValue(preservedMotion) : {};
  const ratio = buildCtx.ctx.ratio;

  if (startSpeed != null && !isConstantParticleScalar(startSpeed, 0)) {
    out['startSpeed'] = restoreGEParticleScalarExpression(startSpeed, preservedMotion?.['startSpeed'], 1 / ratio);
  } else if (preservedMotion?.['startSpeed'] != null && isConstantParticleScalar(
    parseValidGEParticleScalarExpression(preservedMotion['startSpeed']),
    0,
  )) {
    out['startSpeed'] = normalizeJSONValue(preservedMotion['startSpeed']);
  } else {
    delete out['startSpeed'];
  }

  // Retain preserved `asMovement` displacement curves only while `velocity.linear` remains unauthored in IR.
  if (velocity?.linear != null) {
    delete out['asMovement'];
    if (velocity.linear.x != null) {
      out['linearX'] = restoreGEParticleScalarExpression(velocity.linear.x, preservedMotion?.['linearX'], 1 / ratio);
    } else {
      delete out['linearX'];
    }
    if (velocity.linear.y != null) {
      out['linearY'] = restoreGEParticleScalarExpression(velocity.linear.y, preservedMotion?.['linearY'], -1 / ratio);
    } else {
      delete out['linearY'];
    }
    if (velocity.linear.z != null) {
      out['linearZ'] = restoreGEParticleScalarExpression(velocity.linear.z, preservedMotion?.['linearZ'], -1 / ratio);
    } else {
      delete out['linearZ'];
    }
  } else if (preservedMotion?.['asMovement'] !== true) {
    delete out['linearX'];
    delete out['linearY'];
    delete out['linearZ'];
  }

  if (velocity?.orbital != null) {
    if (velocity.orbital.radial != null) {
      pushParticleExportDiagnostic(buildCtx, {
        code: 'GE_PARTICLE_ORBITAL_RADIAL_UNSUPPORTED',
        severity: 'warning',
        action: 'dropped',
        subpath: 'velocityOverLifetime.orbital.radial',
        feature: 'particle-velocity',
        message: 'GE ParticleSystem orbital velocity has no radial speed term; orbital.radial was omitted.',
      });
    }
    const hasOrbX = velocity.orbital.x != null && !isConstantParticleScalar(velocity.orbital.x, 0);
    const hasOrbY = velocity.orbital.y != null && !isConstantParticleScalar(velocity.orbital.y, 0);
    const hasOrbZ = velocity.orbital.z != null && !isConstantParticleScalar(velocity.orbital.z, 0);
    const activeOrbAxes = (hasOrbX ? 1 : 0) + (hasOrbY ? 1 : 0) + (hasOrbZ ? 1 : 0);
    const hasOrbitalAxis =
      velocity.orbital.x != null ||
      velocity.orbital.y != null ||
      velocity.orbital.z != null;

    delete out['asRotation'];
    if (hasOrbitalAxis) {
      if (activeOrbAxes >= 2) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
          severity: 'info',
          action: 'approximated',
          subpath: 'velocityOverLifetime.orbital',
          feature: 'particle-velocity',
          message:
            'GE multi-axis orbital velocity integrates in Rz * Ry * Rx order whereas IR specifies Rx * Ry * Rz.',
        });
      }
      if (velocity.orbital.x != null) {
        out['orbitalX'] = restoreGEParticleScalarExpression(velocity.orbital.x, preservedMotion?.['orbitalX'], -1);
      } else {
        delete out['orbitalX'];
      }
      if (velocity.orbital.y != null) {
        out['orbitalY'] = restoreGEParticleScalarExpression(velocity.orbital.y, preservedMotion?.['orbitalY'], 1);
      } else {
        delete out['orbitalY'];
      }
      if (velocity.orbital.z != null) {
        out['orbitalZ'] = restoreGEParticleScalarExpression(velocity.orbital.z, preservedMotion?.['orbitalZ'], 1);
      } else {
        delete out['orbitalZ'];
      }

      const localCenterPixels: IRVec3 = velocity.orbital.center ?? [0, 0, 0];
      const geWorldCenter: [number, number, number] = buildCtx.particleFollowParent
        ? convertIRVectorToGEWorld(localCenterPixels, ratio, preservedMotion?.['orbCenter'])
        : restorePreservedGEWorldCenter(
            buildCtx.mapEmitterLocalToGEWorld(localCenterPixels),
            preservedMotion?.['orbCenter'],
          );

      if (!buildCtx.particleFollowParent && buildCtx.emitterPositionDynamic) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_ORBITAL_WORLD_CENTER_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'velocityOverLifetime.orbital.center',
          feature: 'particle-velocity',
          message:
            'GE orbCenter is evaluated in world space when particleFollowParent is false; ' +
            'parented or animated emitter motion was approximated using initial emitter position.',
        });
      }

      if (isNonZeroVec3(geWorldCenter)) {
        out['orbCenter'] = geWorldCenter;
      } else {
        delete out['orbCenter'];
      }
    } else {
      delete out['orbitalX'];
      delete out['orbitalY'];
      delete out['orbitalZ'];
      delete out['orbCenter'];
    }
  } else if (preservedMotion?.['asRotation'] !== true) {
    delete out['orbitalX'];
    delete out['orbitalY'];
    delete out['orbitalZ'];
    delete out['orbCenter'];
  }

  if (velocity?.speedModifier != null) {
    out['speedOverLifetime'] = restoreFixedParticleModifierExpression(
      velocity.speedModifier,
      preservedMotion?.['speedOverLifetime'],
      'velocityOverLifetime.speedModifier',
      buildCtx,
    );
  } else {
    delete out['speedOverLifetime'];
  }

  if (isNonZeroVec3(velocity?.gravity) && velocity?.gravity != null) {
    out['gravity'] = convertIRVectorToGEWorld(velocity.gravity, ratio, preservedMotion?.['gravity']);
    if (velocity.gravityModifier == null) {
      // IR defaults omitted `gravityModifier` to 1, whereas GE defaults omitted `gravityOverLifetime` to 0.
      out['gravityOverLifetime'] = restoreFixedParticleModifierExpression(
        { type: 'constant', value: 1 },
        preservedMotion?.['gravityOverLifetime'],
        'velocityOverLifetime.gravityModifier',
        buildCtx,
      );
    } else if (
      isConstantParticleScalar(velocity.gravityModifier, 0) &&
      preservedMotion != null &&
      preservedMotion['gravityOverLifetime'] === undefined
    ) {
      delete out['gravityOverLifetime'];
    } else {
      out['gravityOverLifetime'] = restoreFixedParticleModifierExpression(
        velocity.gravityModifier,
        preservedMotion?.['gravityOverLifetime'],
        'velocityOverLifetime.gravityModifier',
        buildCtx,
      );
    }
  } else {
    delete out['gravity'];
    delete out['gravityOverLifetime'];
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function applyStartSizeToGEOptions(
  options: Record<string, unknown>,
  startSize: IRParticleSizeExpression | undefined,
  preservedOptions: Record<string, unknown> | undefined,
  buildCtx: ParticleModuleBuildContext,
): void {
  const ratio = buildCtx.ctx.ratio;

  if (startSize == null) {
    // IR defaults omitted `startSize` to 10px.
    options['startSize'] = convertIRParticleScalarExpressionToGE({
      type: 'constant',
      value: normalizeZero(roundNumber(10 * ratio, 6)),
    });
    delete options['start3DSize'];
    delete options['startSizeX'];
    delete options['startSizeY'];
    delete options['sizeAspect'];

    return;
  }

  if ('type' in startSize) {
    if (
      isConstantParticleScalar(startSize, 0) &&
      preservedOptions != null &&
      preservedOptions['startSize'] === undefined &&
      preservedOptions['start3DSize'] !== true
    ) {
      delete options['startSize'];
    } else {
      options['startSize'] = restoreGEParticleScalarExpression(startSize, preservedOptions?.['startSize'], 1 / ratio);
    }
    delete options['start3DSize'];
    delete options['startSizeX'];
    delete options['startSizeY'];
    delete options['sizeAspect'];

    return;
  }

  if (startSize.z != null) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_3D_SIZE_Z_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      subpath: 'startSize.z',
      feature: 'particle-size',
      message: 'GE ParticleSystem quads support X and Y dimensions only; startSize.z was omitted.',
    });
  }

  // Keep unedited `startSize + sizeAspect` (including random/curve `sizeAspect`) when imported `{ x, y }` matches.
  if (
    preservedOptions != null &&
    preservedOptions['start3DSize'] !== true &&
    preservedOptions['startSize'] != null &&
    preservedOptions['sizeAspect'] != null
  ) {
    const parsedPreserved = parseParticleStartSize(preservedOptions, ratio);

    if (
      parsedPreserved != null &&
      !('type' in parsedPreserved) &&
      areIRValuesClose(parsedPreserved.x, startSize.x) &&
      areIRValuesClose(parsedPreserved.y, startSize.y)
    ) {
      options['startSize'] = normalizeJSONValue(preservedOptions['startSize']);
      options['sizeAspect'] = normalizeJSONValue(preservedOptions['sizeAspect']);
      delete options['start3DSize'];
      delete options['startSizeX'];
      delete options['startSizeY'];

      return;
    }
  }

  options['start3DSize'] = true;
  options['startSizeX'] = restoreGEParticleScalarExpression(startSize.x, preservedOptions?.['startSizeX'], 1 / ratio);
  options['startSizeY'] = restoreGEParticleScalarExpression(startSize.y, preservedOptions?.['startSizeY'], 1 / ratio);
  delete options['startSize'];
  delete options['sizeAspect'];
}

export function applyStartRotationToGEOptions(
  options: Record<string, unknown>,
  startRotation: IRParticleRotationExpression | undefined,
  preservedOptions: Record<string, unknown> | undefined,
  buildCtx: ParticleModuleBuildContext,
): void {
  if (startRotation == null) {
    delete options['startRotationX'];
    delete options['startRotationY'];
    delete options['startRotationZ'];

    return;
  }

  if (preservedOptions != null) {
    const parsedPreserved = parseParticleStartRotation(preservedOptions);

    if (areIRValuesClose(parsedPreserved, startRotation)) {
      return;
    }
  }

  if ('type' in startRotation) {
    options['startRotationZ'] = restoreGEParticleScalarExpression(startRotation, preservedOptions?.['startRotationZ']);
    delete options['startRotationX'];
    delete options['startRotationY'];

    return;
  }

  const rx = startRotation.x;
  const ry = startRotation.y;
  const rz = startRotation.z;

  if (
    (rx == null || rx.type === 'constant') &&
    (ry == null || ry.type === 'constant') &&
    (rz == null || rz.type === 'constant')
  ) {
    const [gx, gy, gz] = convertIRParticleEulerToGE(
      rx?.value ?? 0,
      ry?.value ?? 0,
      rz?.value ?? 0,
    );

    if (Math.abs(gx) > 1e-6) {
      options['startRotationX'] = [ValueType.CONSTANT, roundNumber(gx, 4)];
    } else {
      delete options['startRotationX'];
    }
    if (Math.abs(gy) > 1e-6) {
      options['startRotationY'] = [ValueType.CONSTANT, roundNumber(gy, 4)];
    } else {
      delete options['startRotationY'];
    }
    if (Math.abs(gz) > 1e-6) {
      options['startRotationZ'] = [ValueType.CONSTANT, roundNumber(gz, 4)];
    } else {
      delete options['startRotationZ'];
    }

    return;
  }

  const activeAxes =
    (rx != null && !isConstantParticleScalar(rx, 0) ? 1 : 0) +
    (ry != null && !isConstantParticleScalar(ry, 0) ? 1 : 0) +
    (rz != null && !isConstantParticleScalar(rz, 0) ? 1 : 0);

  if (activeAxes >= 2) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'startRotation',
      feature: 'particle-rotation',
      message:
        'GE dynamic multi-axis particle startRotation composes in Rz * Ry * Rx order ' +
        'whereas IR specifies Rx * Ry * Rz.',
    });
  }

  if (rx != null) {
    options['startRotationX'] = restoreGEParticleScalarExpression(rx, preservedOptions?.['startRotationX'], -1);
  } else {
    delete options['startRotationX'];
  }
  if (ry != null) {
    options['startRotationY'] = restoreGEParticleScalarExpression(ry, preservedOptions?.['startRotationY'], 1);
  } else {
    delete options['startRotationY'];
  }
  if (rz != null) {
    options['startRotationZ'] = restoreGEParticleScalarExpression(rz, preservedOptions?.['startRotationZ'], 1);
  } else {
    delete options['startRotationZ'];
  }
}

export function buildGEParticleSizeOverLifetime(
  sizeOverLifetime: IRParticleSizeExpression | undefined,
  rawPreservedSize: unknown,
  buildCtx: ParticleModuleBuildContext,
): Record<string, unknown> | undefined {
  if (sizeOverLifetime == null) {
    return undefined;
  }
  const preservedSize = isRecord(rawPreservedSize) ? rawPreservedSize : undefined;

  if ('type' in sizeOverLifetime) {
    return {
      ...(preservedSize?.['separateAxes'] === false && { separateAxes: false }),
      size: restoreGEParticleScalarExpression(
        sizeOverLifetime,
        preservedSize != null && 'size' in preservedSize ? preservedSize['size'] : preservedSize?.['x'],
      ),
    };
  }

  if (sizeOverLifetime.z != null) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_3D_SIZE_Z_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      subpath: 'sizeOverLifetime.z',
      feature: 'particle-size',
      message: 'GE ParticleSystem sizeOverLifetime supports X and Y axes only; sizeOverLifetime.z was omitted.',
    });
  }

  return {
    separateAxes: true,
    x: restoreGEParticleScalarExpression(sizeOverLifetime.x, preservedSize?.['x']),
    y: restoreGEParticleScalarExpression(sizeOverLifetime.y, preservedSize?.['y']),
  };
}

export function buildGEParticleRotationOverLifetime(
  rotationOverLifetime: IRParticleRotationExpression | undefined,
  startLifetimeFramesExpr: IRParticleScalarExpression,
  rawPreservedRotation: unknown,
  buildCtx: ParticleModuleBuildContext,
): Record<string, unknown> | undefined {
  const preservedRotation = isRecord(rawPreservedRotation) ? rawPreservedRotation : undefined;
  const startLifetimeSecondsExpr = scaleIRParticleScalar(startLifetimeFramesExpr, 1 / buildCtx.ctx.frameRate);

  if (preservedRotation != null) {
    const parsedPreserved = parseGEParticleRotationOverLifetime(
      preservedRotation,
      startLifetimeSecondsExpr,
    );

    if (areIRValuesClose(parsedPreserved, rotationOverLifetime)) {
      return normalizeJSONValue(preservedRotation);
    }
  }

  if (rotationOverLifetime == null) {
    return undefined;
  }

  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);

  if ('type' in rotationOverLifetime) {
    const zConv = convertIRAngularVelocityToGECumulativeAngle(rotationOverLifetime, lifetimeInfo.value, 1);

    if (
      !isConstantParticleScalar(rotationOverLifetime, 0) &&
      (!lifetimeInfo.isConstant || zConv.approximatedRandom)
    ) {
      pushParticleExportDiagnostic(buildCtx, {
        code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'rotationOverLifetime',
        feature: 'particle-rotation',
        message:
          'GE 2.11.0 evaluates rotationOverLifetime as cumulative angle over normalized particle age; ' +
          'variable lifetime or random angular velocity was integrated using mean values.',
      });
    }

    return {
      asRotation: true,
      ...(preservedRotation?.['separateAxes'] === false && { separateAxes: false }),
      z: zConv.geValue,
    };
  }

  const rx = rotationOverLifetime.x;
  const ry = rotationOverLifetime.y;
  const rz = rotationOverLifetime.z;
  const hasX = rx != null && !isConstantParticleScalar(rx, 0);
  const hasY = ry != null && !isConstantParticleScalar(ry, 0);
  const hasZ = rz != null && !isConstantParticleScalar(rz, 0);
  const activeAxes = (hasX ? 1 : 0) + (hasY ? 1 : 0) + (hasZ ? 1 : 0);

  if (activeAxes >= 2) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE multi-axis particle rotationOverLifetime composes in Rz * Ry * Rx order whereas IR specifies Rx * Ry * Rz.',
    });
  }

  const xConv = rx != null ? convertIRAngularVelocityToGECumulativeAngle(rx, lifetimeInfo.value, -1) : undefined;
  const yConv = ry != null ? convertIRAngularVelocityToGECumulativeAngle(ry, lifetimeInfo.value, 1) : undefined;
  const zConv = rz != null ? convertIRAngularVelocityToGECumulativeAngle(rz, lifetimeInfo.value, 1) : undefined;
  const hadRandom =
    xConv?.approximatedRandom === true ||
    yConv?.approximatedRandom === true ||
    zConv?.approximatedRandom === true;

  if (activeAxes > 0 && (!lifetimeInfo.isConstant || hadRandom)) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE 2.11.0 evaluates rotationOverLifetime as cumulative angle over normalized particle age; ' +
        'variable lifetime or random angular velocity was integrated using mean values.',
    });
  }

  const hasOutOfPlane = rx != null || ry != null;

  if (!hasOutOfPlane && zConv != null) {
    return {
      asRotation: true,
      ...(preservedRotation?.['separateAxes'] === false && { separateAxes: false }),
      z: zConv.geValue,
    };
  }

  return {
    asRotation: true,
    separateAxes: true,
    ...(xConv != null && { x: xConv.geValue }),
    ...(yConv != null && { y: yConv.geValue }),
    z: zConv != null ? zConv.geValue : [ValueType.CONSTANT, 0],
  };
}

function restorePreservedGEWorldCenter(
  computed: readonly [number, number, number],
  rawPreserved: unknown,
): [number, number, number] {
  const preserved = readGEVec3(rawPreserved);

  if (
    preserved != null &&
    Math.abs(preserved[0] - computed[0]) <= 1e-5 * Math.max(1, Math.abs(computed[0])) &&
    Math.abs(preserved[1] - computed[1]) <= 1e-5 * Math.max(1, Math.abs(computed[1])) &&
    Math.abs(preserved[2] - computed[2]) <= 1e-5 * Math.max(1, Math.abs(computed[2]))
  ) {
    return preserved;
  }

  return [
    normalizeZero(roundNumber(computed[0], 6)),
    normalizeZero(roundNumber(computed[1], 6)),
    normalizeZero(roundNumber(computed[2], 6)),
  ];
}

export function buildGEParticleColorOverLifetime(
  colorOverLifetime: IRParticleColorOverLifetime | undefined,
  rawPreservedColor: unknown,
): Record<string, unknown> | undefined {
  const preservedColor = isRecord(rawPreservedColor) ? rawPreservedColor : undefined;

  if (colorOverLifetime == null && preservedColor == null) {
    return undefined;
  }
  const out: Record<string, unknown> = preservedColor != null ? normalizeJSONValue(preservedColor) : {};

  if (colorOverLifetime?.color != null) {
    out['color'] = restoreGEParticleGradient255(colorOverLifetime.color, preservedColor?.['color']);
  } else if (preservedColor?.['color'] != null && parseGEParticleGradient255(preservedColor['color']) != null) {
    delete out['color'];
  }

  if (colorOverLifetime?.opacity != null) {
    out['opacity'] = restoreGEParticleScalarExpression(colorOverLifetime.opacity, preservedColor?.['opacity']);
  } else if (preservedColor?.['opacity'] != null) {
    const parsedOpacity = parseValidGEParticleScalarExpression(preservedColor['opacity']);

    if (parsedOpacity != null && !isConstantParticleScalar(parsedOpacity, 1)) {
      delete out['opacity'];
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildGEParticleTrails(
  trails: IRParticleTrail | undefined,
  rawPreservedTrails: unknown,
  buildCtx: ParticleModuleBuildContext,
  staticOpacity?: number,
): Record<string, unknown> | undefined {
  const preservedTrails = isRecord(rawPreservedTrails) ? rawPreservedTrails : undefined;

  if (trails == null) {
    if (preservedTrails != null) {
      const preservedLifetime = parseValidGEParticleScalarExpression(preservedTrails['lifetime']);

      if (preservedLifetime == null || !hasPositiveParticleScalarValues(preservedLifetime)) {
        const preservedOut = normalizeJSONValue(preservedTrails);

        if (staticOpacity != null && staticOpacity !== 1 && preservedOut['inheritParticleColor'] !== true) {
          const parsedOpacity = parseValidGEParticleScalarExpression(preservedOut['opacityOverLifetime']);

          if (parsedOpacity != null) {
            preservedOut['opacityOverLifetime'] = convertIRParticleScalarExpressionToGE(
              scaleIRParticleScalar(parsedOpacity, staticOpacity),
            );
          } else if (preservedOut['opacityOverLifetime'] == null) {
            preservedOut['opacityOverLifetime'] = [ValueType.CONSTANT, normalizeZero(roundNumber(staticOpacity, 6))];
          }
        }

        return preservedOut;
      }
    }

    return undefined;
  }

  const out: Record<string, unknown> = preservedTrails != null ? normalizeJSONValue(preservedTrails) : {};
  const { frameRate, ratio } = buildCtx.ctx;
  const sizeAffectsWidth = trails.sizeAffectsWidth === true;

  out['lifetime'] = restoreGEParticleScalarExpression(trails.lifetime, preservedTrails?.['lifetime'], frameRate);
  out['widthOverTrail'] = restoreGEParticleScalarExpression(
    trails.widthOverTrail,
    preservedTrails?.['widthOverTrail'],
    sizeAffectsWidth ? 1 : 1 / ratio,
  );
  out['maxPointPerTrail'] = trails.maxPoints ?? 32;
  out['minimumVertexDistance'] = restoreScaledDimension(
    trails.minVertexDistance ?? 2,
    ratio,
    preservedTrails?.['minimumVertexDistance'],
    1e-6,
  );

  if (trails.dieWithParticles === false) {
    out['dieWithParticles'] = false;
  } else if (preservedTrails?.['dieWithParticles'] === true || preservedTrails == null) {
    out['dieWithParticles'] = true;
  } else {
    delete out['dieWithParticles'];
  }

  if (sizeAffectsWidth) {
    out['sizeAffectsWidth'] = true;
  } else {
    delete out['sizeAffectsWidth'];
  }

  if (trails.inheritParticleColor === true) {
    out['inheritParticleColor'] = true;
  } else if (preservedTrails?.['inheritParticleColor'] === false) {
    out['inheritParticleColor'] = false;
  } else {
    delete out['inheritParticleColor'];
  }

  if (trails.colorOverTrail != null) {
    out['colorOverTrail'] = restoreGEParticleGradient255(trails.colorOverTrail, preservedTrails?.['colorOverTrail']);
  } else if (
    preservedTrails?.['colorOverTrail'] == null ||
    parseGEParticleGradient255(preservedTrails['colorOverTrail'], false) != null
  ) {
    delete out['colorOverTrail'];
  }

  if (trails.colorOverLifetime != null) {
    out['colorOverLifetime'] = restoreGEParticleGradient255(
      trails.colorOverLifetime,
      preservedTrails?.['colorOverLifetime'],
    );
  } else if (
    preservedTrails?.['colorOverLifetime'] == null ||
    parseGEParticleGradient255(preservedTrails['colorOverLifetime'], false) != null
  ) {
    delete out['colorOverLifetime'];
  }

  const shouldScaleTrailOpacity =
    staticOpacity != null && staticOpacity !== 1 && trails.inheritParticleColor !== true;

  if (trails.opacityOverLifetime != null) {
    out['opacityOverLifetime'] = shouldScaleTrailOpacity
      ? convertIRParticleScalarExpressionToGE(scaleIRParticleScalar(trails.opacityOverLifetime, staticOpacity))
      : restoreGEParticleScalarExpression(
          trails.opacityOverLifetime,
          preservedTrails?.['opacityOverLifetime'],
        );
  } else if (shouldScaleTrailOpacity) {
    const parsedPreservedOpacity = parseValidGEParticleScalarExpression(preservedTrails?.['opacityOverLifetime']);

    if (preservedTrails?.['opacityOverLifetime'] == null || parsedPreservedOpacity != null) {
      out['opacityOverLifetime'] = [ValueType.CONSTANT, normalizeZero(roundNumber(staticOpacity, 6))];
    }
  } else if (preservedTrails?.['opacityOverLifetime'] != null) {
    const parsedOpacity = parseValidGEParticleScalarExpression(preservedTrails['opacityOverLifetime']);

    if (parsedOpacity != null && !isConstantParticleScalar(parsedOpacity, 1)) {
      delete out['opacityOverLifetime'];
    }
  }

  const trailTexture = resolveParticleTextureDataPath(trails.assetId, preservedTrails?.['texture'], buildCtx.ctx);

  if (trailTexture != null) {
    out['texture'] = trailTexture;
  } else {
    delete out['texture'];
  }

  const trailBlending = mapBlendModeToGE(trails.blendMode);

  if (trails.blendMode != null && trails.blendMode !== 'normal' && trailBlending == null) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_BLEND_MODE_UNSUPPORTED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'trails.blendMode',
      feature: 'particle-trails',
      message:
        `GE ParticleSystem trails do not support blend mode '${trails.blendMode}'; ` +
        'fell back to normal alpha blending.',
    });
  }
  if (trailBlending != null) {
    out['blending'] = trailBlending;
  } else if (
    trails.blendMode != null ||
    out['blending'] == null ||
    isMappedGEBlendingMode(out['blending'])
  ) {
    out['blending'] = BlendingMode.ALPHA;
  }

  return out;
}
