import type { IRParticleBurst, IRParticleContent, IRVec3 } from '@galacean/animation-ir';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { isDefaultOpaqueWhiteStartColor, parseGEParticleStartColor } from '../../common/particle-color';
import {
  parseGEParticleScalarExpression, scaleIRParticleScalar,
} from '../../common/particle-expression';
import {
  isNonZeroVec3, parseLegacyParticleBurstCount, parseLegacyParticleNumber, readFiniteNumber,
} from '../../common/particle-math';
import {
  parseGEParticleRotationOverLifetime, parseGEParticleTextureSheetAnimation,
  parseParticleStartDelay, parseParticleStartRotation, parseParticleStartSize,
  pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from '../../common/parse-particle-fields';
import type { GESceneContext } from '../types';
import {
  parseGEParticleColorOverLifetime, parseGEParticleSizeOverLifetime,
  parseGEParticleTrails, parseGEParticleVelocity,
} from './parse-particle-lifecycle';
import { parseGEParticleRenderer } from './parse-particle-renderer';
import { parseGEParticleShape } from './parse-particle-shape';

interface ParsedGEParticleComponent {
  particle: IRParticleContent;
  rawParticleContent: Record<string, unknown>;
}

interface ParseParticleComponentOptions {
  component: Record<string, unknown>;
  componentId: string;
  item?: Record<string, unknown>;
  layerDurationFrames?: number;
  hasAnimatedPosition?: boolean;
  ctx: GESceneContext;
  resolveTextureAssetId: (textureRef: unknown) => string | undefined;
}

function readItemWorldPosition(
  item: Record<string, unknown> | undefined,
  hasAnimatedPosition: boolean | undefined,
): { position: [number, number, number]; dynamic: boolean } {
  const hasParent = typeof item?.['parentId'] === 'string' && item['parentId'] !== '';
  const transform = isRecord(item?.['transform']) ? item['transform'] : undefined;
  const pos = isRecord(transform?.['position']) ? transform['position'] : undefined;

  return {
    position: [
      readFiniteNumber(pos?.['x']) ?? 0,
      readFiniteNumber(pos?.['y']) ?? 0,
      readFiniteNumber(pos?.['z']) ?? 0,
    ],
    dynamic: hasParent || hasAnimatedPosition === true,
  };
}

export function parseParticleComponent(
  params: ParseParticleComponentOptions,
): ParsedGEParticleComponent | undefined {
  const {
    component, componentId, item, layerDurationFrames, hasAnimatedPosition, ctx, resolveTextureAssetId,
  } = params;
  const options = component['options'];
  const emission = component['emission'];

  if (!isRecord(options) || !isRecord(emission)) {
    return undefined;
  }

  const maxCount = options['maxCount'];
  const startLifetime = parseGEParticleScalarExpression(options['startLifetime']);
  const rateOverTime = parseGEParticleScalarExpression(emission['rateOverTime']);

  if (
    typeof maxCount !== 'number' ||
    !Number.isSafeInteger(maxCount) ||
    maxCount <= 0 ||
    startLifetime == null ||
    rateOverTime == null
  ) {
    return undefined;
  }

  const emitterInfo = readItemWorldPosition(item, hasAnimatedPosition);
  const parseCtx: ParticleModuleParseContext = {
    frameRate: ctx.frameRate,
    ratio: ctx.ratio,
    componentPath: `$.components[id=${JSON.stringify(componentId)}]`,
    sourceId: componentId,
    diagnostics: ctx.diagnostics,
    resolveTextureAssetId,
    particleFollowParent: options['particleFollowParent'] === true,
    emitterWorldPosition: emitterInfo.position,
    emitterPositionDynamic: emitterInfo.dynamic,
  };
  const parsedBursts = parseParticleBursts(
    emission['bursts'],
    emission['burstOffsets'],
    ctx.frameRate,
    ctx.ratio,
    parseCtx,
  );

  if (emission['bursts'] !== undefined && parsedBursts == null) {
    return undefined;
  }

  const rawItemDuration = typeof item?.['duration'] === 'number' && Number.isFinite(item['duration']) &&
    item['duration'] > 0
    ? item['duration']
    : undefined;
  const cycleFrames = rawItemDuration != null ? normalizeZero(rawItemDuration * ctx.frameRate) : undefined;
  const duration =
    cycleFrames != null &&
    layerDurationFrames != null &&
    Math.abs(cycleFrames - layerDurationFrames) > 1e-3
      ? cycleFrames
      : undefined;
  // GE defaults omitted `options.looping` to `false`, whereas IR defaults omitted `looping` to `true`.
  const looping = options['looping'] === true;
  const startDelay = parseParticleStartDelay(options['startDelay'], ctx.frameRate, parseCtx);
  const startSize = parseParticleStartSize(options, ctx.ratio, parseCtx);
  const startRotation = parseParticleStartRotation(options, parseCtx);
  const rawStartColor = options['startColor'];
  const parsedStartColor = parseGEParticleStartColor(rawStartColor);

  if (rawStartColor != null && parsedStartColor == null) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_START_COLOR_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'options.startColor',
      feature: 'particle-color',
      message: 'GE options.startColor uses an unsupported expression type and was kept in preservedData.',
    });
  }
  const startColor = isDefaultOpaqueWhiteStartColor(parsedStartColor) ? undefined : parsedStartColor;

  if (options['particleFollowParent'] === true) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_FOLLOW_PARENT_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'options.particleFollowParent',
      feature: 'particle-simulation-space',
      message:
        'GE options.particleFollowParent local simulation is not represented in IR and was kept in preservedData.',
    });
  }

  const rawShape = component['shape'];
  const rawShapeType = isRecord(rawShape) ? rawShape['type'] : undefined;
  const shape = parseGEParticleShape(rawShape, parseCtx);
  const renderer = parseGEParticleRenderer(component, parseCtx);
  const { startSpeed, velocityOverLifetime } = parseGEParticleVelocity(
    component['positionOverLifetime'],
    rawShapeType,
    parseCtx,
  );
  const sizeOverLifetime = parseGEParticleSizeOverLifetime(component['sizeOverLifetime'], parseCtx);
  const rotationOverLifetime = parseGEParticleRotationOverLifetime(
    component['rotationOverLifetime'],
    startLifetime,
    parseCtx,
  );
  const colorOverLifetime = parseGEParticleColorOverLifetime(component['colorOverLifetime'], parseCtx);
  const textureSheetAnimation = parseGEParticleTextureSheetAnimation(
    component['textureSheetAnimation'],
    startLifetime,
    parseCtx,
  );
  const trails = parseGEParticleTrails(component['trails'], parseCtx);

  const interaction = component['interaction'];

  if (isRecord(interaction) && Object.keys(interaction).length > 0) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_INTERACTION_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      subpath: 'interaction',
      feature: 'particle-interaction',
      message: 'GE particle hit-test interaction is not represented in Animation IR and was kept in preservedData.',
    });
  }

  const rawParticleContent = normalizeJSONValue(component);

  delete rawParticleContent['id'];
  delete rawParticleContent['item'];
  delete rawParticleContent['dataType'];
  delete rawParticleContent['trackMatte'];

  return {
    particle: {
      maxParticles: maxCount,
      ...(duration != null && { duration }),
      looping,
      ...(startDelay != null && { startDelay }),
      startLifetime: scaleIRParticleScalar(startLifetime, ctx.frameRate),
      ...(startSpeed != null && { startSpeed }),
      ...(startSize != null && { startSize }),
      ...(startRotation != null && { startRotation }),
      ...(startColor != null && { startColor }),
      emission: {
        rateOverTime,
        ...(parsedBursts != null && { bursts: parsedBursts }),
      },
      ...(shape != null && { shape }),
      ...(renderer != null && { renderer }),
      ...(velocityOverLifetime != null && { velocityOverLifetime }),
      ...(sizeOverLifetime != null && { sizeOverLifetime }),
      ...(rotationOverLifetime != null && { rotationOverLifetime }),
      ...(colorOverLifetime != null && { colorOverLifetime }),
      ...(textureSheetAnimation != null && { textureSheetAnimation }),
      ...(trails != null && { trails }),
    },
    rawParticleContent,
  };
}

