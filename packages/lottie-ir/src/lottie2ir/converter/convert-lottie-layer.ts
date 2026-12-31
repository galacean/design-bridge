import {
  IREndBehavior, type IRLayer, type IRLayerTime, type IRLayerType,
  type IRLocalBounds, type IRMask, type IRMatteMode, type IRPrecompTime,
} from '@galacean/animation-ir';
import type { Text } from '@lottie-animation-community/lottie-types';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type {
  LottieFont, LottieImageAsset, LottiePrecompAsset, LottieVisualLayer,
} from '../../conversion';
import { mapLottieBlendModeToIR } from '../../common/blend-mode';
import { parseHexColorToIR } from '../../common/color';
import { createLottieDiagnostic } from '../../common/conversion-diagnostic';
import { isRecord } from '../../common/json-normalization';
import { isFiniteNumber, toFiniteNumber } from '../parser/parse-lottie-property';
import { convertLottieMasks } from './convert-lottie-mask';
import { SHAPE_FEATURE_LABELS, convertLottieShapes } from './convert-lottie-shapes';
import { convertLottieTextGlyphs } from './convert-lottie-text-glyphs';
import { convertLottieText } from './convert-lottie-text';
import { convertLottieTransform, hasAnimatedAnchor } from './convert-lottie-transform';

interface CompositionFrameRange {
  inPoint: number;
  outPoint: number;
  width: number;
  height: number;
}

interface ConvertLottieLayerOptions {
  layer: LottieVisualLayer;
  rawLayer?: LottieVisualLayer;
  asset?: LottieImageAsset | LottiePrecompAsset;
  id: string;
  parentLayerId?: string;
  matte?: {
    sourceLayerId: string;
    mode: IRMatteMode;
    inverted?: boolean;
  };
  compositionRange: CompositionFrameRange;
  precompCompositionId?: string;
  fontAssetIdByName: ReadonlyMap<string, string>;
  fonts: LottieFont[];
  chars?: Text.CharacterData[];
}

interface ConvertLottieLayerResult {
  layer: IRLayer;
  diagnostics: ConversionDiagnostic[];
}

/**
 * Lowers one supported Lottie Layer after its parent, matte, and precomposition references have been resolved.
 *
 * Fidelity limitations are returned with the converted Layer for Scene-level diagnostic assembly.
 */
