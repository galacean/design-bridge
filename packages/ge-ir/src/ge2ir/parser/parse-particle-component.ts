import type { IRParticleContent } from '@galacean/animation-ir';
import { convert2dTo3dPoint, normalizeZero } from '../../common/coordinate-mapping';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { isDefaultOpaqueWhiteStartColor, parseGEParticleStartColor } from '../../common/particle-color';
import {
  parseGEParticleScalarExpression, scaleIRParticleScalar,
} from '../../common/particle-expression';
import { readFiniteNumber } from '../../common/particle-math';
import {
  parseGEParticleRotationOverLifetime, parseGEParticleTextureSheetAnimation,
  parseParticleBursts, parseParticleStartDelay, parseParticleStartRotation, parseParticleStartSize,
  type ParticleFieldDiagnostic,
} from '../../common/parse-particle-fields';
import type { GESceneContext } from '../types';
import { parseTransformAnimation } from './animation';
import {
  parseGEParticleColorOverLifetime, parseGEParticleSizeOverLifetime,
  parseGEParticleTrails, parseGEParticleVelocity,
} from './parse-particle-lifecycle';
import {
  pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from './particle-parse-context';
import { parseGEParticleRenderer } from './parse-particle-renderer';
import { parseGEParticleShape } from './parse-particle-shape';
import { parseTimeline } from './timeline';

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

interface GELocalTransformStep {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  anchor: [number, number, number];
}

function invertGELocalPoint(
  worldPt: readonly [number, number, number],
  step: GELocalTransformStep,
): [number, number, number] {
  const degToRad = Math.PI / 180;
  const vx = worldPt[0] - step.pos[0] - step.anchor[0];
  const vy = worldPt[1] - step.pos[1] - step.anchor[1];
  const vz = worldPt[2] - step.pos[2] - step.anchor[2];
  const cx = Math.cos(step.rot[0] * degToRad);
  const sx = Math.sin(step.rot[0] * degToRad);
  const cy = Math.cos(step.rot[1] * degToRad);
  const sy = Math.sin(step.rot[1] * degToRad);
  const cz = Math.cos(step.rot[2] * degToRad);
  const sz = Math.sin(step.rot[2] * degToRad);
  const x1 = vx;
  const y1 = vy * cx - vz * sx;
  const z1 = vy * sx + vz * cx;
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;
  const x3 = x2 * cz - y2 * sz;
  const y3 = x2 * sz + y2 * cz;
  const z3 = z2;
  const safeDiv = (num: number, den: number): number => (Math.abs(den) > 1e-9 ? num / den : 0);

  return [
    step.anchor[0] + safeDiv(x3, step.scale[0]),
    step.anchor[1] + safeDiv(y3, step.scale[1]),
    step.anchor[2] + safeDiv(z3, step.scale[2]),
  ];
}

function resolveEmitterWorldInverse(
  item: Record<string, unknown> | undefined,
  hasAnimatedPosition: boolean | undefined,
  ctx: GESceneContext,
): {
  mapWorldToEmitterLocal: (worldPoint: readonly [number, number, number]) => [number, number, number];
  dynamic: boolean;
} {
  const chain: Array<Record<string, unknown>> = [];
  const visited = new Set<string>();
  let cursor = item;

  while (cursor != null) {
    chain.push(cursor);
    const parentId = cursor['parentId'];

    if (typeof parentId !== 'string' || parentId === '' || visited.has(parentId)) {
      break;
    }
    visited.add(parentId);
    cursor = ctx.itemById.get(parentId);
  }
  chain.reverse();

  const steps: GELocalTransformStep[] = [];
  let dynamic = item == null && hasAnimatedPosition === true;

  for (const node of chain) {
    const nodeId = typeof node['id'] === 'string' ? node['id'] : undefined;
    const transform = isRecord(node['transform']) ? node['transform'] : undefined;
    const rawPosObj = isRecord(transform?.['position']) ? transform['position'] : undefined;
    const rawEulerObj = isRecord(transform?.['eulerHint']) ? transform['eulerHint'] : undefined;
    const rawScaleObj = isRecord(transform?.['scale']) ? transform['scale'] : undefined;
    const rawAnchorObj = isRecord(transform?.['anchor']) ? transform['anchor'] : undefined;
    let pos: [number, number, number] = [
      readFiniteNumber(rawPosObj?.['x']) ?? 0,
      readFiniteNumber(rawPosObj?.['y']) ?? 0,
      readFiniteNumber(rawPosObj?.['z']) ?? 0,
    ];
    let rot: [number, number, number] = [
      readFiniteNumber(rawEulerObj?.['x']) ?? 0,
      readFiniteNumber(rawEulerObj?.['y']) ?? 0,
      readFiniteNumber(rawEulerObj?.['z']) ?? 0,
    ];
    let scale: [number, number, number] = [
      readFiniteNumber(rawScaleObj?.['x']) ?? 1,
      readFiniteNumber(rawScaleObj?.['y']) ?? 1,
      readFiniteNumber(rawScaleObj?.['z']) ?? 1,
    ];
    const anchor: [number, number, number] = [
      readFiniteNumber(rawAnchorObj?.['x']) ?? 0,
      readFiniteNumber(rawAnchorObj?.['y']) ?? 0,
      0,
    ];

    const timeline = nodeId != null ? parseTimeline(nodeId, ctx) : undefined;
    const transformAsset = timeline?.transformAsset;
    const rawAnimPos = transformAsset?.['positionOverLifetime'];
    const rawAnimRot = transformAsset?.['rotationOverLifetime'];
    const rawAnimScale = transformAsset?.['sizeOverLifetime'];
    const hasRawPos = isRecord(rawAnimPos) && Object.keys(rawAnimPos).length > 0;
    const hasRawRot = isRecord(rawAnimRot) && Object.keys(rawAnimRot).length > 0;
    const hasRawScale = isRecord(rawAnimScale) && Object.keys(rawAnimScale).length > 0;

    if (transformAsset != null && (hasRawPos || hasRawRot || hasRawScale)) {
      const parsedAnim = parseTransformAnimation(transformAsset, 0, 1, ctx, [0, 0, 0]);

      if (parsedAnim.position != null) {
        if (parsedAnim.position.type === 'keyframed' && parsedAnim.position.keyframes.length > 1) {
          dynamic = true;
        }
        const p0 = parsedAnim.position.type === 'keyframed'
          ? parsedAnim.position.keyframes[0]?.value
          : parsedAnim.position.value;

        if (p0 != null) {
          pos = convert2dTo3dPoint(
            p0[0],
            p0[1],
            p0[2] ?? 0,
            ctx.width,
            ctx.height,
            ctx.ratio,
            ctx.cameraOffset,
          );
        }
      } else if (hasRawPos) {
        dynamic = true;
      }

      if (parsedAnim.rotation != null) {
        const rxProp = parsedAnim.rotation.x;
        const ryProp = parsedAnim.rotation.y;
        const rzProp = parsedAnim.rotation.z;

        if (
          (rxProp?.type === 'keyframed' && rxProp.keyframes.length > 1) ||
          (ryProp?.type === 'keyframed' && ryProp.keyframes.length > 1) ||
          (rzProp?.type === 'keyframed' && rzProp.keyframes.length > 1)
        ) {
          dynamic = true;
        }
        const readInitialRot = (prop: typeof rxProp): number | undefined =>
          prop == null ? undefined : (prop.type === 'keyframed' ? prop.keyframes[0]?.value : prop.value);
        const rx0 = readInitialRot(rxProp);
        const ry0 = readInitialRot(ryProp);
        const rz0 = readInitialRot(rzProp);

        rot = [
          rx0 != null ? -rx0 : rot[0],
          ry0 != null ? ry0 : rot[1],
          rz0 != null ? rz0 : rot[2],
        ];
      } else if (hasRawRot) {
        dynamic = true;
      }

      if (parsedAnim.scale != null) {
        if (parsedAnim.scale.type === 'keyframed' && parsedAnim.scale.keyframes.length > 1) {
          dynamic = true;
        }
        const s0 = parsedAnim.scale.type === 'keyframed'
          ? parsedAnim.scale.keyframes[0]?.value
          : parsedAnim.scale.value;

        if (s0 != null) {
          const separateAxes = isRecord(rawAnimScale) && rawAnimScale['separateAxes'] === true;

          if (separateAxes) {
            scale = [
              rawAnimScale['x'] != null ? s0[0] : scale[0],
              rawAnimScale['y'] != null ? s0[1] : scale[1],
              rawAnimScale['z'] != null ? s0[2] : scale[2],
            ];
          } else {
            scale = [s0[0], s0[1], s0[2]];
          }
        }
      } else if (hasRawScale) {
        dynamic = true;
      }
    }

    steps.push({ pos, rot, scale, anchor });
  }

  return {
    mapWorldToEmitterLocal: worldPoint => {
      let currentPt: [number, number, number] = [worldPoint[0], worldPoint[1], worldPoint[2]];

      for (const step of steps) {
        currentPt = invertGELocalPoint(currentPt, step);
      }

      return currentPt;
    },
    dynamic,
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

  const emitterInfo = resolveEmitterWorldInverse(item, hasAnimatedPosition, ctx);
  const componentPath = `$.components[id=${JSON.stringify(componentId)}]`;
  const reportDiagnostic = (diagnostic: ParticleFieldDiagnostic): void => {
    pushParticleImportDiagnostic(
      { componentPath, sourceId: componentId, diagnostics: ctx.diagnostics },
      diagnostic,
    );
  };
  const parseCtx: ParticleModuleParseContext = {
    frameRate: ctx.frameRate,
    ratio: ctx.ratio,
    componentPath,
    sourceId: componentId,
    diagnostics: ctx.diagnostics,
    reportDiagnostic,
    resolveTextureAssetId,
    particleFollowParent: options['particleFollowParent'] === true,
    mapWorldToEmitterLocal: emitterInfo.mapWorldToEmitterLocal,
    emitterPositionDynamic: emitterInfo.dynamic,
  };
  const parsedBursts = parseParticleBursts(
    emission['bursts'],
    emission['burstOffsets'],
    ctx.frameRate,
    ctx.ratio,
    reportDiagnostic,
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
  const startDelay = parseParticleStartDelay(options['startDelay'], ctx.frameRate, reportDiagnostic);
  const startSize = parseParticleStartSize(options, ctx.ratio, reportDiagnostic);
  const startRotation = parseParticleStartRotation(options, reportDiagnostic);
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
    reportDiagnostic,
  );
  const colorOverLifetime = parseGEParticleColorOverLifetime(component['colorOverLifetime'], parseCtx);
  const textureSheetAnimation = parseGEParticleTextureSheetAnimation(
    component['textureSheetAnimation'],
    startLifetime,
    reportDiagnostic,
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
