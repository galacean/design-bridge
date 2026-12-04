import type {
  IRAnimatedProperty, IRBezierHandle, IRBezierPath, IRKeyframe, IRPropertyValue,
  IRSpatialTangent, IRVec2,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { AnimatedProperty, Helpers } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';

const DEFAULT_OUT_TANGENT: IRBezierHandle = { x: 0, y: 0 };
const DEFAULT_IN_TANGENT: IRBezierHandle = { x: 1, y: 1 };

export function roundLottieNumber(value: number, precision = 6): number {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;

  return Object.is(rounded, -0) ? 0 : rounded;
}

export function clampUnit(value: number): number {
  return roundLottieNumber(Math.min(1, Math.max(0, value)));
}

function areArraysEqual(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((entry, index) => Math.abs(entry - right[index]) <= 1e-6);
}

function toSpatialTangent(tangent: IRSpatialTangent | undefined, dimensions: number): number[] {
  if (dimensions === 2) {
    return tangent == null
      ? [0, 0]
      : [roundLottieNumber(tangent[0]), roundLottieNumber(tangent[1])];
  }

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

export interface KeyframeConversionMeta {
  path: string;
  sourceId?: string;
  diagnostics: ConversionDiagnostic[];
}

export function buildMappedKeyframeSequence<T extends IRPropertyValue>(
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
            to: toSpatialTangent(current.spatialOut, startVal.length),
            ti: toSpatialTangent(next.spatialIn, startVal.length),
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
    k: buildMappedKeyframeSequence(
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
    k: buildMappedKeyframeSequence(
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
    k: buildMappedKeyframeSequence(
      property.keyframes,
      value => mapPosition(value),
      meta,
      { scalarHandles: true, allowSpatial: true },
    ),
  };
}

/** Converts a 2D vector `IRAnimatedProperty<IRVec2>` into a Lottie 2D position or vector property. */
export function convertIRVec2Property(
  property: IRAnimatedProperty<IRVec2> | undefined,
  defaultValue: readonly [number, number],
  meta: KeyframeConversionMeta,
  options: { scalarHandles?: boolean; allowSpatial?: boolean; mapPoint?: (point: IRVec2) => [number, number] } = {},
): AnimatedProperty.Position {
  const transformPoint = options.mapPoint ?? ((point: IRVec2): [number, number] => [point[0], point[1]]);
  const mapVec2 = (vec: readonly [number, number]): [number, number] => {
    const mapped = transformPoint([vec[0], vec[1]]);

    return [roundLottieNumber(mapped[0]), roundLottieNumber(mapped[1])];
  };

  if (property == null) {
    return { a: 0, k: mapVec2(defaultValue) };
  }
  if (property.type === 'static') {
    return { a: 0, k: mapVec2(property.value) };
  }
  if (property.keyframes.length <= 1) {
    return { a: 0, k: mapVec2(property.keyframes[0]?.value ?? defaultValue) };
  }

  return {
    a: 1,
    k: buildMappedKeyframeSequence(
      property.keyframes,
      value => mapVec2(value),
      meta,
      {
        scalarHandles: options.scalarHandles ?? true,
        allowSpatial: options.allowSpatial ?? false,
      },
    ),
  };
}

function solveCubicBezierParameterForX(ox: number, ix: number, targetX: number): number {
  if (targetX <= 0) {
    return 0;
  }
  if (targetX >= 1) {
    return 1;
  }

  let low = 0;
  let high = 1;

  for (let iter = 0; iter < 44; iter++) {
    const mid = 0.5 * (low + high);
    const inv = 1 - mid;
    const x = 3 * inv * inv * mid * ox + 3 * inv * mid * mid * ix + mid * mid * mid;

    if (x < targetX) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return 0.5 * (low + high);
}

function computeBezierXInflectionParameter(ox: number, ix: number): number | undefined {
  const denom = 3 * ox - 3 * ix + 1;

  if (Math.abs(denom) <= 1e-12) {
    return undefined;
  }
  const u = (2 * ox - ix) / denom;

  return u > 1e-6 && u < 1 - 1e-6 ? u : undefined;
}

function solveCubicBezierY(ox: number, oy: number, ix: number, iy: number, progress: number): number {
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  if (Math.abs(ox - oy) <= 1e-6 && Math.abs(ix - iy) <= 1e-6) {
    return progress;
  }

  const u = solveCubicBezierParameterForX(ox, ix, progress);
  const inv = 1 - u;

  return 3 * inv * inv * u * oy + 3 * inv * u * u * iy + u * u * u;
}

function lerp2D(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Collects keyframe frames plus interior cubic-Bezier easing extremum frames so every sub-segment is monotonic. */
function collectMonotonicScalarSplitFrames(
  ...properties: Array<IRAnimatedProperty<number> | undefined>
): number[] {
  const rawFrames: number[] = [];

  for (const prop of properties) {
    if (prop?.type !== 'keyframed') {
      continue;
    }
    const keyframes = prop.keyframes;

    for (let index = 0; index < keyframes.length; index++) {
      const current = keyframes[index];

      rawFrames.push(roundLottieNumber(current.frame));
      const next = keyframes[index + 1];

      if (next == null || current.hold === true) {
        continue;
      }
      const segEndVal = current.endValue ?? next.value;

      if (Math.abs(segEndVal - current.value) <= 1e-9) {
        continue;
      }

      const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
      const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
      const ox = clampUnit(outHandle.x);
      const oy = outHandle.y;
      const ix = clampUnit(inHandle.x);
      const iy = inHandle.y;

      // Solve dy/du = 0 <=> (3*oy - 3*iy + 1)*u^2 + (-4*oy + 2*iy)*u + oy = 0 for u in (0, 1).
      const a = 3 * oy - 3 * iy + 1;
      const b = -4 * oy + 2 * iy;
      const c = oy;
      const candidateRoots: number[] = [];

      if (Math.abs(a) <= 1e-12) {
        if (Math.abs(b) > 1e-12) {
          candidateRoots.push(-c / b);
        }
      } else {
        const disc = b * b - 4 * a * c;

        if (disc >= -1e-12) {
          const sqrtDisc = Math.sqrt(Math.max(0, disc));

          candidateRoots.push((-b - sqrtDisc) / (2 * a), (-b + sqrtDisc) / (2 * a));
        }
      }

      // Include x''(u) = 0 inflection point so x''(u) never changes sign inside a sub-segment;
      // this guarantees De Casteljau normalized x-handles stay strictly within [0, 1] without clamping.
      const uInflection = computeBezierXInflectionParameter(ox, ix);

      if (uInflection != null) {
        candidateRoots.push(uInflection);
      }

      const span = next.frame - current.frame;

      for (const u of candidateRoots) {
        if (u > 1e-6 && u < 1 - 1e-6) {
          const inv = 1 - u;
          const x = 3 * inv * inv * u * ox + 3 * inv * u * u * ix + u * u * u;

          rawFrames.push(roundLottieNumber(current.frame + span * x));
        }
      }
    }
  }

  rawFrames.sort((left, right) => left - right);
  const unique: number[] = [];

  for (const frame of rawFrames) {
    if (unique.length === 0 || frame - unique[unique.length - 1] > 1e-6) {
      unique.push(frame);
    }
  }

  return unique;
}

export function hasPropertyDiscontinuityAtFrame<T extends number | IRVec2>(
  property: IRAnimatedProperty<T> | undefined,
  boundaryFrame: number,
  equals: (left: T, right: T) => boolean,
): { jumped: boolean; explicitEndJump: boolean } {
  if (property?.type !== 'keyframed') {
    return { jumped: false, explicitEndJump: false };
  }
  const keyframes = property.keyframes;

  for (let index = 0; index < keyframes.length - 1; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];

    if (Math.abs(roundLottieNumber(next.frame) - boundaryFrame) > 1e-6) {
      continue;
    }
    if (current.hold === true) {
      return {
        jumped: !equals(current.value, next.value),
        explicitEndJump: false,
      };
    }
    if (current.endValue != null) {
      const jumped = !equals(current.endValue, next.value);

      return { jumped, explicitEndJump: jumped };
    }
  }

  return { jumped: false, explicitEndJump: false };
}

/** Collects strictly ascending unique keyframe frame numbers across multiple animated properties. */
export function collectSortedKeyframeFrames(
  ...properties: Array<IRAnimatedProperty | undefined>
): number[] {
  const rawFrames: number[] = [];

  for (const prop of properties) {
    if (prop?.type === 'keyframed') {
      for (const kf of prop.keyframes) {
        rawFrames.push(roundLottieNumber(kf.frame));
      }
    }
  }
  rawFrames.sort((a, b) => a - b);

  const unique: number[] = [];

  for (const frame of rawFrames) {
    if (unique.length === 0 || frame - unique[unique.length - 1] > 1e-6) {
      unique.push(frame);
    }
  }

  return unique;
}

interface ScalarSubSegment {
  startValue: number;
  endValue: number;
  isHold: boolean;
  isConstant: boolean;
  hasExplicitEndJump: boolean;
  outTangent: IRBezierHandle;
  inTangent: IRBezierHandle;
}

function findEnclosingKeyframeIndex<T extends IRPropertyValue>(
  keyframes: readonly IRKeyframe<T>[],
  startFrame: number,
  endFrame: number,
): number {
  const midFrame = 0.5 * (startFrame + endFrame);

  for (let index = 0; index < keyframes.length - 1; index++) {
    if (midFrame >= keyframes[index].frame && midFrame < keyframes[index + 1].frame) {
      return index;
    }
  }

  return keyframes.length - 2;
}

/**
 * Evaluates a scalar `IRAnimatedProperty<number>` inside an elementary sub-interval `[startFrame, endFrame]`
 * at normalized `progress` in `[0, 1]`, preserving left-limits at `progress = 1` across `hold` and `endValue`.
 */
export function sampleIRScalarOnSubInterval(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  startFrame: number,
  endFrame: number,
  progress: number,
): number {
  if (property == null) {
    return defaultValue;
  }
  if (property.type === 'static') {
    return property.value;
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return defaultValue;
  }
  if (keyframes.length === 1 || endFrame <= keyframes[0].frame + 1e-6) {
    return keyframes[0].value;
  }
  const last = keyframes[keyframes.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return last.value;
  }

  const index = findEnclosingKeyframeIndex(keyframes, startFrame, endFrame);
  const current = keyframes[index];
  const next = keyframes[index + 1];

  if (current.hold === true) {
    return current.value;
  }

  const clampedProgress = Math.min(1, Math.max(0, progress));
  const frame = startFrame + (endFrame - startFrame) * clampedProgress;
  const segSpan = next.frame - current.frame;
  const globalProgress = segSpan > 1e-9
    ? Math.min(1, Math.max(0, (frame - current.frame) / segSpan))
    : 0;
  const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
  const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
  const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, globalProgress);
  const segEndValue = current.endValue ?? next.value;

  return current.value + (segEndValue - current.value) * eased;
}

/**
 * Evaluates a 2D `IRAnimatedProperty<IRVec2>` inside an elementary sub-interval `[startFrame, endFrame]`
 * at normalized `progress` in `[0, 1]`, preserving left-limits at `progress = 1`.
 */
export function sampleIRVec2OnSubInterval(
  property: IRAnimatedProperty<IRVec2> | undefined,
  defaultValue: readonly [number, number],
  startFrame: number,
  endFrame: number,
  progress: number,
): [number, number] {
  if (property == null) {
    return [defaultValue[0], defaultValue[1]];
  }
  if (property.type === 'static') {
    return [property.value[0], property.value[1]];
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return [defaultValue[0], defaultValue[1]];
  }
  if (keyframes.length === 1 || endFrame <= keyframes[0].frame + 1e-6) {
    return [keyframes[0].value[0], keyframes[0].value[1]];
  }
  const last = keyframes[keyframes.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return [last.value[0], last.value[1]];
  }

  const index = findEnclosingKeyframeIndex(keyframes, startFrame, endFrame);
  const current = keyframes[index];
  const next = keyframes[index + 1];

  if (current.hold === true) {
    return [current.value[0], current.value[1]];
  }

  const clampedProgress = Math.min(1, Math.max(0, progress));
  const frame = startFrame + (endFrame - startFrame) * clampedProgress;
  const segSpan = next.frame - current.frame;
  const globalProgress = segSpan > 1e-9
    ? Math.min(1, Math.max(0, (frame - current.frame) / segSpan))
    : 0;
  const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
  const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
  const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, globalProgress);
  const segEndValue = current.endValue ?? next.value;

  return [
    current.value[0] + (segEndValue[0] - current.value[0]) * eased,
    current.value[1] + (segEndValue[1] - current.value[1]) * eased,
  ];
}

/** Evaluates the right-limit `f(frame^+)` of a 2D `IRAnimatedProperty<IRVec2>` at `frame`. */
export function sampleIRVec2AtFrame(
  property: IRAnimatedProperty<IRVec2> | undefined,
  defaultValue: readonly [number, number],
  frame: number,
): [number, number] {
  if (property == null) {
    return [defaultValue[0], defaultValue[1]];
  }
  if (property.type === 'static') {
    return [property.value[0], property.value[1]];
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return [defaultValue[0], defaultValue[1]];
  }
  if (keyframes.length === 1 || frame <= keyframes[0].frame) {
    return [keyframes[0].value[0], keyframes[0].value[1]];
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return [last.value[0], last.value[1]];
  }

  for (let index = 0; index < keyframes.length - 1; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];

    if (frame >= current.frame && frame < next.frame) {
      if (current.hold === true) {
        return [current.value[0], current.value[1]];
      }
      const span = next.frame - current.frame;
      const progress = span > 1e-9 ? (frame - current.frame) / span : 0;
      const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
      const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
      const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, progress);
      const endVal = current.endValue ?? next.value;

      return [
        current.value[0] + (endVal[0] - current.value[0]) * eased,
        current.value[1] + (endVal[1] - current.value[1]) * eased,
      ];
    }
  }

  return [last.value[0], last.value[1]];
}

