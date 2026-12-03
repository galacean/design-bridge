import { IRBlendMode } from '@galacean/animation-ir';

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

/** Maps Lottie `bm` values; normal mode (`0`) and unsupported values return `undefined`. */
export function mapLottieBlendModeToIR(bm: unknown): IRBlendMode | undefined {
  if (typeof bm !== 'number' || !Number.isFinite(bm)) {
    return undefined;
  }

  return IR_BLEND_MODE_BY_LOTTIE[bm];
}