function parseGEBurstOffsetsByIndex(
  rawOffsets: unknown,
  burstCount: number,
  ratio: number,
): Map<number, IRVec3[]> {
  const grouped = new Map<number, IRVec3[]>();

  if (!Array.isArray(rawOffsets)) {
    return grouped;
  }

  for (const entry of rawOffsets) {
    let index: number | undefined;
    let gx: number | undefined;
    let gy: number | undefined;
    let gz: number | undefined;

    if (Array.isArray(entry) && entry.length >= 4) {
      index = parseLegacyParticleNumber(entry[0]);
      gx = parseLegacyParticleNumber(entry[1]);
      gy = parseLegacyParticleNumber(entry[2]);
      gz = parseLegacyParticleNumber(entry[3]);
    } else if (isRecord(entry)) {
      index = parseLegacyParticleNumber(entry['index']);
      gx = parseLegacyParticleNumber(entry['x']);
      gy = parseLegacyParticleNumber(entry['y']);
      gz = parseLegacyParticleNumber(entry['z']);
    }

    if (
      index == null || !Number.isSafeInteger(index) || index < 0 || index >= burstCount ||
      gx == null || gy == null || gz == null
    ) {
      continue;
    }
    const list = grouped.get(index) ?? [];

    list.push([
      normalizeZero(gx / ratio),
      normalizeZero(-gy / ratio),
      normalizeZero(-gz / ratio),
    ]);
    grouped.set(index, list);
  }

  return grouped;
}

