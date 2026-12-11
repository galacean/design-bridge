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
 * bridge each odd-depth hole into its immediate even-depth enclosing contour so GE's odd/even
 * triangulator cuts out the hole.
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

  const parentOuterByIndex = new Map<number, number>();
  const isEvenOdd = fillRule === IRFillRule.EvenOdd;

  for (const candidate of closedMeta) {
    const samplePt = candidate.poly[0];
    let bestOuter: (typeof closedMeta)[number] | undefined;

    for (const outer of closedMeta) {
      if (outer.index === candidate.index || outer.absArea <= candidate.absArea + 1e-6) {
        continue;
      }
      if (!isEvenOdd && Math.sign(outer.area) === Math.sign(candidate.area)) {
        continue;
      }
      if (isPointInsidePolygon(samplePt, outer.poly)) {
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

  const depthByIndex = new Map<number, number>();
  const getDepth = (index: number): number => {
    const cached = depthByIndex.get(index);

    if (cached != null) {
      return cached;
    }
    const parent = parentOuterByIndex.get(index);
    const depth = parent == null ? 0 : getDepth(parent) + 1;

    depthByIndex.set(index, depth);

    return depth;
  };

  const holesByOuter = new Map<number, IRBezierPath[]>();
  const bridgedHoleIndices = new Set<number>();

  for (const [contourIndex, outerIndex] of parentOuterByIndex.entries()) {
    // Odd-depth contours are holes carved out of their immediate even-depth enclosing contour.
    if (getDepth(contourIndex) % 2 !== 1) {
      continue;
    }
    const list = holesByOuter.get(outerIndex) ?? [];

    list.push(paths[contourIndex]);
    holesByOuter.set(outerIndex, list);
    bridgedHoleIndices.add(contourIndex);
  }

  if (holesByOuter.size === 0) {
    return paths;
  }

  const result: IRBezierPath[] = [];

  for (let i = 0; i < paths.length; i++) {
    if (bridgedHoleIndices.has(i)) {
      continue;
    }
    const holes = holesByOuter.get(i);

    result.push(holes != null ? bridgeOuterWithHoles(paths[i], holes) : paths[i]);
  }

  return result;
}
