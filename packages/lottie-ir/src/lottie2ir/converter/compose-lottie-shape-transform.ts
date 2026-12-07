import type {
  IRAffineTransform, IRAnimatedProperty, IRBezierHandle, IRBezierPath,
  IRKeyframe, IRPropertyValue, IRVec2,
} from '@galacean/animation-ir';
import type { Shape } from '@lottie-animation-community/lottie-types';
import { solveCubicBezierY } from '../../common/bezier-math';
import { parseLottieGroupTransform, type ParsedLottieGroupTransform } from '../parser/parse-lottie-shape-property';

const COMPOSITION_CHECKPOINTS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
const MAX_COMPOSED_SUBSEGMENTS_PER_SPAN = 64;
const IDENTITY_AFFINE: IRAffineTransform = [1, 0, 0, 1, 0, 0];

/**
 * Accumulated 2D affine transform chain `M_1(t) * ... * M_k(t)` from outer to inner Lottie shape groups.
 * When `isAxisAligned` is true, `axisScaleX`, `axisScaleY`, `axisOffsetX`, and `axisOffsetY` preserve exact curves.
 */
export interface GroupTransformMatrix {
  readonly steps: readonly ParsedLottieGroupTransform[];
  readonly isIdentity: boolean;
  readonly isStatic: boolean;
  readonly isAxisAligned: boolean;
  readonly staticMatrix: IRAffineTransform;
  readonly axisScaleX: IRAnimatedProperty<number>;
  readonly axisScaleY: IRAnimatedProperty<number>;
  readonly axisOffsetX: IRAnimatedProperty<number>;
  readonly axisOffsetY: IRAnimatedProperty<number>;
}

export const IDENTITY_GROUP_MATRIX: GroupTransformMatrix = {
  steps: [],
  isIdentity: true,
  isStatic: true,
  isAxisAligned: true,
  staticMatrix: IDENTITY_AFFINE,
  axisScaleX: { type: 'static', value: 1 },
  axisScaleY: { type: 'static', value: 1 },
  axisOffsetX: { type: 'static', value: 0 },
  axisOffsetY: { type: 'static', value: 0 },
};

