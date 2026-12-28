import type {
  IRAnimatedProperty, IRComposition, IRLayer, IRParticleRotationExpression,
  IRParticleScalarExpression,
} from '@galacean/animation-ir';
import { ParticleEmitterShapeType, RenderMode } from '@galacean/effects-specification';
import type { GECompositionSourceBinding } from '../preserved-data';
import { isRecord } from './json-normalization';

const SPATIAL_EPSILON = 1e-6;

export function hasNonZeroScalarAnimation(property: IRAnimatedProperty<number> | undefined): boolean {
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

  return expression.keyframes.some(keyframe =>
    Math.abs(keyframe.value) > SPATIAL_EPSILON ||
    (keyframe.inControl != null && Math.abs(keyframe.inControl.value) > SPATIAL_EPSILON) ||
    (keyframe.outControl != null && Math.abs(keyframe.outControl.value) > SPATIAL_EPSILON),
  );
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

function readGEVec3(value: unknown): [number, number, number] | undefined {
  if (Array.isArray(value) && value.length >= 3) {
    const x: unknown = value[0];
    const y: unknown = value[1];
    const z: unknown = value[2];

    return typeof x === 'number' && Number.isFinite(x) &&
      typeof y === 'number' && Number.isFinite(y) &&
      typeof z === 'number' && Number.isFinite(z)
      ? [x, y, z]
      : undefined;
  }
  if (isRecord(value)) {
    const x = value['x'];
    const y = value['y'];
    const z = value['z'];

    return typeof x === 'number' && Number.isFinite(x) &&
      typeof y === 'number' && Number.isFinite(y) &&
      typeof z === 'number' && Number.isFinite(z)
      ? [x, y, z]
      : undefined;
  }

  return undefined;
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

/**
 * GE's default 2D `upDirection` is `[0, 0, 1]` (or `[0, 0, 0]` zero fallback);
 * only non-default vectors (non-zero X/Y tilt or negative Z) introduce 3D orientation.
 */
function hasNonDefaultGE3DUpDirection(value: unknown): boolean {
  const vec = readGEVec3(value);

  if (vec == null) {
    return false;
  }

  return Math.abs(vec[0]) > SPATIAL_EPSILON || Math.abs(vec[1]) > SPATIAL_EPSILON || vec[2] < -SPATIAL_EPSILON;
}

/**
 * Mirror of `hasNonDefaultGE3DUpDirection` in IR right-handed pixel space (`+Z` into screen):
 * IR's 2D default `upDirection` is `[0, 0, -1]` (corresponding to GE `[0, 0, 1]`),
 * so non-zero X/Y tilt or positive Z introduces 3D orientation.
 */
export function hasNonDefaultIR3DUpDirection(vec: readonly [number, number, number] | undefined): boolean {
  if (vec == null) {
    return false;
  }

  return Math.abs(vec[0]) > SPATIAL_EPSILON || Math.abs(vec[1]) > SPATIAL_EPSILON || vec[2] > SPATIAL_EPSILON;
}

function preservedGEParticleHas3DContent(particleContent: Record<string, unknown> | undefined): boolean {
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
    hasNonDefaultGE3DUpDirection(shape?.['upDirection']) ||
    hasNonZeroGEParticleScalar(shape?.['turbulenceX']) ||
    hasNonZeroGEParticleScalar(shape?.['turbulenceY'])
  ) {
    return true;
  }

  const renderer = isRecord(particleContent['renderer']) ? particleContent['renderer'] : undefined;

  if (
    renderer?.['renderMode'] === RenderMode.MESH ||
    renderer?.['renderMode'] === RenderMode.HORIZONTAL_BILLBOARD
  ) {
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

function layerHasDirect3DContent(layer: IRLayer): boolean {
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
  const has3DPoints = shape?.type === 'points' &&
    shape.points.some(pt => pt.length === 3 && Math.abs(pt[2]) > SPATIAL_EPSILON);
  const isFilledRectangle = shape?.type === 'rectangle' && (shape.thickness ?? 1) > SPATIAL_EPSILON;
  const isPlanar2DShape =
    shape == null ||
    shapeType === 'point' ||
    shapeType === 'line' ||
    shapeType === 'circle' ||
    (shapeType === 'rectangle' && !isFilledRectangle) ||
    (shapeType === 'points' && !has3DPoints);

  if (
    shapeType === 'sphere' ||
    shapeType === 'hemisphere' ||
    shapeType === 'cone' ||
    shapeType === 'torus' ||
    has3DPoints ||
    (isFilledRectangle && hasNonZeroParticleScalar(content.startSpeed))
  ) {
    return true;
  }
  if (
    Math.abs(shape?.offset?.[2] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[0] ?? 0) > SPATIAL_EPSILON ||
    Math.abs(shape?.rotation?.[1] ?? 0) > SPATIAL_EPSILON ||
    hasNonDefaultIR3DUpDirection(shape?.upDirection) ||
    (!isPlanar2DShape && (shape?.spread ?? 0) > SPATIAL_EPSILON && hasNonZeroParticleScalar(content.startSpeed))
  ) {
    return true;
  }
  if (content.renderer?.renderMode === 'quad-3d' || content.renderer?.renderMode === 'horizontal-billboard') {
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
