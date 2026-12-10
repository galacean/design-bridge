import type { IRAnimatedProperty, IRBezierHandle, IRKeyframe, IRPropertyValue, IRVec2 } from '@galacean/animation-ir';
import { solveCubicBezierY } from './bezier-math';

const DEFAULT_OUT_TANGENT: IRBezierHandle = { x: 0, y: 0 };
const DEFAULT_IN_TANGENT: IRBezierHandle = { x: 1, y: 1 };

export const DEFAULT_FIT_CHECKPOINTS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

export function findEnclosingKeyframeIndex<T extends IRPropertyValue>(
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

export function isPropertyHoldOnSubInterval<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  startFrame: number,
  endFrame: number,
): boolean {
  if (property == null || property.type === 'static') {
    return true;
  }
  const keyframes = property.keyframes;

  if (keyframes.length <= 1 || endFrame <= keyframes[0].frame + 1e-6 || startFrame >= keyframes[keyframes.length - 1].frame - 1e-6) {
    return true;
  }

  return keyframes[findEnclosingKeyframeIndex(keyframes, startFrame, endFrame)].hold === true;
}

export function collectSortedKeyframeFrames(
  properties: ReadonlyArray<IRAnimatedProperty | undefined>,
  transformFrame?: (frame: number) => number,
): number[] {
  const rawFrames: number[] = [];

  for (const prop of properties) {
    if (prop?.type === 'keyframed') {
      for (const kf of prop.keyframes) {
        rawFrames.push(transformFrame != null ? transformFrame(kf.frame) : kf.frame);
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

export function areBezierHandlesMatching(
  left: IRBezierHandle | undefined,
  right: IRBezierHandle | undefined,
  defaultVal: number,
  tolerance = 1e-6,
): boolean {
  const lx = left?.x ?? defaultVal;
  const ly = left?.y ?? defaultVal;
  const rx = right?.x ?? defaultVal;
  const ry = right?.y ?? defaultVal;

  return Math.abs(lx - rx) <= tolerance && Math.abs(ly - ry) <= tolerance;
}

export function haveMatchingKeyframeSchedules<T extends IRPropertyValue>(
  lists: ReadonlyArray<readonly IRKeyframe<T>[]>,
  tolerance = 1e-6,
): boolean {
  if (lists.length <= 1) {
    return true;
  }
  const reference = lists[0];

  return lists.every(
    candidate =>
      candidate.length === reference.length &&
      candidate.every((kf, index) => {
        const ref = reference[index];

        return (
          Math.abs(kf.frame - ref.frame) <= tolerance &&
          Boolean(kf.hold) === Boolean(ref.hold) &&
          areBezierHandlesMatching(kf.inTangent, ref.inTangent, 1, tolerance) &&
          areBezierHandlesMatching(kf.outTangent, ref.outTangent, 0, tolerance)
        );
      }),
  );
}

/** Evaluates the right-limit `f(frame^+)` of an `IRAnimatedProperty<T>` at `frame`. */
export function sampleIRPropertyAtFrame<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  defaultValue: T,
  frame: number,
  interpolate: (start: T, end: T, eased: number) => T,
  cloneValue: (value: T) => T = value => value,
): T {
  if (property == null) {
    return cloneValue(defaultValue);
  }
  if (property.type === 'static') {
    return cloneValue(property.value);
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return cloneValue(defaultValue);
  }
  if (keyframes.length === 1 || frame <= keyframes[0].frame) {
    return cloneValue(keyframes[0].value);
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return cloneValue(last.value);
  }

  for (let index = 0; index < keyframes.length - 1; index++) {
    const current = keyframes[index];
    const next = keyframes[index + 1];

    if (frame >= current.frame && frame < next.frame) {
      if (current.hold === true) {
        return cloneValue(current.value);
      }
      const span = next.frame - current.frame;
      const progress = span > 1e-9 ? (frame - current.frame) / span : 0;
      const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
      const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
      const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, progress);

      return interpolate(current.value, current.endValue ?? next.value, eased);
    }
  }

  return cloneValue(last.value);
}

/** Evaluates an `IRAnimatedProperty<T>` on elementary sub-interval `[startFrame, endFrame]` preserving left-limits at `tau = 1`. */
export function sampleIRPropertyOnSubInterval<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  defaultValue: T,
  startFrame: number,
  endFrame: number,
  tau: number,
  interpolate: (start: T, end: T, eased: number) => T,
  cloneValue: (value: T) => T = value => value,
): T {
  if (property == null) {
    return cloneValue(defaultValue);
  }
  if (property.type === 'static') {
    return cloneValue(property.value);
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return cloneValue(defaultValue);
  }
  if (keyframes.length === 1 || endFrame <= keyframes[0].frame + 1e-6) {
    return cloneValue(keyframes[0].value);
  }
  const last = keyframes[keyframes.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return cloneValue(last.value);
  }

  const index = findEnclosingKeyframeIndex(keyframes, startFrame, endFrame);
  const current = keyframes[index];
  const next = keyframes[index + 1];

  if (current.hold === true) {
    return cloneValue(current.value);
  }
  const clampedTau = Math.min(1, Math.max(0, tau));
  const frame = startFrame + (endFrame - startFrame) * clampedTau;
  const segSpan = next.frame - current.frame;
  const globalProgress = segSpan > 1e-9 ? Math.min(1, Math.max(0, (frame - current.frame) / segSpan)) : 0;
  const outHandle = current.outTangent ?? DEFAULT_OUT_TANGENT;
  const inHandle = next.inTangent ?? DEFAULT_IN_TANGENT;
  const eased = solveCubicBezierY(outHandle.x, outHandle.y, inHandle.x, inHandle.y, globalProgress);

  return interpolate(current.value, current.endValue ?? next.value, eased);
}

function interpolateScalar(start: number, end: number, eased: number): number {
  return start + (end - start) * eased;
}

function interpolateVec2(start: IRVec2, end: IRVec2, eased: number): IRVec2 {
  return [start[0] + (end[0] - start[0]) * eased, start[1] + (end[1] - start[1]) * eased];
}

function cloneVec2(value: IRVec2): IRVec2 {
  return [value[0], value[1]];
}

export function sampleIRScalarAtFrame(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  frame: number,
): number {
  return sampleIRPropertyAtFrame(property, defaultValue, frame, interpolateScalar);
}

export function sampleIRScalarOnSubInterval(
  property: IRAnimatedProperty<number> | undefined,
  defaultValue: number,
  startFrame: number,
  endFrame: number,
  tau: number,
): number {
  return sampleIRPropertyOnSubInterval(property, defaultValue, startFrame, endFrame, tau, interpolateScalar);
}

export function sampleIRVec2AtFrame(
  property: IRAnimatedProperty<IRVec2> | undefined,
  defaultValue: IRVec2,
  frame: number,
): IRVec2 {
  return sampleIRPropertyAtFrame(property, defaultValue, frame, interpolateVec2, cloneVec2);
}

export function sampleIRVec2OnSubInterval(
  property: IRAnimatedProperty<IRVec2> | undefined,
  defaultValue: IRVec2,
  startFrame: number,
  endFrame: number,
  tau: number,
): IRVec2 {
  return sampleIRPropertyOnSubInterval(property, defaultValue, startFrame, endFrame, tau, interpolateVec2, cloneVec2);
}

interface AdaptivePiece {
  tauA: number;
  tauB: number;
  frameA: number;
  frameB: number;
  errorRatio: number;
}

export function subdivideAdaptivePieces<TPiece extends AdaptivePiece>(
  t0: number,
  t1: number,
  maxPieces: number,
  buildPiece: (tauA: number, tauB: number) => TPiece,
  roundFrame: (frame: number) => number = frame => frame,
): TPiece[] {
  const pieces: TPiece[] = [buildPiece(0, 1)];

  while (pieces.length < maxPieces) {
    let worstIdx = -1;
    let worstRatio = 1;

    for (let idx = 0; idx < pieces.length; idx++) {
      const piece = pieces[idx];

      if (piece.errorRatio <= worstRatio) {
        continue;
      }
      const tauMid = 0.5 * (piece.tauA + piece.tauB);
      const frameMid = roundFrame(t0 + (t1 - t0) * tauMid);

      if (frameMid > piece.frameA + 1e-5 && piece.frameB > frameMid + 1e-5) {
        worstRatio = piece.errorRatio;
        worstIdx = idx;
      }
    }
    if (worstIdx === -1) {
      break;
    }
    const target = pieces[worstIdx];
    const tauMid = 0.5 * (target.tauA + target.tauB);

    pieces.splice(worstIdx, 1, buildPiece(target.tauA, tauMid), buildPiece(tauMid, target.tauB));
  }

  pieces.sort((left, right) => left.tauA - right.tauA);

  return pieces;
}

interface FittedScalarCubicPiece extends AdaptivePiece {
  startVal: number;
  endVal: number;
  outTangent?: IRBezierHandle;
  inTangent?: IRBezierHandle;
}

export function fitCubicScalarSubInterval(
  evalFn: (tau: number) => number,
  t0: number,
  t1: number,
  tauA: number,
  tauB: number,
  tolerance: number,
  options?: {
    checkpoints?: readonly number[];
    flatDeltaEpsilon?: number;
    roundFrame?: (frame: number) => number;
  },
): FittedScalarCubicPiece {
  const checkpoints = options?.checkpoints ?? DEFAULT_FIT_CHECKPOINTS;
  const flatDeltaEpsilon = options?.flatDeltaEpsilon ?? 1e-9;
  const roundFrame = options?.roundFrame ?? (frame => frame);
  const frameA = roundFrame(t0 + (t1 - t0) * tauA);
  const frameB = roundFrame(t0 + (t1 - t0) * tauB);
  const y0 = evalFn(tauA);
  const y1 = evalFn(tauB);
  const dy = y1 - y0;

  if (Math.abs(dy) <= flatDeltaEpsilon) {
    let maxFlatErr = 0;

    for (const sigma of checkpoints) {
      maxFlatErr = Math.max(maxFlatErr, Math.abs(evalFn(tauA + (tauB - tauA) * sigma) - y0));
    }

    return { tauA, tauB, frameA, frameB, startVal: y0, endVal: y1, errorRatio: maxFlatErr / tolerance };
  }

  const spanTau = tauB - tauA;
  const y13 = evalFn(tauA + spanTau / 3);
  const y23 = evalFn(tauA + (2 * spanTau) / 3);
  const g1 = (y13 - y0) / dy;
  const g2 = (y23 - y0) / dy;
  const rawOy = 3 * g1 - 1.5 * g2 + 1 / 3;
  const rawIy = -1.5 * g1 + 3 * g2 - 5 / 6;
  const oy = Math.abs(rawOy) <= 1e-12 ? 0 : rawOy;
  const iy = Math.abs(rawIy - 1) <= 1e-12 ? 1 : rawIy;
  let maxErr = 0;

  for (const sigma of checkpoints) {
    const inv = 1 - sigma;
    const fittedNorm = 3 * oy * sigma * inv * inv + 3 * iy * sigma * sigma * inv + sigma * sigma * sigma;

    maxErr = Math.max(maxErr, Math.abs(y0 + dy * fittedNorm - evalFn(tauA + spanTau * sigma)));
  }

  const isLinear = Math.abs(oy - 1 / 3) <= 1e-6 && Math.abs(iy - 2 / 3) <= 1e-6;

  return {
    tauA,
    tauB,
    frameA,
    frameB,
    startVal: y0,
    endVal: y1,
    ...(!isLinear && {
      outTangent: { x: 1 / 3, y: oy },
      inTangent: { x: 2 / 3, y: iy },
    }),
    errorRatio: maxErr / tolerance,
  };
}

/** Finds interior zero-crossings of `fn` on `(0, 1)` via coarse bracket scan and bisection. */
export function findInteriorSpanRoots(fn: (tau: number) => number, steps = 16): number[] {
  const roots: number[] = [];
  let prevTau = 0;
  let prevVal = fn(0);

  for (let i = 1; i <= steps; i++) {
    const curTau = i / steps;
    const curVal = fn(curTau);

    if (prevVal * curVal < -1e-12 || (Math.abs(curVal) <= 1e-9 && Math.abs(prevVal) > 1e-9)) {
      let low = prevTau;
      let high = curTau;
      let fLow = prevVal;

      for (let iter = 0; iter < 22; iter++) {
        const mid = 0.5 * (low + high);
        const fMid = fn(mid);

        if (Math.abs(fMid) <= 1e-9) {
          low = mid;
          high = mid;

          break;
        }
        if (fLow * fMid <= 0) {
          high = mid;
        } else {
          low = mid;
          fLow = fMid;
        }
      }
      const root = 0.5 * (low + high);

      if (root > 1e-4 && root < 1 - 1e-4 && (roots.length === 0 || root - roots[roots.length - 1] > 1e-4)) {
        roots.push(root);
      }
    }
    prevTau = curTau;
    prevVal = curVal;
  }

  return roots;
}