function findEnclosingSpanIndex<T extends IRPropertyValue>(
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

function isPropertyHoldOnSubInterval<T extends IRPropertyValue>(
  prop: IRAnimatedProperty<T>,
  startFrame: number,
  endFrame: number,
): boolean {
  if (prop.type === 'static') {
    return true;
  }
  const kfs = prop.keyframes;

  if (kfs.length <= 1 || endFrame <= kfs[0].frame + 1e-6 || startFrame >= kfs[kfs.length - 1].frame - 1e-6) {
    return true;
  }

  return kfs[findEnclosingSpanIndex(kfs, startFrame, endFrame)].hold === true;
}

export function sampleAnimatedScalar(prop: IRAnimatedProperty<number>, frame: number): number {
  if (prop.type === 'static') {
    return prop.value;
  }
  const kfs = prop.keyframes;

  if (kfs.length === 0) {
    return 0;
  }
  if (kfs.length === 1 || frame <= kfs[0].frame) {
    return kfs[0].value;
  }
  const last = kfs[kfs.length - 1];

  if (frame >= last.frame) {
    return last.value;
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const cur = kfs[i];
    const next = kfs[i + 1];

    if (frame >= cur.frame && frame < next.frame) {
      if (cur.hold === true) {
        return cur.value;
      }
      const span = next.frame - cur.frame;
      const progress = span > 1e-9 ? (frame - cur.frame) / span : 0;
      const eased = solveCubicBezierY(
        cur.outTangent?.x ?? 0,
        cur.outTangent?.y ?? 0,
        next.inTangent?.x ?? 1,
        next.inTangent?.y ?? 1,
        progress,
      );

      return cur.value + ((cur.endValue ?? next.value) - cur.value) * eased;
    }
  }

  return last.value;
}

function sampleScalarOnSubInterval(
  prop: IRAnimatedProperty<number>,
  startFrame: number,
  endFrame: number,
  tau: number,
): number {
  if (prop.type === 'static') {
    return prop.value;
  }
  const kfs = prop.keyframes;

  if (kfs.length === 0) {
    return 0;
  }
  if (kfs.length === 1 || endFrame <= kfs[0].frame + 1e-6) {
    return kfs[0].value;
  }
  const last = kfs[kfs.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return last.value;
  }
  const cur = kfs[findEnclosingSpanIndex(kfs, startFrame, endFrame)];
  const next = kfs[findEnclosingSpanIndex(kfs, startFrame, endFrame) + 1];

  if (cur.hold === true) {
    return cur.value;
  }
  const clampedTau = Math.min(1, Math.max(0, tau));
  const frame = startFrame + (endFrame - startFrame) * clampedTau;
  const span = next.frame - cur.frame;
  const progress = span > 1e-9 ? Math.min(1, Math.max(0, (frame - cur.frame) / span)) : 0;
  const eased = solveCubicBezierY(
    cur.outTangent?.x ?? 0,
    cur.outTangent?.y ?? 0,
    next.inTangent?.x ?? 1,
    next.inTangent?.y ?? 1,
    progress,
  );

  return cur.value + ((cur.endValue ?? next.value) - cur.value) * eased;
}

function sampleVec2AtFrame(prop: IRAnimatedProperty<IRVec2>, frame: number): IRVec2 {
  if (prop.type === 'static') {
    return [prop.value[0], prop.value[1]];
  }
  const kfs = prop.keyframes;

  if (kfs.length === 0) {
    return [0, 0];
  }
  if (kfs.length === 1 || frame <= kfs[0].frame) {
    return [kfs[0].value[0], kfs[0].value[1]];
  }
  const last = kfs[kfs.length - 1];

  if (frame >= last.frame) {
    return [last.value[0], last.value[1]];
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const cur = kfs[i];
    const next = kfs[i + 1];

    if (frame >= cur.frame && frame < next.frame) {
      if (cur.hold === true) {
        return [cur.value[0], cur.value[1]];
      }
      const span = next.frame - cur.frame;
      const progress = span > 1e-9 ? (frame - cur.frame) / span : 0;
      const eased = solveCubicBezierY(
        cur.outTangent?.x ?? 0,
        cur.outTangent?.y ?? 0,
        next.inTangent?.x ?? 1,
        next.inTangent?.y ?? 1,
        progress,
      );
      const endVal = cur.endValue ?? next.value;

      return [
        cur.value[0] + (endVal[0] - cur.value[0]) * eased,
        cur.value[1] + (endVal[1] - cur.value[1]) * eased,
      ];
    }
  }

  return [last.value[0], last.value[1]];
}

function sampleVec2OnSubInterval(
  prop: IRAnimatedProperty<IRVec2>,
  startFrame: number,
  endFrame: number,
  tau: number,
): IRVec2 {
  if (prop.type === 'static') {
    return [prop.value[0], prop.value[1]];
  }
  const kfs = prop.keyframes;

  if (kfs.length === 0) {
    return [0, 0];
  }
  if (kfs.length === 1 || endFrame <= kfs[0].frame + 1e-6) {
    return [kfs[0].value[0], kfs[0].value[1]];
  }
  const last = kfs[kfs.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return [last.value[0], last.value[1]];
  }
  const idx = findEnclosingSpanIndex(kfs, startFrame, endFrame);
  const cur = kfs[idx];
  const next = kfs[idx + 1];

  if (cur.hold === true) {
    return [cur.value[0], cur.value[1]];
  }
  const clampedTau = Math.min(1, Math.max(0, tau));
  const frame = startFrame + (endFrame - startFrame) * clampedTau;
  const span = next.frame - cur.frame;
  const progress = span > 1e-9 ? Math.min(1, Math.max(0, (frame - cur.frame) / span)) : 0;
  const eased = solveCubicBezierY(
    cur.outTangent?.x ?? 0,
    cur.outTangent?.y ?? 0,
    next.inTangent?.x ?? 1,
    next.inTangent?.y ?? 1,
    progress,
  );
  const endVal = cur.endValue ?? next.value;

  return [
    cur.value[0] + (endVal[0] - cur.value[0]) * eased,
    cur.value[1] + (endVal[1] - cur.value[1]) * eased,
  ];
}

function collectSortedUniqueFrames(...props: Array<IRAnimatedProperty>): number[] {
  const raw: number[] = [];

  for (const prop of props) {
    if (prop.type === 'keyframed') {
      for (const kf of prop.keyframes) {
        raw.push(kf.frame);
      }
    }
  }
  raw.sort((left, right) => left - right);
  const unique: number[] = [];

  for (const frame of raw) {
    if (unique.length === 0 || frame - unique[unique.length - 1] > 1e-6) {
      unique.push(frame);
    }
  }

  return unique;
}

function areHandlesMatching(left: IRBezierHandle | undefined, right: IRBezierHandle | undefined, defaultVal: number): boolean {
  const lx = left?.x ?? defaultVal;
  const ly = left?.y ?? defaultVal;
  const rx = right?.x ?? defaultVal;
  const ry = right?.y ?? defaultVal;

  return Math.abs(lx - rx) <= 1e-6 && Math.abs(ly - ry) <= 1e-6;
}

interface FittedScalarPiece {
  tauA: number;
  tauB: number;
  frameA: number;
  frameB: number;
  startVal: number;
  endVal: number;
  outTangent?: IRBezierHandle;
  inTangent?: IRBezierHandle;
  errorRatio: number;
}

function fitCubicScalarSubInterval(
  evalFn: (tau: number) => number,
  t0: number,
  t1: number,
  tauA: number,
  tauB: number,
  tolerance: number,
): FittedScalarPiece {
  const frameA = t0 + (t1 - t0) * tauA;
  const frameB = t0 + (t1 - t0) * tauB;
  const y0 = evalFn(tauA);
  const y1 = evalFn(tauB);
  const dy = y1 - y0;

  if (Math.abs(dy) <= 1e-9) {
    let maxFlatErr = 0;

    for (const sigma of COMPOSITION_CHECKPOINTS) {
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

  for (const sigma of COMPOSITION_CHECKPOINTS) {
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

function subdivideAdaptivePieces<TPiece extends { tauA: number; tauB: number; frameA: number; frameB: number; errorRatio: number }>(
  t0: number,
  t1: number,
  maxPieces: number,
  buildPiece: (tauA: number, tauB: number) => TPiece,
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
      const frameMid = t0 + (t1 - t0) * tauMid;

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

function buildScalarPropertyFromTimeline(
  sortedFrames: readonly number[],
  isHoldOnSpan: (t0: number, t1: number) => boolean,
  evalOnSpan: (t0: number, t1: number, tau: number) => number,
  evalRightAtFrame: (frame: number) => number,
): IRAnimatedProperty<number> {
  if (sortedFrames.length <= 1) {
    return { type: 'static', value: evalRightAtFrame(sortedFrames[0] ?? 0) };
  }

  const keyframes: IRKeyframe<number>[] = [];
  let pendingInTangent: IRBezierHandle | undefined;

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];

    if (isHoldOnSpan(t0, t1)) {
      keyframes.push({
        frame: t0,
        value: evalOnSpan(t0, t1, 0),
        hold: true,
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
      });
      pendingInTangent = undefined;
      continue;
    }

    let minSample = Infinity;
    let maxSample = -Infinity;

    for (const tau of [0, 0.25, 0.5, 0.75, 1]) {
      const sample = evalOnSpan(t0, t1, tau);

      minSample = Math.min(minSample, sample);
      maxSample = Math.max(maxSample, sample);
    }
    const scaleMag = Math.max(Math.abs(maxSample - minSample), Math.abs(maxSample), Math.abs(minSample), 1);
    const tolerance = Math.max(1e-4, 5e-4 * scaleMag);
    const pieces = subdivideAdaptivePieces(
      t0,
      t1,
      MAX_COMPOSED_SUBSEGMENTS_PER_SPAN,
      (tauA, tauB) => fitCubicScalarSubInterval(tau => evalOnSpan(t0, t1, tau), t0, t1, tauA, tauB, tolerance),
    );
    const nextRightStart = evalRightAtFrame(t1);

    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const piece = pieces[pIdx];
      const isLast = pIdx === pieces.length - 1;
      const hasDiscontinuity = isLast && Math.abs(piece.endVal - nextRightStart) > 1e-6;

      keyframes.push({
        frame: piece.frameA,
        value: piece.startVal,
        ...(hasDiscontinuity && { endValue: piece.endVal }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(piece.outTangent != null && { outTangent: piece.outTangent }),
      });
      pendingInTangent = piece.inTangent;
    }
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];

  keyframes.push({
    frame: lastFrame,
    value: evalRightAtFrame(lastFrame),
    ...(pendingInTangent != null && { inTangent: pendingInTangent }),
  });

  if (
    keyframes.every(kf =>
      Math.abs(kf.value - keyframes[0].value) <= 1e-9 &&
      (kf.endValue == null || Math.abs(kf.endValue - keyframes[0].value) <= 1e-9) &&
      kf.outTangent == null &&
      kf.inTangent == null)
  ) {
    return { type: 'static', value: keyframes[0].value };
  }

  return { type: 'keyframed', keyframes };
}

/** Multiplies two `IRAnimatedProperty<number>` channels while preserving exact curves and collapsing zero factors. */
export function multiplyAnimatedScalars(
  left: IRAnimatedProperty<number>,
  right: IRAnimatedProperty<number>,
  clampFn?: (value: number) => number,
): IRAnimatedProperty<number> {
  const applyClamp = (v: number): number => (clampFn != null ? clampFn(v) : v);

  if (left.type === 'static' && right.type === 'static') {
    return { type: 'static', value: applyClamp(left.value * right.value) };
  }
  if (left.type === 'static') {
    const factor = left.value;

    if (Math.abs(factor) <= 1e-9) {
      return { type: 'static', value: applyClamp(0) };
    }
    if (Math.abs(factor - 1) <= 1e-9 && clampFn == null) {
      return right;
    }

    return {
      type: 'keyframed',
      keyframes: (right as Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>).keyframes.map(kf => ({
        ...kf,
        value: applyClamp(kf.value * factor),
        ...(kf.endValue != null && { endValue: applyClamp(kf.endValue * factor) }),
      })),
    };
  }
  if (right.type === 'static') {
    return multiplyAnimatedScalars(right, left, clampFn);
  }

  const sortedFrames = collectSortedUniqueFrames(left, right);

  return buildScalarPropertyFromTimeline(
    sortedFrames,
    (t0, t1) => isPropertyHoldOnSubInterval(left, t0, t1) && isPropertyHoldOnSubInterval(right, t0, t1),
    (t0, t1, tau) => applyClamp(sampleScalarOnSubInterval(left, t0, t1, tau) * sampleScalarOnSubInterval(right, t0, t1, tau)),
    frame => applyClamp(sampleAnimatedScalar(left, frame) * sampleAnimatedScalar(right, frame)),
  );
}

/** Adds two `IRAnimatedProperty<number>` channels while preserving exact curves and hold flags. */
export function addAnimatedScalars(
  left: IRAnimatedProperty<number>,
  right: IRAnimatedProperty<number>,
): IRAnimatedProperty<number> {
  if (left.type === 'static' && right.type === 'static') {
    return { type: 'static', value: left.value + right.value };
  }
  if (left.type === 'static') {
    const delta = left.value;

    if (Math.abs(delta) <= 1e-9) {
      return right;
    }

    return {
      type: 'keyframed',
      keyframes: (right as Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>).keyframes.map(kf => ({
        ...kf,
        value: kf.value + delta,
        ...(kf.endValue != null && { endValue: kf.endValue + delta }),
      })),
    };
  }
  if (right.type === 'static') {
    return addAnimatedScalars(right, left);
  }

  const sortedFrames = collectSortedUniqueFrames(left, right);

  return buildScalarPropertyFromTimeline(
    sortedFrames,
    (t0, t1) => isPropertyHoldOnSubInterval(left, t0, t1) && isPropertyHoldOnSubInterval(right, t0, t1),
    (t0, t1, tau) => sampleScalarOnSubInterval(left, t0, t1, tau) + sampleScalarOnSubInterval(right, t0, t1, tau),
    frame => sampleAnimatedScalar(left, frame) + sampleAnimatedScalar(right, frame),
  );
}

function buildVec2PropertyFromTimeline(
  sortedFrames: readonly number[],
  isHoldOnSpan: (t0: number, t1: number) => boolean,
  evalOnSpan: (t0: number, t1: number, tau: number) => IRVec2,
  evalRightAtFrame: (frame: number) => IRVec2,
): IRAnimatedProperty<IRVec2> {
  if (sortedFrames.length <= 1) {
    return { type: 'static', value: evalRightAtFrame(sortedFrames[0] ?? 0) };
  }

  const keyframes: IRKeyframe<IRVec2>[] = [];

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];

    if (isHoldOnSpan(t0, t1)) {
      keyframes.push({ frame: t0, value: evalOnSpan(t0, t1, 0), hold: true });
      continue;
    }

    const p0 = evalOnSpan(t0, t1, 0);
    const p1 = evalOnSpan(t0, t1, 1);
    const spanMag = Math.max(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), 1);
    const tolerance = Math.max(0.05, 1e-3 * spanMag);
    const pieces = subdivideAdaptivePieces(t0, t1, MAX_COMPOSED_SUBSEGMENTS_PER_SPAN, (tauA, tauB) => {
      const frameA = t0 + (t1 - t0) * tauA;
      const frameB = t0 + (t1 - t0) * tauB;
      const vA = evalOnSpan(t0, t1, tauA);
      const vB = evalOnSpan(t0, t1, tauB);
      let maxErr = 0;

      for (const sigma of COMPOSITION_CHECKPOINTS) {
        const exact = evalOnSpan(t0, t1, tauA + (tauB - tauA) * sigma);
        const linX = vA[0] + (vB[0] - vA[0]) * sigma;
        const linY = vA[1] + (vB[1] - vA[1]) * sigma;

        maxErr = Math.max(maxErr, Math.hypot(exact[0] - linX, exact[1] - linY));
      }

      return { tauA, tauB, frameA, frameB, startVec: vA, endVec: vB, errorRatio: maxErr / tolerance };
    });
    const nextRightVec = evalRightAtFrame(t1);

    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const piece = pieces[pIdx];
      const isLast = pIdx === pieces.length - 1;
      const hasJump = isLast && Math.hypot(piece.endVec[0] - nextRightVec[0], piece.endVec[1] - nextRightVec[1]) > 1e-5;

      keyframes.push({
        frame: piece.frameA,
        value: piece.startVec,
        ...(hasJump && { endValue: piece.endVec }),
      });
    }
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];

  keyframes.push({ frame: lastFrame, value: evalRightAtFrame(lastFrame) });

  if (
    keyframes.every(kf =>
      Math.hypot(kf.value[0] - keyframes[0].value[0], kf.value[1] - keyframes[0].value[1]) <= 1e-6 &&
      (kf.endValue == null || Math.hypot(kf.endValue[0] - keyframes[0].value[0], kf.endValue[1] - keyframes[0].value[1]) <= 1e-6))
  ) {
    return { type: 'static', value: keyframes[0].value };
  }

  return { type: 'keyframed', keyframes };
}

