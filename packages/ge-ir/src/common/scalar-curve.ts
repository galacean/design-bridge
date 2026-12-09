import type { IRAnimatedProperty, IRBezierHandle, IRKeyframe } from '@galacean/animation-ir';
import { clampToRange, lerp, roundNumber } from './math';

export const DEFAULT_OUT_TANGENT: IRBezierHandle = { x: 1 / 3, y: 1 / 3 };
export const DEFAULT_IN_TANGENT: IRBezierHandle = { x: 2 / 3, y: 2 / 3 };
const SCALAR_FIT_CHECKPOINTS = [0.05, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95] as const;

export interface FittedScalarCubicPiece {
  tauA: number;
  tauB: number;
  valA: number;
  valB: number;
  outTangent: IRBezierHandle;
  inTangent: IRBezierHandle;
}

interface CandidateScalarCubicPiece {
  piece: FittedScalarCubicPiece;
  cp1Y: number;
  cp2Y: number;
}

interface ScalarCubicFitResult {
  ok: boolean;
  pieces: FittedScalarCubicPiece[];
}

interface ComposedScalarKeyframesResult {
  ok: boolean;
  keyframes: IRKeyframe<number>[];
}

const FALLBACK_COMPARE_TAUS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

export function isLinearHandle(handle: IRBezierHandle | undefined, tolerance = 1e-4): boolean {
  if (handle == null) {
    return true;
  }

  return Math.abs(handle.x - handle.y) <= tolerance;
}

export interface SplitNormalizedBezierResult {
  midProgressY: number;
  leftOut: IRBezierHandle;
  leftIn: IRBezierHandle;
  rightOut: IRBezierHandle;
  rightIn: IRBezierHandle;
}

function solveCubicParameterForX(ox: number, ix: number, progress: number): number {
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  let low = 0;
  let high = 1;
  let u = progress;

  for (let iter = 0; iter < 20; iter++) {
    const inv = 1 - u;
    const x = 3 * ox * u * inv * inv + 3 * ix * u * u * inv + u * u * u;
    const err = x - progress;

    if (Math.abs(err) <= 1e-9) {
      break;
    }
    if (err < 0) {
      low = u;
    } else {
      high = u;
    }
    const dx = 3 * inv * inv * ox + 6 * inv * u * (ix - ox) + 3 * u * u * (1 - ix);
    const nextU = Math.abs(dx) > 1e-6 ? u - err / dx : Number.NaN;

    u = nextU > low && nextU < high ? nextU : 0.5 * (low + high);
  }

  return u;
}

/**
 * Splits a normalized 2D cubic easing curve `(0,0)-(ox,oy)-(ix,iy)-(1,1)` at horizontal progress `tau` via De Casteljau.
 * Returns `undefined` when an interior overshoot crosses `0` or `1` and makes a sub-segment non-normalizable.
 */
export function splitNormalizedBezierEasing(
  ox: number,
  oy: number,
  ix: number,
  iy: number,
  tau: number,
): SplitNormalizedBezierResult | undefined {
  const u = solveCubicParameterForX(ox, ix, tau);
  const ax = u * ox;
  const ay = u * oy;
  const bx = lerp(ox, ix, u);
  const by = lerp(oy, iy, u);
  const cx = lerp(ix, 1, u);
  const cy = lerp(iy, 1, u);
  const dx = lerp(ax, bx, u);
  const dy = lerp(ay, by, u);
  const ex = lerp(bx, cx, u);
  const ey = lerp(by, cy, u);
  const py = lerp(dy, ey, u);
  const remT = 1 - tau;
  const remY = 1 - py;

  let leftOut: IRBezierHandle;
  let leftIn: IRBezierHandle;

  if (Math.abs(py) <= 1e-9) {
    if (Math.abs(ay) > 1e-6 || Math.abs(dy) > 1e-6) {
      return undefined;
    }
    leftOut = DEFAULT_OUT_TANGENT;
    leftIn = DEFAULT_IN_TANGENT;
  } else {
    leftOut = { x: clampToRange(ax / tau, 0, 1), y: ay / py };
    leftIn = { x: clampToRange(dx / tau, 0, 1), y: dy / py };
  }

  let rightOut: IRBezierHandle;
  let rightIn: IRBezierHandle;

  if (Math.abs(remY) <= 1e-9) {
    if (Math.abs(ey - py) > 1e-6 || Math.abs(cy - py) > 1e-6) {
      return undefined;
    }
    rightOut = DEFAULT_OUT_TANGENT;
    rightIn = DEFAULT_IN_TANGENT;
  } else {
    rightOut = { x: clampToRange((ex - tau) / remT, 0, 1), y: (ey - py) / remY };
    rightIn = { x: clampToRange((cx - tau) / remT, 0, 1), y: (cy - py) / remY };
  }

  return { midProgressY: py, leftOut, leftIn, rightOut, rightIn };
}