export function convertLottieLayer(options: ConvertLottieLayerOptions): ConvertLottieLayerResult {
  const { layer, asset, id } = options;
  const layerRecord = layer as unknown as Record<string, unknown>;
  const rawLayerRecord = (options.rawLayer ?? layer) as unknown as Record<string, unknown>;
  const hasGlyphs = layer.ty === 5 && options.chars != null && options.chars.length > 0;
  const glyphShapes = hasGlyphs
    ? convertLottieTextGlyphs(layer, options.fonts, options.chars ?? [])
    : undefined;
  const type = glyphShapes != null ? 'shape' : mapLottieLayerTypeToIR(layer);
  const diagnostics: ConversionDiagnostic[] = [];

  if (hasGlyphs && glyphShapes == null) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-text-glyphs',
      message: `Text layer '${layer.nm}' has missing or unsupported glyph outlines; using font-based text instead.`,
      layerInd: layer.ind,
    }));
  }
  const solidLayerColor = type === 'solid'
    ? parseHexColorToIR((layer as unknown as Record<string, unknown>)['sc'])
    : undefined;

  const parentLayerId = options.parentLayerId;
  const shapeLayer = layer.ty === 4 ? layer : undefined;
  const shapeConversion = shapeLayer != null ? convertLottieShapes(shapeLayer.shapes) : undefined;
  const textConversion = convertLottieText(layer, options.fontAssetIdByName);
  const maskConversion = convertLayerMask(layer);
  const transform = convertLottieTransform(layer);
  const { time, clippedOut } = buildTimeContext(layer, options.compositionRange);

  if (layer.ty === 0 && isRecord(layerRecord['tm'])) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-time-remap',
      message:
        `Precomposition layer '${layer['nm']}' uses time remapping (tm), which Animation IR preserves only ` +
        'in LottieToIRPreservedData; normalized playback uses linear precomposition timing.',
      layerInd: layer['ind'],
    }));
  }
  const expressionChannels = collectLayerExpressionChannels(rawLayerRecord);

  if (expressionChannels.length > 0) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-expression',
      message:
        `Layer '${layer['nm']}' uses Lottie expressions (${expressionChannels.join(', ')}) that Animation IR does ` +
        'not evaluate; conversion continued with authored static or keyframed values.',
      layerInd: layer['ind'],
      featureKinds: expressionChannels,
    }));
  }
  const unsupportedEffects = collectUnsupportedVisualEffects(layerRecord);

  if (unsupportedEffects.length > 0) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-layer-effect',
      message:
        `Layer '${layer['nm']}' contains unsupported Lottie layer effects (${unsupportedEffects.join(', ')}); ` +
        'effects are preserved only in LottieToIRPreservedData and ignored in normalized IR.',
      layerInd: layer['ind'],
      featureKinds: unsupportedEffects,
    }));
  }
  const unsupportedStyles = collectUnsupportedLayerStyles(layerRecord);

  if (unsupportedStyles.length > 0) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-layer-style',
      message:
        `Layer '${layer['nm']}' contains unsupported Lottie layer styles (${unsupportedStyles.join(', ')}); ` +
        'layer styles are preserved only in LottieToIRPreservedData and ignored in normalized IR.',
      layerInd: layer['ind'],
      featureKinds: unsupportedStyles,
    }));
  }
  if (type === 'text' && textConversion?.hasUnsupportedAnimators === true) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-text-animator',
      message:
        `Text layer '${layer['nm']}' uses unsupported Lottie text range animators (t.a); ` +
        'only static full-range fill color overrides are lowered to Animation IR.',
      layerInd: layer['ind'],
    }));
  }
  if (hasAnimatedAnchor(layer)) {
    diagnostics.push(createLottieDiagnostic({
      code: 'animated-anchor-fallback',
      message:
        `Layer '${layer['nm']}' has an animated anchor, but Animation IR supports only static anchors; ` +
        'conversion continued with the first-frame value.',
      layerInd: layer['ind'],
    }));
  }
  if (maskConversion.unsupportedFeatures.length > 0) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-mask',
      message:
        `Layer '${layer['nm']}' contains mask features unsupported by Animation IR: ` +
        `${maskConversion.unsupportedFeatures.join(', ')}. The authored mask was ignored and conversion continued.`,
      layerInd: layer['ind'],
      featureKinds: maskConversion.unsupportedFeatures,
    }));
  }
  if (shapeConversion != null && shapeConversion.approximatedFeatures.length > 0) {
    diagnostics.push(createLottieDiagnostic({
      code: 'animated-gradient-fallback',
      message: `Layer '${layer['nm']}' contains an animated gradient; only its first keyframe is preserved.`,
      layerInd: layer['ind'],
      featureKinds: shapeConversion.approximatedFeatures,
    }));
  }
  if (shapeConversion != null && shapeConversion.unsupportedFeatures.length > 0) {
    const featureNames = shapeConversion.unsupportedFeatures.map(type => SHAPE_FEATURE_LABELS[type] ?? type).sort();

    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-shape-feature',
      message:
        `Layer '${layer['nm']}' contains unsupported shape features: ${featureNames.join(', ')}. ` +
        'Conversion continued with supported geometry and styles.',
      layerInd: layer['ind'],
      featureKinds: shapeConversion.unsupportedFeatures,
    }));
  }
  if (
    shapeConversion != null && shapeLayer != null && shapeLayer.shapes.length > 0 &&
    !shapeConversion.hasRenderableGeometry
  ) {
    diagnostics.push(createLottieDiagnostic({
      code: 'unsupported-shape-type',
      message:
        `Layer '${layer['nm']}' has unsupported shape geometry; ` +
      'supported types are ellipse, rectangle, star, and polygon.',
      layerInd: layer['ind'],
    }));
  }

  // Invalid or disjoint parent bounds make the layer invisible.
  if (clippedOut) {
    transform.opacity = { type: 'static', value: 0 };
  }

  // Lottie layers with `td: 1` act solely as track matte sources and are not rendered directly.
  const isHiddenMatteSource = layerRecord['td'] === 1;

  const convertedLayer = {
    id,
    ...(layer.nm != null && { name: layer.nm }),
    type,
    time,
    ...(parentLayerId != null && { parentId: parentLayerId }),
    ...(options.matte != null && { matte: options.matte }),
    visible: layer.hd !== true && !isHiddenMatteSource,
    ...(type === 'image' && asset != null && { content: { assetId: asset.id } }),
    ...(type === 'solid' && solidLayerColor != null && { content: { color: solidLayerColor } }),
    ...(type === 'text' && textConversion != null && { content: textConversion.content }),
    ...(type === 'shape' && { content: { shapes: glyphShapes ?? shapeConversion?.shapes ?? [] } }),
    ...(type === 'precomp' && options.precompCompositionId != null && {
      content: {
        compositionId: options.precompCompositionId,
        clipToBounds: true,
        endBehavior: IREndBehavior.Destroy,
      },
    }),
    transform,
    blendMode: mapLottieBlendModeToIR(layerRecord['bm']),
    ...(maskConversion.masks.length > 0 && { masks: maskConversion.masks }),
  } as IRLayer;

  const localBounds = computeLottieLocalBounds(
    convertedLayer,
    layer,
    asset,
    textConversion?.localBounds,
    options.compositionRange,
  );

  if (localBounds != null) {
    convertedLayer.localBounds = localBounds;
  }

  return { layer: convertedLayer, diagnostics };
}