/** Combines two 1D `IRAnimatedProperty<number>` channels into `IRAnimatedProperty<IRVec2>` preserving easing and hold. */
export function combineAnimatedAxesToVec2(
  xProp: IRAnimatedProperty<number>,
  yProp: IRAnimatedProperty<number>,
): IRAnimatedProperty<IRVec2> {
  if (xProp.type === 'static' && yProp.type === 'static') {
    return { type: 'static', value: [xProp.value, yProp.value] };
  }
  if (
    xProp.type === 'keyframed' &&
    yProp.type === 'keyframed' &&
    xProp.keyframes.length === yProp.keyframes.length &&
    xProp.keyframes.every((kf, idx) => {
      const other = yProp.keyframes[idx];

      return (
        Math.abs(kf.frame - other.frame) <= 1e-6 &&
        Boolean(kf.hold) === Boolean(other.hold) &&
        areHandlesMatching(kf.inTangent, other.inTangent, 1) &&
        areHandlesMatching(kf.outTangent, other.outTangent, 0)
      );
    })
  ) {
    return {
      type: 'keyframed',
      keyframes: xProp.keyframes.map((xKf, idx) => {
        const yKf = yProp.keyframes[idx];
        const hasEnd = xKf.endValue != null || yKf.endValue != null;
        const nextX = xProp.keyframes[idx + 1]?.value ?? xKf.value;
        const nextY = yProp.keyframes[idx + 1]?.value ?? yKf.value;

        return {
          frame: xKf.frame,
          value: [xKf.value, yKf.value],
          ...(hasEnd && { endValue: [xKf.endValue ?? nextX, yKf.endValue ?? nextY] as IRVec2 }),
          ...(xKf.hold === true && { hold: true }),
          ...(xKf.inTangent != null && { inTangent: xKf.inTangent }),
          ...(xKf.outTangent != null && { outTangent: xKf.outTangent }),
        };
      }),
    };
  }
  if (xProp.type === 'keyframed' && yProp.type === 'static') {
    return {
      type: 'keyframed',
      keyframes: xProp.keyframes.map(({ endValue, ...rest }) => ({
        ...rest,
        value: [rest.value, yProp.value],
        ...(endValue != null && { endValue: [endValue, yProp.value] as IRVec2 }),
      })),
    };
  }
  if (xProp.type === 'static' && yProp.type === 'keyframed') {
    return {
      type: 'keyframed',
      keyframes: yProp.keyframes.map(({ endValue, ...rest }) => ({
        ...rest,
        value: [xProp.value, rest.value],
        ...(endValue != null && { endValue: [xProp.value, endValue] as IRVec2 }),
      })),
    };
  }

  return buildVec2PropertyFromTimeline(
    collectSortedUniqueFrames(xProp, yProp),
    (t0, t1) => isPropertyHoldOnSubInterval(xProp, t0, t1) && isPropertyHoldOnSubInterval(yProp, t0, t1),
    (t0, t1, tau) => [sampleScalarOnSubInterval(xProp, t0, t1, tau), sampleScalarOnSubInterval(yProp, t0, t1, tau)],
    frame => [sampleAnimatedScalar(xProp, frame), sampleAnimatedScalar(yProp, frame)],
  );
}