/** Checks whether two easing handle pairs define equivalent timing curves within value tolerance. */
export function areSegmentHandlesEquivalent(
  leftOut: IRBezierHandle | undefined,
  leftIn: IRBezierHandle | undefined,
  rightOut: IRBezierHandle | undefined,
  rightIn: IRBezierHandle | undefined,
  tolerance = 1e-4,
  amplitude = 1,
  valueTolerance = tolerance,
): boolean {
  if (
    isLinearHandle(leftOut, tolerance) &&
    isLinearHandle(leftIn, tolerance) &&
    isLinearHandle(rightOut, tolerance) &&
    isLinearHandle(rightIn, tolerance)
  ) {
    return true;
  }
  const lox = leftOut?.x ?? DEFAULT_OUT_TANGENT.x;
  const loy = leftOut?.y ?? DEFAULT_OUT_TANGENT.y;
  const rox = rightOut?.x ?? DEFAULT_OUT_TANGENT.x;
  const roy = rightOut?.y ?? DEFAULT_OUT_TANGENT.y;
  const lix = leftIn?.x ?? DEFAULT_IN_TANGENT.x;
  const liy = leftIn?.y ?? DEFAULT_IN_TANGENT.y;
  const rix = rightIn?.x ?? DEFAULT_IN_TANGENT.x;
  const riy = rightIn?.y ?? DEFAULT_IN_TANGENT.y;

  if (
    Math.abs(lox - rox) <= tolerance &&
    Math.abs(loy - roy) <= tolerance &&
    Math.abs(lix - rix) <= tolerance &&
    Math.abs(liy - riy) <= tolerance
  ) {
    return true;
  }
  const scale = Math.abs(amplitude);

  return SCALAR_FIT_CHECKPOINTS.every(tau => {
    const leftY = solveCubicEasing(lox, loy, lix, liy, tau);
    const rightY = solveCubicEasing(rox, roy, rix, riy, tau);

    return Math.abs(leftY - rightY) * scale <= valueTolerance;
  });
}

function solveCubicEasing(ox: number, oy: number, ix: number, iy: number, progress: number): number {
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  if (Math.abs(ox - oy) <= 1e-6 && Math.abs(ix - iy) <= 1e-6) {
    return progress;
  }
  const u = solveCubicParameterForX(ox, ix, progress);
  const inv = 1 - u;

  return 3 * oy * u * inv * inv + 3 * iy * u * u * inv + u * u * u;
}

function evalCubic1D(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const inv = 1 - u;

  return inv * inv * inv * p0 + 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u * p3;
}

export function findEnclosingScalarSegmentIndex(
  keyframes: readonly IRKeyframe<number>[],
  midFrame: number,
): number {
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (midFrame >= keyframes[i].frame - 1e-7 && midFrame <= keyframes[i + 1].frame + 1e-7) {
      return i;
    }
  }

  return keyframes.length - 2;
}

