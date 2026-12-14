import type {
  IRParticleBurst, IRParticleRotationExpression, IRParticleScalarExpression, IRParticleShapeBase,
  IRParticleSizeExpression, IRParticleStartDelayExpression, IRParticleTextureSheetAnimation,
  IRVec2, IRVec3,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { ParticleEmitterShapeType } from '@galacean/effects-specification';
import { normalizeZero } from './coordinate-mapping';
import { isRecord } from './json-normalization';
import {
  clampIRParticleScalarRange, isConstantParticleScalar, parseValidGEParticleScalarExpression,
  scaleIRParticleScalar,
} from './particle-expression';
import {
  convertGEParticleEulerToIR, estimateMeanPositiveScalar, isNonZeroVec3,
  parseGECumulativeAngleToIRAngularVelocity, parseLegacyParticleBurstCount,
  parseLegacyParticleNumber, readFiniteNumber,
} from './particle-math';

export interface ParticleFieldDiagnostic {
  code: string;
  severity: 'info' | 'warning';
  action: ConversionDiagnostic['action'];
  subpath: string;
  feature: string;
  message: string;
}

export type ParticleFieldDiagnosticReporter = (diagnostic: ParticleFieldDiagnostic) => void;

export interface RawGEBurstOffsetEntry {
  index: number;
  x: number;
  y: number;
  z: number;
}

export function isPlanarXYGEShapeType(shapeType: unknown): boolean {
  return shapeType === ParticleEmitterShapeType.EDGE ||
    shapeType === ParticleEmitterShapeType.CIRCLE ||
    shapeType === ParticleEmitterShapeType.RECTANGLE_EDGE ||
    shapeType === ParticleEmitterShapeType.TEXTURE;
}

export function isPointLikeGEEdgeShape(
  rawShape: Record<string, unknown>,
  shapeType: unknown = rawShape['type'],
): boolean {
  if (shapeType !== ParticleEmitterShapeType.EDGE) {
    return false;
  }
  const width = readFiniteNumber(rawShape['width']) ?? 1;

  return width > 0 && width <= 1e-5;
}

export function decodeGETextureShapePoints(
  rawShape: Record<string, unknown>,
  ratio: number,
): { points: IRVec2[]; hasSubBlockJitter: boolean } {
  const rawWidth = readFiniteNumber(rawShape['width']);
  const rawHeight = readFiniteNumber(rawShape['height']);
  // GE `TextureShape` defaults `width`/`height` via `|| 1` and `detail` to `{ anchors: [0.5, 0.5], block: [0, 0] }`.
  const worldWidth = rawWidth != null && rawWidth !== 0 ? rawWidth : 1;
  const worldHeight = rawHeight != null && rawHeight !== 0 ? rawHeight : 1;
  const detail = isRecord(rawShape['detail']) ? rawShape['detail'] : undefined;
  const rawAnchors: readonly unknown[] = Array.isArray(detail?.['anchors']) ? detail['anchors'] : [0.5, 0.5];
  const rawBlock: readonly unknown[] = Array.isArray(detail?.['block']) ? detail['block'] : [0, 0];
  const randomJitter = Math.min(1, Math.max(0, readFiniteNumber(rawShape['random']) ?? 0));
  const blockX = readFiniteNumber(rawBlock[0]) ?? 0;
  const blockY = readFiniteNumber(rawBlock[1]) ?? 0;
  const points: IRVec2[] = [];

  for (let index = 0; index + 1 < rawAnchors.length; index += 2) {
    const ax = readFiniteNumber(rawAnchors[index]);
    const ay = readFiniteNumber(rawAnchors[index + 1]);

    if (ax == null || ay == null) {
      continue;
    }
    // Match JS `% 1` remainder used by GE `TextureShape.generate`: `(anchor % 1) - 0.5`.
    const pointX = (ax % 1) - 0.5;
    const pointY = (ay % 1) - 0.5;

    points.push([
      normalizeZero((pointX * worldWidth) / ratio),
      normalizeZero((-pointY * worldHeight) / ratio),
    ]);
  }
  if (points.length === 0) {
    points.push([0, 0]);
  }

  return {
    points,
    hasSubBlockJitter: randomJitter > 1e-6 && (Math.abs(blockX) > 1e-6 || Math.abs(blockY) > 1e-6),
  };
}

export function parseRawGEBurstOffsetsByIndex(
  rawBurstOffsets: unknown,
  burstCount: number,
): Map<number, RawGEBurstOffsetEntry[]> {
  const byIndex = new Map<number, RawGEBurstOffsetEntry[]>();

  if (!Array.isArray(rawBurstOffsets)) {
    return byIndex;
  }

  for (const rawEntry of rawBurstOffsets) {
    let index: number | undefined;
    let x: number | undefined;
    let y: number | undefined;
    let z: number | undefined;

    if (Array.isArray(rawEntry) && rawEntry.length >= 4) {
      index = parseLegacyParticleNumber(rawEntry[0]);
      x = parseLegacyParticleNumber(rawEntry[1]);
      y = parseLegacyParticleNumber(rawEntry[2]);
      z = parseLegacyParticleNumber(rawEntry[3]);
    } else if (isRecord(rawEntry)) {
      index = parseLegacyParticleNumber(rawEntry['index']);
      x = parseLegacyParticleNumber(rawEntry['x']);
      y = parseLegacyParticleNumber(rawEntry['y']);
      z = parseLegacyParticleNumber(rawEntry['z']);
    }

    if (
      index == null || !Number.isSafeInteger(index) || index < 0 || index >= burstCount ||
      x == null || y == null || z == null
    ) {
      continue;
    }

    const entries = byIndex.get(index) ?? [];

    entries.push({ index, x, y, z });
    byIndex.set(index, entries);
  }

  return byIndex;
}

export function parseParticleBursts(
  value: unknown,
  rawBurstOffsets: unknown,
  frameRate: number,
  ratio: number,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
  layerDurationFrames?: number,
): IRParticleBurst[] | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return null;
  }

  const bursts: IRParticleBurst[] = [];
  let normalizedRuntimeDefaults = false;
  let clampedProbability = false;
  let approximatedCount = false;
  let trimmedOutOfRange = false;
  const rawOffsetsByIndex = parseRawGEBurstOffsetsByIndex(rawBurstOffsets, value.length);
  let approximatedCycleOffsets = false;

  for (const [burstIndex, burst] of value.entries()) {
    if (!isRecord(burst)) {
      return null;
    }
    const time = burst['time'] === undefined ? 0 : parseLegacyParticleNumber(burst['time']);
    const rawCountDirect = parseLegacyParticleBurstCount(burst['count']);
    let count: number | undefined;

    if (rawCountDirect != null && rawCountDirect >= 0) {
      if (Number.isSafeInteger(rawCountDirect)) {
        count = rawCountDirect;
      } else {
        const rounded = Math.round(rawCountDirect);

        if (Number.isSafeInteger(rounded) && rounded >= 0) {
          count = rounded;
          approximatedCount = true;
        }
      }
    } else if (burst['count'] !== undefined) {
      const dynamicCount = parseValidGEParticleScalarExpression(burst['count']);

      if (dynamicCount != null) {
        const rounded = Math.max(0, Math.round(estimateMeanPositiveScalar(dynamicCount, 0).value));

        if (Number.isSafeInteger(rounded)) {
          count = rounded;
          approximatedCount = true;
        }
      }
    }

    const rawCycleCount = parseLegacyParticleNumber(burst['cycles']);
    const rawRepeatInterval = parseLegacyParticleNumber(burst['interval']);
    const rawProbability = burst['probability'] === undefined
      ? undefined
      : parseLegacyParticleNumber(burst['probability']);

    if (
      time == null || time < 0 ||
      count == null || !Number.isSafeInteger(count) || count < 0 ||
      (burst['cycles'] !== undefined && rawCycleCount === undefined) ||
      (rawCycleCount !== undefined && (!Number.isSafeInteger(rawCycleCount) || rawCycleCount < 0)) ||
      (burst['interval'] !== undefined && rawRepeatInterval === undefined) ||
      (rawRepeatInterval !== undefined && rawRepeatInterval < 0) ||
      (burst['probability'] !== undefined && rawProbability === undefined)
    ) {
      return null;
    }

    let cycleCount: number | 'infinite' = rawCycleCount == null || rawCycleCount === 0 ? 'infinite' : rawCycleCount;
    const repeatIntervalSeconds = rawRepeatInterval == null || rawRepeatInterval === 0
      ? (cycleCount === 1 ? 0 : 1)
      : rawRepeatInterval;
    const frameOffset = normalizeZero(time * frameRate);
    let repeatIntervalFrames = normalizeZero(repeatIntervalSeconds * frameRate);

    if (layerDurationFrames != null && layerDurationFrames > 0) {
      if (frameOffset >= layerDurationFrames - 1e-9) {
        trimmedOutOfRange = true;
        continue;
      }
      if (
        typeof cycleCount === 'number' &&
        cycleCount > 1 &&
        repeatIntervalFrames > 0 &&
        frameOffset + (cycleCount - 1) * repeatIntervalFrames >= layerDurationFrames - 1e-9
      ) {
        cycleCount = Math.max(
          1,
          Math.floor((layerDurationFrames - frameOffset - 1e-9) / repeatIntervalFrames) + 1,
        );
        if (cycleCount === 1) {
          repeatIntervalFrames = 0;
        }
        trimmedOutOfRange = true;
      }
    }
    let probability: number | undefined;

    if (rawProbability !== undefined) {
      const clamped = Math.min(1, Math.max(0, rawProbability));

      clampedProbability ||= Math.abs(clamped - rawProbability) > 1e-6;
      if (Math.abs(clamped - 1) > 1e-6) {
        probability = normalizeZero(clamped);
      }
    }

    normalizedRuntimeDefaults ||= rawCycleCount == null || rawCycleCount === 0 ||
      ((rawRepeatInterval == null || rawRepeatInterval === 0) && cycleCount !== 1);

    const rawEntries = rawOffsetsByIndex.get(burstIndex);
    const offsets: IRVec3[] | undefined = rawEntries?.map(entry => [
      normalizeZero(entry.x / ratio),
      normalizeZero(-entry.y / ratio),
      normalizeZero(-entry.z / ratio),
    ]);
    const primaryOffset = offsets?.[0];
    const hasNonZeroOffset = isNonZeroVec3(primaryOffset, 1e-9);

    if (
      offsets != null &&
      ((typeof cycleCount === 'number' && cycleCount > 1 && offsets.length < cycleCount && hasNonZeroOffset) ||
        (offsets.length > 1 && offsets.some(candidate =>
          Math.abs(candidate[0] - offsets[0][0]) > 1e-6 ||
          Math.abs(candidate[1] - offsets[0][1]) > 1e-6 ||
          Math.abs(candidate[2] - offsets[0][2]) > 1e-6,
        )))
    ) {
      approximatedCycleOffsets = true;
    }

    bursts.push({
      frameOffset,
      count,
      cycleCount,
      repeatIntervalFrames,
      ...(probability != null && { probability }),
      ...(hasNonZeroOffset && primaryOffset != null && { offset: primaryOffset }),
    });
  }

  if (approximatedCount) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_BURST_COUNT_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE dynamic or non-integer burst.count was approximated as a constant integer in Animation IR.',
    });
  }
  if (trimmedOutOfRange) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_BURST_OUT_OF_RANGE_TRIMMED',
      severity: 'info',
      action: 'normalized',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE burst triggers at or beyond the Layer visible range were trimmed to satisfy Animation IR bounds.',
    });
  }
  if (normalizedRuntimeDefaults) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_BURST_RUNTIME_DEFAULTS_NORMALIZED',
      severity: 'info',
      action: 'normalized',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE burst cycles or interval used zero/omitted runtime defaults and were made explicit in IR.',
    });
  }
  if (clampedProbability) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_BURST_PROBABILITY_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE burst probability outside [0, 1] was clamped to [0, 1] in Animation IR.',
    });
  }
  if (approximatedCycleOffsets) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_BURST_CYCLE_OFFSETS_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'emission.burstOffsets',
      feature: 'particle-bursts',
      message:
        'GE defines distinct per-cycle burstOffsets for a single burst; ' +
        'IR imported the initial cycle offset while retaining raw burstOffsets in preservedData.',
    });
  }

  return bursts.length === 0 && trimmedOutOfRange ? undefined : bursts;
}

