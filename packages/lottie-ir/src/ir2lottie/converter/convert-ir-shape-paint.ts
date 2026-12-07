import {
  IRFillRule, IRLineCap, IRLineJoin, IRPaintType,
  type IRAffineTransform, type IRAnimatedProperty, type IRColor,
  type IRGradientColorStop, type IRGradientPaint,
  type IRPropertyValue, type IRShapePaint, type IRShapeStroke, type IRSolidPaint, type IRVec2,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { AnimatedProperty, FillRule, LineCap, LineJoin, Shape } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import {
  appendPreBoundaryHoldStep,
  buildMappedKeyframeSequence,
  clampUnit,
  collectSortedKeyframeFrames,
  convertIRScalarProperty,
  convertIRVec2Property,
  hasPropertyDiscontinuityAtFrame,
  roundLottieNumber,
  sampleIRScalarOnSubInterval,
  sampleIRScalarPropertyAtFrame,
  sampleIRVec2AtFrame,
  sampleIRVec2OnSubInterval,
  type KeyframeConversionMeta,
} from './convert-ir-keyframe';

export interface ShapePaintConversionContext {
  shapePath: string;
  layerId: string;
  diagnostics: ConversionDiagnostic[];
}

function mapIRFillRuleToLottie(fillRule: IRFillRule | undefined): FillRule.Value {
  return fillRule === IRFillRule.EvenOdd ? 2 : 1;
}

function mapIRLineCapToLottie(cap: IRLineCap): LineCap.Value {
  switch (cap) {
    case IRLineCap.Round:
      return 2;
    case IRLineCap.Square:
      return 3;
    case IRLineCap.Butt:
      return 1;
  }
}

function mapIRLineJoinToLottie(join: IRLineJoin): LineJoin.Value {
  switch (join) {
    case IRLineJoin.Round:
      return 2;
    case IRLineJoin.Bevel:
      return 3;
    case IRLineJoin.Miter:
      return 1;
  }
}

function isPropertyHoldOnSubInterval<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  startFrame: number,
  endFrame: number,
): boolean {
  if (property == null || property.type === 'static') {
    return true;
  }
  const keyframes = property.keyframes;

  if (keyframes.length <= 1 || endFrame <= keyframes[0].frame + 1e-6) {
    return true;
  }
  if (startFrame >= keyframes[keyframes.length - 1].frame - 1e-6) {
    return true;
  }

  const midFrame = 0.5 * (startFrame + endFrame);

  for (let index = 0; index < keyframes.length - 1; index++) {
    if (midFrame >= keyframes[index].frame && midFrame < keyframes[index + 1].frame) {
      return keyframes[index].hold === true;
    }
  }

  return false;
}

const FIT_CHECKPOINTS = [0.05, 0.15, 0.25, 0.5, 0.75, 0.85, 0.95] as const;
const MAX_ADAPTIVE_SEGMENTS_PER_SPAN = 512;

interface AdaptiveSubInterval<TPayload> {
  tauA: number;
  tauB: number;
  frameA: number;
  frameB: number;
  errorRatio: number;
  payload: TPayload;
}

function subdivideIntervalByMaxError<TPayload>(
  t0: number,
  t1: number,
  evaluateSubInterval: (tauA: number, tauB: number, frameA: number, frameB: number) => {
    errorRatio: number;
    payload: TPayload;
  },
): { payloads: TPayload[]; exceededTolerance: boolean } {
  const makeSegment = (tauA: number, tauB: number): AdaptiveSubInterval<TPayload> => {
    const frameA = roundLottieNumber(t0 + (t1 - t0) * tauA);
    const frameB = roundLottieNumber(t0 + (t1 - t0) * tauB);
    const { errorRatio, payload } = evaluateSubInterval(tauA, tauB, frameA, frameB);

    return { tauA, tauB, frameA, frameB, errorRatio, payload };
  };

  const segments: AdaptiveSubInterval<TPayload>[] = [makeSegment(0, 1)];

  while (segments.length < MAX_ADAPTIVE_SEGMENTS_PER_SPAN) {
    let worstIndex = -1;
    let worstRatio = 1;

    for (let index = 0; index < segments.length; index++) {
      const seg = segments[index];

      if (seg.errorRatio <= worstRatio) {
        continue;
      }
      const tauMid = 0.5 * (seg.tauA + seg.tauB);
      const frameMid = roundLottieNumber(t0 + (t1 - t0) * tauMid);

      if (frameMid > seg.frameA + 1e-5 && seg.frameB > frameMid + 1e-5) {
        worstRatio = seg.errorRatio;
        worstIndex = index;
      }
    }

    if (worstIndex === -1) {
      break;
    }

    const target = segments[worstIndex];
    const tauMid = 0.5 * (target.tauA + target.tauB);

    segments.splice(worstIndex, 1, makeSegment(target.tauA, tauMid), makeSegment(tauMid, target.tauB));
  }

  segments.sort((left, right) => left.tauA - right.tauA);

  return {
    payloads: segments.map(seg => seg.payload),
    exceededTolerance: segments.some(seg => seg.errorRatio > 1),
  };
}

