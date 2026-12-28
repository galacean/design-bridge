import type { IRParticleContent } from './particle.js';
import type { IRBezierPath, IRShape } from './shape.js';
import type { IRColor, IREndBehavior, IRLayerTime, IRPrecompTime, IRTransform } from './value-types.js';

/** Glyph outline style; stroke width is centered on the glyph contour in Layer-local pixels. */
export interface IRTextStroke {
  color: IRColor;
  /** Non-negative stroke width in Layer-local pixels; 0 disables visible stroke. */
  width: number;
  /**
   * Chronological glyph draw order; defaults to stroke-first.
   * stroke-first paints stroke then fill on top (fill covers inner stroke);
   * fill-first paints fill then stroke on top (stroke covers fill).
   */
  paintOrder?: 'stroke-first' | 'fill-first';
}

/** Character-level typographic style shared by IRTextContent defaults and IRTextStyleRange overrides. */
export interface IRTextStyle {
  /** Resolves family, weight and style from a Font Asset. */
  fontAssetId: string;
  /** Font size in Layer-local pixels. */
  fontSize: number;
  color: IRColor;
  /** Additional character spacing in local pixels; independent of fontSize, may be negative. */
  letterSpacing: number;
  /** Vertical advance for lines containing this run in Layer-local pixels, not a fontSize multiplier. */
  lineHeight: number;
  /** Defaults to none. */
  decoration?: 'none' | 'underline' | 'line-through';
  /** Optional glyph outline; omitted means no stroke. */
  stroke?: IRTextStroke;
  /** Vertical baseline offset in local pixels; defaults to 0, positive shifts upward. */
  baselineShift?: number;
}

/**
 * Non-empty [start, end) range in UTF-16 code units; must not split surrogate pairs.
 * Omitted styles inherit from IRTextContent, never from adjacent ranges.
 */
export interface IRTextStyleRange extends Partial<IRTextStyle> {
  start: number;
  end: number;
}

/** Static rich text with block layout and range styles; font fallback, shaping and glyph metrics are consumer-defined. */
export interface IRTextContent extends IRTextStyle {
  text: string;
  /** Justify expands spacing on wrapped lines except the final line of each paragraph. */
  textAlign: 'left' | 'center' | 'right' | 'justify';
  /** Sorted, non-overlapping; uncovered text keeps the default style. */
  styleRanges?: IRTextStyleRange[];
  /** Extra vertical space after explicit \n breaks in local pixels; defaults to 0. */
  paragraphSpacing?: number;
  /**
   * Defaults to auto-width. Fixed constrains both localBounds dimensions; auto-height constrains width.
   * Other dimensions are measured from text after line breaking.
   */
  sizeMode?: 'fixed' | 'auto-width' | 'auto-height';
  /**
   * Defaults to false (only explicit \n breaks). True wraps to the constrained width;
   * requires fixed or auto-height. Break opportunities are consumer-defined.
   */
  wrap?: boolean;
  /**
   * Defaults to visible. Clip crops to a fixed/auto-height box; shrink uniformly reduces the laid-out block
   * to fit a fixed box without reflow; ellipsis truncates overflowing content at the end.
   */
  overflow?: 'visible' | 'clip' | 'shrink' | 'ellipsis';
  /** Defaults to top; aligns within the resolved box after shrinking. */
  verticalAlign?: 'top' | 'center' | 'bottom';
}

/** Operations used to combine paths in the ordered Layer mask stack. */
export const IRMaskMode = {
  Add: 'add',
  Subtract: 'subtract',
  Intersect: 'intersect',
} as const;

/** Selects how an authored path adds to, subtracts from or intersects Layer coverage. */
export type IRMaskMode = (typeof IRMaskMode)[keyof typeof IRMaskMode];

/** One authored, fully opaque, static entry in a Layer mask stack. */
export interface IRMask {
  path: IRBezierPath;
  mode: IRMaskMode;
  inverted?: boolean;
}

