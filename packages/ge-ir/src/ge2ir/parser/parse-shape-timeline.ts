import {
  IRPaintType, IRShapePrimitiveType, IRTrimPathMode,
  type IRAnimatedProperty, type IRGradientPaint, type IRKeyframe, type IRShape, type IRShapePaint,
} from '@galacean/animation-ir';
import { DataType, type DataPath } from '@galacean/effects-specification';
import { resolveDataPathId } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import { clampNonNegative, clampPercentage, clampUnit } from '../../common/math';
import {
  collectUniqueKeyframeFrames,
  composeScalarSpanKeyframes,
  isScalarPropertyConstantOnSpan,
  sampleScalarPropertyOnSpan,
  sampleScalarPropertyRightLimit,
  subdivideScalarCubicPieces,
  toScalarAnimatedProperty,
} from '../../common/scalar-curve';
import {
  areShapeBoundsNonDegenerateOnFrames, collectShapeBoundsKeyframeFrames, computeShapeLocalPixelBounds,
  hasAnimatedShapeBounds, isShapeBoundsConstantOnSpan, mapGEUVGradientEndpointsToIR,
  sampleShapeLocalPixelBoundsAtFrame, sampleShapeLocalPixelBoundsOnSpan, type ShapeLocalPixelBounds,
} from '../../common/shape-gradient';
import { CUSTOM_SHAPE_VERTEX_TRACK_PATH_RE } from '../../common/shape-timeline-paths';
import type { GESceneContext } from '../types';
import { pushAsymmetricTrimPathDiagnosticOnce, readStaticGETrimField } from './component';
import {
  buildAnimatedCustomPathsFromTracks,
  reconstructRectangleCornerRadiusProperty,
  type RawGEVertexTrackSet,
} from './convert-shape-timeline-geometry';
import {
  combineVector2AnimatedProperty,
  parseColorTrackProperties,
  parseFloatTrackKeyframes,
  parseVector2TrackCurves,
  resolveSingleTrackClip,
  type ParsedVector2Curves,
  type ResolvedPropertyClip,
} from './parse-property-track-curves';

interface PendingTrimTrackEntry {
  trackId: string;
  prop: IRAnimatedProperty<number>;
}

type TrimFieldName = 'start' | 'end' | 'offset';
type TrimTrackTarget = 'strokeTrimPath' | 'fillTrimPath';

const RECTANGLE_GEOMETRY_TRACK_PATHS = new Set(['shape.width', 'shape.height', 'shape.roundness']);
const GRADIENT_ENDPOINT_TRACK_PATH_RE = /^(fills|strokes)\.(\d+)\.(startPoint|endPoint)$/;

interface PendingGradientEndpointEntry {
  listKind: 'fills' | 'strokes';
  rawIndex: number;
  paint: IRGradientPaint;
  startTrackId?: string;
  startUVCurves?: ParsedVector2Curves;
  endTrackId?: string;
  endUVCurves?: ParsedVector2Curves;
}

interface ShapeTimelineCommitState {
  originalShape: IRShape;
  nextShape: IRShape;
  shapeBounds: ShapeLocalPixelBounds;
  component: Record<string, unknown>;
  componentId: string;
  inFrame: number;
  fillIndexMap?: ReadonlyMap<number, number>;
  strokeIndexMap?: ReadonlyMap<number, number>;
  ctx: GESceneContext;
  consumedTrackIds: Set<string>;
  vertexTracks: RawGEVertexTrackSet;
  pendingVertexTracks: Array<{ trackId: string; propPath: string; curves: ParsedVector2Curves }>;
  hasUnconsumableVertexTrack: boolean;
  pendingRectGeometryTracks: Array<{ trackId: string; propPath: string }>;
  hasUnconsumableRectGeometryTrack: boolean;
  rectangleRoundnessKeyframes?: IRKeyframe<number>[];
  pendingTrimTracks: Record<TrimFieldName, Partial<Record<TrimTrackTarget, PendingTrimTrackEntry>>>;
  pendingGradientTracks: Map<string, PendingGradientEndpointEntry>;
  unconsumableGradientPaints: Set<string>;
  rawPoints: Array<{ x?: number; y?: number }>;
  rawEasingIns: Array<{ x?: number; y?: number }>;
  rawEasingOuts: Array<{ x?: number; y?: number }>;
}

function areScalarAnimatedPropsEquivalent(
  left: IRAnimatedProperty<number>,
  right: IRAnimatedProperty<number>,
): boolean {
  if (left.type === 'static' && right.type === 'static') {
    return Math.abs(left.value - right.value) <= 1e-4;
  }
  const frames = collectUniqueKeyframeFrames([left, right], 1e-4);

  if (frames.length === 0) {
    return Math.abs(sampleScalarPropertyRightLimit(left, 0) - sampleScalarPropertyRightLimit(right, 0)) <= 1e-4;
  }
  for (const frame of frames) {
    if (Math.abs(sampleScalarPropertyRightLimit(left, frame) - sampleScalarPropertyRightLimit(right, frame)) > 1e-4) {
      return false;
    }
  }
  for (let i = 0; i + 1 < frames.length; i++) {
    for (const tau of [0.25, 0.5, 0.75] as const) {
      if (Math.abs(sampleScalarPropertyOnSpan(left, frames[i], frames[i + 1], tau) - sampleScalarPropertyOnSpan(right, frames[i], frames[i + 1], tau)) > 1e-4) {
        return false;
      }
    }
  }

  return true;
}