export function parseParticleStartDelay(
  rawDelay: unknown,
  frameRate: number,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): IRParticleStartDelayExpression | undefined {
  if (rawDelay == null) {
    return undefined;
  }
  const parsed = parseValidGEParticleScalarExpression(rawDelay);

  if (parsed == null) {
    return undefined;
  }
  if (parsed.type === 'curve') {
    const initialSeconds = Math.max(0, parsed.keyframes[0]?.value ?? 0);

    onDiagnostic?.({
      code: 'GE_PARTICLE_START_DELAY_CURVE_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startDelay',
      feature: 'particle-start-delay',
      message: 'GE curve-driven options.startDelay was approximated using its initial constant delay in IR.',
    });

    return initialSeconds > 0
      ? { type: 'constant', value: normalizeZero(initialSeconds * frameRate) }
      : undefined;
  }

  const clamped = clampIRParticleScalarRange(parsed, 0);

  if (clamped.clamped) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_START_DELAY_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startDelay',
      feature: 'particle-start-delay',
      message: 'Negative GE options.startDelay values were clamped to 0 frames in Animation IR.',
    });
  }
  const scaled = scaleIRParticleScalar(clamped.expression, frameRate);

  if (scaled.type === 'curve' || isConstantParticleScalar(scaled, 0)) {
    return undefined;
  }

  return scaled;
}