function fitCubicOpacitySubSegment(
  evalProduct: (tau: number) => number,
  tauA: number,
  tauB: number,
  frameA: number,
): { errorRatio: number; payload: AnimatedProperty.Keyframe } {
  const tolerance = 0.05;
  const y0 = evalProduct(tauA);
  const y1 = evalProduct(tauB);
  const dy = y1 - y0;

  if (Math.abs(dy) <= 1e-6) {
    let maxFlatErr = 0;

    for (const sigma of FIT_CHECKPOINTS) {
      maxFlatErr = Math.max(maxFlatErr, Math.abs(evalProduct(tauA + (tauB - tauA) * sigma) - y0));
    }

    return {
      errorRatio: maxFlatErr / tolerance,
      payload: {
        t: frameA,
        s: [roundLottieNumber(y0)],
        o: { x: [0], y: [0] },
        i: { x: [1], y: [1] },
      },
    };
  }

  const y13 = evalProduct(tauA + (tauB - tauA) / 3);
  const y23 = evalProduct(tauA + (2 * (tauB - tauA)) / 3);
  const g1 = (y13 - y0) / dy;
  const g2 = (y23 - y0) / dy;
  const oy = 3 * g1 - 1.5 * g2 + 1 / 3;
  const iy = -1.5 * g1 + 3 * g2 - 5 / 6;
  let maxErr = 0;

  for (const sigma of FIT_CHECKPOINTS) {
    const inv = 1 - sigma;
    const fittedNorm = 3 * oy * sigma * inv * inv + 3 * iy * sigma * sigma * inv + sigma * sigma * sigma;
    const fittedVal = y0 + dy * fittedNorm;
    const exactVal = evalProduct(tauA + (tauB - tauA) * sigma);

    maxErr = Math.max(maxErr, Math.abs(fittedVal - exactVal));
  }

  return {
    errorRatio: maxErr / tolerance,
    payload: {
      t: frameA,
      s: [roundLottieNumber(y0)],
      o: { x: [roundLottieNumber(1 / 3)], y: [roundLottieNumber(oy)] },
      i: { x: [roundLottieNumber(2 / 3)], y: [roundLottieNumber(iy)] },
    },
  };
}

function buildCombinedOpacityProductProperty(
  alphaProperty: IRAnimatedProperty<number>,
  opacityProp: IRAnimatedProperty<number>,
  meta: KeyframeConversionMeta,
): AnimatedProperty.Value {
  const sortedFrames = collectSortedKeyframeFrames(alphaProperty, opacityProp);
  const keyframes: AnimatedProperty.Keyframe[] = [];
  let reportedDiscontinuity = false;
  let reportedApproximation = false;

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];
    const bothHold =
      isPropertyHoldOnSubInterval(alphaProperty, t0, t1) &&
      isPropertyHoldOnSubInterval(opacityProp, t0, t1);
    const evalProduct = (tau: number): number => {
      const a = clampUnit(sampleIRScalarOnSubInterval(alphaProperty, 1, t0, t1, tau));
      const o = clampUnit(sampleIRScalarOnSubInterval(opacityProp, 1, t0, t1, tau));

      return a * o * 100;
    };

    if (bothHold) {
      keyframes.push({ t: t0, s: [roundLottieNumber(evalProduct(0))], h: 1 });
      continue;
    }

    const { payloads, exceededTolerance } = subdivideIntervalByMaxError(
      t0,
      t1,
      (tauA, tauB, frameA) => fitCubicOpacitySubSegment(evalProduct, tauA, tauB, frameA),
    );

    keyframes.push(...payloads);
    if (exceededTolerance && !reportedApproximation) {
      reportedApproximation = true;
      meta.diagnostics.push(createIRToLottieDiagnostic({
        code: 'nonlinear-animation-approximated',
        path: meta.path,
        sourceId: meta.sourceId,
        feature: 'opacity-product',
        message: 'Combined animated color alpha and paint opacity exceeded tolerance near a steep or singular curve segment.',
      }));
    }

    const scalarEquals = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;
    const jumpAlpha = hasPropertyDiscontinuityAtFrame(alphaProperty, t1, scalarEquals);
    const jumpOpacity = hasPropertyDiscontinuityAtFrame(opacityProp, t1, scalarEquals);

    if (jumpAlpha.jumped || jumpOpacity.jumped) {
      const endLeft = roundLottieNumber(evalProduct(1));
      const nextStart = roundLottieNumber(
        clampUnit(sampleIRScalarPropertyAtFrame(alphaProperty, 1, t1)) *
        clampUnit(sampleIRScalarPropertyAtFrame(opacityProp, 1, t1)) *
        100,
      );

      if (Math.abs(endLeft - nextStart) > 1e-5) {
        reportedDiscontinuity = appendPreBoundaryHoldStep({
          keyframes,
          startFrame: t0,
          endFrame: t1,
          buildHoldKeyframe: stepFrame => ({ t: stepFrame, s: [endLeft], h: 1 as const }),
          shouldReportDiagnostic: jumpAlpha.explicitEndJump || jumpOpacity.explicitEndJump,
          alreadyReported: reportedDiscontinuity,
          meta,
        });
      }
    }
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];
  const finalOpacity = roundLottieNumber(
    clampUnit(sampleIRScalarPropertyAtFrame(alphaProperty, 1, lastFrame)) *
    clampUnit(sampleIRScalarPropertyAtFrame(opacityProp, 1, lastFrame)) *
    100,
  );

  keyframes.push({ t: lastFrame, s: [finalOpacity] });

  return { a: 1, k: keyframes };
}

