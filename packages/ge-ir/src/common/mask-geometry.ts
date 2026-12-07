import { IRMaskMode, type IRMask } from '@galacean/animation-ir';

interface Point2D {
  x: number;
  y: number;
}

/** A positive, closed mask boundary expressed in one Composition's local space. */
export interface RuntimeMaskGeometry {
  points: Point2D[];
}

export type MaskContainment = 'equal' | 'existing-contains-source' | 'source-contains-existing' | 'none';

const NUMERIC_EPSILON = 1e-8;
/**
 * Lottie paths commonly extend a fraction of a source pixel beyond a Precomp
 * viewport. Treat that export noise as the same boundary when proving containment.
 */
const CONTAINMENT_TOLERANCE = 0.025;
const CURVE_FLATNESS = 0.002;
const MAX_CURVE_DEPTH = 10;

export function buildRuntimeMaskGeometry(
  mask: IRMask,
  ratio: number,
  coordinateOrigin: [number, number],
): RuntimeMaskGeometry | undefined {
  const path = mask.path;

  const effectiveInverted = mask.mode === IRMaskMode.Subtract ? mask.inverted !== true : mask.inverted === true;

  if (effectiveInverted || !path.closed || path.points.length < 3) {
    return undefined;
  }

  const points = path.points.map(point => convertPoint(point, ratio, coordinateOrigin));
  const easingIns = path.inTangents.map(point => convertVector(point, ratio));
  const easingOuts = path.outTangents.map(point => convertVector(point, ratio));
  const flattened: Point2D[] = [points[0]];

  for (let index = 0; index < points.length; index++) {
    const nextIndex = (index + 1) % points.length;
    const start = points[index];
    const end = points[nextIndex];
    const control1 = addPoints(start, easingOuts[index] ?? { x: 0, y: 0 });
    const control2 = addPoints(end, easingIns[nextIndex] ?? { x: 0, y: 0 });

    flattenCubic(start, control1, control2, end, flattened, 0);
  }

  if (pointsEqual(flattened[0], flattened[flattened.length - 1])) {
    flattened.pop();
  }

  return flattened.length >= 3 ? { points: flattened } : undefined;
}

export function compareMaskContainment(
  existing: RuntimeMaskGeometry | undefined,
  source: RuntimeMaskGeometry | undefined,
): MaskContainment {
  if (existing == null || source == null) {
    return 'none';
  }
  const sourceInsideExisting = containsPolygon(existing.points, source.points);
  const existingInsideSource = containsPolygon(source.points, existing.points);

  if (sourceInsideExisting && existingInsideSource) {
    return 'equal';
  }
  if (sourceInsideExisting) {
    return 'existing-contains-source';
  }
  if (existingInsideSource) {
    return 'source-contains-existing';
  }

  return 'none';
}

function convertPoint(point: Point2D, ratio: number, coordinateOrigin: [number, number]): Point2D {
  return {
    x: (point.x - coordinateOrigin[0]) * ratio,
    y: -(point.y - coordinateOrigin[1]) * ratio,
  };
}

function convertVector(point: Point2D, ratio: number): Point2D {
  return { x: point.x * ratio, y: -point.y * ratio };
}

function addPoints(left: Point2D, right: Point2D): Point2D {
  return { x: left.x + right.x, y: left.y + right.y };
}

function flattenCubic(
  start: Point2D,
  control1: Point2D,
  control2: Point2D,
  end: Point2D,
  output: Point2D[],
  depth: number,
): void {
  if (depth >= MAX_CURVE_DEPTH || isCubicFlat(start, control1, control2, end)) {
    output.push(end);

    return;
  }
  const startControl = midpoint(start, control1);
  const controls = midpoint(control1, control2);
  const controlEnd = midpoint(control2, end);
  const leftControl = midpoint(startControl, controls);
  const rightControl = midpoint(controls, controlEnd);
  const center = midpoint(leftControl, rightControl);

  flattenCubic(start, startControl, leftControl, center, output, depth + 1);
  flattenCubic(center, rightControl, controlEnd, end, output, depth + 1);
}