function pushShapeTrackPrecisionDiagnostic(
  ctx: GESceneContext,
  componentId: string,
  trackId: string,
  propPath: string,
): void {
  ctx.diagnostics.push({
    code: 'GE_SHAPE_TRACK_PRECISION_EXCEEDED',
    severity: 'warning',
    action: 'unsupported',
    path: `$.miscs[id=${JSON.stringify(trackId)}]`,
    sourceId: componentId,
    feature: propPath,
    message:
      `GE shape track '${propPath}' exceeded the normalization error tolerance at the subdivision limit ` +
      'and was retained in preservedData.',
  });
}

function resolvePaintAt(
  state: ShapeTimelineCommitState,
  listKind: 'fills' | 'strokes',
  rawIndex: number,
): IRShapePaint | undefined {
  const irIndex = listKind === 'fills'
    ? (state.fillIndexMap != null ? state.fillIndexMap.get(rawIndex) : rawIndex)
    : (state.strokeIndexMap != null ? state.strokeIndexMap.get(rawIndex) : rawIndex);

  if (irIndex == null) {
    return undefined;
  }

  return listKind === 'fills' ? state.nextShape.fills[irIndex] : state.nextShape.strokes[irIndex]?.paint;
}

function applyFloatPropertyTrack(
  state: ShapeTimelineCommitState,
  childId: string,
  propPath: string,
  clip: ResolvedPropertyClip,
): void {
  const { nextShape, component, inFrame, ctx, consumedTrackIds, pendingRectGeometryTracks } = state;
  const scaleInvRatio = (v: number): number => clampNonNegative(v / ctx.ratio);
  const parseAndAssign = (
    current: IRAnimatedProperty<number> | undefined,
    transform: (raw: number) => number,
    fallbackInit: number | undefined,
    assign: (prop: IRAnimatedProperty<number>) => void,
    deferRect = false,
  ): void => {
    const initVal = current?.type === 'static' ? current.value : fallbackInit;
    const kfs = parseFloatTrackKeyframes(clip, transform, initVal, inFrame);

    if (kfs != null) {
      assign(toScalarAnimatedProperty(kfs));
      if (deferRect) {
        pendingRectGeometryTracks.push({ trackId: childId, propPath });
      } else {
        consumedTrackIds.add(childId);
      }
    } else if (deferRect) {
      state.hasUnconsumableRectGeometryTrack = true;
    }
  };

  if (nextShape.primitiveType === IRShapePrimitiveType.Rectangle) {
    if (propPath === 'shape.width') {
      parseAndAssign(nextShape.width, scaleInvRatio, undefined, prop => { nextShape.width = prop; }, true);

      return;
    }
    if (propPath === 'shape.height') {
      parseAndAssign(nextShape.height, scaleInvRatio, undefined, prop => { nextShape.height = prop; }, true);

      return;
    }
    if (propPath === 'shape.roundness') {
      const initRoundness = typeof component['roundness'] === 'number' && Number.isFinite(component['roundness'])
        ? clampPercentage(component['roundness'])
        : 0;
      const kfs = parseFloatTrackKeyframes(clip, clampPercentage, initRoundness, inFrame);

      if (kfs != null) {
        state.rectangleRoundnessKeyframes = kfs;
        pendingRectGeometryTracks.push({ trackId: childId, propPath });
      } else {
        state.hasUnconsumableRectGeometryTrack = true;
      }

      return;
    }
  } else if (nextShape.primitiveType === IRShapePrimitiveType.Ellipse) {
    if (propPath === 'shape.xRadius') {
      parseAndAssign(nextShape.xRadius, scaleInvRatio, undefined, prop => { nextShape.xRadius = prop; });

      return;
    }
    if (propPath === 'shape.yRadius') {
      parseAndAssign(nextShape.yRadius, scaleInvRatio, undefined, prop => { nextShape.yRadius = prop; });

      return;
    }
  } else if (nextShape.primitiveType === IRShapePrimitiveType.Polygon) {
    if (propPath === 'shape.radius') {
      parseAndAssign(nextShape.radius, scaleInvRatio, undefined, prop => { nextShape.radius = prop; });

      return;
    }
    if (propPath === 'shape.roundness') {
      const initRoundness = typeof component['roundness'] === 'number' && Number.isFinite(component['roundness'])
        ? clampPercentage(component['roundness'])
        : 0;

      parseAndAssign(nextShape.roundness, clampPercentage, initRoundness, prop => { nextShape.roundness = prop; });

      return;
    }
  } else if (nextShape.primitiveType === IRShapePrimitiveType.Star) {
    if (propPath === 'shape.innerRadius') {
      parseAndAssign(nextShape.innerRadius, scaleInvRatio, undefined, prop => { nextShape.innerRadius = prop; });

      return;
    }
    if (propPath === 'shape.outerRadius') {
      parseAndAssign(nextShape.outerRadius, scaleInvRatio, undefined, prop => { nextShape.outerRadius = prop; });

      return;
    }
    if (propPath === 'shape.innerRoundness') {
      parseAndAssign(nextShape.innerRoundness, clampPercentage, 0, prop => { nextShape.innerRoundness = prop; });

      return;
    }
    if (propPath === 'shape.outerRoundness') {
      parseAndAssign(nextShape.outerRoundness, clampPercentage, 0, prop => { nextShape.outerRoundness = prop; });

      return;
    }
  }

  if (propPath === 'strokeWidth') {
    if (nextShape.strokes.length === 0) {
      return;
    }
    const initSw = nextShape.strokes[0]?.width.type === 'static' ? nextShape.strokes[0].width.value : undefined;
    const kfs = parseFloatTrackKeyframes(clip, scaleInvRatio, initSw, inFrame);

    if (kfs != null) {
      const widthProp = toScalarAnimatedProperty(kfs);

      for (const stroke of nextShape.strokes) {
        stroke.width = structuredClone(widthProp);
      }
      consumedTrackIds.add(childId);
    }

    return;
  }

  const trimMatch = /^(strokeTrimPath|fillTrimPath)\.(start|end|offset)$/.exec(propPath);

  if (trimMatch == null) {
    return;
  }
  const trimTarget = trimMatch[1] as TrimTrackTarget;
  const trimField = trimMatch[2] as TrimFieldName;
  const rawTrimObj = isRecord(component[trimTarget]) ? component[trimTarget] : undefined;
  const rawInit = rawTrimObj?.[trimField];
  const existingStatic = state.originalShape.trimPath?.[trimField];
  const initTrimVal = typeof rawInit === 'number' && Number.isFinite(rawInit)
    ? (trimField === 'offset' ? rawInit : clampUnit(rawInit))
    : existingStatic?.type === 'static'
      ? existingStatic.value
      : undefined;
  const kfs = parseFloatTrackKeyframes(
    clip,
    trimField === 'offset' ? v => v : clampUnit,
    initTrimVal,
    inFrame,
  );

  if (kfs != null) {
    state.pendingTrimTracks[trimField][trimTarget] = {
      trackId: childId,
      prop: toScalarAnimatedProperty(kfs),
    };
  }
}