function multiplyAffine2D(outer: IRAffineTransform, inner: IRAffineTransform): IRAffineTransform {
  const [a1, b1, c1, d1, tx1, ty1] = outer;
  const [a2, b2, c2, d2, tx2, ty2] = inner;

  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * tx2 + c1 * ty2 + tx1,
    b1 * tx2 + d1 * ty2 + ty1,
  ];
}

function computeSingleStepMatrix(
  px: number,
  py: number,
  ax: number,
  ay: number,
  sx: number,
  sy: number,
  rotDeg: number,
  skDeg: number,
  saDeg: number,
): IRAffineTransform {
  // Matches `lottie-web` `TransformPropertyFactory.applyToMatrix`:
  // translate(-a) -> scale(s) -> skewFromAxis(-sk, sa) -> rotate(r) -> translate(p).
  let mat: IRAffineTransform = [sx, 0, 0, sy, -sx * ax, -sy * ay];

  if (Math.abs(skDeg) > 1e-9) {
    const skRad = (-skDeg * Math.PI) / 180;
    const saRad = (saDeg * Math.PI) / 180;
    const cosA = Math.cos(saRad);
    const sinA = Math.sin(saRad);
    const tanSk = Math.tan(skRad);
    const rNeg: IRAffineTransform = [cosA, -sinA, sinA, cosA, 0, 0];
    const shearX: IRAffineTransform = [1, 0, tanSk, 1, 0, 0];
    const rPos: IRAffineTransform = [cosA, sinA, -sinA, cosA, 0, 0];

    mat = multiplyAffine2D(rPos, multiplyAffine2D(shearX, multiplyAffine2D(rNeg, mat)));
  }

  if (Math.abs(rotDeg) > 1e-9) {
    const rad = (rotDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    mat = multiplyAffine2D([cosR, sinR, -sinR, cosR, 0, 0], mat);
  }

  return [mat[0], mat[1], mat[2], mat[3], mat[4] + px, mat[5] + py];
}

function evaluateGroupMatrixAtFrame(groupMatrix: GroupTransformMatrix, frame: number): IRAffineTransform {
  if (groupMatrix.isStatic) {
    return groupMatrix.staticMatrix;
  }
  let acc: IRAffineTransform = IDENTITY_AFFINE;

  for (const step of groupMatrix.steps) {
    const m = computeSingleStepMatrix(
      sampleAnimatedScalar(step.px, frame),
      sampleAnimatedScalar(step.py, frame),
      sampleAnimatedScalar(step.ax, frame),
      sampleAnimatedScalar(step.ay, frame),
      sampleAnimatedScalar(step.sx, frame),
      sampleAnimatedScalar(step.sy, frame),
      sampleAnimatedScalar(step.rotationDeg, frame),
      sampleAnimatedScalar(step.skewDeg, frame),
      sampleAnimatedScalar(step.skewAxisDeg, frame),
    );

    acc = multiplyAffine2D(acc, m);
  }

  return acc;
}

function evaluateGroupMatrixOnSubInterval(
  groupMatrix: GroupTransformMatrix,
  t0: number,
  t1: number,
  tau: number,
): IRAffineTransform {
  if (groupMatrix.isStatic) {
    return groupMatrix.staticMatrix;
  }
  let acc: IRAffineTransform = IDENTITY_AFFINE;

  for (const step of groupMatrix.steps) {
    const m = computeSingleStepMatrix(
      sampleScalarOnSubInterval(step.px, t0, t1, tau),
      sampleScalarOnSubInterval(step.py, t0, t1, tau),
      sampleScalarOnSubInterval(step.ax, t0, t1, tau),
      sampleScalarOnSubInterval(step.ay, t0, t1, tau),
      sampleScalarOnSubInterval(step.sx, t0, t1, tau),
      sampleScalarOnSubInterval(step.sy, t0, t1, tau),
      sampleScalarOnSubInterval(step.rotationDeg, t0, t1, tau),
      sampleScalarOnSubInterval(step.skewDeg, t0, t1, tau),
      sampleScalarOnSubInterval(step.skewAxisDeg, t0, t1, tau),
    );

    acc = multiplyAffine2D(acc, m);
  }

  return acc;
}

function collectMatrixAnimatedProperties(groupMatrix: GroupTransformMatrix): IRAnimatedProperty[] {
  const props: IRAnimatedProperty[] = [];

  for (const step of groupMatrix.steps) {
    props.push(step.px, step.py, step.ax, step.ay, step.sx, step.sy, step.rotationDeg, step.skewDeg, step.skewAxisDeg);
  }

  return props;
}

function isStepStatic(step: ParsedLottieGroupTransform): boolean {
  return (
    step.px.type === 'static' &&
    step.py.type === 'static' &&
    step.ax.type === 'static' &&
    step.ay.type === 'static' &&
    step.sx.type === 'static' &&
    step.sy.type === 'static' &&
    step.rotationDeg.type === 'static' &&
    step.skewDeg.type === 'static' &&
    step.skewAxisDeg.type === 'static'
  );
}

function isStepAxisAligned(step: ParsedLottieGroupTransform): boolean {
  return (
    step.rotationDeg.type === 'static' &&
    Math.abs(step.rotationDeg.value) <= 1e-9 &&
    step.skewDeg.type === 'static' &&
    Math.abs(step.skewDeg.value) <= 1e-9
  );
}

function isAffineIdentity(mat: IRAffineTransform): boolean {
  return (
    Math.abs(mat[0] - 1) <= 1e-9 &&
    Math.abs(mat[1]) <= 1e-9 &&
    Math.abs(mat[2]) <= 1e-9 &&
    Math.abs(mat[3] - 1) <= 1e-9 &&
    Math.abs(mat[4]) <= 1e-9 &&
    Math.abs(mat[5]) <= 1e-9
  );
}

/** Appends a Lottie `Shape.Transform` (`tr`) onto an inherited outer `GroupTransformMatrix`. */
export function composeGroupTransformMatrix(
  outer: GroupTransformMatrix,
  tr: Shape.Transform | null,
): GroupTransformMatrix {
  if (tr == null) {
    return outer;
  }
  const step = parseLottieGroupTransform(tr);
  const steps = [...outer.steps, step];
  const isStatic = outer.isStatic && isStepStatic(step);
  const isAxisAligned = outer.isAxisAligned && isStepAxisAligned(step);
  const stepStaticMat = computeSingleStepMatrix(
    sampleAnimatedScalar(step.px, 0),
    sampleAnimatedScalar(step.py, 0),
    sampleAnimatedScalar(step.ax, 0),
    sampleAnimatedScalar(step.ay, 0),
    sampleAnimatedScalar(step.sx, 0),
    sampleAnimatedScalar(step.sy, 0),
    sampleAnimatedScalar(step.rotationDeg, 0),
    sampleAnimatedScalar(step.skewDeg, 0),
    sampleAnimatedScalar(step.skewAxisDeg, 0),
  );
  const staticMatrix = multiplyAffine2D(outer.staticMatrix, stepStaticMat);
  const isIdentity = isStatic && isAffineIdentity(staticMatrix);

  const localTx = addAnimatedScalars(step.px, multiplyAnimatedScalars(step.ax, step.sx, v => -v));
  const localTy = addAnimatedScalars(step.py, multiplyAnimatedScalars(step.ay, step.sy, v => -v));

  return {
    steps,
    isIdentity,
    isStatic,
    isAxisAligned,
    staticMatrix,
    axisScaleX: isAxisAligned ? multiplyAnimatedScalars(outer.axisScaleX, step.sx) : { type: 'static', value: 1 },
    axisScaleY: isAxisAligned ? multiplyAnimatedScalars(outer.axisScaleY, step.sy) : { type: 'static', value: 1 },
    axisOffsetX: isAxisAligned
      ? addAnimatedScalars(outer.axisOffsetX, multiplyAnimatedScalars(outer.axisScaleX, localTx))
      : { type: 'static', value: 0 },
    axisOffsetY: isAxisAligned
      ? addAnimatedScalars(outer.axisOffsetY, multiplyAnimatedScalars(outer.axisScaleY, localTy))
      : { type: 'static', value: 0 },
  };
}

function applyAffineToPoint(mat: IRAffineTransform, pt: IRVec2): IRVec2 {
  return [
    mat[0] * pt[0] + mat[2] * pt[1] + mat[4],
    mat[1] * pt[0] + mat[3] * pt[1] + mat[5],
  ];
}

/** Transforms a 2D point property `localPoint(t)` into layer space via `M(t) * localPoint(t)`. */
export function transformPointByGroupMatrix(
  groupMatrix: GroupTransformMatrix,
  localPoint: IRAnimatedProperty<IRVec2>,
): IRAnimatedProperty<IRVec2> {
  if (groupMatrix.isIdentity) {
    return localPoint;
  }
  if (groupMatrix.isAxisAligned) {
    const xProp: IRAnimatedProperty<number> = localPoint.type === 'static'
      ? { type: 'static', value: localPoint.value[0] }
      : {
          type: 'keyframed',
          keyframes: localPoint.keyframes.map(({ endValue, ...rest }) => ({
            ...rest,
            value: rest.value[0],
            ...(endValue != null && { endValue: endValue[0] }),
          })),
        };
    const yProp: IRAnimatedProperty<number> = localPoint.type === 'static'
      ? { type: 'static', value: localPoint.value[1] }
      : {
          type: 'keyframed',
          keyframes: localPoint.keyframes.map(({ endValue, ...rest }) => ({
            ...rest,
            value: rest.value[1],
            ...(endValue != null && { endValue: endValue[1] }),
          })),
        };
    const mappedX = addAnimatedScalars(groupMatrix.axisOffsetX, multiplyAnimatedScalars(groupMatrix.axisScaleX, xProp));
    const mappedY = addAnimatedScalars(groupMatrix.axisOffsetY, multiplyAnimatedScalars(groupMatrix.axisScaleY, yProp));

    return combineAnimatedAxesToVec2(mappedX, mappedY);
  }
  if (groupMatrix.isStatic) {
    const mat = groupMatrix.staticMatrix;

    if (localPoint.type === 'static') {
      return { type: 'static', value: applyAffineToPoint(mat, localPoint.value) };
    }

    return {
      type: 'keyframed',
      keyframes: localPoint.keyframes.map(kf => ({
        ...kf,
        value: applyAffineToPoint(mat, kf.value),
        ...(kf.endValue != null && { endValue: applyAffineToPoint(mat, kf.endValue) }),
      })),
    };
  }

  const matrixProps = collectMatrixAnimatedProperties(groupMatrix);
  const allProps = [...matrixProps, localPoint];

  return buildVec2PropertyFromTimeline(
    collectSortedUniqueFrames(...allProps),
    (t0, t1) => allProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1)),
    (t0, t1, tau) => applyAffineToPoint(
      evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau),
      sampleVec2OnSubInterval(localPoint, t0, t1, tau),
    ),
    frame => applyAffineToPoint(evaluateGroupMatrixAtFrame(groupMatrix, frame), sampleVec2AtFrame(localPoint, frame)),
  );
}

