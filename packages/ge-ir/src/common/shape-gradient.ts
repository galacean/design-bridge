import {
  IRPaintType, IRShapePrimitiveType,
  type IRAffineTransform, type IRAnimatedProperty, type IRBezierPath,
  type IRGradientPaint, type IRPropertyValue, type IRShape, type IRVec2,
} from '@galacean/animation-ir';
import { clampUnit, roundNumber } from './math';

export interface ShapeLocalPixelBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

interface GEVector2 {
  x: number;
  y: number;
}

type GradientPaintType = IRGradientPaint['type'];

const DEGENERATE_EPSILON = 1e-6;
const LENGTH_SQ_EPSILON = 1e-12;

function readInitialValue<T extends IRPropertyValue>(property: IRAnimatedProperty<T>): T {
  return property.type === 'static' ? property.value : property.keyframes[0].value;
}

function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;

  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function expandAxisRangeForCubicSegment(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  range: [number, number],
): void {
  if (p0 < range[0]) {
    range[0] = p0;
  }
  if (p0 > range[1]) {
    range[1] = p0;
  }
  if (p3 < range[0]) {
    range[0] = p3;
  }
  if (p3 > range[1]) {
    range[1] = p3;
  }

  // Solve B'(t) / 3 = a*t^2 + 2*b*t + c = 0 for interior extrema in (0, 1).
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = p0 - 2 * p1 + p2;
  const c = p1 - p0;
  const candidates: number[] = [];

  if (Math.abs(a) <= 1e-12) {
    if (Math.abs(b) > 1e-12) {
      candidates.push(-c / (2 * b));
    }
  } else {
    const disc = b * b - a * c;

    if (disc >= 0) {
      const root = Math.sqrt(disc);

      candidates.push((-b - root) / a, (-b + root) / a);
    }
  }

  for (const t of candidates) {
    if (t > 0 && t < 1) {
      const value = evalCubic1D(p0, p1, p2, p3, t);

      if (value < range[0]) {
        range[0] = value;
      }
      if (value > range[1]) {
        range[1] = value;
      }
    }
  }
}

function computePathsLocalPixelBounds(
  paths: readonly IRBezierPath[],
  closedExpansion = 0,
  openExpansion = 0,
): ShapeLocalPixelBounds {
  const xRange: [number, number] = [Infinity, -Infinity];
  const yRange: [number, number] = [Infinity, -Infinity];

  for (const path of paths) {
    const count = path.points.length;

    if (count === 0) {
      continue;
    }

    const pathXRange: [number, number] = [Infinity, -Infinity];
    const pathYRange: [number, number] = [Infinity, -Infinity];

    if (count === 1) {
      const point = path.points[0];

      pathXRange[0] = point.x;
      pathXRange[1] = point.x;
      pathYRange[0] = point.y;
      pathYRange[1] = point.y;
    } else {
      const segmentCount = path.closed ? count : count - 1;

      for (let i = 0; i < segmentCount; i++) {
        const next = (i + 1) % count;
        const p0 = path.points[i];
        const p3 = path.points[next];
        const outT = path.outTangents[i] ?? { x: 0, y: 0 };
        const inT = path.inTangents[next] ?? { x: 0, y: 0 };

        expandAxisRangeForCubicSegment(p0.x, p0.x + outT.x, p3.x + inT.x, p3.x, pathXRange);
        expandAxisRangeForCubicSegment(p0.y, p0.y + outT.y, p3.y + inT.y, p3.y, pathYRange);
      }
    }

    const expansion = path.closed ? closedExpansion : openExpansion;

    xRange[0] = Math.min(xRange[0], pathXRange[0] - expansion);
    xRange[1] = Math.max(xRange[1], pathXRange[1] + expansion);
    yRange[0] = Math.min(yRange[0], pathYRange[0] - expansion);
    yRange[1] = Math.max(yRange[1], pathYRange[1] + expansion);
  }

  if (!Number.isFinite(xRange[0]) || !Number.isFinite(yRange[0])) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 };
  }

  return {
    minX: xRange[0],
    maxX: xRange[1],
    minY: yRange[0],
    maxY: yRange[1],
    width: xRange[1] - xRange[0],
    height: yRange[1] - yRange[0],
  };
}