function applyVector2PropertyTrack(
  state: ShapeTimelineCommitState,
  childId: string,
  propPath: string,
  clip: ResolvedPropertyClip,
): void {
  const { nextShape, inFrame, ctx, consumedTrackIds } = state;

  const pixelValueTolerance = 0.25;

  if (propPath === 'shape.transform.position') {
    const initPos = nextShape.position.type === 'static' ? nextShape.position.value : undefined;
    const vec2Curves = parseVector2TrackCurves(clip, v => v / ctx.ratio, v => -v / ctx.ratio, initPos, inFrame);
    const combined = vec2Curves != null ? combineVector2AnimatedProperty(vec2Curves, pixelValueTolerance) : undefined;

    if (combined != null) {
      nextShape.position = combined;
      consumedTrackIds.add(childId);
    }

    return;
  }

  const customVertexMatch = CUSTOM_SHAPE_VERTEX_TRACK_PATH_RE.exec(propPath);

  if (customVertexMatch != null && nextShape.primitiveType === IRShapePrimitiveType.Custom) {
    const bucket = customVertexMatch[1] as 'points' | 'easingIns' | 'easingOuts';
    const ptIndex = Number(customVertexMatch[2]);
    const rawSourceList = bucket === 'points'
      ? state.rawPoints
      : bucket === 'easingIns'
        ? state.rawEasingIns
        : state.rawEasingOuts;
    const rawInit = rawSourceList[ptIndex];
    const initPair: [number, number] | undefined =
      typeof rawInit?.x === 'number' && typeof rawInit?.y === 'number'
        ? [rawInit.x, rawInit.y]
        : undefined;
    // Keep unrounded raw GE world coordinates here; `buildAnimatedCustomPathsFromTracks` applies contour `transform`.
    const vec2Curves = parseVector2TrackCurves(clip, v => v, v => v, initPair, inFrame, false);

    if (vec2Curves != null) {
      state.vertexTracks[bucket].set(ptIndex, vec2Curves);
      state.pendingVertexTracks.push({ trackId: childId, propPath, curves: vec2Curves });
    } else {
      state.hasUnconsumableVertexTrack = true;
    }

    return;
  }

  const gradEndpointMatch = GRADIENT_ENDPOINT_TRACK_PATH_RE.exec(propPath);

  if (gradEndpointMatch == null) {
    return;
  }
  const listKind = gradEndpointMatch[1] as 'fills' | 'strokes';
  const idx = Number(gradEndpointMatch[2]);
  const endpoint = gradEndpointMatch[3] as 'startPoint' | 'endPoint';
  const key = `${listKind}.${idx}`;
  const targetPaint = resolvePaintAt(state, listKind, idx);

  if (
    targetPaint == null ||
    (targetPaint.type !== IRPaintType.LinearGradient &&
      targetPaint.type !== IRPaintType.RadialGradient &&
      targetPaint.type !== IRPaintType.AngularGradient)
  ) {
    return;
  }
  const rawList = state.component[listKind];
  const rawPaint = Array.isArray(rawList) && isRecord(rawList[idx]) ? rawList[idx] : undefined;
  const rawPoint = rawPaint != null && isRecord(rawPaint[endpoint]) ? rawPaint[endpoint] : undefined;
  const initUV: [number, number] | undefined =
    typeof rawPoint?.['x'] === 'number' && typeof rawPoint?.['y'] === 'number'
      ? [rawPoint['x'], rawPoint['y']]
      : undefined;
  const uvCurves = parseVector2TrackCurves(clip, v => v, v => v, initUV, inFrame, false);

  if (uvCurves == null) {
    state.unconsumableGradientPaints.add(key);

    return;
  }
  const entry = state.pendingGradientTracks.get(key) ?? {
    listKind,
    rawIndex: idx,
    paint: targetPaint,
  };

  if (endpoint === 'startPoint') {
    entry.startTrackId = childId;
    entry.startUVCurves = uvCurves;
  } else {
    entry.endTrackId = childId;
    entry.endUVCurves = uvCurves;
  }
  state.pendingGradientTracks.set(key, entry);
}