/** Extracts `[|col0|, |col1|]` scale magnitudes of `groupMatrix` across time (exact when axis-aligned). */
export function extractGroupScaleMagnitudes(
  groupMatrix: GroupTransformMatrix,
  clampFn?: (value: number) => number,
): { scaleX: IRAnimatedProperty<number>; scaleY: IRAnimatedProperty<number> } {
  const absClamp = (v: number): number => {
    const mag = Math.abs(v);

    return clampFn != null ? clampFn(mag) : mag;
  };

  if (groupMatrix.isAxisAligned) {
    return {
      scaleX: multiplyAnimatedScalars(groupMatrix.axisScaleX, { type: 'static', value: 1 }, absClamp),
      scaleY: multiplyAnimatedScalars(groupMatrix.axisScaleY, { type: 'static', value: 1 }, absClamp),
    };
  }
  if (groupMatrix.isStatic) {
    const [a, b, c, d] = groupMatrix.staticMatrix;

    return {
      scaleX: { type: 'static', value: absClamp(Math.hypot(a, b)) },
      scaleY: { type: 'static', value: absClamp(Math.hypot(c, d)) },
    };
  }

  const matrixProps = collectMatrixAnimatedProperties(groupMatrix);
  const frames = collectSortedUniqueFrames(...matrixProps);
  const allHold = (t0: number, t1: number): boolean => matrixProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1));

  return {
    scaleX: buildScalarPropertyFromTimeline(
      frames,
      allHold,
      (t0, t1, tau) => {
        const m = evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau);

        return absClamp(Math.hypot(m[0], m[1]));
      },
      frame => {
        const m = evaluateGroupMatrixAtFrame(groupMatrix, frame);

        return absClamp(Math.hypot(m[0], m[1]));
      },
    ),
    scaleY: buildScalarPropertyFromTimeline(
      frames,
      allHold,
      (t0, t1, tau) => {
        const m = evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau);

        return absClamp(Math.hypot(m[2], m[3]));
      },
      frame => {
        const m = evaluateGroupMatrixAtFrame(groupMatrix, frame);

        return absClamp(Math.hypot(m[2], m[3]));
      },
    ),
  };
}