function evalScalarSegmentAtFrame(cur: IRKeyframe<number>, next: IRKeyframe<number>, frame: number): number {
  if (cur.hold === true) {
    return cur.value;
  }
  const span = next.frame - cur.frame;
  const progress = span > 1e-9 ? clampToRange((frame - cur.frame) / span, 0, 1) : 0;
  const eased = solveCubicEasing(
    cur.outTangent?.x ?? DEFAULT_OUT_TANGENT.x,
    cur.outTangent?.y ?? DEFAULT_OUT_TANGENT.y,
    next.inTangent?.x ?? DEFAULT_IN_TANGENT.x,
    next.inTangent?.y ?? DEFAULT_IN_TANGENT.y,
    progress,
  );

  return lerp(cur.value, cur.endValue ?? next.value, eased);
}

export function sampleScalarPropertyRightLimit(property: IRAnimatedProperty<number>, frame: number): number {
  if (property.type === 'static') {
    return property.value;
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return 0;
  }
  for (const kf of keyframes) {
    if (Math.abs(kf.frame - frame) <= 1e-5) {
      return kf.value;
    }
  }
  if (frame <= keyframes[0].frame) {
    return keyframes[0].value;
  }
  const last = keyframes[keyframes.length - 1];

  if (frame >= last.frame) {
    return last.value;
  }
  const idx = findEnclosingScalarSegmentIndex(keyframes, frame);

  return evalScalarSegmentAtFrame(keyframes[idx], keyframes[idx + 1], frame);
}

export function isScalarPropertyConstantOnSpan(
  property: IRAnimatedProperty<number>,
  t0: number,
  t1: number,
): boolean {
  if (property.type === 'static' || property.keyframes.length <= 1) {
    return true;
  }
  const keyframes = property.keyframes;

  if (t1 <= keyframes[0].frame + 1e-6 || t0 >= keyframes[keyframes.length - 1].frame - 1e-6) {
    return true;
  }
  const idx = findEnclosingScalarSegmentIndex(keyframes, 0.5 * (t0 + t1));
  const cur = keyframes[idx];
  const next = keyframes[idx + 1];

  return cur.hold === true || Math.abs((cur.endValue ?? next.value) - cur.value) <= 1e-7;
}

export function sampleScalarPropertyOnSpan(
  property: IRAnimatedProperty<number>,
  t0: number,
  t1: number,
  tau: number,
): number {
  if (property.type === 'static') {
    return property.value;
  }
  const keyframes = property.keyframes;

  if (keyframes.length === 0) {
    return 0;
  }
  if (keyframes.length === 1 || t1 <= keyframes[0].frame + 1e-6) {
    return keyframes[0].value;
  }
  const last = keyframes[keyframes.length - 1];

  if (t0 >= last.frame - 1e-6) {
    return last.value;
  }
  const idx = findEnclosingScalarSegmentIndex(keyframes, 0.5 * (t0 + t1));

  return evalScalarSegmentAtFrame(keyframes[idx], keyframes[idx + 1], lerp(t0, t1, clampToRange(tau, 0, 1)));
}

export function hasKeyframeListVariation(keyframes: readonly IRKeyframe<number>[]): boolean {
  if (keyframes.length < 2) {
    return false;
  }
  const base = keyframes[0].value;

  return keyframes.some(
    kf => Math.abs(kf.value - base) > 1e-6 || (kf.endValue != null && Math.abs(kf.endValue - base) > 1e-6),
  );
}

export function toScalarAnimatedProperty(keyframes: IRKeyframe<number>[]): IRAnimatedProperty<number> {
  return hasKeyframeListVariation(keyframes)
    ? { type: 'keyframed', keyframes }
    : { type: 'static', value: keyframes[0].value };
}

export function hasAnimatedScalarVariation(property: IRAnimatedProperty<number> | undefined): boolean {
  return property != null && property.type === 'keyframed' && hasKeyframeListVariation(property.keyframes);
}

