import {
  IRTrimPathMode,
  type IRAnimatedProperty, type IRKeyframe, type IRShapeTrimPath,
} from '@galacean/animation-ir';
import { clampUnit } from '../../common/bezier-math';
import {
  areBezierHandlesMatching,
  collectSortedKeyframeFrames,
  findEnclosingKeyframeIndex,
  findInteriorSpanRoots,
  isPropertyHoldOnSubInterval,
  sampleIRScalarAtFrame,
  sampleIRScalarOnSubInterval,
} from '../../common/ir-property-sampling';
import {
  buildScalarPropertyFromTimeline,
  collectMatrixLinearProperties,
  evaluateGroupMatrixAtFrame,
  evaluateGroupMatrixOnSubInterval,
  type GroupTransformMatrix,
} from './compose-lottie-shape-transform';
import {
  IDENTITY_TRIM_END,
  IDENTITY_TRIM_OFFSET,
  IDENTITY_TRIM_START,
  measureContour,
  type SubpathWithGroupMatrix,
} from './trim-lottie-bezier-paths';

function measureConformalScale(mat: readonly [number, number, number, number, number, number]): number | undefined {
  const [a, b, c, d] = mat;
  const col0Sq = a * a + b * b;
  const col1Sq = c * c + d * d;
  const dot = a * c + b * d;
  const refMag = Math.max(1, col0Sq, col1Sq);

  if (col0Sq <= 1e-12 || Math.abs(col0Sq - col1Sq) > 1e-5 * refMag || Math.abs(dot) > 1e-5 * refMag) {
    return undefined;
  }

  return Math.sqrt(col0Sq);
}

/**
 * Checks whether `prop` is identically constant across the ENTIRE original keyframe segment covering `[t0, t1]`.
 * Checking the enclosing segment's own endpoints avoids false positives from cubic overshoot returning to the start value.
 */
function isScalarIdenticallyConstantOnSpan(prop: IRAnimatedProperty<number>, t0: number, t1: number): boolean {
  if (isPropertyHoldOnSubInterval(prop, t0, t1)) {
    return true;
  }
  if (prop.type === 'static' || prop.keyframes.length < 2) {
    return true;
  }
  const idx = findEnclosingKeyframeIndex(prop.keyframes, t0, t1);
  const cur = prop.keyframes[idx];
  const next = prop.keyframes[idx + 1];

  return Math.abs((cur.endValue ?? next.value) - cur.value) <= 1e-6;
}

function isScalarZeroOnSpan(prop: IRAnimatedProperty<number>, t0: number, t1: number): boolean {
  return isScalarIdenticallyConstantOnSpan(prop, t0, t1) && Math.abs(sampleIRScalarOnSubInterval(prop, 0, t0, t1, 0)) <= 1e-6;
}

function isCubicHandleWithinUnitY(cur: IRKeyframe<number>, next: IRKeyframe<number>): boolean {
  const oy = cur.outTangent?.y ?? 0;
  const iy = next.inTangent?.y ?? 1;

  return oy >= -1e-6 && oy <= 1 + 1e-6 && iy >= -1e-6 && iy <= 1 + 1e-6;
}

/**
 * Sound sufficient proof that `propA(t) === sign * propB(t)` and non-zero for ALL `t` in `[t0, t1]`.
 * Uses exact segment schedule matching + convex-hull monotonicity (`outTangent.y, inTangent.y in [0, 1]`).
 */
