import type { IRAnimatedProperty, IRLayer, IRParticleBurst, IRParticleLayer, IRVec3 } from '@galacean/animation-ir';
import { DataType, ValueType } from '@galacean/effects-specification';
import { resolveGETextRuntimeBounds } from '../../common/anchor-mapping';
import {
  convert2dTo3dPoint, normalizeZero, TEXT_WORLD_UNITS_PER_PIXEL,
} from '../../common/coordinate-mapping';
import { toDataPath } from '../../common/data-path';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { clampUnit, lerp, roundNumber } from '../../common/math';
import {
  isDefaultOpaqueWhiteStartColor, parseGEParticleStartColor,
  restoreGEParticleStartColor, scaleIRParticleStartColorOpacity,
} from '../../common/particle-color';
import {
  isConstantParticleScalar, restoreGEParticleScalarExpression,
} from '../../common/particle-expression';
import {
  areIRValuesClose, isNonZeroVec3, parseLegacyParticleBurstCount,
} from '../../common/particle-math';
import {
  parseParticleBursts, parseParticleStartDelay, parseRawGEBurstOffsetsByIndex,
  type RawGEBurstOffsetEntry,
} from '../../common/parse-particle-fields';
import { multiplyOpacityProperties } from '../converter/opacity';
import {
  computeAnchorInfo, computeScalePositionOffset, getLayerLocalBounds, getStaticAnchor3D,
} from '../converter/transform';
import type { GeneratedComponentData, LayerGenerationContext } from '../types';
import {
  applyStartRotationToGEOptions, applyStartSizeToGEOptions, buildGEParticleColorOverLifetime,
  buildGEParticlePositionOverLifetime, buildGEParticleRotationOverLifetime,
  buildGEParticleSizeOverLifetime, buildGEParticleTrails,
} from './build-particle-lifecycle';
import {
  buildGEParticleRendererAndSplits, buildGEParticleTextureSheetAnimation,
} from './build-particle-renderer';
import { buildGEParticleShape } from './build-particle-shape';
import { copyPreservedMaskToComponent, resolveComponentId, shouldDisableComponent } from './component-preservation';
import {
  pushParticleExportDiagnostic, type ParticleModuleBuildContext,
} from './particle-build-context';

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
  const emitterWorld = resolveIREmitterWorldTransform(layer, ctx);
  const particleFollowParent = preservedOptions?.['particleFollowParent'] === true;
  const contentPath = `$.compositions[id=${JSON.stringify(ctx.ir.id)}].layers[id=${JSON.stringify(layer.id)}].content`;
  const buildCtx: ParticleModuleBuildContext = {
    ctx,
    layerId: layer.id,
    contentPath,
    particleFollowParent,
    mapEmitterLocalToGEWorld: emitterWorld.mapEmitterLocalToGEWorld,
    emitterPositionDynamic: emitterWorld.dynamic,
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
      parseParticleStartDelay(rawPreservedDelay, ctx.frameRate),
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
    options['startColor'] = applyStaticOpacityToGEStartColor(options['startColor'], opacity, buildCtx);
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
    opacity,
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

interface IRLocalTransformStep {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  anchor: [number, number, number];
}

function sampleScalarPropertyAtFrame(
  property: IRAnimatedProperty<number> | undefined,
  frame: number,
  fallback: number,
): number {
  if (property == null) {
    return fallback;
  }
  if (property.type === 'static') {
    return property.value;
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return fallback;
  }
  if (frame <= keyframes[0].frame || keyframes.length === 1) {
    return keyframes[0].value;
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return last.value;
  }
  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];

    if (frame >= k0.frame && frame < k1.frame) {
      if (k0.hold === true || k1.frame <= k0.frame) {
        return k0.value;
      }
      const t = (frame - k0.frame) / (k1.frame - k0.frame);

      return lerp(k0.value, k0.endValue ?? k1.value, t);
    }
  }

  return last.value;
}

function sampleVec3PropertyAtFrame(
  property: IRAnimatedProperty<IRVec3> | undefined,
  frame: number,
  fallback: readonly [number, number, number],
): [number, number, number] {
  if (property == null) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  if (property.type === 'static') {
    return [property.value[0], property.value[1], property.value[2]];
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  if (frame <= keyframes[0].frame || keyframes.length === 1) {
    const first = keyframes[0].value;

    return [first[0], first[1], first[2]];
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return [last.value[0], last.value[1], last.value[2]];
  }
  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];

    if (frame >= k0.frame && frame < k1.frame) {
      if (k0.hold === true || k1.frame <= k0.frame) {
        return [k0.value[0], k0.value[1], k0.value[2]];
      }
      const t = (frame - k0.frame) / (k1.frame - k0.frame);
      const endVal = k0.endValue ?? k1.value;

      return [
        lerp(k0.value[0], endVal[0], t),
        lerp(k0.value[1], endVal[1], t),
        lerp(k0.value[2], endVal[2], t),
      ];
    }
  }

  return [last.value[0], last.value[1], last.value[2]];
}

