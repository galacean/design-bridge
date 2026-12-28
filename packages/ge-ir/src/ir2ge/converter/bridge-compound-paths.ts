import { IRFillRule, type IRBezierPath } from '@galacean/animation-ir';

const ZERO_TANGENT = { x: 0, y: 0 };
const MAX_FLATTEN_DEPTH = 8;

interface Point2D {
  x: number;
  y: number;
}

interface PolygonBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function pointToSegmentDistance(point: Point2D, start: Point2D, end: Point2D): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 1e-12) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lenSq));

  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function flattenCubicSegment(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  tolerance: number,
  depth: number,
  out: Point2D[],
): void {
  if (
    depth >= MAX_FLATTEN_DEPTH ||
    (pointToSegmentDistance(p1, p0, p3) <= tolerance && pointToSegmentDistance(p2, p0, p3) <= tolerance)
  ) {
    return;
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const mid = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };

  flattenCubicSegment(p0, p01, p012, mid, tolerance, depth + 1, out);
  out.push(mid);
  flattenCubicSegment(mid, p123, p23, p3, tolerance, depth + 1, out);
}

function computePathsControlScale(paths: readonly IRBezierPath[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const path of paths) {
    for (let i = 0; i < path.points.length; i++) {
      const pt = path.points[i];
      const inT = path.inTangents[i] ?? ZERO_TANGENT;
      const outT = path.outTangents[i] ?? ZERO_TANGENT;

      for (const x of [pt.x, pt.x + inT.x, pt.x + outT.x]) {
        if (x < minX) {
          minX = x;
        }
        if (x > maxX) {
          maxX = x;
        }
      }
      for (const y of [pt.y, pt.y + inT.y, pt.y + outT.y]) {
        if (y < minY) {
          minY = y;
        }
        if (y > maxY) {
          maxY = y;
        }
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return 1;
  }

  return Math.max(1, maxX - minX, maxY - minY);
}

function sampleClosedContourPolygon(
  path: IRBezierPath,
  flatnessTolerance: number,
): { poly: Point2D[]; hasCurves: boolean } {
  const count = path.points.length;
  const poly: Point2D[] = [];
  let hasCurves = false;

  for (let i = 0; i < count; i++) {
    const p0 = path.points[i];
    const next = (i + 1) % count;
    const p3 = path.points[next];
    const outT = path.outTangents[i] ?? ZERO_TANGENT;
    const inT = path.inTangents[next] ?? ZERO_TANGENT;

    poly.push(p0);
    if (
      Math.abs(outT.x) > 1e-6 || Math.abs(outT.y) > 1e-6 ||
      Math.abs(inT.x) > 1e-6 || Math.abs(inT.y) > 1e-6
    ) {
      hasCurves = true;
      const p1 = { x: p0.x + outT.x, y: p0.y + outT.y };
      const p2 = { x: p3.x + inT.x, y: p3.y + inT.y };

      flattenCubicSegment(p0, p1, p2, p3, flatnessTolerance, 0, poly);
    }
  }

  return { poly, hasCurves };
}

function computeSignedPolygonArea(poly: readonly Point2D[]): number {
  let area = 0;

  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % poly.length];

    area += curr.x * next.y - next.x * curr.y;
  }

  return area / 2;
}

function isPointInsidePolygon(point: Point2D, poly: readonly Point2D[]): boolean {
  let inside = false;

  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i];
    const pj = poly[j];
    const intersects =
      (pi.y > point.y) !== (pj.y > point.y) &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;

    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

const CONTAINMENT_EPSILON = 1e-4;

function isPointOnSegment(point: Point2D, start: Point2D, end: Point2D, eps: number): boolean {
  return pointToSegmentDistance(point, start, end) <= eps;
}

function isPointOnPolygonBoundary(point: Point2D, poly: readonly Point2D[], eps: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    if (isPointOnSegment(point, poly[i], poly[(i + 1) % poly.length], eps)) {
      return true;
    }
  }

  return false;
}

function segmentsProperlyIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D, eps: number): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const tolAB = eps * Math.hypot(abx, aby);
  const tolCD = eps * Math.hypot(cdx, cdy);

  if (tolAB <= 0 || tolCD <= 0) {
    return false;
  }
  const o1 = abx * (c.y - a.y) - aby * (c.x - a.x);
  const o2 = abx * (d.y - a.y) - aby * (d.x - a.x);

  if (!((o1 > tolAB && o2 < -tolAB) || (o1 < -tolAB && o2 > tolAB))) {
    return false;
  }
  const o3 = cdx * (a.y - c.y) - cdy * (a.x - c.x);
  const o4 = cdx * (b.y - c.y) - cdy * (b.x - c.x);

  return (o3 > tolCD && o4 < -tolCD) || (o3 < -tolCD && o4 > tolCD);
}

function computePolygonBounds(poly: readonly Point2D[]): PolygonBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const pt of poly) {
    if (pt.x < minX) {
      minX = pt.x;
    }
    if (pt.x > maxX) {
      maxX = pt.x;
    }
    if (pt.y < minY) {
      minY = pt.y;
    }
    if (pt.y > maxY) {
      maxY = pt.y;
    }
  }

  return { minX, maxX, minY, maxY };
}

function collectEdgeSplitParameters(a: Point2D, b: Point2D, poly: readonly Point2D[], eps: number): number[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= eps * eps) {
    return [0, 1];
  }
  const params = [0, 1];

  for (const vertex of poly) {
    const t = ((vertex.x - a.x) * dx + (vertex.y - a.y) * dy) / lenSq;

    if (t > 1e-6 && t < 1 - 1e-6) {
      const projX = a.x + t * dx;
      const projY = a.y + t * dy;

      if (Math.hypot(vertex.x - projX, vertex.y - projY) <= eps) {
        params.push(t);
      }
    }
  }

  params.sort((left, right) => left - right);

  return params;
}

function isContourInsidePolygon(
  innerPoly: readonly Point2D[],
  innerBounds: PolygonBounds,
  outerPoly: readonly Point2D[],
  outerBounds: PolygonBounds,
  eps: number,
): boolean {
  if (
    innerBounds.minX < outerBounds.minX - eps ||
    innerBounds.maxX > outerBounds.maxX + eps ||
    innerBounds.minY < outerBounds.minY - eps ||
    innerBounds.maxY > outerBounds.maxY + eps
  ) {
    return false;
  }

  const n = innerPoly.length;
  let hasStrictInteriorPoint = false;

  for (let i = 0; i < n; i++) {
    const curr = innerPoly[i];
    const next = innerPoly[(i + 1) % n];

    if (!isPointOnPolygonBoundary(curr, outerPoly, eps) && !isPointInsidePolygon(curr, outerPoly)) {
      return false;
    }
    // Split edges at any touching reflex vertex of `outerPoly` so edges crossing an exterior notch fail containment.
    const splitParams = collectEdgeSplitParameters(curr, next, outerPoly, eps);

    for (let k = 0; k + 1 < splitParams.length; k++) {
      if (splitParams[k + 1] - splitParams[k] <= 1e-6) {
        continue;
      }
      const midT = 0.5 * (splitParams[k] + splitParams[k + 1]);
      const mid = { x: curr.x + (next.x - curr.x) * midT, y: curr.y + (next.y - curr.y) * midT };
      const midOnBoundary = isPointOnPolygonBoundary(mid, outerPoly, eps);

      if (!midOnBoundary) {
        if (!isPointInsidePolygon(mid, outerPoly)) {
          return false;
        }
        hasStrictInteriorPoint = true;
      }
    }
  }

  if (!hasStrictInteriorPoint) {
    return false;
  }

  for (let i = 0; i < n; i++) {
    const a = innerPoly[i];
    const b = innerPoly[(i + 1) % n];

    for (let j = 0; j < outerPoly.length; j++) {
      if (segmentsProperlyIntersect(a, b, outerPoly[j], outerPoly[(j + 1) % outerPoly.length], eps)) {
        return false;
      }
    }
  }

  return true;
}

