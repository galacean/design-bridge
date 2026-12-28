import type {
  IRAffineTransform, IRAnimatedProperty, IRBezierHandle, IRBezierPath,
  IRKeyframe, IRVec2,
} from '@galacean/animation-ir';
import type { Shape } from '@lottie-animation-community/lottie-types';
import {
  DEFAULT_FIT_CHECKPOINTS,
  collectSortedKeyframeFrames,
  fitCubicScalarSubInterval,
  haveMatchingKeyframeSchedules,
  isPropertyHoldOnSubInterval,
  sampleIRPropertyAtFrame,
  sampleIRPropertyOnSubInterval,
  sampleIRScalarAtFrame,
  sampleIRScalarOnSubInterval,
  sampleIRVec2AtFrame,
  sampleIRVec2OnSubInterval,
  subdivideAdaptivePieces,
} from '../../common/ir-property-sampling';
import { parseLottieGroupTransform, type ParsedLottieGroupTransform } from '../parser/parse-lottie-shape-property';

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

export function extractVec2AxisProperty(
  property: IRAnimatedProperty<IRVec2>,
  axis: 0 | 1,
  scale = 1,
): IRAnimatedProperty<number> {
  if (property.type === 'static') {
    return { type: 'static', value: property.value[axis] * scale };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(({ endValue, value, ...rest }) => ({
      ...rest,
      value: value[axis] * scale,
      ...(endValue != null && { endValue: endValue[axis] * scale }),
    })),
  };
}

