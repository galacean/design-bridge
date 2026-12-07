import type { IRShape } from '@galacean/animation-ir';
import type { Text } from '@lottie-animation-community/lottie-types';
import { isRecord } from '../../common/json-normalization';
import {
  bakeLottieTextDataGlyphShapes,
  hasUnbakedLottieTextModifiers,
} from '../../common/lottie-glyph-outlines';
import type { LottieFont, LottieVisualLayer } from '../../conversion';

/**
 * Converts a Lottie `ty: 5` embedded-glyph layer into `IRShape[]` when IR can completely carry its
 * visual and animation semantics (no `t.a` range animators, `t.p` mask paths, or `t.d.x` expressions).
 */
export function convertLottieTextGlyphs(
  layer: LottieVisualLayer,
  fonts: LottieFont[],
  chars: Text.CharacterData[],
): IRShape[] | undefined {
  if (layer.ty !== 5 || !isRecord(layer.t) || hasUnbakedLottieTextModifiers(layer.t)) {
    return undefined;
  }

  return bakeLottieTextDataGlyphShapes(layer.t, fonts, chars);
}
