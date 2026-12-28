import type { IRAnimatedProperty, IRBezierPath, IRKeyframe } from '@galacean/animation-ir';
import { clampNonNegative, solveCubicBezierY } from '../../common/bezier-math';
import {
  DEFAULT_FIT_CHECKPOINTS,
  collectSortedKeyframeFrames,
  haveMatchingKeyframeSchedules,
  isPropertyHoldOnSubInterval,
  sampleIRScalarAtFrame,
  sampleIRScalarOnSubInterval,
  sampleIRVec2AtFrame,
  sampleIRVec2OnSubInterval,
} from '../../common/ir-property-sampling';
import type { LottieShapeElement } from '../../conversion';
import {
  parseLottieAnimatedAxis,
  parseLottieAnimatedScalar,
  parseLottieAnimatedVec2,
  readInitialLottieScalar,
} from '../parser/parse-lottie-shape-property';
import {
  computeCompoundPathMaxDeviation,
  interpolateBezierPath,
  sampleAdaptiveBezierPathTimeline,
} from './compose-lottie-shape-transform';

export type ParametricShapeElement = Extract<LottieShapeElement, { ty: 'el' | 'rc' | 'sr' }>;

const BEZIER_CIRCLE_KAPPA = 0.5522847498307933;
const DEG_TO_RAD = Math.PI / 180;
const MAX_PARAMETRIC_SUBSEGMENTS_PER_SPAN = 64;
const PARAMETRIC_DEVIATION_TOLERANCE_PX = 0.05;

function reverseClosedBezierPath(path: IRBezierPath): IRBezierPath {
  const count = path.points.length;

  if (count <= 1) {
    return path;
  }
  const points = [path.points[0]];
  const inTangents = [path.outTangents[0]];
  const outTangents = [path.inTangents[0]];

  for (let index = count - 1; index >= 1; index--) {
    points.push(path.points[index]);
    inTangents.push(path.outTangents[index]);
    outTangents.push(path.inTangents[index]);
  }

  return { points, inTangents, outTangents, closed: true };
}

function buildEllipseBezierAt(cx: number, cy: number, rx: number, ry: number, clockwise: boolean): IRBezierPath {
  const sign = clockwise ? 1 : -1;
  const kx = rx * BEZIER_CIRCLE_KAPPA * sign;
  const ky = ry * BEZIER_CIRCLE_KAPPA;

  return {
    closed: true,
    points: [
      { x: cx, y: cy - ry },
      { x: cx + rx * sign, y: cy },
      { x: cx, y: cy + ry },
      { x: cx - rx * sign, y: cy },
    ],
    inTangents: [
      { x: -kx, y: 0 },
      { x: 0, y: -ky },
      { x: kx, y: 0 },
      { x: 0, y: ky },
    ],
    outTangents: [
      { x: kx, y: 0 },
      { x: 0, y: ky },
      { x: -kx, y: 0 },
      { x: 0, y: -ky },
    ],
  };
}

function buildRectangleBezierAt(
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  rawRadius: number,
  useEightVertices: boolean,
  clockwise: boolean,
): IRBezierPath {
  if (!useEightVertices) {
    const sharpCw: IRBezierPath = {
      closed: true,
      points: [
        { x: cx + halfW, y: cy - halfH },
        { x: cx + halfW, y: cy + halfH },
        { x: cx - halfW, y: cy + halfH },
        { x: cx - halfW, y: cy - halfH },
      ],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    };

    return clockwise ? sharpCw : reverseClosedBezierPath(sharpCw);
  }

  const round = Math.min(halfW, halfH, Math.max(0, rawRadius));
  const k = round * BEZIER_CIRCLE_KAPPA;
  const roundedCw: IRBezierPath = {
    closed: true,
    points: [
      { x: cx + halfW, y: cy - halfH + round },
      { x: cx + halfW, y: cy + halfH - round },
      { x: cx + halfW - round, y: cy + halfH },
      { x: cx - halfW + round, y: cy + halfH },
      { x: cx - halfW, y: cy + halfH - round },
      { x: cx - halfW, y: cy - halfH + round },
      { x: cx - halfW + round, y: cy - halfH },
      { x: cx + halfW - round, y: cy - halfH },
    ],
    inTangents: [
      { x: 0, y: -k },
      { x: 0, y: 0 },
      { x: k, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: k },
      { x: 0, y: 0 },
      { x: -k, y: 0 },
      { x: 0, y: 0 },
    ],
    outTangents: [
      { x: 0, y: 0 },
      { x: 0, y: k },
      { x: 0, y: 0 },
      { x: -k, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: -k },
      { x: 0, y: 0 },
      { x: k, y: 0 },
    ],
  };

  return clockwise ? roundedCw : reverseClosedBezierPath(roundedCw);
}

