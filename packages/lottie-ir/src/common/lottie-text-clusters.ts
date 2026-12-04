/** Devanagari combining marks merged into the preceding character by `lottie-web` `FontManager.isCombinedCharacter`. */
const LOTTIE_WEB_COMBINED_CHAR_CODES = new Set<number>([
  2304, 2305, 2306, 2307, 2362, 2363, 2364, 2366, 2367, 2368, 2369,
  2370, 2371, 2372, 2373, 2374, 2375, 2376, 2377, 2378, 2379, 2380,
  2381, 2382, 2383, 2387, 2388, 2389, 2390, 2391, 2402, 2403,
]);

const BLACK_FLAG_CODE_POINT = 127988;
const CANCEL_TAG_CODE_POINT = 917631;
const A_TAG_CODE_POINT = 917601;
const Z_TAG_CODE_POINT = 917626;
const VARIATION_SELECTOR_16_CODE_POINT = 65039;
const ZERO_WIDTH_JOINER_CODE_POINT = 8205;
const REGIONAL_CHARACTER_A_CODE_POINT = 127462;
const REGIONAL_CHARACTER_Z_CODE_POINT = 127487;

interface NormalizedClusterSpan {
  start: number;
  end: number;
  isNewline: boolean;
}

function readSurrogateCodePoint(text: string, offset: number): number {
  if (offset + 1 >= text.length) {
    return 0;
  }
  const first = text.charCodeAt(offset);

  if (first >= 0xD800 && first <= 0xDBFF) {
    const second = text.charCodeAt(offset + 1);

    if (second >= 0xDC00 && second <= 0xDFFF) {
      return (first - 0xD800) * 0x400 + second - 0xDC00 + 0x10000;
    }
  }

  return 0;
}

function isSkinToneModifierPair(firstCode: number, secondCode: number): boolean {
  return firstCode === 0xD83C && secondCode >= 0xDFFB && secondCode <= 0xDFFF;
}

function isRegionalIndicatorAt(text: string, offset: number): boolean {
  const cp = readSurrogateCodePoint(text, offset);

  return cp >= REGIONAL_CHARACTER_A_CODE_POINT && cp <= REGIONAL_CHARACTER_Z_CODE_POINT;
}

function isFlagEmojiPairAt(text: string, offset: number): boolean {
  return isRegionalIndicatorAt(text, offset) && isRegionalIndicatorAt(text, offset + 2);
}

function isRegionalTagFlagAt(text: string, offset: number): boolean {
  if (offset + 14 > text.length || readSurrogateCodePoint(text, offset) !== BLACK_FLAG_CODE_POINT) {
    return false;
  }
  let cursor = offset + 2;

  for (let count = 0; count < 5; count++) {
    const tagCodePoint = readSurrogateCodePoint(text, cursor);

    if (tagCodePoint < A_TAG_CODE_POINT || tagCodePoint > Z_TAG_CODE_POINT) {
      return false;
    }
    cursor += 2;
  }

  return readSurrogateCodePoint(text, cursor) === CANCEL_TAG_CODE_POINT;
}

function normalizeLottieLineEndings(rawText: string): {
  normalizedText: string;
  normOffsetByRawUnit: number[];
} {
  let normalizedText = '';
  const normOffsetByRawUnit = new Array<number>(rawText.length + 1);

  for (let rawIndex = 0; rawIndex < rawText.length; rawIndex++) {
    normOffsetByRawUnit[rawIndex] = normalizedText.length;
    const code = rawText.charCodeAt(rawIndex);

    if (code === 13 && rawIndex + 1 < rawText.length && rawText.charCodeAt(rawIndex + 1) === 10) {
      normalizedText += '\r';
      rawIndex += 1;
      normOffsetByRawUnit[rawIndex] = normalizedText.length;
    } else if (code === 10) {
      normalizedText += '\r';
    } else {
      normalizedText += rawText.charAt(rawIndex);
    }
  }
  normOffsetByRawUnit[rawText.length] = normalizedText.length;

  return { normalizedText, normOffsetByRawUnit };
}