/**
 * Builds the closed cubic contour matching GE runtime `PolyStar` geometry in IR local pixels (Y-down),
 * so gradient UV bounds match `ShapeComponent.renderBounds`.
 */
function buildGEPolyStarBezierPathInIRPixels(
  pointCount: number,
  outerRadius: number,
  innerRadius: number,
  outerRoundness: number,
  innerRoundness: number,
  isStar: boolean,
): IRBezierPath {
  const numVertices = isStar ? Math.floor(pointCount) * 2 : Math.floor(pointCount);

  if (numVertices <= 0) {
    return { points: [], inTangents: [], outTangents: [], closed: true };
  }

  const angleStep = (Math.PI * 2) / numVertices;
  const outerRound = outerRoundness / 100;
  const innerRound = innerRoundness / 100;
  const outerPerim = isStar
    ? (2 * Math.PI * outerRadius) / (numVertices * 2)
    : (2 * Math.PI * outerRadius) / (numVertices * 4);
  const innerPerim = (2 * Math.PI * innerRadius) / (numVertices * 2);
  const points: Array<{ x: number; y: number }> = [];
  const inTangents: Array<{ x: number; y: number }> = [];
  const outTangents: Array<{ x: number; y: number }> = [];
  let currentAngle = -Math.PI / 2;

  for (let i = 0; i < numVertices; i++) {
    const useOuter = !isStar || i % 2 === 0;
    const radius = useOuter ? outerRadius : innerRadius;
    const roundness = useOuter ? outerRound : innerRound;
    const perim = useOuter ? outerPerim : innerPerim;
    const geX = radius * Math.cos(currentAngle);
    const geY = radius * Math.sin(currentAngle);
    const mag = Math.hypot(geX, geY);
    const ox = mag === 0 ? 0 : geY / mag;
    const oy = mag === 0 ? 0 : -geX / mag;
    const tangentScale = perim * roundness;

    // Flip Y from GE Y-up into IR Y-down local pixel coordinates.
    points.push({ x: geX, y: -geY });
    inTangents.push({ x: ox * tangentScale, y: -oy * tangentScale });
    outTangents.push({ x: -ox * tangentScale, y: oy * tangentScale });
    currentAngle += angleStep;
  }

  return { points, inTangents, outTangents, closed: true };
}

/**
 * Computes a shape's initial local pixel bounding box (Y-down, before `shape.position`),
 * matching the vertex bounds used by GE `ShapeComponent` to assign normalized `[0, 1]` `uv0`.
 */
export function computeShapeLocalPixelBounds(
  shape: IRShape,
  strokeWidthPx = 0,
  strokeAlignment = 0.5,
): ShapeLocalPixelBounds {
  const hasStroke = strokeWidthPx > 0 && Number.isFinite(strokeWidthPx);
  // GE strokeAlignment: 0 = outside (expands by full width), 0.5 = center, 1 = inside (0 expansion).
  // Open contours always expand symmetrically by 0.5 * width in effects-core.
  const closedExpansion = hasStroke ? strokeWidthPx * (1 - clampUnit(strokeAlignment)) : 0;
  const openExpansion = hasStroke ? strokeWidthPx * 0.5 : 0;

  if (shape.primitiveType === IRShapePrimitiveType.Custom) {
    return computePathsLocalPixelBounds(readInitialValue(shape.customPaths), closedExpansion, openExpansion);
  }

  let base: ShapeLocalPixelBounds;

  switch (shape.primitiveType) {
    case IRShapePrimitiveType.Rectangle: {
      const halfW = Math.abs(readInitialValue(shape.width)) / 2;
      const halfH = Math.abs(readInitialValue(shape.height)) / 2;

      base = { minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH, width: halfW * 2, height: halfH * 2 };

      break;
    }
    case IRShapePrimitiveType.Ellipse: {
      const rx = Math.abs(readInitialValue(shape.xRadius));
      const ry = Math.abs(readInitialValue(shape.yRadius));

      base = { minX: -rx, maxX: rx, minY: -ry, maxY: ry, width: rx * 2, height: ry * 2 };

      break;
    }
    case IRShapePrimitiveType.Polygon: {
      const radius = Math.abs(readInitialValue(shape.radius));
      const roundness = shape.roundness == null ? 0 : readInitialValue(shape.roundness);
      const path = buildGEPolyStarBezierPathInIRPixels(shape.pointCount, radius, radius, roundness, roundness, false);

      base = computePathsLocalPixelBounds([path]);

      break;
    }
    case IRShapePrimitiveType.Star: {
      const outerRadius = Math.abs(readInitialValue(shape.outerRadius));
      const innerRadius = Math.abs(readInitialValue(shape.innerRadius));
      const outerRoundness = shape.outerRoundness == null ? 0 : readInitialValue(shape.outerRoundness);
      const innerRoundness = shape.innerRoundness == null ? 0 : readInitialValue(shape.innerRoundness);
      const path = buildGEPolyStarBezierPathInIRPixels(
        shape.pointCount,
        outerRadius,
        innerRadius,
        outerRoundness,
        innerRoundness,
        true,
      );

      base = computePathsLocalPixelBounds([path]);

      break;
    }
  }

  if (closedExpansion <= 0) {
    return base;
  }

  return {
    minX: base.minX - closedExpansion,
    maxX: base.maxX + closedExpansion,
    minY: base.minY - closedExpansion,
    maxY: base.maxY + closedExpansion,
    width: base.width + closedExpansion * 2,
    height: base.height + closedExpansion * 2,
  };
}

