import type { IRComposition, IRLayer, IRPerspective } from '@galacean/animation-ir';
import {
  getDefaultIRPerspectiveDistance, getDefaultIRPerspectiveNear, resolveIRPerspective,
} from '@galacean/animation-ir/adapter';
import { CameraClipMode, type CameraOptions } from '@galacean/effects-specification';
import {
  DEFAULT_CAMERA_FAR, DEFAULT_CAMERA_FOV, DEFAULT_CAMERA_NEAR, DEFAULT_CAMERA_Z,
  DEFAULT_CLIP_MODE, get2dTo3dRatio, normalizeZero,
} from './coordinate-mapping';
import { estimateMaxCompositionPositiveDepthPx } from './spatial-analysis';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const CAMERA_EPSILON = 1e-6;

export interface GECameraMappingResult {
  ratio: number;
  cameraOffset: [number, number];
  validFrustum: boolean;
  perspective?: IRPerspective;
  approximationMessage?: string;
}

export interface IRCameraExportResult {
  ratio: number;
  cameraOffset: [number, number];
  camera: CameraOptions & Record<string, unknown>;
  diagnostics: Array<{ code: string; pathSuffix: string; message: string }>;
}

function readFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readVec3Tuple(value: unknown, fallback: readonly [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) {
    return [fallback[0], fallback[1], fallback[2]];
  }

  return [
    readFiniteNumber(value[0], fallback[0]),
    readFiniteNumber(value[1], fallback[1]),
    readFiniteNumber(value[2], fallback[2]),
  ];
}

/** Normalize a static GE composition camera into an isotropic pixel-to-world ratio and optional IRPerspective. */
export function resolveGECameraMapping(
  camera: Record<string, unknown> | undefined,
  width: number,
  height: number,
): GECameraMappingResult {
  if (camera == null) {
    return { ratio: get2dTo3dRatio(width, height), cameraOffset: [0, 0], validFrustum: true };
  }

  const rawFov = readFiniteNumber(camera['fov'], DEFAULT_CAMERA_FOV);
  const rawNear = readFiniteNumber(camera['near'], DEFAULT_CAMERA_NEAR);
  const clipMode = camera['clipMode'] === CameraClipMode.landscape
    ? CameraClipMode.landscape
    : CameraClipMode.portrait;
  const position = readVec3Tuple(camera['position'], [0, 0, DEFAULT_CAMERA_Z]);
  const rotation = readVec3Tuple(camera['rotation'], [0, 0, 0]);
  const hasCameraRotation = rotation.some(angle => Math.abs(angle) > CAMERA_EPSILON);
  const validFrustum = rawFov > 0 && rawFov < 180 && position[2] > 0 && rawNear > 0 && rawNear < position[2];

  if (!validFrustum) {
    return {
      ratio: get2dTo3dRatio(width, height),
      cameraOffset: [0, 0],
      validFrustum: false,
      approximationMessage: 'Source GE camera has an invalid perspective frustum; default 2D camera mapping was used.',
    };
  }

  const isDefaultGeometry =
    Math.abs(rawFov - DEFAULT_CAMERA_FOV) <= CAMERA_EPSILON &&
    clipMode === DEFAULT_CLIP_MODE &&
    Math.abs(position[2] - DEFAULT_CAMERA_Z) <= CAMERA_EPSILON;
  const anchorSpan = clipMode === CameraClipMode.landscape ? height : width;
  const ratio = isDefaultGeometry
    ? get2dTo3dRatio(width, height)
    : (2 * position[2] * Math.tan((rawFov / 2) * DEG_TO_RAD)) / anchorSpan;
  const distance = isDefaultGeometry ? getDefaultIRPerspectiveDistance(width) : position[2] / ratio;
  const near = (rawNear / position[2]) * distance;
  const isDefaultNear = Math.abs(near - getDefaultIRPerspectiveNear(distance)) <= 1e-3;
  const perspective: IRPerspective | undefined = isDefaultGeometry && isDefaultNear
    ? undefined
    : {
        ...(!isDefaultGeometry && { distance }),
        ...(!isDefaultNear && { near }),
      };

  return {
    ratio,
    cameraOffset: [normalizeZero(position[0]), normalizeZero(position[1])],
    validFrustum: true,
    ...(perspective != null && { perspective }),
    ...(hasCameraRotation && {
      approximationMessage: 'Source GE camera rotation cannot be represented in IRPerspective and was ignored in IR.',
    }),
  };
}

export function perspectivesMatch(
  left: IRPerspective | undefined,
  right: IRPerspective | undefined,
  width: number,
  height: number,
): boolean {
  const leftResolved = resolveIRPerspective({ width, height, perspective: left });
  const rightResolved = resolveIRPerspective({ width, height, perspective: right });

  return leftResolved.orthographic === rightResolved.orthographic &&
    Math.abs(leftResolved.distance - rightResolved.distance) <= 1e-3 &&
    Math.abs(leftResolved.near - rightResolved.near) <= 1e-3 &&
    Math.abs(leftResolved.vanishingPoint[0] - rightResolved.vanishingPoint[0]) <= 1e-3 &&
    Math.abs(leftResolved.vanishingPoint[1] - rightResolved.vanishingPoint[1]) <= 1e-3;
}

