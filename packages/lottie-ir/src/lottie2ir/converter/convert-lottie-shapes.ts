import {
  IRFillRule, IRLineCap, IRLineJoin, IRPaintType, IRShapePrimitiveType,
  type IRAnimatedProperty, type IRBezierPath,
  type IRShape, type IRShapePaint, type IRShapeStroke, type IRVec2,
} from '@galacean/animation-ir';
import type { Shape } from '@lottie-animation-community/lottie-types';
import { clampUnit } from '../../common/bezier-math';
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
  buildCompoundCustomPathsWithMatrix,
  combineAnimatedAxesToVec2,
  composeGroupTransformMatrix,
  extractGroupScaleMagnitudes,
  IDENTITY_GROUP_MATRIX,
  multiplyAnimatedScalars,
  transformPointByGroupMatrix,
  type GroupTransformMatrix,
} from './compose-lottie-shape-transform';

/** Stable diagnostic labels for unsupported Lottie shape operators. */
export const SHAPE_FEATURE_LABELS: Record<string, string> = {
  tm: 'trim-path',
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
  'group-transform': 'group-transform',
};

export interface LottieShapeConversion {
  shapes: IRShape[];
  unsupportedFeatures: string[];
  approximatedFeatures: string[];
  hasRenderableGeometry: boolean;
}

interface ScopedPaintEntry {
  item: Shape.Fill | Shape.GradientFill | Shape.Stroke | Shape.GradientStroke;
  paintMatrix: GroupTransformMatrix;
  paintOpacity: IRAnimatedProperty<number>;
}

interface ShapeFeatureCollector {
  unsupportedFeatures: Set<string>;
  approximatedFeatures: Set<string>;
  hasRenderableGeometry: boolean;
}

const UNSUPPORTED_OPERATOR_TYPES = new Set(['tm', 'rp', 'mm', 'pb', 'zz', 'op', 'rd', 'tw']);
const IDENTITY_OPACITY: IRAnimatedProperty<number> = { type: 'static', value: 1 };

function clampNonNegative(value: number): number {
  return Math.max(0, value);
}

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

type ParametricShapeElement = Extract<LottieShapeElement, { ty: 'el' | 'rc' | 'sr' }>;

function isParametricGeometry(item: LottieShapeElement): item is ParametricShapeElement {
  return item.ty === 'el' || item.ty === 'rc' || item.ty === 'sr';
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
  const negLeafX: IRAnimatedProperty<number> = leafShapePosition.type === 'static'
    ? { type: 'static', value: -leafShapePosition.value[0] }
    : {
        type: 'keyframed',
        keyframes: leafShapePosition.keyframes.map(({ endValue, ...rest }) => ({
          ...rest,
          value: -rest.value[0],
          ...(endValue != null && { endValue: -endValue[0] }),
        })),
      };
  const negLeafY: IRAnimatedProperty<number> = leafShapePosition.type === 'static'
    ? { type: 'static', value: -leafShapePosition.value[1] }
    : {
        type: 'keyframed',
        keyframes: leafShapePosition.keyframes.map(({ endValue, ...rest }) => ({
          ...rest,
          value: -rest.value[1],
          ...(endValue != null && { endValue: -endValue[1] }),
        })),
      };
  const worldX: IRAnimatedProperty<number> = worldVec.type === 'static'
    ? { type: 'static', value: worldVec.value[0] }
    : {
        type: 'keyframed',
        keyframes: worldVec.keyframes.map(({ endValue, ...rest }) => ({
          ...rest,
          value: rest.value[0],
          ...(endValue != null && { endValue: endValue[0] }),
        })),
      };
  const worldY: IRAnimatedProperty<number> = worldVec.type === 'static'
    ? { type: 'static', value: worldVec.value[1] }
    : {
        type: 'keyframed',
        keyframes: worldVec.keyframes.map(({ endValue, ...rest }) => ({
          ...rest,
          value: rest.value[1],
          ...(endValue != null && { endValue: endValue[1] }),
        })),
      };

  return combineAnimatedAxesToVec2(addAnimatedScalars(worldX, negLeafX), addAnimatedScalars(worldY, negLeafY));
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
  if (!leafMatrix.isAxisAligned) {
    collector.unsupportedFeatures.add('group-transform');
  }

  const localGeoPos = parseLottieAnimatedVec2(geometry.p, [0, 0], 1, 1);
  const position = transformPointByGroupMatrix(leafMatrix, localGeoPos);
  const { fills, strokes, fillRule } = materializeStylesForLeaf(openStyles, position, collector);

  if (fills.length === 0 && strokes.length === 0) {
    return undefined;
  }

  const { scaleX: absScaleX, scaleY: absScaleY } = extractGroupScaleMagnitudes(leafMatrix, clampNonNegative);

  if (geometry.ty === 'el') {
    const rawRx = parseLottieAnimatedAxis(geometry.s, 0, 100, 0.5, clampNonNegative);
    const rawRy = parseLottieAnimatedAxis(geometry.s, 1, 100, 0.5, clampNonNegative);

    return {
      primitiveType: IRShapePrimitiveType.Ellipse,
      xRadius: multiplyAnimatedScalars(rawRx, absScaleX, clampNonNegative),
      yRadius: multiplyAnimatedScalars(rawRy, absScaleY, clampNonNegative),
      fills,
      strokes,
      ...(fillRule != null && { fillRule }),
      position,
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
      fills,
      strokes,
      ...(fillRule != null && { fillRule }),
      position,
    };
  }

  const pointCount = Math.max(2, Math.round(readInitialLottieScalar(geometry.pt, 5)));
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
      fills,
      strokes,
      ...(fillRule != null && { fillRule }),
      position,
    };
  }

  return {
    primitiveType: IRShapePrimitiveType.Polygon,
    pointCount,
    radius: outerRadius,
    roundness: outerRoundness,
    fills,
    strokes,
    ...(fillRule != null && { fillRule }),
    position,
  };
}