export function collectUniqueKeyframeFrames(
  properties: ReadonlyArray<IRAnimatedProperty | undefined>,
  epsilon = 1e-5,
): number[] {
  const frames: number[] = [];

  for (const prop of properties) {
    if (prop?.type === 'keyframed') {
      for (const kf of prop.keyframes) {
        frames.push(kf.frame);
      }
    }
  }
  frames.sort((a, b) => a - b);
  const unique: number[] = [];

  for (const frame of frames) {
    if (unique.length === 0 || frame - unique[unique.length - 1] > epsilon) {
      unique.push(frame);
    }
  }

  return unique;
}

export function findInteriorZeroCrossings(fn: (tau: number) => number, steps = 8): number[] {
  const roots: number[] = [];
  let prevTau = 0;
  let prevVal = fn(0);

  for (let i = 1; i <= steps; i++) {
    const curTau = i / steps;
    const curVal = fn(curTau);

    if (prevVal * curVal < -1e-12) {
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

      if (root > 1e-4 && root < 1 - 1e-4) {
        roots.push(root);
      }
    }
    prevTau = curTau;
    prevVal = curVal;
  }

  return roots;
}

export function buildSortedSpanKnots(kinks: readonly number[], minTauGap = 1e-4): number[] {
  const sorted = [...kinks].sort((a, b) => a - b);
  const knots = [0];

  for (const kink of sorted) {
    if (kink - knots[knots.length - 1] > minTauGap && 1 - kink > minTauGap) {
      knots.push(kink);
    }
  }
  knots.push(1);

  return knots;
}

function isCubicWithinBounds(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  min: number,
  max: number,
  tolerance = 1e-6,
): boolean {
  const low = min - tolerance;
  const high = max + tolerance;

  if (p0 < low || p0 > high || p3 < low || p3 > high) {
    return false;
  }
  if (p1 >= low && p1 <= high && p2 >= low && p2 <= high) {
    return true;
  }

  const c = p1 - p0;
  const b = p2 - 2 * p1 + p0;
  const a = p3 - 3 * p2 + 3 * p1 - p0;
  const checkRoot = (u: number): boolean => {
    if (u <= 0 || u >= 1) {
      return true;
    }
    const val = evalCubic1D(p0, p1, p2, p3, u);

    return val >= low && val <= high;
  };

  if (Math.abs(a) <= 1e-12) {
    return Math.abs(b) > 1e-12 ? checkRoot(-c / (2 * b)) : true;
  }
  const disc = b * b - a * c;

  if (disc < 0) {
    return true;
  }
  const sqrtDisc = Math.sqrt(disc);

  return checkRoot((-b - sqrtDisc) / a) && checkRoot((-b + sqrtDisc) / a);
}

function fitSingleScalarCubicPiece(
  evalFn: (tau: number) => number,
  tauA: number,
  tauB: number,
  endpointPrecision = 4,
): CandidateScalarCubicPiece {
  const width = tauB - tauA;
  const valA = roundNumber(evalFn(tauA), endpointPrecision);
  const valB = roundNumber(evalFn(tauB), endpointPrecision);
  const delta = valB - valA;

  // When rounded endpoints match, GE `BezierCurve` evaluates a flat segment; returning a flat candidate
  // lets `isAccurate` detect interior arches/humps and force subdivision instead of collapsing to flat.
  if (Math.abs(delta) <= 1e-6) {
    return {
      cp1Y: valA,
      cp2Y: valA,
      piece: {
        tauA,
        tauB,
        valA,
        valB: valA,
        outTangent: DEFAULT_OUT_TANGENT,
        inTangent: DEFAULT_IN_TANGENT,
      },
    };
  }

  const val13 = evalFn(tauA + width / 3);
  const val23 = evalFn(tauA + (2 * width) / 3);
  const cp1Y = (-5 * valA + 18 * val13 - 9 * val23 + 2 * valB) / 6;
  const cp2Y = (2 * valA - 9 * val13 + 18 * val23 - 5 * valB) / 6;

  return {
    cp1Y,
    cp2Y,
    piece: {
      tauA,
      tauB,
      valA,
      valB,
      outTangent: { x: 1 / 3, y: (cp1Y - valA) / delta },
      inTangent: { x: 2 / 3, y: (cp2Y - valA) / delta },
    },
  };
}

