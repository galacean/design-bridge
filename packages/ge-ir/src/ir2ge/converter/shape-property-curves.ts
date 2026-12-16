import type { IRAnimatedProperty, IRColor, IRShape, IRVec2 } from '@galacean/animation-ir';
import { clampUnit, roundNumber } from '../../common/math';
import {
  buildSortedSpanKnots,
  collectUniqueKeyframeFrames,
  composeScalarSpanKeyframes,
  DEFAULT_IN_TANGENT,
  DEFAULT_OUT_TANGENT,
  findEnclosingScalarSegmentIndex,
  findInteriorZeroCrossings,
  hasAnimatedScalarVariation,
  isScalarPropertyConstantOnSpan,
  sampleScalarPropertyOnSpan,
  sampleScalarPropertyRightLimit,
  subdivideScalarCubicPieces,
  type FittedScalarCubicPiece,
} from '../../common/scalar-curve';
import type { IRToGETimeContext } from './bezier';

const MAX_SCALAR_FIT_DEPTH = 11;
const MIN_WIRE_TIME_DELTA = 0.0003;

interface FittedScalarPropertyResult {
  property: IRAnimatedProperty<number>;
  approximated: boolean;
}

export function hasAnimatedVec2Variation(property: IRAnimatedProperty<IRVec2> | undefined): boolean {
  if (property?.type !== 'keyframed' || property.keyframes.length < 2) {
    return false;
  }
  const first = property.keyframes[0].value;

  return property.keyframes.some(
    kf =>
      Math.abs(kf.value[0] - first[0]) > 1e-6 ||
      Math.abs(kf.value[1] - first[1]) > 1e-6 ||
      (kf.endValue != null &&
        (Math.abs(kf.endValue[0] - first[0]) > 1e-6 || Math.abs(kf.endValue[1] - first[1]) > 1e-6)),
  );
}

export function hasAnimatedColorVariation(property: IRAnimatedProperty<IRColor> | undefined): boolean {
  if (property?.type !== 'keyframed' || property.keyframes.length < 2) {
    return false;
  }
  const first = property.keyframes[0].value;

  return property.keyframes.some(kf =>
    kf.value.some((v, idx) => Math.abs(v - first[idx]) > 1e-6) ||
    (kf.endValue != null && kf.endValue.some((v, idx) => Math.abs(v - first[idx]) > 1e-6)),
  );
}

export function mapScalarProperty(property: IRAnimatedProperty<number>, scale: number): IRAnimatedProperty<number> {
  if (property.type === 'static') {
    return { type: 'static', value: property.value * scale };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(kf => ({
      ...kf,
      value: kf.value * scale,
      ...(kf.endValue != null && { endValue: kf.endValue * scale }),
    })),
  };
}

export function extractColorChannelProperty(
  colorProp: IRAnimatedProperty<IRColor>,
  channelIndex: 0 | 1 | 2 | 3,
): IRAnimatedProperty<number> {
  if (colorProp.type === 'static') {
    return { type: 'static', value: colorProp.value[channelIndex] };
  }

  return {
    type: 'keyframed',
    keyframes: colorProp.keyframes.map(({ endValue, value, ...rest }) => ({
      ...rest,
      value: value[channelIndex],
      ...(endValue != null && { endValue: endValue[channelIndex] }),
    })),
  };
}

export function createWireTimeSplitGuard(
  t0: number,
  t1: number,
  timeContext: IRToGETimeContext,
): (tauA: number, mid: number, tauB: number) => boolean {
  const spanFrames = Math.max(1, timeContext.outFrame - timeContext.inFrame);

  return (tauA, mid, tauB) => {
    const normA = roundNumber((t0 + (t1 - t0) * tauA - timeContext.inFrame) / spanFrames, 4);
    const normMid = roundNumber((t0 + (t1 - t0) * mid - timeContext.inFrame) / spanFrames, 4);
    const normB = roundNumber((t0 + (t1 - t0) * tauB - timeContext.inFrame) / spanFrames, 4);

    return normMid - normA >= MIN_WIRE_TIME_DELTA && normB - normMid >= MIN_WIRE_TIME_DELTA;
  };
}

function tryExactScaledSpanPiece(
  activeProp: IRAnimatedProperty<number>,
  constantFactor: number,
  t0: number,
  t1: number,
): FittedScalarCubicPiece | undefined {
  if (activeProp.type !== 'keyframed' || activeProp.keyframes.length < 2) {
    return undefined;
  }
  const idx = findEnclosingScalarSegmentIndex(activeProp.keyframes, 0.5 * (t0 + t1));
  const cur = activeProp.keyframes[idx];
  const next = activeProp.keyframes[idx + 1];

  if (cur.hold === true || Math.abs(cur.frame - t0) > 1e-5 || Math.abs(next.frame - t1) > 1e-5) {
    return undefined;
  }

  return {
    tauA: 0,
    tauB: 1,
    valA: cur.value * constantFactor,
    valB: (cur.endValue ?? next.value) * constantFactor,
    outTangent: cur.outTangent ?? DEFAULT_OUT_TANGENT,
    inTangent: next.inTangent ?? DEFAULT_IN_TANGENT,
  };
}