function buildCustomShapeFromPathRun(
  shItems: readonly Shape.Path[],
  leafMatrix: GroupTransformMatrix,
  openStyles: readonly ScopedPaintEntry[],
  collector: ShapeFeatureCollector,
): IRShape | undefined {
  const rawSubpaths = shItems
    .map(shItem => parseLottieAnimatedBezierPath(shItem.ks))
    .filter((entry): entry is IRAnimatedProperty<IRBezierPath[]> => entry != null);

  if (rawSubpaths.length === 0) {
    return undefined;
  }
  collector.hasRenderableGeometry = true;

  const { customPaths, position } = buildCompoundCustomPathsWithMatrix(rawSubpaths, leafMatrix);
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
    position,
  };
}

/**
 * Mirrors `lottie-web` `SVGShapeElement.prototype.searchShapes` (`for (i = len; i >= 0; i--)`):
 * - Styles pushed below geometries/subgroups remain open while visiting items above them in the same scope
 *   (including nested child `gr` scopes) and close automatically when this scope exits.
 * - Styles located above all geometries in their scope close immediately without painting anything.
 */
function convertScopeItems(
  items: readonly LottieShapeElement[],
  inheritedMatrix: GroupTransformMatrix,
  inheritedOpacity: IRAnimatedProperty<number>,
  inheritedOpenStyles: readonly ScopedPaintEntry[],
  collector: ShapeFeatureCollector,
): IRShape[] {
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
  const outputShapes: IRShape[] = [];

  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];

    if (item.hd === true || item.ty === 'tr') {
      continue;
    }
    if (UNSUPPORTED_OPERATOR_TYPES.has(item.ty)) {
      collector.unsupportedFeatures.add(item.ty);
      continue;
    }
    if (isPaintElement(item)) {
      openStyles.push({
        item,
        paintMatrix: scopeMatrix,
        paintOpacity: scopeOpacity,
      });
      continue;
    }
    if (item.ty === 'gr') {
      outputShapes.push(
        ...convertScopeItems(item.it ?? [], scopeMatrix, scopeOpacity, openStyles, collector),
      );
      continue;
    }
    if (item.ty === 'sh') {
      // Collect contiguous `sh` items above `index` so multi-contour compound paths stay in one `IRCustomShape`.
      const shRunBottomToTop: Shape.Path[] = [item];

      while (index - 1 >= 0) {
        const prev = items[index - 1];

        if (prev.hd === true) {
          index--;
          continue;
        }
        if (prev.ty === 'sh') {
          shRunBottomToTop.push(prev);
          index--;
          continue;
        }

        break;
      }
      // Preserve authored contour order (`shRunBottomToTop.toReversed()`).
      const customShape = buildCustomShapeFromPathRun(
        shRunBottomToTop.toReversed(),
        scopeMatrix,
        openStyles,
        collector,
      );

      if (customShape != null) {
        outputShapes.push(customShape);
      }
      continue;
    }
    if (isParametricGeometry(item)) {
      const built = buildParametricShape(item, scopeMatrix, openStyles, collector);

      if (built != null) {
        outputShapes.push(built);
      }
    }
  }

  return outputShapes;
}

/** Converts a Lottie Shape Layer's `shapes` tree into back-to-front `IRShape[]` and structured feature diagnostics. */
export function convertLottieShapes(shapes: readonly LottieShapeElement[]): LottieShapeConversion {
  const collector: ShapeFeatureCollector = {
    unsupportedFeatures: new Set<string>(),
    approximatedFeatures: new Set<string>(),
    hasRenderableGeometry: false,
  };
  const convertedShapes = convertScopeItems(
    shapes,
    IDENTITY_GROUP_MATRIX,
    IDENTITY_OPACITY,
    [],
    collector,
  );

  return {
    shapes: convertedShapes,
    unsupportedFeatures: Array.from(collector.unsupportedFeatures).sort(),
    approximatedFeatures: Array.from(collector.approximatedFeatures).sort(),
    hasRenderableGeometry: collector.hasRenderableGeometry,
  };
}