export function parseParticleStartSize(
  options: Record<string, unknown>,
  ratio: number,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): IRParticleSizeExpression | undefined {
  if (options['start3DSize'] === true) {
    const rawX = parseValidGEParticleScalarExpression(options['startSizeX']) ?? { type: 'constant', value: 0 };
    const rawY = parseValidGEParticleScalarExpression(options['startSizeY']) ?? { type: 'constant', value: 0 };
    const clampedX = clampIRParticleScalarRange(rawX, 0);
    const clampedY = clampIRParticleScalarRange(rawY, 0);

    if (clampedX.clamped || clampedY.clamped) {
      onDiagnostic?.({
        code: 'GE_PARTICLE_SIZE_CLAMPED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'options.startSizeX',
        feature: 'particle-size',
        message: 'Negative GE options.startSizeX/Y values were clamped to 0 pixels in Animation IR.',
      });
    }

    return {
      x: scaleIRParticleScalar(clampedX.expression, 1 / ratio),
      y: scaleIRParticleScalar(clampedY.expression, 1 / ratio),
    };
  }

  if (options['startSize'] == null) {
    // GE evaluates omitted `options.startSize` to 0 rather than IR's 10px default.
    return { type: 'constant', value: 0 };
  }

  const rawSize = parseValidGEParticleScalarExpression(options['startSize']);

  if (rawSize == null) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_START_SIZE_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'options.startSize',
      feature: 'particle-size',
      message: 'GE options.startSize uses an unsupported or invalid expression and was kept in preservedData.',
    });

    return undefined;
  }
  const clampedSize = clampIRParticleScalarRange(rawSize, 0);

  if (clampedSize.clamped) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_SIZE_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startSize',
      feature: 'particle-size',
      message: 'Negative GE options.startSize values were clamped to 0 pixels in Animation IR.',
    });
  }

  const sizeX = scaleIRParticleScalar(clampedSize.expression, 1 / ratio);
  // GE initializes `createValueGetter(options.sizeAspect || 1)`, so bare numeric `0` evaluates to `1`
  // whereas an explicit tuple `[ValueType.CONSTANT, 0]` is truthy and evaluates to `0`.
  const rawAspectField = options['sizeAspect'] === 0 ? 1 : options['sizeAspect'];
  const rawAspect = parseValidGEParticleScalarExpression(rawAspectField);

  if (rawAspect == null || isConstantParticleScalar(rawAspect, 1)) {
    return sizeX;
  }

  if (rawAspect.type === 'constant') {
    const aspect = rawAspect.value;

    if (aspect < 0) {
      onDiagnostic?.({
        code: 'GE_PARTICLE_SIZE_CLAMPED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'options.sizeAspect',
        feature: 'particle-size',
        message: 'Negative GE options.sizeAspect produced negative Y particle size and was clamped to 0 in IR.',
      });
    }
    const sizeY: IRParticleScalarExpression = aspect <= 0
      ? { type: 'constant', value: 0 }
      : scaleIRParticleScalar(sizeX, 1 / aspect);

    if (sizeX.type === 'randomBetweenConstants' && aspect > 0) {
      onDiagnostic?.({
        code: 'GE_PARTICLE_SIZE_ASPECT_APPROXIMATED',
        severity: 'info',
        action: 'approximated',
        subpath: 'options.sizeAspect',
        feature: 'particle-size',
        message:
          'GE random startSize with non-unit sizeAspect locks per-particle X/Y aspect; ' +
          'IR per-axis random size samples X and Y independently.',
      });
    }

    return { x: sizeX, y: sizeY };
  }

  const meanAspect = estimateMeanPositiveScalar(rawAspect, 0).value;
  const sizeY: IRParticleScalarExpression = meanAspect <= 0
    ? { type: 'constant', value: 0 }
    : scaleIRParticleScalar(sizeX, 1 / meanAspect);

  onDiagnostic?.({
    code: 'GE_PARTICLE_SIZE_ASPECT_APPROXIMATED',
    severity: 'warning',
    action: 'approximated',
    subpath: 'options.sizeAspect',
    feature: 'particle-size',
    message: 'GE random or curve-driven options.sizeAspect was approximated as per-axis { x, y } startSize in IR.',
  });

  return { x: sizeX, y: sizeY };
}

