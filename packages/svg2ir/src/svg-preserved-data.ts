import type { IRAnimatedProperty, IRBezierPath, IRColor, IRVec3 } from '@galacean/animation-ir';

/**
 * SVG-specific rich-text information for one text span.
 *
 * @hidden
 * @inline
 */
export interface SVGPreservedTextSpan {
  text: string;
  fontSize?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  newLine: boolean;
  dx?: number;
  dxRaw?: string;
  dy?: number;
  dyRaw?: string;
}

/**
 * Rich-text information retained outside the source-neutral IR text layer.
 *
 * @hidden
 * @inline
 */
export interface SVGPreservedTextData {
  spans: SVGPreservedTextSpan[];
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic' | 'oblique';
  isPathText: boolean;
  deltaWyForRich?: number;
}

/**
 * SVG paint animation information retained outside the source-neutral IR.
 *
 * @hidden
 * @inline
 */
export type SVGPreservedPaintAnimation =
  | {
      kind: 'context';
      staticElementOpacity: number;
      layerOpacityMultiplier: number;
      paintOpacity: { fill: number; stroke: number };
      solidColorAlpha: { fill: number; stroke: number };
      gradientStopColorAlpha: { fill: number[]; stroke: number[] };
      geometryScale?: IRAnimatedProperty<IRVec3>;
    }
  | {
      kind: 'opacity';
      target: 'fill' | 'stroke';
      opacity: IRAnimatedProperty<number>;
      alphaBase: number;
    }
  | {
      kind: 'solid-color';
      target: 'fill' | 'stroke';
      color: IRAnimatedProperty<IRColor>;
    }
  | {
      kind: 'gradient-stop-color';
      target: 'fill' | 'stroke';
      paintIndex: number;
      stopIndex: number;
      color: IRAnimatedProperty<IRColor>;
    }
  | {
      kind: 'stroke-width';
      width: IRAnimatedProperty<number>;
    };

/**
 * Keyframed SVG shape paths retained outside the source-neutral IR.
 *
 * @hidden
 * @inline
 */
export interface SVGPreservedShapeAnimation {
  keyframes: Array<{ time: number; paths: IRBezierPath[] }>;
}

/**
 * Font family and resource URL included in a Galacean Effects scene.
 *
 * @hidden
 * @inline
 */
export interface SVGFontDefinition {
  /** Font family used by SVG text. */
  fontFamily: string;
  /** URL of the font resource. */
  fontURL: string;
}

/**
 * SVG-specific data associated with the IR layer IDs returned by {@link splitSVG}.
 *
 * Keep this sidecar with its IR scene when using SVG-specific GE or static layer processing.
 * The sidecar contains Maps; serialize their entries explicitly when storing it as JSON.
 */
export interface SVGPreservedData {
  /** Rich text indexed by IR layer ID. */
  textDataByLayerId: Map<string, SVGPreservedTextData>;
  /** Paint animations indexed by IR layer ID. */
  paintAnimationsByLayerId: Map<string, SVGPreservedPaintAnimation[]>;
  /** Shape path animations indexed by IR layer ID. */
  shapeAnimationsByLayerId?: Map<string, SVGPreservedShapeAnimation>;
}