function applyColorPropertyTrack(
  state: ShapeTimelineCommitState,
  childId: string,
  propPath: string,
  clip: ResolvedPropertyClip,
): void {
  const colorMatch = /^(fills|strokes)\.(\d+)\.color$/.exec(propPath);

  if (colorMatch == null) {
    return;
  }
  const listKind = colorMatch[1] as 'fills' | 'strokes';
  const targetPaint = resolvePaintAt(state, listKind, Number(colorMatch[2]));

  if (targetPaint?.type !== IRPaintType.Solid) {
    return;
  }
  const initColor = targetPaint.color.type === 'static' ? targetPaint.color.value : undefined;
  const parsedColor = parseColorTrackProperties(clip, initColor, state.inFrame);

  if (parsedColor != null) {
    targetPaint.color = parsedColor.color;
    if (parsedColor.opacity != null) {
      targetPaint.opacity = parsedColor.opacity;
    }
    state.consumedTrackIds.add(childId);
  }
}

function commitTrimPathTracks(state: ShapeTimelineCommitState): void {
  const { component, componentId, ctx, nextShape, pendingTrimTracks, consumedTrackIds } = state;
  const hasStrokes = Array.isArray(component['strokes']) && component['strokes'].length > 0;
  const hasFills = Array.isArray(component['fills']) && component['fills'].length > 0;
  const hasBothPaints = hasStrokes && hasFills;
  const diagnosticPath = `$.components[id=${JSON.stringify(componentId)}].fillTrimPath`;

  for (const field of ['start', 'end', 'offset'] as const) {
    const strokeEntry = pendingTrimTracks[field].strokeTrimPath;
    const fillEntry = pendingTrimTracks[field].fillTrimPath;
    const primary = hasStrokes ? (strokeEntry ?? fillEntry) : (fillEntry ?? strokeEntry);

    if (primary == null) {
      continue;
    }
    if (strokeEntry != null && fillEntry != null) {
      if (!areScalarAnimatedPropsEquivalent(strokeEntry.prop, fillEntry.prop)) {
        pushAsymmetricTrimPathDiagnosticOnce(ctx, diagnosticPath, componentId);
      }
    } else if (hasBothPaints) {
      const otherTarget: TrimTrackTarget = strokeEntry != null ? 'fillTrimPath' : 'strokeTrimPath';
      const otherStaticProp: IRAnimatedProperty<number> = {
        type: 'static',
        value: readStaticGETrimField(component, otherTarget, field),
      };

      if (!areScalarAnimatedPropsEquivalent(primary.prop, otherStaticProp)) {
        pushAsymmetricTrimPathDiagnosticOnce(ctx, diagnosticPath, componentId);
      }
    }

    if (nextShape.trimPath == null) {
      nextShape.trimPath = { mode: IRTrimPathMode.Simultaneous };
    }
    nextShape.trimPath[field] = primary.prop;
    if (strokeEntry != null) {
      consumedTrackIds.add(strokeEntry.trackId);
    }
    if (fillEntry != null) {
      consumedTrackIds.add(fillEntry.trackId);
    }
  }
}

function rollbackRectangleGeometry(state: ShapeTimelineCommitState): void {
  const { originalShape, nextShape } = state;

  if (originalShape.primitiveType === IRShapePrimitiveType.Rectangle && nextShape.primitiveType === IRShapePrimitiveType.Rectangle) {
    nextShape.width = structuredClone(originalShape.width);
    nextShape.height = structuredClone(originalShape.height);
    nextShape.cornerRadius = originalShape.cornerRadius == null
      ? undefined
      : structuredClone(originalShape.cornerRadius);
  }
}