/** Coverage sources for mattes: geometry, alpha or luminance of another Layer. */
export const IRMatteMode = {
  Geometry: 'geometry',
  Alpha: 'alpha',
  Luminance: 'luminance',
} as const;

/** Selects which property of the referenced matte Layer supplies coverage. */
export type IRMatteMode = (typeof IRMatteMode)[keyof typeof IRMatteMode];

/** Uses another Layer as coverage without changing that source Layer's own compositing. */
export interface IRLayerMatte {
  sourceLayerId: string;
  mode: IRMatteMode;
  inverted?: boolean;
}

/** Layer discriminants; each variant requires its corresponding content and bounds. */
export const IRLayerType = {
  Precomp: 'precomp',
  Solid: 'solid',
  Image: 'image',
  Null: 'null',
  Shape: 'shape',
  Text: 'text',
  Particle: 'particle',
} as const;

/** Discriminant used to narrow the IRLayer union to a specific content contract. */
export type IRLayerType = (typeof IRLayerType)[keyof typeof IRLayerType];

/** Layer compositing modes; an omitted blendMode uses normal compositing. */
export const IRBlendMode = {
  Normal: 'normal',
  Multiply: 'multiply',
  Screen: 'screen',
  Overlay: 'overlay',
  Darken: 'darken',
  Lighten: 'lighten',
  ColorDodge: 'color-dodge',
  ColorBurn: 'color-burn',
  HardLight: 'hard-light',
  SoftLight: 'soft-light',
  Difference: 'difference',
  Exclusion: 'exclusion',
  Hue: 'hue',
  Saturation: 'saturation',
  Color: 'color',
  Luminosity: 'luminosity',
  Add: 'add',
} as const;

/** Layer compositing mode; support for individual modes depends on the target renderer. */
export type IRBlendMode = (typeof IRBlendMode)[keyof typeof IRBlendMode];

/** Layer-local pixel bounds; these describe content and do not add a Transform translation. */
export interface IRLocalBounds {
  /** Left edge in Layer-local pixels. */
  x: number;
  /** Top edge in Layer-local pixels. */
  y: number;
  width: number;
  height: number;
}

/** Shared Layer contract; parenting affects transforms, while array order controls painting. */
export interface IRLayerBase {
  /** Opaque identity unique within the owning Composition. */
  id: string;
  name?: string;
  time: IRLayerTime;
  /** Playback behavior after outFrame; defaults to destroy. */
  endBehavior?: IREndBehavior;
  /** Transform Parent in the same Composition; does not control visibility or order. */
  parentId?: string;
  visible: boolean;
  transform?: IRTransform;
  blendMode?: IRBlendMode;
  /** Ordered authored Mask stack; Precomp canvas clipping lives in content.clipToBounds. */
  masks?: IRMask[];
  matte?: IRLayerMatte;
  /** Source-neutral bounds for interpreting anchor and content coordinates. */
  localBounds?: IRLocalBounds;
}

/** Normalized sub-rectangle in top-left image UV coordinates; dimensions measure the source-image footprint. */
export interface IRImageSourceRect {
  /** Left edge in [0, 1). */
  u: number;
  /** Top edge in [0, 1). */
  v: number;
  /** Width in (0, 1]; u + width <= 1. */
  width: number;
  /** Height in (0, 1]; v + height <= 1. */
  height: number;
  /** True for 90-degree clockwise atlas packing; defaults to false. */
  rotated?: boolean;
}

/** Uniform row-major frame sequence sampled from top-left across `sourceRect` (or the full image). */
export interface IRSpriteSheetAnimation {
  /** Grid row count (positive integer). */
  rows: number;
  /** Grid column count (positive integer). */
  columns: number;
  /** Active frame count in 1..(rows * columns); defaults to rows * columns. */
  totalFrames?: number;
  /** Holds frame 0 when false; defaults to true. */
  animate?: boolean;
  /** Repeats after each cycle when true; defaults to true. */
  loop?: boolean;
  /** Cycle duration in Composition frames; defaults to outFrame - inFrame. */
  cycleFrames?: number;
}