export function applyGradientTransformToPoint(
  point: IRVec2,
  transform?: IRAffineTransform,
): IRVec2 {
  if (transform == null) {
    return point;
  }

  const [a, b, c, d, tx, ty] = transform;

  return [a * point[0] + c * point[1] + tx, b * point[0] + d * point[1] + ty];
}

export function mapIRPointToShapeUV(
  point: IRVec2,
  bounds: ShapeLocalPixelBounds,
): GEVector2 {
  const u = bounds.width > DEGENERATE_EPSILON ? (point[0] - bounds.minX) / bounds.width : 0;
  const v = bounds.height > DEGENERATE_EPSILON ? (bounds.maxY - point[1]) / bounds.height : 0;

  return { x: roundNumber(u, 6), y: roundNumber(v, 6) };
}

/**
 * Maps IR shape-local pixel gradient endpoints to GE normalized UV `[0, 1]` endpoints.
 *
 * For linear gradients on non-square bounds (`width !== height`), adjusts `endPoint - startPoint`
 * so UV-space orthogonal projection `dot(uv - S, d) / |d|^2` matches pixel-space projection
 * `dot(p - P_s, g) / |g|^2` at every point on the shape.
 */
export function mapIRGradientEndpointsToGEUV(
  paintType: GradientPaintType,
  rawStart: IRVec2,
  rawEnd: IRVec2,
  bounds: ShapeLocalPixelBounds,
  gradientTransform?: IRAffineTransform,
): { startPoint: GEVector2; endPoint: GEVector2 } {
  const startPx = applyGradientTransformToPoint(rawStart, gradientTransform);
  const endPx = applyGradientTransformToPoint(rawEnd, gradientTransform);
  const hasWidth = bounds.width > DEGENERATE_EPSILON;
  const hasHeight = bounds.height > DEGENERATE_EPSILON;
  const startU = hasWidth ? (startPx[0] - bounds.minX) / bounds.width : 0;
  const startV = hasHeight ? (bounds.maxY - startPx[1]) / bounds.height : 0;

  if (paintType !== IRPaintType.LinearGradient) {
    const endU = hasWidth ? (endPx[0] - bounds.minX) / bounds.width : 0;
    const endV = hasHeight ? (bounds.maxY - endPx[1]) / bounds.height : 0;

    return {
      startPoint: { x: roundNumber(startU, 6), y: roundNumber(startV, 6) },
      endPoint: { x: roundNumber(endU, 6), y: roundNumber(endV, 6) },
    };
  }

  const g0x = rawEnd[0] - rawStart[0];
  const g0y = rawEnd[1] - rawStart[1];
  const rawLenSq = g0x * g0x + g0y * g0y;

  if (rawLenSq <= LENGTH_SQ_EPSILON) {
    const point = { x: roundNumber(startU, 6), y: roundNumber(startV, 6) };

    return { startPoint: point, endPoint: { ...point } };
  }

  let nx: number;
  let ny: number;

  if (gradientTransform != null) {
    const [a, b, c, d] = gradientTransform;
    const det = a * d - b * c;

    if (Math.abs(det) <= 1e-12) {
      const gx = endPx[0] - startPx[0];
      const gy = endPx[1] - startPx[1];
      const lenSq = gx * gx + gy * gy;

      if (lenSq <= LENGTH_SQ_EPSILON) {
        const point = { x: roundNumber(startU, 6), y: roundNumber(startV, 6) };

        return { startPoint: point, endPoint: { ...point } };
      }
      nx = gx / lenSq;
      ny = gy / lenSq;
    } else {
      const denom = det * rawLenSq;

      // Covariant iso-line normal `(M^{-1})^T * g_0 / |g_0|^2` preserves linear gradient stops under shear/anisotropy.
      nx = (d * g0x - b * g0y) / denom;
      ny = (-c * g0x + a * g0y) / denom;
    }
  } else {
    nx = g0x / rawLenSq;
    ny = g0y / rawLenSq;
  }

  const coeffU = hasWidth ? bounds.width * nx : 0;
  const coeffV = hasHeight ? -bounds.height * ny : 0;
  const coeffSq = coeffU * coeffU + coeffV * coeffV;

  if (coeffSq <= LENGTH_SQ_EPSILON) {
    const point = { x: roundNumber(startU, 6), y: roundNumber(startV, 6) };

    return { startPoint: point, endPoint: { ...point } };
  }

  const endU = startU + coeffU / coeffSq;
  const endV = startV + coeffV / coeffSq;

  return {
    startPoint: { x: roundNumber(startU, 6), y: roundNumber(startV, 6) },
    endPoint: { x: roundNumber(endU, 6), y: roundNumber(endV, 6) },
  };
}