function commitRectangleGeometryTracks(state: ShapeTimelineCommitState): void {
  const {
    nextShape, component, componentId, ctx,
    pendingRectGeometryTracks, hasUnconsumableRectGeometryTrack, rectangleRoundnessKeyframes, consumedTrackIds,
  } = state;

  if (nextShape.primitiveType !== IRShapePrimitiveType.Rectangle || pendingRectGeometryTracks.length === 0) {
    return;
  }
  if (hasUnconsumableRectGeometryTrack) {
    rollbackRectangleGeometry(state);

    return;
  }
  const hasExplicitRoundness = typeof component['roundness'] === 'number' && Number.isFinite(component['roundness']);
  const needsCornerReconstruction =
    rectangleRoundnessKeyframes != null ||
    (hasExplicitRoundness && (nextShape.width.type === 'keyframed' || nextShape.height.type === 'keyframed'));

  if (!needsCornerReconstruction) {
    for (const entry of pendingRectGeometryTracks) {
      consumedTrackIds.add(entry.trackId);
    }

    return;
  }

  const initRoundness = hasExplicitRoundness ? clampPercentage(component['roundness'] as number) : 0;
  const roundnessPctProp: IRAnimatedProperty<number> = rectangleRoundnessKeyframes != null
    ? toScalarAnimatedProperty(rectangleRoundnessKeyframes)
    : { type: 'static', value: initRoundness };
  const reconstructedCorner = reconstructRectangleCornerRadiusProperty(
    nextShape.width,
    nextShape.height,
    roundnessPctProp,
  );

  if (reconstructedCorner != null) {
    nextShape.cornerRadius = reconstructedCorner;
    for (const entry of pendingRectGeometryTracks) {
      consumedTrackIds.add(entry.trackId);
    }
  } else {
    rollbackRectangleGeometry(state);
    const primary = pendingRectGeometryTracks[pendingRectGeometryTracks.length - 1];

    pushShapeTrackPrecisionDiagnostic(ctx, componentId, primary.trackId, primary.propPath);
  }
}

function commitCustomVertexTracks(state: ShapeTimelineCommitState): void {
  const {
    nextShape, component, inFrame, ctx,
    vertexTracks, pendingVertexTracks, hasUnconsumableVertexTrack, consumedTrackIds,
  } = state;

  if (
    nextShape.primitiveType !== IRShapePrimitiveType.Custom ||
    nextShape.customPaths.type !== 'static' ||
    hasUnconsumableVertexTrack ||
    pendingVertexTracks.length === 0
  ) {
    return;
  }

  const animatedPaths = buildAnimatedCustomPathsFromTracks(component, ctx.ratio, inFrame, vertexTracks);

  if (animatedPaths != null) {
    nextShape.customPaths = animatedPaths;
    for (const entry of pendingVertexTracks) {
      consumedTrackIds.add(entry.trackId);
    }
  }
}

function scaleUVAxisCurvesToPixels(
  curves: ParsedVector2Curves,
  bounds: ShapeLocalPixelBounds,
): ParsedVector2Curves {
  const mapX = (u: number): number => (bounds.width > 1e-6 ? bounds.minX + u * bounds.width : bounds.minX);
  const mapY = (v: number): number => (bounds.height > 1e-6 ? bounds.maxY - v * bounds.height : bounds.maxY);
  const mapKeyframes = (
    keyframes: readonly IRKeyframe<number>[],
    mapFn: (value: number) => number,
  ): IRKeyframe<number>[] => keyframes.map(({ value, endValue, ...rest }) => ({
    ...rest,
    value: mapFn(value),
    ...(endValue != null && { endValue: mapFn(endValue) }),
  }));

  return {
    xKeyframes: mapKeyframes(curves.xKeyframes, mapX),
    yKeyframes: mapKeyframes(curves.yKeyframes, mapY),
  };
}

function readRawGradientEndpointUV(
  component: Record<string, unknown>,
  listKind: 'fills' | 'strokes',
  rawIndex: number,
  endpoint: 'startPoint' | 'endPoint',
): [number, number] {
  const rawList = component[listKind];
  const rawPaint = Array.isArray(rawList) && isRecord(rawList[rawIndex]) ? rawList[rawIndex] : undefined;
  const rawPoint = rawPaint != null && isRecord(rawPaint[endpoint]) ? rawPaint[endpoint] : undefined;
  const x = typeof rawPoint?.['x'] === 'number' && Number.isFinite(rawPoint['x']) ? rawPoint['x'] : 0;
  const y = typeof rawPoint?.['y'] === 'number' && Number.isFinite(rawPoint['y']) ? rawPoint['y'] : 0;

  return [x, y];
}

function isGradientPaint(paint: IRShapePaint | undefined): paint is IRGradientPaint {
  return paint != null && (
    paint.type === IRPaintType.LinearGradient ||
    paint.type === IRPaintType.RadialGradient ||
    paint.type === IRPaintType.AngularGradient
  );
}

