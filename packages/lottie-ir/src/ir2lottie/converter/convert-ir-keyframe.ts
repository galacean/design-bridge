import type {
  IRAnimatedProperty, IRBezierHandle, IRKeyframe, IRPropertyValue, IRSpatialTangent,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { AnimatedProperty } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';

const DEFAULT_OUT_TANGENT: IRBezierHandle = { x: 0, y: 0 };
const DEFAULT_IN_TANGENT: IRBezierHandle = { x: 1, y: 1 };

export function roundLottieNumber(value: number, precision = 6): number {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;

  return Object.is(rounded, -0) ? 0 : rounded;
}

function clampUnit(value: number): number {
  return roundLottieNumber(Math.min(1, Math.max(0, value)));
}

function areArraysEqual(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((entry, index) => Math.abs(entry - right[index]) <= 1e-6);
}

function toSpatialVec3(tangent: IRSpatialTangent | undefined): [number, number, number] {
  if (tangent == null) {
    return [0, 0, 0];
  }

  return [
    roundLottieNumber(tangent[0]),
    roundLottieNumber(tangent[1]),
    roundLottieNumber(tangent[2] ?? 0),
  ];
}

function hasNonZeroSpatialTangent(tangent: IRSpatialTangent | undefined): boolean {
  return tangent != null && tangent.some(axis => Math.abs(axis) > 1e-6);
}

interface KeyframeConversionMeta {
  path: string;
  sourceId?: string;
  diagnostics: ConversionDiagnostic[];
}

function buildKeyframeSequence<T extends IRPropertyValue>(
  keyframes: readonly IRKeyframe<T>[],
  mapValue: (value: T) => number[],
  meta: KeyframeConversionMeta,
  options: { scalarHandles: boolean; allowSpatial: boolean },
): Array<AnimatedProperty.Keyframe | AnimatedProperty.PositionKeyframe> {
  const result: Array<AnimatedProperty.Keyframe | AnimatedProperty.PositionKeyframe> = [];
  let reportedDiscontinuity = false;

  for (let index = 0; index < keyframes.length; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];
    const startVal = mapValue(current.value);
    const frame = roundLottieNumber(current.frame);

    if (next == null) {
      result.push({ t: frame, s: startVal });
      continue;
    }

    if (current.hold === true) {
      result.push({ t: frame, s: startVal, h: 1 });
      continue;
    }

    const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
    const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
    const ox = clampUnit(outHandle.x);
    const oy = roundLottieNumber(outHandle.y);
    const ix = clampUnit(inHandle.x);
    const iy = roundLottieNumber(inHandle.y);

    const handleO: AnimatedProperty.KeyframeBezierHandle = options.scalarHandles
      ? { x: ox, y: oy }
      : { x: [ox], y: [oy] };
    const handleI: AnimatedProperty.KeyframeBezierHandle = options.scalarHandles
      ? { x: ix, y: iy }
      : { x: [ix], y: [iy] };

    const spatialExtras: Pick<AnimatedProperty.PositionKeyframe, 'to' | 'ti'> =
      options.allowSpatial &&
      (hasNonZeroSpatialTangent(current.spatialOut) || hasNonZeroSpatialTangent(next.spatialIn))
        ? {
            to: toSpatialVec3(current.spatialOut),
            ti: toSpatialVec3(next.spatialIn),
          }
        : {};

    result.push({
      t: frame,
      s: startVal,
      o: handleO,
      i: handleI,
      ...spatialExtras,
    });

    const nextFrame = roundLottieNumber(next.frame);
    const nextStartVal = mapValue(next.value);
    const explicitEndVal = current.endValue != null ? mapValue(current.endValue) : undefined;

    // lottie-web prioritizes `nextKeyData.s` over `keyData.e`, so represent a ramp-then-jump
    // segment with a sub-millisecond hold keyframe right before `nextFrame`.
    if (explicitEndVal != null && !areArraysEqual(explicitEndVal, nextStartVal)) {
      const span = nextFrame - frame;
      const epsilon = Math.min(1e-3, span * 1e-4);
      const stepFrame = roundLottieNumber(nextFrame - epsilon, 6);

      if (stepFrame > frame && stepFrame < nextFrame) {
        result.push({ t: stepFrame, s: explicitEndVal, h: 1 });
        if (!reportedDiscontinuity) {
          reportedDiscontinuity = true;
          meta.diagnostics.push(createIRToLottieDiagnostic({
            code: 'discontinuous-keyframe-approximated',
            path: meta.path,
            sourceId: meta.sourceId,
            feature: 'keyframe-endValue',
            message: 'Discontinuous keyframe endValue was exported using a pre-boundary hold step.',
          }));
        }
      }
    }
  }

  return result;
}

