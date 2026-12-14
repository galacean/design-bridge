import type { IRComposition } from '../schema/scene.js';
import type { IRVec2, IRVec3 } from '../schema/value-types.js';

const DEFAULT_PERSPECTIVE_HALF_FOV_RAD = Math.PI / 6;
const DEFAULT_PERSPECTIVE_NEAR_RATIO = 1 / 80;

/** Resolved 3D camera projection parameters in right-handed pixel 3D space. */
export interface ResolvedIRPerspective {
  distance: number;
  vanishingPoint: IRVec2;
  near: number;
  orthographic: boolean;
}

/** Default focal distance in pixels for a 60-degree horizontal field of view. */
export function getDefaultIRPerspectiveDistance(width: number): number {
  return width / (2 * Math.tan(DEFAULT_PERSPECTIVE_HALF_FOV_RAD));
}

/** Default near-plane offset in pixels (`distance / 80`, scale-invariant across canvas widths). */
export function getDefaultIRPerspectiveNear(distance: number): number {
  return distance * DEFAULT_PERSPECTIVE_NEAR_RATIO;
}

/** Materialize a Composition's effective 3D projection parameters using the canonical IR defaults. */
export function resolveIRPerspective(
  composition: Pick<IRComposition, 'width' | 'height' | 'perspective'>,
): ResolvedIRPerspective {
  const { width, height, perspective } = composition;
  const distance = perspective?.distance ?? getDefaultIRPerspectiveDistance(width);
  const vanishingPoint: IRVec2 = perspective?.vanishingPoint != null
    ? [perspective.vanishingPoint[0], perspective.vanishingPoint[1]]
    : [width / 2, height / 2];
  const orthographic = perspective?.orthographic === true;
  const near = perspective?.near ?? getDefaultIRPerspectiveNear(distance);

  return { distance, vanishingPoint, near, orthographic };
}

/**
 * Project a right-handed pixel 3D point onto the 2D Composition canvas.
 * Returns `undefined` when perspective mode culls a point behind the near plane (`z < -distance + near`).
 */
export function projectIRPoint(point: Readonly<IRVec3>, perspective: ResolvedIRPerspective): IRVec2 | undefined {
  if (perspective.orthographic) {
    return [point[0], point[1]];
  }
  const depth = perspective.distance + point[2];

  if (!(point[2] >= -perspective.distance + perspective.near) || !(depth > 0)) {
    return undefined;
  }

  const scale = perspective.distance / depth;
  const [cx, cy] = perspective.vanishingPoint;

  return [
    cx + (point[0] - cx) * scale,
    cy + (point[1] - cy) * scale,
  ];
}