function collectGradientEndpointEntries(
  state: ShapeTimelineCommitState,
  boundsAnimated: boolean,
): Array<[string, PendingGradientEndpointEntry]> {
  const entries = Array.from(state.pendingGradientTracks.entries());

  if (!boundsAnimated) {
    return entries;
  }

  const seenKeys = new Set(state.pendingGradientTracks.keys());
  const addStaticList = (
    listKind: 'fills' | 'strokes',
    indexMap: ReadonlyMap<number, number> | undefined,
    irCount: number,
  ): void => {
    const pairs: Array<[number, number]> = indexMap != null
      ? Array.from(indexMap.entries())
      : Array.from({ length: irCount }, (_, i) => [i, i]);

    for (const [rawIndex, irIndex] of pairs) {
      const key = `${listKind}.${rawIndex}`;

      if (seenKeys.has(key) || state.unconsumableGradientPaints.has(key)) {
        continue;
      }
      const paint = listKind === 'fills'
        ? state.nextShape.fills[irIndex]
        : state.nextShape.strokes[irIndex]?.paint;

      if (isGradientPaint(paint)) {
        seenKeys.add(key);
        entries.push([key, { listKind, rawIndex, paint }]);
      }
    }
  };

  addStaticList('fills', state.fillIndexMap, state.nextShape.fills.length);
  addStaticList('strokes', state.strokeIndexMap, state.nextShape.strokes.length);

  return entries;
}