/** Converts a scalar `IRAnimatedProperty<number>` into a Lottie `AnimatedProperty.Value`. */
export function convertIRScalarProperty(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  scaleFactor: number,
  meta: KeyframeConversionMeta,
): AnimatedProperty.Value {
  if (property == null) {
    return { a: 0, k: roundLottieNumber(defaultValue * scaleFactor) };
  }
  if (property.type === 'static') {
    return { a: 0, k: roundLottieNumber(property.value * scaleFactor) };
  }
  if (property.keyframes.length <= 1) {
    const single = property.keyframes[0]?.value ?? defaultValue;

    return { a: 0, k: roundLottieNumber(single * scaleFactor) };
  }

  return {
    a: 1,
    k: buildKeyframeSequence(
      property.keyframes,
      value => [roundLottieNumber(value * scaleFactor)],
      meta,
      { scalarHandles: false, allowSpatial: false },
    ),
  };
}

/** Converts a 3D vector `IRAnimatedProperty` into a Lottie `AnimatedProperty.MultiDimensional`. */
export function convertIRMultiDimensionalProperty(
  property: IRAnimatedProperty<[number, number, number]> | undefined,
  defaultValue: readonly [number, number, number],
  scaleFactor: number,
  meta: KeyframeConversionMeta,
): AnimatedProperty.MultiDimensional {
  const mapVector = (vec: readonly [number, number, number]): [number, number, number] => [
    roundLottieNumber(vec[0] * scaleFactor),
    roundLottieNumber(vec[1] * scaleFactor),
    roundLottieNumber(vec[2] * scaleFactor),
  ];

  if (property == null) {
    return { a: 0, k: mapVector(defaultValue) };
  }
  if (property.type === 'static') {
    return { a: 0, k: mapVector(property.value) };
  }
  if (property.keyframes.length <= 1) {
    return { a: 0, k: mapVector(property.keyframes[0]?.value ?? defaultValue) };
  }

  return {
    a: 1,
    k: buildKeyframeSequence(
      property.keyframes,
      value => mapVector(value),
      meta,
      { scalarHandles: false, allowSpatial: false },
    ),
  };
}

/** Converts `transform.position` into a Lottie `AnimatedProperty.Position` with scalar temporal handles. */
export function convertIRPositionProperty(
  property: IRAnimatedProperty<[number, number, number]> | undefined,
  defaultValue: readonly [number, number, number],
  meta: KeyframeConversionMeta,
): AnimatedProperty.Position {
  const mapPosition = (vec: readonly [number, number, number]): [number, number, number] => [
    roundLottieNumber(vec[0]),
    roundLottieNumber(vec[1]),
    roundLottieNumber(vec[2]),
  ];

  if (property == null) {
    return { a: 0, k: mapPosition(defaultValue) };
  }
  if (property.type === 'static') {
    return { a: 0, k: mapPosition(property.value) };
  }
  if (property.keyframes.length <= 1) {
    return { a: 0, k: mapPosition(property.keyframes[0]?.value ?? defaultValue) };
  }

  return {
    a: 1,
    k: buildKeyframeSequence(
      property.keyframes,
      value => mapPosition(value),
      meta,
      { scalarHandles: true, allowSpatial: true },
    ),
  };
}
