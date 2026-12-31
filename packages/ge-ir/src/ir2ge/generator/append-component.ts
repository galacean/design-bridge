import type {
  IRAnimatedProperty, IRPropertyValue, IRColor, IRBezierPath, IRLayer,
  IRShape, IRShapePaint, IRShapeStroke, IRTextLayer,
} from '@galacean/animation-ir';
import {
  IRPaintType, IRLineCap, IRLineJoin, IRShapePrimitiveType, IRTextureScaleMode,
  IRTrimPathMode,
} from '@galacean/animation-ir';
import { getIRResourceSourceUrl, type ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import {
  type BlendingMode, DataType, type DataPath, FillType, LineCap, LineJoin,
  RenderMode, type RGBAColorValue, ShapePrimitiveType, type SplitParameter, TextAlignment,
  TextOverflow, TextSizeMode, TextWeight, TexturePaintScaleMode, TrimPathMode, ValueType,
} from '@galacean/effects-specification';
import { toDataPath } from '../../common/data-path';
import { TEXT_WORLD_UNITS_PER_PIXEL } from '../../common/coordinate-mapping';
import { createId } from '../../common/id';
import { normalizeJSONValue } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import { mapSourceRectToGESplit } from '../../common/sprite-split';
import { mapBlendModeToGE } from '../mapping';
import { getLayerLocalBounds } from '../converter/transform';
import type { GeneratedComponentData, LayerGenerationContext } from '../types';
import type { EffectsSpriteSplit, EffectsTextureSheetAnimation } from '../../preserved-data';
import { hasAnimatedScalarVariation, sampleScalarPropertyRightLimit } from '../../common/scalar-curve';
import {
  mapIRGradientEndpointsToGEUV, resolveInitialShapeGradientBounds, type ShapeLocalPixelBounds,
} from '../../common/shape-gradient';
import { bridgeCompoundCutoutPaths } from '../converter/bridge-compound-paths';
import { hasAnimatedVec2Variation } from '../converter/shape-property-curves';
import { appendParticleComponent } from './append-particle-component';
import {
  copyPreservedMaskToComponent, registerGETexture, resolveComponentId,
  restoreComponentRenderData, shouldDisableComponent,
} from './component-preservation';

export function resolveGELayerBlending(
  layer: IRLayer,
  ctx: LayerGenerationContext,
): BlendingMode | undefined {
  const blending = mapBlendModeToGE(layer.blendMode);

  if (layer.blendMode != null && layer.blendMode !== 'normal' && blending == null) {
    const sourceInfo = ctx.sourceLayerByExpandedId?.get(layer.id);
    const diagCompositionId = sourceInfo?.compositionId ?? ctx.ir.id;
    const diagLayerId = sourceInfo?.layerId ?? layer.id;
    const path =
      `$.compositions[id=${JSON.stringify(diagCompositionId)}].layers[id=${JSON.stringify(diagLayerId)}].blendMode`;

    if (!ctx.diagnostics.some(diag => diag.code === 'GE_BLEND_MODE_UNSUPPORTED' && diag.path === path)) {
      ctx.diagnostics.push({
        code: 'GE_BLEND_MODE_UNSUPPORTED',
        severity: 'warning',
        action: 'approximated',
        path,
        sourceId: diagLayerId,
        feature: 'blend-mode',
        message: `GE does not support blend mode '${layer.blendMode}'; fell back to normal alpha blending.`,
      });
    }
  }

  return blending;
}

export function appendComponent(
  layer: IRLayer,
  itemId: string,
  anchorScaleX: number,
  anchorScaleY: number,
  ctx: LayerGenerationContext,
): string | undefined {
  switch (layer.type) {
    case 'image':
    case 'solid':
      return appendSpriteComponent(layer, itemId, anchorScaleX, anchorScaleY, ctx);
    case 'text':
      return appendTextComponent(layer, itemId, anchorScaleX, anchorScaleY, ctx);
    case 'particle':
      return appendParticleComponent(layer, itemId, ctx);
    default:
      return undefined;
  }
}

function appendSpriteComponent(
  layer: IRLayer,
  itemId: string,
  anchorScaleX: number,
  anchorScaleY: number,
  ctx: LayerGenerationContext,
): string {
  const componentId = resolveComponentId(layer, ctx);
  const blending = resolveGELayerBlending(layer, ctx);
  const layerData = ctx.layerDataById[layer.id];
  const spriteSplits = layerData?.spriteSplits;
  const splits = spriteSplits?.map(copySpriteSplit) ??
    (layer.type === 'image' && layer.content.sourceRect != null
      ? [mapSourceRectToGESplit(layer.content.sourceRect)]
      : undefined);
  const textureSheetAnimation = layerData?.textureSheetAnimation ??
    (layer.type === 'image' && layer.content.spriteSheet != null
      ? mapSpriteSheetToGE(layer.content.spriteSheet)
      : undefined);
  const cycleFrames = layerData?.textureSheetAnimation == null && layer.type === 'image'
    ? layer.content.spriteSheet?.cycleFrames
    : undefined;
  const activationFrames = layer.time.outFrame - layer.time.inFrame;
  const componentDuration = cycleFrames != null && Math.abs(cycleFrames - activationFrames) > 1e-6
    ? roundNumber(cycleFrames / ctx.frameRate, 4)
    : undefined;
  const normalizedColor = layer.type === 'solid' ? layer.content.color : layerData?.spriteStartColor;
  const startColor: RGBAColorValue =
    normalizedColor != null
      ? [
          roundNumber(normalizedColor[0], 4),
          roundNumber(normalizedColor[1], 4),
          roundNumber(normalizedColor[2], 4),
          roundNumber(normalizedColor[3], 4),
        ]
      : [1, 1, 1, 1];

  let textureDataPath: DataPath | undefined;

  const imageAsset = layer.type === 'image' ? ctx.imageAssetById.get(layer.content.assetId) : undefined;
  const textureUrl = imageAsset == null ? undefined : getIRResourceSourceUrl(imageAsset.source);

  if (textureUrl != null && textureUrl !== '' && textureUrl !== 'mask://placeholder') {
    textureDataPath = registerGETexture(ctx.collector, textureUrl, ctx.textureCache, layerData?.spriteTexture, {
      fallbackSize: {
        width: layer.localBounds?.width,
        height: layer.localBounds?.height,
      },
      diagnostics: ctx.diagnostics,
      diagnosticPath: `$.compositions[id=${JSON.stringify(ctx.ir.id)}].layers[id=${JSON.stringify(layer.id)}].content.assetId`,
      sourceId: layer.id,
    });
  }

  const useLegacyMultiSplits = splits != null && splits.length > 1;
  let spriteDataPath: DataPath | undefined;

  if (!useLegacyMultiSplits && (textureDataPath != null || splits?.length === 1)) {
    const firstSplit = splits?.[0];
    const hasCustomRect = firstSplit != null && (
      firstSplit[0] !== 0 || firstSplit[1] !== 0 || firstSplit[2] !== 1 || firstSplit[3] !== 1
    );
    const spriteId = createId();

    ctx.collector.miscs.push({
      id: spriteId,
      dataType: DataType.Sprite,
      ...(textureDataPath != null && { texture: textureDataPath }),
      ...(hasCustomRect && { rect: [firstSplit[0], firstSplit[1], firstSplit[2], firstSplit[3]] }),
      ...(firstSplit?.[4] === 1 && { rotation: 1 }),
    });
    spriteDataPath = toDataPath(spriteId);
  }

  const component: GeneratedComponentData = {
    id: componentId,
    dataType: DataType.SpriteComponent,
    item: toDataPath(itemId),
    ...(shouldDisableComponent(layer, ctx) && { enabled: false }),
    ...(spriteDataPath != null && { sprite: spriteDataPath }),
    options: { startColor },
    ...(componentDuration != null && { duration: componentDuration }),
    ...(useLegacyMultiSplits && { splits }),
    ...(textureSheetAnimation != null && {
      textureSheetAnimation: normalizeJSONValue(textureSheetAnimation),
    }),
    renderer: {
      renderMode: RenderMode.MESH,
      ...(blending !== undefined && { blending }),
      ...(useLegacyMultiSplits && textureDataPath != null && { texture: textureDataPath }),
    },
  };

  const isNonDefaultAnchor = Math.abs(anchorScaleX - 0.5) > 0.001 || Math.abs(anchorScaleY - 0.5) > 0.001;

  if (isNonDefaultAnchor) {
    (component['renderer'] as Record<string, unknown>)['anchor'] = [
      roundNumber(anchorScaleX, 4),
      roundNumber(anchorScaleY, 4),
    ];
  }

  copyPreservedMaskToComponent(layer, component, ctx);
  restoreComponentRenderData(layer, component, ctx);
  ctx.collector.components.push(component);

  return componentId;
}

function copySpriteSplit(split: EffectsSpriteSplit): SplitParameter {
  return [split[0], split[1], split[2], split[3], split[4]];
}

function mapSpriteSheetToGE(
  spriteSheet: NonNullable<Extract<IRLayer, { type: 'image' }>['content']['spriteSheet']>,
): EffectsTextureSheetAnimation {
  return {
    row: spriteSheet.rows,
    col: spriteSheet.columns,
    ...(spriteSheet.totalFrames != null && { total: spriteSheet.totalFrames }),
    animate: spriteSheet.animate !== false,
    ...(spriteSheet.loop != null && { loop: spriteSheet.loop }),
  };
}

function appendTextComponent(
  layer: IRTextLayer,
  itemId: string,
  anchorScaleX: number,
  anchorScaleY: number,
  ctx: LayerGenerationContext,
): string {
  const textInfo = layer.content;
  const fontAsset = ctx.fontAssetById.get(textInfo.fontAssetId);

  if (fontAsset == null) {
    throw new TypeError(`[ge-ir] Text layer '${layer.id}' references a missing Font Asset: ${textInfo.fontAssetId}`);
  }

  const componentId = resolveComponentId(layer, ctx);
  const blending = resolveGELayerBlending(layer, ctx);
  const textureSheetAnimation = ctx.layerDataById[layer.id]?.textureSheetAnimation;
  const textColor: RGBAColorValue = [
    roundNumber(textInfo.color[0], 4),
    roundNumber(textInfo.color[1], 4),
    roundNumber(textInfo.color[2], 4),
    textInfo.color[3],
  ];
  const { width: layerWidth, height: layerHeight } = getLayerLocalBounds(layer);
  const textWidth = layerWidth;
  const textHeight = Math.max(layerHeight, textInfo.lineHeight);
  const textSizeW = roundNumber(TEXT_WORLD_UNITS_PER_PIXEL * layerWidth, 4);
  const textSizeH = roundNumber(TEXT_WORLD_UNITS_PER_PIXEL * layerHeight, 4);
  const textSizeMode = textInfo.sizeMode ?? 'fixed';

  const component: GeneratedComponentData = {
    id: componentId,
    dataType: DataType.TextComponent,
    item: toDataPath(itemId),
    ...(shouldDisableComponent(layer, ctx) && { enabled: false }),
    options: {
      text: textInfo.text,
      fontSize: textInfo.fontSize,
      textColor,
      fontFamily: ctx.fontFamilyByAssetId?.get(fontAsset.id) ?? fontAsset.family,
      fontWeight: mapFontWeightToGE(fontAsset.weight),
      textAlign:
        textInfo.textAlign === 'center'
          ? TextAlignment.middle
          : textInfo.textAlign === 'right'
            ? TextAlignment.right
            : TextAlignment.left,
      fontStyle: fontAsset.style,
      letterSpace: textInfo.letterSpacing,
      lineHeight: textInfo.lineHeight,
      textWidth,
      textHeight,
      ...mapTextSizeModeToGE(textSizeMode),
      ...mapTextOverflowToGE(textSizeMode, textInfo),
      size: [textSizeW, textSizeH],
    },
    ...(textureSheetAnimation != null && {
      textureSheetAnimation: normalizeJSONValue(textureSheetAnimation),
    }),
    renderer: {
      renderMode: RenderMode.MESH,
      anchor: [anchorScaleX, anchorScaleY],
      ...(blending !== undefined && { blending }),
    },
  };

  copyPreservedMaskToComponent(layer, component, ctx);
  restoreComponentRenderData(layer, component, ctx);
  ctx.collector.components.push(component);

  return componentId;
}

function mapTextSizeModeToGE(sizeMode: NonNullable<IRTextLayer['content']['sizeMode']>): Record<string, unknown> {
  switch (sizeMode) {
    case 'auto-width':
      return { autoResize: TextSizeMode.autoWidth };
    case 'auto-height':
      return { autoResize: TextSizeMode.autoHeight };
    case 'fixed':
      return { autoResize: TextSizeMode.fixed };
  }
}

function mapTextOverflowToGE(
  sizeMode: NonNullable<IRTextLayer['content']['sizeMode']>,
  textInfo: IRTextLayer['content'],
): { textOverflow?: TextOverflow } {
  if (sizeMode === 'auto-width') {
    return {};
  }
  switch (textInfo.overflow) {
    case 'ellipsis':
      return { textOverflow: TextOverflow.ellipsis };
    case 'clip':
      return { textOverflow: TextOverflow.clip };
    case 'shrink':
      return { textOverflow: TextOverflow.display };
    case 'visible':
      return textInfo.wrap === true
        ? { textOverflow: TextOverflow.visible }
        : sizeMode === 'fixed'
          ? { textOverflow: TextOverflow.display }
          : {};
    case undefined:
      // GE defaults omitted textOverflow to clip, which wraps and crops trailing glyphs
      // when fallback fonts render wider than textWidth. Use display (shrink-to-fit
      // without reflow) for non-wrapping fixed text boxes.
      return sizeMode === 'fixed' && textInfo.wrap !== true
        ? { textOverflow: TextOverflow.display }
        : {};
  }
}

function mapFontWeightToGE(weight: number): TextWeight | number {
  if (weight === 400) {
    return TextWeight.normal;
  }
  if (weight === 700) {
    return TextWeight.bold;
  }
  if (weight === 300) {
    return TextWeight.lighter;
  }

  return weight;
}

export function readInitialShapeProperty<T extends IRPropertyValue>(property: IRAnimatedProperty<T>): T {
  if (property.type === 'static') {
    return property.value;
  }

  return property.keyframes[0].value;
}

export function buildShapeOptions(
  shapeData: IRShape,
  ratio: number,
  ctx?: LayerGenerationContext,
  renderStyle?: ShapeRenderStyle,
  layerId?: string,
  shapeIndex = 0,
  initialFrame?: number,
): Record<string, unknown> {
  const options: Record<string, unknown> = {
    type: mapShapePrimitiveType(shapeData.primitiveType),
  };

  const fills = renderStyle?.fills ?? shapeData.fills;
  const strokes = renderStyle?.strokes ?? shapeData.strokes;

  switch (shapeData.primitiveType) {
    case IRShapePrimitiveType.Custom: {
      const initialPaths = readInitialShapeProperty(shapeData.customPaths);
      const canBridgeHoles =
        fills.length > 0 &&
        strokes.length === 0 &&
        shapeData.trimPath == null &&
        shapeData.customPaths.type === 'static' &&
        initialPaths.length > 1;
      const emittedPaths = renderStyle?.bridgedPaths != null
        ? renderStyle.bridgedPaths
        : canBridgeHoles
          ? bridgeCompoundCutoutPaths(initialPaths, shapeData.fillRule)
          : initialPaths;

      Object.assign(options, mapCustomPaths(emittedPaths, ratio));

      break;
    }
    case IRShapePrimitiveType.Rectangle:
      options['width'] = roundNumber(readInitialShapeProperty(shapeData.width) * ratio, 4);
      options['height'] = roundNumber(readInitialShapeProperty(shapeData.height) * ratio, 4);
      options['roundness'] = mapRectangleCornerRadiusToGERoundness(shapeData);

      break;
    case IRShapePrimitiveType.Ellipse:
      options['xRadius'] = roundNumber(readInitialShapeProperty(shapeData.xRadius) * ratio, 4);
      options['yRadius'] = roundNumber(readInitialShapeProperty(shapeData.yRadius) * ratio, 4);

      break;
    case IRShapePrimitiveType.Polygon:
      options['pointCount'] = shapeData.pointCount;
      options['radius'] = roundNumber(readInitialShapeProperty(shapeData.radius) * ratio, 4);
      options['roundness'] = shapeData.roundness == null ? 0 : readInitialShapeProperty(shapeData.roundness);

      break;
    case IRShapePrimitiveType.Star:
      options['pointCount'] = shapeData.pointCount;
      options['innerRadius'] = roundNumber(readInitialShapeProperty(shapeData.innerRadius) * ratio, 4);
      options['outerRadius'] = roundNumber(readInitialShapeProperty(shapeData.outerRadius) * ratio, 4);
      options['innerRoundness'] = shapeData.innerRoundness == null
        ? 0
        : readInitialShapeProperty(shapeData.innerRoundness);
      options['outerRoundness'] = shapeData.outerRoundness == null
        ? 0
        : readInitialShapeProperty(shapeData.outerRoundness);

      break;
  }

  if (hasAnimatedVec2Variation(shapeData.position)) {
    const initialPosition = readInitialShapeProperty(shapeData.position);

    options['transform'] = {
      position: {
        x: roundNumber(initialPosition[0] * ratio, 4),
        y: roundNumber(-initialPosition[1] * ratio, 4),
        z: 0,
      },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };
  }

  if (shapeData.trimPath != null && (fills.length > 0 || strokes.length > 0)) {
    const start = shapeData.trimPath.start == null ? 0 : readInitialShapeProperty(shapeData.trimPath.start);
    const end = shapeData.trimPath.end == null ? 1 : readInitialShapeProperty(shapeData.trimPath.end);
    const offset = shapeData.trimPath.offset == null ? 0 : readInitialShapeProperty(shapeData.trimPath.offset);
    const mode = shapeData.trimPath.mode === IRTrimPathMode.Sequential
      ? TrimPathMode.Sequential
      : TrimPathMode.Synchronized;
    const trimPathData = {
      start: roundNumber(start, 4),
      end: roundNumber(end, 4),
      offset: roundNumber(offset, 4),
      mode,
    };

    if (strokes.length > 0) {
      options['strokeTrimPath'] = trimPathData;
    }
    if (fills.length > 0) {
      options['fillTrimPath'] = { ...trimPathData };
    }
  }

  const strokeStyle = strokes[0];
  const strokeWidthPx = strokeStyle != null ? readInitialShapeProperty(strokeStyle.width) : 0;
  const shapeBounds = resolveInitialShapeGradientBounds(shapeData, strokeStyle?.width, 0.5, initialFrame);

  options['fills'] = fills.map((fill, index) =>
    mapShapePaint(fill, shapeBounds, ctx, layerId, shapeIndex, `fills[${index}]`, initialFrame),
  );
  options['strokes'] = strokes.map((stroke, index) =>
    mapShapePaint(stroke.paint, shapeBounds, ctx, layerId, shapeIndex, `strokes[${index}].paint`, initialFrame),
  );

  if (strokeStyle != null) {
    options['strokeWidth'] = roundNumber(strokeWidthPx * ratio, 4);
    options['strokeCap'] = mapLineCap(strokeStyle.cap);
    options['strokeJoin'] = mapLineJoin(strokeStyle.join);
  } else {
    // GE ShapeComponent defaults an omitted strokeWidth to 1 world unit and still tessellates
    // stroke geometry whenever strokeWidth > 0, even if strokes is empty.
    options['strokeWidth'] = 0;
  }

  return options;
}

export interface ShapeRenderStyle {
  fills: IRShapePaint[];
  strokes: IRShapeStroke[];
  bridgedPaths?: IRBezierPath[];
}

/** Split only when GE's component-level stroke geometry would lose an authored style or compound cutout fill. */
export function buildShapeRenderStyles(shape: IRShape): ShapeRenderStyle[] {
  const styles: ShapeRenderStyle[] = [];
  const bridgedCutoutPaths =
    shape.primitiveType === IRShapePrimitiveType.Custom &&
    shape.fills.length > 0 &&
    shape.strokes.length > 0 &&
    shape.trimPath == null &&
    shape.customPaths.type === 'static' &&
    shape.customPaths.value.length > 1
      ? bridgeCompoundCutoutPaths(shape.customPaths.value, shape.fillRule)
      : undefined;
  const needsSeparateCutoutFill =
    shape.primitiveType === IRShapePrimitiveType.Custom &&
    shape.customPaths.type === 'static' &&
    bridgedCutoutPaths != null &&
    bridgedCutoutPaths !== shape.customPaths.value;

  if (needsSeparateCutoutFill) {
    styles.push({ fills: shape.fills, strokes: [], bridgedPaths: bridgedCutoutPaths });
  }

  for (const stroke of shape.strokes) {
    const previous = styles[styles.length - 1];

    if (previous != null && previous.strokes.length > 0 && hasSameStrokeGeometry(previous.strokes[0], stroke)) {
      previous.strokes.push(stroke);
    } else {
      styles.push({ fills: styles.length === 0 ? shape.fills : [], strokes: [stroke] });
    }
  }

  return styles.length > 0 ? styles : [{ fills: shape.fills, strokes: [] }];
}

function hasSameStrokeGeometry(left: IRShapeStroke, right: IRShapeStroke): boolean {
  return left.cap === right.cap && left.join === right.join &&
    JSON.stringify(normalizeJSONValue(left.width)) === JSON.stringify(normalizeJSONValue(right.width));
}

function mapRectangleCornerRadiusToGERoundness(shape: Extract<IRShape, { primitiveType: 'rectangle' }>): number {
  const maxRadius = Math.min(readInitialShapeProperty(shape.width), readInitialShapeProperty(shape.height)) / 2;

  if (maxRadius <= 0 || shape.cornerRadius == null) {
    return 0;
  }

  return roundNumber(Math.min(Math.max(readInitialShapeProperty(shape.cornerRadius) / maxRadius, 0), 1) * 100, 4);
}

const SHAPE_PRIMITIVE_TYPE_TO_GE: Record<IRShape['primitiveType'], ShapePrimitiveType> = {
  [IRShapePrimitiveType.Custom]: ShapePrimitiveType.Custom,
  [IRShapePrimitiveType.Rectangle]: ShapePrimitiveType.Rectangle,
  [IRShapePrimitiveType.Ellipse]: ShapePrimitiveType.Ellipse,
  [IRShapePrimitiveType.Polygon]: ShapePrimitiveType.Polygon,
  [IRShapePrimitiveType.Star]: ShapePrimitiveType.Star,
};

const FILL_TYPE_TO_GE: Record<IRShapePaint['type'], FillType> = {
  [IRPaintType.Solid]: FillType.Solid,
  [IRPaintType.LinearGradient]: FillType.GradientLinear,
  [IRPaintType.RadialGradient]: FillType.GradientRadial,
  [IRPaintType.AngularGradient]: FillType.GradientAngular,
  [IRPaintType.Texture]: FillType.Texture,
};

const TEXTURE_SCALE_MODE_TO_GE: Record<IRTextureScaleMode, TexturePaintScaleMode> = {
  [IRTextureScaleMode.Fill]: TexturePaintScaleMode.Fill,
  [IRTextureScaleMode.Fit]: TexturePaintScaleMode.Fit,
  [IRTextureScaleMode.Crop]: TexturePaintScaleMode.Crop,
  [IRTextureScaleMode.Tile]: TexturePaintScaleMode.Tile,
};

const LINE_CAP_TO_GE: Record<string, LineCap> = {
  [IRLineCap.Butt]: LineCap.Butt,
  [IRLineCap.Round]: LineCap.Round,
  [IRLineCap.Square]: LineCap.Square,
};

const LINE_JOIN_TO_GE: Record<string, LineJoin> = {
  [IRLineJoin.Round]: LineJoin.Round,
  [IRLineJoin.Bevel]: LineJoin.Bevel,
  [IRLineJoin.Miter]: LineJoin.Miter,
};

function mapShapePrimitiveType(primitiveType: IRShape['primitiveType']): ShapePrimitiveType {
  return SHAPE_PRIMITIVE_TYPE_TO_GE[primitiveType];
}

function mapLineCap(lineCap: string): LineCap {
  return LINE_CAP_TO_GE[lineCap] ?? LineCap.Butt;
}

function mapLineJoin(lineJoin: string): LineJoin {
  return LINE_JOIN_TO_GE[lineJoin] ?? LineJoin.Miter;
}

export function pushShapeDiagnosticOnce(options: {
  diagnostics: ConversionDiagnostic[] | undefined;
  compositionId?: string;
  layerId?: string;
  shapeIndex: number;
  subpath: string;
  code: string;
  feature: string;
  message: string;
}): void {
  const { diagnostics, compositionId, layerId, shapeIndex, subpath, code, feature, message } = options;

  if (diagnostics == null) {
    return;
  }
  const layerPrefix =
    compositionId != null && layerId != null
      ? `$.compositions[id=${JSON.stringify(compositionId)}].layers[id=${JSON.stringify(layerId)}]`
      : layerId != null
        ? `$.layers[id=${JSON.stringify(layerId)}]`
        : '$';
  const path = `${layerPrefix}.content.shapes[${shapeIndex}].${subpath}`;

  if (diagnostics.some(diag => diag.code === code && diag.path === path)) {
    return;
  }
  diagnostics.push({
    code,
    severity: 'warning',
    action: 'approximated',
    path,
    ...(layerId != null && { sourceId: layerId }),
    feature,
    message,
  });
}

function mapShapePaint(
  paint: IRShapePaint,
  shapeBounds: ShapeLocalPixelBounds,
  ctx: LayerGenerationContext | undefined,
  layerId?: string,
  shapeIndex = 0,
  paintPath?: string,
  initialFrame?: number,
): Record<string, unknown> {
  const opacity = paint.opacity == null
    ? 1
    : initialFrame != null && paint.opacity.type === 'keyframed'
      ? sampleScalarPropertyRightLimit(paint.opacity, initialFrame)
      : readInitialShapeProperty(paint.opacity);
  const emitPaintDiag = (field: string, code: string, message: string): void => {
    pushShapeDiagnosticOnce({
      diagnostics: ctx?.diagnostics,
      compositionId: ctx?.ir.id,
      layerId,
      shapeIndex,
      subpath: paintPath == null ? field : `${paintPath}.${field}`,
      code,
      feature: field,
      message,
    });
  };

  switch (paint.type) {
    case IRPaintType.Solid: {
      const color = readInitialShapeProperty(paint.color);

      return {
        type: FILL_TYPE_TO_GE[paint.type],
        color: colorToGE([color[0], color[1], color[2], color[3] * opacity]),
      };
    }
    case IRPaintType.LinearGradient:
    case IRPaintType.RadialGradient:
    case IRPaintType.AngularGradient: {
      if (paint.gradientStops.type === 'keyframed' && paint.gradientStops.keyframes.length > 1) {
        emitPaintDiag(
          'gradientStops',
          'GE_SHAPE_ANIMATED_GRADIENT_STOPS_APPROXIMATED',
          'Animated gradient color stops are approximated in GE using the initial keyframe stops.',
        );
      }
      if (hasAnimatedScalarVariation(paint.opacity)) {
        emitPaintDiag(
          'opacity',
          'GE_SHAPE_ANIMATED_PAINT_OPACITY_APPROXIMATED',
          'Animated gradient paint opacity is approximated in GE using the initial opacity value.',
        );
      }
      const { startPoint, endPoint } = mapIRGradientEndpointsToGEUV(
        paint.type,
        readInitialShapeProperty(paint.gradientStart),
        readInitialShapeProperty(paint.gradientEnd),
        shapeBounds,
        paint.gradientTransform?.value,
      );

      return {
        type: FILL_TYPE_TO_GE[paint.type],
        gradientStops: [ValueType.GRADIENT_COLOR, readInitialShapeProperty(paint.gradientStops).map(stop => [
          stop[0], stop[1], stop[2], stop[3], stop[4] * opacity,
        ])],
        startPoint,
        endPoint,
      };
    }
    case IRPaintType.Texture: {
      if (hasAnimatedScalarVariation(paint.opacity)) {
        emitPaintDiag(
          'opacity',
          'GE_SHAPE_ANIMATED_PAINT_OPACITY_APPROXIMATED',
          'Animated texture paint opacity is approximated in GE using the initial opacity value.',
        );
      }
      const imageAsset = ctx?.imageAssetById.get(paint.assetId);
      const textureUrl = imageAsset == null ? undefined : getIRResourceSourceUrl(imageAsset.source);
      const layerPrefix =
        ctx?.ir.id != null && layerId != null
          ? `$.compositions[id=${JSON.stringify(ctx.ir.id)}].layers[id=${JSON.stringify(layerId)}]`
          : layerId != null
            ? `$.layers[id=${JSON.stringify(layerId)}]`
            : '$';
      const texture =
        textureUrl != null && ctx != null
          ? registerGETexture(ctx.collector, textureUrl, ctx.textureCache, undefined, {
              fallbackSize: {
                width: shapeBounds.maxX - shapeBounds.minX,
                height: shapeBounds.maxY - shapeBounds.minY,
              },
              diagnostics: ctx.diagnostics,
              diagnosticPath: `${layerPrefix}.content.shapes[${shapeIndex}].${paintPath ?? 'texture'}`,
              sourceId: layerId,
            })
          : undefined;

      return {
        type: FILL_TYPE_TO_GE[paint.type],
        ...(texture != null && { texture }),
        ...(opacity !== 1 && { opacity }),
        scaleMode: TEXTURE_SCALE_MODE_TO_GE[paint.scaleMode ?? IRTextureScaleMode.Fill],
      };
    }
  }
}

function colorToGE(color: IRColor): { r: number; g: number; b: number; a: number } {
  return {
    r: roundNumber(color[0], 4),
    g: roundNumber(color[1], 4),
    b: roundNumber(color[2], 4),
    a: roundNumber(color[3], 4),
  };
}

function mapCustomPaths(paths: IRBezierPath[], ratio: number): Record<string, unknown> {
  const points: Array<{ x: number; y: number }> = [];
  const easingIns: Array<{ x: number; y: number }> = [];
  const easingOuts: Array<{ x: number; y: number }> = [];
  const shapes: Array<{
    close: boolean;
    indexes: Array<{ point: number; easingIn: number; easingOut: number }>;
  }> = [];

  for (const path of paths) {
    const indexes: Array<{ point: number; easingIn: number; easingOut: number }> = [];

    for (let index = 0; index < path.points.length; index++) {
      const point = path.points[index];
      const easingIn = path.inTangents[index];
      const easingOut = path.outTangents[index];
      const pointIndex = points.length;

      points.push({
        x: roundNumber(point.x * ratio, 4),
        y: roundNumber(-point.y * ratio, 4),
      });
      easingIns.push({
        x: roundNumber((easingIn?.x ?? 0) * ratio, 4),
        y: roundNumber(-(easingIn?.y ?? 0) * ratio, 4),
      });
      easingOuts.push({
        x: roundNumber((easingOut?.x ?? 0) * ratio, 4),
        y: roundNumber(-(easingOut?.y ?? 0) * ratio, 4),
      });
      indexes.push({ point: pointIndex, easingIn: pointIndex, easingOut: pointIndex });
    }

    shapes.push({ close: path.closed, indexes });
  }

  return { points, easingIns, easingOuts, shapes };
}