export function buildScalarPropertyFromTimeline(
  sortedFrames: readonly number[],
  isHoldOnSpan: (t0: number, t1: number) => boolean,
  evalOnSpan: (t0: number, t1: number, tau: number) => number,
  evalRightAtFrame: (frame: number) => number,
  options?: {
    tolerance?: number;
    collectSpanKinkTaus?: (t0: number, t1: number) => number[];
  },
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
    const tolerance = options?.tolerance ?? Math.max(1e-4, 5e-4 * scaleMag);
    const kinks = options?.collectSpanKinkTaus?.(t0, t1) ?? [];
    const knots = [0];

    for (const kink of [...kinks].sort((a, b) => a - b)) {
      if (kink - knots[knots.length - 1] > 1e-4 && 1 - kink > 1e-4) {
        knots.push(kink);
      }
    }
    knots.push(1);

    const nextRightStart = index + 2 < sortedFrames.length
      ? evalOnSpan(t1, sortedFrames[index + 2], 0)
      : evalRightAtFrame(t1);
    const maxPiecesPerSub = Math.max(4, Math.floor(MAX_COMPOSED_SUBSEGMENTS_PER_SPAN / (knots.length - 1)));

    for (let k = 0; k + 1 < knots.length; k++) {
      const kA = knots[k];
      const kB = knots[k + 1];
      const subT0 = t0 + (t1 - t0) * kA;
      const subT1 = t0 + (t1 - t0) * kB;
      const evalSub = (localTau: number): number => evalOnSpan(t0, t1, kA + (kB - kA) * localTau);
      const vA = evalSub(0);
      const vB = evalSub(1);
      const isFlatSub =
        Math.abs(vB - vA) <= 1e-6 &&
        DEFAULT_FIT_CHECKPOINTS.every(sigma => Math.abs(evalSub(sigma) - vA) <= 1e-6);

      if (isFlatSub) {
        keyframes.push({
          frame: subT0,
          value: vA,
          hold: true,
          ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        });
        pendingInTangent = undefined;
        continue;
      }

      const pieces = subdivideAdaptivePieces(
        subT0,
        subT1,
        maxPiecesPerSub,
        (tauA, tauB) => fitCubicScalarSubInterval(evalSub, subT0, subT1, tauA, tauB, tolerance),
      );

      for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
        const piece = pieces[pIdx];
        const isSpanTail = k === knots.length - 2 && pIdx === pieces.length - 1;
        const hasDiscontinuity = isSpanTail && Math.abs(piece.endVal - nextRightStart) > 1e-6;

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

  const sortedFrames = collectSortedKeyframeFrames([left, right]);

  return buildScalarPropertyFromTimeline(
    sortedFrames,
    (t0, t1) => isPropertyHoldOnSubInterval(left, t0, t1) && isPropertyHoldOnSubInterval(right, t0, t1),
    (t0, t1, tau) => applyClamp(
      sampleIRScalarOnSubInterval(left, 0, t0, t1, tau) * sampleIRScalarOnSubInterval(right, 0, t0, t1, tau),
    ),
    frame => applyClamp(sampleIRScalarAtFrame(left, 0, frame) * sampleIRScalarAtFrame(right, 0, frame)),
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

  const sortedFrames = collectSortedKeyframeFrames([left, right]);

  return buildScalarPropertyFromTimeline(
    sortedFrames,
    (t0, t1) => isPropertyHoldOnSubInterval(left, t0, t1) && isPropertyHoldOnSubInterval(right, t0, t1),
    (t0, t1, tau) => sampleIRScalarOnSubInterval(left, 0, t0, t1, tau) + sampleIRScalarOnSubInterval(right, 0, t0, t1, tau),
    frame => sampleIRScalarAtFrame(left, 0, frame) + sampleIRScalarAtFrame(right, 0, frame),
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

      for (const sigma of DEFAULT_FIT_CHECKPOINTS) {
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
    haveMatchingKeyframeSchedules([xProp.keyframes, yProp.keyframes])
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
    collectSortedKeyframeFrames([xProp, yProp]),
    (t0, t1) => isPropertyHoldOnSubInterval(xProp, t0, t1) && isPropertyHoldOnSubInterval(yProp, t0, t1),
    (t0, t1, tau) => [
      sampleIRScalarOnSubInterval(xProp, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(yProp, 0, t0, t1, tau),
    ],
    frame => [sampleIRScalarAtFrame(xProp, 0, frame), sampleIRScalarAtFrame(yProp, 0, frame)],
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

export function evaluateGroupMatrixAtFrame(groupMatrix: GroupTransformMatrix, frame: number): IRAffineTransform {
  if (groupMatrix.isStatic) {
    return groupMatrix.staticMatrix;
  }
  let acc: IRAffineTransform = IDENTITY_AFFINE;

  for (const step of groupMatrix.steps) {
    const m = computeSingleStepMatrix(
      sampleIRScalarAtFrame(step.px, 0, frame),
      sampleIRScalarAtFrame(step.py, 0, frame),
      sampleIRScalarAtFrame(step.ax, 0, frame),
      sampleIRScalarAtFrame(step.ay, 0, frame),
      sampleIRScalarAtFrame(step.sx, 1, frame),
      sampleIRScalarAtFrame(step.sy, 1, frame),
      sampleIRScalarAtFrame(step.rotationDeg, 0, frame),
      sampleIRScalarAtFrame(step.skewDeg, 0, frame),
      sampleIRScalarAtFrame(step.skewAxisDeg, 0, frame),
    );

    acc = multiplyAffine2D(acc, m);
  }

  return acc;
}

export function evaluateGroupMatrixOnSubInterval(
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
      sampleIRScalarOnSubInterval(step.px, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.py, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.ax, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.ay, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.sx, 1, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.sy, 1, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.rotationDeg, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.skewDeg, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(step.skewAxisDeg, 0, t0, t1, tau),
    );

    acc = multiplyAffine2D(acc, m);
  }

  return acc;
}

export function collectMatrixAnimatedProperties(groupMatrix: GroupTransformMatrix): IRAnimatedProperty[] {
  const props: IRAnimatedProperty[] = [];

  for (const step of groupMatrix.steps) {
    props.push(step.px, step.py, step.ax, step.ay, step.sx, step.sy, step.rotationDeg, step.skewDeg, step.skewAxisDeg);
  }

  return props;
}

export function collectMatrixLinearProperties(groupMatrix: GroupTransformMatrix): IRAnimatedProperty[] {
  const props: IRAnimatedProperty[] = [];

  for (const step of groupMatrix.steps) {
    props.push(step.sx, step.sy, step.rotationDeg, step.skewDeg, step.skewAxisDeg);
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
    sampleIRScalarAtFrame(step.px, 0, 0),
    sampleIRScalarAtFrame(step.py, 0, 0),
    sampleIRScalarAtFrame(step.ax, 0, 0),
    sampleIRScalarAtFrame(step.ay, 0, 0),
    sampleIRScalarAtFrame(step.sx, 1, 0),
    sampleIRScalarAtFrame(step.sy, 1, 0),
    sampleIRScalarAtFrame(step.rotationDeg, 0, 0),
    sampleIRScalarAtFrame(step.skewDeg, 0, 0),
    sampleIRScalarAtFrame(step.skewAxisDeg, 0, 0),
  );
  const staticMatrix = multiplyAffine2D(outer.staticMatrix, stepStaticMat);
  const isIdentity = isStatic && isAffineIdentity(staticMatrix);

  if (!isAxisAligned) {
    return {
      steps,
      isIdentity,
      isStatic,
      isAxisAligned: false,
      staticMatrix,
      axisScaleX: { type: 'static', value: 1 },
      axisScaleY: { type: 'static', value: 1 },
      axisOffsetX: { type: 'static', value: 0 },
      axisOffsetY: { type: 'static', value: 0 },
    };
  }

  const localTx = addAnimatedScalars(step.px, multiplyAnimatedScalars(step.ax, step.sx, v => -v));
  const localTy = addAnimatedScalars(step.py, multiplyAnimatedScalars(step.ay, step.sy, v => -v));

  return {
    steps,
    isIdentity,
    isStatic,
    isAxisAligned: true,
    staticMatrix,
    axisScaleX: multiplyAnimatedScalars(outer.axisScaleX, step.sx),
    axisScaleY: multiplyAnimatedScalars(outer.axisScaleY, step.sy),
    axisOffsetX: addAnimatedScalars(outer.axisOffsetX, multiplyAnimatedScalars(outer.axisScaleX, localTx)),
    axisOffsetY: addAnimatedScalars(outer.axisOffsetY, multiplyAnimatedScalars(outer.axisScaleY, localTy)),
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
    const xProp = extractVec2AxisProperty(localPoint, 0);
    const yProp = extractVec2AxisProperty(localPoint, 1);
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
    collectSortedKeyframeFrames(allProps),
    (t0, t1) => allProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1)),
    (t0, t1, tau) => applyAffineToPoint(
      evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau),
      sampleIRVec2OnSubInterval(localPoint, [0, 0], t0, t1, tau),
    ),
    frame => applyAffineToPoint(
      evaluateGroupMatrixAtFrame(groupMatrix, frame),
      sampleIRVec2AtFrame(localPoint, [0, 0], frame),
    ),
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

  const matrixProps = collectMatrixLinearProperties(groupMatrix);
  const frames = collectSortedKeyframeFrames(matrixProps);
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

function cloneBezierPath(path: IRBezierPath): IRBezierPath {
  return {
    closed: path.closed,
    points: path.points.map(pt => ({ x: pt.x, y: pt.y })),
    inTangents: path.inTangents.map(pt => ({ x: pt.x, y: pt.y })),
    outTangents: path.outTangents.map(pt => ({ x: pt.x, y: pt.y })),
  };
}

function applyAffineToBezierPath(
  mat: IRAffineTransform,
  path: IRBezierPath,
  includeTranslation: boolean,
): IRBezierPath {
  const [a, b, c, d, rawTx, rawTy] = mat;
  const tx = includeTranslation ? rawTx : 0;
  const ty = includeTranslation ? rawTy : 0;

  if (
    Math.abs(a - 1) <= 1e-9 &&
    Math.abs(b) <= 1e-9 &&
    Math.abs(c) <= 1e-9 &&
    Math.abs(d - 1) <= 1e-9 &&
    Math.abs(tx) <= 1e-9 &&
    Math.abs(ty) <= 1e-9
  ) {
    return cloneBezierPath(path);
  }
  const mapPoint = (pt: { x: number; y: number }): { x: number; y: number } => {
    const x = a * pt.x + c * pt.y + tx;
    const y = b * pt.x + d * pt.y + ty;

    return { x: Math.abs(x) <= 1e-12 ? 0 : x, y: Math.abs(y) <= 1e-12 ? 0 : y };
  };
  const mapTangent = (pt: { x: number; y: number }): { x: number; y: number } => {
    const x = a * pt.x + c * pt.y;
    const y = b * pt.x + d * pt.y;

    return { x: Math.abs(x) <= 1e-12 ? 0 : x, y: Math.abs(y) <= 1e-12 ? 0 : y };
  };

  return {
    closed: path.closed,
    points: path.points.map(mapPoint),
    inTangents: path.inTangents.map(mapTangent),
    outTangents: path.outTangents.map(mapTangent),
  };
}

export function applyFullAffineToBezierPath(mat: IRAffineTransform, path: IRBezierPath): IRBezierPath {
  return applyAffineToBezierPath(mat, path, true);
}

function haveSameBezierTopology(left: IRBezierPath, right: IRBezierPath): boolean {
  return left.closed === right.closed && left.points.length === right.points.length;
}

function haveSameCompoundTopology(left: readonly IRBezierPath[], right: readonly IRBezierPath[]): boolean {
  return left.length === right.length && left.every((path, idx) => haveSameBezierTopology(path, right[idx]));
}

export function interpolateBezierPath(start: IRBezierPath, end: IRBezierPath, eased: number): IRBezierPath {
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

function interpolateCompoundPaths(
  start: IRBezierPath[],
  end: IRBezierPath[],
  eased: number,
): IRBezierPath[] {
  if (!haveSameCompoundTopology(start, end)) {
    return start.map(cloneBezierPath);
  }

  return start.map((path, idx) => interpolateBezierPath(path, end[idx], eased));
}

function cloneCompoundPaths(paths: IRBezierPath[]): IRBezierPath[] {
  return paths.map(cloneBezierPath);
}

export function sampleSingleSubpathOnSubInterval(
  prop: IRAnimatedProperty<IRBezierPath[]>,
  startFrame: number,
  endFrame: number,
  tau: number,
): IRBezierPath {
  return sampleIRPropertyOnSubInterval(
    prop,
    [],
    startFrame,
    endFrame,
    tau,
    interpolateCompoundPaths,
    cloneCompoundPaths,
  )[0];
}

export function sampleSingleSubpathAtFrame(prop: IRAnimatedProperty<IRBezierPath[]>, frame: number): IRBezierPath {
  return sampleIRPropertyAtFrame(prop, [], frame, interpolateCompoundPaths, cloneCompoundPaths)[0];
}

export function computeCompoundPathMaxDeviation(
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

/**
 * Adaptively samples an `IRBezierPath[]` trajectory across `sortedFrames` into linear/hold/endValue keyframes,
 * optionally splitting each span at topology or kink transitions (`getSubIntervalTaus`).
 */
export function sampleAdaptiveBezierPathTimeline(options: {
  sortedFrames: readonly number[];
  isHoldOnSpan: (t0: number, t1: number) => boolean;
  evalOnSpan: (t0: number, t1: number, tau: number) => IRBezierPath[];
  evalRightAtFrame: (frame: number) => IRBezierPath[];
  getSubIntervalTaus?: (t0: number, t1: number, evalSpan: (tau: number) => IRBezierPath[]) => number[];
  maxSubsegmentsPerSpan?: number;
  tolerancePx?: number;
}): IRAnimatedProperty<IRBezierPath[]> {
  const {
    sortedFrames,
    isHoldOnSpan,
    evalOnSpan,
    evalRightAtFrame,
    getSubIntervalTaus,
    maxSubsegmentsPerSpan = MAX_COMPOSED_SUBSEGMENTS_PER_SPAN,
    tolerancePx = 0.05,
  } = options;

  if (sortedFrames.length <= 1) {
    return { type: 'static', value: evalRightAtFrame(sortedFrames[0] ?? 0) };
  }

  const keyframes: IRKeyframe<IRBezierPath[]>[] = [];

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];
    const evalSpan = (tau: number): IRBezierPath[] => evalOnSpan(t0, t1, tau);

    if (isHoldOnSpan(t0, t1)) {
      keyframes.push({ frame: t0, value: evalSpan(0), hold: true });
      continue;
    }

    const subTaus = getSubIntervalTaus != null ? getSubIntervalTaus(t0, t1, evalSpan) : [0, 1];
    const maxPiecesPerSub = Math.max(4, Math.floor(maxSubsegmentsPerSpan / (subTaus.length - 1)));
    const nextSpanStart = index + 2 < sortedFrames.length
      ? evalOnSpan(t1, sortedFrames[index + 2], 0)
      : evalRightAtFrame(t1);

    for (let subIdx = 0; subIdx < subTaus.length - 1; subIdx++) {
      const subTauA = subTaus[subIdx];
      const subTauB = subTaus[subIdx + 1];
      const subSpan = subTauB - subTauA;
      const subT0 = t0 + (t1 - t0) * subTauA;
      const subT1 = t0 + (t1 - t0) * subTauB;
      const boundaryEps = Math.min(1e-5, subSpan * 0.01);
      const startRaw = evalSpan(subTauA);
      const startInner = evalSpan(subTauA + boundaryEps);
      const endRaw = evalSpan(subTauB);
      const endInner = evalSpan(subTauB - boundaryEps);
      // Sample open-interval one-sided limits whenever a boundary point switches topology (e.g., 0% empty -> open or open -> 100% closed).
      const useLeftLimitAtStart = !haveSameCompoundTopology(startRaw, startInner);
      const interiorRef = useLeftLimitAtStart ? startInner : startRaw;
      const useRightLimitAtEnd = subIdx < subTaus.length - 2 || !haveSameCompoundTopology(interiorRef, endRaw);
      const evalSub = (localTau: number): IRBezierPath[] => {
        if (localTau <= 0) {
          return useLeftLimitAtStart ? startInner : startRaw;
        }
        if (localTau >= 1) {
          return useRightLimitAtEnd ? endInner : endRaw;
        }

        return evalSpan(subTauA + subSpan * localTau);
      };

      const pieces = subdivideAdaptivePieces(subT0, subT1, maxPiecesPerSub, (tauA, tauB) => {
        const frameA = subT0 + (subT1 - subT0) * tauA;
        const frameB = subT0 + (subT1 - subT0) * tauB;
        const vA = evalSub(tauA);
        const vB = evalSub(tauB);
        let maxErr = 0;

        if (!haveSameCompoundTopology(vA, vB)) {
          maxErr = Infinity;
        } else {
          for (const sigma of DEFAULT_FIT_CHECKPOINTS) {
            const exact = evalSub(tauA + (tauB - tauA) * sigma);
            const lin = vA.map((startPath, cIdx) => interpolateBezierPath(startPath, vB[cIdx], sigma));

            maxErr = Math.max(maxErr, computeCompoundPathMaxDeviation(exact, lin));
          }
        }

        return {
          tauA,
          tauB,
          frameA,
          frameB,
          startPaths: vA,
          endPaths: vB,
          errorRatio: maxErr / tolerancePx,
        };
      });

      const nextRightPaths = subIdx === subTaus.length - 2 ? nextSpanStart : evalSpan(subTauB);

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
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];

  keyframes.push({ frame: lastFrame, value: evalRightAtFrame(lastFrame) });

  // Ensure every non-hold segment satisfies IR topology compatibility with its immediate successor.
  for (let idx = 0; idx + 1 < keyframes.length; idx++) {
    const cur = keyframes[idx];
    const next = keyframes[idx + 1];

    if (cur.hold !== true && cur.endValue == null && !haveSameCompoundTopology(cur.value, next.value)) {
      keyframes[idx] = { ...cur, hold: true };
    }
  }

  return { type: 'keyframed', keyframes };
}

function buildCompoundCustomPathsWithMatrix(
  rawSubpaths: readonly IRAnimatedProperty<IRBezierPath[]>[],
  groupMatrix: GroupTransformMatrix,
): { customPaths: IRAnimatedProperty<IRBezierPath[]>; position: IRAnimatedProperty<IRVec2> } {
  const position = transformPointByGroupMatrix(groupMatrix, { type: 'static', value: [0, 0] });
  const linearOnlyProps = collectMatrixLinearProperties(groupMatrix);
  const hasStaticLinear2x2 = linearOnlyProps.every(prop => prop.type === 'static');

  if (hasStaticLinear2x2) {
    const linearMat = evaluateGroupMatrixAtFrame(groupMatrix, 0);
    const transformedSubpaths = rawSubpaths.map((sub): IRAnimatedProperty<IRBezierPath[]> => {
      if (sub.type === 'static') {
        return { type: 'static', value: sub.value.map(p => applyAffineToBezierPath(linearMat, p, false)) };
      }

      return {
        type: 'keyframed',
        keyframes: sub.keyframes.map(kf => ({
          ...kf,
          value: kf.value.map(p => applyAffineToBezierPath(linearMat, p, false)),
          ...(kf.endValue != null && { endValue: kf.endValue.map(p => applyAffineToBezierPath(linearMat, p, false)) }),
        })),
      };
    });

    return { customPaths: mergeCompoundCustomPaths(transformedSubpaths), position };
  }

  // Exact scale-pop fast path: static `sh` contours under axis-aligned animated scale with matching X/Y schedule.
  if (
    groupMatrix.isAxisAligned &&
    rawSubpaths.every(sub => sub.type === 'static') &&
    groupMatrix.axisScaleX.type === 'keyframed' &&
    groupMatrix.axisScaleY.type === 'keyframed' &&
    haveMatchingKeyframeSchedules([groupMatrix.axisScaleX.keyframes, groupMatrix.axisScaleY.keyframes])
  ) {
    const sxKfs = groupMatrix.axisScaleX.keyframes;
    const syKfs = groupMatrix.axisScaleY.keyframes;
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
            value: baseContours.map(p => applyAffineToBezierPath(matStart, p, false)),
            ...(hasEnd && xKf.hold !== true && {
              endValue: baseContours.map(p => applyAffineToBezierPath(matEnd, p, false)),
            }),
            ...(xKf.hold === true && { hold: true }),
            ...(xKf.inTangent != null && { inTangent: xKf.inTangent }),
            ...(xKf.outTangent != null && { outTangent: xKf.outTangent }),
          };
        }),
      },
    };
  }

  return { position, customPaths: sampleCompoundCustomPathsWithMatrix(rawSubpaths, groupMatrix) };
}

