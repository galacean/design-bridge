import type {
  IRLocalBounds, IRTextContent, IRTextLayer, IRTextStyleRange,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { Helpers, Text, TextType } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import { buildLottieCharIndexMap } from '../../common/lottie-text-clusters';
import { acquireLottieFontRef } from '../generator/build-lottie-fonts';
import type { LottieFontPool } from '../types';
import { clampUnit, roundLottieNumber } from './convert-ir-keyframe';

export interface ConvertIRTextOptions {
  layer: IRTextLayer;
  fontPool: LottieFontPool;
  layerPath: string;
  diagnostics: ConversionDiagnostic[];
}

export interface ConvertedIRTextResult {
  textData: Text.Data;
  boundsOriginOffset: [number, number];
  opacityMultiplier: number;
}

/**
 * Strongly-typed Lottie `Text.Document` where `fc` may be omitted only for hollow stroked text
 * (`lottie-web` sets `fill="rgba(0,0,0,0)"` when `fc` is absent).
 */
type ExportedLottieTextDocument = Omit<Text.Document, 'fc'> & {
  fc?: Helpers.ColorRgba;
};

/** Converts normalized `IRTextLayer` content and layout bounds into Lottie `Text.Data` (`t`). */
export function convertIRTextLayerContent(options: ConvertIRTextOptions): ConvertedIRTextResult {
  const { layer, fontPool, layerPath, diagnostics } = options;
  const { content } = layer;
  const contentPath = `${layerPath}.content`;
  const fontEntry = acquireLottieFontRef(content.fontAssetId, fontPool);
  const normalizedText = content.text.replace(/\r\n/g, '\r').replace(/\n/g, '\r');
  const explicitLines = normalizedText.split('\r');
  const sizeMode = content.sizeMode ?? 'auto-width';
  const wrap = content.wrap === true && (sizeMode === 'fixed' || sizeMode === 'auto-height');
  const bounds = layer.localBounds;
  const hasBoxTextLayout = wrap && bounds != null && bounds.width > 0;
  const selectorBasedOn: 1 | 2 = hasBoxTextLayout ? 2 : 1;
  const charIndexByCodeUnit = buildLottieCharIndexMap(content.text, { excludeSpaces: hasBoxTextLayout });

  if (content.decoration != null && content.decoration !== 'none') {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-text-feature',
      path: `${contentPath}.decoration`,
      sourceId: layer.id,
      feature: `text-decoration:${content.decoration}`,
      message:
        `Text layer '${layer.name ?? layer.id}' uses '${content.decoration}' decoration, ` +
        'which Lottie text documents do not support.',
    }));
  }

  if (content.paragraphSpacing != null && content.paragraphSpacing > 1e-6) {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'text-layout-approximated',
      path: `${contentPath}.paragraphSpacing`,
      sourceId: layer.id,
      feature: 'paragraphSpacing',
      message:
        `Text layer '${layer.name ?? layer.id}' specifies paragraphSpacing (${roundLottieNumber(content.paragraphSpacing)}), ` +
        'which Lottie text layout approximates with uniform lineHeight.',
    }));
  }

  const overflow = content.overflow ?? 'visible';

  if (overflow !== 'visible') {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'text-layout-approximated',
      path: `${contentPath}.overflow`,
      sourceId: layer.id,
      feature: `overflow:${overflow}`,
      message:
        `Text layer '${layer.name ?? layer.id}' uses overflow='${overflow}', ` +
        'which Lottie text layers do not enforce natively.',
    }));
  }

  const ranges = content.styleRanges ?? [];
  const strokeConfig = content.stroke;
  const hasVisibleStroke = strokeConfig != null &&
    strokeConfig.width > 1e-6 &&
    strokeConfig.color[3] > 1e-6;
  const fillAlpha = clampUnit(content.color[3]);
  const strokeAlpha = hasVisibleStroke ? clampUnit(strokeConfig.color[3]) : fillAlpha;
  const hasPerRangeAlphaOverride = hasStyleRangeAlphaOverride(content, ranges, charIndexByCodeUnit);
  let opacityMultiplier = 1;
  let reportedRangeIndependentAlpha = false;

  if (!hasPerRangeAlphaOverride) {
    if (fillAlpha <= 1e-6) {
      if (hasVisibleStroke && strokeAlpha < 1 - 1e-6) {
        opacityMultiplier = strokeAlpha;
        diagnostics.push(createIRToLottieDiagnostic({
          code: 'text-alpha-approximated',
          path: `${contentPath}.stroke.color`,
          sourceId: layer.id,
          feature: 'text-stroke-alpha',
          message:
            `Text layer '${layer.name ?? layer.id}' stroke alpha ` +
            `(${roundLottieNumber(strokeAlpha)}) was folded into layer opacity.`,
        }));
      }
    } else if (fillAlpha < 1 - 1e-6) {
      if (!hasVisibleStroke || Math.abs(fillAlpha - strokeAlpha) <= 1e-4) {
        opacityMultiplier = fillAlpha;
        diagnostics.push(createIRToLottieDiagnostic({
          code: 'text-alpha-approximated',
          path: `${contentPath}.color`,
          sourceId: layer.id,
          feature: 'text-fill-alpha',
          message:
            `Text layer '${layer.name ?? layer.id}' fill alpha ` +
            `(${roundLottieNumber(fillAlpha)}) was folded into layer opacity.`,
        }));
      } else {
        diagnostics.push(createIRToLottieDiagnostic({
          code: 'text-alpha-approximated',
          path: `${contentPath}.color`,
          sourceId: layer.id,
          feature: 'text-independent-alpha',
          message:
            `Text layer '${layer.name ?? layer.id}' has distinct fill (${roundLottieNumber(fillAlpha)}) and ` +
            `stroke (${roundLottieNumber(strokeAlpha)}) alphas, which Lottie text documents do not separate.`,
        }));
      }
    } else if (hasVisibleStroke && strokeAlpha < 1 - 1e-6) {
      diagnostics.push(createIRToLottieDiagnostic({
        code: 'text-alpha-approximated',
        path: `${contentPath}.stroke.color`,
        sourceId: layer.id,
        feature: 'text-stroke-alpha',
        message:
          `Text layer '${layer.name ?? layer.id}' has translucent stroke alpha (${roundLottieNumber(strokeAlpha)}) ` +
          'with opaque fill, which Lottie text documents render as opaque stroke.',
      }));
    }
  } else if (hasVisibleStroke && Math.abs(fillAlpha - strokeAlpha) > 1e-4) {
    reportedRangeIndependentAlpha = true;
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'text-alpha-approximated',
      path: `${contentPath}.color`,
      sourceId: layer.id,
      feature: 'text-independent-alpha',
      message:
        `Text layer '${layer.name ?? layer.id}' has distinct fill (${roundLottieNumber(fillAlpha)}) and ` +
        `stroke (${roundLottieNumber(strokeAlpha)}) alphas, which Lottie text documents do not separate.`,
    }));
  }

  const verticalAlign = content.verticalAlign ?? 'top';
  const fontSize = content.fontSize;
  const lineHeight = content.lineHeight;
  const tracking = fontSize > 1e-9 ? roundLottieNumber((content.letterSpacing / fontSize) * 1000) : 0;
  const baseBaselineShift = content.baselineShift ?? 0;

  let sz: [number, number] | undefined;
  let ps: [number, number] | undefined;
  let boundsOriginOffset: [number, number] = [0, 0];

  if (hasBoxTextLayout && bounds != null) {
    const estimatedLines = estimateWrappedLineCount(explicitLines, fontSize, content.letterSpacing, bounds.width);
    const estimatedBlockHeight = fontSize + Math.max(estimatedLines - 1, 0) * lineHeight;
    const boxWidth = bounds.width;
    const boxHeight = sizeMode === 'fixed'
      ? Math.max(bounds.height, 1)
      : Math.max(bounds.height, estimatedBlockHeight, lineHeight, fontSize, 1);
    let boxY = bounds.y;

    if (sizeMode === 'fixed' && verticalAlign !== 'top') {
      const shift = verticalAlign === 'center'
        ? (bounds.height - estimatedBlockHeight) / 2
        : bounds.height - estimatedBlockHeight;

      boxY += shift;
      diagnostics.push(createIRToLottieDiagnostic({
        code: 'text-layout-approximated',
        path: `${contentPath}.verticalAlign`,
        sourceId: layer.id,
        feature: `verticalAlign:${verticalAlign}`,
        message:
          `Wrapped text layer '${layer.name ?? layer.id}' verticalAlign='${verticalAlign}' ` +
          'was approximated from estimated wrapped line metrics.',
      }));
    }

    sz = [roundLottieNumber(boxWidth), roundLottieNumber(boxHeight)];
    ps = [roundLottieNumber(bounds.x), roundLottieNumber(boxY)];
  } else {
    boundsOriginOffset = computePointTextOriginInIRBounds(content, bounds, explicitLines.length);
  }

  const omitDocumentFill = fillAlpha <= 1e-6 && (hasVisibleStroke || !hasPerRangeAlphaOverride);
  const fillColor: Helpers.ColorRgba = [
    clampUnit(content.color[0]),
    clampUnit(content.color[1]),
    clampUnit(content.color[2]),
  ];

  const documentData: ExportedLottieTextDocument = {
    s: roundLottieNumber(fontSize),
    f: fontEntry.fName,
    t: normalizedText,
    j: mapIRTextAlignToLottieJustify(content.textAlign),
    tr: tracking,
    lh: roundLottieNumber(lineHeight),
    ls: roundLottieNumber(baseBaselineShift),
    ...(!omitDocumentFill && { fc: fillColor }),
    ...(hasVisibleStroke && strokeConfig != null && {
      sc: [
        clampUnit(strokeConfig.color[0]),
        clampUnit(strokeConfig.color[1]),
        clampUnit(strokeConfig.color[2]),
      ] satisfies Helpers.ColorRgba,
      sw: roundLottieNumber(strokeConfig.width),
      of: strokeConfig.paintOrder === 'fill-first',
    }),
    ...(sz != null && { sz }),
    ...(ps != null && { ps }),
  };

  const animators = ranges.length > 0
    ? convertStyleRangesToLottieAnimators({
        layerId: layer.id,
        layerName: layer.name ?? layer.id,
        content,
        ranges,
        charIndexByCodeUnit,
        selectorBasedOn,
        hasPerRangeAlphaOverride,
        omitDocumentFill,
        reportedRangeIndependentAlpha,
        contentPath,
        diagnostics,
      })
    : [];

  const textData: Text.Data = {
    d: {
      k: [{
        s: documentData as Text.Document,
        t: 0,
      }],
    },
    p: {},
    m: {
      g: 1,
      a: { a: 0, k: [0, 0] },
    },
    a: animators,
  };

  return {
    textData,
    boundsOriginOffset,
    opacityMultiplier,
  };
}