function applyLinear2x2ToBezierPath(mat: IRAffineTransform, path: IRBezierPath): IRBezierPath {
  const [a, b, c, d] = mat;

  if (Math.abs(a - 1) <= 1e-9 && Math.abs(b) <= 1e-9 && Math.abs(c) <= 1e-9 && Math.abs(d - 1) <= 1e-9) {
    return cloneBezierPath(path);
  }
  const mapVec = (pt: { x: number; y: number }): { x: number; y: number } => ({
    x: a * pt.x + c * pt.y,
    y: b * pt.x + d * pt.y,
  });

  return {
    closed: path.closed,
    points: path.points.map(mapVec),
    inTangents: path.inTangents.map(mapVec),
    outTangents: path.outTangents.map(mapVec),
  };
}

function cloneBezierPath(path: IRBezierPath): IRBezierPath {
  return {
    closed: path.closed,
    points: path.points.map(pt => ({ x: pt.x, y: pt.y })),
    inTangents: path.inTangents.map(pt => ({ x: pt.x, y: pt.y })),
    outTangents: path.outTangents.map(pt => ({ x: pt.x, y: pt.y })),
  };
}

function haveSameBezierTopology(left: IRBezierPath, right: IRBezierPath): boolean {
  return left.closed === right.closed && left.points.length === right.points.length;
}

function interpolateBezierPath(start: IRBezierPath, end: IRBezierPath, eased: number): IRBezierPath {
  if (!haveSameBezierTopology(start, end) || Math.abs(eased) <= 1e-9) {
    return cloneBezierPath(start);
  }
  if (Math.abs(eased - 1) <= 1e-9) {
    return cloneBezierPath(end);
  }

  return {
    closed: start.closed,
    points: start.points.map((pt, idx) => ({
      x: pt.x + (end.points[idx].x - pt.x) * eased,
      y: pt.y + (end.points[idx].y - pt.y) * eased,
    })),
    inTangents: start.inTangents.map((pt, idx) => ({
      x: pt.x + (end.inTangents[idx].x - pt.x) * eased,
      y: pt.y + (end.inTangents[idx].y - pt.y) * eased,
    })),
    outTangents: start.outTangents.map((pt, idx) => ({
      x: pt.x + (end.outTangents[idx].x - pt.x) * eased,
      y: pt.y + (end.outTangents[idx].y - pt.y) * eased,
    })),
  };
}

function sampleSingleSubpathOnSubInterval(
  prop: IRAnimatedProperty<IRBezierPath[]>,
  startFrame: number,
  endFrame: number,
  tau: number,
): IRBezierPath {
  if (prop.type === 'static') {
    return cloneBezierPath(prop.value[0]);
  }
  const kfs = prop.keyframes;

  if (kfs.length === 1 || endFrame <= kfs[0].frame + 1e-6) {
    return cloneBezierPath(kfs[0].value[0]);
  }
  const last = kfs[kfs.length - 1];

  if (startFrame >= last.frame - 1e-6) {
    return cloneBezierPath(last.value[0]);
  }
  const idx = findEnclosingSpanIndex(kfs, startFrame, endFrame);
  const cur = kfs[idx];
  const next = kfs[idx + 1];

  if (cur.hold === true) {
    return cloneBezierPath(cur.value[0]);
  }
  const clampedTau = Math.min(1, Math.max(0, tau));
  const frame = startFrame + (endFrame - startFrame) * clampedTau;
  const span = next.frame - cur.frame;
  const progress = span > 1e-9 ? Math.min(1, Math.max(0, (frame - cur.frame) / span)) : 0;
  const eased = solveCubicBezierY(
    cur.outTangent?.x ?? 0,
    cur.outTangent?.y ?? 0,
    next.inTangent?.x ?? 1,
    next.inTangent?.y ?? 1,
    progress,
  );

  return interpolateBezierPath(cur.value[0], cur.endValue?.[0] ?? next.value[0], eased);
}

