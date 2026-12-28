import type { IRAnimatedProperty } from '@galacean/animation-ir';
import { CameraClipMode } from '@galacean/effects-specification';

/** Default camera Z position for 2D GE scenes. */
export const DEFAULT_CAMERA_Z = 8;
/** Default camera field of view for 2D GE scenes. */
export const DEFAULT_CAMERA_FOV = 60;
/** Default camera near clipping distance for 2D GE scenes. */
export const DEFAULT_CAMERA_NEAR = 0.1;
/** Default camera far clipping distance for 2D GE scenes. */
export const DEFAULT_CAMERA_FAR = 40;
/** Default camera clipping mode for 2D GE scenes. */
export const DEFAULT_CLIP_MODE = CameraClipMode.portrait;

/** GE 3.7 text layout converts glyph pixels to world units before applying item scale. */
export const TEXT_WORLD_UNITS_PER_PIXEL = 0.0123;

const DEG_TO_RAD = Math.PI / 180;

export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Calculate the pixel-to-world scale for a canvas using the default GE 2D camera.
 *
 * @param width - Canvas width in pixels.
 * @param height - Canvas height in pixels.
 * @returns GE world units per canvas pixel.
 */
export function get2dTo3dRatio(width: number, height: number): number {
  let ratio = (2 / height) * DEFAULT_CAMERA_Z * Math.tan((DEFAULT_CAMERA_FOV / 2) * DEG_TO_RAD) + 1e-6;

  if (DEFAULT_CLIP_MODE === CameraClipMode.portrait) {
    ratio *= height / width;
  }

  return ratio;
}

/**
 * Convert a right-handed IR pixel 3D point (+X right, +Y down, +Z into screen)
 * to GE world space (+X right, +Y up, +Z out of screen).
 */
export function convert2dTo3dPoint(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  ratio = get2dTo3dRatio(width, height),
  cameraOffset: readonly [number, number] = [0, 0],
): [number, number, number] {
  return [
    normalizeZero((x - width / 2) * ratio + cameraOffset[0]),
    normalizeZero((height / 2 - y) * ratio + cameraOffset[1]),
    normalizeZero(-z * ratio),
  ];
}

/**
 * Convert a GE world-space point (+X right, +Y up, +Z out of screen)
 * to right-handed IR pixel 3D space (+X right, +Y down, +Z into screen).
 */
export function convert3dTo2dPoint(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  ratio = get2dTo3dRatio(width, height),
  cameraOffset: readonly [number, number] = [0, 0],
): [number, number, number] {
  return [
    normalizeZero((x - cameraOffset[0]) / ratio + width / 2),
    normalizeZero(height / 2 - (y - cameraOffset[1]) / ratio),
    normalizeZero(-z / ratio),
  ];
}

/** Negate an IR scalar property (`rx = -gx` under the GE <-> IR 180-degree X-axis basis change). */
export function negateIRScalarProperty(
  property: IRAnimatedProperty<number> | undefined,
): IRAnimatedProperty<number> | undefined {
  if (property == null) {
    return undefined;
  }
  if (property.type === 'static') {
    return { type: 'static', value: normalizeZero(-property.value) };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(keyframe => ({
      ...keyframe,
      value: normalizeZero(-keyframe.value),
      ...(keyframe.endValue != null && { endValue: normalizeZero(-keyframe.endValue) }),
    })),
  };
}