function sampleCompoundCustomPathsWithMatrix(
  rawSubpaths: readonly IRAnimatedProperty<IRBezierPath[]>[],
  groupMatrix: GroupTransformMatrix,
): IRAnimatedProperty<IRBezierPath[]> {
  const allProps = [...collectMatrixAnimatedProperties(groupMatrix), ...rawSubpaths];
  const sortedFrames = collectSortedKeyframeFrames(allProps);

  return sampleAdaptiveBezierPathTimeline({
    sortedFrames,
    isHoldOnSpan: (t0, t1) => allProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1)),
    evalOnSpan: (t0, t1, tau) => {
      const mat = evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau);

      return rawSubpaths.flatMap(sub =>
        sampleIRPropertyOnSubInterval(
          sub,
          [],
          t0,
          t1,
          tau,
          interpolateCompoundPaths,
          cloneCompoundPaths,
        ).map(path => applyAffineToBezierPath(mat, path, false)),
      );
    },
    evalRightAtFrame: frame => {
      const mat = evaluateGroupMatrixAtFrame(groupMatrix, frame);

      return rawSubpaths.flatMap(sub =>
        sampleIRPropertyAtFrame(
          sub,
          [],
          frame,
          interpolateCompoundPaths,
          cloneCompoundPaths,
        ).map(path => applyAffineToBezierPath(mat, path, false)),
      );
    },
  });
}