export function composeAlphaProductProperty(
  alphaProp: IRAnimatedProperty<number>,
  opacityProp: IRAnimatedProperty<number>,
  timeContext: IRToGETimeContext,
): FittedScalarPropertyResult {
  if (!hasAnimatedScalarVariation(opacityProp)) {
    const op = opacityProp.type === 'static' ? opacityProp.value : opacityProp.keyframes[0].value;

    return { property: mapScalarProperty(alphaProp, op), approximated: false };
  }
  if (!hasAnimatedScalarVariation(alphaProp)) {
    const a = alphaProp.type === 'static' ? alphaProp.value : alphaProp.keyframes[0].value;

    return { property: mapScalarProperty(opacityProp, a), approximated: false };
  }

  const frames = collectUniqueKeyframeFrames([alphaProp, opacityProp]);

  if (frames.length < 2) {
    return {
      property: {
        type: 'static',
        value: sampleScalarPropertyRightLimit(alphaProp, 0) * sampleScalarPropertyRightLimit(opacityProp, 0),
      },
      approximated: false,
    };
  }

  const evalProductOnSpan = (t0: number, t1: number, tau: number): number =>
    sampleScalarPropertyOnSpan(alphaProp, t0, t1, tau) * sampleScalarPropertyOnSpan(opacityProp, t0, t1, tau);

  const composed = composeScalarSpanKeyframes({
    frames,
    isConstantSpan: (t0, t1) =>
      isScalarPropertyConstantOnSpan(alphaProp, t0, t1) && isScalarPropertyConstantOnSpan(opacityProp, t0, t1),
    evalOnSpan: evalProductOnSpan,
    evalRightAtTerminal: frame =>
      sampleScalarPropertyRightLimit(alphaProp, frame) * sampleScalarPropertyRightLimit(opacityProp, frame),
    fitSpanPieces: (t0, t1) => {
      if (isScalarPropertyConstantOnSpan(alphaProp, t0, t1)) {
        const exact = tryExactScaledSpanPiece(opacityProp, sampleScalarPropertyOnSpan(alphaProp, t0, t1, 0), t0, t1);

        if (exact != null) {
          return { ok: true, pieces: [exact] };
        }
      }
      if (isScalarPropertyConstantOnSpan(opacityProp, t0, t1)) {
        const exact = tryExactScaledSpanPiece(alphaProp, sampleScalarPropertyOnSpan(opacityProp, t0, t1, 0), t0, t1);

        if (exact != null) {
          return { ok: true, pieces: [exact] };
        }
      }

      const evalFn = (tau: number): number => evalProductOnSpan(t0, t1, tau);

      return subdivideScalarCubicPieces({
        evalFn,
        tolerance: 1e-4,
        tauA: 0,
        tauB: 1,
        maxDepth: MAX_SCALAR_FIT_DEPTH,
        canSplit: createWireTimeSplitGuard(t0, t1, timeContext),
        valueBounds: { min: 0, max: 1 },
      });
    },
  });

  return {
    property: { type: 'keyframed', keyframes: composed.keyframes },
    approximated: !composed.ok,
  };
}

