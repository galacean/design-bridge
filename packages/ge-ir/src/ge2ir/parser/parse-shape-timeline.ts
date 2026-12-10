import {
  IRPaintType, IRShapePrimitiveType, IRTrimPathMode,
  type IRAnimatedProperty, type IRKeyframe, type IRShape, type IRShapePaint,
} from '@galacean/animation-ir';
import { DataType, type DataPath } from '@galacean/effects-specification';
import { resolveDataPathId } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import { clampNonNegative, clampPercentage, clampUnit } from '../../common/math';
import {
  collectUniqueKeyframeFrames,
  sampleScalarPropertyOnSpan,
  sampleScalarPropertyRightLimit,
  toScalarAnimatedProperty,
} from '../../common/scalar-curve';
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

interface ShapeTimelineCommitState {
  originalShape: IRShape;
  nextShape: IRShape;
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

  const gradEndpointMatch = /^(fills|strokes)\.(\d+)\.(startPoint|endPoint)$/.exec(propPath);

  if (gradEndpointMatch == null) {
    return;
  }
  const listKind = gradEndpointMatch[1] as 'fills' | 'strokes';
  const idx = Number(gradEndpointMatch[2]);
  const endpoint = gradEndpointMatch[3] as 'startPoint' | 'endPoint';
  const targetPaint = resolvePaintAt(state, listKind, idx);

  if (
    targetPaint == null ||
    (targetPaint.type !== IRPaintType.LinearGradient &&
      targetPaint.type !== IRPaintType.RadialGradient &&
      targetPaint.type !== IRPaintType.AngularGradient)
  ) {
    return;
  }
  const propKey = endpoint === 'startPoint' ? 'gradientStart' : 'gradientEnd';
  const initPt = targetPaint[propKey].type === 'static' ? targetPaint[propKey].value : undefined;
  const vec2Curves = parseVector2TrackCurves(clip, v => v / ctx.ratio, v => -v / ctx.ratio, initPt, inFrame);
  const combined = vec2Curves != null ? combineVector2AnimatedProperty(vec2Curves, pixelValueTolerance) : undefined;

  if (combined != null) {
    targetPaint[propKey] = combined;
    consumedTrackIds.add(childId);
  }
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

  const state: ShapeTimelineCommitState = {
    originalShape: options.shape,
    nextShape: structuredClone(options.shape),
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

  return { shape: state.nextShape, consumedTrackIds };
}
