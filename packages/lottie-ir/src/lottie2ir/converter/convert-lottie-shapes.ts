import {
  IRFillRule, IRLineCap, IRLineJoin, IRPaintType, IRShapePrimitiveType,
  IRTrimPathMode, type IRAnimatedProperty, type IRBezierPath,
  type IRShape, type IRShapePaint, type IRShapeStroke, type IRShapeTrimPath, type IRVec2,
} from '@galacean/animation-ir';
import type { Shape } from '@lottie-animation-community/lottie-types';
import { clampNonNegative, clampUnit } from '../../common/bezier-math';
import type { LottieShapeElement } from '../../conversion';
import {
  convertLottieGradientStops,
  parseLottieAnimatedAxis,
  parseLottieAnimatedBezierPath,
  parseLottieAnimatedOpacity,
  parseLottieAnimatedScalar,
  parseLottieAnimatedSolidColor,
  parseLottieAnimatedVec2,
  readInitialLottieScalar,
} from '../parser/parse-lottie-shape-property';
import {
  addAnimatedScalars,
  buildCompoundCustomPathsFromSubpaths,
  combineAnimatedAxesToVec2,
  composeGroupTransformMatrix,
  extractGroupScaleMagnitudes,
  extractVec2AxisProperty,
  IDENTITY_GROUP_MATRIX,
  multiplyAnimatedScalars,
  transformPointByGroupMatrix,
  type GroupTransformMatrix,
} from './compose-lottie-shape-transform';
import {
  canDeferTrimPathToPostTransform,
  tryRemapSequentialTrimPathForSlice,
} from './analyze-lottie-trim-scope';
import {
  convertParametricToBezierSubpath,
  type ParametricShapeElement,
} from './convert-parametric-to-bezier';
import {
  buildPreTrimmedCompoundCustomPaths,
  type SubpathWithGroupMatrix,
} from './trim-lottie-bezier-paths';

/** Stable diagnostic labels for unsupported Lottie shape operators. */
export const SHAPE_FEATURE_LABELS: Record<string, string> = {
  rp: 'repeater',
  mm: 'merge-path',
  pb: 'pucker-bloat',
  zz: 'zig-zag',
  op: 'offset-path',
  rd: 'round-corners',
  tw: 'twist',
  'stroke-dash': 'stroke-dash',
  'paint-order': 'paint-order',
  'fill-rule': 'fill-rule',
};

export interface LottieShapeConversion {
  shapes: IRShape[];
  unsupportedFeatures: string[];
  approximatedFeatures: string[];
  hasRenderableGeometry: boolean;
}

interface ScopedPaintEntry {
  id: number;
  item: Shape.Fill | Shape.GradientFill | Shape.Stroke | Shape.GradientStroke;
  paintMatrix: GroupTransformMatrix;
  paintOpacity: IRAnimatedProperty<number>;
}

interface ScopedTrimEntry {
  id: number;
  trimPath: IRShapeTrimPath;
  isStaticIdentity: boolean;
}

type ScopedGeometryLeaf =
  | {
      kind: 'sh';
      rawPath: IRAnimatedProperty<IRBezierPath[]>;
      leafMatrix: GroupTransformMatrix;
      openStyles: readonly ScopedPaintEntry[];
      openTrimPaths: readonly ScopedTrimEntry[];
      scopeSignature: string;
    }
  | {
      kind: 'parametric';
      geometry: ParametricShapeElement;
      leafMatrix: GroupTransformMatrix;
      openStyles: readonly ScopedPaintEntry[];
      openTrimPaths: readonly ScopedTrimEntry[];
      scopeSignature: string;
    };

interface ShapeFeatureCollector {
  nextScopeEntryId: number;
  unsupportedFeatures: Set<string>;
  approximatedFeatures: Set<string>;
  hasRenderableGeometry: boolean;
}

const UNSUPPORTED_OPERATOR_TYPES = new Set(['rp', 'mm', 'pb', 'zz', 'op', 'rd', 'tw']);
const IDENTITY_OPACITY: IRAnimatedProperty<number> = { type: 'static', value: 1 };