function buildPolyStarBezierAt(params: {
  cx: number;
  cy: number;
  pointCount: number;
  rotationDeg: number;
  outerRadius: number;
  innerRadius: number;
  outerRoundness: number;
  innerRoundness: number;
  isPolygon: boolean;
  clockwise: boolean;
}): IRBezierPath {
  const {
    cx,
    cy,
    pointCount,
    rotationDeg,
    outerRadius,
    innerRadius,
    outerRoundness,
    innerRoundness,
    isPolygon,
    clockwise,
  } = params;
  const numPts = isPolygon ? pointCount : pointCount * 2;
  const stepAngle = (Math.PI * 2) / numPts;
  const dir = clockwise ? 1 : -1;
  const outerPerim = isPolygon
    ? (2 * Math.PI * outerRadius) / (numPts * 4)
    : (2 * Math.PI * outerRadius) / (numPts * 2);
  const innerPerim = (2 * Math.PI * innerRadius) / (numPts * 2);
  let currentAngle = -Math.PI * 0.5 + rotationDeg * DEG_TO_RAD;
  let useOuter = true;
  const points: Array<{ x: number; y: number }> = [];
  const inTangents: Array<{ x: number; y: number }> = [];
  const outTangents: Array<{ x: number; y: number }> = [];

  for (let index = 0; index < numPts; index++) {
    const rad = isPolygon || useOuter ? outerRadius : innerRadius;
    const roundness = isPolygon || useOuter ? outerRoundness : innerRoundness;
    const perim = isPolygon || useOuter ? outerPerim : innerPerim;
    const dx = rad * Math.cos(currentAngle);
    const dy = rad * Math.sin(currentAngle);
    const len = Math.hypot(dx, dy);
    const ox = len > 1e-12 ? dy / len : 0;
    const oy = len > 1e-12 ? -dx / len : 0;
    const scale = perim * roundness * dir;

    points.push({ x: cx + dx, y: cy + dy });
    outTangents.push({ x: -ox * scale, y: -oy * scale });
    inTangents.push({ x: ox * scale, y: oy * scale });
    if (!isPolygon) {
      useOuter = !useOuter;
    }
    currentAngle += stepAngle * dir;
  }

  return { points, inTangents, outTangents, closed: true };
}