function buildBoundedFallbackScalarPiece(
  evalFn: (tau: number) => number,
  candidate: CandidateScalarCubicPiece,
  valueBounds?: { min: number; max: number },
): FittedScalarCubicPiece {
  const { tauA, tauB, valA, valB } = candidate.piece;
  const delta = valB - valA;
  const linearPiece: FittedScalarCubicPiece = {
    tauA,
    tauB,
    valA,
    valB,
    outTangent: DEFAULT_OUT_TANGENT,
    inTangent: DEFAULT_IN_TANGENT,
  };

  if (Math.abs(delta) <= 1e-6) {
    return linearPiece;
  }

  let lo = Math.min(valA, valB);
  let hi = Math.max(valA, valB);

  if (valueBounds != null) {
    lo = Math.max(lo, valueBounds.min);
    hi = Math.min(hi, valueBounds.max);
    if (lo > hi) {
      lo = Math.min(valA, valB);
      hi = Math.max(valA, valB);
    }
  }

  const clampedCp1 = clampToRange(candidate.cp1Y, lo, hi);
  const clampedCp2 = clampToRange(candidate.cp2Y, lo, hi);
  const linCp1 = valA + delta / 3;
  const linCp2 = valA + (2 * delta) / 3;
  let clampedMaxErr = 0;
  let linearMaxErr = 0;

  for (const u of FALLBACK_COMPARE_TAUS) {
    const target = evalFn(lerp(tauA, tauB, u));

    clampedMaxErr = Math.max(clampedMaxErr, Math.abs(evalCubic1D(valA, clampedCp1, clampedCp2, valB, u) - target));
    linearMaxErr = Math.max(linearMaxErr, Math.abs(evalCubic1D(valA, linCp1, linCp2, valB, u) - target));
  }

  if (clampedMaxErr <= linearMaxErr) {
    return {
      tauA,
      tauB,
      valA,
      valB,
      outTangent: { x: 1 / 3, y: (clampedCp1 - valA) / delta },
      inTangent: { x: 2 / 3, y: (clampedCp2 - valA) / delta },
    };
  }

  return linearPiece;
}

export function subdivideScalarCubicPieces(options: {
  evalFn: (tau: number) => number;
  tolerance?: number;
  isPointAccurate?: (tau: number, fittedValue: number, targetValue: number) => boolean;
  tauA: number;
  tauB: number;
  maxDepth: number;
  canSplit?: (tauA: number, mid: number, tauB: number) => boolean;
  valueBounds?: { min: number; max: number };
  rejectOnFailure?: boolean;
}): ScalarCubicFitResult {
  const {
    evalFn,
    tolerance = 1e-4,
    isPointAccurate,
    tauA,
    tauB,
    maxDepth,
    canSplit,
    valueBounds,
    rejectOnFailure = false,
  } = options;
  const pieces: FittedScalarCubicPiece[] = [];
  const isCandidateAccurate = (candidate: CandidateScalarCubicPiece): boolean => {
    const { piece, cp1Y, cp2Y } = candidate;

    return SCALAR_FIT_CHECKPOINTS.every(u => {
      const tau = piece.tauA + (piece.tauB - piece.tauA) * u;
      const fittedValue = evalCubic1D(piece.valA, cp1Y, cp2Y, piece.valB, u);
      const targetValue = evalFn(tau);

      return isPointAccurate != null
        ? isPointAccurate(tau, fittedValue, targetValue)
        : Math.abs(fittedValue - targetValue) <= tolerance;
    });
  };

  const recurse = (startTau: number, endTau: number, depth: number): boolean => {
    const candidate = fitSingleScalarCubicPiece(evalFn, startTau, endTau);
    const withinBounds =
      valueBounds == null ||
      isCubicWithinBounds(
        candidate.piece.valA,
        candidate.cp1Y,
        candidate.cp2Y,
        candidate.piece.valB,
        valueBounds.min,
        valueBounds.max,
      );

    if (withinBounds && isCandidateAccurate(candidate)) {
      pieces.push(candidate.piece);

      return true;
    }

    const mid = 0.5 * (startTau + endTau);

    if (depth >= maxDepth || (canSplit != null && !canSplit(startTau, mid, endTau))) {
      if (!rejectOnFailure) {
        pieces.push(buildBoundedFallbackScalarPiece(evalFn, candidate, valueBounds));
      }

      return false;
    }

    if (rejectOnFailure) {
      return recurse(startTau, mid, depth + 1) && recurse(mid, endTau, depth + 1);
    }

    const leftOk = recurse(startTau, mid, depth + 1);
    const rightOk = recurse(mid, endTau, depth + 1);

    return leftOk && rightOk;
  };

  const ok = recurse(tauA, tauB, 0);

  return { ok, pieces };
}