function clampPercentage(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function clampRectangleCornerRadius(radius: number, width: number, height: number): number {
  const maxRadius = Math.max(0, Math.min(width, height) / 2);

  return Math.min(Math.max(0, radius), maxRadius);
}

function mapLineCap(lottieCap: number): IRLineCap {
  switch (lottieCap) {
    case 2:
      return IRLineCap.Round;
    case 3:
      return IRLineCap.Square;
    default:
      return IRLineCap.Butt;
  }
}

function mapLineJoin(lottieJoin: number): IRLineJoin {
  switch (lottieJoin) {
    case 2:
      return IRLineJoin.Round;
    case 3:
      return IRLineJoin.Bevel;
    default:
      return IRLineJoin.Miter;
  }
}

function mapGradientType(
  lottieType: number,
): typeof IRPaintType.LinearGradient | typeof IRPaintType.RadialGradient | typeof IRPaintType.AngularGradient {
  switch (lottieType) {
    case 2:
      return IRPaintType.RadialGradient;
    case 3:
      return IRPaintType.AngularGradient;
    default:
      return IRPaintType.LinearGradient;
  }
}

function isPaintElement(
  item: LottieShapeElement,
): item is Shape.Fill | Shape.GradientFill | Shape.Stroke | Shape.GradientStroke {
  return item.ty === 'fl' || item.ty === 'gf' || item.ty === 'st' || item.ty === 'gs';
}

function isParametricGeometry(item: LottieShapeElement): item is ParametricShapeElement {
  return item.ty === 'el' || item.ty === 'rc' || item.ty === 'sr';
}

function parseScopedTrimEntry(item: Shape.Trim, id: number): ScopedTrimEntry {
  const start = parseLottieAnimatedScalar(item.s, 0, 0.01, clampUnit);
  const end = parseLottieAnimatedScalar(item.e, 100, 0.01, clampUnit);
  const offset = parseLottieAnimatedScalar(item.o, 0, 1 / 360);
  const mode = item.m === 2 ? IRTrimPathMode.Sequential : IRTrimPathMode.Simultaneous;
  const isStaticIdentity =
    start.type === 'static' &&
    end.type === 'static' &&
    offset.type === 'static' &&
    Math.abs(offset.value - Math.round(offset.value)) <= 1e-9 &&
    ((Math.abs(start.value) <= 1e-9 && Math.abs(end.value - 1) <= 1e-9) ||
      (Math.abs(start.value - 1) <= 1e-9 && Math.abs(end.value) <= 1e-9));

  return {
    id,
    trimPath: { start, end, offset, mode },
    isStaticIdentity,
  };
}

function getEffectiveActiveTrimEntry(openTrimPaths: readonly ScopedTrimEntry[]): ScopedTrimEntry | undefined {
  for (let idx = openTrimPaths.length - 1; idx >= 0; idx--) {
    if (!openTrimPaths[idx].isStaticIdentity) {
      return openTrimPaths[idx];
    }
  }

  return undefined;
}

function resolveScopedTrimPath(
  openTrimPaths: readonly ScopedTrimEntry[],
  collector: ShapeFeatureCollector,
): IRShapeTrimPath | undefined {
  const active = openTrimPaths.filter(entry => !entry.isStaticIdentity);

  if (active.length === 0) {
    return undefined;
  }
  if (active.length > 1) {
    collector.unsupportedFeatures.add('stacked-trim-path');
  }

  return active[active.length - 1].trimPath;
}

function buildSolidPaintFromEntry(
  colorProp: unknown,
  opacityProp: unknown,
  paintOpacity: IRAnimatedProperty<number>,
): IRShapePaint {
  const itemOpacity = parseLottieAnimatedOpacity(opacityProp, 100);
  const combinedOpacity = multiplyAnimatedScalars(itemOpacity, paintOpacity, clampUnit);

  if (combinedOpacity.type === 'static') {
    return {
      type: IRPaintType.Solid,
      color: parseLottieAnimatedSolidColor(colorProp, combinedOpacity.value),
    };
  }

  return {
    type: IRPaintType.Solid,
    color: parseLottieAnimatedSolidColor(colorProp, 1),
    opacity: combinedOpacity,
  };
}

function mapGradientPointToLeafSpace(
  rawProp: unknown,
  defaultVec: IRVec2,
  paintMatrix: GroupTransformMatrix,
  leafShapePosition: IRAnimatedProperty<IRVec2>,
): IRAnimatedProperty<IRVec2> {
  const localVec = parseLottieAnimatedVec2(rawProp, defaultVec, 1, 1);
  const worldVec = transformPointByGroupMatrix(paintMatrix, localVec);

  if (leafShapePosition.type === 'static' && Math.abs(leafShapePosition.value[0]) <= 1e-9 && Math.abs(leafShapePosition.value[1]) <= 1e-9) {
    return worldVec;
  }

  return combineAnimatedAxesToVec2(
    addAnimatedScalars(extractVec2AxisProperty(worldVec, 0), extractVec2AxisProperty(leafShapePosition, 0, -1)),
    addAnimatedScalars(extractVec2AxisProperty(worldVec, 1), extractVec2AxisProperty(leafShapePosition, 1, -1)),
  );
}

function buildGradientPaintFromEntry(
  item: Shape.GradientFill | Shape.GradientStroke,
  paintMatrix: GroupTransformMatrix,
  paintOpacity: IRAnimatedProperty<number>,
  leafShapePosition: IRAnimatedProperty<IRVec2>,
  collector: ShapeFeatureCollector,
): IRShapePaint | undefined {
  const gradientType = mapGradientType(typeof item.t === 'number' ? item.t : 1);
  const itemOpacity = parseLottieAnimatedOpacity(item.o, 100);
  const combinedOpacity = multiplyAnimatedScalars(itemOpacity, paintOpacity, clampUnit);
  const staticOpacityScale = combinedOpacity.type === 'static' ? combinedOpacity.value : 1;
  const { stops, isAnimated } = convertLottieGradientStops(item.g, staticOpacityScale);

  if (isAnimated) {
    collector.approximatedFeatures.add('animated-gradient');
  }
  if (stops.length === 0) {
    return undefined;
  }

  return {
    type: gradientType,
    gradientStops: { type: 'static', value: stops },
    gradientStart: mapGradientPointToLeafSpace(item.s, [0, 0], paintMatrix, leafShapePosition),
    gradientEnd: mapGradientPointToLeafSpace(item.e, [100, 0], paintMatrix, leafShapePosition),
    ...(combinedOpacity.type === 'keyframed' && { opacity: combinedOpacity }),
  };
}

/**
 * Materializes all open styles (`openStyles` ordered bottom-to-top from `lottie-web` `searchShapes`)
 * using each style's OWN group `paintMatrix` and `paintOpacity`.
 */
function materializeStylesForLeaf(
  openStyles: readonly ScopedPaintEntry[],
  leafShapePosition: IRAnimatedProperty<IRVec2>,
  collector: ShapeFeatureCollector,
): { fills: IRShapePaint[]; strokes: IRShapeStroke[]; fillRule?: IRFillRule } {
  const fills: IRShapePaint[] = [];
  const strokes: IRShapeStroke[] = [];
  const fillRules = new Set<number>();
  let seenStroke = false;

  for (const entry of openStyles) {
    const { item, paintMatrix, paintOpacity } = entry;

    if (item.ty === 'fl' || item.ty === 'gf') {
      // IR shapes always draw fills below strokes; if a fill sits above a stroke in Lottie, record `paint-order`.
      if (seenStroke) {
        collector.unsupportedFeatures.add('paint-order');
      }
      fillRules.add(item.r === 2 ? 2 : 1);
      if (item.ty === 'fl') {
        fills.push(buildSolidPaintFromEntry(item.c, item.o, paintOpacity));
      } else {
        const grad = buildGradientPaintFromEntry(item, paintMatrix, paintOpacity, leafShapePosition, collector);

        if (grad != null) {
          fills.push(grad);
        }
      }
    } else {
      seenStroke = true;
      if ('d' in item && Array.isArray(item.d) && item.d.length > 0) {
        collector.unsupportedFeatures.add('stroke-dash');
      }
      const { scaleX: paintScaleX } = extractGroupScaleMagnitudes(paintMatrix, clampNonNegative);
      const rawWidth = parseLottieAnimatedScalar(item.w, 1, 1, clampNonNegative);
      const width = multiplyAnimatedScalars(rawWidth, paintScaleX, clampNonNegative);
      const cap = mapLineCap(typeof item.lc === 'number' ? item.lc : 1);
      const join = mapLineJoin(typeof item.lj === 'number' ? item.lj : 1);
      const paint = item.ty === 'st'
        ? buildSolidPaintFromEntry(item.c, item.o, paintOpacity)
        : buildGradientPaintFromEntry(item, paintMatrix, paintOpacity, leafShapePosition, collector);

      if (paint != null) {
        strokes.push({ paint, width, cap, join });
      }
    }
  }

  if (fillRules.has(2) && fillRules.size > 1) {
    collector.unsupportedFeatures.add('fill-rule');
  }
  const fillRule = fillRules.size === 1 && fillRules.has(2) ? IRFillRule.EvenOdd : undefined;

  return { fills, strokes, ...(fillRule != null && { fillRule }) };
}

function buildParametricShape(
  geometry: ParametricShapeElement,
  leafMatrix: GroupTransformMatrix,
  openStyles: readonly ScopedPaintEntry[],
  collector: ShapeFeatureCollector,
): IRShape | undefined {
  collector.hasRenderableGeometry = true;

  const localGeoPos = parseLottieAnimatedVec2(geometry.p, [0, 0], 1, 1);
  const position = transformPointByGroupMatrix(leafMatrix, localGeoPos);
  const { fills, strokes, fillRule } = materializeStylesForLeaf(openStyles, position, collector);

  if (fills.length === 0 && strokes.length === 0) {
    return undefined;
  }

  const { scaleX: absScaleX, scaleY: absScaleY } = extractGroupScaleMagnitudes(leafMatrix, clampNonNegative);
  const sharedStyle = {
    fills,
    strokes,
    ...(fillRule != null && { fillRule }),
    position,
  };

  if (geometry.ty === 'el') {
    const rawRx = parseLottieAnimatedAxis(geometry.s, 0, 100, 0.5, clampNonNegative);
    const rawRy = parseLottieAnimatedAxis(geometry.s, 1, 100, 0.5, clampNonNegative);

    return {
      primitiveType: IRShapePrimitiveType.Ellipse,
      xRadius: multiplyAnimatedScalars(rawRx, absScaleX, clampNonNegative),
      yRadius: multiplyAnimatedScalars(rawRy, absScaleY, clampNonNegative),
      ...sharedStyle,
    };
  }

  if (geometry.ty === 'rc') {
    const rawW = parseLottieAnimatedAxis(geometry.s, 0, 100, 1, clampNonNegative);
    const rawH = parseLottieAnimatedAxis(geometry.s, 1, 100, 1, clampNonNegative);
    const width = multiplyAnimatedScalars(rawW, absScaleX, clampNonNegative);
    const height = multiplyAnimatedScalars(rawH, absScaleY, clampNonNegative);
    const minScale = absScaleX.type === 'static' && absScaleY.type === 'static'
      ? Math.min(absScaleX.value, absScaleY.value)
      : 1;
    const rawCorner = parseLottieAnimatedScalar(geometry.r, 0, minScale, clampNonNegative);
    const cornerRadius: IRAnimatedProperty<number> =
      rawCorner.type === 'static' && width.type === 'static' && height.type === 'static'
        ? { type: 'static', value: clampRectangleCornerRadius(rawCorner.value, width.value, height.value) }
        : rawCorner;

    return {
      primitiveType: IRShapePrimitiveType.Rectangle,
      width,
      height,
      cornerRadius,
      ...sharedStyle,
    };
  }

  const pointCount = Math.max(2, Math.floor(readInitialLottieScalar(geometry.pt, 5)));
  const maxDynamicScale = absScaleX.type === 'static' && absScaleY.type === 'static'
    ? { type: 'static' as const, value: Math.max(absScaleX.value, absScaleY.value) }
    : absScaleX;
  const outerRadius = multiplyAnimatedScalars(
    parseLottieAnimatedScalar(geometry.or, 50, 1, clampNonNegative),
    maxDynamicScale,
    clampNonNegative,
  );
  const outerRoundness = parseLottieAnimatedScalar(geometry.os, 0, 1, clampPercentage);
  const isPolygon = ('sy' in geometry && geometry.sy === 2) || !('ir' in geometry) || geometry.ir == null;
  const rawInner = !isPolygon && 'ir' in geometry
    ? parseLottieAnimatedScalar(geometry.ir, 0, 1, clampNonNegative)
    : { type: 'static' as const, value: 0 };
  const hasPositiveInner = rawInner.type === 'keyframed' || rawInner.value > 0;

  if (hasPositiveInner) {
    const innerRadius = multiplyAnimatedScalars(rawInner, maxDynamicScale, clampNonNegative);
    const innerRoundness = 'is' in geometry
      ? parseLottieAnimatedScalar(geometry.is, 0, 1, clampPercentage)
      : { type: 'static' as const, value: 0 };

    return {
      primitiveType: IRShapePrimitiveType.Star,
      pointCount,
      innerRadius,
      outerRadius,
      innerRoundness,
      outerRoundness,
      ...sharedStyle,
    };
  }

  return {
    primitiveType: IRShapePrimitiveType.Polygon,
    pointCount,
    radius: outerRadius,
    roundness: outerRoundness,
    ...sharedStyle,
  };
}

interface SharedSequentialTrimScope {
  entriesTopToBottom: SubpathWithGroupMatrix[];
  indexByLeaf: Map<ScopedGeometryLeaf, number>;
}

function toSubpathWithGroupMatrix(leaf: ScopedGeometryLeaf): SubpathWithGroupMatrix {
  return {
    rawPath: leaf.kind === 'sh' ? leaf.rawPath : convertParametricToBezierSubpath(leaf.geometry),
    matrix: leaf.leafMatrix,
  };
}

function buildCompoundCustomShapeFromLeafRun(
  leavesTopToBottom: readonly ScopedGeometryLeaf[],
  collector: ShapeFeatureCollector,
  sharedSequentialScope?: SharedSequentialTrimScope,
): IRShape | undefined {
  if (leavesTopToBottom.length === 0) {
    return undefined;
  }
  collector.hasRenderableGeometry = true;

  const { openStyles, openTrimPaths } = leavesTopToBottom[0];
  const resolvedTrimPath = resolveScopedTrimPath(openTrimPaths, collector);

  let customPaths: IRAnimatedProperty<IRBezierPath[]>;
  let position: IRAnimatedProperty<IRVec2>;
  let trimPath: IRShapeTrimPath | undefined;

  if (
    resolvedTrimPath != null &&
    sharedSequentialScope != null &&
    sharedSequentialScope.entriesTopToBottom.length > leavesTopToBottom.length
  ) {
    const targetIndices = leavesTopToBottom
      .map(leaf => sharedSequentialScope.indexByLeaf.get(leaf))
      .filter((idx): idx is number => idx != null);
    const remapped = targetIndices.length === leavesTopToBottom.length
      ? tryRemapSequentialTrimPathForSlice(
          sharedSequentialScope.entriesTopToBottom,
          resolvedTrimPath,
          targetIndices[0],
          targetIndices[targetIndices.length - 1],
        )
      : undefined;

    if (remapped != null) {
      const localEntries = targetIndices.map(idx => sharedSequentialScope.entriesTopToBottom[idx]);
      const built = buildCompoundCustomPathsFromSubpaths(localEntries);

      customPaths = built.customPaths;
      position = built.position;
      trimPath = remapped.trimPath;
    } else {
      const built = buildPreTrimmedCompoundCustomPaths(
        sharedSequentialScope.entriesTopToBottom,
        resolvedTrimPath,
        targetIndices,
      );

      customPaths = built.customPaths;
      position = built.position;
      trimPath = built.trimPath;
    }
  } else {
    const entries = sharedSequentialScope != null
      ? leavesTopToBottom.map(leaf => {
          const idx = sharedSequentialScope.indexByLeaf.get(leaf);

          return idx != null ? sharedSequentialScope.entriesTopToBottom[idx] : toSubpathWithGroupMatrix(leaf);
        })
      : leavesTopToBottom.map(toSubpathWithGroupMatrix);
    const preTrimInLocalSpace =
      resolvedTrimPath != null && !canDeferTrimPathToPostTransform(entries, resolvedTrimPath);

    if (preTrimInLocalSpace) {
      const built = buildPreTrimmedCompoundCustomPaths(entries, resolvedTrimPath);

      customPaths = built.customPaths;
      position = built.position;
      trimPath = built.trimPath;
    } else {
      const built = buildCompoundCustomPathsFromSubpaths(entries);

      customPaths = built.customPaths;
      position = built.position;
      trimPath = resolvedTrimPath;
    }
  }

  const { fills, strokes, fillRule } = materializeStylesForLeaf(openStyles, position, collector);

  if (fills.length === 0 && strokes.length === 0) {
    return undefined;
  }

  return {
    primitiveType: IRShapePrimitiveType.Custom,
    customPaths,
    fills,
    strokes,
    ...(fillRule != null && { fillRule }),
    ...(trimPath != null && { trimPath }),
    position,
  };
}

function buildScopeSignature(
  openStyles: readonly ScopedPaintEntry[],
  openTrimPaths: readonly ScopedTrimEntry[],
): string {
  const styleKey = openStyles.map(entry => entry.id).join(',');
  const trimKey = openTrimPaths
    .filter(entry => !entry.isStaticIdentity)
    .map(entry => entry.id)
    .join(',');

  return `${styleKey}|${trimKey}`;
}

/**
 * Mirrors `lottie-web` `SVGShapeElement.prototype.searchShapes` (`for (i = len; i >= 0; i--)`):
 * - Styles and trim modifiers pushed below geometries/subgroups remain open while visiting items above them
 *   in the same scope (including nested child `gr` scopes) and close automatically when this scope exits.
 * - Styles and modifiers located above all geometries in their scope close without affecting anything.
 */
function collectScopeGeometryLeaves(
  items: readonly LottieShapeElement[],
  inheritedMatrix: GroupTransformMatrix,
  inheritedOpacity: IRAnimatedProperty<number>,
  inheritedOpenStyles: readonly ScopedPaintEntry[],
  inheritedOpenTrimPaths: readonly ScopedTrimEntry[],
  collector: ShapeFeatureCollector,
): ScopedGeometryLeaf[] {
  let ownTransform: Shape.Transform | null = null;

  for (const item of items) {
    if (item.hd === true) {
      continue;
    }
    if (item.ty === 'tr') {
      ownTransform = item;
    }
  }

  const scopeMatrix = composeGroupTransformMatrix(inheritedMatrix, ownTransform);
  const scopeOpacity = ownTransform != null
    ? multiplyAnimatedScalars(inheritedOpacity, parseLottieAnimatedOpacity(ownTransform.o, 100), clampUnit)
    : inheritedOpacity;
  const openStyles: ScopedPaintEntry[] = [...inheritedOpenStyles];
  const openTrimPaths: ScopedTrimEntry[] = [...inheritedOpenTrimPaths];
  const leaves: ScopedGeometryLeaf[] = [];

  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];

    if (item.hd === true || item.ty === 'tr') {
      continue;
    }
    if (UNSUPPORTED_OPERATOR_TYPES.has(item.ty)) {
      collector.unsupportedFeatures.add(item.ty);
      continue;
    }
    if (item.ty === 'tm') {
      openTrimPaths.push(parseScopedTrimEntry(item, collector.nextScopeEntryId++));
      continue;
    }
    if (isPaintElement(item)) {
      openStyles.push({
        id: collector.nextScopeEntryId++,
        item,
        paintMatrix: scopeMatrix,
        paintOpacity: scopeOpacity,
      });
      continue;
    }
    if (item.ty === 'gr') {
      leaves.push(
        ...collectScopeGeometryLeaves(item.it ?? [], scopeMatrix, scopeOpacity, openStyles, openTrimPaths, collector),
      );
      continue;
    }
    if (item.ty === 'sh') {
      const rawPath = parseLottieAnimatedBezierPath(item.ks);

      if (rawPath != null) {
        leaves.push({
          kind: 'sh',
          rawPath,
          leafMatrix: scopeMatrix,
          openStyles: [...openStyles],
          openTrimPaths: [...openTrimPaths],
          scopeSignature: buildScopeSignature(openStyles, openTrimPaths),
        });
      }
      continue;
    }
    if (isParametricGeometry(item)) {
      leaves.push({
        kind: 'parametric',
        geometry: item,
        leafMatrix: scopeMatrix,
        openStyles: [...openStyles],
        openTrimPaths: [...openTrimPaths],
        scopeSignature: buildScopeSignature(openStyles, openTrimPaths),
      });
    }
  }

  return leaves;
}

