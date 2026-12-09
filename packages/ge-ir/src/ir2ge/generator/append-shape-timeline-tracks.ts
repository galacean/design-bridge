import {
  IRPaintType, IRShapePrimitiveType,
  type IRAnimatedProperty, type IRBezierPath, type IRColor,
  type IRShape, type IRShapePaint, type IRVec2,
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
import { hasAnimatedScalarVariation } from '../../common/scalar-curve';
import { convertIRScalarKeyframesToGE, type IRToGETimeContext } from '../converter/bezier';
import {
  buildRectangleRoundnessProperty,
  composeAlphaProductProperty,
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

function appendPaintTimelineTracks(
  context: TrackEmissionContext,
  listKind: 'fills' | 'strokes',
  paints: readonly IRShapePaint[],
  ratio: number,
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
      pushIfDefined(appendVector2PropertyTrack(context, `${listKind}.${idx}.startPoint`, paint.gradientStart, ratio));
      pushIfDefined(appendVector2PropertyTrack(context, `${listKind}.${idx}.endPoint`, paint.gradientEnd, ratio));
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

  if (primaryStroke != null) {
    pushIfDefined(appendFloatPropertyTrack(context, 'strokeWidth', primaryStroke.width, ratio));
  }

  appendPaintTimelineTracks(context, 'fills', renderStyle.fills, ratio, pushIfDefined);
  appendPaintTimelineTracks(
    context,
    'strokes',
    renderStyle.strokes.map(stroke => stroke.paint),
    ratio,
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