function mapRGBColor(color: IRColor): [number, number, number] {
  return [clampUnit(color[0]), clampUnit(color[1]), clampUnit(color[2])];
}

function convertClampedOpacityProperty(
  property: IRAnimatedProperty<number> | undefined,
  baseMultiplier: number,
  meta: KeyframeConversionMeta,
): AnimatedProperty.Value {
  const clampedMultiplier = clampUnit(baseMultiplier);

  if (property == null) {
    return { a: 0, k: roundLottieNumber(clampedMultiplier * 100) };
  }
  if (property.type === 'static') {
    return { a: 0, k: roundLottieNumber(clampUnit(property.value * clampedMultiplier) * 100) };
  }
  if (property.keyframes.length <= 1) {
    const single = property.keyframes[0]?.value ?? 1;

    return { a: 0, k: roundLottieNumber(clampUnit(single * clampedMultiplier) * 100) };
  }

  return {
    a: 1,
    k: buildMappedKeyframeSequence(
      property.keyframes,
      value => [roundLottieNumber(clampUnit(value * clampedMultiplier) * 100)],
      meta,
      { scalarHandles: false, allowSpatial: false },
    ),
  };
}

function convertSolidColorAndOpacity(
  paint: IRSolidPaint,
  paintPath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): { color: AnimatedProperty.Color; opacity: AnimatedProperty.Value } {
  const colorMeta: KeyframeConversionMeta = {
    path: `${paintPath}.color`,
    sourceId: layerId,
    diagnostics,
  };
  const opacityMeta: KeyframeConversionMeta = {
    path: `${paintPath}.opacity`,
    sourceId: layerId,
    diagnostics,
  };

  const colorProp = paint.color;
  const opacityProp = paint.opacity;

  const color: AnimatedProperty.Color =
    colorProp.type === 'static'
      ? { a: 0, k: mapRGBColor(colorProp.value) }
      : colorProp.keyframes.length <= 1
        ? { a: 0, k: mapRGBColor(colorProp.keyframes[0]?.value ?? [0, 0, 0, 1]) }
        : {
            a: 1,
            k: buildMappedKeyframeSequence(
              colorProp.keyframes,
              val => mapRGBColor(val),
              colorMeta,
              { scalarHandles: false, allowSpatial: false },
            ),
          };

  const colorAlphaAnimated =
    colorProp.type === 'keyframed' &&
    colorProp.keyframes.length > 1 &&
    colorProp.keyframes.some(kf =>
      Math.abs(kf.value[3] - colorProp.keyframes[0].value[3]) > 1e-6 ||
      (kf.endValue != null && Math.abs(kf.endValue[3] - colorProp.keyframes[0].value[3]) > 1e-6),
    );
  const paintOpacityAnimated = opacityProp?.type === 'keyframed' && opacityProp.keyframes.length > 1;

  if (!colorAlphaAnimated && !paintOpacityAnimated) {
    const baseAlpha = colorProp.type === 'static'
      ? colorProp.value[3]
      : (colorProp.keyframes[0]?.value[3] ?? 1);
    const baseOpacity = sampleIRScalarPropertyAtFrame(opacityProp, 1, 0);

    return {
      color,
      opacity: { a: 0, k: roundLottieNumber(clampUnit(baseAlpha * baseOpacity) * 100) },
    };
  }

  if (!colorAlphaAnimated && paintOpacityAnimated) {
    const baseAlpha = clampUnit(
      colorProp.type === 'static' ? colorProp.value[3] : (colorProp.keyframes[0]?.value[3] ?? 1),
    );

    return {
      color,
      opacity: convertClampedOpacityProperty(opacityProp, baseAlpha, opacityMeta),
    };
  }

  if (colorAlphaAnimated && !paintOpacityAnimated) {
    const baseOpacity = clampUnit(sampleIRScalarPropertyAtFrame(opacityProp, 1, 0));
    const colorKeyframes = colorProp.keyframes;

    return {
      color,
      opacity: {
        a: 1,
        k: buildMappedKeyframeSequence(
          colorKeyframes,
          val => [roundLottieNumber(clampUnit(val[3] * baseOpacity) * 100)],
          opacityMeta,
          { scalarHandles: false, allowSpatial: false },
        ),
      },
    };
  }

  const colorKeyframes = (colorProp as Extract<IRAnimatedProperty<IRColor>, { type: 'keyframed' }>).keyframes;
  const alphaProperty: IRAnimatedProperty<number> = {
    type: 'keyframed',
    keyframes: colorKeyframes.map(kf => ({
      frame: kf.frame,
      value: kf.value[3],
      ...(kf.hold === true && { hold: true }),
      ...(kf.outTangent != null && { outTangent: kf.outTangent }),
      ...(kf.inTangent != null && { inTangent: kf.inTangent }),
      ...(kf.endValue != null && { endValue: kf.endValue[3] }),
    })),
  };

  return {
    color,
    opacity: buildCombinedOpacityProductProperty(
      alphaProperty,
      opacityProp as Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>,
      opacityMeta,
    ),
  };
}