export function parseParticleStartRotation(
  options: Record<string, unknown>,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): IRParticleRotationExpression | undefined {
  const rx = parseValidGEParticleScalarExpression(options['startRotationX']);
  const ry = parseValidGEParticleScalarExpression(options['startRotationY']);
  const rz = parseValidGEParticleScalarExpression(options['startRotationZ']);
  const hasX = rx != null && !isConstantParticleScalar(rx, 0);
  const hasY = ry != null && !isConstantParticleScalar(ry, 0);
  const hasZ = rz != null && !isConstantParticleScalar(rz, 0);
  const activeAxes = (hasX ? 1 : 0) + (hasY ? 1 : 0) + (hasZ ? 1 : 0);

  if (activeAxes === 0) {
    return undefined;
  }
  if (!hasX && !hasY && rz != null) {
    return rz;
  }
  if (
    (rx == null || rx.type === 'constant') &&
    (ry == null || ry.type === 'constant') &&
    (rz == null || rz.type === 'constant')
  ) {
    const [irX, irY, irZ] = convertGEParticleEulerToIR(
      rx?.value ?? 0,
      ry?.value ?? 0,
      rz?.value ?? 0,
    );

    if (Math.abs(irX) <= 1e-6 && Math.abs(irY) <= 1e-6) {
      return Math.abs(irZ) <= 1e-6 ? undefined : { type: 'constant', value: irZ };
    }

    return {
      ...(Math.abs(irX) > 1e-6 && { x: { type: 'constant', value: irX } }),
      ...(Math.abs(irY) > 1e-6 && { y: { type: 'constant', value: irY } }),
      ...(Math.abs(irZ) > 1e-6 && { z: { type: 'constant', value: irZ } }),
    };
  }

  if (activeAxes >= 2) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'options.startRotationX',
      feature: 'particle-rotation',
      message:
        'GE dynamic multi-axis particle startRotation composes in Rz * Ry * Rx order ' +
        'whereas IR specifies Rx * Ry * Rz.',
    });
  }

  return {
    ...(hasX && rx != null && { x: scaleIRParticleScalar(rx, -1) }),
    ...(hasY && ry != null && { y: ry }),
    ...(hasZ && rz != null && { z: rz }),
  };
}