export function composeScalarSpanKeyframes(options: {
  frames: readonly number[];
  isConstantSpan: (t0: number, t1: number) => boolean;
  evalOnSpan: (t0: number, t1: number, tau: number) => number;
  evalRightAtTerminal: (frame: number) => number;
  fitSpanPieces: (t0: number, t1: number) => ScalarCubicFitResult;
  roundOutput?: boolean;
  jumpTolerance?: number;
  rejectOnFailure?: boolean;
}): ComposedScalarKeyframesResult {
  const {
    frames,
    isConstantSpan,
    evalOnSpan,
    evalRightAtTerminal,
    fitSpanPieces,
    roundOutput = false,
    jumpTolerance = 1e-6,
    rejectOnFailure = false,
  } = options;
  const finalize = (value: number): number => (roundOutput ? roundNumber(value, 4) : value);
  const keyframes: IRKeyframe<number>[] = [];
  let pendingInTangent: IRBezierHandle | undefined;
  let allOk = true;

  for (let spanIdx = 0; spanIdx + 1 < frames.length; spanIdx++) {
    const t0 = frames[spanIdx];
    const t1 = frames[spanIdx + 1];

    if (isConstantSpan(t0, t1)) {
      keyframes.push({
        frame: finalize(t0),
        value: finalize(evalOnSpan(t0, t1, 0)),
        hold: true,
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
      });
      pendingInTangent = undefined;
      continue;
    }

    const fit = fitSpanPieces(t0, t1);

    if (!fit.ok) {
      allOk = false;
      if (rejectOnFailure) {
        return { ok: false, keyframes: [] };
      }
    }
    const pieces = fit.pieces;
    const nextRightVal = spanIdx + 2 < frames.length
      ? evalOnSpan(t1, frames[spanIdx + 2], 0)
      : evalRightAtTerminal(t1);

    for (let pieceIdx = 0; pieceIdx < pieces.length; pieceIdx++) {
      const piece = pieces[pieceIdx];
      const isLastPiece = pieceIdx === pieces.length - 1;
      const hasEndJump = isLastPiece && Math.abs(piece.valB - nextRightVal) > jumpTolerance;

      keyframes.push({
        frame: finalize(lerp(t0, t1, piece.tauA)),
        value: finalize(piece.valA),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        outTangent: piece.outTangent,
        ...(hasEndJump && { endValue: finalize(piece.valB) }),
      });
      pendingInTangent = piece.inTangent;
    }
  }

  const terminalFrame = frames[frames.length - 1];

  keyframes.push({
    frame: finalize(terminalFrame),
    value: finalize(evalRightAtTerminal(terminalFrame)),
    ...(pendingInTangent != null && { inTangent: pendingInTangent }),
  });

  return { ok: allOk, keyframes };
}