function commitGradientEndpointTracks(
  state: ShapeTimelineCommitState,
  strokeWidthPx: number,
  strokeAlignment: number,
): void {
  const { shapeBounds, component, componentId, ctx, consumedTrackIds } = state;

  if (state.hasUnconsumableVertexTrack || state.hasUnconsumableRectGeometryTrack) {
    return;
  }

  const pixelValueTolerance = Math.max(1e-3, 1e-4 / ctx.ratio);
  const primaryStrokeWidth: IRAnimatedProperty<number> | undefined =
    state.nextShape.strokes[0]?.width ??
    (strokeWidthPx > 0 ? { type: 'static', value: strokeWidthPx } : undefined);
  const boundsAnimated = hasAnimatedShapeBounds(state.nextShape, primaryStrokeWidth);

  for (const [key, entry] of collectGradientEndpointEntries(state, boundsAnimated)) {
    const { paint, listKind, rawIndex, startTrackId, startUVCurves, endTrackId, endUVCurves } = entry;
    const isAnisotropicLinear =
      paint.type === IRPaintType.LinearGradient && Math.abs(shapeBounds.width - shapeBounds.height) > 1e-6;

    if (!isAnisotropicLinear && !boundsAnimated) {
      if (startUVCurves != null && startTrackId != null) {
        const combinedStart = combineVector2AnimatedProperty(
          scaleUVAxisCurvesToPixels(startUVCurves, shapeBounds),
          pixelValueTolerance,
        );

        if (combinedStart != null) {
          paint.gradientStart = combinedStart;
          consumedTrackIds.add(startTrackId);
        }
      }
      if (endUVCurves != null && endTrackId != null) {
        const combinedEnd = combineVector2AnimatedProperty(
          scaleUVAxisCurvesToPixels(endUVCurves, shapeBounds),
          pixelValueTolerance,
        );

        if (combinedEnd != null) {
          paint.gradientEnd = combinedEnd;
          consumedTrackIds.add(endTrackId);
        }
      }
      continue;
    }

    if (state.unconsumableGradientPaints.has(key) || (!boundsAnimated && startUVCurves == null && endUVCurves == null)) {
      continue;
    }

    const staticStartUV = readRawGradientEndpointUV(component, listKind, rawIndex, 'startPoint');
    const staticEndUV = readRawGradientEndpointUV(component, listKind, rawIndex, 'endPoint');
    const suProp: IRAnimatedProperty<number> = startUVCurves != null
      ? toScalarAnimatedProperty(startUVCurves.xKeyframes)
      : { type: 'static', value: staticStartUV[0] };
    const svProp: IRAnimatedProperty<number> = startUVCurves != null
      ? toScalarAnimatedProperty(startUVCurves.yKeyframes)
      : { type: 'static', value: staticStartUV[1] };
    const euProp: IRAnimatedProperty<number> = endUVCurves != null
      ? toScalarAnimatedProperty(endUVCurves.xKeyframes)
      : { type: 'static', value: staticEndUV[0] };
    const evProp: IRAnimatedProperty<number> = endUVCurves != null
      ? toScalarAnimatedProperty(endUVCurves.yKeyframes)
      : { type: 'static', value: staticEndUV[1] };
    const frameSet = new Set<number>([
      ...collectUniqueKeyframeFrames([suProp, svProp, euProp, evProp]),
      ...(boundsAnimated ? collectShapeBoundsKeyframeFrames(state.nextShape, primaryStrokeWidth) : []),
    ]);
    const frames = Array.from(frameSet).sort((a, b) => a - b);

    if (
      boundsAnimated &&
      !areShapeBoundsNonDegenerateOnFrames(state.nextShape, primaryStrokeWidth, frames, strokeAlignment)
    ) {
      continue;
    }

    let precisionExceeded = false;
    const fitEndpointAxis = (
      endpoint: 'gradientStart' | 'gradientEnd',
      axis: 0 | 1,
    ): IRKeyframe<number>[] | undefined => {
      if (frames.length < 2) {
        return undefined;
      }
      const evalOnSpan = (t0: number, t1: number, tau: number): number => {
        const bounds = boundsAnimated
          ? sampleShapeLocalPixelBoundsOnSpan(state.nextShape, t0, t1, tau, primaryStrokeWidth, strokeAlignment)
          : shapeBounds;

        return mapGEUVGradientEndpointsToIR(
          paint.type,
          { x: sampleScalarPropertyOnSpan(suProp, t0, t1, tau), y: sampleScalarPropertyOnSpan(svProp, t0, t1, tau) },
          { x: sampleScalarPropertyOnSpan(euProp, t0, t1, tau), y: sampleScalarPropertyOnSpan(evProp, t0, t1, tau) },
          bounds,
        )[endpoint][axis];
      };
      const composed = composeScalarSpanKeyframes({
        frames,
        isConstantSpan: (t0, t1) =>
          (!boundsAnimated || isShapeBoundsConstantOnSpan(state.nextShape, t0, t1, primaryStrokeWidth)) &&
          isScalarPropertyConstantOnSpan(suProp, t0, t1) &&
          isScalarPropertyConstantOnSpan(svProp, t0, t1) &&
          isScalarPropertyConstantOnSpan(euProp, t0, t1) &&
          isScalarPropertyConstantOnSpan(evProp, t0, t1),
        evalOnSpan,
        evalRightAtTerminal: frame => {
          const bounds = boundsAnimated
            ? sampleShapeLocalPixelBoundsAtFrame(state.nextShape, frame, primaryStrokeWidth, strokeAlignment)
            : shapeBounds;

          return mapGEUVGradientEndpointsToIR(
            paint.type,
            { x: sampleScalarPropertyRightLimit(suProp, frame), y: sampleScalarPropertyRightLimit(svProp, frame) },
            { x: sampleScalarPropertyRightLimit(euProp, frame), y: sampleScalarPropertyRightLimit(evProp, frame) },
            bounds,
          )[endpoint][axis];
        },
        fitSpanPieces: (t0, t1) => subdivideScalarCubicPieces({
          evalFn: tau => evalOnSpan(t0, t1, tau),
          tolerance: pixelValueTolerance,
          tauA: 0,
          tauB: 1,
          maxDepth: 6,
        }),
      });

      if (!composed.ok) {
        precisionExceeded = true;

        return undefined;
      }

      return composed.keyframes;
    };
    const endX = fitEndpointAxis('gradientEnd', 0);
    const endY = fitEndpointAxis('gradientEnd', 1);
    const combinedEnd = endX != null && endY != null
      ? combineVector2AnimatedProperty({ xKeyframes: endX, yKeyframes: endY }, pixelValueTolerance)
      : undefined;
    let combinedStart: IRAnimatedProperty<[number, number]> | undefined;

    if (boundsAnimated) {
      const startX = fitEndpointAxis('gradientStart', 0);
      const startY = fitEndpointAxis('gradientStart', 1);

      combinedStart = startX != null && startY != null
        ? combineVector2AnimatedProperty({ xKeyframes: startX, yKeyframes: startY }, pixelValueTolerance)
        : undefined;
    } else if (startUVCurves != null && startTrackId != null) {
      combinedStart = combineVector2AnimatedProperty(
        scaleUVAxisCurvesToPixels(startUVCurves, shapeBounds),
        pixelValueTolerance,
      );
    }

    if (precisionExceeded) {
      const diagTrackId = endTrackId ?? startTrackId;

      if (diagTrackId != null) {
        pushShapeTrackPrecisionDiagnostic(ctx, componentId, diagTrackId, `${listKind}.${rawIndex}.endPoint`);
      }
      continue;
    }

    // Require every present endpoint track to reconstruct cleanly before consuming either track;
    // partial commits would emit a new endPoint track alongside an unconsumed preserved endPoint track.
    if (((startTrackId != null || boundsAnimated) && combinedStart == null) || combinedEnd == null) {
      continue;
    }
    if (combinedStart != null && (startTrackId != null || boundsAnimated)) {
      paint.gradientStart = combinedStart;
      if (startTrackId != null) {
        consumedTrackIds.add(startTrackId);
      }
    }
    paint.gradientEnd = combinedEnd;
    if (endTrackId != null) {
      consumedTrackIds.add(endTrackId);
    }
  }
}

/**
 * Parses single-clip non-looping GE `ShapeComponent` property tracks into normalized `IRShape` animated channels;
 * multi-clip, looping, or mismatched multi-channel tracks remain unconsumed in `preservedData.componentTimeline`.
 */