function isIdentityAffine(matrix: IRAffineTransform): boolean {
  return (
    Math.abs(matrix[0] - 1) <= 1e-6 &&
    Math.abs(matrix[1]) <= 1e-6 &&
    Math.abs(matrix[2]) <= 1e-6 &&
    Math.abs(matrix[3] - 1) <= 1e-6 &&
    Math.abs(matrix[4]) <= 1e-6 &&
    Math.abs(matrix[5]) <= 1e-6
  );
}

function isConformalAffine(matrix: IRAffineTransform): boolean {
  const [a, b, c, d] = matrix;
  const col1Sq = a * a + b * b;
  const col2Sq = c * c + d * d;
  const dot = a * c + b * d;
  const scaleRef = Math.max(col1Sq, col2Sq, 1e-12);

  return Math.abs(col1Sq - col2Sq) <= 1e-6 * scaleRef && Math.abs(dot) <= 1e-6 * scaleRef;
}

function applyAffinePoint(matrix: IRAffineTransform, point: IRVec2): [number, number] {
  const [a, b, c, d, tx, ty] = matrix;

  return [
    a * point[0] + c * point[1] + tx,
    b * point[0] + d * point[1] + ty,
  ];
}

/** Computes exact linear-gradient endpoint after an arbitrary invertible 2D affine transform. */
function computeTransformedLinearEnd(
  matrix: IRAffineTransform,
  start: IRVec2,
  end: IRVec2,
): [number, number] {
  const [a, b, c, d] = matrix;
  const det = a * d - b * c;
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 1e-12 || Math.abs(det) <= 1e-12) {
    return applyAffinePoint(matrix, end);
  }

  const wx = (d * dx - b * dy) / (det * lenSq);
  const wy = (-c * dx + a * dy) / (det * lenSq);
  const wNormSq = wx * wx + wy * wy;

  if (wNormSq <= 1e-18) {
    return applyAffinePoint(matrix, end);
  }

  const mappedStart = applyAffinePoint(matrix, start);

  return [mappedStart[0] + wx / wNormSq, mappedStart[1] + wy / wNormSq];
}

function evaluateLinearGradientEndSubSegment(
  evalEnd: (tau: number) => [number, number],
  evalStart: (tau: number) => [number, number],
  tauA: number,
  tauB: number,
  frameA: number,
): { errorRatio: number; payload: AnimatedProperty.PositionKeyframe } {
  const pA = evalEnd(tauA);
  const pB = evalEnd(tauB);
  let maxRatio = 0;

  for (const sigma of FIT_CHECKPOINTS) {
    const tau = tauA + (tauB - tauA) * sigma;
    const exactEnd = evalEnd(tau);
    const exactStart = evalStart(tau);
    const linX = pA[0] + (pB[0] - pA[0]) * sigma;
    const linY = pA[1] + (pB[1] - pA[1]) * sigma;
    const dev = Math.hypot(exactEnd[0] - linX, exactEnd[1] - linY);
    const refLen = Math.max(Math.hypot(exactEnd[0] - exactStart[0], exactEnd[1] - exactStart[1]), 1e-3);

    maxRatio = Math.max(maxRatio, dev / (1e-3 * refLen));
  }

  return {
    errorRatio: maxRatio,
    payload: {
      t: frameA,
      s: [roundLottieNumber(pA[0]), roundLottieNumber(pA[1])],
      o: { x: 0, y: 0 },
      i: { x: 1, y: 1 },
    },
  };
}