function parseConstantOrRandomTurbulenceAxis(
  rawValue: unknown,
  parsed: IRParticleScalarExpression | undefined,
): { center: number; halfSpan: number } | undefined {
  if (rawValue == null) {
    return { center: 0, halfSpan: 0 };
  }
  if (parsed == null) {
    return undefined;
  }
  if (parsed.type === 'constant') {
    return { center: parsed.value, halfSpan: 0 };
  }
  if (parsed.type === 'randomBetweenConstants') {
    return {
      center: (parsed.min + parsed.max) / 2,
      halfSpan: Math.abs(parsed.max - parsed.min) / 2,
    };
  }

  return undefined;
}

function estimateExpressionMaxSpan(expression: IRParticleScalarExpression | undefined): number {
  if (expression == null) {
    return 0;
  }
  if (expression.type === 'constant') {
    return Math.abs(expression.value);
  }
  if (expression.type === 'randomBetweenConstants') {
    return Math.max(Math.abs(expression.min), Math.abs(expression.max));
  }

  let maxAbs = 0;

  for (const kf of expression.keyframes) {
    maxAbs = Math.max(maxAbs, Math.abs(kf.value));
  }

  return maxAbs;
}

export function parseShapeTurbulence(
  rawShape: Record<string, unknown>,
  isPlanarXYDirection: boolean,
  hasNonPointGeometry: boolean,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): Pick<IRParticleShapeBase, 'rotation' | 'spread'> {
  const rawX = rawShape['turbulenceX'];
  const rawY = rawShape['turbulenceY'];
  const rawZ = rawShape['turbulenceZ'];
  const turbX = parseValidGEParticleScalarExpression(rawX);
  const turbY = parseValidGEParticleScalarExpression(rawY);
  const turbZ = parseValidGEParticleScalarExpression(rawZ);
  const hasRawTurb =
    (rawX != null && !isConstantParticleScalar(turbX, 0)) ||
    (rawY != null && !isConstantParticleScalar(turbY, 0)) ||
    (rawZ != null && !isConstantParticleScalar(turbZ, 0));

  if (!hasRawTurb) {
    return {};
  }

  const ax = parseConstantOrRandomTurbulenceAxis(rawX, turbX);
  const ay = parseConstantOrRandomTurbulenceAxis(rawY, turbY);
  const az = parseConstantOrRandomTurbulenceAxis(rawZ, turbZ);

  if (ax != null && ay != null && az != null) {
    const matchesPlanarSpread = isPlanarXYDirection && ax.halfSpan <= 1e-4 && ay.halfSpan <= 1e-4;
    const matchesIsotropic3DSpread =
      Math.abs(ax.halfSpan - ay.halfSpan) <= 1e-4 &&
      Math.abs(ax.halfSpan - az.halfSpan) <= 1e-4;

    if (matchesPlanarSpread || matchesIsotropic3DSpread) {
      const eulerIR = convertGEParticleEulerToIR(ax.center, ay.center, az.center);
      const rotation: IRVec3 | undefined = isNonZeroVec3(eulerIR, 1e-9) ? eulerIR : undefined;
      const clampedSpread = normalizeZero(Math.min(180, az.halfSpan));
      const spread = clampedSpread > 1e-6 ? clampedSpread : undefined;

      if (az.halfSpan > 180 + 1e-4) {
        onDiagnostic?.({
          code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.turbulenceZ',
          feature: 'particle-shape-turbulence',
          message: `GE shape turbulence half-spread (${az.halfSpan}) exceeded 180 deg and was clamped to 180.`,
        });
      } else if (rotation != null && hasNonPointGeometry) {
        onDiagnostic?.({
          code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
          severity: 'info',
          action: 'approximated',
          subpath: 'shape',
          feature: 'particle-shape-turbulence',
          message:
            'GE shape turbulence rotates emission directions without rotating spawn geometry; ' +
            'mapped to IR shape.rotation while retaining raw turbulence in preservedData.',
        });
      }

      return {
        ...(rotation != null && { rotation }),
        ...(spread != null && { spread }),
      };
    }
  }

  const approximatedSpread = Math.min(
    180,
    Math.max(
      estimateExpressionMaxSpan(turbX),
      estimateExpressionMaxSpan(turbY),
      estimateExpressionMaxSpan(turbZ),
    ),
  );

  onDiagnostic?.({
    code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
    severity: 'warning',
    action: 'approximated',
    subpath: 'shape',
    feature: 'particle-shape-turbulence',
    message:
      'GE per-axis, unparseable, or curve-driven shape turbulence was approximated with IR uniform angular spread; ' +
      'raw turbulence expressions remain in preservedData.',
  });

  return approximatedSpread > 0 ? { spread: normalizeZero(approximatedSpread) } : {};
}