/** Exact inverse of `mapIRGradientEndpointsToGEUV`, restoring shape-local pixel endpoints from GE UV space. */
export function mapGEUVGradientEndpointsToIR(
  paintType: GradientPaintType,
  startUV: GEVector2,
  endUV: GEVector2,
  bounds: ShapeLocalPixelBounds,
): { gradientStart: IRVec2; gradientEnd: IRVec2 } {
  const hasWidth = bounds.width > DEGENERATE_EPSILON;
  const hasHeight = bounds.height > DEGENERATE_EPSILON;
  const startX = hasWidth ? bounds.minX + startUV.x * bounds.width : bounds.minX;
  const startY = hasHeight ? bounds.maxY - startUV.y * bounds.height : bounds.maxY;

  if (paintType !== IRPaintType.LinearGradient) {
    const endX = hasWidth ? bounds.minX + endUV.x * bounds.width : bounds.minX;
    const endY = hasHeight ? bounds.maxY - endUV.y * bounds.height : bounds.maxY;

    return {
      gradientStart: [roundNumber(startX, 4), roundNumber(startY, 4)],
      gradientEnd: [roundNumber(endX, 4), roundNumber(endY, 4)],
    };
  }

  const du = endUV.x - startUV.x;
  const dv = endUV.y - startUV.y;
  const uvLenSq = du * du + dv * dv;

  if (uvLenSq <= LENGTH_SQ_EPSILON) {
    const point: IRVec2 = [roundNumber(startX, 4), roundNumber(startY, 4)];

    return { gradientStart: point, gradientEnd: [...point] };
  }

  const pxCoeff = hasWidth ? (du / uvLenSq) / bounds.width : 0;
  const pyCoeff = hasHeight ? -(dv / uvLenSq) / bounds.height : 0;
  const pxCoeffSq = pxCoeff * pxCoeff + pyCoeff * pyCoeff;

  if (pxCoeffSq <= LENGTH_SQ_EPSILON) {
    const point: IRVec2 = [roundNumber(startX, 4), roundNumber(startY, 4)];

    return { gradientStart: point, gradientEnd: [...point] };
  }

  const endX = startX + pxCoeff / pxCoeffSq;
  const endY = startY + pyCoeff / pxCoeffSq;

  return {
    gradientStart: [roundNumber(startX, 4), roundNumber(startY, 4)],
    gradientEnd: [roundNumber(endX, 4), roundNumber(endY, 4)],
  };
}