function sampleSingleSubpathAtFrame(prop: IRAnimatedProperty<IRBezierPath[]>, frame: number): IRBezierPath {
  if (prop.type === 'static') {
    return cloneBezierPath(prop.value[0]);
  }
  const kfs = prop.keyframes;

  if (kfs.length === 1 || frame <= kfs[0].frame) {
    return cloneBezierPath(kfs[0].value[0]);
  }
  const last = kfs[kfs.length - 1];

  if (frame >= last.frame) {
    return cloneBezierPath(last.value[0]);
  }
  for (let idx = 0; idx < kfs.length - 1; idx++) {
    const cur = kfs[idx];
    const next = kfs[idx + 1];

    if (frame >= cur.frame && frame < next.frame) {
      if (cur.hold === true) {
        return cloneBezierPath(cur.value[0]);
      }
      const span = next.frame - cur.frame;
      const progress = span > 1e-9 ? (frame - cur.frame) / span : 0;
      const eased = solveCubicBezierY(
        cur.outTangent?.x ?? 0,
        cur.outTangent?.y ?? 0,
        next.inTangent?.x ?? 1,
        next.inTangent?.y ?? 1,
        progress,
      );

      return interpolateBezierPath(cur.value[0], cur.endValue?.[0] ?? next.value[0], eased);
    }
  }

  return cloneBezierPath(last.value[0]);
}

function computeCompoundPathMaxDeviation(
  left: readonly IRBezierPath[],
  right: readonly IRBezierPath[],
): number {
  let maxErr = 0;

  for (let cIdx = 0; cIdx < left.length; cIdx++) {
    const a = left[cIdx];
    const b = right[cIdx];

    if (b == null || !haveSameBezierTopology(a, b)) {
      return Infinity;
    }
    for (let pIdx = 0; pIdx < a.points.length; pIdx++) {
      maxErr = Math.max(
        maxErr,
        Math.hypot(a.points[pIdx].x - b.points[pIdx].x, a.points[pIdx].y - b.points[pIdx].y),
        Math.hypot(a.inTangents[pIdx].x - b.inTangents[pIdx].x, a.inTangents[pIdx].y - b.inTangents[pIdx].y),
        Math.hypot(a.outTangents[pIdx].x - b.outTangents[pIdx].x, a.outTangents[pIdx].y - b.outTangents[pIdx].y),
      );
    }
  }

  return maxErr;
}

function haveSameCompoundTopology(left: readonly IRBezierPath[], right: readonly IRBezierPath[]): boolean {
  return left.length === right.length && left.every((path, idx) => haveSameBezierTopology(path, right[idx]));
}

/**
 * Transforms a group's raw `sh` contours by the linear `2x2` part of `groupMatrix` and merges all contours
 * into one compound `customPaths` property while returning the matching `shape.position` (`[tx(t), ty(t)]`).
 */
export function buildCompoundCustomPathsWithMatrix(
  rawSubpaths: readonly IRAnimatedProperty<IRBezierPath[]>[],
  groupMatrix: GroupTransformMatrix,
): { customPaths: IRAnimatedProperty<IRBezierPath[]>; position: IRAnimatedProperty<IRVec2> } {
  const position = transformPointByGroupMatrix(groupMatrix, { type: 'static', value: [0, 0] });

  // Fast exact path when the linear 2x2 matrix `[a, b, c, d]` is static (covers static scale + static rotation/skew).
  const matrixProps = collectMatrixAnimatedProperties(groupMatrix);
  const linearOnlyProps: IRAnimatedProperty[] = [];

  for (const step of groupMatrix.steps) {
    linearOnlyProps.push(step.sx, step.sy, step.rotationDeg, step.skewDeg, step.skewAxisDeg);
  }
  const hasStaticLinear2x2 = linearOnlyProps.every(prop => prop.type === 'static');

  if (hasStaticLinear2x2) {
    const linearMat = evaluateGroupMatrixAtFrame(groupMatrix, 0);
    const transformedSubpaths = rawSubpaths.map((sub): IRAnimatedProperty<IRBezierPath[]> => {
      if (sub.type === 'static') {
        return { type: 'static', value: sub.value.map(p => applyLinear2x2ToBezierPath(linearMat, p)) };
      }

      return {
        type: 'keyframed',
        keyframes: sub.keyframes.map(kf => ({
          ...kf,
          value: kf.value.map(p => applyLinear2x2ToBezierPath(linearMat, p)),
          ...(kf.endValue != null && { endValue: kf.endValue.map(p => applyLinear2x2ToBezierPath(linearMat, p)) }),
        })),
      };
    });

    return { customPaths: mergeCompoundCustomPaths(transformedSubpaths), position };
  }

  // Exact scale-pop fast path: static `sh` contours under axis-aligned animated scale with matching X/Y schedule!
  if (
    groupMatrix.isAxisAligned &&
    rawSubpaths.every(sub => sub.type === 'static') &&
    groupMatrix.axisScaleX.type === 'keyframed' &&
    groupMatrix.axisScaleY.type === 'keyframed'
  ) {
    const sxKfs = groupMatrix.axisScaleX.keyframes;
    const syKfs = groupMatrix.axisScaleY.keyframes;
    const schedulesMatch =
      sxKfs.length === syKfs.length &&
      sxKfs.every((kf, idx) => {
        const other = syKfs[idx];

        return (
          Math.abs(kf.frame - other.frame) <= 1e-6 &&
          Boolean(kf.hold) === Boolean(other.hold) &&
          areHandlesMatching(kf.inTangent, other.inTangent, 1) &&
          areHandlesMatching(kf.outTangent, other.outTangent, 0)
        );
      });

    if (schedulesMatch) {
      const baseContours = rawSubpaths.flatMap(sub => (sub.type === 'static' ? sub.value : []));

      return {
        position,
        customPaths: {
          type: 'keyframed',
          keyframes: sxKfs.map((xKf, idx) => {
            const yKf = syKfs[idx];
            const matStart: IRAffineTransform = [xKf.value, 0, 0, yKf.value, 0, 0];
            const hasEnd = xKf.endValue != null || yKf.endValue != null;
            const nextX = sxKfs[idx + 1]?.value ?? xKf.value;
            const nextY = syKfs[idx + 1]?.value ?? yKf.value;
            const matEnd: IRAffineTransform = [xKf.endValue ?? nextX, 0, 0, yKf.endValue ?? nextY, 0, 0];

            return {
              frame: xKf.frame,
              value: baseContours.map(p => applyLinear2x2ToBezierPath(matStart, p)),
              ...(hasEnd && xKf.hold !== true && {
                endValue: baseContours.map(p => applyLinear2x2ToBezierPath(matEnd, p)),
              }),
              ...(xKf.hold === true && { hold: true }),
              ...(xKf.inTangent != null && { inTangent: xKf.inTangent }),
              ...(xKf.outTangent != null && { outTangent: xKf.outTangent }),
            };
          }),
        },
      };
    }
  }

  // General dynamic `2x2` matrix + dynamic `sh` contours: adaptive subdivision across combined timeline.
  const allProps = [...matrixProps, ...rawSubpaths];
  const sortedFrames = collectSortedUniqueFrames(...allProps);

  if (sortedFrames.length <= 1) {
    const f0 = sortedFrames[0] ?? 0;
    const m0 = evaluateGroupMatrixAtFrame(groupMatrix, f0);

    return {
      position,
      customPaths: {
        type: 'static',
        value: rawSubpaths.map(sub => applyLinear2x2ToBezierPath(m0, sampleSingleSubpathAtFrame(sub, f0))),
      },
    };
  }

  const keyframes: IRKeyframe<IRBezierPath[]>[] = [];

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];
    const allHold = allProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1));
    const evalCompound = (tau: number): IRBezierPath[] => {
      const mat = evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau);

      return rawSubpaths.map(sub => applyLinear2x2ToBezierPath(mat, sampleSingleSubpathOnSubInterval(sub, t0, t1, tau)));
    };

    if (allHold) {
      keyframes.push({ frame: t0, value: evalCompound(0), hold: true });
      continue;
    }

    const pieces = subdivideAdaptivePieces(t0, t1, MAX_COMPOSED_SUBSEGMENTS_PER_SPAN, (tauA, tauB) => {
      const frameA = t0 + (t1 - t0) * tauA;
      const frameB = t0 + (t1 - t0) * tauB;
      const vA = evalCompound(tauA);
      const vB = evalCompound(tauB);
      let maxErr = 0;

      for (const sigma of COMPOSITION_CHECKPOINTS) {
        const exact = evalCompound(tauA + (tauB - tauA) * sigma);
        const lin = vA.map((startPath, cIdx) => interpolateBezierPath(startPath, vB[cIdx], sigma));

        maxErr = Math.max(maxErr, computeCompoundPathMaxDeviation(exact, lin));
      }

      return { tauA, tauB, frameA, frameB, startPaths: vA, endPaths: vB, errorRatio: maxErr / 0.05 };
    });
    const matRight = evaluateGroupMatrixAtFrame(groupMatrix, t1);
    const nextRightPaths = rawSubpaths.map(sub =>
      applyLinear2x2ToBezierPath(matRight, sampleSingleSubpathAtFrame(sub, t1)),
    );

    for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
      const piece = pieces[pIdx];
      const isLast = pIdx === pieces.length - 1;
      const topologyMatchesEnd = haveSameCompoundTopology(piece.startPaths, piece.endPaths);
      const hasEndJump = isLast && computeCompoundPathMaxDeviation(piece.endPaths, nextRightPaths) > 1e-5;

      if (!topologyMatchesEnd) {
        keyframes.push({ frame: piece.frameA, value: piece.startPaths, hold: true });
      } else {
        const needsEndVal = hasEndJump || (isLast && !haveSameCompoundTopology(piece.startPaths, nextRightPaths));

        keyframes.push({
          frame: piece.frameA,
          value: piece.startPaths,
          ...(needsEndVal && { endValue: piece.endPaths }),
        });
      }
    }
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];
  const matLast = evaluateGroupMatrixAtFrame(groupMatrix, lastFrame);

  keyframes.push({
    frame: lastFrame,
    value: rawSubpaths.map(sub => applyLinear2x2ToBezierPath(matLast, sampleSingleSubpathAtFrame(sub, lastFrame))),
  });

  return { position, customPaths: { type: 'keyframed', keyframes } };
}