function evaluateAnimatedBezierSubpath(
  props: readonly IRAnimatedProperty[],
  evalOnSpan: (t0: number, t1: number, tau: number) => IRBezierPath,
  evalRightAtFrame: (frame: number) => IRBezierPath,
  isAffineInParameters = false,
): IRAnimatedProperty<IRBezierPath[]> {
  const animated = props.filter(
    (prop): prop is Extract<IRAnimatedProperty, { type: 'keyframed' }> => prop.type === 'keyframed',
  );

  if (animated.length === 0) {
    return { type: 'static', value: [evalRightAtFrame(0)] };
  }

  const primary = animated[0];
  const sameSchedule = haveMatchingKeyframeSchedules(animated.map(prop => prop.keyframes));

  // Fast exact path ONLY when every segment's vertex trajectory is genuinely affine in the shared easing curve.
  if (sameSchedule) {
    let allSegmentsLinearInParameters = true;

    if (!isAffineInParameters) {
      for (let idx = 0; idx < primary.keyframes.length - 1; idx++) {
        const startKf = primary.keyframes[idx];
        const nextKf = primary.keyframes[idx + 1];

        if (startKf.hold === true) {
          continue;
        }
        const v0 = evalOnSpan(startKf.frame, nextKf.frame, 0);
        const v1 = evalOnSpan(startKf.frame, nextKf.frame, 1);
        const ox = startKf.outTangent?.x ?? 0;
        const oy = startKf.outTangent?.y ?? 0;
        const ix = nextKf.inTangent?.x ?? 1;
        const iy = nextKf.inTangent?.y ?? 1;

        for (const sigma of DEFAULT_FIT_CHECKPOINTS) {
          const eased = solveCubicBezierY(ox, oy, ix, iy, sigma);
          const predicted = [interpolateBezierPath(v0, v1, eased)];
          const actual = [evalOnSpan(startKf.frame, nextKf.frame, sigma)];

          if (computeCompoundPathMaxDeviation(predicted, actual) > PARAMETRIC_DEVIATION_TOLERANCE_PX) {
            allSegmentsLinearInParameters = false;

            break;
          }
        }
        if (!allSegmentsLinearInParameters) {
          break;
        }
      }
    }

    if (allSegmentsLinearInParameters) {
      const keyframes: IRKeyframe<IRBezierPath[]>[] = primary.keyframes.map((refKf, idx) => {
        const nextKf = primary.keyframes[idx + 1];
        const hasDiscontinuity = animated.some(prop => prop.keyframes[idx].endValue != null);

        return {
          frame: refKf.frame,
          value: [evalRightAtFrame(refKf.frame)],
          ...(hasDiscontinuity && refKf.hold !== true && nextKf != null && {
            endValue: [evalOnSpan(refKf.frame, nextKf.frame, 1)],
          }),
          ...(refKf.hold === true && { hold: true }),
          ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
          ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
        };
      });

      return { type: 'keyframed', keyframes };
    }
  }

  const sortedFrames = collectSortedKeyframeFrames(props);

  return sampleAdaptiveBezierPathTimeline({
    sortedFrames,
    isHoldOnSpan: (t0, t1) => props.every(prop => isPropertyHoldOnSubInterval(prop, t0, t1)),
    evalOnSpan: (t0, t1, tau) => [evalOnSpan(t0, t1, tau)],
    evalRightAtFrame: frame => [evalRightAtFrame(frame)],
    maxSubsegmentsPerSpan: MAX_PARAMETRIC_SUBSEGMENTS_PER_SPAN,
    tolerancePx: PARAMETRIC_DEVIATION_TOLERANCE_PX,
  });
}