function buildAdaptiveGradientEndProperty(
  startProp: IRAnimatedProperty<IRVec2>,
  endProp: IRAnimatedProperty<IRVec2>,
  matrix: IRAffineTransform,
  mapEndpoints: (startPt: IRVec2, endPt: IRVec2) => [number, number],
  meta: KeyframeConversionMeta,
): AnimatedProperty.Position {
  const sortedFrames = collectSortedKeyframeFrames(startProp, endProp);
  const keyframes: AnimatedProperty.PositionKeyframe[] = [];
  let reportedDiscontinuity = false;
  let reportedApproximation = false;

  for (let index = 0; index < sortedFrames.length - 1; index++) {
    const t0 = sortedFrames[index];
    const t1 = sortedFrames[index + 1];
    const bothHold =
      isPropertyHoldOnSubInterval(startProp, t0, t1) &&
      isPropertyHoldOnSubInterval(endProp, t0, t1);
    const evalEnd = (tau: number): [number, number] => {
      const sPt = sampleIRVec2OnSubInterval(startProp, [0, 0], t0, t1, tau);
      const ePt = sampleIRVec2OnSubInterval(endProp, [100, 0], t0, t1, tau);

      return mapEndpoints(sPt, ePt);
    };
    const evalStart = (tau: number): [number, number] =>
      applyAffinePoint(matrix, sampleIRVec2OnSubInterval(startProp, [0, 0], t0, t1, tau));

    if (bothHold) {
      const p0 = evalEnd(0);

      keyframes.push({
        t: t0,
        s: [roundLottieNumber(p0[0]), roundLottieNumber(p0[1])],
        h: 1,
      });
      continue;
    }

    const { payloads, exceededTolerance } = subdivideIntervalByMaxError(
      t0,
      t1,
      (tauA, tauB, frameA) => evaluateLinearGradientEndSubSegment(evalEnd, evalStart, tauA, tauB, frameA),
    );

    keyframes.push(...payloads);
    if (exceededTolerance && !reportedApproximation) {
      reportedApproximation = true;
      meta.diagnostics.push(createIRToLottieDiagnostic({
        code: 'nonlinear-animation-approximated',
        path: meta.path,
        sourceId: meta.sourceId,
        feature: 'gradientTransform-animation',
        message: 'Animated gradient endpoint under non-conformal gradientTransform exceeded tolerance near a singular turn.',
      }));
    }

    const vec2Equals = (a: IRVec2, b: IRVec2): boolean =>
      Math.abs(a[0] - b[0]) <= 1e-6 && Math.abs(a[1] - b[1]) <= 1e-6;
    const jumpStart = hasPropertyDiscontinuityAtFrame(startProp, t1, vec2Equals);
    const jumpEnd = hasPropertyDiscontinuityAtFrame(endProp, t1, vec2Equals);

    if (jumpStart.jumped || jumpEnd.jumped) {
      const endLeft = evalEnd(1);
      const nextStart = mapEndpoints(
        sampleIRVec2AtFrame(startProp, [0, 0], t1),
        sampleIRVec2AtFrame(endProp, [100, 0], t1),
      );

      if (Math.hypot(endLeft[0] - nextStart[0], endLeft[1] - nextStart[1]) > 1e-5) {
        reportedDiscontinuity = appendPreBoundaryHoldStep({
          keyframes,
          startFrame: t0,
          endFrame: t1,
          buildHoldKeyframe: stepFrame => ({
            t: stepFrame,
            s: [roundLottieNumber(endLeft[0]), roundLottieNumber(endLeft[1])],
            h: 1 as const,
          }),
          shouldReportDiagnostic: jumpStart.explicitEndJump || jumpEnd.explicitEndJump,
          alreadyReported: reportedDiscontinuity,
          meta,
        });
      }
    }
  }

  const lastFrame = sortedFrames[sortedFrames.length - 1];
  const finalEnd = mapEndpoints(
    sampleIRVec2AtFrame(startProp, [0, 0], lastFrame),
    sampleIRVec2AtFrame(endProp, [100, 0], lastFrame),
  );

  keyframes.push({
    t: lastFrame,
    s: [roundLottieNumber(finalEnd[0]), roundLottieNumber(finalEnd[1])],
  });

  return { a: 1, k: keyframes };
}

