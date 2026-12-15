import {
  IRPaintType, IRShapePrimitiveType,
  type IRAffineTransform, type IRAnimatedProperty, type IRBezierPath, type IRColor,
  type IRGradientPaint, type IRShape, type IRShapePaint, type IRVec2,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import {
  DataType, ValueType,
  type BezierValue, type ColorCurveValue, type ColorPropertyPlayableAssetData,
  type DataPath, type EndBehavior, type FloatPropertyPlayableAssetData,
  type PropertyTrackData, type TrackAssetData, type Vector2CurveValue,
  type Vector2PropertyPlayableAssetData,
} from '@galacean/effects-specification';
import { toDataPath } from '../../common/data-path';
import { createId } from '../../common/id';
import { roundNumber } from '../../common/math';
import {
  collectUniqueKeyframeFrames, composeScalarSpanKeyframes, hasAnimatedScalarVariation,
  isScalarPropertyConstantOnSpan, sampleScalarPropertyOnSpan, sampleScalarPropertyRightLimit,
  subdivideScalarCubicPieces,
} from '../../common/scalar-curve';
import {
  applyGradientTransformToPoint, areShapeBoundsNonDegenerateOnFrames, collectShapeBoundsKeyframeFrames,
  hasAnimatedShapeBounds, isShapeBoundsConstantOnSpan, mapIRGradientEndpointsToGEUV, mapIRPointToShapeUV,
  resolveInitialShapeGradientBounds, sampleShapeLocalPixelBoundsAtFrame, sampleShapeLocalPixelBoundsOnSpan,
  type ShapeLocalPixelBounds,
} from '../../common/shape-gradient';
import { convertIRScalarKeyframesToGE, type IRToGETimeContext } from '../converter/bezier';
import {
  buildRectangleRoundnessProperty,
  composeAlphaProductProperty,
  createWireTimeSplitGuard,
  extractColorChannelProperty,
  hasAnimatedColorVariation,
  hasAnimatedVec2Variation,
  mapScalarProperty,
} from '../converter/shape-property-curves';
import type { ECSCollector, GeneratedComponentBinding, GeneratedMiscData } from '../types';
import { pushShapeDiagnosticOnce, type ShapeRenderStyle } from './append-component';

interface TrackEmissionContext {
  collector: ECSCollector;
  delay: number;
  duration: number;
  endBehavior: EndBehavior;
  timeContext: IRToGETimeContext;
  diagnostics?: ConversionDiagnostic[];
  compositionId?: string;
  layerId?: string;
  shapeIndex: number;
}

function mapTrackPathToIRShapeSubpath(trackPath: string): string {
  if (trackPath === 'shape.roundness') {
    return 'cornerRadius';
  }
  const paintMatch = /^(fills|strokes)\.(\d+)\.color$/.exec(trackPath);

  if (paintMatch != null) {
    return paintMatch[1] === 'fills'
      ? `fills[${paintMatch[2]}].color`
      : `strokes[${paintMatch[2]}].paint.color`;
  }
  const gradMatch = /^(fills|strokes)\.(\d+)\.(startPoint|endPoint)$/.exec(trackPath);

  if (gradMatch != null) {
    const field = gradMatch[3] === 'startPoint' ? 'gradientStart' : 'gradientEnd';

    return gradMatch[1] === 'fills'
      ? `fills[${gradMatch[2]}].${field}`
      : `strokes[${gradMatch[2]}].paint.${field}`;
  }

  return trackPath;
}

function pushTrackApproximatedDiagnostic(context: TrackEmissionContext, trackPath: string): void {
  pushShapeDiagnosticOnce({
    diagnostics: context.diagnostics,
    compositionId: context.compositionId,
    layerId: context.layerId,
    shapeIndex: context.shapeIndex,
    subpath: mapTrackPathToIRShapeSubpath(trackPath),
    code: 'GE_SHAPE_TRACK_APPROXIMATED',
    feature: trackPath,
    message:
      `IR shape animation for '${trackPath}' exceeded the GE Bezier fitting tolerance at the subdivision limit ` +
      'and was emitted using a bounded approximation.',
  });
}

function toBezierValue(
  property: IRAnimatedProperty<number>,
  timeContext: IRToGETimeContext,
): BezierValue | undefined {
  const effective: IRAnimatedProperty<number> = property.type === 'static'
    ? {
        type: 'keyframed',
        keyframes: [
          { frame: timeContext.inFrame, value: property.value },
          { frame: Math.max(timeContext.inFrame + 1, timeContext.outFrame), value: property.value },
        ],
      }
    : property.keyframes.length === 1
      ? {
          type: 'keyframed',
          keyframes: [
            { frame: timeContext.inFrame, value: property.keyframes[0].value },
            { frame: Math.max(timeContext.inFrame + 1, timeContext.outFrame), value: property.keyframes[0].value },
          ],
        }
      : property;
  const curves = convertIRScalarKeyframesToGE(effective, timeContext);

  return curves?.[0] != null ? [ValueType.BEZIER_CURVE, curves[0]] : undefined;
}

function pushPropertyTrackWithAsset(
  collector: ECSCollector,
  path: string,
  trackType: DataType.FloatPropertyTrack | DataType.Vector2PropertyTrack | DataType.ColorPropertyTrack,
  playableAsset: (
    | FloatPropertyPlayableAssetData
    | Vector2PropertyPlayableAssetData
    | ColorPropertyPlayableAssetData
  ) & GeneratedMiscData,
): DataPath {
  collector.miscs.push(playableAsset);
  const trackId = createId();
  const track: PropertyTrackData & GeneratedMiscData = {
    id: trackId,
    dataType: trackType,
    path,
    children: [],
    clips: [toDataPath(playableAsset.id)],
  };

  collector.miscs.push(track);

  return toDataPath(trackId);
}

function appendFloatPropertyTrack(
  context: TrackEmissionContext,
  path: string,
  property: IRAnimatedProperty<number>,
  scale: number,
): DataPath | undefined {
  if (!hasAnimatedScalarVariation(property)) {
    return undefined;
  }
  const curveData = toBezierValue(mapScalarProperty(property, scale), context.timeContext);

  if (curveData == null) {
    return undefined;
  }

  return pushPropertyTrackWithAsset(context.collector, path, DataType.FloatPropertyTrack, {
    id: createId(),
    dataType: DataType.FloatPropertyPlayableAsset,
    start: roundNumber(context.delay, 4),
    duration: roundNumber(context.duration, 4),
    endBehavior: context.endBehavior,
    curveData,
  });
}

function appendVector2PropertyTrackFromAxes(
  context: TrackEmissionContext,
  path: string,
  xProp: IRAnimatedProperty<number>,
  yProp: IRAnimatedProperty<number>,
): DataPath | undefined {
  if (!hasAnimatedScalarVariation(xProp) && !hasAnimatedScalarVariation(yProp)) {
    return undefined;
  }
  const xCurve = toBezierValue(xProp, context.timeContext);
  const yCurve = toBezierValue(yProp, context.timeContext);

  if (xCurve == null || yCurve == null) {
    return undefined;
  }
  const curveData: Vector2CurveValue = [ValueType.VECTOR2_CURVE, [xCurve, yCurve]];

  return pushPropertyTrackWithAsset(context.collector, path, DataType.Vector2PropertyTrack, {
    id: createId(),
    dataType: DataType.Vector2PropertyPlayableAsset,
    start: roundNumber(context.delay, 4),
    duration: roundNumber(context.duration, 4),
    endBehavior: context.endBehavior,
    curveData,
  });
}

function appendVector2PropertyTrack(
  context: TrackEmissionContext,
  path: string,
  property: IRAnimatedProperty<IRVec2>,
  ratio: number,
): DataPath | undefined {
  if (!hasAnimatedVec2Variation(property) || property.type !== 'keyframed') {
    return undefined;
  }
  const xProp: IRAnimatedProperty<number> = {
    type: 'keyframed',
    keyframes: property.keyframes.map(({ endValue, value, ...rest }) => ({
      ...rest,
      value: value[0] * ratio,
      ...(endValue != null && { endValue: endValue[0] * ratio }),
    })),
  };
  const yProp: IRAnimatedProperty<number> = {
    type: 'keyframed',
    keyframes: property.keyframes.map(({ endValue, value, ...rest }) => ({
      ...rest,
      value: -value[1] * ratio,
      ...(endValue != null && { endValue: -endValue[1] * ratio }),
    })),
  };

  return appendVector2PropertyTrackFromAxes(context, path, xProp, yProp);
}

function appendSolidColorPropertyTrack(
  context: TrackEmissionContext,
  path: string,
  colorProp: IRAnimatedProperty<IRColor>,
  opacityProp: IRAnimatedProperty<number> | undefined,
): DataPath | undefined {
  if (!hasAnimatedColorVariation(colorProp) && !hasAnimatedScalarVariation(opacityProp)) {
    return undefined;
  }

  const rCurve = toBezierValue(extractColorChannelProperty(colorProp, 0), context.timeContext);
  const gCurve = toBezierValue(extractColorChannelProperty(colorProp, 1), context.timeContext);
  const bCurve = toBezierValue(extractColorChannelProperty(colorProp, 2), context.timeContext);
  const alphaResult = composeAlphaProductProperty(
    extractColorChannelProperty(colorProp, 3),
    opacityProp ?? { type: 'static', value: 1 },
    context.timeContext,
  );

  if (alphaResult.approximated) {
    pushTrackApproximatedDiagnostic(context, path);
  }
  const aCurve = toBezierValue(alphaResult.property, context.timeContext);

  if (rCurve == null || gCurve == null || bCurve == null || aCurve == null) {
    return undefined;
  }
  const curveData: ColorCurveValue = [ValueType.COLOR_CURVE, [rCurve, gCurve, bCurve, aCurve]];

  return pushPropertyTrackWithAsset(context.collector, path, DataType.ColorPropertyTrack, {
    id: createId(),
    dataType: DataType.ColorPropertyPlayableAsset,
    start: roundNumber(context.delay, 4),
    duration: roundNumber(context.duration, 4),
    endBehavior: context.endBehavior,
    curveData,
  });
}

function appendCustomPathMorphTracks(
  context: TrackEmissionContext,
  customPaths: IRAnimatedProperty<IRBezierPath[]>,
  ratio: number,
): DataPath[] {
  if (customPaths.type !== 'keyframed' || customPaths.keyframes.length < 2) {
    return [];
  }
  const keyframes = customPaths.keyframes;
  const firstPaths = keyframes[0].value;
  const tracks: DataPath[] = [];
  let globalPointIndex = 0;

  for (let contourIdx = 0; contourIdx < firstPaths.length; contourIdx++) {
    const vertexCount = firstPaths[contourIdx].points.length;

    for (let vertexIdx = 0; vertexIdx < vertexCount; vertexIdx++) {
      const targetIndex = globalPointIndex++;

      for (const [channelKey, propPrefix] of [
        ['points', 'shape.points'],
        ['inTangents', 'shape.easingIns'],
        ['outTangents', 'shape.easingOuts'],
      ] as const) {
        const xProp: IRAnimatedProperty<number> = {
          type: 'keyframed',
          keyframes: keyframes.map(({ endValue, value, ...rest }) => ({
            ...rest,
            value: (value[contourIdx]?.[channelKey]?.[vertexIdx]?.x ?? 0) * ratio,
            ...(endValue != null && {
              endValue: (endValue[contourIdx]?.[channelKey]?.[vertexIdx]?.x ?? 0) * ratio,
            }),
          })),
        };
        const yProp: IRAnimatedProperty<number> = {
          type: 'keyframed',
          keyframes: keyframes.map(({ endValue, value, ...rest }) => ({
            ...rest,
            value: -(value[contourIdx]?.[channelKey]?.[vertexIdx]?.y ?? 0) * ratio,
            ...(endValue != null && {
              endValue: -(endValue[contourIdx]?.[channelKey]?.[vertexIdx]?.y ?? 0) * ratio,
            }),
          })),
        };
        const trackRef = appendVector2PropertyTrackFromAxes(context, `${propPrefix}.${targetIndex}`, xProp, yProp);

        if (trackRef != null) {
          tracks.push(trackRef);
        }
      }
    }
  }

  return tracks;
}

function extractVec2AxisProperty(
  property: IRAnimatedProperty<IRVec2>,
  axis: 0 | 1,
): IRAnimatedProperty<number> {
  if (property.type === 'static') {
    return { type: 'static', value: property.value[axis] };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(({ value, endValue, ...rest }) => ({
      ...rest,
      value: value[axis],
      ...(endValue != null && { endValue: endValue[axis] }),
    })),
  };
}

function buildDirectUVEndpointAxes(
  property: IRAnimatedProperty<IRVec2>,
  bounds: ShapeLocalPixelBounds,
  gradientTransform?: IRAffineTransform,
): { xProp: IRAnimatedProperty<number>; yProp: IRAnimatedProperty<number> } {
  const mapPoint = (pt: IRVec2) => mapIRPointToShapeUV(applyGradientTransformToPoint(pt, gradientTransform), bounds);

  if (property.type === 'static') {
    const uv = mapPoint(property.value);

    return { xProp: { type: 'static', value: uv.x }, yProp: { type: 'static', value: uv.y } };
  }

  const xKeyframes = [];
  const yKeyframes = [];

  for (const { value, endValue, ...rest } of property.keyframes) {
    const uv = mapPoint(value);
    const endUv = endValue != null ? mapPoint(endValue) : undefined;

    xKeyframes.push({ ...rest, value: uv.x, ...(endUv != null && { endValue: endUv.x }) });
    yKeyframes.push({ ...rest, value: uv.y, ...(endUv != null && { endValue: endUv.y }) });
  }

  return {
    xProp: { type: 'keyframed', keyframes: xKeyframes },
    yProp: { type: 'keyframed', keyframes: yKeyframes },
  };
}

function buildAnisotropicLinearGradientEndAxes(
  paint: IRGradientPaint,
  bounds: ShapeLocalPixelBounds,
  timeContext: IRToGETimeContext,
): { xProp: IRAnimatedProperty<number>; yProp: IRAnimatedProperty<number>; approximated: boolean } {
  const sxProp = extractVec2AxisProperty(paint.gradientStart, 0);
  const syProp = extractVec2AxisProperty(paint.gradientStart, 1);
  const exProp = extractVec2AxisProperty(paint.gradientEnd, 0);
  const eyProp = extractVec2AxisProperty(paint.gradientEnd, 1);
  const frames = collectUniqueKeyframeFrames([sxProp, syProp, exProp, eyProp]);
  const gradientTransform = paint.gradientTransform?.value;

  const evalEndAt = (start: IRVec2, end: IRVec2) =>
    mapIRGradientEndpointsToGEUV(paint.type, start, end, bounds, gradientTransform).endPoint;

  if (frames.length < 2) {
    const pt = evalEndAt(
      [sampleScalarPropertyRightLimit(sxProp, 0), sampleScalarPropertyRightLimit(syProp, 0)],
      [sampleScalarPropertyRightLimit(exProp, 0), sampleScalarPropertyRightLimit(eyProp, 0)],
    );

    return { xProp: { type: 'static', value: pt.x }, yProp: { type: 'static', value: pt.y }, approximated: false };
  }

  let approximated = false;
  const fitAxis = (axis: 'x' | 'y'): IRAnimatedProperty<number> => {
    const evalOnSpan = (t0: number, t1: number, tau: number): number => {
      const start: IRVec2 = [
        sampleScalarPropertyOnSpan(sxProp, t0, t1, tau),
        sampleScalarPropertyOnSpan(syProp, t0, t1, tau),
      ];
      const end: IRVec2 = [
        sampleScalarPropertyOnSpan(exProp, t0, t1, tau),
        sampleScalarPropertyOnSpan(eyProp, t0, t1, tau),
      ];

      return evalEndAt(start, end)[axis];
    };
    const composed = composeScalarSpanKeyframes({
      frames,
      isConstantSpan: (t0, t1) =>
        isScalarPropertyConstantOnSpan(sxProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(syProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(exProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(eyProp, t0, t1),
      evalOnSpan,
      evalRightAtTerminal: frame => evalEndAt(
        [sampleScalarPropertyRightLimit(sxProp, frame), sampleScalarPropertyRightLimit(syProp, frame)],
        [sampleScalarPropertyRightLimit(exProp, frame), sampleScalarPropertyRightLimit(eyProp, frame)],
      )[axis],
      fitSpanPieces: (t0, t1) => subdivideScalarCubicPieces({
        evalFn: tau => evalOnSpan(t0, t1, tau),
        tolerance: 1e-4,
        tauA: 0,
        tauB: 1,
        maxDepth: 6,
        canSplit: createWireTimeSplitGuard(t0, t1, timeContext),
      }),
    });

    if (!composed.ok) {
      approximated = true;
    }

    return { type: 'keyframed', keyframes: composed.keyframes };
  };

  return { xProp: fitAxis('x'), yProp: fitAxis('y'), approximated };
}

function buildAnimatedBoundsGradientEndpointAxes(
  paint: IRGradientPaint,
  shapeData: IRShape,
  strokeWidth: IRAnimatedProperty<number> | undefined,
  timeContext: IRToGETimeContext,
): {
  startX: IRAnimatedProperty<number>;
  startY: IRAnimatedProperty<number>;
  endX: IRAnimatedProperty<number>;
  endY: IRAnimatedProperty<number>;
  startApproximated: boolean;
  endApproximated: boolean;
} | undefined {
  const sxProp = extractVec2AxisProperty(paint.gradientStart, 0);
  const syProp = extractVec2AxisProperty(paint.gradientStart, 1);
  const exProp = extractVec2AxisProperty(paint.gradientEnd, 0);
  const eyProp = extractVec2AxisProperty(paint.gradientEnd, 1);
  const mergedFrames = new Set<number>([
    ...collectShapeBoundsKeyframeFrames(shapeData, strokeWidth),
    ...collectUniqueKeyframeFrames([sxProp, syProp, exProp, eyProp]),
  ]);
  const frames = Array.from(mergedFrames).sort((a, b) => a - b);

  if (frames.length < 2 || !areShapeBoundsNonDegenerateOnFrames(shapeData, strokeWidth, frames)) {
    return undefined;
  }

  const gradientTransform = paint.gradientTransform?.value;
  const fitChannel = (
    endpoint: 'startPoint' | 'endPoint',
    axis: 'x' | 'y',
  ): { prop: IRAnimatedProperty<number>; approximated: boolean } => {
    const evalOnSpan = (t0: number, t1: number, tau: number): number => {
      const start: IRVec2 = [
        sampleScalarPropertyOnSpan(sxProp, t0, t1, tau),
        sampleScalarPropertyOnSpan(syProp, t0, t1, tau),
      ];
      const end: IRVec2 = [
        sampleScalarPropertyOnSpan(exProp, t0, t1, tau),
        sampleScalarPropertyOnSpan(eyProp, t0, t1, tau),
      ];
      const bounds = sampleShapeLocalPixelBoundsOnSpan(shapeData, t0, t1, tau, strokeWidth);

      return mapIRGradientEndpointsToGEUV(paint.type, start, end, bounds, gradientTransform)[endpoint][axis];
    };
    const composed = composeScalarSpanKeyframes({
      frames,
      isConstantSpan: (t0, t1) =>
        isShapeBoundsConstantOnSpan(shapeData, t0, t1, strokeWidth) &&
        isScalarPropertyConstantOnSpan(sxProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(syProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(exProp, t0, t1) &&
        isScalarPropertyConstantOnSpan(eyProp, t0, t1),
      evalOnSpan,
      evalRightAtTerminal: frame => {
        const start: IRVec2 = [
          sampleScalarPropertyRightLimit(sxProp, frame),
          sampleScalarPropertyRightLimit(syProp, frame),
        ];
        const end: IRVec2 = [
          sampleScalarPropertyRightLimit(exProp, frame),
          sampleScalarPropertyRightLimit(eyProp, frame),
        ];
        const bounds = sampleShapeLocalPixelBoundsAtFrame(shapeData, frame, strokeWidth);

        return mapIRGradientEndpointsToGEUV(paint.type, start, end, bounds, gradientTransform)[endpoint][axis];
      },
      fitSpanPieces: (t0, t1) => subdivideScalarCubicPieces({
        evalFn: tau => evalOnSpan(t0, t1, tau),
        tolerance: 1e-4,
        tauA: 0,
        tauB: 1,
        maxDepth: 6,
        canSplit: createWireTimeSplitGuard(t0, t1, timeContext),
      }),
    });

    return {
      prop: { type: 'keyframed', keyframes: composed.keyframes },
      approximated: !composed.ok,
    };
  };

  const startX = fitChannel('startPoint', 'x');
  const startY = fitChannel('startPoint', 'y');
  const endX = fitChannel('endPoint', 'x');
  const endY = fitChannel('endPoint', 'y');

  return {
    startX: startX.prop,
    startY: startY.prop,
    endX: endX.prop,
    endY: endY.prop,
    startApproximated: startX.approximated || startY.approximated,
    endApproximated: endX.approximated || endY.approximated,
  };
}

function requiresCoupledLinearGradientEnd(
  bounds: ShapeLocalPixelBounds,
  gradientTransform?: IRAffineTransform,
): boolean {
  if (bounds.width <= 1e-6 && bounds.height <= 1e-6) {
    return false;
  }
  if (bounds.width <= 1e-6 || bounds.height <= 1e-6) {
    return true;
  }
  const [a, b, c, d] = gradientTransform ?? [1, 0, 0, 1, 0, 0];
  const u1x = a / bounds.width;
  const u1y = -b / bounds.height;
  const u2x = c / bounds.width;
  const u2y = -d / bounds.height;
  const u1Sq = u1x * u1x + u1y * u1y;
  const u2Sq = u2x * u2x + u2y * u2y;
  const dot = u1x * u2x + u1y * u2y;
  const tol = 1e-6 * Math.max(u1Sq, u2Sq, 1e-12);

  return Math.abs(dot) > tol || Math.abs(u1Sq - u2Sq) > tol;
}

function appendPaintTimelineTracks(
  context: TrackEmissionContext,
  listKind: 'fills' | 'strokes',
  paints: readonly IRShapePaint[],
  shapeData: IRShape,
  strokeWidth: IRAnimatedProperty<number> | undefined,
  shapeBounds: ShapeLocalPixelBounds,
  boundsAnimated: boolean,
  pushIfDefined: (ref: DataPath | undefined) => void,
): void {
  for (let idx = 0; idx < paints.length; idx++) {
    const paint = paints[idx];

    if (paint.type === IRPaintType.Solid) {
      pushIfDefined(appendSolidColorPropertyTrack(context, `${listKind}.${idx}.color`, paint.color, paint.opacity));
    } else if (
      paint.type === IRPaintType.LinearGradient ||
      paint.type === IRPaintType.RadialGradient ||
      paint.type === IRPaintType.AngularGradient
    ) {
      const startPath = `${listKind}.${idx}.startPoint`;
      const endPath = `${listKind}.${idx}.endPoint`;

      if (boundsAnimated) {
        const dynamicAxes = buildAnimatedBoundsGradientEndpointAxes(paint, shapeData, strokeWidth, context.timeContext);

        if (dynamicAxes != null) {
          if (dynamicAxes.startApproximated) {
            pushTrackApproximatedDiagnostic(context, startPath);
          }
          if (dynamicAxes.endApproximated) {
            pushTrackApproximatedDiagnostic(context, endPath);
          }
          pushIfDefined(appendVector2PropertyTrackFromAxes(context, startPath, dynamicAxes.startX, dynamicAxes.startY));
          pushIfDefined(appendVector2PropertyTrackFromAxes(context, endPath, dynamicAxes.endX, dynamicAxes.endY));
          continue;
        }
        pushShapeDiagnosticOnce({
          diagnostics: context.diagnostics,
          compositionId: context.compositionId,
          layerId: context.layerId,
          shapeIndex: context.shapeIndex,
          subpath: listKind === 'fills' ? `fills[${idx}]` : `strokes[${idx}].paint`,
          code: 'GE_SHAPE_GRADIENT_BOUNDS_APPROXIMATED',
          feature: `${listKind}.${idx}.gradient`,
          message:
            'Shape geometry animates through a zero-width or zero-height bound; gradient UV endpoints were ' +
            'mapped against non-degenerate fallback bounds instead of compensating per-frame UV normalization.',
        });
      }

      const startAnimated = hasAnimatedVec2Variation(paint.gradientStart);
      const endAnimated = hasAnimatedVec2Variation(paint.gradientEnd);

      if (!startAnimated && !endAnimated) {
        continue;
      }

      if (startAnimated) {
        const startAxes = buildDirectUVEndpointAxes(paint.gradientStart, shapeBounds, paint.gradientTransform?.value);

        pushIfDefined(appendVector2PropertyTrackFromAxes(context, startPath, startAxes.xProp, startAxes.yProp));
      }
      const isCoupledLinear =
        paint.type === IRPaintType.LinearGradient &&
        requiresCoupledLinearGradientEnd(shapeBounds, paint.gradientTransform?.value);

      if (isCoupledLinear) {
        const endAxes = buildAnisotropicLinearGradientEndAxes(paint, shapeBounds, context.timeContext);

        if (endAxes.approximated) {
          pushTrackApproximatedDiagnostic(context, endPath);
        }
        pushIfDefined(appendVector2PropertyTrackFromAxes(context, endPath, endAxes.xProp, endAxes.yProp));
      } else if (endAnimated) {
        const endAxes = buildDirectUVEndpointAxes(paint.gradientEnd, shapeBounds, paint.gradientTransform?.value);

        pushIfDefined(appendVector2PropertyTrackFromAxes(context, endPath, endAxes.xProp, endAxes.yProp));
      }
    }
  }
}

/**
 * Appends a child `ObjectBindingTrack` for `componentId` under `itemObjectBindingTrackId`
 * whenever `shapeData` or `renderStyle` carries animated geometry, position, trim paths, or paints.
 */
export function appendShapeTimelineTracks(options: {
  collector: ECSCollector;
  itemObjectBindingTrackId: string;
  componentId: string;
  shapeData: IRShape;
  renderStyle: ShapeRenderStyle;
  ratio: number;
  delay: number;
  duration: number;
  endBehavior: EndBehavior;
  timeContext: IRToGETimeContext;
  diagnostics?: ConversionDiagnostic[];
  compositionId?: string;
  layerId?: string;
  shapeIndex?: number;
}): GeneratedComponentBinding | undefined {
  const {
    collector,
    itemObjectBindingTrackId,
    componentId,
    shapeData,
    renderStyle,
    ratio,
    delay,
    duration,
    endBehavior,
    timeContext,
    diagnostics,
    compositionId,
    layerId,
    shapeIndex = 0,
  } = options;
  const itemTrack = collector.miscs.find(misc => misc.id === itemObjectBindingTrackId);

  if (itemTrack == null || !Array.isArray(itemTrack['children'])) {
    return undefined;
  }

  const context: TrackEmissionContext = {
    collector,
    delay,
    duration,
    endBehavior,
    timeContext,
    diagnostics,
    compositionId,
    layerId,
    shapeIndex,
  };
  const childTracks: DataPath[] = [];
  const pushIfDefined = (ref: DataPath | undefined): void => {
    if (ref != null) {
      childTracks.push(ref);
    }
  };

  switch (shapeData.primitiveType) {
    case IRShapePrimitiveType.Custom:
      childTracks.push(...appendCustomPathMorphTracks(context, shapeData.customPaths, ratio));

      break;
    case IRShapePrimitiveType.Rectangle: {
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.width', shapeData.width, ratio));
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.height', shapeData.height, ratio));
      const roundnessResult = buildRectangleRoundnessProperty(shapeData, timeContext);

      if (roundnessResult != null) {
        if (roundnessResult.approximated) {
          pushTrackApproximatedDiagnostic(context, 'shape.roundness');
        }
        pushIfDefined(appendFloatPropertyTrack(context, 'shape.roundness', roundnessResult.property, 1));
      }

      break;
    }
    case IRShapePrimitiveType.Ellipse:
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.xRadius', shapeData.xRadius, ratio));
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.yRadius', shapeData.yRadius, ratio));

      break;
    case IRShapePrimitiveType.Polygon:
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.radius', shapeData.radius, ratio));
      if (shapeData.roundness != null) {
        pushIfDefined(appendFloatPropertyTrack(context, 'shape.roundness', shapeData.roundness, 1));
      }

      break;
    case IRShapePrimitiveType.Star:
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.innerRadius', shapeData.innerRadius, ratio));
      pushIfDefined(appendFloatPropertyTrack(context, 'shape.outerRadius', shapeData.outerRadius, ratio));
      if (shapeData.innerRoundness != null) {
        pushIfDefined(appendFloatPropertyTrack(context, 'shape.innerRoundness', shapeData.innerRoundness, 1));
      }
      if (shapeData.outerRoundness != null) {
        pushIfDefined(appendFloatPropertyTrack(context, 'shape.outerRoundness', shapeData.outerRoundness, 1));
      }

      break;
  }

  pushIfDefined(appendVector2PropertyTrack(context, 'shape.transform.position', shapeData.position, ratio));

  if (shapeData.trimPath != null) {
    const emitStrokeTrim = renderStyle.strokes.length > 0;
    const emitFillTrim = renderStyle.fills.length > 0;

    for (const field of ['start', 'end', 'offset'] as const) {
      const prop = shapeData.trimPath[field];

      if (prop != null) {
        if (emitStrokeTrim) {
          pushIfDefined(appendFloatPropertyTrack(context, `strokeTrimPath.${field}`, prop, 1));
        }
        if (emitFillTrim) {
          pushIfDefined(appendFloatPropertyTrack(context, `fillTrimPath.${field}`, prop, 1));
        }
      }
    }
  }

  const primaryStroke = renderStyle.strokes[0];
  const shapeBounds = resolveInitialShapeGradientBounds(shapeData, primaryStroke?.width, 0.5, timeContext.inFrame);
  const boundsAnimated = hasAnimatedShapeBounds(shapeData, primaryStroke?.width);

  if (primaryStroke != null) {
    pushIfDefined(appendFloatPropertyTrack(context, 'strokeWidth', primaryStroke.width, ratio));
  }

  appendPaintTimelineTracks(
    context,
    'fills',
    renderStyle.fills,
    shapeData,
    primaryStroke?.width,
    shapeBounds,
    boundsAnimated,
    pushIfDefined,
  );
  appendPaintTimelineTracks(
    context,
    'strokes',
    renderStyle.strokes.map(stroke => stroke.paint),
    shapeData,
    primaryStroke?.width,
    shapeBounds,
    boundsAnimated,
    pushIfDefined,
  );

  if (childTracks.length === 0) {
    return undefined;
  }

  const componentTrackId = createId();
  const componentBindingTrack: TrackAssetData & GeneratedMiscData = {
    id: componentTrackId,
    dataType: DataType.ObjectBindingTrack,
    children: childTracks,
    clips: [],
  };

  collector.miscs.push(componentBindingTrack);
  itemTrack['children'].push(toDataPath(componentTrackId));

  return { componentId, objectBindingTrackId: componentTrackId };
}