function hasStyleRangeAlphaOverride(
  content: IRTextContent,
  ranges: readonly IRTextStyleRange[],
  charIndexByCodeUnit: readonly number[],
): boolean {
  const baseAlpha = content.color[3];

  for (const range of ranges) {
    if (range.color == null || Math.abs(range.color[3] - baseAlpha) <= 1e-4) {
      continue;
    }
    const clampedStart = Math.max(0, Math.min(range.start, content.text.length));
    const clampedEnd = Math.max(clampedStart, Math.min(range.end, content.text.length));
    const charStart = charIndexByCodeUnit[clampedStart] ?? 0;
    const charEnd = charIndexByCodeUnit[clampedEnd] ?? charStart;

    if (charEnd > charStart) {
      return true;
    }
  }

  return false;
}

function mapIRTextAlignToLottieJustify(textAlign: IRTextContent['textAlign']): TextType.Justify {
  switch (textAlign) {
    case 'left':
      return 0;
    case 'right':
      return 1;
    case 'center':
      return 2;
    case 'justify':
      return 3;
  }
}

function computePointTextOriginInIRBounds(
  content: IRTextContent,
  bounds: IRLocalBounds | undefined,
  lineCount: number,
): [number, number] {
  const bx = bounds?.x ?? 0;
  const by = bounds?.y ?? 0;
  const bw = bounds?.width ?? 0;
  const bh = bounds?.height ?? 0;
  const alignFactor = content.textAlign === 'center'
    ? 0.5
    : content.textAlign === 'right'
      ? 1
      : 0;
  const originX = bx + alignFactor * bw;
  const fontSize = content.fontSize;
  const lineHeight = content.lineHeight;
  const leadingThird = (lineHeight - fontSize) / 3;
  const extraLinesAdvance = Math.max(lineCount - 1, 0) * lineHeight;
  const verticalAlign = content.verticalAlign ?? 'top';

  let originY: number;

  if (verticalAlign === 'center') {
    originY = by + (bh - extraLinesAdvance + fontSize) / 2;
  } else if (verticalAlign === 'bottom') {
    originY = by + bh - extraLinesAdvance - leadingThird;
  } else {
    originY = by + fontSize + leadingThird;
  }

  return [originX, originY];
}