/** Merges pre-transformed contour properties into a single compound `IRAnimatedProperty<IRBezierPath[]>`. */
export function mergeCompoundCustomPaths(
  subpaths: readonly IRAnimatedProperty<IRBezierPath[]>[],
): IRAnimatedProperty<IRBezierPath[]> {
  if (subpaths.length === 1) {
    return subpaths[0];
  }
  if (subpaths.every(sub => sub.type === 'static')) {
    return {
      type: 'static',
      value: subpaths.flatMap(sub => (sub.type === 'static' ? sub.value.map(cloneBezierPath) : [])),
    };
  }

  const animatedIndices: number[] = [];

  for (let idx = 0; idx < subpaths.length; idx++) {
    if (subpaths[idx].type === 'keyframed') {
      animatedIndices.push(idx);
    }
  }

  const firstAnim = subpaths[animatedIndices[0]] as Extract<IRAnimatedProperty<IRBezierPath[]>, { type: 'keyframed' }>;
  const canZipDirectly = animatedIndices.every(idx => {
    const candidate = subpaths[idx] as Extract<IRAnimatedProperty<IRBezierPath[]>, { type: 'keyframed' }>;

    return (
      candidate.keyframes.length === firstAnim.keyframes.length &&
      candidate.keyframes.every((kf, kIdx) => {
        const ref = firstAnim.keyframes[kIdx];

        return (
          Math.abs(kf.frame - ref.frame) <= 1e-6 &&
          Boolean(kf.hold) === Boolean(ref.hold) &&
          areHandlesMatching(kf.inTangent, ref.inTangent, 1) &&
          areHandlesMatching(kf.outTangent, ref.outTangent, 0)
        );
      })
    );
  });

  if (canZipDirectly) {
    const keyframes: IRKeyframe<IRBezierPath[]>[] = firstAnim.keyframes.map((refKf, kIdx) => {
      const startContours = subpaths.map(sub =>
        (sub.type === 'static' ? cloneBezierPath(sub.value[0]) : cloneBezierPath(sub.keyframes[kIdx].value[0])),
      );
      const hasAnyEnd = animatedIndices.some(idx =>
        (subpaths[idx] as Extract<IRAnimatedProperty<IRBezierPath[]>, { type: 'keyframed' }>).keyframes[kIdx].endValue != null,
      );
      const hasNext = kIdx + 1 < firstAnim.keyframes.length;
      const endContours = hasNext || hasAnyEnd
        ? subpaths.map(sub => {
            if (sub.type === 'static') {
              return cloneBezierPath(sub.value[0]);
            }
            const curKf = sub.keyframes[kIdx];
            const nextKf = sub.keyframes[kIdx + 1];

            return cloneBezierPath(curKf.endValue?.[0] ?? nextKf?.value[0] ?? curKf.value[0]);
          })
        : undefined;
      const forceHold =
        refKf.hold === true ||
        (endContours != null && !haveSameCompoundTopology(startContours, endContours));

      return {
        frame: refKf.frame,
        value: startContours,
        ...(hasAnyEnd && endContours != null && !forceHold && { endValue: endContours }),
        ...(forceHold && { hold: true }),
        ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
        ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
      };
    });

    return { type: 'keyframed', keyframes };
  }

  return buildCompoundCustomPathsWithMatrix(subpaths, IDENTITY_GROUP_MATRIX).customPaths;
}