function convertGradientEndpoints(
  paint: IRGradientPaint,
  paintPath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): { start: AnimatedProperty.Position; end: AnimatedProperty.Position } {
  const startMeta: KeyframeConversionMeta = {
    path: `${paintPath}.gradientStart`,
    sourceId: layerId,
    diagnostics,
  };
  const endMeta: KeyframeConversionMeta = {
    path: `${paintPath}.gradientEnd`,
    sourceId: layerId,
    diagnostics,
  };
  const matrix = paint.gradientTransform?.value;

  if (matrix == null || isIdentityAffine(matrix)) {
    return {
      start: convertIRVec2Property(paint.gradientStart, [0, 0], startMeta),
      end: convertIRVec2Property(paint.gradientEnd, [100, 0], endMeta),
    };
  }

  const conformal = isConformalAffine(matrix);
  const startAnimated = paint.gradientStart.type === 'keyframed' && paint.gradientStart.keyframes.length > 1;
  const endAnimated = paint.gradientEnd.type === 'keyframed' && paint.gradientEnd.keyframes.length > 1;
  const start = convertIRVec2Property(paint.gradientStart, [0, 0], startMeta, {
    mapPoint: pt => applyAffinePoint(matrix, pt),
  });

  if (conformal) {
    return {
      start,
      end: convertIRVec2Property(paint.gradientEnd, [100, 0], endMeta, {
        mapPoint: pt => applyAffinePoint(matrix, pt),
      }),
    };
  }

  if (paint.type === IRPaintType.RadialGradient) {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'elliptical-gradient-approximated',
      path: `${paintPath}.gradientTransform`,
      sourceId: layerId,
      feature: 'gradientTransform',
      message: 'Non-conformal radial gradientTransform was approximated to a circular Lottie radial gradient.',
    }));

    const det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    const meanScale = Math.abs(det) > 1e-12 ? Math.sqrt(Math.abs(det)) : Math.hypot(matrix[0], matrix[1]);
    const mapRadialEnd = (sPt: IRVec2, ePt: IRVec2): [number, number] => {
      const mappedStart = applyAffinePoint(matrix, sPt);

      return [
        mappedStart[0] + meanScale * (ePt[0] - sPt[0]),
        mappedStart[1] + meanScale * (ePt[1] - sPt[1]),
      ];
    };

    if (!startAnimated && !endAnimated) {
      const s0 = sampleIRVec2AtFrame(paint.gradientStart, [0, 0], 0);
      const e0 = sampleIRVec2AtFrame(paint.gradientEnd, [100, 0], 0);
      const mappedEnd = mapRadialEnd(s0, e0);

      return {
        start,
        end: { a: 0, k: [roundLottieNumber(mappedEnd[0]), roundLottieNumber(mappedEnd[1])] },
      };
    }

    if (!startAnimated && endAnimated) {
      const fixedStart = sampleIRVec2AtFrame(paint.gradientStart, [0, 0], 0);

      return {
        start,
        end: convertIRVec2Property(paint.gradientEnd, [100, 0], endMeta, {
          mapPoint: endPt => mapRadialEnd(fixedStart, endPt),
        }),
      };
    }

    return {
      start,
      end: buildAdaptiveGradientEndProperty(
        paint.gradientStart,
        paint.gradientEnd,
        matrix,
        mapRadialEnd,
        endMeta,
      ),
    };
  }

  if (!startAnimated && !endAnimated) {
    const s0 = sampleIRVec2AtFrame(paint.gradientStart, [0, 0], 0);
    const e0 = sampleIRVec2AtFrame(paint.gradientEnd, [100, 0], 0);
    const mappedEnd = computeTransformedLinearEnd(matrix, s0, e0);

    return {
      start,
      end: { a: 0, k: [roundLottieNumber(mappedEnd[0]), roundLottieNumber(mappedEnd[1])] },
    };
  }

  return {
    start,
    end: buildAdaptiveGradientEndProperty(
      paint.gradientStart,
      paint.gradientEnd,
      matrix,
      (sPt, ePt) => computeTransformedLinearEnd(matrix, sPt, ePt),
      endMeta,
    ),
  };
}

const MAX_RESAMPLED_GRADIENT_STOPS = 32;

function sampleStopColorAtPosition(
  sortedStops: readonly IRGradientColorStop[],
  position: number,
): [number, number, number, number] {
  if (sortedStops.length === 0) {
    return [0, 0, 0, 1];
  }
  if (sortedStops.length === 1 || position <= sortedStops[0][0]) {
    const first = sortedStops[0];

    return [first[1], first[2], first[3], first[4]];
  }
  const last = sortedStops[sortedStops.length - 1];

  if (position >= last[0]) {
    return [last[1], last[2], last[3], last[4]];
  }

  for (let index = 0; index < sortedStops.length - 1; index++) {
    const left = sortedStops[index];
    const right = sortedStops[index + 1];

    if (position >= left[0] && position <= right[0]) {
      const span = right[0] - left[0];
      const t = span > 1e-9 ? (position - left[0]) / span : 0;

      return [
        left[1] + (right[1] - left[1]) * t,
        left[2] + (right[2] - left[2]) * t,
        left[3] + (right[3] - left[3]) * t,
        left[4] + (right[4] - left[4]) * t,
      ];
    }
  }

  return [last[1], last[2], last[3], last[4]];
}