function computeLottieLocalBounds(
  node: IRLayer,
  sourceLayer: LottieVisualLayer,
  asset: LottieImageAsset | LottiePrecompAsset | undefined,
  textBounds: IRLocalBounds | undefined,
  compositionRange: CompositionFrameRange,
): IRLocalBounds | undefined {
  if (node.type === 'image' || node.type === 'precomp') {
    const sourceRecord = sourceLayer as unknown as Record<string, unknown>;
    const assetRecord = asset as unknown as Record<string, unknown> | undefined;
    const rawSourceW = toFiniteNumber(sourceRecord['w'], 0);
    const rawSourceH = toFiniteNumber(sourceRecord['h'], 0);
    const width = rawSourceW > 0 ? rawSourceW : toFiniteNumber(assetRecord?.['w'], 0);
    const height = rawSourceH > 0 ? rawSourceH : toFiniteNumber(assetRecord?.['h'], 0);

    if (width > 0 && height > 0) {
      return { x: 0, y: 0, width, height };
    }
    if (node.type === 'image') {
      return {
        x: 0,
        y: 0,
        width: Math.max(1, compositionRange.width),
        height: Math.max(1, compositionRange.height),
      };
    }
  }

  if (node.type === 'solid') {
    const sourceRecord = sourceLayer as unknown as Record<string, unknown>;
    const width = toFiniteNumber(sourceRecord['sw'], 0);
    const height = toFiniteNumber(sourceRecord['sh'], 0);

    if (width > 0 && height > 0) {
      return { x: 0, y: 0, width, height };
    }
  }

  if (node.type === 'shape') {
    const sourceRecord = sourceLayer as unknown as Record<string, unknown>;
    const width = toFiniteNumber(sourceRecord['w'], 0);
    const height = toFiniteNumber(sourceRecord['h'], 0);

    return width > 0 && height > 0 ? { x: 0, y: 0, width, height } : undefined;
  }

  if (node.type === 'text') {
    return textBounds;
  }

  return undefined;
}

/** Analyzes authored masks; precomposition clipping remains in `content.clipToBounds`. */
function convertLayerMask(layer: LottieVisualLayer): { masks: IRMask[]; unsupportedFeatures: string[] } {
  const layerRecord = layer as unknown as Record<string, unknown>;

  if (layerRecord['hasMask'] === true && layerRecord['masksProperties'] != null) {
    return convertLottieMasks(layerRecord['masksProperties']);
  }

  return { masks: [], unsupportedFeatures: [] };
}

function mapLottieLayerTypeToIR(layer: LottieVisualLayer): IRLayerType {
  switch (layer.ty) {
    case 0:
      return 'precomp';
    case 1:
      return 'solid';
    case 2:
      return 'image';
    case 3:
      return 'null';
    case 4:
      return 'shape';
    case 5:
      return 'text';
    default:
      throw new Error('Unsupported Lottie layer type.');
  }
}

/** Clips Layer activation to its parent Composition and maps Precomp `st` and `sr` into source time. */
function buildTimeContext(
  layer: LottieVisualLayer,
  compositionRange: CompositionFrameRange,
): { time: IRLayerTime | IRPrecompTime; clippedOut: boolean } {
  const rawIp = toFiniteNumber(layer.ip, 0);
  const rawOp = toFiniteNumber(layer.op, 0);

  let inFrame = rawIp;
  let outFrame = rawOp;
  const rangeValid = isFiniteNumber(compositionRange.inPoint) && isFiniteNumber(compositionRange.outPoint);
  let clippedOut = !rangeValid;

  if (rangeValid) {
    const clippedStart = Math.max(rawIp, compositionRange.inPoint);
    const clippedEnd = Math.min(rawOp, compositionRange.outPoint);

    if (clippedEnd > clippedStart) {
      inFrame = clippedStart;
      outFrame = clippedEnd;
    } else {
      // Preserve the clipped boundary while marking the layer invisible.
      inFrame = clippedStart;
      outFrame = clippedStart;
      clippedOut = true;
    }
  }

  const sourceRecord = layer as unknown as Record<string, unknown>;
  const rawStretch = sourceRecord['sr'];
  const stretch = typeof rawStretch === 'number' && Number.isFinite(rawStretch) && rawStretch > 0 ? rawStretch : 1;
  const rawStartFrame = sourceRecord['st'];
  const startFrame = typeof rawStartFrame === 'number' && Number.isFinite(rawStartFrame) ? rawStartFrame : 0;
  const sourceStartFrame = (inFrame - startFrame) / stretch;

  return {
    time: {
      inFrame,
      outFrame,
      ...(layer.ty === 0 && { sourceStartFrame }),
      ...(layer.ty === 0 && stretch !== 1 && { stretch }),
    },
    clippedOut,
  };
}

