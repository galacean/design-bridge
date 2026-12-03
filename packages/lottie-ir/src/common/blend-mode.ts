import { IRBlendMode } from '@galacean/animation-ir';
import type { BlendMode } from '@lottie-animation-community/lottie-types';

const IR_BLEND_MODE_BY_LOTTIE: Readonly<Record<number, IRBlendMode>> = {
  1: IRBlendMode.Multiply,
  2: IRBlendMode.Screen,
  3: IRBlendMode.Overlay,
  4: IRBlendMode.Darken,
  5: IRBlendMode.Lighten,
  6: IRBlendMode.ColorDodge,
  7: IRBlendMode.ColorBurn,
  8: IRBlendMode.HardLight,
  9: IRBlendMode.SoftLight,
  10: IRBlendMode.Difference,
  11: IRBlendMode.Exclusion,
  12: IRBlendMode.Hue,
  13: IRBlendMode.Saturation,
  14: IRBlendMode.Color,
  15: IRBlendMode.Luminosity,
  16: IRBlendMode.Add,
};

const LOTTIE_BLEND_MODE_BY_IR: Readonly<Record<IRBlendMode, BlendMode.Value>> = {
  [IRBlendMode.Normal]: 0,
  [IRBlendMode.Multiply]: 1,
  [IRBlendMode.Screen]: 2,
  [IRBlendMode.Overlay]: 3,
  [IRBlendMode.Darken]: 4,
  [IRBlendMode.Lighten]: 5,
  [IRBlendMode.ColorDodge]: 6,
  [IRBlendMode.ColorBurn]: 7,
  [IRBlendMode.HardLight]: 8,
  [IRBlendMode.SoftLight]: 9,
  [IRBlendMode.Difference]: 10,
  [IRBlendMode.Exclusion]: 11,
  [IRBlendMode.Hue]: 12,
  [IRBlendMode.Saturation]: 13,
  [IRBlendMode.Color]: 14,
  [IRBlendMode.Luminosity]: 15,
  [IRBlendMode.Add]: 16,
};

/** Maps Lottie `bm` values; normal mode (`0`) and unsupported values return `undefined`. */
export function mapLottieBlendModeToIR(bm: unknown): IRBlendMode | undefined {
  if (typeof bm !== 'number' || !Number.isFinite(bm)) {
    return undefined;
  }

  return IR_BLEND_MODE_BY_LOTTIE[bm];
}

/** Maps IR `blendMode` to Lottie `bm`; normal or omitted blend mode returns `0`. */
export function mapIRBlendModeToLottie(blendMode: IRBlendMode | undefined): BlendMode.Value {
  if (blendMode == null) {
    return 0;
  }

  return LOTTIE_BLEND_MODE_BY_IR[blendMode] ?? 0;
}
