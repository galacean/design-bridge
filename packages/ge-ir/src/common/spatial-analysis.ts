import type {
  IRAnimatedProperty, IRComposition, IRLayer, IRParticleContent, IRParticleRotationExpression,
  IRParticleScalarExpression, IRVec3,
} from '@galacean/animation-ir';
import { ParticleEmitterShapeType, RenderMode } from '@galacean/effects-specification';
import type { GECompositionSourceBinding } from '../preserved-data';
import { isRecord } from './json-normalization';

const SPATIAL_EPSILON = 1e-6;

function hasNonZeroScalarAnimation(property: IRAnimatedProperty<number> | undefined): boolean {
  if (property == null) {
    return false;
  }
  if (property.type === 'static') {
    return Math.abs(property.value) > SPATIAL_EPSILON;
  }

  return property.keyframes.some(
    keyframe => Math.abs(keyframe.value) > SPATIAL_EPSILON ||
      (keyframe.endValue != null && Math.abs(keyframe.endValue) > SPATIAL_EPSILON),
  );
}

function hasNonZeroParticleScalar(expression: IRParticleScalarExpression | undefined): boolean {
  if (expression == null) {
    return false;
  }
  if (expression.type === 'constant') {
    return Math.abs(expression.value) > SPATIAL_EPSILON;
  }
  if (expression.type === 'randomBetweenConstants') {
    return Math.abs(expression.min) > SPATIAL_EPSILON || Math.abs(expression.max) > SPATIAL_EPSILON;
  }

  return expression.keyframes.some(keyframe => Math.abs(keyframe.value) > SPATIAL_EPSILON);
}

function hasNonZeroOutOfPlaneRotation(rotation: IRParticleRotationExpression | undefined): boolean {
  if (rotation == null || 'type' in rotation) {
    return false;
  }

  return hasNonZeroParticleScalar(rotation.x) || hasNonZeroParticleScalar(rotation.y);
}

function hasNonZeroGEParticleScalar(value: unknown): boolean {
  if (value == null) {
    return false;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) > SPATIAL_EPSILON;
  }
  if (!Array.isArray(value)) {
    return false;
  }

  const kind: unknown = value[0];
  const payload: unknown = value[1];

  if (kind === 0) {
    return typeof payload === 'number' && Number.isFinite(payload) && Math.abs(payload) > SPATIAL_EPSILON;
  }
  if (kind === 4 && Array.isArray(payload)) {
    return payload.some(entry => typeof entry === 'number' && Number.isFinite(entry) && Math.abs(entry) > SPATIAL_EPSILON);
  }
  if ((kind === 5 || kind === 6) && Array.isArray(payload)) {
    return payload.some(entry =>
      Array.isArray(entry) &&
      typeof entry[1] === 'number' &&
      Number.isFinite(entry[1]) &&
      Math.abs(entry[1]) > SPATIAL_EPSILON,
    );
  }
  if (kind === 21 && Array.isArray(payload)) {
    return payload.some(segment => {
      const points: unknown = Array.isArray(segment) ? segment[1] : undefined;

      return Array.isArray(points) && points.some((coord, index) =>
        index % 2 === 1 && typeof coord === 'number' && Number.isFinite(coord) && Math.abs(coord) > SPATIAL_EPSILON,
      );
    });
  }

  return false;
}

function readGEVec3Z(value: unknown): number {
  if (Array.isArray(value)) {
    return typeof value[2] === 'number' && Number.isFinite(value[2]) ? value[2] : 0;
  }
  if (isRecord(value)) {
    return typeof value['z'] === 'number' && Number.isFinite(value['z']) ? value['z'] : 0;
  }

  return 0;
}

