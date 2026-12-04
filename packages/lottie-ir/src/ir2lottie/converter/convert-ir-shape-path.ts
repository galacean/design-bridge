import type {
  IRAnimatedProperty, IRBezierHandle, IRBezierPath, IRKeyframe,
} from '@galacean/animation-ir';
import type { AnimatedProperty, Helpers } from '@lottie-animation-community/lottie-types';
import {
  appendPreBoundaryHoldStep, clampUnit, roundLottieNumber, type KeyframeConversionMeta,
} from './convert-ir-keyframe';

const DEFAULT_OUT_TANGENT: IRBezierHandle = { x: 0, y: 0 };
const DEFAULT_IN_TANGENT: IRBezierHandle = { x: 1, y: 1 };

function createDegenerateBezier(): Helpers.Bezier {
  return {
    c: false,
    v: [[0, 0]],
    i: [[0, 0]],
    o: [[0, 0]],
  };
}

export interface CustomPathTopologyEpoch {
  customPaths: IRAnimatedProperty<IRBezierPath[]>;
  subpathCount: number;
  startFrame?: number;
  endFrame?: number;
}

function areCoordsEqual(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((entry, index) => Math.abs(entry - right[index]) <= 1e-6);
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

export function mapIRBezierPathToLottie(path: IRBezierPath | undefined): Helpers.Bezier {
  if (path == null || path.points.length === 0) {
    return createDegenerateBezier();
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
      !areCoordsEqual(left.v[index], right.v[index]) ||
      !areCoordsEqual(left.i[index] ?? [0, 0], right.i[index] ?? [0, 0]) ||
      !areCoordsEqual(left.o[index] ?? [0, 0], right.o[index] ?? [0, 0])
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
      reportedDiscontinuity = appendPreBoundaryHoldStep({
        keyframes: result,
        startFrame: frame,
        endFrame: nextFrame,
        buildHoldKeyframe: stepFrame => ({ t: stepFrame, s: [explicitEndBezier], h: 1 as const }),
        shouldReportDiagnostic: true,
        alreadyReported: reportedDiscontinuity,
        meta,
      });
    }
  }

  return { a: 1, k: result };
}