function collectUnifiedStopPositions(
  keyframes: Extract<IRAnimatedProperty<IRGradientColorStop[]>, { type: 'keyframed' }>['keyframes'],
): number[] {
  const rawPositions: number[] = [];

  for (const kf of keyframes) {
    for (const stop of kf.value) {
      rawPositions.push(clampUnit(stop[0]));
    }
    if (kf.endValue != null) {
      for (const stop of kf.endValue) {
        rawPositions.push(clampUnit(stop[0]));
      }
    }
  }
  rawPositions.sort((a, b) => a - b);

  const unique: number[] = [];

  for (const pos of rawPositions) {
    if (unique.length === 0 || pos - unique[unique.length - 1] > 1e-4) {
      unique.push(pos);
    }
  }
  if (unique.length === 0) {
    return [0, 1];
  }
  if (unique.length === 1) {
    return [unique[0]];
  }
  if (unique.length <= MAX_RESAMPLED_GRADIENT_STOPS) {
    return unique;
  }

  return Array.from(
    { length: MAX_RESAMPLED_GRADIENT_STOPS },
    (_, i) => roundLottieNumber(i / (MAX_RESAMPLED_GRADIENT_STOPS - 1)),
  );
}

function resampleStopsAtPositions(
  stops: readonly IRGradientColorStop[],
  targetPositions: readonly number[],
): IRGradientColorStop[] {
  const sortedStops = [...stops].sort((a, b) => a[0] - b[0]);

  return targetPositions.map(pos => {
    const [r, g, b, a] = sampleStopColorAtPosition(sortedStops, pos);

    return [pos, r, g, b, a];
  });
}

function mapGradientStopsFlat(
  stops: readonly IRGradientColorStop[],
  includeAlpha: boolean,
): number[] {
  const effectiveStops: readonly IRGradientColorStop[] = stops.length > 0
    ? stops
    : [[0, 0, 0, 0, 1]];
  const flat: number[] = [];

  for (const stop of effectiveStops) {
    flat.push(
      clampUnit(stop[0]),
      clampUnit(stop[1]),
      clampUnit(stop[2]),
      clampUnit(stop[3]),
    );
  }

  if (includeAlpha) {
    for (const stop of effectiveStops) {
      flat.push(clampUnit(stop[0]), clampUnit(stop[4]));
    }
  }

  return flat;
}

function stopsHaveNonUnitAlpha(stops: readonly IRGradientColorStop[]): boolean {
  return stops.some(stop => Math.abs(stop[4] - 1) > 1e-6);
}

function convertGradientColorsProperty(
  stopsProperty: IRAnimatedProperty<IRGradientColorStop[]>,
  paintPath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): AnimatedProperty.GradientColors {
  const meta: KeyframeConversionMeta = {
    path: `${paintPath}.gradientStops`,
    sourceId: layerId,
    diagnostics,
  };

  if (stopsProperty.type === 'static' || stopsProperty.keyframes.length <= 1) {
    const rawStops = stopsProperty.type === 'static'
      ? stopsProperty.value
      : (stopsProperty.keyframes[0]?.value ?? []);
    const stopCount = Math.max(1, rawStops.length);
    const includeAlpha = stopsHaveNonUnitAlpha(rawStops);

    return {
      p: stopCount,
      k: {
        a: 0,
        k: mapGradientStopsFlat(rawStops, includeAlpha),
      },
    };
  }

  const keyframes = stopsProperty.keyframes;
  const initialCount = Math.max(1, keyframes[0]?.value.length ?? 1);
  const hasMismatchedStopCount = keyframes.some(kf =>
    Math.max(1, kf.value.length) !== initialCount ||
    (kf.endValue != null && Math.max(1, kf.endValue.length) !== initialCount),
  );
  const unifiedPositions = hasMismatchedStopCount ? collectUnifiedStopPositions(keyframes) : undefined;
  const stopCount = unifiedPositions != null ? unifiedPositions.length : initialCount;

  if (hasMismatchedStopCount) {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'gradient-stop-count-approximated',
      path: `${paintPath}.gradientStops`,
      sourceId: layerId,
      feature: 'gradientStops',
      message: 'Animated gradient keyframes with differing stop counts were resampled onto unified stop positions.',
    }));
  }

  const includeAlpha = keyframes.some(kf =>
    stopsHaveNonUnitAlpha(kf.value) || (kf.endValue != null && stopsHaveNonUnitAlpha(kf.endValue)),
  );

  return {
    p: stopCount,
    k: {
      a: 1,
      k: buildMappedKeyframeSequence(
        keyframes,
        stops => mapGradientStopsFlat(
          unifiedPositions != null ? resampleStopsAtPositions(stops, unifiedPositions) : stops,
          includeAlpha,
        ),
        meta,
        { scalarHandles: false, allowSpatial: false },
      ),
    },
  };
}

