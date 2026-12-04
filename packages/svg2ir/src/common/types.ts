import type { IRScene } from '@galacean/animation-ir';

/**
 * An SVG document supplied as a string.
 *
 * @hidden
 * @inline
 */
export type SVGSource = string;

/** Options shared by the SVG conversion entry points. */
export interface ConvertOptions {
  /** Frame rate used for IR timing. Defaults to 30. */
  frameRate?: number;
  /**
   * Duration in seconds. Static SVGs default to 5; animated SVGs use the longer of this value and the SMIL interval.
   */
  durationSeconds?: number;
  /** SVG color for the IR composition background; omitted or null leaves it transparent. */
  backgroundColor?: string | null;
  /** Reject unsupported content instead of continuing with warnings. Defaults to false. */
  strict?: boolean;
  /** Receives conversion warnings as they are reported. */
  onWarning?: (warning: SVG2IRWarning) => void;
  /** Synchronous text measurement callback. Load the required fonts before conversion. */
  measureText?: (fontDesc: string, text: string) => {
    width: number;
    fontBoundingBoxAscent?: number;
    fontBoundingBoxDescent?: number;
    actualBoundingBoxAscent?: number;
    hangingBaseline?: number;
  };
  /** Absolute source URL used to resolve relative image references. */
  resourceBaseUrl?: string;
  /**
   * Intrinsic image sizes keyed by the original SVG image href, used for aspect-ratio fitting.
   * `data-natural-*` attributes take precedence, followed by supported embedded images, then this map.
   * Without a natural size, meet fitting falls back to stretching.
   */
  imageNaturalSizes?: Map<string, { width: number; height: number }>;
}

/** Animation IR and warnings produced from an SVG. */
export interface ConvertResult {
  /** The converted Animation IR scene. */
  ir: IRScene;
  /** Diagnostics produced during SVG parsing and conversion. */
  warnings: SVG2IRWarning[];
}

/** A diagnostic reported during SVG conversion. */
export interface SVG2IRWarning {
  /** Stable diagnostic code. */
  code: SVG2IRWarningCode;
  /** Human-readable explanation of the diagnostic. */
  message: string;
  /** Optional hint identifying the source SVG element. */
  elementSelector?: string;
}

/** SVG 转换诊断码；用于报告烘焙、降级和不支持的特性。 */
export const SVG2IR_WARNING_CODES = {
  /** 图形或图形组已栅格化，矢量编辑能力变化通过 warning 报告。 */
  LAYERS_GRAPHIC_BAKED: 'svg2ge_layers_graphic_baked',
  LAYERS_BLEND_MODE_DOWNGRADED: 'svg2ge_layers_blend_mode_downgraded',
  LAYERS_ANIMATION_STRIPPED: 'svg2ge_layers_animation_stripped',
  LAYERS_UNSUPPORTED_TYPE: 'svg2ge_layers_unsupported_type',
  LAYERS_UNSUPPORTED_FEATURE: 'svg2ge_layers_unsupported_feature',
  LAYERS_INVALID_DATA: 'svg2ge_layers_invalid_data',
  LAYERS_TEXT_STYLE_DROPPED: 'svg2ge_layers_text_style_dropped',
  LAYERS_TEXT_BOUNDS_ESTIMATED: 'svg2ge_layers_text_bounds_estimated',
  /** 元素整体不渲染也不映射(无法展开的 use、foreignObject、switch 等不支持元素)。 */
  ELEMENT_DROPPED: 'svg2ir_element_dropped',
  /** stroke-dasharray/dashoffset 无法完整写入当前 IR，按可表达子集处理。 */
  STROKE_DASH_DROPPED: 'svg2ir_stroke_dash_dropped',
  /** SVG filter(feGaussianBlur 等)没有对应 IR 字段。 */
  FILTER_DROPPED: 'svg2ir_filter_dropped',
  /** pattern 平铺填充没有对应 IR paint。 */
  PATTERN_DROPPED: 'svg2ir_pattern_dropped',
  /** skewX/skewY 没有对应 IR transform 通道。 */
  SKEW_DROPPED: 'svg2ir_skew_dropped',
  /** IRTextContent 只有单色文本填充，渐变文字按中点色处理。 */
  TEXT_GRADIENT_FILL_FLATTENED: 'svg2ir_text_gradient_fill_flattened',
  /** IRTextContent 没有文本描边字段。 */
  TEXT_STROKE_DROPPED: 'svg2ir_text_stroke_dropped',
  /** IRTextContent 没有 text-decoration 字段。 */
  TEXT_DECORATION_DROPPED: 'svg2ir_text_decoration_dropped',
  /** Effects adapter 未获得调用方提供的字体文件，运行时可能使用 fallback。 */
  TEXT_FONT_NOT_SUPPLIED: 'svg2ir_text_font_not_supplied',
  /** ge-ir 导出阶段报告了规范化或保真降级。 */
  GE_EXPORT_DIAGNOSTIC: 'svg2ir_ge_export_diagnostic',
  /** clipPathUnits=objectBoundingBox:裁剪实现只接受 userSpaceOnUse。 */
  CLIP_PATH_UNITS_DROPPED: 'svg2ir_clip_path_units_dropped',
  /** clipPath 内显式 clip-rule/fill-rule 没有对应 IR mask 规则字段。 */
  CLIP_RULE_DROPPED: 'svg2ir_clip_rule_dropped',
  /** <g clip-path> 组级裁剪:当前仅支持元素级 clip-path 与组级 mask。 */
  GROUP_CLIP_PATH_DROPPED: 'svg2ir_group_clip_path_dropped',
  /** maskContentUnits=objectBoundingBox:mask 几何只接受 userSpaceOnUse。 */
  MASK_CONTENT_UNITS_DROPPED: 'svg2ir_mask_content_units_dropped',
  /** maskUnits / x/y/width/height 没有对应 IR mask region 字段。 */
  MASK_REGION_DROPPED: 'svg2ir_mask_region_dropped',
  /** mask-type=luminance/alpha:当前 IR mask 不保留该模式。 */
  MASK_TYPE_DROPPED: 'svg2ir_mask_type_dropped',
} as const;

/**
 * Diagnostic codes for SVG conversion and static layer export.
 *
 * @hidden
 * @inline
 */
export type SVG2IRWarningCode = (typeof SVG2IR_WARNING_CODES)[keyof typeof SVG2IR_WARNING_CODES];
