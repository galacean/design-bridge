import { IRFillRule, type IRBezierPath } from '@galacean/animation-ir';

const ZERO_TANGENT = { x: 0, y: 0 };

function evalCubicCoord(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;

  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function sampleClosedContourPolygon(path: IRBezierPath): Array<{ x: number; y: number }> {
  const count = path.points.length;
  const poly: Array<{ x: number; y: number }> = [];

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
      const p1x = p0.x + outT.x;
      const p1y = p0.y + outT.y;
      const p2x = p3.x + inT.x;
      const p2y = p3.y + inT.y;

      for (const t of [0.25, 0.5, 0.75] as const) {
        poly.push({
          x: evalCubicCoord(p0.x, p1x, p2x, p3.x, t),
          y: evalCubicCoord(p0.y, p1y, p2y, p3.y, t),
        });
      }
    }
  }

  return poly;
}

function computeSignedPolygonArea(poly: ReadonlyArray<{ x: number; y: number }>): number {
  let area = 0;

  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % poly.length];

    area += curr.x * next.y - next.x * curr.y;
  }

  return area / 2;
}

function isPointInsidePolygon(
  point: { x: number; y: number },
  poly: ReadonlyArray<{ x: number; y: number }>,
): boolean {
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

function isPointOnSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
  eps: number,
): boolean {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= eps * eps) {
    return Math.hypot(point.x - start.x, point.y - start.y) <= eps;
  }
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lenSq));
  const projX = start.x + t * dx;
  const projY = start.y + t * dy;

  return Math.hypot(point.x - projX, point.y - projY) <= eps;
}

function isPointOnPolygonBoundary(
  point: { x: number; y: number },
  poly: ReadonlyArray<{ x: number; y: number }>,
  eps: number,
): boolean {
  for (let i = 0; i < poly.length; i++) {
    if (isPointOnSegment(point, poly[i], poly[(i + 1) % poly.length], eps)) {
      return true;
    }
  }

  return false;
}

function segmentsProperlyIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
  eps: number,
): boolean {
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

function computePolygonBounds(poly: ReadonlyArray<{ x: number; y: number }>): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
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

function isContourInsidePolygon(
  innerPoly: ReadonlyArray<{ x: number; y: number }>,
  outerPoly: ReadonlyArray<{ x: number; y: number }>,
): boolean {
  const innerBounds = computePolygonBounds(innerPoly);
  const outerBounds = computePolygonBounds(outerPoly);

  if (
    innerBounds.minX < outerBounds.minX - CONTAINMENT_EPSILON ||
    innerBounds.maxX > outerBounds.maxX + CONTAINMENT_EPSILON ||
    innerBounds.minY < outerBounds.minY - CONTAINMENT_EPSILON ||
    innerBounds.maxY > outerBounds.maxY + CONTAINMENT_EPSILON
  ) {
    return false;
  }

  const n = innerPoly.length;
  let hasStrictInteriorPoint = false;

  for (let i = 0; i < n; i++) {
    const curr = innerPoly[i];
    const next = innerPoly[(i + 1) % n];

    if (!isPointOnPolygonBoundary(curr, outerPoly, CONTAINMENT_EPSILON) && !isPointInsidePolygon(curr, outerPoly)) {
      return false;
    }
    const mid = { x: (curr.x + next.x) * 0.5, y: (curr.y + next.y) * 0.5 };
    const midOnBoundary = isPointOnPolygonBoundary(mid, outerPoly, CONTAINMENT_EPSILON);

    if (!midOnBoundary) {
      if (!isPointInsidePolygon(mid, outerPoly)) {
        return false;
      }
      hasStrictInteriorPoint = true;
    }
  }

  if (!hasStrictInteriorPoint) {
    return false;
  }

  for (let i = 0; i < n; i++) {
    const a = innerPoly[i];
    const b = innerPoly[(i + 1) % n];

    for (let j = 0; j < outerPoly.length; j++) {
      if (segmentsProperlyIntersect(a, b, outerPoly[j], outerPoly[(j + 1) % outerPoly.length], CONTAINMENT_EPSILON)) {
        return false;
      }
    }
  }

  return true;
}

function bridgeOuterWithHoles(outer: IRBezierPath, holes: readonly IRBezierPath[]): IRBezierPath {
  const ordered = [outer, ...holes];
  const points: Array<{ x: number; y: number }> = [];
  const inTangents: Array<{ x: number; y: number }> = [];
  const outTangents: Array<{ x: number; y: number }> = [];
  const pushVertex = (
    point: { x: number; y: number },
    inT: { x: number; y: number },
    outT: { x: number; y: number },
  ): void => {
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
 * filled contour (while omitting redundant same-fill inner contours) so GE's odd/even triangulator
 * reproduces both `evenodd` and `nonzero` fill rules.
 */
export function bridgeCompoundCutoutPaths(
  paths: IRBezierPath[],
  fillRule: IRFillRule | undefined,
): IRBezierPath[] {
  if (paths.length <= 1) {
    return paths;
  }

  const closedMeta: Array<{
    index: number;
    path: IRBezierPath;
    poly: Array<{ x: number; y: number }>;
    area: number;
    absArea: number;
  }> = [];

  for (let index = 0; index < paths.length; index++) {
    const path = paths[index];

    if (!path.closed || path.points.length < 2) {
      continue;
    }
    const poly = sampleClosedContourPolygon(path);

    if (poly.length < 3) {
      continue;
    }
    const area = computeSignedPolygonArea(poly);
    const absArea = Math.abs(area);

    if (absArea > 1e-6) {
      closedMeta.push({ index, path, poly, area, absArea });
    }
  }

  if (closedMeta.length <= 1) {
    return paths;
  }

  const metaByIndex = new Map(closedMeta.map(entry => [entry.index, entry] as const));
  const parentOuterByIndex = new Map<number, number>();
  const isEvenOdd = fillRule === IRFillRule.EvenOdd;

  for (const candidate of closedMeta) {
    let bestOuter: (typeof closedMeta)[number] | undefined;

    for (const outer of closedMeta) {
      if (outer.index === candidate.index || outer.absArea <= candidate.absArea + 1e-6) {
        continue;
      }
      if (isContourInsidePolygon(candidate.poly, outer.poly)) {
        if (bestOuter == null || outer.absArea < bestOuter.absArea) {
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

  const holesByOuter = new Map<number, IRBezierPath[]>();
  const omittedIndices = new Set<number>();

  for (const entry of closedMeta) {
    const state = getState(entry.index);

    if (state.exteriorFilled && !state.interiorFilled) {
      let solidOwner = parentOuterByIndex.get(entry.index);

      while (solidOwner != null) {
        const ownerState = getState(solidOwner);

        if (!ownerState.exteriorFilled && ownerState.interiorFilled) {
          break;
        }
        solidOwner = parentOuterByIndex.get(solidOwner);
      }

      if (solidOwner != null) {
        const list = holesByOuter.get(solidOwner) ?? [];

        list.push(paths[entry.index]);
        holesByOuter.set(solidOwner, list);
        omittedIndices.add(entry.index);
      }
    } else if (state.exteriorFilled === state.interiorFilled && parentOuterByIndex.has(entry.index)) {
      omittedIndices.add(entry.index);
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

    result.push(holes != null ? bridgeOuterWithHoles(paths[i], holes) : paths[i]);
  }

  return result;
}