function extractScalarSubSegment(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  scaleFactor: number,
  startFrame: number,
  endFrame: number,
): ScalarSubSegment {
  const constantSegment = (rawVal: number, isHold = false): ScalarSubSegment => {
    const scaled = rawVal * scaleFactor;

    return {
      startValue: scaled,
      endValue: scaled,
      isHold,
      isConstant: true,
      hasExplicitEndJump: false,
      outTangent: DEFAULT_OUT_TANGENT,
      inTangent: DEFAULT_IN_TANGENT,
    };
  };

  if (property == null) {
    return constantSegment(defaultValue, true);
  }
  if (property.type === 'static') {
    return constantSegment(property.value, true);
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return constantSegment(defaultValue, true);
  }
  if (keyframes.length === 1 || endFrame <= keyframes[0].frame + 1e-6) {
    return constantSegment(keyframes[0].value, true);
  }
  const last = keyframes[keyframes.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return constantSegment(last.value, true);
  }

  const index = findEnclosingKeyframeIndex(keyframes, startFrame, endFrame);
  const current = keyframes[index];
  const next = keyframes[index + 1];

  if (current.hold === true) {
    return constantSegment(current.value, true);
  }

  const v0 = current.value * scaleFactor;
  const v1 = (current.endValue ?? next.value) * scaleFactor;
  const atSegmentEnd = Math.abs(endFrame - next.frame) <= 1e-6;
  const hasExplicitEndJump = atSegmentEnd &&
    current.endValue != null &&
    Math.abs((current.endValue - next.value) * scaleFactor) > 1e-6;

  if (Math.abs(v1 - v0) <= 1e-9) {
    return {
      startValue: v0,
      endValue: v0,
      isHold: false,
      isConstant: true,
      hasExplicitEndJump,
      outTangent: DEFAULT_OUT_TANGENT,
      inTangent: DEFAULT_IN_TANGENT,
    };
  }

  const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
  const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
  const segSpan = next.frame - current.frame;
  const atSegmentStart = Math.abs(startFrame - current.frame) <= 1e-6;

  if (atSegmentStart && atSegmentEnd) {
    return {
      startValue: v0,
      endValue: v1,
      isHold: false,
      isConstant: false,
      hasExplicitEndJump,
      outTangent: outHandle,
      inTangent: inHandle,
    };
  }

  const ox = clampUnit(outHandle.x);
  const ix = clampUnit(inHandle.x);
  const uInflection = computeBezierXInflectionParameter(ox, ix);
  const inflectionFrame = uInflection != null
    ? roundLottieNumber(
        current.frame +
        segSpan * (
          3 * (1 - uInflection) * (1 - uInflection) * uInflection * ox +
          3 * (1 - uInflection) * uInflection * uInflection * ix +
          uInflection * uInflection * uInflection
        ),
      )
    : undefined;
  const tau0 = Math.min(1, Math.max(0, (startFrame - current.frame) / segSpan));
  const tau1 = Math.min(1, Math.max(0, (endFrame - current.frame) / segSpan));
  const u0 = inflectionFrame != null && uInflection != null && Math.abs(startFrame - inflectionFrame) <= 1e-6
    ? uInflection
    : solveCubicBezierParameterForX(ox, ix, tau0);
  const u1 = inflectionFrame != null && uInflection != null && Math.abs(endFrame - inflectionFrame) <= 1e-6
    ? uInflection
    : solveCubicBezierParameterForX(ox, ix, tau1);

  const p0: [number, number] = [0, 0];
  const p1: [number, number] = [ox, outHandle.y];
  const p2: [number, number] = [ix, inHandle.y];
  const p3: [number, number] = [1, 1];

  // De Casteljau split at u1 -> [0, u1], then at u0 / u1 -> [u0, u1].
  const a0 = lerp2D(p0, p1, u1);
  const a1 = lerp2D(p1, p2, u1);
  const a2 = lerp2D(p2, p3, u1);
  const b0 = lerp2D(a0, a1, u1);
  const b1 = lerp2D(a1, a2, u1);
  const c0 = lerp2D(b0, b1, u1);

  const w = u1 > 1e-12 ? u0 / u1 : 0;
  const d0 = lerp2D(p0, a0, w);
  const d1 = lerp2D(a0, b0, w);
  const d2 = lerp2D(b0, c0, w);
  const e0 = lerp2D(d0, d1, w);
  const e1 = lerp2D(d1, d2, w);
  const f0 = lerp2D(e0, e1, w);

  const subStart = v0 + (v1 - v0) * f0[1];
  const subEnd = v0 + (v1 - v0) * c0[1];
  const dx = c0[0] - f0[0];
  const dy = c0[1] - f0[1];

  if (dx <= 1e-9 || Math.abs(dy) <= 1e-9) {
    return {
      startValue: subStart,
      endValue: subEnd,
      isHold: false,
      isConstant: Math.abs(subEnd - subStart) <= 1e-9,
      hasExplicitEndJump,
      outTangent: DEFAULT_OUT_TANGENT,
      inTangent: DEFAULT_IN_TANGENT,
    };
  }

  return {
    startValue: subStart,
    endValue: subEnd,
    isHold: false,
    isConstant: false,
    hasExplicitEndJump,
    outTangent: {
      x: clampUnit((e1[0] - f0[0]) / dx),
      y: roundLottieNumber((e1[1] - f0[1]) / dy),
    },
    inTangent: {
      x: clampUnit((d2[0] - f0[0]) / dx),
      y: roundLottieNumber((d2[1] - f0[1]) / dy),
    },
  };
}