function collectNormalizedClusterSpans(normalizedText: string): NormalizedClusterSpan[] {
  const clusters: NormalizedClusterSpan[] = [];
  let shouldCombineNext = false;
  let index = 0;

  while (index < normalizedText.length) {
    let shouldCombine = shouldCombineNext;

    shouldCombineNext = false;
    const charCode = normalizedText.charCodeAt(index);
    let stepLen = 1;

    if (LOTTIE_WEB_COMBINED_CHAR_CODES.has(charCode)) {
      shouldCombine = true;
    } else if (charCode >= 0xD800 && charCode <= 0xDBFF) {
      if (isRegionalTagFlagAt(normalizedText, index)) {
        stepLen = 14;
      } else if (index + 1 < normalizedText.length) {
        const secondCode = normalizedText.charCodeAt(index + 1);

        if (secondCode >= 0xDC00 && secondCode <= 0xDFFF) {
          if (isSkinToneModifierPair(charCode, secondCode)) {
            stepLen = 2;
            shouldCombine = true;
          } else if (isFlagEmojiPairAt(normalizedText, index)) {
            stepLen = 4;
          } else {
            stepLen = 2;
          }
        }
      }
    } else if (charCode > 0xDBFF) {
      if (charCode === VARIATION_SELECTOR_16_CODE_POINT) {
        shouldCombine = true;
      }
    } else if (charCode === ZERO_WIDTH_JOINER_CODE_POINT) {
      shouldCombine = true;
      shouldCombineNext = true;
    }

    if (shouldCombine && clusters.length > 0) {
      clusters[clusters.length - 1].end = index + stepLen;
    } else {
      clusters.push({
        start: index,
        end: index + stepLen,
        isNewline: charCode === 13 || charCode === 3,
      });
    }
    index += stepLen;
  }

  return clusters;
}

/**
 * Splits text into character clusters matching `lottie-web` `TextProperty.prototype.buildFinalText`,
 * normalizing `\r\n` and `\n` to `\r`.
 */
export function splitLottieFinalText(rawText: string): string[] {
  const { normalizedText } = normalizeLottieLineEndings(rawText);

  return collectNormalizedClusterSpans(normalizedText).map(span =>
    (span.isNewline ? '\r' : normalizedText.slice(span.start, span.end)));
}

/**
 * Maps UTF-16 code-unit offsets `[0..rawText.length]` to `lottie-web` text range selector indices:
 * - `excludeSpaces: false` (default) matches `based: 1` (`Characters`), counting non-newline clusters;
 * - `excludeSpaces: true` matches `based: 2` (`Characters Excluding Spaces`), skipping ASCII `' '` as well
 *   as line breaks so indices remain invariant when `lottie-web` replaces spaces with `\r` during box wrapping.
 */
export function buildLottieCharIndexMap(
  rawText: string,
  options?: { excludeSpaces?: boolean },
): number[] {
  const excludeSpaces = options?.excludeSpaces === true;
  const { normalizedText, normOffsetByRawUnit } = normalizeLottieLineEndings(rawText);
  const clusters = collectNormalizedClusterSpans(normalizedText);
  const charIndexByNormOffset = new Array<number>(normalizedText.length + 1);
  let charIndex = 0;

  for (const cluster of clusters) {
    for (let offset = cluster.start; offset < cluster.end; offset++) {
      charIndexByNormOffset[offset] = charIndex;
    }
    const isSpace = cluster.end - cluster.start === 1 && normalizedText.charCodeAt(cluster.start) === 32;

    if (!cluster.isNewline && !(excludeSpaces && isSpace)) {
      charIndex += 1;
    }
  }
  charIndexByNormOffset[normalizedText.length] = charIndex;

  return normOffsetByRawUnit.map(normOffset => charIndexByNormOffset[normOffset] ?? charIndex);
}