function estimateWrappedLineCount(
  explicitLines: readonly string[],
  fontSize: number,
  letterSpacing: number,
  boxWidth: number,
): number {
  if (boxWidth <= 1e-6) {
    return Math.max(explicitLines.length, 1);
  }
  let totalLines = 0;

  for (const line of explicitLines) {
    if (line.length === 0) {
      totalLines += 1;
      continue;
    }
    const codePoints = Array.from(line);
    let lineAdvance = 0;

    for (let index = 0; index < codePoints.length; index++) {
      const cp = codePoints[index].codePointAt(0) ?? 0;
      const glyphFactor = cp > 0x2E80 ? 1.0 : 0.6;

      lineAdvance += fontSize * glyphFactor + (index > 0 ? letterSpacing : 0);
    }
    totalLines += Math.max(1, Math.ceil(lineAdvance / boxWidth));
  }

  return Math.max(totalLines, 1);
}

function buildCharacterRangeAnimator(
  name: string,
  charStart: number,
  charEnd: number,
  basedOn: 1 | 2,
  styleProps: Text.Style,
): Text.Range {
  return {
    nm: name,
    s: {
      t: 0,
      xe: { a: 0, k: 0 },
      ne: { a: 0, k: 0 },
      a: { a: 0, k: 100 },
      b: basedOn,
      rn: 0,
      sh: 1,
      r: 2,
      s: { a: 0, k: charStart },
      e: { a: 0, k: charEnd },
    },
    a: styleProps,
  };
}

