import { roundLottieNumber } from '../../common/bezier-math';
import { normalizeJSONValue } from '../../common/json-normalization';
import type { LottieRawPropertyEvaluator } from './lottie-property-evaluator';

export interface BakeExpressionOptions {
  rawProperty: Record<string, unknown>;
  rawEvaluator: LottieRawPropertyEvaluator;
  evalAtFrame: (frame: number) => number | number[];
  startFrame: number;
  endFrame: number;
  baseTolerance: number;
}

interface SamplePoint {
  frame: number;
  value: number[];
}

interface ContinuousPiece {
  points: SamplePoint[];
  /** Left-limit at the end of this piece when followed by a jump discontinuity. */
  jumpEndValue?: number[];
}

interface BakedKeyframe {
  t: number;
  s: number[];
  e?: number[];
  h?: number;
}

const MAX_BASE_STEPS = 2000;
const MAX_REFINE_DEPTH = 6;
const DISCONTINUITY_FRAME_EPS = 1e-3;

function normalizeToVector(
  value: number | number[],
  targetDims: number,
  fallbackRaw: number | number[],
): number[] {
  if (typeof value === 'number') {
    return [value];
  }
  if (value.length === targetDims) {
    return value.slice();
  }
  const fallbackArr = Array.isArray(fallbackRaw) ? fallbackRaw : [fallbackRaw];
  const out: number[] = [];

  for (let i = 0; i < targetDims; i++) {
    out.push(value[i] ?? fallbackArr[i] ?? 0);
  }

  return out;
}