function forwardIRLocalPoint(
  localPt: readonly [number, number, number],
  step: IRLocalTransformStep,
): [number, number, number] {
  const degToRad = Math.PI / 180;
  const x0 = (localPt[0] - step.anchor[0]) * step.scale[0];
  const y0 = (localPt[1] - step.anchor[1]) * step.scale[1];
  const z0 = (localPt[2] - step.anchor[2]) * step.scale[2];
  const cx = Math.cos(step.rot[0] * degToRad);
  const sx = Math.sin(step.rot[0] * degToRad);
  const cy = Math.cos(step.rot[1] * degToRad);
  const sy = Math.sin(step.rot[1] * degToRad);
  const cz = Math.cos(step.rot[2] * degToRad);
  const sz = Math.sin(step.rot[2] * degToRad);
  const x1 = x0 * cz - y0 * sz;
  const y1 = x0 * sz + y0 * cz;
  const z1 = z0;
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;
  const x3 = x2;
  const y3 = y2 * cx - z2 * sx;
  const z3 = y2 * sx + z2 * cx;

  return [
    step.pos[0] + x3,
    step.pos[1] + y3,
    step.pos[2] + z3,
  ];
}

function resolveIREmitterWorldTransform(
  layer: IRParticleLayer,
  ctx: LayerGenerationContext,
): {
  mapEmitterLocalToGEWorld: (localPixels: IRVec3) => [number, number, number];
  dynamic: boolean;
} {
  const layerById = new Map(ctx.ir.layers.map(candidate => [candidate.id, candidate] as const));
  const chain: IRLayer[] = [];
  const visited = new Set<string>();
  let cursor: IRLayer | undefined = layer;

  while (cursor != null) {
    chain.push(cursor);
    if (cursor.parentId == null || visited.has(cursor.parentId)) {
      break;
    }
    visited.add(cursor.parentId);
    cursor = layerById.get(cursor.parentId);
  }

  const sampleFrame = layer.time.inFrame;
  const stepsFromLeafToRoot: IRLocalTransformStep[] = [];
  let dynamic = false;

  for (const node of chain) {
    const nodeData = ctx.layerDataById[node.id];
    const transform = node.transform;
    const hasAnimatedPos =
      (transform?.position?.type === 'keyframed' && transform.position.keyframes.length > 1) ||
      (nodeData?.positionOverLifetime != null && Object.keys(nodeData.positionOverLifetime).length > 0);
    const hasAnimatedScale =
      (transform?.scale?.type === 'keyframed' && transform.scale.keyframes.length > 1) ||
      (nodeData?.sizeOverLifetime != null && Object.keys(nodeData.sizeOverLifetime).length > 0);
    const hasAnimatedRot =
      (transform?.rotation?.x?.type === 'keyframed' && transform.rotation.x.keyframes.length > 1) ||
      (transform?.rotation?.y?.type === 'keyframed' && transform.rotation.y.keyframes.length > 1) ||
      (transform?.rotation?.z?.type === 'keyframed' && transform.rotation.z.keyframes.length > 1) ||
      (nodeData?.rotationOverLifetime != null && Object.keys(nodeData.rotationOverLifetime).length > 0);

    dynamic ||= hasAnimatedPos || hasAnimatedScale || hasAnimatedRot;

    const posFallback = nodeData?.transformBasePosition ?? [0, 0, 0];
    const pos = sampleVec3PropertyAtFrame(transform?.position, sampleFrame, posFallback);

    const scale = sampleVec3PropertyAtFrame(transform?.scale, sampleFrame, [1, 1, 1]);

    if (
      node !== layer &&
      nodeData?.sourceHierarchy === 'single-item' &&
      (node.type === 'image' || node.type === 'solid' || node.type === 'text')
    ) {
      const rawBounds = getLayerLocalBounds(node);
      const placementBounds = node.type === 'text'
        ? resolveGETextRuntimeBounds(
          rawBounds,
          node.content,
          ctx.fontAssetById.get(node.content.fontAssetId)?.style,
          node.content.lineHeight,
        )
        : rawBounds;
      const anchorInfo = computeAnchorInfo(node, placementBounds);
      const [scaleOffsetX, scaleOffsetY] = computeScalePositionOffset(node, placementBounds);

      pos[0] += anchorInfo.anchorOffsetX + scaleOffsetX;
      pos[1] += anchorInfo.anchorOffsetY + scaleOffsetY;
      pos[2] += anchorInfo.anchorOffsetZ;
      if (node.type === 'text') {
        const textScale = ctx.ratio / TEXT_WORLD_UNITS_PER_PIXEL;

        scale[0] *= textScale;
        scale[1] *= textScale;
        scale[2] *= textScale;
      }
    }

    const rot: [number, number, number] = [
      sampleScalarPropertyAtFrame(transform?.rotation?.x, sampleFrame, 0),
      sampleScalarPropertyAtFrame(transform?.rotation?.y, sampleFrame, 0),
      sampleScalarPropertyAtFrame(transform?.rotation?.z, sampleFrame, 0),
    ];
    const anchor = getStaticAnchor3D(node);

    stepsFromLeafToRoot.push({ pos, rot, scale, anchor });
  }

  return {
    mapEmitterLocalToGEWorld: localPixels => {
      let currentPt: [number, number, number] = [localPixels[0], localPixels[1], localPixels[2]];

      for (const step of stepsFromLeafToRoot) {
        currentPt = forwardIRLocalPoint(currentPt, step);
      }

      return convert2dTo3dPoint(
        currentPt[0],
        currentPt[1],
        currentPt[2],
        ctx.width,
        ctx.height,
        ctx.ratio,
        ctx.cameraOffset,
      );
    },
    dynamic,
  };
}

