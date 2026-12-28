import type {
  IRAnimatedProperty, IRComposition, IRLayer, IRParticleContent, IRParticleScalarExpression,
  IRVec3,
} from '@galacean/animation-ir';
import { hasNonDefaultIR3DUpDirection, hasNonZeroScalarAnimation } from '../../common/spatial-analysis';

const SPATIAL_EPSILON = 1e-6;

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
  const shapeOffsetX = Math.abs(shape?.offset?.[0] ?? 0);
  const shapeOffsetY = Math.abs(shape?.offset?.[1] ?? 0);
  const shapeOffsetZ = Math.abs(shape?.offset?.[2] ?? 0);
  const isShapeTilted =
    Math.abs(shape?.rotation?.[0] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[1] ?? 0) > SPATIAL_EPSILON;
  const has3DPoints = shape?.type === 'points' &&
    shape.points.some(pt => pt.length === 3 && Math.abs(pt[2]) > SPATIAL_EPSILON);
  const isFilledRectangle = shape?.type === 'rectangle' && (shape.thickness ?? 1) > SPATIAL_EPSILON;
  const isPlanar2DShape =
    shape == null ||
    shape.type === 'point' ||
    shape.type === 'line' ||
    shape.type === 'circle' ||
    (shape.type === 'rectangle' && !isFilledRectangle) ||
    (shape.type === 'points' && !has3DPoints);
  const velocity = content.velocityOverLifetime;
  const hasOrbitalXY =
    maxParticleScalarMagnitude(velocity?.orbital?.x, 0) > SPATIAL_EPSILON ||
    maxParticleScalarMagnitude(velocity?.orbital?.y, 0) > SPATIAL_EPSILON;
  const includePlanarMotion = includePlanarSpeed || hasOrbitalXY;

  let spawnExtentZ = shapeOffsetZ;
  let spawnExtentPlanar = Math.hypot(shapeOffsetX, shapeOffsetY);

  if (shape != null) {
    if (shape.type === 'sphere' || shape.type === 'hemisphere') {
      spawnExtentZ += shape.radius;
      spawnExtentPlanar += shape.radius;
    } else if (shape.type === 'cone') {
      const coneReach = Math.max(shape.radius, shape.emitFrom === 'volume' ? (shape.length ?? shape.radius) : 0);

      spawnExtentZ += coneReach;
      spawnExtentPlanar += coneReach;
    } else if (shape.type === 'torus') {
      spawnExtentZ += shape.radius + shape.tubeRadius;
      spawnExtentPlanar += shape.radius + shape.tubeRadius;
    } else if (shape.type === 'circle') {
      spawnExtentPlanar += shape.radius;
    } else if (shape.type === 'line') {
      spawnExtentPlanar += shape.length / 2;
    } else if (shape.type === 'rectangle') {
      spawnExtentPlanar += Math.hypot(shape.width / 2, shape.height / 2);
    } else if (shape.type === 'points') {
      let maxPointPlanar = 0;

      for (const point of shape.points) {
        maxPointPlanar = Math.max(maxPointPlanar, Math.hypot(point[0], point[1]));
        if (point.length === 3) {
          spawnExtentZ = Math.max(spawnExtentZ, shapeOffsetZ + Math.abs(point[2]));
        }
      }
      spawnExtentPlanar += maxPointPlanar;
    }
  }

  let maxBurstOffsetZ = 0;
  let maxBurstOffsetPlanar = 0;

  for (const burst of content.emission.bursts ?? []) {
    maxBurstOffsetZ = Math.max(maxBurstOffsetZ, Math.abs(burst.offset?.[2] ?? 0));
    maxBurstOffsetPlanar = Math.max(
      maxBurstOffsetPlanar,
      Math.hypot(burst.offset?.[0] ?? 0, burst.offset?.[1] ?? 0),
    );
  }

  const maxLifetimeSec = frameRate > 0 ? maxParticleScalarMagnitude(content.startLifetime, 0) / frameRate : 0;
  const has3DEmissionDirection =
    includePlanarMotion ||
    isShapeTilted ||
    isFilledRectangle ||
    shape?.type === 'sphere' ||
    shape?.type === 'hemisphere' ||
    shape?.type === 'cone' ||
    shape?.type === 'torus' ||
    hasNonDefaultIR3DUpDirection(shape?.upDirection) ||
    (!isPlanar2DShape && (shape?.spread ?? 0) > SPATIAL_EPSILON);
  const speedReach = has3DEmissionDirection
    ? maxParticleScalarMagnitude(content.startSpeed, 0) *
      maxParticleScalarMagnitude(velocity?.speedModifier, 1) *
      maxLifetimeSec
    : 0;
  const linearXReach = maxParticleScalarMagnitude(velocity?.linear?.x, 0) * maxLifetimeSec;
  const linearYReach = maxParticleScalarMagnitude(velocity?.linear?.y, 0) * maxLifetimeSec;
  const linearZReach = maxParticleScalarMagnitude(velocity?.linear?.z, 0) * maxLifetimeSec;
  const linearReach = includePlanarMotion
    ? Math.hypot(linearXReach, linearYReach, linearZReach)
    : linearZReach;
  const gravityMag = includePlanarMotion
    ? Math.hypot(velocity?.gravity?.[0] ?? 0, velocity?.gravity?.[1] ?? 0, velocity?.gravity?.[2] ?? 0)
    : Math.abs(velocity?.gravity?.[2] ?? 0);
  const gravityReach = gravityMag > SPATIAL_EPSILON
    ? 0.5 * gravityMag * maxParticleScalarMagnitude(velocity?.gravityModifier, 1) *
      maxLifetimeSec * maxLifetimeSec
    : 0;
  const orbitalCenterX = velocity?.orbital?.center?.[0] ?? 0;
  const orbitalCenterY = velocity?.orbital?.center?.[1] ?? 0;
  const orbitalCenterZ = velocity?.orbital?.center?.[2] ?? 0;
  const orbitalCenterReach = hasOrbitalXY
    ? Math.hypot(orbitalCenterX, orbitalCenterY, orbitalCenterZ) * 2
    : Math.abs(orbitalCenterZ);
  const spawnExtent = includePlanarMotion ? Math.hypot(spawnExtentPlanar, spawnExtentZ) : spawnExtentZ;
  const burstReach = includePlanarMotion ? Math.hypot(maxBurstOffsetPlanar, maxBurstOffsetZ) : maxBurstOffsetZ;

  return spawnExtent + burstReach + speedReach + linearReach + gravityReach + orbitalCenterReach;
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

  const keyframes = position.keyframes;
  const hullPoints: IRVec3[] = [];

  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];
    const p0 = k0.value;

    hullPoints.push(p0);
    if (k0.hold === true) {
      continue;
    }

    const p3 = k0.endValue ?? k1.value;
    const c1: IRVec3 = [
      p0[0] + (k0.spatialOut?.[0] ?? 0),
      p0[1] + (k0.spatialOut?.[1] ?? 0),
      p0[2] + (k0.spatialOut?.length === 3 ? k0.spatialOut[2] : 0),
    ];
    const c2: IRVec3 = [
      p3[0] + (k1.spatialIn?.[0] ?? 0),
      p3[1] + (k1.spatialIn?.[1] ?? 0),
      p3[2] + (k1.spatialIn?.length === 3 ? k1.spatialIn[2] : 0),
    ];

    hullPoints.push(c1, c2, p3);
  }
  if (keyframes.length > 0) {
    hullPoints.push(keyframes[keyframes.length - 1].value);
  }

  let maxZ = Number.NEGATIVE_INFINITY;

  for (const pt of hullPoints) {
    maxZ = Math.max(maxZ, pt[2]);
  }

  return {
    maxZ: Number.isFinite(maxZ) ? maxZ : 0,
    maxAbsFromAnchor: anchor => {
      let maxDX = 0;
      let maxDY = 0;
      let maxDZ = 0;

      for (const pt of hullPoints) {
        maxDX = Math.max(maxDX, Math.abs(pt[0] - anchor[0]));
        maxDY = Math.max(maxDY, Math.abs(pt[1] - anchor[1]));
        maxDZ = Math.max(maxDZ, Math.abs(pt[2] - anchor[2]));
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
    let maxZ: number;

    if (parentOrigin.tiltedChain) {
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
    const combinedScale: IRVec3 = parentOrigin.tiltedChain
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
      tiltedChain: parentOrigin.tiltedChain || selfTilted,
    };

    originEnvelopeMemo.set(layer.id, resolved);

    return resolved;
  };

  let maxCompositionDepth = 0;

  for (const layer of layers) {
    const origin = resolveLayerOrigin(layer);
    const anchor: IRVec3 = layer.transform?.anchor?.value ?? [0, 0, 0];
    const tilted = origin.tiltedChain;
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
