import type { ConvertOptions, SVG2IRWarning } from '../../common/types';

/**
 * Image bytes and MIME type returned by a resource loader.
 *
 * @hidden
 * @inline
 */
export interface SVGImageResource {
  /** Raw image file bytes. */
  data: Uint8Array;
  /** Image MIME type, such as `image/png`. */
  mimeType: string;
}

/** Loads an external, local, or authenticated image resource for static layer export. */
export type SVGImageResourceLoader = (url: string) => Promise<SVGImageResource>;

/** Options for exporting an SVG as static layers. */
export interface SVGToLayersOptions extends ConvertOptions {
  /** Image loader for non-data URLs. Defaults to `fetch` for HTTP(S) and blob URLs. */
  loadImage?: SVGImageResourceLoader;
  /** Rasterization scale for baked graphics. Must be finite and positive; defaults to 2 without changing display size. */
  rasterScale?: number;
}

/**
 * Pixel bounds in `[left, top, right, bottom]` order.
 *
 * @hidden
 * @inline
 */
export type SVGLayerBBox = [number, number, number, number];

/**
 * A static image layer, including an SVG image or a baked graphic.
 *
 * @hidden
 * @inline
 */
export interface SVGImageLayer {
  /** Generated layer ID. */
  id: string;
  type: 'image';
  /** Image role; native SVG images default to `content`. */
  role: 'background' | 'content' | 'text_pixels';
  /** Axis-aligned bounds in canvas pixels. */
  bbox: SVGLayerBBox;
  /** Display width and height in pixels, before rotation expands the bounding box. */
  size: [number, number];
  /** XYZ Euler angles in degrees; positive Z rotates clockwise on the canvas. */
  rotation: [number, number, number];
  /** Inlined image as a Base64 data URL. */
  url: string;
  /** Axis-aligned bounding box width; use `size` for display dimensions. */
  width: number;
  /** Axis-aligned bounding box height; use `size` for display dimensions. */
  height: number;
}

/**
 * A styled run within an editable text layer.
 *
 * @hidden
 * @inline
 */
export interface SVGTextFragment {
  /** Text in this run. */
  content: string;
  /** Pixel bounds relative to the text layer's top-left corner. */
  bbox: SVGLayerBBox;
  /** Layout quadrilateral relative to the layer, ordered from the original top-left corner clockwise; not glyph paths. */
  polygon: Array<[number, number]> | null;
  /** Font family without enclosing CSS quotes. */
  font_family: string;
  /** Font size in pixels. */
  font_size: number;
  /** Text color as `#RRGGBB`. */
  color: string;
  /** Spacing between characters in pixels. */
  letter_spacing: number;
  /** Text layout direction. */
  direction: 'horizontal' | 'vertical';
  /** Rotation in degrees. */
  rotation: number;
}

/**
 * An image region associated with a text layer's erase operation.
 *
 * @hidden
 * @inline
 */
export interface SVGLayerEraseOperation {
  /** ID of the image layer containing the region. */
  source_layer_id: string;
  /** Pixel bounds of the region. */
  bbox: SVGLayerBBox;
}

/**
 * A native SVG text layer that remains editable.
 *
 * @hidden
 * @inline
 */
export interface SVGTextLayer {
  /** Generated layer ID. */
  id: string;
  type: 'text';
  /** Native SVG text is already editable. */
  state: 'active';
  /** Axis-aligned bounds in canvas pixels. */
  bbox: SVGLayerBBox;
  /** Full text content. */
  content: string;
  /** Styled text runs in reading order. */
  fragments: SVGTextFragment[];
  /** Native SVG text has no corresponding image erase operations. */
  erase_operations: SVGLayerEraseOperation[];
}

/** An image or editable text layer in static SVG output. */
export type SVGStaticLayer = SVGImageLayer | SVGTextLayer;

/** Canvas, ordered layers, and diagnostics produced by static SVG export. */
export interface SVGToLayersResult {
  /** Canvas width and height in pixels, returned separately from the layer array. */
  size: [number, number];
  /** Layers in SVG painter order. */
  data: SVGStaticLayer[];
  /** Diagnostics for baking, approximations, and unsupported content. */
  warnings: SVG2IRWarning[];
}