function isCubicFlat(start: Point2D, control1: Point2D, control2: Point2D, end: Point2D): boolean {
  return Math.max(
    distanceToLine(control1, start, end),
    distanceToLine(control2, start, end),
  ) <= CURVE_FLATNESS;
}

function distanceToLine(point: Point2D, start: Point2D, end: Point2D): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);

  if (length <= NUMERIC_EPSILON) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }

  return Math.abs(dy * point.x - dx * point.y + end.x * start.y - end.y * start.x) / length;
}

function midpoint(left: Point2D, right: Point2D): Point2D {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

function pointsEqual(left: Point2D | undefined, right: Point2D | undefined): boolean {
  return left != null && right != null &&
    Math.abs(left.x - right.x) <= NUMERIC_EPSILON &&
    Math.abs(left.y - right.y) <= NUMERIC_EPSILON;
}

function containsPolygon(container: Point2D[], inner: Point2D[]): boolean {
  if (
    container.length < 3 ||
    inner.length < 3 ||
    !inner.every(point => pointInPolygonOrBoundary(point, container))
  ) {
    return false;
  }

  if (isConvexPolygon(container)) {
    return true;
  }

  for (let innerIndex = 0; innerIndex < inner.length; innerIndex++) {
    const innerStart = inner[innerIndex];
    const innerEnd = inner[(innerIndex + 1) % inner.length];

    for (let outerIndex = 0; outerIndex < container.length; outerIndex++) {
      const outerStart = container[outerIndex];
      const outerEnd = container[(outerIndex + 1) % container.length];

      if (segmentsProperlyIntersect(innerStart, innerEnd, outerStart, outerEnd)) {
        return false;
      }
    }
  }

  return true;
}

function isConvexPolygon(points: Point2D[]): boolean {
  let direction = 0;

  for (let index = 0; index < points.length; index++) {
    const cross = orientation(
      points[index],
      points[(index + 1) % points.length],
      points[(index + 2) % points.length],
    );

    if (Math.abs(cross) <= NUMERIC_EPSILON) {
      continue;
    }
    const currentDirection = Math.sign(cross);

    if (direction !== 0 && currentDirection !== direction) {
      return false;
    }
    direction = currentDirection;
  }

  return direction !== 0;
}

function pointInPolygonOrBoundary(point: Point2D, polygon: Point2D[]): boolean {
  let inside = false;

  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const start = polygon[previous];
    const end = polygon[index];

    if (pointOnSegment(point, start, end)) {
      return true;
    }
    const crossesRay = (start.y > point.y) !== (end.y > point.y) &&
      point.x < ((end.x - start.x) * (point.y - start.y)) / (end.y - start.y) + start.x;

    if (crossesRay) {
      inside = !inside;
    }
  }

  return inside;
}

function pointOnSegment(point: Point2D, start: Point2D, end: Point2D): boolean {
  if (distanceToLine(point, start, end) > CONTAINMENT_TOLERANCE) {
    return false;
  }

  return point.x >= Math.min(start.x, end.x) - CONTAINMENT_TOLERANCE &&
    point.x <= Math.max(start.x, end.x) + CONTAINMENT_TOLERANCE &&
    point.y >= Math.min(start.y, end.y) - CONTAINMENT_TOLERANCE &&
    point.y <= Math.max(start.y, end.y) + CONTAINMENT_TOLERANCE;
}

function segmentsProperlyIntersect(
  firstStart: Point2D,
  firstEnd: Point2D,
  secondStart: Point2D,
  secondEnd: Point2D,
): boolean {
  const firstSideStart = orientation(firstStart, firstEnd, secondStart);
  const firstSideEnd = orientation(firstStart, firstEnd, secondEnd);
  const secondSideStart = orientation(secondStart, secondEnd, firstStart);
  const secondSideEnd = orientation(secondStart, secondEnd, firstEnd);

  return firstSideStart * firstSideEnd < -NUMERIC_EPSILON &&
    secondSideStart * secondSideEnd < -NUMERIC_EPSILON;
}

function orientation(start: Point2D, end: Point2D, point: Point2D): number {
  return (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
}