/** Converts a Lottie parametric primitive (`el`, `rc`, `sr`) into an equivalent 1-contour cubic Bezier property. */
export function convertParametricToBezierSubpath(
  geometry: ParametricShapeElement,
): IRAnimatedProperty<IRBezierPath[]> {
  const center = parseLottieAnimatedVec2(geometry.p, [0, 0], 1, 1);

  if (geometry.ty === 'el') {
    const clockwise = geometry.d !== 3;
    const rx = parseLottieAnimatedAxis(geometry.s, 0, 100, 0.5, clampNonNegative);
    const ry = parseLottieAnimatedAxis(geometry.s, 1, 100, 0.5, clampNonNegative);

    return evaluateAnimatedBezierSubpath(
      [center, rx, ry],
      (t0, t1, tau) => {
        const [cx, cy] = sampleIRVec2OnSubInterval(center, [0, 0], t0, t1, tau);

        return buildEllipseBezierAt(
          cx,
          cy,
          sampleIRScalarOnSubInterval(rx, 0, t0, t1, tau),
          sampleIRScalarOnSubInterval(ry, 0, t0, t1, tau),
          clockwise,
        );
      },
      frame => {
        const [cx, cy] = sampleIRVec2AtFrame(center, [0, 0], frame);

        return buildEllipseBezierAt(
          cx,
          cy,
          sampleIRScalarAtFrame(rx, 0, frame),
          sampleIRScalarAtFrame(ry, 0, frame),
          clockwise,
        );
      },
      true,
    );
  }

  if (geometry.ty === 'rc') {
    // Matches `lottie-web` `RectShapeProperty`: `if (this.d === 2 || this.d === 1)` clockwise, else counter-clockwise.
    const rawDirection: number | undefined = geometry.d;
    const clockwise = rawDirection === 1 || rawDirection === 2;
    const halfW = parseLottieAnimatedAxis(geometry.s, 0, 100, 0.5, clampNonNegative);
    const halfH = parseLottieAnimatedAxis(geometry.s, 1, 100, 0.5, clampNonNegative);
    const cornerRadius = parseLottieAnimatedScalar(geometry.r, 0, 1, clampNonNegative);
    const useEightVertices = cornerRadius.type === 'keyframed' || cornerRadius.value > 0;

    return evaluateAnimatedBezierSubpath(
      [center, halfW, halfH, cornerRadius],
      (t0, t1, tau) => {
        const [cx, cy] = sampleIRVec2OnSubInterval(center, [0, 0], t0, t1, tau);

        return buildRectangleBezierAt(
          cx,
          cy,
          sampleIRScalarOnSubInterval(halfW, 0, t0, t1, tau),
          sampleIRScalarOnSubInterval(halfH, 0, t0, t1, tau),
          sampleIRScalarOnSubInterval(cornerRadius, 0, t0, t1, tau),
          useEightVertices,
          clockwise,
        );
      },
      frame => {
        const [cx, cy] = sampleIRVec2AtFrame(center, [0, 0], frame);

        return buildRectangleBezierAt(
          cx,
          cy,
          sampleIRScalarAtFrame(halfW, 0, frame),
          sampleIRScalarAtFrame(halfH, 0, frame),
          sampleIRScalarAtFrame(cornerRadius, 0, frame),
          useEightVertices,
          clockwise,
        );
      },
      !useEightVertices,
    );
  }

  const clockwise = geometry.d !== 3;
  const pointCount = Math.max(2, Math.floor(readInitialLottieScalar(geometry.pt, 5)));
  const rotationDeg = parseLottieAnimatedScalar(geometry.r, 0, 1);
  const outerRadius = parseLottieAnimatedScalar(geometry.or, 50, 1, clampNonNegative);
  const outerRoundness = parseLottieAnimatedScalar(geometry.os, 0, 0.01);
  const isPolygon = ('sy' in geometry && geometry.sy === 2) || !('ir' in geometry) || geometry.ir == null;
  const innerRadius = !isPolygon && 'ir' in geometry
    ? parseLottieAnimatedScalar(geometry.ir, 0, 1, clampNonNegative)
    : { type: 'static' as const, value: 0 };
  const innerRoundness = !isPolygon && 'is' in geometry
    ? parseLottieAnimatedScalar(geometry.is, 0, 0.01)
    : { type: 'static' as const, value: 0 };

  return evaluateAnimatedBezierSubpath(
    [center, rotationDeg, outerRadius, innerRadius, outerRoundness, innerRoundness],
    (t0, t1, tau) => {
      const [cx, cy] = sampleIRVec2OnSubInterval(center, [0, 0], t0, t1, tau);

      return buildPolyStarBezierAt({
        cx,
        cy,
        pointCount,
        rotationDeg: sampleIRScalarOnSubInterval(rotationDeg, 0, t0, t1, tau),
        outerRadius: sampleIRScalarOnSubInterval(outerRadius, 0, t0, t1, tau),
        innerRadius: sampleIRScalarOnSubInterval(innerRadius, 0, t0, t1, tau),
        outerRoundness: sampleIRScalarOnSubInterval(outerRoundness, 0, t0, t1, tau),
        innerRoundness: sampleIRScalarOnSubInterval(innerRoundness, 0, t0, t1, tau),
        isPolygon,
        clockwise,
      });
    },
    frame => {
      const [cx, cy] = sampleIRVec2AtFrame(center, [0, 0], frame);

      return buildPolyStarBezierAt({
        cx,
        cy,
        pointCount,
        rotationDeg: sampleIRScalarAtFrame(rotationDeg, 0, frame),
        outerRadius: sampleIRScalarAtFrame(outerRadius, 0, frame),
        innerRadius: sampleIRScalarAtFrame(innerRadius, 0, frame),
        outerRoundness: sampleIRScalarAtFrame(outerRoundness, 0, frame),
        innerRoundness: sampleIRScalarAtFrame(innerRoundness, 0, frame),
        isPolygon,
        clockwise,
      });
    },
  );
}