function parseParticleBursts(
  value: unknown,
  rawBurstOffsets: unknown,
  frameRate: number,
  ratio: number,
  parseCtx: ParticleModuleParseContext,
): IRParticleBurst[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }

  const bursts: IRParticleBurst[] = [];
  let normalizedRuntimeDefaults = false;
  let clampedProbability = false;
  const offsetsByIndex = parseGEBurstOffsetsByIndex(rawBurstOffsets, value.length, ratio);
  let approximatedCycleOffsets = false;

  for (const [burstIndex, burst] of value.entries()) {
    if (!isRecord(burst)) {
      return undefined;
    }
    const time = parseLegacyParticleNumber(burst['time']);
    const count = parseLegacyParticleBurstCount(burst['count']);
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
      return undefined;
    }

    const cycleCount = rawCycleCount == null || rawCycleCount === 0 ? 'infinite' : rawCycleCount;
    const repeatIntervalSeconds = rawRepeatInterval == null || rawRepeatInterval === 0
      ? (cycleCount === 1 ? 0 : 1)
      : rawRepeatInterval;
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

    const offsets = offsetsByIndex.get(burstIndex);
    const primaryOffset = offsets?.[0];
    const hasNonZeroOffset = isNonZeroVec3(primaryOffset, 1e-9);

    if (
      offsets != null &&
      offsets.length > 1 &&
      offsets.some(candidate =>
        Math.abs(candidate[0] - offsets[0][0]) > 1e-6 ||
        Math.abs(candidate[1] - offsets[0][1]) > 1e-6 ||
        Math.abs(candidate[2] - offsets[0][2]) > 1e-6,
      )
    ) {
      approximatedCycleOffsets = true;
    }

    bursts.push({
      frameOffset: normalizeZero(time * frameRate),
      count,
      cycleCount,
      repeatIntervalFrames: normalizeZero(repeatIntervalSeconds * frameRate),
      ...(probability != null && { probability }),
      ...(hasNonZeroOffset && primaryOffset != null && { offset: primaryOffset }),
    });
  }

  if (normalizedRuntimeDefaults) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_BURST_RUNTIME_DEFAULTS_NORMALIZED',
      severity: 'info',
      action: 'normalized',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE burst cycles or interval used zero/omitted runtime defaults and were made explicit in IR.',
    });
  }
  if (clampedProbability) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_BURST_PROBABILITY_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'emission.bursts',
      feature: 'particle-bursts',
      message: 'GE burst probability outside [0, 1] was clamped to [0, 1] in Animation IR.',
    });
  }
  if (approximatedCycleOffsets) {
    pushParticleImportDiagnostic(parseCtx, {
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

  return bursts;
}