function maxCoordDistance(a: readonly number[], b: readonly number[]): number {
  let maxDist = 0;
  const len = Math.max(a.length, b.length);

  for (let i = 0; i < len; i++) {
    maxDist = Math.max(maxDist, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  }

  return maxDist;
}

function roundVector(vec: readonly number[]): number[] {
  return vec.map(val => roundLottieNumber(val));
}

function cloneRawWithoutExpression(rawProperty: Record<string, unknown>): Record<string, unknown> {
  const cloned = normalizeJSONValue(rawProperty);

  delete cloned['x'];

  return cloned;
}

function buildBaseFrameGrid(
  startFrame: number,
  endFrame: number,
  rawKeyframeFrames: readonly number[],
): number[] {
  const span = Math.max(0, endFrame - startFrame);
  const step = span > MAX_BASE_STEPS ? span / MAX_BASE_STEPS : 1;
  const raw: number[] = [startFrame, endFrame];

  if (step === 1) {
    const firstInt = Math.ceil(startFrame);
    const lastInt = Math.floor(endFrame);

    for (let f = firstInt; f <= lastInt; f++) {
      raw.push(f);
    }
  } else {
    for (let i = 1; i < MAX_BASE_STEPS; i++) {
      raw.push(startFrame + i * step);
    }
  }

  for (const kfFrame of rawKeyframeFrames) {
    if (kfFrame > startFrame + 1e-6 && kfFrame < endFrame - 1e-6) {
      raw.push(kfFrame);
    }
  }

  raw.sort((a, b) => a - b);

  const unique: number[] = [];

  for (const f of raw) {
    if (unique.length === 0 || f - unique[unique.length - 1] > 1e-5) {
      unique.push(f);
    }
  }

  return unique;
}

function rdpSimplify(points: readonly SamplePoint[], tolerance: number): SamplePoint[] {
  if (points.length <= 2) {
    return points.slice();
  }

  const kept = new Uint8Array(points.length);

  kept[0] = 1;
  kept[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;

    if (endIdx - startIdx <= 1) {
      continue;
    }
    const p0 = points[startIdx];
    const p1 = points[endIdx];
    const span = p1.frame - p0.frame;
    let worstIdx = -1;
    let worstErr = tolerance;

    for (let i = startIdx + 1; i < endIdx; i++) {
      const pt = points[i];
      const ratio = span > 1e-9 ? (pt.frame - p0.frame) / span : 0;
      let err = 0;

      for (let d = 0; d < p0.value.length; d++) {
        const expected = p0.value[d] + (p1.value[d] - p0.value[d]) * ratio;

        err = Math.max(err, Math.abs(pt.value[d] - expected));
      }
      if (err > worstErr) {
        worstErr = err;
        worstIdx = i;
      }
    }

    if (worstIdx !== -1) {
      kept[worstIdx] = 1;
      stack.push([startIdx, worstIdx], [worstIdx, endIdx]);
    }
  }

  const result: SamplePoint[] = [];

  for (let i = 0; i < points.length; i++) {
    if (kept[i] === 1) {
      result.push(points[i]);
    }
  }

  return result;
}

/**
 * Bakes an evaluated Lottie expression over `[startFrame, endFrame]` into a standard
 * static or keyframed Lottie property without `x`, preserving sharp discontinuities and
 * collapsing redundant collinear segments.
 */
export function bakeExpressionProperty(options: BakeExpressionOptions): Record<string, unknown> {
  const { rawProperty, rawEvaluator, evalAtFrame, startFrame, endFrame, baseTolerance } = options;
  const targetDims = rawEvaluator.kind === 'scalar' ? 1 : rawEvaluator.dimensions;

  // Cache `evalVec` by exact frame to avoid re-evaluating identical sample frames during probes/refinement.
  const evalCache = new Map<number, number[]>();
  const evalVec = (frame: number): number[] => {
    const cached = evalCache.get(frame);

    if (cached != null) {
      return cached;
    }
    const rawFallback = rawEvaluator.evaluateAtFrame(frame);
    const computed = normalizeToVector(evalAtFrame(frame), targetDims, rawFallback);

    evalCache.set(frame, computed);

    return computed;
  };

  if (endFrame <= startFrame + 1e-6) {
    const single = evalVec(startFrame);

    return buildStaticProperty(rawProperty, rawEvaluator.kind === 'scalar', single);
  }

  const baseFrames = buildBaseFrameGrid(startFrame, endFrame, rawEvaluator.getKeyframeFrames());
  const baseValues: number[][] = baseFrames.map(frame => evalVec(frame));
  const probeValues: number[][] = [];

  // Probe one interior point per base interval (offset 0.37 avoids integer-frame sine aliasing).
  let isConstant = true;
  let matchesRaw = true;
  const valueMin = baseValues[0].slice();
  const valueMax = baseValues[0].slice();

  const updateBounds = (vec: readonly number[]): void => {
    for (let d = 0; d < vec.length; d++) {
      if (vec[d] < valueMin[d]) {
        valueMin[d] = vec[d];
      }
      if (vec[d] > valueMax[d]) {
        valueMax[d] = vec[d];
      }
    }
  };

  for (let i = 0; i < baseFrames.length; i++) {
    const frame = baseFrames[i];
    const val = baseValues[i];

    updateBounds(val);
    if (isConstant && maxCoordDistance(val, baseValues[0]) > 1e-5) {
      isConstant = false;
    }
    if (matchesRaw) {
      const rawVec = normalizeToVector(rawEvaluator.evaluateAtFrame(frame), targetDims, val);

      if (maxCoordDistance(val, rawVec) > 1e-4) {
        matchesRaw = false;
      }
    }
    if (i + 1 < baseFrames.length) {
      const probeFrame = frame + (baseFrames[i + 1] - frame) * 0.37;
      const probeVal = evalVec(probeFrame);

      probeValues.push(probeVal);
      updateBounds(probeVal);
      if (isConstant && maxCoordDistance(probeVal, baseValues[0]) > 1e-5) {
        isConstant = false;
      }
      if (matchesRaw) {
        const rawProbe = normalizeToVector(rawEvaluator.evaluateAtFrame(probeFrame), targetDims, probeVal);

        if (maxCoordDistance(probeVal, rawProbe) > 1e-4) {
          matchesRaw = false;
        }
      }
    }
  }

  if (matchesRaw) {
    return cloneRawWithoutExpression(rawProperty);
  }
  if (isConstant) {
    return buildStaticProperty(rawProperty, rawEvaluator.kind === 'scalar', baseValues[0]);
  }

  let maxSpan = 0;

  for (let d = 0; d < valueMin.length; d++) {
    maxSpan = Math.max(maxSpan, valueMax[d] - valueMin[d]);
  }
  const tolerance = Math.min(baseTolerance, Math.max(1e-4, maxSpan * 0.01));
  const jumpThreshold = Math.max(tolerance * 2, 1e-3);

  // Build continuous pieces separated by jump discontinuities detected at grid boundaries or via bisection.
  const pieces: ContinuousPiece[] = [];
  let currentPoints: SamplePoint[] = [];

  const flushJump = (jumpFrame: number, leftVal: number[], rightVal: number[]): void => {
    if (currentPoints.length === 0) {
      currentPoints.push({ frame: jumpFrame, value: rightVal });

      return;
    }
    const lastPt = currentPoints[currentPoints.length - 1];

    if (jumpFrame - lastPt.frame > 1e-5) {
      currentPoints.push({ frame: jumpFrame, value: leftVal });
    } else {
      currentPoints[currentPoints.length - 1] = { frame: jumpFrame, value: leftVal };
    }
    pieces.push({ points: currentPoints, jumpEndValue: leftVal });
    currentPoints = [{ frame: jumpFrame, value: rightVal }];
  };

  const refineSegment = (
    ta: number,
    va: number[],
    tb: number,
    vb: number[],
    depth: number,
  ): void => {
    const span = tb - ta;

    if (span <= DISCONTINUITY_FRAME_EPS) {
      if (maxCoordDistance(va, vb) > jumpThreshold) {
        flushJump(roundLottieNumber(0.5 * (ta + tb)), va, vb);
      }

      return;
    }
    if (depth >= MAX_REFINE_DEPTH) {
      return;
    }

    let needsSplit = false;

    for (const ratio of [0.25, 0.5, 0.75]) {
      const sampleFrame = ta + span * ratio;
      const actual = evalVec(sampleFrame);

      for (let d = 0; d < va.length; d++) {
        const linear = va[d] + (vb[d] - va[d]) * ratio;

        if (Math.abs(actual[d] - linear) > tolerance) {
          needsSplit = true;

          break;
        }
      }
      if (needsSplit) {
        break;
      }
    }

    if (!needsSplit) {
      return;
    }

    const midFrame = 0.5 * (ta + tb);
    const midVal = evalVec(midFrame);

    if (depth >= 2 || span <= 0.25) {
      const localEps = Math.min(1e-4, span * 0.01);
      const midLeft = evalVec(midFrame - localEps);
      const midRight = evalVec(midFrame + localEps);

      if (maxCoordDistance(midLeft, midRight) > jumpThreshold) {
        refineSegment(ta, va, midFrame, midLeft, depth + 1);
        flushJump(roundLottieNumber(midFrame), midLeft, midRight);
        refineSegment(midFrame, midRight, tb, vb, depth + 1);

        return;
      }
    }

    refineSegment(ta, va, midFrame, midVal, depth + 1);
    currentPoints.push({ frame: midFrame, value: midVal });
    refineSegment(midFrame, midVal, tb, vb, depth + 1);
  };

  for (let i = 0; i < baseFrames.length - 1; i++) {
    const ta = baseFrames[i];
    const tb = baseFrames[i + 1];
    const span = tb - ta;
    const va = baseValues[i];
    const vb = baseValues[i + 1];
    const probeVal = probeValues[i];

    // Fast path: if the 0.37 interior probe matches linear interpolation within tolerance, no jump or curve split needed.
    let probeErr = 0;

    for (let d = 0; d < va.length; d++) {
      probeErr = Math.max(probeErr, Math.abs(probeVal[d] - (va[d] + (vb[d] - va[d]) * 0.37)));
    }

    if (probeErr <= tolerance) {
      if (i === 0) {
        currentPoints.push({ frame: ta, value: va });
      }
      currentPoints.push({ frame: tb, value: vb });
      continue;
    }

    const eps = Math.min(1e-4, span * 0.01);

    if (i === 0) {
      const rightStart = evalVec(ta + eps);

      if (maxCoordDistance(va, rightStart) > jumpThreshold) {
        currentPoints.push({ frame: ta, value: rightStart });
      } else {
        currentPoints.push({ frame: ta, value: va });
      }
    } else {
      const rightStart = evalVec(ta + eps);

      if (maxCoordDistance(currentPoints[currentPoints.length - 1].value, rightStart) > jumpThreshold) {
        flushJump(ta, currentPoints[currentPoints.length - 1].value, rightStart);
      }
    }

    const leftEnd = evalVec(tb - eps);

    refineSegment(ta, currentPoints[currentPoints.length - 1].value, tb, leftEnd, 0);

    if (i + 1 < baseFrames.length - 1) {
      const nextSpan = baseFrames[i + 2] - tb;
      const nextEps = Math.min(1e-4, nextSpan * 0.01);
      const rightNext = evalVec(tb + nextEps);

      if (maxCoordDistance(leftEnd, rightNext) > jumpThreshold) {
        flushJump(tb, leftEnd, rightNext);
      } else {
        currentPoints.push({ frame: tb, value: vb });
      }
    } else if (maxCoordDistance(leftEnd, vb) > jumpThreshold) {
      currentPoints.push({ frame: tb, value: leftEnd });
    } else {
      currentPoints.push({ frame: tb, value: vb });
    }
  }

  if (currentPoints.length > 0) {
    pieces.push({ points: currentPoints });
  }

  // Simplify each continuous piece and assemble standard Lottie keyframes.
  const keyframes: BakedKeyframe[] = [];

  for (let pieceIdx = 0; pieceIdx < pieces.length; pieceIdx++) {
    const piece = pieces[pieceIdx];
    const simplified = rdpSimplify(piece.points, tolerance);
    const hasTrailingJump = piece.jumpEndValue != null && pieceIdx + 1 < pieces.length;

    for (let j = 0; j < simplified.length; j++) {
      const pt = simplified[j];
      const nextPt = simplified[j + 1];

      // At a jump boundary, the last point of the current piece becomes `e` on the preceding keyframe
      // (or a hold keyframe when flat), while the next piece starts at the exact same `t` with `s = rightVal`.
      if (hasTrailingJump && nextPt == null) {
        break;
      }

      const roundedT = roundLottieNumber(pt.frame);
      const roundedS = roundVector(pt.value);
      const isLastBeforeJump = hasTrailingJump && j === simplified.length - 2;

      if (isLastBeforeJump && nextPt != null) {
        const roundedEnd = roundVector(piece.jumpEndValue!);
        const isFlat = maxCoordDistance(roundedS, roundedEnd) <= 1e-6;

        keyframes.push({
          t: roundedT,
          s: roundedS,
          ...(isFlat ? { h: 1 } : { e: roundedEnd }),
        });
      } else {
        keyframes.push({ t: roundedT, s: roundedS });
      }
    }
  }

  const deduped = deduplicateBakedKeyframes(keyframes);

  if (deduped.length <= 1) {
    return buildStaticProperty(rawProperty, rawEvaluator.kind === 'scalar', deduped[0]?.s ?? baseValues[0]);
  }

  const result: Record<string, unknown> = {
    a: 1,
    k: deduped,
  };

  if (rawProperty['ix'] !== undefined) {
    result['ix'] = rawProperty['ix'];
  }
  if (rawProperty['l'] !== undefined) {
    result['l'] = rawProperty['l'];
  }

  return result;
}

function buildStaticProperty(
  rawProperty: Record<string, unknown>,
  isScalar: boolean,
  vec: readonly number[],
): Record<string, unknown> {
  const rounded = roundVector(vec);
  const result: Record<string, unknown> = {
    a: 0,
    k: isScalar ? (rounded[0] ?? 0) : rounded,
  };

  if (rawProperty['ix'] !== undefined) {
    result['ix'] = rawProperty['ix'];
  }
  if (rawProperty['l'] !== undefined) {
    result['l'] = rawProperty['l'];
  }

  return result;
}

function deduplicateBakedKeyframes(keyframes: readonly BakedKeyframe[]): BakedKeyframe[] {
  const out: BakedKeyframe[] = [];

  for (const kf of keyframes) {
    if (out.length > 0 && Math.abs(kf.t - out[out.length - 1].t) <= 1e-5) {
      out[out.length - 1] = kf;
    } else {
      out.push(kf);
    }
  }

  // Terminal keyframe must not carry `e` or `h`.
  if (out.length > 0) {
    const last = out[out.length - 1];

    if (last.e != null || last.h != null) {
      out[out.length - 1] = { t: last.t, s: last.s };
    }
  }

  return out;
}
