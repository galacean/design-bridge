import type { JSONScene } from '@galacean/effects-specification';
import type { ConvertOptions, SVG2IRWarning } from '../../common/types';
import type { SVGFontDefinition } from '../../svg-preserved-data';

/** Options for SVG to Galacean Effects conversion. */
export interface SVGToGEOptions extends ConvertOptions {
  /** Font definitions to include in the generated GE scene. */
  fonts?: readonly SVGFontDefinition[];
}

/** Galacean Effects output and warnings produced from an SVG. */
export interface SVGToGEResult {
  /** Generated GE JSONScene, with SVG-specific processing when preserved data is available. */
  data: JSONScene;
  /** Diagnostics from parsing and GE export. */
  warnings: SVG2IRWarning[];
}