export function buildRectangleRoundnessProperty(
  shapeData: Extract<IRShape, { primitiveType: 'rectangle' }>,
  timeContext: IRToGETimeContext,
): FittedScalarPropertyResult | undefined {
  const corner = shapeData.cornerRadius;

  if (corner == null) {
    return undefined;
  }
  const hasPositiveCorner = corner.type === 'static'
    ? corner.value > 1e-6
    : corner.keyframes.some(kf => kf.value > 1e-6 || (kf.endValue != null && kf.endValue > 1e-6));

  if (!hasPositiveCorner) {
    return undefined;
  }
  const cornerAnimated = hasAnimatedScalarVariation(corner);
  const widthAnimated = hasAnimatedScalarVariation(shapeData.width);
  const heightAnimated = hasAnimatedScalarVariation(shapeData.height);

  if (!cornerAnimated && !widthAnimated && !heightAnimated) {
    return undefined;
  }
  if (corner.type === 'keyframed' && !widthAnimated && !heightAnimated) {
    const w = shapeData.width.type === 'static' ? shapeData.width.value : shapeData.width.keyframes[0].value;
    const h = shapeData.height.type === 'static' ? shapeData.height.value : shapeData.height.keyframes[0].value;
    const maxRadius = Math.min(w, h) / 2;

    if (maxRadius <= 0) {
      return undefined;
    }
    const staysUnclamped = corner.keyframes.every((kf, idx) => {
      if (
        kf.value < -1e-6 ||
        kf.value > maxRadius + 1e-6 ||
        (kf.endValue != null && (kf.endValue < -1e-6 || kf.endValue > maxRadius + 1e-6))
      ) {
        return false;
      }
      const next = corner.keyframes[idx + 1];

      if (next == null || kf.hold === true) {
        return true;
      }
      // Cubic Bezier convex hull check guarantees interior values never overshoot [0, maxRadius] (0..100%).
      const v0 = kf.value;
      const v1 = kf.endValue ?? next.value;
      const cp1 = v0 + (v1 - v0) * (kf.outTangent?.y ?? DEFAULT_OUT_TANGENT.y);
      const cp2 = v0 + (v1 - v0) * (next.inTangent?.y ?? DEFAULT_IN_TANGENT.y);

      return cp1 >= -1e-6 && cp1 <= maxRadius + 1e-6 && cp2 >= -1e-6 && cp2 <= maxRadius + 1e-6;
    });

    if (staysUnclamped) {
      return {
        property: {
          type: 'keyframed',
          keyframes: corner.keyframes.map(({ endValue, value, ...rest }) => ({
            ...rest,
            value: clampUnit(value / maxRadius) * 100,
            ...(endValue != null && { endValue: clampUnit(endValue / maxRadius) * 100 }),
          })),
        },
        approximated: false,
      };
    }
  }

  const frames = collectUniqueKeyframeFrames([shapeData.width, shapeData.height, corner]);

  if (frames.length < 2) {
    return undefined;
  }

  const evalMaxRadiusOnSpan = (t0: number, t1: number, tau: number): number =>
    0.5 * Math.min(
      sampleScalarPropertyOnSpan(shapeData.width, t0, t1, tau),
      sampleScalarPropertyOnSpan(shapeData.height, t0, t1, tau),
    );
  const evalRoundnessOnSpan = (t0: number, t1: number, tau: number): number => {
    const maxRadius = evalMaxRadiusOnSpan(t0, t1, tau);

    if (maxRadius <= 1e-9) {
      return 0;
    }
    const r = sampleScalarPropertyOnSpan(corner, t0, t1, tau);

    return clampUnit(r / maxRadius) * 100;
  };
  const evalRoundnessRightAt = (frame: number): number => {
    const maxRadius = 0.5 * Math.min(
      sampleScalarPropertyRightLimit(shapeData.width, frame),
      sampleScalarPropertyRightLimit(shapeData.height, frame),
    );

    if (maxRadius <= 1e-9) {
      return 0;
    }
    const r = sampleScalarPropertyRightLimit(corner, frame);

    return clampUnit(r / maxRadius) * 100;
  };

  const composed = composeScalarSpanKeyframes({
    frames,
    isConstantSpan: (t0, t1) =>
      isScalarPropertyConstantOnSpan(shapeData.width, t0, t1) &&
      isScalarPropertyConstantOnSpan(shapeData.height, t0, t1) &&
      isScalarPropertyConstantOnSpan(corner, t0, t1),
    evalOnSpan: evalRoundnessOnSpan,
    evalRightAtTerminal: evalRoundnessRightAt,
    fitSpanPieces: (t0, t1) => {
      const kinks = [
        ...findInteriorZeroCrossings(
          tau =>
            sampleScalarPropertyOnSpan(shapeData.width, t0, t1, tau) -
            sampleScalarPropertyOnSpan(shapeData.height, t0, t1, tau),
        ),
        ...findInteriorZeroCrossings(
          tau => sampleScalarPropertyOnSpan(corner, t0, t1, tau) - evalMaxRadiusOnSpan(t0, t1, tau),
        ),
      ];
      const spanFrames = Math.max(1, timeContext.outFrame - timeContext.inFrame);
      const minTauGap = Math.max(1e-4, (MIN_WIRE_TIME_DELTA * spanFrames) / Math.max(1e-6, t1 - t0));
      const knots = buildSortedSpanKnots(kinks, minTauGap);
      const pieces: FittedScalarCubicPiece[] = [];
      const evalFn = (tau: number): number => evalRoundnessOnSpan(t0, t1, tau);
      const canSplit = createWireTimeSplitGuard(t0, t1, timeContext);
      let spanOk = true;

      for (let k = 0; k + 1 < knots.length; k++) {
        const fit = subdivideScalarCubicPieces({
          evalFn,
          isPointAccurate: (tau, fittedPct) => {
            const maxRadius = evalMaxRadiusOnSpan(t0, t1, tau);

            if (maxRadius <= 1e-6) {
              return Math.abs(fittedPct) <= 0.05;
            }
            const targetPx = Math.min(Math.max(sampleScalarPropertyOnSpan(corner, t0, t1, tau), 0), maxRadius);
            const fittedPx = (fittedPct / 100) * maxRadius;

            return Math.abs(fittedPx - targetPx) <= 0.01;
          },
          tauA: knots[k],
          tauB: knots[k + 1],
          maxDepth: MAX_SCALAR_FIT_DEPTH,
          canSplit,
          valueBounds: { min: 0, max: 100 },
        });

        if (!fit.ok) {
          spanOk = false;
        }
        pieces.push(...fit.pieces);
      }

      return { ok: spanOk, pieces };
    },
  });

  return {
    property: { type: 'keyframed', keyframes: composed.keyframes },
    approximated: !composed.ok,
  };
}
