import { validateIRScene } from '@galacean/animation-ir/validator';
import { SVGConverterError, SVG_CONVERTER_ERROR_CODES, normalizeToConverterError } from '../common/errors';
import type { ConvertOptions, ConvertResult, SVG2IRWarning, SVGSource } from '../common/types';
import { parseSVGToIRScene } from './';
import type { SVGPreservedData, SVGPreservedPaintAnimation, SVGPreservedShapeAnimation, SVGPreservedTextData } from '../svg-preserved-data';

interface SVGPreservedDataCollectors {
  layerSourceCollector?: Map<string, string>;
  warningSourceCollector?: Map<SVG2IRWarning, string>;
  textDataByLayerId: Map<string, SVGPreservedTextData>;
  paintAnimationsByLayerId: Map<string, SVGPreservedPaintAnimation[]>;
  shapeAnimationsByLayerId: Map<string, SVGPreservedShapeAnimation>;
}

/**
 * Convert an SVG document to Animation IR and collect conversion warnings.
 *
 * Use {@link splitSVG} when SVG-specific data must be retained for later conversion.
 *
 * @param source - SVG document as a string.
 * @param options - Parsing, timing, resource, and diagnostic options.
 * @returns The converted IR scene and warnings.
 */
export function convertSVGToIR (source: SVGSource, options?: ConvertOptions): ConvertResult {
  return parseSVGToIRWithPreservedData(source, options);
}

/**
 * Options for parsing an SVG into IR and preserved data.
 *
 * @hidden
 * @inline
 */
export type SplitSVGOptions = ConvertOptions;

/** Parsed SVG data that can be reused for GE conversion without parsing again. */
export interface SVGConversionContext extends ConvertResult {
  /** SVG-specific data associated with the returned IR layer IDs. */
  preservedData: SVGPreservedData;
}

/**
 * IR, warnings, and SVG-specific preserved data returned by {@link splitSVG}.
 *
 * @hidden
 * @inline
 */
export type SplitSVGResult = SVGConversionContext;

/**
 * Convert an SVG to IR while retaining SVG-specific text and animation data.
 *
 * Pass the returned context to {@link convertSVGToGE} to reuse the parsed scene and its preserved data.
 *
 * @example
 * ```ts
 * const context = splitSVG(svgSource);
 * const { data, warnings } = convertSVGToGE(context);
 * ```
 *
 * @param source - SVG document as a string.
 * @param options - Parsing, timing, resource, and diagnostic options.
 * @returns The IR scene, warnings, and preserved data associated with its layer IDs.
 */
export function splitSVG (source: SVGSource, options?: SplitSVGOptions): SplitSVGResult {
  const textDataByLayerId = new Map<string, SVGPreservedTextData>();
  const paintAnimationsByLayerId = new Map<string, SVGPreservedPaintAnimation[]>();
  const shapeAnimationsByLayerId = new Map<string, SVGPreservedShapeAnimation>();
  const result = parseSVGToIRWithPreservedData(source, options, {
    textDataByLayerId,
    paintAnimationsByLayerId,
    shapeAnimationsByLayerId,
  });

  return {
    ...result,
    preservedData: {
      textDataByLayerId,
      paintAnimationsByLayerId,
      shapeAnimationsByLayerId,
    },
  };
}

export function parseSVGToIRWithPreservedData (
  source: SVGSource,
  options?: ConvertOptions,
  collectors?: SVGPreservedDataCollectors,
): ConvertResult {
  const warnings: SVG2IRWarning[] = [];
  const emitWarning = (warning: SVG2IRWarning): void => {
    warnings.push(warning);
    options?.onWarning?.(warning);
  };
  const svgString = readSVGString(source);

  const irScene = parseSVGToIRScene(svgString, {
    ...options,
    onWarning: emitWarning,
    layerSourceCollector: collectors?.layerSourceCollector,
    warningSourceCollector: collectors?.warningSourceCollector,
    textDataCollector: collectors?.textDataByLayerId,
    paintAnimationsCollector: collectors?.paintAnimationsByLayerId,
    shapeAnimationCollector: collectors?.shapeAnimationsByLayerId,
  });

  try {
    validateIRScene(irScene);
  } catch (error) {
    throw normalizeToConverterError(
      error,
      SVG_CONVERTER_ERROR_CODES.IR_VALIDATION_FAILED,
      'Animation IR 校验失败。',
      { stage: 'ir' },
    );
  }

  return { ir: irScene, warnings };
}

/** 校验并返回 SVG 字符串。当前公共 API 只接受字符串输入。 */
function readSVGString (source: SVGSource): string {
  if (typeof source !== 'string') {
    throw new SVGConverterError(SVG_CONVERTER_ERROR_CODES.INVALID_SVG, '输入必须是 SVG 字符串。');
  }

  return source;
}
