import { IRMaskMode, type IRMask } from '@galacean/animation-ir';
import type { Helpers } from '@lottie-animation-community/lottie-types';
import { roundLottieNumber } from './convert-ir-keyframe';

export interface MaskCoordinateTransform {
  originX: number;
  originY: number;
  scaleX: number;
  scaleY: number;
}

const IDENTITY_MASK_TRANSFORM: MaskCoordinateTransform = {
  originX: 0,
  originY: 0,
  scaleX: 1,
  scaleY: 1,
};

function mapIRMaskModeToLottie(mode: IRMaskMode): Helpers.Mask['mode'] {
  switch (mode) {
    case IRMaskMode.Add:
      return 'a';
    case IRMaskMode.Subtract:
      return 's';
    case IRMaskMode.Intersect:
      return 'i';
  }
}

/** Converts validated closed `IRMask` entries into Lottie `masksProperties`. */
export function convertIRMasksToLottie(
  masks: readonly IRMask[],
  coordinateTransform: MaskCoordinateTransform = IDENTITY_MASK_TRANSFORM,
): Helpers.Mask[] {
  const { originX, originY, scaleX, scaleY } = coordinateTransform;
  const safeScaleX = Math.abs(scaleX) > 1e-8 ? scaleX : 1;
  const safeScaleY = Math.abs(scaleY) > 1e-8 ? scaleY : 1;
  const converted: Helpers.Mask[] = [];

  for (const mask of masks) {
    const { points, inTangents, outTangents } = mask.path;

    if (points.length === 0) {
      continue;
    }

    const vertices: [number, number][] = [];
    const relativeIn: [number, number][] = [];
    const relativeOut: [number, number][] = [];

    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      const inTangent = inTangents[index] ?? { x: 0, y: 0 };
      const outTangent = outTangents[index] ?? { x: 0, y: 0 };

      vertices.push([
        roundLottieNumber((point.x - originX) / safeScaleX),
        roundLottieNumber((point.y - originY) / safeScaleY),
      ]);
      relativeIn.push([
        roundLottieNumber(inTangent.x / safeScaleX),
        roundLottieNumber(inTangent.y / safeScaleY),
      ]);
      relativeOut.push([
        roundLottieNumber(outTangent.x / safeScaleX),
        roundLottieNumber(outTangent.y / safeScaleY),
      ]);
    }

    converted.push({
      inv: mask.inverted === true,
      mode: mapIRMaskModeToLottie(mask.mode),
      pt: {
        a: 0,
        k: {
          c: true,
          v: vertices,
          i: relativeIn,
          o: relativeOut,
        },
      },
      o: { a: 0, k: 100 },
      x: { a: 0, k: 0 },
    });
  }

  return converted;
}