function buildSharedSequentialTrimScopes(
  leavesBottomToTop: readonly ScopedGeometryLeaf[],
): Map<number, SharedSequentialTrimScope> {
  const leavesByTrimId = new Map<number, ScopedGeometryLeaf[]>();

  for (const leaf of leavesBottomToTop) {
    const activeTrim = getEffectiveActiveTrimEntry(leaf.openTrimPaths);

    if (activeTrim?.trimPath.mode !== IRTrimPathMode.Sequential) {
      continue;
    }
    const bucket = leavesByTrimId.get(activeTrim.id);

    if (bucket != null) {
      bucket.push(leaf);
    } else {
      leavesByTrimId.set(activeTrim.id, [leaf]);
    }
  }

  const scopes = new Map<number, SharedSequentialTrimScope>();

  for (const [trimId, bottomToTopBucket] of leavesByTrimId) {
    if (bottomToTopBucket.length < 2) {
      continue;
    }
    const topToBottom = bottomToTopBucket.toReversed();
    const entriesTopToBottom = topToBottom.map(toSubpathWithGroupMatrix);
    const indexByLeaf = new Map<ScopedGeometryLeaf, number>();

    for (let idx = 0; idx < topToBottom.length; idx++) {
      indexByLeaf.set(topToBottom[idx], idx);
    }
    scopes.set(trimId, { entriesTopToBottom, indexByLeaf });
  }

  return scopes;
}