function setOrDeleteRecordField(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) {
    target[key] = value;
  } else {
    delete target[key];
  }
}

function offsetMatchesPreservedEntry(
  irOffset: IRVec3,
  geEntry: RawGEBurstOffsetEntry,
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
): RawGEBurstOffsetEntry[] | undefined {
  const sameBurstCount =
    Array.isArray(rawPreservedOffsets) &&
    Array.isArray(rawPreservedBursts) &&
    rawPreservedBursts.length === bursts.length;
  const parsedPreservedBursts = sameBurstCount
    ? parseParticleBursts(rawPreservedBursts, rawPreservedOffsets, buildCtx.ctx.frameRate, ratio)
    : undefined;
  const preservedByIndex = sameBurstCount
    ? parseRawGEBurstOffsetsByIndex(rawPreservedOffsets, bursts.length)
    : new Map<number, RawGEBurstOffsetEntry[]>();
  const output: RawGEBurstOffsetEntry[] = [];
  let warnedInfiniteOffset = false;

  for (const [index, burst] of bursts.entries()) {
    const preservedBurst = parsedPreservedBursts?.[index];
    const preservedEntries = preservedByIndex.get(index);

    if (
      preservedBurst != null &&
      preservedEntries != null &&
      preservedBurst.cycleCount === burst.cycleCount &&
      areIRValuesClose(preservedBurst.offset, burst.offset)
    ) {
      output.push(...preservedEntries);
      continue;
    }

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
      if (
        preservedEntries != null &&
        preservedEntries.length > 0 &&
        offsetMatchesPreservedEntry(irOffset, preservedEntries[0], ratio)
      ) {
        output.push(...preservedEntries);
      }

      continue;
    }

    const repeatSlots = Math.min(Math.max(1, burst.cycleCount), MAX_EXPANDED_BURST_CYCLE_OFFSETS);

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

function applyStaticOpacityToGEStartColor(
  value: unknown,
  opacity: number,
  buildCtx: ParticleModuleBuildContext,
): unknown {
  if (value === undefined) {
    return [ValueType.RGBA_COLOR, [1, 1, 1, roundNumber(clampUnit(opacity), 4)]];
  }
  const parsed = parseGEParticleStartColor(value);

  if (parsed != null) {
    return restoreGEParticleStartColor(scaleIRParticleStartColorOpacity(parsed, opacity), undefined).value;
  }

  pushParticleExportDiagnostic(buildCtx, {
    code: 'GE_PARTICLE_START_COLOR_OPACITY_UNSUPPORTED',
    severity: 'warning',
    action: 'unsupported',
    subpath: 'startColor',
    feature: 'particle-opacity',
    message: 'Preserved GE options.startColor uses an unsupported expression; static Layer opacity was not applied.',
  });

  return value;
}