export function parseGEParticleRotationOverLifetime(
  rawRotation: unknown,
  startLifetimeSecondsExpr: IRParticleScalarExpression,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): IRParticleRotationExpression | undefined {
  if (!isRecord(rawRotation)) {
    return undefined;
  }

  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);
  const separateAxes = rawRotation['separateAxes'] === true;
  const parsedX = separateAxes
    ? parseGECumulativeAngleToIRAngularVelocity(rawRotation['x'], lifetimeInfo.value, -1)
    : { expression: undefined, approximatedStepOrCurve: false, invalid: false };
  const parsedY = separateAxes
    ? parseGECumulativeAngleToIRAngularVelocity(rawRotation['y'], lifetimeInfo.value, 1)
    : { expression: undefined, approximatedStepOrCurve: false, invalid: false };
  const parsedZ = parseGECumulativeAngleToIRAngularVelocity(rawRotation['z'], lifetimeInfo.value, 1);

  if (parsedX.invalid || parsedY.invalid || parsedZ.invalid) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message: 'GE rotationOverLifetime contains an unsupported expression and was retained in preservedData.',
    });
  }

  const hasX = parsedX.expression != null && !isConstantParticleScalar(parsedX.expression, 0);
  const hasY = parsedY.expression != null && !isConstantParticleScalar(parsedY.expression, 0);
  const hasZ = parsedZ.expression != null && !isConstantParticleScalar(parsedZ.expression, 0);
  const hadStepOrApprox =
    parsedX.approximatedStepOrCurve || parsedY.approximatedStepOrCurve || parsedZ.approximatedStepOrCurve;
  const activeAxes = (hasX ? 1 : 0) + (hasY ? 1 : 0) + (hasZ ? 1 : 0);

  if (hadStepOrApprox || (activeAxes > 0 && !lifetimeInfo.isConstant)) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE 2.11.0 evaluates rotationOverLifetime as cumulative angle over normalized particle age; ' +
        'converted to IR angular velocity (deg/s) while retaining raw expressions in preservedData.',
    });
  }
  if (activeAxes >= 2) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE multi-axis particle rotationOverLifetime composes in Rz * Ry * Rx order whereas IR specifies Rx * Ry * Rz.',
    });
  }

  if (activeAxes === 0) {
    return undefined;
  }
  if (!hasX && !hasY && parsedZ.expression != null) {
    return parsedZ.expression;
  }

  return {
    ...(hasX && parsedX.expression != null && { x: parsedX.expression }),
    ...(hasY && parsedY.expression != null && { y: parsedY.expression }),
    ...(hasZ && parsedZ.expression != null && { z: parsedZ.expression }),
  };
}