export function preservedGEParticleHas3DContent(particleContent: Record<string, unknown> | undefined): boolean {
  if (particleContent == null) {
    return false;
  }

  const shape = isRecord(particleContent['shape']) ? particleContent['shape'] : undefined;
  const motion = isRecord(particleContent['positionOverLifetime']) ? particleContent['positionOverLifetime'] : undefined;
  const shapeType = shape?.['type'];

  if (
    shapeType === ParticleEmitterShapeType.SPHERE ||
    shapeType === ParticleEmitterShapeType.CONE ||
    shapeType === ParticleEmitterShapeType.HEMISPHERE ||
    shapeType === ParticleEmitterShapeType.DONUT ||
    (shapeType === ParticleEmitterShapeType.RECTANGLE && hasNonZeroGEParticleScalar(motion?.['startSpeed']))
  ) {
    return true;
  }
  if (
    Math.abs(readGEVec3Z(shape?.['upDirection'])) > SPATIAL_EPSILON ||
    hasNonZeroGEParticleScalar(shape?.['turbulenceX']) ||
    hasNonZeroGEParticleScalar(shape?.['turbulenceY'])
  ) {
    return true;
  }

  const renderer = isRecord(particleContent['renderer']) ? particleContent['renderer'] : undefined;

  if (renderer?.['renderMode'] === RenderMode.MESH) {
    return true;
  }

  const options = isRecord(particleContent['options']) ? particleContent['options'] : undefined;

  if (
    hasNonZeroGEParticleScalar(options?.['startRotationX']) ||
    hasNonZeroGEParticleScalar(options?.['startRotationY'])
  ) {
    return true;
  }

  const emission = isRecord(particleContent['emission']) ? particleContent['emission'] : undefined;
  const burstOffsets = emission?.['burstOffsets'];

  if (
    Array.isArray(burstOffsets) &&
    burstOffsets.some(entry =>
      isRecord(entry) && typeof entry['z'] === 'number' && Math.abs(entry['z']) > SPATIAL_EPSILON,
    )
  ) {
    return true;
  }
  if (
    hasNonZeroGEParticleScalar(motion?.['linearZ']) ||
    hasNonZeroGEParticleScalar(motion?.['orbitalX']) ||
    hasNonZeroGEParticleScalar(motion?.['orbitalY']) ||
    Math.abs(readGEVec3Z(motion?.['gravity'])) > SPATIAL_EPSILON ||
    Math.abs(readGEVec3Z(motion?.['orbCenter'])) > SPATIAL_EPSILON ||
    (motion?.['forceTarget'] === true && Math.abs(readGEVec3Z(motion['target'])) > SPATIAL_EPSILON)
  ) {
    return true;
  }

  const rotation = isRecord(particleContent['rotationOverLifetime'])
    ? particleContent['rotationOverLifetime']
    : undefined;

  return rotation?.['separateAxes'] === true &&
    (hasNonZeroGEParticleScalar(rotation['x']) || hasNonZeroGEParticleScalar(rotation['y']));
}

