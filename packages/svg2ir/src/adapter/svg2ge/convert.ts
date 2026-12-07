import type { SVGSource } from '../../common/types';
import { parseSVGToIRWithPreservedData } from '../../svg2ir/convert';
import type { SVGConversionContext } from '../../svg2ir/convert';
import type { SVGPreservedData } from '../../svg-preserved-data';
import { assembleSVGGE } from './assemble';
import type { SVGToGEOptions, SVGToGEResult } from './types';

/**
 * Convert an SVG document to a Galacean Effects JSONScene.
 *
 * SVG-specific post-processing is enabled when preserved data is supplied. Use {@link splitSVG} and pass its
 * context to retain that data without parsing twice.
 *
 * @param source - SVG document as a string.
 * @param options - SVG conversion options and GE font definitions.
 * @param preservedData - Optional SVG-specific data associated with the parsed IR layer IDs.
 * @returns The GE scene and conversion warnings.
 */
export function convertSVGToGE(
  source: SVGSource,
  options?: SVGToGEOptions,
  preservedData?: SVGPreservedData,
): SVGToGEResult;
/**
 * Convert a previously parsed SVG context to a Galacean Effects JSONScene.
 *
 * @param context - IR, warnings, and preserved data returned by {@link splitSVG}.
 * @param options - GE font definitions and diagnostic options.
 * @param preservedData - Optional replacement for the context's preserved data.
 * @returns The GE scene and conversion warnings.
 */
export function convertSVGToGE(
  context: SVGConversionContext,
  options?: SVGToGEOptions,
  preservedData?: SVGPreservedData,
): SVGToGEResult;
export function convertSVGToGE(
  sourceOrContext: SVGSource | SVGConversionContext,
  options?: SVGToGEOptions,
  preservedData?: SVGPreservedData,
): SVGToGEResult {
  const { fonts: _fonts, ...parserOptions } = options ?? {};
  const context = typeof sourceOrContext === 'string'
    ? parseSVGToIRWithPreservedData(sourceOrContext, parserOptions)
    : sourceOrContext;

  return assembleSVGGE(context, options, preservedData ?? (typeof sourceOrContext === 'string'
    ? undefined
    : sourceOrContext.preservedData));
}