export function parseGEParticleTextureSheetAnimation(
  rawSheet: unknown,
  startLifetimeSecondsExpr: IRParticleScalarExpression,
  onDiagnostic?: ParticleFieldDiagnosticReporter,
): IRParticleTextureSheetAnimation | undefined {
  if (!isRecord(rawSheet)) {
    return undefined;
  }

  const rows = rawSheet['row'];
  const columns = rawSheet['col'];

  if (
    typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 1 ||
    typeof columns !== 'number' || !Number.isSafeInteger(columns) || columns < 1
  ) {
    return undefined;
  }

  const maxFrames = rows * columns;
  const rawTotal = rawSheet['total'];
  const activeFrames = typeof rawTotal === 'number' && Number.isSafeInteger(rawTotal) && rawTotal >= 1
    ? Math.min(rawTotal, maxFrames)
    : maxFrames;
  const totalFrames = activeFrames !== maxFrames ? activeFrames : undefined;

  if (rawSheet['animate'] !== true) {
    return {
      rows,
      columns,
      ...(totalFrames != null && { totalFrames }),
      ...(activeFrames > 1 && {
        startFrame: { type: 'randomBetweenConstants', min: 0, max: activeFrames - 1 },
      }),
      cycles: 0,
    };
  }

  // GE initializes `createValueGetter(tsa.cycles || 1)`, so bare numeric `0` evaluates to `1`.
  const rawCyclesField = rawSheet['cycles'] === 0 ? 1 : rawSheet['cycles'];
  const rawCycles = parseValidGEParticleScalarExpression(rawCyclesField);
  let cycles: number | undefined;
  let approximated = rawSheet['cycles'] != null && rawCycles == null;

  if (rawCycles != null) {
    if (rawCycles.type === 'constant') {
      cycles = Math.max(0, rawCycles.value);
      approximated ||= rawCycles.value < 0;
    } else {
      const meanCycles = estimateMeanPositiveScalar(rawCycles, 0);

      cycles = Math.max(0, meanCycles.value);
      approximated = true;
    }
  }

  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);
  const rawDelay = parseValidGEParticleScalarExpression(rawSheet['animationDelay']);
  const rawDuration = parseValidGEParticleScalarExpression(rawSheet['animationDuration']);
  // GE defaults omitted `animationDuration` to 1 second (`createValueGetter(tsa.animationDuration || 1)`).
  const durationSecondsInfo = rawDuration == null
    ? { value: 1, isConstant: true }
    : estimateMeanPositiveScalar(rawDuration, 1);
  const hasDelay =
    (rawSheet['animationDelay'] != null && rawDelay == null) ||
    (rawDelay != null && !isConstantParticleScalar(rawDelay, 0));
  const durationMatchesLifetime =
    rawSheet['animationDuration'] == null || rawDuration != null
      ? (lifetimeInfo.isConstant &&
          durationSecondsInfo.isConstant &&
          Math.abs(durationSecondsInfo.value - lifetimeInfo.value) <= 1e-3 * Math.max(1, lifetimeInfo.value))
      : false;

  if (hasDelay || !durationMatchesLifetime) {
    approximated = true;
  }

  if (approximated) {
    onDiagnostic?.({
      code: 'GE_PARTICLE_TEXTURE_SHEET_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'textureSheetAnimation',
      feature: 'particle-texture-sheet',
      message:
        'GE particle textureSheetAnimation variable cycles or animationDelay/animationDuration (in seconds) ' +
        'differing from startLifetime were approximated in Animation IR.',
    });
  }

  return {
    rows,
    columns,
    ...(totalFrames != null && { totalFrames }),
    ...(cycles != null && Math.abs(cycles - 1) > 1e-6 && { cycles: normalizeZero(cycles) }),
  };
}