function areNonZeroScalarsMatchedOnSpan(
  propA: IRAnimatedProperty<number>,
  propB: IRAnimatedProperty<number>,
  t0: number,
  t1: number,
): boolean {
  const a0 = sampleIRScalarOnSubInterval(propA, 0, t0, t1, 0);
  const a1 = sampleIRScalarOnSubInterval(propA, 0, t0, t1, 1);
  const b0 = sampleIRScalarOnSubInterval(propB, 0, t0, t1, 0);
  const b1 = sampleIRScalarOnSubInterval(propB, 0, t0, t1, 1);
  const sign = a0 * b0 >= 0 ? 1 : -1;
  const tol = 1e-5 * Math.max(1, Math.abs(a0), Math.abs(a1));

  if (
    Math.abs(a0) <= 1e-6 ||
    Math.abs(a1) <= 1e-6 ||
    a0 * a1 < 0 ||
    Math.abs(a0 - sign * b0) > tol ||
    Math.abs(a1 - sign * b1) > tol
  ) {
    return false;
  }

  const aConst = isScalarIdenticallyConstantOnSpan(propA, t0, t1);
  const bConst = isScalarIdenticallyConstantOnSpan(propB, t0, t1);

  if (aConst && bConst) {
    return true;
  }
  if (aConst !== bConst || propA.type !== 'keyframed' || propB.type !== 'keyframed') {
    return false;
  }

  const idxA = findEnclosingKeyframeIndex(propA.keyframes, t0, t1);
  const idxB = findEnclosingKeyframeIndex(propB.keyframes, t0, t1);
  const curA = propA.keyframes[idxA];
  const nextA = propA.keyframes[idxA + 1];
  const curB = propB.keyframes[idxB];
  const nextB = propB.keyframes[idxB + 1];

  if (curA.hold === true || curB.hold === true) {
    return false;
  }
  const segA0 = curA.value;
  const segA1 = curA.endValue ?? nextA.value;
  const segB0 = curB.value;
  const segB1 = curB.endValue ?? nextB.value;
  const segTol = 1e-5 * Math.max(1, Math.abs(segA0), Math.abs(segA1));

  return (
    Math.abs(curA.frame - curB.frame) <= 1e-4 &&
    Math.abs(nextA.frame - nextB.frame) <= 1e-4 &&
    areBezierHandlesMatching(curA.outTangent, curB.outTangent, 0, 1e-4) &&
    areBezierHandlesMatching(nextA.inTangent, nextB.inTangent, 1, 1e-4) &&
    Math.abs(segA0 - sign * segB0) <= segTol &&
    Math.abs(segA1 - sign * segB1) <= segTol &&
    segA0 * segA1 > 1e-12 &&
    isCubicHandleWithinUnitY(curA, nextA)
  );
}

function isMatrixLinearPartConstantOnSpan(matrix: GroupTransformMatrix, t0: number, t1: number): boolean {
  if (matrix.isStatic) {
    return true;
  }

  return matrix.steps.every(
    step =>
      isScalarIdenticallyConstantOnSpan(step.sx, t0, t1) &&
      isScalarIdenticallyConstantOnSpan(step.sy, t0, t1) &&
      isScalarIdenticallyConstantOnSpan(step.rotationDeg, t0, t1) &&
      isScalarIdenticallyConstantOnSpan(step.skewDeg, t0, t1) &&
      isScalarIdenticallyConstantOnSpan(step.skewAxisDeg, t0, t1),
  );
}

/** Sound sufficient check that `matrix` is conformal across the entire continuous interval `[t0, t1]`. */
function isMatrixProvablyConformalOnSpan(matrix: GroupTransformMatrix, t0: number, t1: number): boolean {
  if (matrix.isIdentity) {
    return true;
  }
  if (isMatrixLinearPartConstantOnSpan(matrix, t0, t1)) {
    return measureConformalScale(evaluateGroupMatrixOnSubInterval(matrix, t0, t1, 0)) != null;
  }
  if (matrix.isAxisAligned) {
    return areNonZeroScalarsMatchedOnSpan(matrix.axisScaleX, matrix.axisScaleY, t0, t1);
  }

  // Animated rotation or skew: provably conformal iff every step lies in CO(2) (zero skew + uniform non-zero scale).
  return matrix.steps.every(
    step => isScalarZeroOnSpan(step.skewDeg, t0, t1) && areNonZeroScalarsMatchedOnSpan(step.sx, step.sy, t0, t1),
  );
}