export function layerHasDirect3DContent(layer: IRLayer): boolean {
  const transform = layer.transform;
  const anchorZ = transform?.anchor?.value[2] ?? 0;

  if (Math.abs(anchorZ) > SPATIAL_EPSILON) {
    return true;
  }
  if (hasNonZeroScalarAnimation(transform?.rotation?.x) || hasNonZeroScalarAnimation(transform?.rotation?.y)) {
    return true;
  }
  const position = transform?.position;

  if (position != null) {
    if (position.type === 'static' && Math.abs(position.value[2] ?? 0) > SPATIAL_EPSILON) {
      return true;
    }
    if (
      position.type === 'keyframed' &&
      position.keyframes.some(keyframe =>
        Math.abs(keyframe.value[2] ?? 0) > SPATIAL_EPSILON ||
        (keyframe.endValue != null && Math.abs(keyframe.endValue[2] ?? 0) > SPATIAL_EPSILON) ||
        (keyframe.spatialIn?.length === 3 && Math.abs(keyframe.spatialIn[2]) > SPATIAL_EPSILON) ||
        (keyframe.spatialOut?.length === 3 && Math.abs(keyframe.spatialOut[2]) > SPATIAL_EPSILON),
      )
    ) {
      return true;
    }
  }
  if (layer.type !== 'particle') {
    return false;
  }

  const content = layer.content;
  const shape = content.shape;
  const shapeType = shape?.type;

  if (
    shapeType === 'sphere' ||
    shapeType === 'hemisphere' ||
    shapeType === 'cone' ||
    shapeType === 'torus' ||
    (shape?.type === 'points' && shape.points.some(pt => pt.length === 3 && Math.abs(pt[2]) > SPATIAL_EPSILON))
  ) {
    return true;
  }
  if (
    Math.abs(shape?.offset?.[2] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[0] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[1] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.upDirection?.[2] ?? 0) > SPATIAL_EPSILON ||
    ((shape?.spread ?? 0) > SPATIAL_EPSILON && hasNonZeroParticleScalar(content.startSpeed))
  ) {
    return true;
  }
  if (content.renderer?.renderMode === 'quad-3d') {
    return true;
  }
  if (content.emission.bursts?.some(burst => Math.abs(burst.offset?.[2] ?? 0) > SPATIAL_EPSILON) === true) {
    return true;
  }
  const velocity = content.velocityOverLifetime;

  if (
    hasNonZeroOutOfPlaneRotation(content.startRotation) ||
    hasNonZeroOutOfPlaneRotation(content.rotationOverLifetime) ||
    hasNonZeroParticleScalar(velocity?.linear?.z) ||
    hasNonZeroParticleScalar(velocity?.orbital?.x) ||
    hasNonZeroParticleScalar(velocity?.orbital?.y)
  ) {
    return true;
  }

  return Math.abs(velocity?.gravity?.[2] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(velocity?.orbital?.center?.[2] ?? 0) > SPATIAL_EPSILON;
}

/** Check whether a Composition contains 3D depth or out-of-plane rotation prior to 2D flattening. */
export function compositionHas3DContent(
  composition: IRComposition,
  compositionById: ReadonlyMap<string, IRComposition>,
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
  visited = new Set<string>(),
): boolean {
  if (visited.has(composition.id)) {
    return false;
  }
  visited.add(composition.id);

  const layerDataById = compositionBindings?.[composition.id]?.layerDataById;

  for (const layer of composition.layers) {
    if (layerHasDirect3DContent(layer)) {
      return true;
    }
    if (layer.type === 'particle' && preservedGEParticleHas3DContent(layerDataById?.[layer.id]?.particleContent)) {
      return true;
    }
    if (layer.type === 'precomp' && layer.content.preserve3D === true) {
      const nested = compositionById.get(layer.content.compositionId);

      if (nested != null && compositionHas3DContent(nested, compositionById, compositionBindings, visited)) {
        return true;
      }
    }
  }

  return false;
}

function maxParticleScalarMagnitude(expression: IRParticleScalarExpression | undefined, fallback = 0): number {
  if (expression == null) {
    return fallback;
  }
  if (expression.type === 'constant') {
    return Math.abs(expression.value);
  }
  if (expression.type === 'randomBetweenConstants') {
    return Math.max(Math.abs(expression.min), Math.abs(expression.max));
  }

  let maxValue = 0;

  for (const keyframe of expression.keyframes) {
    maxValue = Math.max(
      maxValue,
      Math.abs(keyframe.value),
      keyframe.inControl == null ? 0 : Math.abs(keyframe.inControl.value),
      keyframe.outControl == null ? 0 : Math.abs(keyframe.outControl.value),
    );
  }

  return maxValue;
}

function estimateParticleLocalDepthExtentPx(
  content: IRParticleContent,
  frameRate: number,
  includePlanarSpeed: boolean,
): number {
  const shape = content.shape;
  const shapeOffsetZ = Math.abs(shape?.offset?.[2] ?? 0);
  let spawnExtent = shapeOffsetZ;

  if (shape != null) {
    if (shape.type === 'sphere' || shape.type === 'hemisphere') {
      spawnExtent += shape.radius;
    } else if (shape.type === 'cone') {
      spawnExtent += Math.max(shape.radius, shape.emitFrom === 'volume' ? (shape.length ?? shape.radius) : 0);
    } else if (shape.type === 'torus') {
      spawnExtent += shape.radius + shape.tubeRadius;
    } else if (shape.type === 'points') {
      for (const point of shape.points) {
        if (point.length === 3) {
          spawnExtent = Math.max(spawnExtent, shapeOffsetZ + Math.abs(point[2]));
        }
      }
    }
  }

  let maxBurstOffsetZ = 0;

  for (const burst of content.emission.bursts ?? []) {
    maxBurstOffsetZ = Math.max(maxBurstOffsetZ, Math.abs(burst.offset?.[2] ?? 0));
  }

  const maxLifetimeSec = frameRate > 0 ? maxParticleScalarMagnitude(content.startLifetime, 0) / frameRate : 0;
  const velocity = content.velocityOverLifetime;
  const has3DEmissionDirection =
    includePlanarSpeed ||
    shape?.type === 'sphere' ||
    shape?.type === 'hemisphere' ||
    shape?.type === 'cone' ||
    shape?.type === 'torus' ||
    Math.abs(shape?.rotation?.[0] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[1] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.upDirection?.[2] ?? 0) > SPATIAL_EPSILON ||
    (shape?.spread ?? 0) > SPATIAL_EPSILON;
  const speedReach = has3DEmissionDirection
    ? maxParticleScalarMagnitude(content.startSpeed, 0) *
      maxParticleScalarMagnitude(velocity?.speedModifier, 1) *
      maxLifetimeSec
    : 0;
  const linearZReach = maxParticleScalarMagnitude(velocity?.linear?.z, 0) * maxLifetimeSec;
  const gravityZ = velocity?.gravity?.[2] ?? 0;
  const gravityReach = Math.abs(gravityZ) > SPATIAL_EPSILON
    ? 0.5 * Math.abs(gravityZ) * maxParticleScalarMagnitude(velocity?.gravityModifier, 1) *
      maxLifetimeSec * maxLifetimeSec
    : 0;
  const orbitalCenterReach = Math.abs(velocity?.orbital?.center?.[2] ?? 0);

  return spawnExtent + maxBurstOffsetZ + speedReach + linearZReach + gravityReach + orbitalCenterReach;
}

function readMaxScaleMagnitudes(scale: IRAnimatedProperty<IRVec3> | undefined): IRVec3 {
  if (scale == null) {
    return [1, 1, 1];
  }
  if (scale.type === 'static') {
    return [Math.abs(scale.value[0]), Math.abs(scale.value[1]), Math.abs(scale.value[2])];
  }

  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;

  for (const keyframe of scale.keyframes) {
    maxX = Math.max(maxX, Math.abs(keyframe.value[0]), Math.abs(keyframe.endValue?.[0] ?? 0));
    maxY = Math.max(maxY, Math.abs(keyframe.value[1]), Math.abs(keyframe.endValue?.[1] ?? 0));
    maxZ = Math.max(maxZ, Math.abs(keyframe.value[2]), Math.abs(keyframe.endValue?.[2] ?? 0));
  }

  return [maxX, maxY, maxZ];
}

interface PositionEnvelope {
  maxZ: number;
  maxAbsFromAnchor: (anchor: IRVec3) => IRVec3;
}

function readPositionEnvelope(position: IRAnimatedProperty<IRVec3> | undefined): PositionEnvelope {
  if (position == null) {
    return {
      maxZ: 0,
      maxAbsFromAnchor: anchor => [Math.abs(-anchor[0]), Math.abs(-anchor[1]), Math.abs(-anchor[2])],
    };
  }
  if (position.type === 'static') {
    const [px, py, pz] = position.value;

    return {
      maxZ: pz,
      maxAbsFromAnchor: anchor => [
        Math.abs(px - anchor[0]),
        Math.abs(py - anchor[1]),
        Math.abs(pz - anchor[2]),
      ],
    };
  }

  let maxZ = Number.NEGATIVE_INFINITY;

  for (const keyframe of position.keyframes) {
    const outZ = keyframe.spatialOut?.length === 3 ? Math.max(0, keyframe.spatialOut[2]) : 0;
    const inZ = keyframe.spatialIn?.length === 3 ? Math.max(0, keyframe.spatialIn[2]) : 0;

    maxZ = Math.max(maxZ, keyframe.value[2] + outZ, (keyframe.endValue?.[2] ?? keyframe.value[2]) + inZ);
  }

  return {
    maxZ: Number.isFinite(maxZ) ? maxZ : 0,
    maxAbsFromAnchor: anchor => {
      let maxDX = 0;
      let maxDY = 0;
      let maxDZ = 0;

      for (const keyframe of position.keyframes) {
        const outX = Math.abs(keyframe.spatialOut?.[0] ?? 0);
        const outY = Math.abs(keyframe.spatialOut?.[1] ?? 0);
        const outZ = keyframe.spatialOut?.length === 3 ? Math.abs(keyframe.spatialOut[2]) : 0;
        const inX = Math.abs(keyframe.spatialIn?.[0] ?? 0);
        const inY = Math.abs(keyframe.spatialIn?.[1] ?? 0);
        const inZ = keyframe.spatialIn?.length === 3 ? Math.abs(keyframe.spatialIn[2]) : 0;

        maxDX = Math.max(
          maxDX,
          Math.abs(keyframe.value[0] - anchor[0]) + outX,
          keyframe.endValue == null ? 0 : Math.abs(keyframe.endValue[0] - anchor[0]) + inX,
        );
        maxDY = Math.max(
          maxDY,
          Math.abs(keyframe.value[1] - anchor[1]) + outY,
          keyframe.endValue == null ? 0 : Math.abs(keyframe.endValue[1] - anchor[1]) + inY,
        );
        maxDZ = Math.max(
          maxDZ,
          Math.abs(keyframe.value[2] - anchor[2]) + outZ,
          keyframe.endValue == null ? 0 : Math.abs(keyframe.endValue[2] - anchor[2]) + inZ,
        );
      }

      return [maxDX, maxDY, maxDZ];
    },
  };
}

/**
 * Compute a conservative upper bound on positive pixel depth (+Z, into the screen) across a Composition,
 * accounting for `parentId` chains, `preserve3D` child Precomps, out-of-plane X/Y layer rotations, and
 * 3D particle emission/velocity envelopes. Returns `0` for purely 2D compositions.
 */
export function estimateMaxCompositionPositiveDepthPx(
  composition: Pick<IRComposition, 'width' | 'height'> & {
    readonly id?: string;
    readonly frameRate?: number;
    readonly layers?: readonly IRLayer[];
  },
  compositionById?: ReadonlyMap<string, IRComposition>,
  visitedCompositions = new Set<string>(),
): number {
  const layers = composition.layers;

  if (layers == null || layers.length === 0) {
    return 0;
  }
  if (composition.id != null) {
    if (visitedCompositions.has(composition.id)) {
      return 0;
    }
    visitedCompositions.add(composition.id);
  }

  const frameRate = composition.frameRate ?? 30;
  const layerById = new Map(layers.map(layer => [layer.id, layer] as const));
  const ancestorHasTiltMemo = new Map<string, boolean>();
  const hasTiltedAncestorOrSelf = (layer: IRLayer, visiting = new Set<string>()): boolean => {
    const cached = ancestorHasTiltMemo.get(layer.id);

    if (cached != null) {
      return cached;
    }
    if (visiting.has(layer.id)) {
      return false;
    }
    visiting.add(layer.id);

    const selfTilted =
      hasNonZeroScalarAnimation(layer.transform?.rotation?.x) ||
      hasNonZeroScalarAnimation(layer.transform?.rotation?.y);
    const parent = layer.parentId == null ? undefined : layerById.get(layer.parentId);
    const result = selfTilted || (parent != null && hasTiltedAncestorOrSelf(parent, visiting));

    ancestorHasTiltMemo.set(layer.id, result);

    return result;
  };

  const originEnvelopeMemo = new Map<string, { maxZ: number; scale: IRVec3; tiltedChain: boolean }>();
  const resolveLayerOrigin = (
    layer: IRLayer,
    visiting = new Set<string>(),
  ): { maxZ: number; scale: IRVec3; tiltedChain: boolean } => {
    const cached = originEnvelopeMemo.get(layer.id);

    if (cached != null) {
      return cached;
    }
    const localScale = readMaxScaleMagnitudes(layer.transform?.scale);
    const posEnvelope = readPositionEnvelope(layer.transform?.position);
    const selfTilted =
      hasNonZeroScalarAnimation(layer.transform?.rotation?.x) ||
      hasNonZeroScalarAnimation(layer.transform?.rotation?.y);

    if (layer.parentId == null || visiting.has(layer.id)) {
      const rootResult = { maxZ: Math.max(0, posEnvelope.maxZ), scale: localScale, tiltedChain: selfTilted };

      originEnvelopeMemo.set(layer.id, rootResult);

      return rootResult;
    }

    const parent = layerById.get(layer.parentId);

    if (parent == null) {
      const orphanResult = { maxZ: Math.max(0, posEnvelope.maxZ), scale: localScale, tiltedChain: selfTilted };

      originEnvelopeMemo.set(layer.id, orphanResult);

      return orphanResult;
    }

    visiting.add(layer.id);
    const parentOrigin = resolveLayerOrigin(parent, visiting);
    const parentAnchor: IRVec3 = parent.transform?.anchor?.value ?? [0, 0, 0];
    const parentSelfTilted =
      hasNonZeroScalarAnimation(parent.transform?.rotation?.x) ||
      hasNonZeroScalarAnimation(parent.transform?.rotation?.y);
    let maxZ: number;

    if (parentOrigin.tiltedChain || parentSelfTilted) {
      const [dx, dy, dz] = posEnvelope.maxAbsFromAnchor(parentAnchor);
      const offsetRadius = Math.hypot(
        parentOrigin.scale[0] * dx,
        parentOrigin.scale[1] * dy,
        parentOrigin.scale[2] * dz,
      );

      maxZ = parentOrigin.maxZ + offsetRadius;
    } else {
      maxZ = parentOrigin.maxZ + parentOrigin.scale[2] * (posEnvelope.maxZ - parentAnchor[2]);
    }

    const maxParentIsoScale = Math.max(parentOrigin.scale[0], parentOrigin.scale[1], parentOrigin.scale[2]);
    const combinedScale: IRVec3 = parentOrigin.tiltedChain || parentSelfTilted
      ? [
          maxParentIsoScale * localScale[0],
          maxParentIsoScale * localScale[1],
          maxParentIsoScale * localScale[2],
        ]
      : [
          parentOrigin.scale[0] * localScale[0],
          parentOrigin.scale[1] * localScale[1],
          parentOrigin.scale[2] * localScale[2],
        ];
    const resolved = {
      maxZ: Math.max(0, maxZ),
      scale: combinedScale,
      tiltedChain: parentOrigin.tiltedChain || parentSelfTilted || selfTilted,
    };

    originEnvelopeMemo.set(layer.id, resolved);

    return resolved;
  };

  let maxCompositionDepth = 0;

  for (const layer of layers) {
    const origin = resolveLayerOrigin(layer);
    const anchor: IRVec3 = layer.transform?.anchor?.value ?? [0, 0, 0];
    const tilted = hasTiltedAncestorOrSelf(layer);
    let localContentDepth = 0;

    if (layer.type === 'precomp' && layer.content.preserve3D === true) {
      const referenced = compositionById?.get(layer.content.compositionId);

      if (referenced != null) {
        localContentDepth = estimateMaxCompositionPositiveDepthPx(
          referenced,
          compositionById,
          new Set(visitedCompositions),
        );
      }
    } else if (layer.type === 'particle') {
      localContentDepth = estimateParticleLocalDepthExtentPx(
        layer.content,
        frameRate,
        tilted,
      );
    }

    let contentReachZ: number;

    if (tilted) {
      const referenced = layer.type === 'precomp' ? compositionById?.get(layer.content.compositionId) : undefined;
      const bounds = layer.localBounds ?? (layer.type === 'null'
        ? { x: anchor[0], y: anchor[1], width: 0, height: 0 }
        : referenced != null
          ? { x: 0, y: 0, width: referenced.width, height: referenced.height }
          : { x: 0, y: 0, width: composition.width, height: composition.height });
      const maxPlanarX = Math.max(Math.abs(bounds.x - anchor[0]), Math.abs(bounds.x + bounds.width - anchor[0]));
      const maxPlanarY = Math.max(Math.abs(bounds.y - anchor[1]), Math.abs(bounds.y + bounds.height - anchor[1]));

      contentReachZ = Math.hypot(
        origin.scale[0] * maxPlanarX,
        origin.scale[1] * maxPlanarY,
        origin.scale[2] * (localContentDepth + Math.abs(anchor[2])),
      );
    } else {
      contentReachZ = origin.scale[2] * (localContentDepth + Math.abs(anchor[2]));
    }

    maxCompositionDepth = Math.max(maxCompositionDepth, origin.maxZ + contentReachZ);
  }

  return maxCompositionDepth;
}