function arePolygonsCoincident(
  polyA: readonly Point2D[],
  boundsA: PolygonBounds,
  polyB: readonly Point2D[],
  boundsB: PolygonBounds,
  eps: number,
): boolean {
  if (
    Math.abs(boundsA.minX - boundsB.minX) > eps ||
    Math.abs(boundsA.maxX - boundsB.maxX) > eps ||
    Math.abs(boundsA.minY - boundsB.minY) > eps ||
    Math.abs(boundsA.maxY - boundsB.maxY) > eps
  ) {
    return false;
  }
  const allOnBoundary = (source: readonly Point2D[], target: readonly Point2D[]): boolean => {
    for (let i = 0; i < source.length; i++) {
      const curr = source[i];
      const next = source[(i + 1) % source.length];
      const mid = { x: (curr.x + next.x) * 0.5, y: (curr.y + next.y) * 0.5 };

      if (
        !isPointOnPolygonBoundary(curr, target, eps) ||
        !isPointOnPolygonBoundary(mid, target, eps)
      ) {
        return false;
      }
    }

    return true;
  };

  return allOnBoundary(polyA, polyB) && allOnBoundary(polyB, polyA);
}

function polygonsOverlap(
  polyA: readonly Point2D[],
  boundsA: PolygonBounds,
  polyB: readonly Point2D[],
  boundsB: PolygonBounds,
  eps: number,
): boolean {
  if (
    boundsA.maxX < boundsB.minX - eps ||
    boundsB.maxX < boundsA.minX - eps ||
    boundsA.maxY < boundsB.minY - eps ||
    boundsB.maxY < boundsA.minY - eps
  ) {
    return false;
  }

  for (let i = 0; i < polyA.length; i++) {
    const curr = polyA[i];
    const next = polyA[(i + 1) % polyA.length];
    const mid = { x: (curr.x + next.x) * 0.5, y: (curr.y + next.y) * 0.5 };

    if (isPointInsidePolygon(curr, polyB) || isPointInsidePolygon(mid, polyB)) {
      return true;
    }
  }
  for (let i = 0; i < polyB.length; i++) {
    const curr = polyB[i];
    const next = polyB[(i + 1) % polyB.length];
    const mid = { x: (curr.x + next.x) * 0.5, y: (curr.y + next.y) * 0.5 };

    if (isPointInsidePolygon(curr, polyA) || isPointInsidePolygon(mid, polyA)) {
      return true;
    }
  }
  for (let i = 0; i < polyA.length; i++) {
    const a = polyA[i];
    const b = polyA[(i + 1) % polyA.length];

    for (let j = 0; j < polyB.length; j++) {
      if (segmentsProperlyIntersect(a, b, polyB[j], polyB[(j + 1) % polyB.length], eps)) {
        return true;
      }
    }
  }

  return false;
}

function bridgeOuterWithHoles(outer: IRBezierPath, holes: readonly IRBezierPath[]): IRBezierPath {
  const ordered = [outer, ...holes];
  const points: Point2D[] = [];
  const inTangents: Point2D[] = [];
  const outTangents: Point2D[] = [];
  const pushVertex = (point: Point2D, inT: Point2D, outT: Point2D): void => {
    points.push({ x: point.x, y: point.y });
    inTangents.push({ x: inT.x, y: inT.y });
    outTangents.push({ x: outT.x, y: outT.y });
  };
  const anchor = outer.points[0];

  pushVertex(anchor, ZERO_TANGENT, outer.outTangents[0] ?? ZERO_TANGENT);

  for (let i = 0; i < ordered.length; i++) {
    const path = ordered[i];

    for (let j = 1; j < path.points.length; j++) {
      pushVertex(path.points[j], path.inTangents[j] ?? ZERO_TANGENT, path.outTangents[j] ?? ZERO_TANGENT);
    }
    pushVertex(path.points[0], path.inTangents[0] ?? ZERO_TANGENT, ZERO_TANGENT);

    if (i < ordered.length - 1) {
      const next = ordered[i + 1];

      if (i > 0) {
        pushVertex(anchor, ZERO_TANGENT, ZERO_TANGENT);
      }
      pushVertex(next.points[0], ZERO_TANGENT, next.outTangents[0] ?? ZERO_TANGENT);
    }
  }

  return { points, inTangents, outTangents, closed: true };
}