/** Evaluates a scalar `IRAnimatedProperty<number>` at `frame` following IR segment rules. */
export function sampleIRScalarPropertyAtFrame(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  frame: number,
): number {
  if (property == null) {
    return defaultValue;
  }
  if (property.type === 'static') {
    return property.value;
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return defaultValue;
  }
  if (keyframes.length === 1 || frame <= keyframes[0].frame) {
    return keyframes[0].value;
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return last.value;
  }

  for (let index = 0; index < keyframes.length - 1; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];

    if (frame >= current.frame && frame < next.frame) {
      if (current.hold === true) {
        return current.value;
      }
      const span = next.frame - current.frame;
      const progress = span > 1e-9 ? (frame - current.frame) / span : 0;
      const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
      const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
      const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, progress);
      const endVal = current.endValue ?? next.value;

      return current.value + (endVal - current.value) * eased;
    }
  }

  return last.value;
}

function haveMatchingKeyframeSchedule(
  left: readonly IRKeyframe<number>[],
  right: readonly IRKeyframe<number>[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((kf, index) => {
    const other = right[index];
    const ox1 = kf.outTangent?.x ?? 0;
    const oy1 = kf.outTangent?.y ?? 0;
    const ox2 = other.outTangent?.x ?? 0;
    const oy2 = other.outTangent?.y ?? 0;
    const ix1 = kf.inTangent?.x ?? 1;
    const iy1 = kf.inTangent?.y ?? 1;
    const ix2 = other.inTangent?.x ?? 1;
    const iy2 = other.inTangent?.y ?? 1;

    return (
      Math.abs(kf.frame - other.frame) <= 1e-6 &&
      Boolean(kf.hold) === Boolean(other.hold) &&
      Math.abs(ox1 - ox2) <= 1e-6 &&
      Math.abs(oy1 - oy2) <= 1e-6 &&
      Math.abs(ix1 - ix2) <= 1e-6 &&
      Math.abs(iy1 - iy2) <= 1e-6
    );
  });
}

/** Combines two independent scalar properties (such as width/height or xRadius/yRadius) into one 2D Lottie vector. */
export function combineIRScalarPairProperty(
  first: IRAnimatedProperty<number> | undefined,
  second: IRAnimatedProperty<number> | undefined,
  defaultFirst: number,
  defaultSecond: number,
  scaleFirst: number,
  scaleSecond: number,
  meta: KeyframeConversionMeta,
): AnimatedProperty.MultiDimensional {
  const firstAnimated = first?.type === 'keyframed' && first.keyframes.length > 1;
  const secondAnimated = second?.type === 'keyframed' && second.keyframes.length > 1;

  if (!firstAnimated && !secondAnimated) {
    const v1 = sampleIRScalarPropertyAtFrame(first, defaultFirst, 0) * scaleFirst;
    const v2 = sampleIRScalarPropertyAtFrame(second, defaultSecond, 0) * scaleSecond;

    return { a: 0, k: [roundLottieNumber(v1), roundLottieNumber(v2)] };
  }

  if (firstAnimated && !secondAnimated) {
    const fixedSecond = roundLottieNumber(sampleIRScalarPropertyAtFrame(second, defaultSecond, 0) * scaleSecond);

    return {
      a: 1,
      k: buildMappedKeyframeSequence(
        first.keyframes,
        val => [roundLottieNumber(val * scaleFirst), fixedSecond],
        meta,
        { scalarHandles: false, allowSpatial: false },
      ),
    };
  }

  if (!firstAnimated && secondAnimated) {
    const fixedFirst = roundLottieNumber(sampleIRScalarPropertyAtFrame(first, defaultFirst, 0) * scaleFirst);

    return {
      a: 1,
      k: buildMappedKeyframeSequence(
        second.keyframes,
        val => [fixedFirst, roundLottieNumber(val * scaleSecond)],
        meta,
        { scalarHandles: false, allowSpatial: false },
      ),
    };
  }

  const firstKeyframes = (first as Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>).keyframes;
  const secondKeyframes = (second as Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>).keyframes;

  if (haveMatchingKeyframeSchedule(firstKeyframes, secondKeyframes)) {
    const paired: IRKeyframe<IRVec2>[] = firstKeyframes.map((kf, index) => {
      const other = secondKeyframes[index];
      const hasEndValue = kf.endValue != null || other.endValue != null;

      return {
        frame: kf.frame,
        value: [kf.value * scaleFirst, other.value * scaleSecond],
        ...(kf.hold === true && { hold: true }),
        ...(kf.outTangent != null && { outTangent: kf.outTangent }),
        ...(kf.inTangent != null && { inTangent: kf.inTangent }),
        ...(hasEndValue && {
          endValue: [
            (kf.endValue ?? firstKeyframes[index + 1]?.value ?? kf.value) * scaleFirst,
            (other.endValue ?? secondKeyframes[index + 1]?.value ?? other.value) * scaleSecond,
          ] as IRVec2,
        }),
      };
    });

    return {
      a: 1,
      k: buildMappedKeyframeSequence(
        paired,
        vec => [roundLottieNumber(vec[0]), roundLottieNumber(vec[1])],
        meta,
        { scalarHandles: false, allowSpatial: false },
      ),
    };
  }

  const sortedFrames = collectMonotonicScalarSplitFrames(first, second);
  const segCount = sortedFrames.length - 1;
  const seg1List: ScalarSubSegment[] = [];
  const seg2List: ScalarSubSegment[] = [];

  for (let index = 0; index < segCount; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];

    seg1List.push(extractScalarSubSegment(first, defaultFirst, scaleFirst, t0, t1));
    seg2List.push(extractScalarSubSegment(second, defaultSecond, scaleSecond, t0, t1));
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];
  const scalarEquals = (left: number, right: number): boolean => Math.abs(left - right) <= 1e-6;
  const lastJump1 = hasPropertyDiscontinuityAtFrame(first, lastFrame, scalarEquals);
  const lastJump2 = hasPropertyDiscontinuityAtFrame(second, lastFrame, scalarEquals);
  const finalVec: [number, number] = [
    lastJump1.jumped
      ? roundLottieNumber(sampleIRScalarPropertyAtFrame(first, defaultFirst, lastFrame) * scaleFirst)
      : roundLottieNumber(seg1List[segCount - 1].endValue),
    lastJump2.jumped
      ? roundLottieNumber(sampleIRScalarPropertyAtFrame(second, defaultSecond, lastFrame) * scaleSecond)
      : roundLottieNumber(seg2List[segCount - 1].endValue),
  ];

  const result: AnimatedProperty.Keyframe[] = [];
  let reportedDiscontinuity = false;

  for (let index = 0; index < segCount; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];
    const seg1 = seg1List[index];
    const seg2 = seg2List[index];
    const startVec: [number, number] = [
      roundLottieNumber(seg1.startValue),
      roundLottieNumber(seg2.startValue),
    ];
    const endVec: [number, number] = [
      roundLottieNumber(seg1.endValue),
      roundLottieNumber(seg2.endValue),
    ];
    const jump1 = hasPropertyDiscontinuityAtFrame(first, t1, scalarEquals);
    const jump2 = hasPropertyDiscontinuityAtFrame(second, t1, scalarEquals);
    const nextStartVec: [number, number] = index + 1 < segCount
      ? [
          roundLottieNumber(seg1List[index + 1].startValue),
          roundLottieNumber(seg2List[index + 1].startValue),
        ]
      : finalVec;

    if (seg1.isConstant && seg2.isConstant && areArraysEqual(startVec, endVec)) {
      result.push({ t: t0, s: startVec, h: 1 });
      if ((jump1.explicitEndJump || jump2.explicitEndJump) && !reportedDiscontinuity) {
        reportedDiscontinuity = true;
        meta.diagnostics.push(createIRToLottieDiagnostic({
          code: 'discontinuous-keyframe-approximated',
          path: meta.path,
          sourceId: meta.sourceId,
          feature: 'keyframe-endValue',
          message: 'Discontinuous keyframe endValue was exported using a pre-boundary hold step.',
        }));
      }
      continue;
    }

    const ox1 = clampUnit(seg1.outTangent.x);
    const oy1 = roundLottieNumber(seg1.outTangent.y);
    const ix1 = clampUnit(seg1.inTangent.x);
    const iy1 = roundLottieNumber(seg1.inTangent.y);
    const ox2 = clampUnit(seg2.outTangent.x);
    const oy2 = roundLottieNumber(seg2.outTangent.y);
    const ix2 = clampUnit(seg2.inTangent.x);
    const iy2 = roundLottieNumber(seg2.inTangent.y);
    const sameHandles =
      Math.abs(ox1 - ox2) <= 1e-6 &&
      Math.abs(oy1 - oy2) <= 1e-6 &&
      Math.abs(ix1 - ix2) <= 1e-6 &&
      Math.abs(iy1 - iy2) <= 1e-6;

    result.push({
      t: t0,
      s: startVec,
      o: sameHandles ? { x: [ox1], y: [oy1] } : { x: [ox1, ox2], y: [oy1, oy2] },
      i: sameHandles ? { x: [ix1], y: [iy1] } : { x: [ix1, ix2], y: [iy1, iy2] },
    });

    if ((jump1.jumped || jump2.jumped) && !areArraysEqual(endVec, nextStartVec)) {
      const span = t1 - t0;
      const epsilon = Math.min(1e-3, span * 1e-4);
      const stepFrame = roundLottieNumber(t1 - epsilon, 6);

      if (stepFrame > t0 && stepFrame < t1) {
        result.push({ t: stepFrame, s: endVec, h: 1 });
        if ((jump1.explicitEndJump || jump2.explicitEndJump) && !reportedDiscontinuity) {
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

  result.push({ t: lastFrame, s: finalVec });

  return { a: 1, k: result };
}

export interface CustomPathTopologyEpoch {
  customPaths: IRAnimatedProperty<IRBezierPath[]>;
  subpathCount: number;
  startFrame?: number;
  endFrame?: number;
}

function getCustomPathsTopologySignature(paths: readonly IRBezierPath[]): string {
  return paths.map(path => `${path.points.length}:${path.closed ? 1 : 0}`).join('|');
}

function stripEndValueFromKeyframe(keyframe: IRKeyframe<IRBezierPath[]>): IRKeyframe<IRBezierPath[]> {
  const { endValue: _omitted, ...rest } = keyframe;

  return rest;
}

/**
 * Splits `customPaths` at topology changes (`hold` or `endValue -> next.value` jumps where subpath count,
 * vertex count, or `closed` flag changes) into constant-topology epochs safe for `lottie-web` playback.
 */
export function splitCustomPathsIntoTopologyEpochs(
  property: IRAnimatedProperty<IRBezierPath[]>,
): CustomPathTopologyEpoch[] {
  if (property.type === 'static') {
    return [{ customPaths: property, subpathCount: property.value.length }];
  }
  if (property.keyframes.length <= 1) {
    const initial = property.keyframes[0]?.value ?? [];

    return [{ customPaths: { type: 'static', value: initial }, subpathCount: initial.length }];
  }

  const keyframes = property.keyframes;
  const epochs: CustomPathTopologyEpoch[] = [];
  let epochKeyframes: IRKeyframe<IRBezierPath[]>[] = [];
  let epochStartFrame: number | undefined;

  for (let index = 0; index < keyframes.length - 1; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];
    const preBoundaryPaths = current.hold === true ? current.value : (current.endValue ?? next.value);
    const topologyChanged =
      getCustomPathsTopologySignature(preBoundaryPaths) !== getCustomPathsTopologySignature(next.value);

    if (!topologyChanged) {
      epochKeyframes.push(current);
      continue;
    }

    const splitFrame = roundLottieNumber(next.frame);

    if (current.hold === true) {
      epochKeyframes.push({
        frame: current.frame,
        value: current.value,
        ...(current.inTangent != null && { inTangent: current.inTangent }),
      });
    } else {
      epochKeyframes.push(stripEndValueFromKeyframe(current));
      epochKeyframes.push({
        frame: next.frame,
        value: preBoundaryPaths,
        ...(next.inTangent != null && { inTangent: next.inTangent }),
      });
    }

    const subpathCount = epochKeyframes[0]?.value.length ?? 0;

    epochs.push({
      customPaths: epochKeyframes.length === 1
        ? { type: 'static', value: epochKeyframes[0].value }
        : { type: 'keyframed', keyframes: epochKeyframes },
      subpathCount,
      ...(epochStartFrame != null && { startFrame: epochStartFrame }),
      endFrame: splitFrame,
    });

    epochKeyframes = [];
    epochStartFrame = splitFrame;
  }

  const finalKeyframe = keyframes[keyframes.length - 1];

  epochKeyframes.push(finalKeyframe);
  const finalSubpathCount = epochKeyframes[0]?.value.length ?? 0;

  epochs.push({
    customPaths: epochKeyframes.length === 1
      ? { type: 'static', value: epochKeyframes[0].value }
      : { type: 'keyframed', keyframes: epochKeyframes },
    subpathCount: finalSubpathCount,
    ...(epochStartFrame != null && { startFrame: epochStartFrame }),
  });

  return epochs;
}

/** Builds a `0..100` hold-keyframed opacity property active exclusively inside `[startFrame, endFrame)`. */
export function buildEpochVisibilityOpacity(
  startFrame?: number,
  endFrame?: number,
): AnimatedProperty.Value {
  if (startFrame == null && endFrame == null) {
    return { a: 0, k: 100 };
  }

  if (startFrame == null && endFrame != null) {
    const preFrame = roundLottieNumber(Math.min(0, endFrame) - 1);

    return {
      a: 1,
      k: [
        { t: preFrame, s: [100], h: 1 },
        { t: endFrame, s: [0] },
      ],
    };
  }

  if (startFrame != null && endFrame != null) {
    const preFrame = roundLottieNumber(Math.min(0, startFrame) - 1);

    return {
      a: 1,
      k: [
        { t: preFrame, s: [0], h: 1 },
        { t: startFrame, s: [100], h: 1 },
        { t: endFrame, s: [0] },
      ],
    };
  }

  const definedStart = startFrame as number;
  const preFrame = roundLottieNumber(Math.min(0, definedStart) - 1);

  return {
    a: 1,
    k: [
      { t: preFrame, s: [0], h: 1 },
      { t: definedStart, s: [100] },
    ],
  };
}

const DEGENERATE_BEZIER: Helpers.Bezier = {
  c: false,
  v: [[0, 0]],
  i: [[0, 0]],
  o: [[0, 0]],
};

export function mapIRBezierPathToLottie(path: IRBezierPath | undefined): Helpers.Bezier {
  if (path == null || path.points.length === 0) {
    return DEGENERATE_BEZIER;
  }

  return {
    c: path.closed,
    v: path.points.map(pt => [roundLottieNumber(pt.x), roundLottieNumber(pt.y)]),
    i: path.inTangents.map(pt => [roundLottieNumber(pt.x), roundLottieNumber(pt.y)]),
    o: path.outTangents.map(pt => [roundLottieNumber(pt.x), roundLottieNumber(pt.y)]),
  };
}

function areLottieBeziersEqual(left: Helpers.Bezier, right: Helpers.Bezier): boolean {
  if (left.c !== right.c || left.v.length !== right.v.length) {
    return false;
  }

  for (let index = 0; index < left.v.length; index++) {
    if (
      !areArraysEqual(left.v[index], right.v[index]) ||
      !areArraysEqual(left.i[index] ?? [0, 0], right.i[index] ?? [0, 0]) ||
      !areArraysEqual(left.o[index] ?? [0, 0], right.o[index] ?? [0, 0])
    ) {
      return false;
    }
  }

  return true;
}

/** Converts one subpath index across an `IRAnimatedProperty<IRBezierPath[]>` into a Lottie `AnimatedProperty.Shape`. */
export function convertIRBezierSubpathProperty(
  property: IRAnimatedProperty<IRBezierPath[]>,
  subpathIndex: number,
  meta: KeyframeConversionMeta,
): AnimatedProperty.Shape {
  if (property.type === 'static') {
    return { a: 0, k: mapIRBezierPathToLottie(property.value[subpathIndex]) };
  }
  if (property.keyframes.length <= 1) {
    return { a: 0, k: mapIRBezierPathToLottie(property.keyframes[0]?.value[subpathIndex]) };
  }

  const keyframes = property.keyframes;
  const result: AnimatedProperty.ShapeKeyframe[] = [];
  let reportedDiscontinuity = false;

  for (let index = 0; index < keyframes.length; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];
    const startBezier = mapIRBezierPathToLottie(current.value[subpathIndex]);
    const frame = roundLottieNumber(current.frame);

    if (next == null) {
      result.push({ t: frame, s: [startBezier] });
      continue;
    }
    if (current.hold === true) {
      result.push({ t: frame, s: [startBezier], h: 1 });
      continue;
    }

    const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
    const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;

    // lottie-web's ShapePropertyFactory passes o.x, o.y, i.x, i.y directly to BezierFactory as numbers.
    result.push({
      t: frame,
      s: [startBezier],
      o: { x: clampUnit(outHandle.x), y: roundLottieNumber(outHandle.y) },
      i: { x: clampUnit(inHandle.x), y: roundLottieNumber(inHandle.y) },
    });

    const nextFrame = roundLottieNumber(next.frame);
    const nextStartBezier = mapIRBezierPathToLottie(next.value[subpathIndex]);
    const explicitEndBezier = current.endValue != null
      ? mapIRBezierPathToLottie(current.endValue[subpathIndex])
      : undefined;

    if (explicitEndBezier != null && !areLottieBeziersEqual(explicitEndBezier, nextStartBezier)) {
      const span = nextFrame - frame;
      const epsilon = Math.min(1e-3, span * 1e-4);
      const stepFrame = roundLottieNumber(nextFrame - epsilon, 6);

      if (stepFrame > frame && stepFrame < nextFrame) {
        result.push({ t: stepFrame, s: [explicitEndBezier], h: 1 });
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

  return { a: 1, k: result };
}