export function parseShapeComponentTimeline(options: {
  shape: IRShape;
  component: Record<string, unknown>;
  componentId: string;
  inFrame: number;
  outFrame?: number;
  fillIndexMap?: ReadonlyMap<number, number>;
  strokeIndexMap?: ReadonlyMap<number, number>;
  ctx: GESceneContext;
}): { shape: IRShape; consumedTrackIds: Set<string> } {
  const { component, componentId, inFrame, outFrame, fillIndexMap, strokeIndexMap, ctx } = options;
  const consumedTrackIds = new Set<string>();
  const rootId = ctx.itemIdToTrackId.get(componentId);

  if (rootId == null) {
    return { shape: options.shape, consumedTrackIds };
  }
  const rootTrack = ctx.miscById.get(rootId);
  const childRefs = rootTrack?.['children'] as DataPath[] | undefined;

  if (!Array.isArray(childRefs) || childRefs.length === 0) {
    return { shape: options.shape, consumedTrackIds };
  }

  const rawStrokeWidth = component['strokeWidth'];
  const strokeWidthPx = typeof rawStrokeWidth === 'number' && Number.isFinite(rawStrokeWidth) && rawStrokeWidth >= 0
    ? rawStrokeWidth / ctx.ratio
    : 1 / ctx.ratio;
  const rawStrokeAlignment = component['strokeAlignment'];
  const strokeAlignment = typeof rawStrokeAlignment === 'number' && Number.isFinite(rawStrokeAlignment)
    ? rawStrokeAlignment
    : 0.5;

  const state: ShapeTimelineCommitState = {
    originalShape: options.shape,
    nextShape: structuredClone(options.shape),
    shapeBounds: computeShapeLocalPixelBounds(options.shape, strokeWidthPx, strokeAlignment),
    component,
    componentId,
    inFrame,
    fillIndexMap,
    strokeIndexMap,
    ctx,
    consumedTrackIds,
    vertexTracks: { points: new Map(), easingIns: new Map(), easingOuts: new Map() },
    pendingVertexTracks: [],
    hasUnconsumableVertexTrack: false,
    pendingRectGeometryTracks: [],
    hasUnconsumableRectGeometryTrack: false,
    pendingTrimTracks: { start: {}, end: {}, offset: {} },
    pendingGradientTracks: new Map(),
    unconsumableGradientPaints: new Set(),
    rawPoints: Array.isArray(component['points']) ? (component['points'] as Array<{ x?: number; y?: number }>) : [],
    rawEasingIns: Array.isArray(component['easingIns'])
      ? (component['easingIns'] as Array<{ x?: number; y?: number }>)
      : [],
    rawEasingOuts: Array.isArray(component['easingOuts'])
      ? (component['easingOuts'] as Array<{ x?: number; y?: number }>)
      : [],
  };

  for (const childRef of childRefs) {
    const childId = resolveDataPathId(childRef);
    const childTrack = childId == null ? undefined : ctx.miscById.get(childId);

    if (childId == null || childTrack == null || typeof childTrack['path'] !== 'string') {
      continue;
    }
    const trackType = childTrack['dataType'];
    const propPath = childTrack['path'];
    const isCustomVertexPath =
      trackType === DataType.Vector2PropertyTrack &&
      state.nextShape.primitiveType === IRShapePrimitiveType.Custom &&
      CUSTOM_SHAPE_VERTEX_TRACK_PATH_RE.test(propPath);
    const isRectGeometryPath =
      trackType === DataType.FloatPropertyTrack &&
      state.nextShape.primitiveType === IRShapePrimitiveType.Rectangle &&
      RECTANGLE_GEOMETRY_TRACK_PATHS.has(propPath);
    const gradEndpointMatch = trackType === DataType.Vector2PropertyTrack
      ? GRADIENT_ENDPOINT_TRACK_PATH_RE.exec(propPath)
      : null;
    const rawClips = childTrack['clips'];

    if (!Array.isArray(rawClips) || rawClips.length === 0) {
      if (isCustomVertexPath || isRectGeometryPath) {
        state.consumedTrackIds.add(childId);
      }
      continue;
    }
    const clip = resolveSingleTrackClip(childTrack, ctx, outFrame);

    if (clip == null) {
      if (isCustomVertexPath) {
        state.hasUnconsumableVertexTrack = true;
      }
      if (isRectGeometryPath) {
        state.hasUnconsumableRectGeometryTrack = true;
      }
      if (gradEndpointMatch != null) {
        state.unconsumableGradientPaints.add(`${gradEndpointMatch[1]}.${gradEndpointMatch[2]}`);
      }
      continue;
    }

    if (trackType === DataType.FloatPropertyTrack) {
      applyFloatPropertyTrack(state, childId, propPath, clip);
    } else if (trackType === DataType.Vector2PropertyTrack) {
      applyVector2PropertyTrack(state, childId, propPath, clip);
    } else if (trackType === DataType.ColorPropertyTrack) {
      applyColorPropertyTrack(state, childId, propPath, clip);
    }
  }

  commitTrimPathTracks(state);
  commitRectangleGeometryTracks(state);
  commitCustomVertexTracks(state);
  commitGradientEndpointTracks(state, strokeWidthPx, strokeAlignment);

  return { shape: state.nextShape, consumedTrackIds };
}