function collectBaseAlphaComplementIntervals(
  textLength: number,
  ranges: readonly IRTextStyleRange[],
  charIndexByCodeUnit: readonly number[],
): Array<[number, number]> {
  const totalChars = charIndexByCodeUnit[textLength] ?? 0;

  if (totalChars <= 0) {
    return [];
  }
  const colorIntervals: Array<[number, number]> = [];

  for (const range of ranges) {
    if (range.color == null) {
      continue;
    }
    const clampedStart = Math.max(0, Math.min(range.start, textLength));
    const clampedEnd = Math.max(clampedStart, Math.min(range.end, textLength));
    const charStart = charIndexByCodeUnit[clampedStart] ?? 0;
    const charEnd = charIndexByCodeUnit[clampedEnd] ?? charStart;

    if (charEnd > charStart) {
      colorIntervals.push([charStart, charEnd]);
    }
  }
  colorIntervals.sort(([leftStart, leftEnd], [rightStart, rightEnd]) =>
    (leftStart !== rightStart ? leftStart - rightStart : leftEnd - rightEnd));

  const gaps: Array<[number, number]> = [];
  let cursor = 0;

  for (const [start, end] of colorIntervals) {
    if (start > cursor) {
      gaps.push([cursor, start]);
    }
    cursor = Math.max(cursor, end);
  }
  if (totalChars > cursor) {
    gaps.push([cursor, totalChars]);
  }

  return gaps;
}