/** Image reference whose display dimensions are supplied by the owning Layer's localBounds. */
export interface IRImageContent {
  /** Resolves an Image Asset in the owning Scene registry. */
  assetId: string;
  /** Normalized crop region; defaults to the full image. */
  sourceRect?: IRImageSourceRect;
  /** Uniform grid frame-sequence configuration. */
  spriteSheet?: IRSpriteSheetAnimation;
}

/** Image instance with required display bounds independent of the referenced resource dimensions. */
export interface IRImageLayer extends IRLayerBase {
  type: 'image';
  content: IRImageContent;
  /** Display bounds are independent of resource dimensions. */
  localBounds: IRLocalBounds;
}

/** Static text, styles and layout animated through the Layer transform. */
export interface IRTextLayer extends IRLayerBase {
  type: 'text';
  content: IRTextContent;
  /**
   * Layout box in local pixels, not glyph bounds; defaults to origin (0, 0) with 0 hints when omitted.
   * Required for fixed/auto-height, with positive constrained dimensions. Automatic dimensions are finite
   * non-negative measurement hints (0 if unmeasured); recompute from text while preserving the alignment
   * reference on each automatic axis (x for left/justify, x + width / 2 for center, x + width for right;
   * y for top, y + height / 2 for center, y + height for bottom) and the authored transform anchor.
   */
  localBounds?: IRLocalBounds;
}

/** Uniform normalized RGBA fill covering the owning Layer's localBounds. */
export interface IRSolidContent {
  color: IRColor;
}

/** Solid color rectangle defined by localBounds and animated through the Layer transform. */
export interface IRSolidLayer extends IRLayerBase {
  type: 'solid';
  content: IRSolidContent;
  localBounds: IRLocalBounds;
}

/** Vector geometry and paints with independent animation; shape order is independent of Layer parenting. */
export interface IRShapeContent {
  /** Back-to-front painter order: first is bottommost, last is topmost. */
  shapes: IRShape[];
}

/** Ordered shapes with content animation and a shared Layer transform. */
export interface IRShapeLayer extends IRLayerBase {
  type: 'shape';
  content: IRShapeContent;
}

/** Self-contained 2D/3D particle system parameters with required authoring bounds. */
export interface IRParticleLayer extends IRLayerBase {
  type: 'particle';
  content: IRParticleContent;
  /** Authoring bounds used for placement and viewport sizing in Layer-local pixels. */
  localBounds: IRLocalBounds;
}

/** Non-rendering transform and hierarchy node. */
export interface IRNullLayer extends IRLayerBase {
  type: 'null';
}

/** References a Scene Composition and controls instance clipping, 3D pass-through and end behavior. */
export interface IRPrecompContent {
  /** Resolves a Composition in the owning Scene. */
  compositionId: string;
  /** Clips this instance to the referenced Composition canvas when preserve3D is not true. */
  clipToBounds: boolean;
  /**
   * Passes child 3D transforms through to the nearest ancestor Composition with preserve3D !== true.
   * Defaults to false (flattens onto an unbounded 2D plane before applying the instance Transform).
   * Requires clipToBounds: false and omitted instance masks, matte and non-normal blendMode.
   */
  preserve3D?: boolean;
  /** Overrides source timeline behavior; does not keep an inactive parent instance visible. */
  endBehavior?: IREndBehavior;
}

/** Instance of another Composition with an independent source-time mapping. */
export interface IRPrecompLayer extends IRLayerBase {
  type: 'precomp';
  time: IRPrecompTime;
  content: IRPrecompContent;
}

/** Composition content discriminated by type; each variant defines its required content and bounds. */
export type IRLayer =
  | IRImageLayer | IRTextLayer | IRSolidLayer | IRShapeLayer | IRPrecompLayer
  | IRNullLayer | IRParticleLayer;