function convertSingleFill(
  paint: IRShapePaint,
  fillRule: IRFillRule | undefined,
  paintPath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Fill | Shape.GradientFill | undefined {
  const rule = mapIRFillRuleToLottie(fillRule);

  if (paint.type === IRPaintType.Solid) {
    const { color, opacity } = convertSolidColorAndOpacity(paint, paintPath, layerId, diagnostics);

    return {
      ty: 'fl',
      c: color,
      o: opacity,
      r: rule,
    };
  }

  if (paint.type === IRPaintType.LinearGradient || paint.type === IRPaintType.RadialGradient) {
    const { start, end } = convertGradientEndpoints(paint, paintPath, layerId, diagnostics);
    const colors = convertGradientColorsProperty(paint.gradientStops, paintPath, layerId, diagnostics);
    const opacity = convertClampedOpacityProperty(paint.opacity, 1, {
      path: `${paintPath}.opacity`,
      sourceId: layerId,
      diagnostics,
    });

    return {
      ty: 'gf',
      t: paint.type === IRPaintType.RadialGradient ? 2 : 1,
      o: opacity,
      r: rule,
      s: start,
      e: end,
      g: colors,
    };
  }

  diagnostics.push(createIRToLottieDiagnostic({
    code: 'unsupported-paint',
    path: paintPath,
    sourceId: layerId,
    feature: `paint:${paint.type}`,
    message: `Shape fill paint '${paint.type}' is not supported by Lottie and was omitted.`,
  }));

  return undefined;
}

function convertSingleStroke(
  stroke: IRShapeStroke,
  strokePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Stroke | Shape.GradientStroke | undefined {
  const paint = stroke.paint;
  const paintPath = `${strokePath}.paint`;
  const width = convertIRScalarProperty(stroke.width, 1, 1, {
    path: `${strokePath}.width`,
    sourceId: layerId,
    diagnostics,
  });
  const lc = mapIRLineCapToLottie(stroke.cap);
  const lj = mapIRLineJoinToLottie(stroke.join);

  if (paint.type === IRPaintType.Solid) {
    const { color, opacity } = convertSolidColorAndOpacity(paint, paintPath, layerId, diagnostics);

    return {
      ty: 'st',
      c: color,
      o: opacity,
      w: width,
      lc,
      lj,
      ...(stroke.join === IRLineJoin.Miter && { ml: 4 }),
    };
  }

  if (paint.type === IRPaintType.LinearGradient || paint.type === IRPaintType.RadialGradient) {
    const { start, end } = convertGradientEndpoints(paint, paintPath, layerId, diagnostics);
    const colors = convertGradientColorsProperty(paint.gradientStops, paintPath, layerId, diagnostics);
    const opacity = convertClampedOpacityProperty(paint.opacity, 1, {
      path: `${paintPath}.opacity`,
      sourceId: layerId,
      diagnostics,
    });

    return {
      ty: 'gs',
      t: paint.type === IRPaintType.RadialGradient ? 2 : 1,
      o: opacity,
      w: width,
      lc,
      lj,
      ...(stroke.join === IRLineJoin.Miter && { ml: 4 }),
      s: start,
      e: end,
      g: colors,
    };
  }

  diagnostics.push(createIRToLottieDiagnostic({
    code: 'unsupported-paint',
    path: paintPath,
    sourceId: layerId,
    feature: `paint:${paint.type}`,
    message: `Shape stroke paint '${paint.type}' is not supported by Lottie and was omitted.`,
  }));

  return undefined;
}

/**
 * Converts IR bottom-to-top fills and strokes into Lottie top-to-bottom Group style items,
 * placing strokes above fills so strokes render on top of all fills as specified by IR.
 */
export function convertIRShapeStylesToLottie(
  fills: readonly IRShapePaint[],
  strokes: readonly IRShapeStroke[],
  fillRule: IRFillRule | undefined,
  ctx: ShapePaintConversionContext,
): Array<Shape.Fill | Shape.GradientFill | Shape.Stroke | Shape.GradientStroke> {
  const convertedFills: Array<Shape.Fill | Shape.GradientFill> = [];
  const convertedStrokes: Array<Shape.Stroke | Shape.GradientStroke> = [];

  for (let index = 0; index < fills.length; index++) {
    const item = convertSingleFill(
      fills[index],
      fillRule,
      `${ctx.shapePath}.fills[${index}]`,
      ctx.layerId,
      ctx.diagnostics,
    );

    if (item != null) {
      convertedFills.push(item);
    }
  }

  for (let index = 0; index < strokes.length; index++) {
    const item = convertSingleStroke(
      strokes[index],
      `${ctx.shapePath}.strokes[${index}]`,
      ctx.layerId,
      ctx.diagnostics,
    );

    if (item != null) {
      convertedStrokes.push(item);
    }
  }

  return [
    ...convertedStrokes.reverse(),
    ...convertedFills.reverse(),
  ];
}