function convertStyleRangesToLottieAnimators(options: {
  layerId: string;
  layerName: string;
  content: IRTextContent;
  ranges: readonly IRTextStyleRange[];
  charIndexByCodeUnit: readonly number[];
  selectorBasedOn: 1 | 2;
  hasPerRangeAlphaOverride: boolean;
  omitDocumentFill: boolean;
  reportedRangeIndependentAlpha: boolean;
  contentPath: string;
  diagnostics: ConversionDiagnostic[];
}): Text.Range[] {
  const {
    layerId, layerName, content, ranges, charIndexByCodeUnit,
    selectorBasedOn, hasPerRangeAlphaOverride, omitDocumentFill, contentPath, diagnostics,
  } = options;
  let reportedIndependentAlpha = options.reportedRangeIndependentAlpha;
  const baseFillAlpha = clampUnit(content.color[3]);
  const baseStroke = content.stroke;
  const baseHasVisibleStroke = baseStroke != null && baseStroke.width > 1e-6 && baseStroke.color[3] > 1e-6;
  const baseStrokeWidth = baseHasVisibleStroke ? baseStroke.width : 0;
  const baseStrokeAlpha = baseHasVisibleStroke ? clampUnit(baseStroke.color[3]) : baseFillAlpha;
  // Lottie range `o` scales both fill and stroke; preserve base stroke visibility on non-overridden runs.
  const effectiveBaseGlyphAlpha = baseHasVisibleStroke
    ? Math.max(baseFillAlpha, baseStrokeAlpha)
    : baseFillAlpha;
  const baseBaselineShift = content.baselineShift ?? 0;
  const basePaintOrder = content.stroke?.paintOrder ?? 'stroke-first';
  const result: Text.Range[] = [];

  // When styleRanges override alpha, keep layer `ks.o` unscaled and assign base alpha to non-overridden runs.
  if (hasPerRangeAlphaOverride && effectiveBaseGlyphAlpha < 1 - 1e-4) {
    const baseOpacityPct = roundLottieNumber(effectiveBaseGlyphAlpha * 100);
    const gaps = collectBaseAlphaComplementIntervals(content.text.length, ranges, charIndexByCodeUnit);

    for (let gapIndex = 0; gapIndex < gaps.length; gapIndex++) {
      const [gapStart, gapEnd] = gaps[gapIndex];

      result.push(buildCharacterRangeAnimator(
        `base-alpha-${gapIndex}`,
        gapStart,
        gapEnd,
        selectorBasedOn,
        { o: { a: 0, k: baseOpacityPct } },
      ));
    }
  }

  for (let index = 0; index < ranges.length; index++) {
    const range = ranges[index];
    const rangePath = `${contentPath}.styleRanges[${index}]`;
    const clampedStart = Math.max(0, Math.min(range.start, content.text.length));
    const clampedEnd = Math.max(clampedStart, Math.min(range.end, content.text.length));
    const charStart = charIndexByCodeUnit[clampedStart] ?? 0;
    const charEnd = charIndexByCodeUnit[clampedEnd] ?? charStart;

    if (range.decoration != null && range.decoration !== 'none') {
      diagnostics.push(createIRToLottieDiagnostic({
        code: 'unsupported-text-feature',
        path: `${rangePath}.decoration`,
        sourceId: layerId,
        feature: `text-decoration:${range.decoration}`,
        message:
          `Style range [${range.start}, ${range.end}) on text layer '${layerName}' uses '${range.decoration}' ` +
          'decoration, which Lottie text ranges do not support.',
      }));
    }

    const unsupportedLayoutOverrides: string[] = [];

    if (range.fontAssetId != null && range.fontAssetId !== content.fontAssetId) {
      unsupportedLayoutOverrides.push('fontAssetId');
    }
    if (range.lineHeight != null && Math.abs(range.lineHeight - content.lineHeight) > 1e-4) {
      unsupportedLayoutOverrides.push('lineHeight');
    }
    if (
      range.stroke?.paintOrder != null &&
      range.stroke.paintOrder !== basePaintOrder
    ) {
      unsupportedLayoutOverrides.push('stroke.paintOrder');
    }
    if (range.fontSize != null && Math.abs(range.fontSize - content.fontSize) > 1e-4) {
      unsupportedLayoutOverrides.push('fontSize');
    }

    if (unsupportedLayoutOverrides.length > 0) {
      diagnostics.push(createIRToLottieDiagnostic({
        code: 'text-style-range-approximated',
        path: rangePath,
        sourceId: layerId,
        feature: `styleRange:${unsupportedLayoutOverrides.join(',')}`,
        message:
          `Style range [${range.start}, ${range.end}) on text layer '${layerName}' overrides ` +
          `${unsupportedLayoutOverrides.join(', ')}, which Lottie text animators cannot reflow per run.`,
      }));
    }

    if (charEnd <= charStart) {
      continue;
    }

    const styleProps: Text.Style = {};

    if (range.color != null) {
      const rangeFillAlpha = clampUnit(range.color[3]);
      const rangeHasStroke = range.stroke != null
        ? range.stroke.width > 1e-6 && range.stroke.color[3] > 1e-6
        : baseHasVisibleStroke;
      const rangeStrokeAlpha = range.stroke != null
        ? (rangeHasStroke ? clampUnit(range.stroke.color[3]) : rangeFillAlpha)
        : baseStrokeAlpha;
      const effectiveRangeAlpha = rangeHasStroke
        ? Math.max(rangeFillAlpha, rangeStrokeAlpha)
        : rangeFillAlpha;

      if (rangeHasStroke && Math.abs(rangeFillAlpha - rangeStrokeAlpha) > 1e-4 && !reportedIndependentAlpha) {
        reportedIndependentAlpha = true;
        diagnostics.push(createIRToLottieDiagnostic({
          code: 'text-alpha-approximated',
          path: `${rangePath}.color`,
          sourceId: layerId,
          feature: 'text-independent-alpha',
          message:
            `Style range [${range.start}, ${range.end}) on text layer '${layerName}' has distinct fill ` +
            `(${roundLottieNumber(rangeFillAlpha)}) and stroke (${roundLottieNumber(rangeStrokeAlpha)}) alphas.`,
        }));
      }

      if (!omitDocumentFill) {
        styleProps.fc = {
          a: 0,
          k: [
            clampUnit(range.color[0]),
            clampUnit(range.color[1]),
            clampUnit(range.color[2]),
            1,
          ],
        };
        if (hasPerRangeAlphaOverride && effectiveRangeAlpha < 1 - 1e-4) {
          styleProps.o = { a: 0, k: roundLottieNumber(effectiveRangeAlpha * 100) };
        }
      } else if (rangeFillAlpha > 1e-6 && !reportedIndependentAlpha) {
        reportedIndependentAlpha = true;
        diagnostics.push(createIRToLottieDiagnostic({
          code: 'text-alpha-approximated',
          path: `${rangePath}.color`,
          sourceId: layerId,
          feature: 'text-independent-alpha',
          message:
            `Style range [${range.start}, ${range.end}) on hollow stroked text layer '${layerName}' specifies ` +
            'fill color, which Lottie cannot enable per range without filling the base text.',
        }));
      }
    }

    if (range.stroke != null) {
      const targetWidth = range.stroke.color[3] > 1e-6 ? range.stroke.width : 0;

      if (targetWidth > 1e-6) {
        styleProps.sc = {
          a: 0,
          k: [
            clampUnit(range.stroke.color[0]),
            clampUnit(range.stroke.color[1]),
            clampUnit(range.stroke.color[2]),
            1,
          ],
        };
      }
      const deltaSw = targetWidth - baseStrokeWidth;

      if (Math.abs(deltaSw) > 1e-4) {
        styleProps.sw = { a: 0, k: roundLottieNumber(deltaSw) };
      }
    }

    if (range.baselineShift != null && Math.abs(range.baselineShift - baseBaselineShift) > 1e-4) {
      styleProps.p = {
        a: 0,
        k: [0, roundLottieNumber(baseBaselineShift - range.baselineShift), 0],
      };
    }

    if (range.letterSpacing != null && Math.abs(range.letterSpacing - content.letterSpacing) > 1e-4) {
      styleProps.t = {
        a: 0,
        k: roundLottieNumber(range.letterSpacing - content.letterSpacing),
      };
    }

    if (
      range.fontSize != null &&
      content.fontSize > 1e-9 &&
      Math.abs(range.fontSize - content.fontSize) > 1e-4
    ) {
      const scalePct = roundLottieNumber((range.fontSize / content.fontSize) * 100);

      styleProps.s = { a: 0, k: [scalePct, scalePct, 100] };
    }

    if (Object.keys(styleProps).length === 0) {
      continue;
    }

    result.push(buildCharacterRangeAnimator(`style-range-${index}`, charStart, charEnd, selectorBasedOn, styleProps));
  }

  return result;
}