const LOTTIE_VISUAL_EFFECT_LABELS: Readonly<Record<number, string>> = {
  20: 'tint',
  21: 'fill',
  22: 'stroke',
  23: 'tritone',
  24: 'pro-levels',
  25: 'drop-shadow',
  26: 'matte3',
  29: 'gaussian-blur',
};

const LOTTIE_LAYER_STYLE_LABELS: Readonly<Record<number, string>> = {
  0: 'stroke',
  1: 'drop-shadow',
  2: 'inner-shadow',
  3: 'outer-glow',
  4: 'inner-glow',
  5: 'bevel-emboss',
  6: 'satin',
  7: 'color-overlay',
  8: 'gradient-overlay',
};

function hasPropertyExpression(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value['x'] === 'string' &&
    value['x'].trim() !== '' &&
    ('k' in value || 'a' in value || 'ix' in value)
  );
}

function hasTextExpressionSelector(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value['x'] === 'string' &&
    value['x'].trim() !== '' &&
    ('t' in value || 'b' in value)
  );
}

function containsNestedExpression(value: unknown, includeTextExpressionSelector = false): boolean {
  if (Array.isArray(value)) {
    return value.some(entry => containsNestedExpression(entry, includeTextExpressionSelector));
  }
  if (!isRecord(value)) {
    return false;
  }
  if (hasPropertyExpression(value) || (includeTextExpressionSelector && hasTextExpressionSelector(value))) {
    return true;
  }

  return Object.values(value).some(entry => containsNestedExpression(entry, includeTextExpressionSelector));
}

function collectLayerExpressionChannels(layerRecord: Record<string, unknown>): string[] {
  const channels: string[] = [];
  const ks = layerRecord['ks'];

  if (isRecord(ks)) {
    for (const key of ['a', 'p', 's', 'r', 'rx', 'ry', 'rz', 'o', 'sk', 'sa']) {
      const channel = ks[key];

      if (!isRecord(channel)) {
        continue;
      }
      if (hasPropertyExpression(channel)) {
        channels.push(`ks.${key}`);
        continue;
      }
      if (key === 'p' && channel['s'] === true) {
        for (const axis of ['x', 'y', 'z']) {
          if (hasPropertyExpression(channel[axis])) {
            channels.push(`ks.p.${axis}`);
          }
        }
      }
    }
  }
  for (const section of ['shapes', 't', 'masksProperties', 'tm']) {
    if (section in layerRecord && containsNestedExpression(layerRecord[section], section === 't')) {
      channels.push(section);
    }
  }

  return channels;
}

/** Collects enabled visual Lottie effects; skips `ty: 5` custom/expression slider containers ignored by lottie-web. */
function collectUnsupportedVisualEffects(layerRecord: Record<string, unknown>): string[] {
  const effects = layerRecord['ef'];

  if (!Array.isArray(effects) || effects.length === 0) {
    return [];
  }
  const labels = new Set<string>();

  for (const entry of effects) {
    if (!isRecord(entry) || entry['en'] === 0) {
      continue;
    }
    const effectType = entry['ty'];

    if (typeof effectType !== 'number' || !Number.isInteger(effectType) || effectType === 5) {
      continue;
    }
    labels.add(LOTTIE_VISUAL_EFFECT_LABELS[effectType] ?? `effect-type-${effectType}`);
  }

  return [...labels].sort();
}

function collectUnsupportedLayerStyles(layerRecord: Record<string, unknown>): string[] {
  const styles = layerRecord['sy'];

  if (!Array.isArray(styles) || styles.length === 0) {
    return [];
  }
  const labels = new Set<string>();

  for (const entry of styles) {
    if (!isRecord(entry) || entry['en'] === 0) {
      continue;
    }
    const styleType = entry['ty'];
    const label = typeof styleType === 'number' && Number.isInteger(styleType)
      ? (LOTTIE_LAYER_STYLE_LABELS[styleType] ?? `style-type-${styleType}`)
      : 'layer-style';

    labels.add(label);
  }

  return [...labels].sort();
}