function checkPointwiseEntriesConformalAtFrame(
  entries: readonly SubpathWithGroupMatrix[],
  isSequentialMulti: boolean,
  frame: number,
): boolean {
  let referenceScale: number | undefined;

  for (const entry of entries) {
    const scale = measureConformalScale(evaluateGroupMatrixAtFrame(entry.matrix, frame));

    if (scale == null) {
      return false;
    }
    if (isSequentialMulti) {
      if (referenceScale == null) {
        referenceScale = scale;
      } else if (Math.abs(scale - referenceScale) > 1e-5 * Math.max(1, referenceScale)) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Sound sufficient check proving that deferring `trimPath` until after `entries[i].matrix` preserves
 * exact arc-length parameterization and sequential length ratios across every continuous time interval.
 * Returns `false` whenever invariance cannot be guaranteed so local-space pre-trimming is used.
 */
export function canDeferTrimPathToPostTransform(
  entries: readonly SubpathWithGroupMatrix[],
  trimPath: IRShapeTrimPath,
): boolean {
  if (entries.length === 0) {
    return true;
  }
  const isSequentialMulti = trimPath.mode === IRTrimPathMode.Sequential && entries.length > 1;
  const allShareSameMatrix = entries.every(entry => entry.matrix === entries[0].matrix);
  const linearProps = allShareSameMatrix
    ? collectMatrixLinearProperties(entries[0].matrix)
    : entries.flatMap(entry => collectMatrixLinearProperties(entry.matrix));
  const keyFrames = collectSortedKeyframeFrames(linearProps);

  if (keyFrames.length <= 1) {
    return checkPointwiseEntriesConformalAtFrame(entries, isSequentialMulti, keyFrames[0] ?? 0);
  }

  for (const frame of keyFrames) {
    if (!checkPointwiseEntriesConformalAtFrame(entries, isSequentialMulti, frame)) {
      return false;
    }
  }

  for (let spanIdx = 0; spanIdx + 1 < keyFrames.length; spanIdx++) {
    const t0 = keyFrames[spanIdx];
    const t1 = keyFrames[spanIdx + 1];

    if (allShareSameMatrix) {
      if (!isMatrixProvablyConformalOnSpan(entries[0].matrix, t0, t1)) {
        return false;
      }
      continue;
    }

    let staticReferenceScale: number | undefined;

    for (const entry of entries) {
      if (!isMatrixProvablyConformalOnSpan(entry.matrix, t0, t1)) {
        return false;
      }
      if (isSequentialMulti) {
        if (!isMatrixLinearPartConstantOnSpan(entry.matrix, t0, t1)) {
          return false;
        }
        const scale = measureConformalScale(evaluateGroupMatrixOnSubInterval(entry.matrix, t0, t1, 0));

        if (scale == null) {
          return false;
        }
        if (staticReferenceScale == null) {
          staticReferenceScale = scale;
        } else if (Math.abs(scale - staticReferenceScale) > 1e-5 * Math.max(1, staticReferenceScale)) {
          return false;
        }
      }
    }
  }

  return true;
}

/**
 * Remaps a shared `sequential` `trimPath` onto a contiguous paint-group slice `[sliceStartIdx..sliceEndIdx]`
 * of `allScopeEntries` whenever total arc-length proportions are constant, all entries are conformal with equal scale,
 * and `offset` does not wrap across the `1.0 -> 0.0` seam. Returns `undefined` when local-space pre-trimming is required.
 */
export function tryRemapSequentialTrimPathForSlice(
  allScopeEntries: readonly SubpathWithGroupMatrix[],
  trimPath: IRShapeTrimPath,
  sliceStartIdx: number,
  sliceEndIdx: number,
): { trimPath: IRShapeTrimPath | undefined } | undefined {
  if (!canDeferTrimPathToPostTransform(allScopeEntries, trimPath)) {
    return undefined;
  }
  const offsetProp = trimPath.offset ?? IDENTITY_TRIM_OFFSET;

  if (offsetProp.type !== 'static' || Math.abs(offsetProp.value % 1) > 1e-7) {
    return undefined;
  }
  for (const entry of allScopeEntries) {
    if (entry.rawPath.type !== 'static' || entry.rawPath.value.length !== 1) {
      return undefined;
    }
  }

  const lengths = allScopeEntries.map(entry =>
    entry.rawPath.type === 'static' ? measureContour(entry.rawPath.value[0]).totalLength : 0,
  );
  const totalLength = lengths.reduce((acc, len) => acc + len, 0);

  if (totalLength <= 1e-9) {
    return undefined;
  }
  let addedBefore = 0;

  for (let i = 0; i < sliceStartIdx; i++) {
    addedBefore += lengths[i];
  }
  let sliceLength = 0;

  for (let i = sliceStartIdx; i <= sliceEndIdx; i++) {
    sliceLength += lengths[i];
  }
  if (sliceLength <= 1e-9) {
    return {
      trimPath: {
        start: { type: 'static', value: 0 },
        end: { type: 'static', value: 0 },
        offset: { type: 'static', value: 0 },
        mode: IRTrimPathMode.Sequential,
      },
    };
  }

  const u0 = addedBefore / totalLength;
  const u1 = (addedBefore + sliceLength) / totalLength;
  const du = u1 - u0;
  const startProp = trimPath.start ?? IDENTITY_TRIM_START;
  const endProp = trimPath.end ?? IDENTITY_TRIM_END;

  if (startProp.type === 'static' && endProp.type === 'static') {
    const s = clampUnit(startProp.value);
    const e = clampUnit(endProp.value);
    const localStart = clampUnit((Math.min(s, e) - u0) / du);
    const localEnd = clampUnit((Math.max(s, e) - u0) / du);

    if (localStart <= 1e-9 && localEnd >= 1 - 1e-9) {
      return { trimPath: undefined };
    }

    return {
      trimPath: {
        start: { type: 'static', value: localStart },
        end: { type: 'static', value: localEnd },
        offset: { type: 'static', value: 0 },
        mode: IRTrimPathMode.Sequential,
      },
    };
  }

  const frames = collectSortedKeyframeFrames([startProp, endProp]);

  if (frames.length < 2) {
    return undefined;
  }

  const evalGStartSpan = (t0: number, t1: number, tau: number): number =>
    Math.min(
      clampUnit(sampleIRScalarOnSubInterval(startProp, 0, t0, t1, tau)),
      clampUnit(sampleIRScalarOnSubInterval(endProp, 1, t0, t1, tau)),
    );
  const evalGEndSpan = (t0: number, t1: number, tau: number): number =>
    Math.max(
      clampUnit(sampleIRScalarOnSubInterval(startProp, 0, t0, t1, tau)),
      clampUnit(sampleIRScalarOnSubInterval(endProp, 1, t0, t1, tau)),
    );
  const collectKinkTaus = (
    evalGSpan: (t0: number, t1: number, tau: number) => number,
    t0: number,
    t1: number,
  ): number[] => [
    ...findInteriorSpanRoots(
      tau =>
        sampleIRScalarOnSubInterval(startProp, 0, t0, t1, tau) -
        sampleIRScalarOnSubInterval(endProp, 1, t0, t1, tau),
    ),
    ...findInteriorSpanRoots(tau => evalGSpan(t0, t1, tau) - u0),
    ...findInteriorSpanRoots(tau => evalGSpan(t0, t1, tau) - u1),
  ];
  const isHoldOnSpan = (t0: number, t1: number): boolean =>
    isPropertyHoldOnSubInterval(startProp, t0, t1) && isPropertyHoldOnSubInterval(endProp, t0, t1);
  const localStartProp = buildScalarPropertyFromTimeline(
    frames,
    isHoldOnSpan,
    (t0, t1, tau) => clampUnit((evalGStartSpan(t0, t1, tau) - u0) / du),
    frame => {
      const gStart = Math.min(
        clampUnit(sampleIRScalarAtFrame(startProp, 0, frame)),
        clampUnit(sampleIRScalarAtFrame(endProp, 1, frame)),
      );

      return clampUnit((gStart - u0) / du);
    },
    { tolerance: 1e-4, collectSpanKinkTaus: (t0, t1) => collectKinkTaus(evalGStartSpan, t0, t1) },
  );
  const localEndProp = buildScalarPropertyFromTimeline(
    frames,
    isHoldOnSpan,
    (t0, t1, tau) => clampUnit((evalGEndSpan(t0, t1, tau) - u0) / du),
    frame => {
      const gEnd = Math.max(
        clampUnit(sampleIRScalarAtFrame(startProp, 0, frame)),
        clampUnit(sampleIRScalarAtFrame(endProp, 1, frame)),
      );

      return clampUnit((gEnd - u0) / du);
    },
    { tolerance: 1e-4, collectSpanKinkTaus: (t0, t1) => collectKinkTaus(evalGEndSpan, t0, t1) },
  );

  if (
    localStartProp.type === 'static' &&
    localEndProp.type === 'static' &&
    localStartProp.value <= 1e-9 &&
    localEndProp.value >= 1 - 1e-9
  ) {
    return { trimPath: undefined };
  }

  return {
    trimPath: {
      start: localStartProp,
      end: localEndProp,
      offset: { type: 'static', value: 0 },
      mode: IRTrimPathMode.Sequential,
    },
  };
}
