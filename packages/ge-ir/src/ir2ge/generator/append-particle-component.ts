import type { IRParticleBurst, IRParticleLayer, IRVec3 } from '@galacean/animation-ir';
import { DataType, ValueType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { toDataPath } from '../../common/data-path';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import {
  isDefaultOpaqueWhiteStartColor, parseGEParticleStartColor, restoreGEParticleStartColor,
} from '../../common/particle-color';
import {
  isConstantParticleScalar, restoreGEParticleScalarExpression,
} from '../../common/particle-expression';
import {
  areIRValuesClose, isFiniteNumberTuple, isNonZeroVec3,
  parseLegacyParticleBurstCount, parseLegacyParticleNumber,
} from '../../common/particle-math';
import { parseParticleStartDelay } from '../../common/parse-particle-fields';
import { multiplyOpacityProperties } from '../converter/opacity';
import { computeStaticPosition, getStaticAnchor3D, getStaticScale3DFromIR } from '../converter/transform';
import type { GeneratedComponentData, LayerGenerationContext } from '../types';
import {
  applyStartRotationToGEOptions, applyStartSizeToGEOptions, buildGEParticleColorOverLifetime,
  buildGEParticlePositionOverLifetime, buildGEParticleRotationOverLifetime,
  buildGEParticleSizeOverLifetime, buildGEParticleTrails,
} from './build-particle-lifecycle';
import {
  buildGEParticleRendererAndSplits, buildGEParticleTextureSheetAnimation,
} from './build-particle-renderer';
import {
  buildGEParticleShape, pushParticleExportDiagnostic, type ParticleModuleBuildContext,
} from './build-particle-shape';
import { copyPreservedMaskToComponent, resolveComponentId, shouldDisableComponent } from './component-preservation';

const MAX_EXPANDED_BURST_CYCLE_OFFSETS = 256;

export function appendParticleComponent(
  layer: IRParticleLayer,
  itemId: string,
  ctx: LayerGenerationContext,
): string {
  const layerData = ctx.layerDataById[layer.id];
  const preservedContent = layerData?.particleContent;
  const componentId = resolveComponentId(layer, ctx);
  const component: GeneratedComponentData = preservedContent != null
    ? (normalizeJSONValue(preservedContent) as GeneratedComponentData)
    : ({} as GeneratedComponentData);
  const preservedOptions = isRecord(preservedContent?.['options']) ? preservedContent['options'] : undefined;
  const preservedEmission = isRecord(preservedContent?.['emission']) ? preservedContent['emission'] : undefined;
  const options: Record<string, unknown> = preservedOptions != null ? normalizeJSONValue(preservedOptions) : {};
  const emission: Record<string, unknown> = preservedEmission != null ? normalizeJSONValue(preservedEmission) : {};
  const content = layer.content;
  const anchor = getStaticAnchor3D(layer);
  const staticScaleZ = getStaticScale3DFromIR(layer)[2];
  const emitterWorldPosition = computeStaticPosition(
    layer,
    ctx,
    normalizeZero(-anchor[0]),
    normalizeZero(-anchor[1]),
    anchor[2] === 0 ? 0 : -staticScaleZ * anchor[2],
  );
  const emitterPositionDynamic =
    layer.parentId != null ||
    layerData?.positionOverLifetime != null ||
    (layer.transform?.position?.type === 'keyframed' && layer.transform.position.keyframes.length > 1);
  const particleFollowParent = preservedOptions?.['particleFollowParent'] === true;
  const contentPath = `$.compositions[id=${JSON.stringify(ctx.ir.id)}].layers[id=${JSON.stringify(layer.id)}].content`;
  const buildCtx: ParticleModuleBuildContext = {
    ctx,
    layerId: layer.id,
    contentPath,
    silentParseCtx: {
      frameRate: ctx.frameRate,
      ratio: ctx.ratio,
      componentPath: '',
      sourceId: componentId,
      particleFollowParent,
      emitterWorldPosition,
      emitterPositionDynamic,
    },
    particleFollowParent,
    emitterWorldPosition,
    emitterPositionDynamic,
  };

  if (content.randomSeed != null && content.randomSeed !== 0) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_RANDOM_SEED_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      subpath: 'randomSeed',
      feature: 'particle-random-seed',
      message: 'GE ParticleSystem uses non-deterministic runtime Math.random() draws; randomSeed was omitted.',
    });
  }

  options['maxCount'] = content.maxParticles;
  if (content.looping ?? true) {
    options['looping'] = true;
  } else if (preservedOptions?.['looping'] === false) {
    options['looping'] = false;
  } else {
    delete options['looping'];
  }

  const rawPreservedDelay = preservedOptions?.['startDelay'];
  const normalizedDelay =
    content.startDelay != null && !isConstantParticleScalar(content.startDelay, 0)
      ? content.startDelay
      : undefined;

  if (
    rawPreservedDelay != null &&
    areIRValuesClose(
      parseParticleStartDelay(rawPreservedDelay, ctx.frameRate, buildCtx.silentParseCtx),
      normalizedDelay,
    )
  ) {
    options['startDelay'] = normalizeJSONValue(rawPreservedDelay);
  } else if (normalizedDelay != null) {
    options['startDelay'] = restoreGEParticleScalarExpression(
      normalizedDelay,
      rawPreservedDelay,
      ctx.frameRate,
    );
  } else {
    delete options['startDelay'];
  }

  options['startLifetime'] = restoreGEParticleScalarExpression(
    content.startLifetime,
    preservedOptions?.['startLifetime'],
    ctx.frameRate,
  );

  applyStartSizeToGEOptions(options, content.startSize, preservedOptions, buildCtx);
  applyStartRotationToGEOptions(options, content.startRotation, preservedOptions, buildCtx);

  if (content.startColor != null) {
    const restoredColor = restoreGEParticleStartColor(content.startColor, preservedOptions?.['startColor']);

    if (restoredColor.approximatedRandomBetweenColors) {
      pushParticleExportDiagnostic(buildCtx, {
        code: 'GE_PARTICLE_RANDOM_BETWEEN_COLORS_APPROXIMATED',
        severity: 'info',
        action: 'approximated',
        subpath: 'startColor',
        feature: 'particle-color',
        message: 'IR randomBetweenColors was quantized to an 8-stop GE ValueType.COLORS palette.',
      });
    }
    options['startColor'] = restoredColor.value;
  } else {
    // In `effects-core@2.11.0`, omitting `options.startColor` leaves `createValueGetter(undefined) => 0` and crashes.
    const rawPreservedColor = preservedOptions?.['startColor'];
    const parsedPreservedColor = parseGEParticleStartColor(rawPreservedColor);

    if (
      rawPreservedColor != null &&
      (parsedPreservedColor == null || isDefaultOpaqueWhiteStartColor(parsedPreservedColor))
    ) {
      options['startColor'] = normalizeJSONValue(rawPreservedColor);
    } else {
      options['startColor'] = [ValueType.RGBA_COLOR, [1, 1, 1, 1]];
    }
  }

  const opacity = resolveStaticParticleOpacity(layer, ctx);

  if (opacity != null && opacity !== 1) {
    options['startColor'] = scaleParticleStartColor(options['startColor'], opacity, layer.id);
  }

  emission['rateOverTime'] = restoreGEParticleScalarExpression(
    content.emission.rateOverTime,
    preservedEmission?.['rateOverTime'],
  );
  if (content.emission.rateOverDistance != null && !isConstantParticleScalar(content.emission.rateOverDistance, 0)) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_RATE_OVER_DISTANCE_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      subpath: 'emission.rateOverDistance',
      feature: 'particle-emission',
      message: 'GE ParticleSystem does not support distance-driven emission; rateOverDistance was omitted.',
    });
  }

  const bursts = content.emission.bursts;

  if (bursts == null) {
    delete emission['bursts'];
    delete emission['burstOffsets'];
  } else {
    const rawPreservedBursts: readonly unknown[] | undefined = Array.isArray(preservedEmission?.['bursts'])
      ? preservedEmission['bursts']
      : undefined;

    emission['bursts'] = bursts.map((burst, idx) => {
      const preservedBurst = rawPreservedBursts?.length === bursts.length && isRecord(rawPreservedBursts[idx])
        ? rawPreservedBursts[idx]
        : undefined;
      const preservedCount = preservedBurst?.['count'];
      const countValue =
        Array.isArray(preservedCount) && parseLegacyParticleBurstCount(preservedCount) === burst.count
          ? normalizeJSONValue(preservedCount)
          : burst.count;

      return {
        time: normalizeZero(burst.frameOffset / ctx.frameRate),
        count: countValue,
        cycles: burst.cycleCount === 'infinite' ? 0 : burst.cycleCount,
        interval: normalizeZero(burst.repeatIntervalFrames / ctx.frameRate),
        ...(burst.probability != null && burst.probability < 1 - 1e-6 && {
          probability: roundNumber(burst.probability, 6),
        }),
      };
    });
    const burstOffsets = buildGEBurstOffsets(
      bursts,
      preservedEmission?.['burstOffsets'],
      preservedEmission?.['bursts'],
      ctx.ratio,
      buildCtx,
    );

    if (burstOffsets != null) {
      emission['burstOffsets'] = burstOffsets;
    } else {
      delete emission['burstOffsets'];
    }
  }

  const hasNonZeroStartSpeed = content.startSpeed != null && !isConstantParticleScalar(content.startSpeed, 0);
  const shape = buildGEParticleShape(
    content.shape,
    hasNonZeroStartSpeed,
    preservedContent?.['shape'],
    buildCtx,
  );
  const { renderer, splits } = buildGEParticleRendererAndSplits(
    content.renderer,
    layer.blendMode,
    preservedContent?.['renderer'],
    preservedContent?.['splits'],
    buildCtx,
  );
  const positionOverLifetime = buildGEParticlePositionOverLifetime(
    content.startSpeed,
    content.velocityOverLifetime,
    preservedContent?.['positionOverLifetime'],
    buildCtx,
  );
  const sizeOverLifetime = buildGEParticleSizeOverLifetime(
    content.sizeOverLifetime,
    preservedContent?.['sizeOverLifetime'],
    buildCtx,
  );
  const rotationOverLifetime = buildGEParticleRotationOverLifetime(
    content.rotationOverLifetime,
    content.startLifetime,
    preservedContent?.['rotationOverLifetime'],
    buildCtx,
  );
  const colorOverLifetime = buildGEParticleColorOverLifetime(
    content.colorOverLifetime,
    preservedContent?.['colorOverLifetime'],
  );
  const textureSheetAnimation = buildGEParticleTextureSheetAnimation(
    content.textureSheetAnimation,
    content.startLifetime,
    preservedContent?.['textureSheetAnimation'],
    preservedOptions?.['startLifetime'],
    buildCtx,
  );
  const trails = buildGEParticleTrails(
    content.trails,
    preservedContent?.['trails'],
    buildCtx,
  );

  delete component['trackMatte'];
  delete component['sprite'];
  if (shouldDisableComponent(layer, ctx)) {
    component['enabled'] = false;
  } else {
    delete component['enabled'];
  }
  component['id'] = componentId;
  component['dataType'] = DataType.ParticleSystem;
  component['item'] = toDataPath(itemId);
  component['options'] = options;
  component['emission'] = emission;
  component['renderer'] = renderer;
  setOrDeleteRecordField(component, 'splits', splits);
  setOrDeleteRecordField(component, 'shape', shape);
  setOrDeleteRecordField(component, 'positionOverLifetime', positionOverLifetime);
  setOrDeleteRecordField(component, 'sizeOverLifetime', sizeOverLifetime);
  setOrDeleteRecordField(component, 'rotationOverLifetime', rotationOverLifetime);
  setOrDeleteRecordField(component, 'colorOverLifetime', colorOverLifetime);
  setOrDeleteRecordField(component, 'textureSheetAnimation', textureSheetAnimation);
  setOrDeleteRecordField(component, 'trails', trails);

  copyPreservedMaskToComponent(layer, component, ctx);
  ctx.collector.components.push(component);

  return componentId;
}