/**
 * GE `ShapeComponent` triangulates each custom subpath independently (`separate` fill mode),
 * which fills interior holes solid. For static fill-only compound shapes that contain nested cutouts,
 * compute the containment winding/parity tree and bridge each cutout hole into its nearest enclosing
 * filled contour (while omitting non-overlapping redundant same-fill inner contours) so GE's odd/even
 * triangulator reproduces both `evenodd` and `nonzero` fill rules.
 */
export function bridgeCompoundCutoutPaths(
  paths: IRBezierPath[],
  fillRule: IRFillRule | undefined,
): IRBezierPath[] {
  if (paths.length <= 1) {
    return paths;
  }

  const flatnessTolerance = Math.max(1e-3, computePathsControlScale(paths) * 1e-4);
  const curvedBoundaryEps = Math.max(CONTAINMENT_EPSILON, flatnessTolerance * 2);
  const closedMeta: Array<{
    index: number;
    path: IRBezierPath;
    poly: Point2D[];
    bounds: PolygonBounds;
    hasCurves: boolean;
    area: number;
    absArea: number;
  }> = [];

  for (let index = 0; index < paths.length; index++) {
    const path = paths[index];

    if (!path.closed || path.points.length < 2) {
      continue;
    }
    const { poly, hasCurves } = sampleClosedContourPolygon(path, flatnessTolerance);

    if (poly.length < 3) {
      continue;
    }
    const area = computeSignedPolygonArea(poly);
    const absArea = Math.abs(area);

    if (absArea > 1e-6) {
      closedMeta.push({ index, path, poly, bounds: computePolygonBounds(poly), hasCurves, area, absArea });
    }
  }

  if (closedMeta.length <= 1) {
    return paths;
  }

  const pairBoundaryEps = (left: { hasCurves: boolean }, right: { hasCurves: boolean }): number =>
    (left.hasCurves || right.hasCurves ? curvedBoundaryEps : CONTAINMENT_EPSILON);

  const metaByIndex = new Map(closedMeta.map(entry => [entry.index, entry] as const));
  const parentOuterByIndex = new Map<number, number>();
  const isEvenOdd = fillRule === IRFillRule.EvenOdd;

  for (const candidate of closedMeta) {
    let bestOuter: (typeof closedMeta)[number] | undefined;

    for (const outer of closedMeta) {
      if (outer.index === candidate.index) {
        continue;
      }
      const eps = pairBoundaryEps(candidate, outer);
      const span = Math.max(candidate.bounds.maxX - candidate.bounds.minX, candidate.bounds.maxY - candidate.bounds.minY);
      const areaEps = candidate.hasCurves || outer.hasCurves ? Math.max(1e-6, eps * span) : 1e-6;
      const equalArea = Math.abs(outer.absArea - candidate.absArea) <= areaEps;
      const contains = equalArea
        ? outer.index < candidate.index &&
          arePolygonsCoincident(candidate.poly, candidate.bounds, outer.poly, outer.bounds, eps)
        : outer.absArea > candidate.absArea + 1e-6 &&
          isContourInsidePolygon(candidate.poly, candidate.bounds, outer.poly, outer.bounds, eps);

      if (contains) {
        if (
          bestOuter == null ||
          outer.absArea < bestOuter.absArea - 1e-6 ||
          (Math.abs(outer.absArea - bestOuter.absArea) <= 1e-6 && outer.index > bestOuter.index)
        ) {
          bestOuter = outer;
        }
      }
    }

    if (bestOuter != null) {
      parentOuterByIndex.set(candidate.index, bestOuter.index);
    }
  }

  if (parentOuterByIndex.size === 0) {
    return paths;
  }

  const stateByIndex = new Map<number, {
    exteriorFilled: boolean;
    interiorFilled: boolean;
    interiorWinding: number;
    depth: number;
  }>();
  const getState = (index: number): {
    exteriorFilled: boolean;
    interiorFilled: boolean;
    interiorWinding: number;
    depth: number;
  } => {
    const cached = stateByIndex.get(index);

    if (cached != null) {
      return cached;
    }
    const parent = parentOuterByIndex.get(index);
    const parentState = parent == null ? undefined : getState(parent);
    const depth = parentState == null ? 0 : parentState.depth + 1;
    const exteriorWinding = parentState == null ? 0 : parentState.interiorWinding;
    const delta = (metaByIndex.get(index)?.area ?? 1) > 0 ? 1 : -1;
    const interiorWinding = exteriorWinding + delta;
    const exteriorFilled = isEvenOdd ? depth % 2 === 1 : exteriorWinding !== 0;
    const interiorFilled = isEvenOdd ? !exteriorFilled : interiorWinding !== 0;
    const resolved = { exteriorFilled, interiorFilled, interiorWinding, depth };

    stateByIndex.set(index, resolved);

    return resolved;
  };

  const findSolidOwner = (index: number): number | undefined => {
    let solidOwner = parentOuterByIndex.get(index);

    while (solidOwner != null) {
      const ownerState = getState(solidOwner);

      if (!ownerState.exteriorFilled && ownerState.interiorFilled) {
        return solidOwner;
      }
      solidOwner = parentOuterByIndex.get(solidOwner);
    }

    return undefined;
  };

  const holesByOuter = new Map<number, Array<(typeof closedMeta)[number]>>();
  const omittedIndices = new Set<number>();

  // Pass 1: assign cutout holes to their enclosing solid owners (canceling coincident opposite-parity pairs).
  for (const entry of closedMeta) {
    const state = getState(entry.index);

    if (state.exteriorFilled && !state.interiorFilled) {
      const solidOwner = findSolidOwner(entry.index);

      if (solidOwner != null) {
        const ownerMeta = metaByIndex.get(solidOwner);

        if (
          ownerMeta != null &&
          arePolygonsCoincident(
            entry.poly,
            entry.bounds,
            ownerMeta.poly,
            ownerMeta.bounds,
            pairBoundaryEps(entry, ownerMeta),
          )
        ) {
          omittedIndices.add(solidOwner);
          omittedIndices.add(entry.index);
        } else {
          const list = holesByOuter.get(solidOwner) ?? [];

          list.push(entry);
          holesByOuter.set(solidOwner, list);
          omittedIndices.add(entry.index);
        }
      }
    }
  }

  // Pass 2: omit redundant NonZero same-fill children only when they do not overlap any hole under the same owner.
  for (const entry of closedMeta) {
    const state = getState(entry.index);

    if (state.exteriorFilled === state.interiorFilled && parentOuterByIndex.has(entry.index)) {
      const solidOwner = findSolidOwner(entry.index);
      const siblingHoles = solidOwner != null ? holesByOuter.get(solidOwner) : undefined;
      const overlapsSiblingHole =
        siblingHoles != null &&
        siblingHoles.some(hole =>
          polygonsOverlap(entry.poly, entry.bounds, hole.poly, hole.bounds, pairBoundaryEps(entry, hole)),
        );

      if (!overlapsSiblingHole) {
        omittedIndices.add(entry.index);
      }
    }
  }

  if (holesByOuter.size === 0 && omittedIndices.size === 0) {
    return paths;
  }

  const result: IRBezierPath[] = [];

  for (let i = 0; i < paths.length; i++) {
    if (omittedIndices.has(i)) {
      continue;
    }
    const holes = holesByOuter.get(i);

    result.push(holes != null ? bridgeOuterWithHoles(paths[i], holes.map(h => h.path)) : paths[i]);
  }

  return result;
}