function mergeCompoundCustomPaths(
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

  const animatedKeyframes = subpaths
    .filter((sub): sub is Extract<IRAnimatedProperty<IRBezierPath[]>, { type: 'keyframed' }> => sub.type === 'keyframed')
    .map(sub => sub.keyframes);

  if (haveMatchingKeyframeSchedules(animatedKeyframes)) {
    const firstAnim = animatedKeyframes[0];
    const keyframes: IRKeyframe<IRBezierPath[]>[] = firstAnim.map((refKf, kIdx) => {
      const startContours = subpaths.flatMap(sub =>
        (sub.type === 'static' ? sub.value.map(cloneBezierPath) : sub.keyframes[kIdx].value.map(cloneBezierPath)),
      );
      const hasAnyEnd = animatedKeyframes.some(kfs => kfs[kIdx].endValue != null);
      const hasNext = kIdx + 1 < firstAnim.length;
      const endContours = hasNext || hasAnyEnd
        ? subpaths.flatMap(sub => {
            if (sub.type === 'static') {
              return sub.value.map(cloneBezierPath);
            }
            const curKf = sub.keyframes[kIdx];
            const nextKf = sub.keyframes[kIdx + 1];

            return (curKf.endValue ?? nextKf?.value ?? curKf.value).map(cloneBezierPath);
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

  return sampleCompoundCustomPathsWithMatrix(subpaths, IDENTITY_GROUP_MATRIX);
}

function transformSingleSubpathByFullGroupMatrix(
  rawSubpath: IRAnimatedProperty<IRBezierPath[]>,
  groupMatrix: GroupTransformMatrix,
): IRAnimatedProperty<IRBezierPath[]> {
  if (groupMatrix.isIdentity) {
    return rawSubpath;
  }
  if (groupMatrix.isStatic) {
    const mat = groupMatrix.staticMatrix;

    if (rawSubpath.type === 'static') {
      return { type: 'static', value: rawSubpath.value.map(p => applyFullAffineToBezierPath(mat, p)) };
    }

    return {
      type: 'keyframed',
      keyframes: rawSubpath.keyframes.map(kf => ({
        ...kf,
        value: kf.value.map(p => applyFullAffineToBezierPath(mat, p)),
        ...(kf.endValue != null && { endValue: kf.endValue.map(p => applyFullAffineToBezierPath(mat, p)) }),
      })),
    };
  }

  const allProps = [...collectMatrixAnimatedProperties(groupMatrix), rawSubpath];
  const sortedFrames = collectSortedKeyframeFrames(allProps);

  return sampleAdaptiveBezierPathTimeline({
    sortedFrames,
    isHoldOnSpan: (t0, t1) => allProps.every(p => isPropertyHoldOnSubInterval(p, t0, t1)),
    evalOnSpan: (t0, t1, tau) => {
      const mat = evaluateGroupMatrixOnSubInterval(groupMatrix, t0, t1, tau);

      return [applyFullAffineToBezierPath(mat, sampleSingleSubpathOnSubInterval(rawSubpath, t0, t1, tau))];
    },
    evalRightAtFrame: frame => {
      const mat = evaluateGroupMatrixAtFrame(groupMatrix, frame);

      return [applyFullAffineToBezierPath(mat, sampleSingleSubpathAtFrame(rawSubpath, frame))];
    },
  });
}

/**
 * Merges multiple subpaths that share one style/trim scope into a single compound `customPaths` property,
 * preserving shared group `position` when all subpaths share the same `GroupTransformMatrix` and baking
 * full sub-group affine transforms into vertices when subpaths come from distinct child groups.
 */
export function buildCompoundCustomPathsFromSubpaths(
  entries: readonly { rawPath: IRAnimatedProperty<IRBezierPath[]>; matrix: GroupTransformMatrix }[],
): { customPaths: IRAnimatedProperty<IRBezierPath[]>; position: IRAnimatedProperty<IRVec2> } {
  const sharedMatrix = entries[0].matrix;

  if (entries.every(entry => entry.matrix === sharedMatrix)) {
    return buildCompoundCustomPathsWithMatrix(
      entries.map(entry => entry.rawPath),
      sharedMatrix,
    );
  }

  const transformed = entries.map(entry => transformSingleSubpathByFullGroupMatrix(entry.rawPath, entry.matrix));

  return {
    customPaths: mergeCompoundCustomPaths(transformed),
    position: { type: 'static', value: [0, 0] },
  };
}