function setOrDeleteRecordField(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) {
    target[key] = value;
  } else {
    delete target[key];
  }
}

interface GEBurstOffsetEntry {
  index: number;
  x: number;
  y: number;
  z: number;
}

function parsePreservedBurstOffsetsByIndex(
  rawBurstOffsets: unknown,
  burstCount: number,
): Map<number, GEBurstOffsetEntry[]> {
  const byIndex = new Map<number, GEBurstOffsetEntry[]>();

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

function offsetMatchesPreservedEntry(
  irOffset: IRVec3,
  geEntry: GEBurstOffsetEntry,
  ratio: number,
): boolean {
  return Math.abs(geEntry.x / ratio - irOffset[0]) <= 1e-9 * Math.max(1, Math.abs(irOffset[0])) &&
    Math.abs(-geEntry.y / ratio - irOffset[1]) <= 1e-9 * Math.max(1, Math.abs(irOffset[1])) &&
    Math.abs(-geEntry.z / ratio - irOffset[2]) <= 1e-9 * Math.max(1, Math.abs(irOffset[2]));
}

function buildGEBurstOffsets(
  bursts: readonly IRParticleBurst[],
  rawPreservedOffsets: unknown,
  rawPreservedBursts: unknown,
  ratio: number,
  buildCtx: ParticleModuleBuildContext,
): GEBurstOffsetEntry[] | undefined {
  const preservedByIndex = Array.isArray(rawPreservedBursts) && rawPreservedBursts.length === bursts.length
    ? parsePreservedBurstOffsetsByIndex(rawPreservedOffsets, bursts.length)
    : new Map<number, GEBurstOffsetEntry[]>();
  const output: GEBurstOffsetEntry[] = [];
  let warnedInfiniteOffset = false;

  for (const [index, burst] of bursts.entries()) {
    const irOffset = burst.offset;

    if (!isNonZeroVec3(irOffset, 1e-9) || irOffset == null) {
      continue;
    }

    if (burst.cycleCount === 'infinite') {
      if (!warnedInfiniteOffset) {
        warnedInfiniteOffset = true;
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_INFINITE_BURST_OFFSET_UNSUPPORTED',
          severity: 'warning',
          action: 'unsupported',
          subpath: 'emission.bursts',
          feature: 'particle-bursts',
          message:
            'GE 2.11.0 computes cycleIndex = NaN for infinite bursts (cycles = 0), ' +
            'so burstOffsets cannot be applied to unbounded burst cycles.',
        });
      }
      const preservedInfinite = preservedByIndex.get(index);

      if (
        preservedInfinite != null &&
        preservedInfinite.length > 0 &&
        offsetMatchesPreservedEntry(irOffset, preservedInfinite[0], ratio)
      ) {
        output.push(...preservedInfinite);
      }

      continue;
    }

    const repeatSlots = Math.min(Math.max(1, burst.cycleCount), MAX_EXPANDED_BURST_CYCLE_OFFSETS);
    const preservedEntries = preservedByIndex.get(index);

    if (
      preservedEntries != null &&
      preservedEntries.length === repeatSlots &&
      offsetMatchesPreservedEntry(irOffset, preservedEntries[0], ratio)
    ) {
      output.push(...preservedEntries);
      continue;
    }

    const x = normalizeZero(roundNumber(irOffset[0] * ratio, 6));
    const y = normalizeZero(roundNumber(-irOffset[1] * ratio, 6));
    const z = normalizeZero(roundNumber(-irOffset[2] * ratio, 6));

    for (let slot = 0; slot < repeatSlots; slot++) {
      output.push({ index, x, y, z });
    }
  }

  return output.length > 0 ? output : undefined;
}