/** Resolve the GE camera and pixel-to-world ratio for an IR Composition export. */
export function resolveIRCameraExport(
  composition: Pick<IRComposition, 'width' | 'height' | 'perspective'> & {
    readonly id?: string;
    readonly frameRate?: number;
    readonly layers?: readonly IRLayer[];
  },
  preservedCamera?: Record<string, unknown>,
  compositionById?: ReadonlyMap<string, IRComposition>,
): IRCameraExportResult {
  const { width, height, perspective } = composition;
  const maxDepthPx = estimateMaxCompositionPositiveDepthPx(composition, compositionById);
  const diagnostics: Array<{ code: string; pathSuffix: string; message: string }> = [];

  if (perspective?.orthographic === true) {
    diagnostics.push({
      code: 'GE_PERSPECTIVE_ORTHOGRAPHIC_UNSUPPORTED',
      pathSuffix: 'perspective.orthographic',
      message: 'GE Composition camera is perspective-only; orthographic projection was approximated.',
    });
  }
  if (
    perspective?.vanishingPoint != null &&
    (Math.abs(perspective.vanishingPoint[0] - width / 2) > CAMERA_EPSILON ||
      Math.abs(perspective.vanishingPoint[1] - height / 2) > CAMERA_EPSILON)
  ) {
    diagnostics.push({
      code: 'GE_PERSPECTIVE_VANISHING_POINT_UNSUPPORTED',
      pathSuffix: 'perspective.vanishingPoint',
      message: 'GE Composition camera uses a centered principal point; custom vanishingPoint was approximated.',
    });
  }

  if (preservedCamera != null) {
    const imported = resolveGECameraMapping(preservedCamera, width, height);

    if (imported.validFrustum && perspectivesMatch(perspective, imported.perspective, width, height)) {
      const cameraZ = readVec3Tuple(preservedCamera['position'], [0, 0, DEFAULT_CAMERA_Z])[2];
      const preservedFar = readFiniteNumber(preservedCamera['far'], DEFAULT_CAMERA_FAR);

      if (maxDepthPx > 0 && cameraZ + maxDepthPx * imported.ratio >= preservedFar) {
        diagnostics.push({
          code: 'GE_CAMERA_FAR_CLIPPING',
          pathSuffix: 'layers',
          message: `Layer 3D depth exceeds preserved GE camera far plane (${preservedFar}) and may be clipped.`,
        });
      }

      return {
        ratio: imported.ratio,
        cameraOffset: imported.cameraOffset,
        camera: {
          fov: DEFAULT_CAMERA_FOV,
          far: DEFAULT_CAMERA_FAR,
          near: DEFAULT_CAMERA_NEAR,
          clipMode: DEFAULT_CLIP_MODE,
          position: [0, 0, DEFAULT_CAMERA_Z],
          rotation: [0, 0, 0],
          ...preservedCamera,
        },
        diagnostics,
      };
    }
  }

  const defaultDistance = getDefaultIRPerspectiveDistance(width);

  if (perspective?.distance == null) {
    const near = perspective?.near == null
      ? DEFAULT_CAMERA_NEAR
      : Math.min(DEFAULT_CAMERA_Z * 0.99, Math.max(1e-4, (perspective.near / defaultDistance) * DEFAULT_CAMERA_Z));
    const ratio = get2dTo3dRatio(width, height);
    const far = Math.max(DEFAULT_CAMERA_FAR, Math.ceil((DEFAULT_CAMERA_Z + maxDepthPx * ratio) * 1.25));

    return {
      ratio,
      cameraOffset: [0, 0],
      camera: {
        fov: DEFAULT_CAMERA_FOV,
        far,
        near,
        clipMode: DEFAULT_CLIP_MODE,
        position: [0, 0, DEFAULT_CAMERA_Z],
        rotation: [0, 0, 0],
      },
      diagnostics,
    };
  }

  const distance = perspective.distance;
  const ratio = DEFAULT_CAMERA_Z / distance;
  const fov = 2 * Math.atan(width / (2 * distance)) * RAD_TO_DEG;
  const near = perspective.near == null
    ? DEFAULT_CAMERA_NEAR
    : Math.min(DEFAULT_CAMERA_Z * 0.99, Math.max(1e-4, perspective.near * ratio));
  const far = Math.max(DEFAULT_CAMERA_FAR, Math.ceil((DEFAULT_CAMERA_Z + maxDepthPx * ratio) * 1.25));

  return {
    ratio,
    cameraOffset: [0, 0],
    camera: {
      fov,
      far,
      near,
      clipMode: DEFAULT_CLIP_MODE,
      position: [0, 0, DEFAULT_CAMERA_Z],
      rotation: [0, 0, 0],
    },
    diagnostics,
  };
}