function canMergeLeafIntoRun(
  first: ScopedGeometryLeaf,
  candidate: ScopedGeometryLeaf,
  activeTrim: ScopedTrimEntry | undefined,
): boolean {
  if (first.openStyles.length === 0 || candidate.scopeSignature !== first.scopeSignature) {
    return false;
  }
  if (activeTrim?.trimPath.mode === IRTrimPathMode.Sequential) {
    return true;
  }
  const hasEvenOddFill = first.openStyles.some(
    entry => (entry.item.ty === 'fl' || entry.item.ty === 'gf') && entry.item.r === 2,
  );

  if (hasEvenOddFill) {
    return true;
  }

  // Without sequential trim or EvenOdd cutouts, keep independent axis-aligned parametric primitives
  // editable and merge contiguous leaves that already lower to Custom paths under the same transform.
  const firstLowersToCustom = first.kind === 'sh' || !first.leafMatrix.isAxisAligned;
  const candidateLowersToCustom = candidate.kind === 'sh' || !candidate.leafMatrix.isAxisAligned;

  return firstLowersToCustom && candidateLowersToCustom && candidate.leafMatrix === first.leafMatrix;
}

function materializeLeavesIntoShapes(
  leavesBottomToTop: readonly ScopedGeometryLeaf[],
  collector: ShapeFeatureCollector,
): IRShape[] {
  const sequentialScopes = buildSharedSequentialTrimScopes(leavesBottomToTop);
  const outputShapes: IRShape[] = [];
  let cursor = 0;

  while (cursor < leavesBottomToTop.length) {
    const first = leavesBottomToTop[cursor];
    const activeTrim = getEffectiveActiveTrimEntry(first.openTrimPaths);
    const runBottomToTop: ScopedGeometryLeaf[] = [first];

    cursor++;
    while (cursor < leavesBottomToTop.length && canMergeLeafIntoRun(first, leavesBottomToTop[cursor], activeTrim)) {
      runBottomToTop.push(leavesBottomToTop[cursor]);
      cursor++;
    }

    const hasActiveTrim = activeTrim != null;

    if (
      runBottomToTop.length === 1 &&
      first.kind === 'parametric' &&
      !hasActiveTrim &&
      first.leafMatrix.isAxisAligned
    ) {
      const built = buildParametricShape(
        first.geometry,
        first.leafMatrix,
        first.openStyles,
        collector,
      );

      if (built != null) {
        outputShapes.push(built);
      }
      continue;
    }

    const sharedSeqScope = activeTrim != null ? sequentialScopes.get(activeTrim.id) : undefined;
    // Reverse bottom-to-top traversal back into authored top-to-bottom contour order.
    const built = buildCompoundCustomShapeFromLeafRun(runBottomToTop.toReversed(), collector, sharedSeqScope);

    if (built != null) {
      outputShapes.push(built);
    }
  }

  return outputShapes;
}

/** Converts a Lottie Shape Layer's `shapes` tree into back-to-front `IRShape[]` and structured feature diagnostics. */
export function convertLottieShapes(shapes: readonly LottieShapeElement[]): LottieShapeConversion {
  const collector: ShapeFeatureCollector = {
    nextScopeEntryId: 1,
    unsupportedFeatures: new Set<string>(),
    approximatedFeatures: new Set<string>(),
    hasRenderableGeometry: false,
  };
  const leaves = collectScopeGeometryLeaves(
    shapes,
    IDENTITY_GROUP_MATRIX,
    IDENTITY_OPACITY,
    [],
    [],
    collector,
  );
  const convertedShapes = materializeLeavesIntoShapes(leaves, collector);

  return {
    shapes: convertedShapes,
    unsupportedFeatures: Array.from(collector.unsupportedFeatures).sort(),
    approximatedFeatures: Array.from(collector.approximatedFeatures).sort(),
    hasRenderableGeometry: collector.hasRenderableGeometry,
  };
}