function resolveStaticParticleOpacity(
  layer: IRParticleLayer,
  ctx: LayerGenerationContext,
): number | undefined {
  const opacity = multiplyOpacityProperties(
    ctx.inheritedOpacity,
    layer.transform?.opacity,
    layer.time.inFrame,
    layer.time.outFrame,
  );

  if (opacity == null) {
    return undefined;
  }
  if (opacity.type === 'static') {
    return opacity.value;
  }
  if (opacity.keyframes.length === 1) {
    return opacity.keyframes[0].value;
  }

  ctx.diagnostics.push({
    code: 'GE_PARTICLE_OPACITY_ANIMATION_UNSUPPORTED',
    severity: 'warning',
    action: 'unsupported',
    path: `$.compositions[id=${JSON.stringify(ctx.ir.id)}].layers[id=${JSON.stringify(layer.id)}].transform.opacity`,
    sourceId: layer.id,
    feature: 'particle-opacity',
    message: 'GE ParticleSystem has no timeline-compatible Layer opacity target; animated opacity was not emitted.',
  });

  return undefined;
}

function isColorTuple3Or4(value: unknown): value is number[] {
  return isFiniteNumberTuple(value, 3) && (value.length === 3 || value.length === 4);
}

function scaleParticleStartColor(value: unknown, opacity: number, layerId: string): unknown {
  if (value === undefined) {
    return [ValueType.RGBA_COLOR, [1, 1, 1, roundNumber(opacity, 4)]];
  }
  if (isColorTuple3Or4(value)) {
    return scaleColorTuple(value, opacity);
  }
  if (!Array.isArray(value) || value.length !== 2) {
    return throwInvalidStartColor(layerId);
  }

  const expression: unknown[] = value;
  const type = expression[0];
  const payload = expression[1];

  if (type === ValueType.RGBA_COLOR && isColorTuple3Or4(payload)) {
    return [type, scaleColorTuple(payload, opacity)];
  }
  if (type === ValueType.GRADIENT_COLOR && Array.isArray(payload) && payload.every(isGradientStop)) {
    return [type, payload.map(stop => scaleGradientStop(stop, opacity))];
  }
  if (type === ValueType.COLORS && Array.isArray(payload) && payload.every(isColorTuple3Or4)) {
    return [type, payload.map(color => scaleColorTuple(color, opacity))];
  }

  return throwInvalidStartColor(layerId);
}

function scaleColorTuple(color: number[], opacity: number): number[] {
  const alpha = color.length >= 4 ? color[3] : 1;

  return [color[0], color[1], color[2], roundNumber(alpha * opacity, 4)];
}

function isGradientStop(value: unknown): value is number[] {
  return isFiniteNumberTuple(value, 5) && value.length === 5;
}

function scaleGradientStop(stop: number[], opacity: number): number[] {
  return [stop[0], stop[1], stop[2], stop[3], roundNumber(stop[4] * opacity, 4)];
}

function throwInvalidStartColor(layerId: string): never {
  throw new TypeError(
    `[ge-ir] Particle layer '${layerId}' has an unsupported preserved options.startColor value; ` +
    'static Layer opacity could not be applied safely.',
  );
}
