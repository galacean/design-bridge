import type {
  IRBlendMode, IRColor, IRBezierPath, IRImageSourceRect, IRMask, IRStaticProperty,
  IRFontAsset, IRLocalBounds, IRParticleContent, IRShape, IRShapePaint,
  IRShapeStyle, IRShapeTrimPath, IRSpriteSheetAnimation, IRTextContent,
} from '@galacean/animation-ir';
import {
  IRMaskMode, IRPaintType, IRLineCap, IRLineJoin, IRShapePrimitiveType,
  IRTextureScaleMode, IRTrimPathMode,
} from '@galacean/animation-ir';
import {
  createIRResourceSource, resolveIRResourceUrl,
} from '@galacean/animation-ir/adapter';
import { isIRId } from '@galacean/animation-ir/validator';
import {
  DataType, type DataPath, FillType, LineCap, LineJoin,
  ItemType, MaskOperation, ShapePrimitiveType, TextAlignment, TextSizeMode,
  TexturePaintScaleMode, TrimPathMode,
} from '@galacean/effects-specification';
import { resolveDataPath, resolveDataPathId } from '../../common/data-path';
import { createId } from '../../common/id';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { clampPercentage, clampUnit } from '../../common/math';
import { mapBlendModeToIR } from '../mapping';
import type { GESceneContext } from '../types';
import type {
  EffectsLayerPreservedData, EffectsSpriteSplit, EffectsTextureSheetAnimation,
} from '../../preserved-data';
import { parseParticleComponent } from './parse-particle-component';

interface ParsedComponentData {
  type: 'image' | 'solid' | 'text' | 'shape' | 'particle';
  enabled?: boolean;
  imageAssetId?: string;
  imageSourceRect?: IRImageSourceRect;
  imageSpriteSheet?: IRSpriteSheetAnimation;
  componentDuration?: number;
  spriteStartColor?: IRColor;
  text?: IRTextContent;
  textBounds?: IRLocalBounds;
  shapes?: IRShape[];
  /** Maps raw GE `fills` indices to emitted `IRShape.fills` indices when invalid paints were dropped. */
  shapeFillIndexMap?: ReadonlyMap<number, number>;
  /** Maps raw GE `strokes` indices to emitted `IRShape.strokes` indices when invalid paints were dropped. */
  shapeStrokeIndexMap?: ReadonlyMap<number, number>;
  blendMode?: IRBlendMode;
  anchorScale?: [number, number];
  spriteSplits?: EffectsSpriteSplit[];
  spriteTexture?: EffectsLayerPreservedData['spriteTexture'];
  textureSheetAnimation?: EffectsTextureSheetAnimation;
  /** Source identity used to remap cross-component references. */
  GEComponentId?: string;
  /** Preserved for source and target reconstruction. */
  rawMask?: Record<string, unknown>;
  particle?: IRParticleContent;
  rawParticleContent?: Record<string, unknown>;
}

export function parseComponent(item: Record<string, unknown>, ctx: GESceneContext): ParsedComponentData | undefined {
  const componentRefs = item['components'] as DataPath[] | undefined;

  if (componentRefs == null || componentRefs.length === 0) {
    return undefined;
  }
  const componentIds = componentRefs.map(resolveDataPathId).filter((id): id is string => id != null);
  // A declared Particle Item may list auxiliary render components before its ParticleSystem.
  const orderedComponentIds = item['type'] === ItemType.particle
    ? [
        ...componentIds.filter(componentId => ctx.componentById.get(componentId)?.['dataType'] === DataType.ParticleSystem),
        ...componentIds.filter(componentId => ctx.componentById.get(componentId)?.['dataType'] !== DataType.ParticleSystem),
      ]
    : componentIds;

  for (const componentId of orderedComponentIds) {
    const component = ctx.componentById.get(componentId);

    if (component == null) {
      continue;
    }

    const dataType = component['dataType'] as DataType;
    let result: ParsedComponentData | undefined;

    if (dataType === DataType.SpriteComponent) {
      result = parseSpriteComponent(component, ctx);
    } else if (dataType === DataType.TextComponent) {
      result = parseTextComponent(component, ctx);
    } else if (dataType === DataType.ShapeComponent) {
      result = parseShapeComponent(component, ctx);
    } else if (dataType === DataType.ParticleSystem) {
      const parsedParticle = parseParticleComponent(component, ctx.frameRate);

      if (parsedParticle != null) {
        const { normalizedBurstRuntimeDefaults, ...particleData } = parsedParticle;

        result = {
          type: 'particle',
          ...particleData,
          ...parseRendererLayerProperties(component['renderer'], [0, 0]),
        };
        if (normalizedBurstRuntimeDefaults) {
          ctx.diagnostics.push({
            code: 'GE_PARTICLE_BURST_RUNTIME_DEFAULTS_NORMALIZED',
            severity: 'info',
            action: 'normalized',
            path: `$.components[id=${JSON.stringify(componentId)}].emission.bursts`,
            sourceId: componentId,
            feature: 'particle-bursts',
            message: 'GE burst cycles or interval used zero/omitted runtime defaults and were made explicit in IR.',
          });
        }
      }
    }

    if (result == null) {
      continue;
    }

    if (dataType === DataType.SpriteComponent || dataType === DataType.TextComponent) {
      result.textureSheetAnimation = parseTextureSheetAnimation(component['textureSheetAnimation']);
    }
    if (result.type === 'image') {
      const spriteAsset = dataType === DataType.SpriteComponent
        ? resolveDataPath(ctx.miscById, component['sprite'])
        : undefined;

      result.spriteTexture = parseSpriteTexture(component['renderer'], spriteAsset, ctx);
      if (result.textureSheetAnimation != null) {
        result.imageSpriteSheet = mapTextureSheetAnimationToIR(result.textureSheetAnimation);
      }
      if (typeof component['duration'] === 'number' && Number.isFinite(component['duration']) &&
        component['duration'] > 0) {
        result.componentDuration = component['duration'];
      }
    }
    result.GEComponentId = component['id'] as string;
    result.enabled = component['enabled'] !== false;

    const trackMatte = component['trackMatte'];

    if (isRecord(trackMatte)) {
      result.rawMask = trackMatte;
      if (trackMatte['isTrackMatte'] === true) {
        result.enabled = result.enabled && trackMatte['sourceVisible'] === true;
      }
    }

    return result;
  }

  return undefined;
}

function parseSpriteComponent(component: Record<string, unknown>, ctx: GESceneContext): ParsedComponentData {
  const renderer = component['renderer'] as Record<string, unknown> | undefined;
  const options = component['options'] as Record<string, unknown> | undefined;
  const spriteAsset = resolveDataPath(ctx.miscById, component['sprite']);

  let imageAssetId: string | undefined;
  let spriteStartColor: IRColor | undefined;
  const rawSplits = parseSpriteSplits(component['splits']);
  const rendererLayerProperties = parseRendererLayerProperties(renderer);

  if (renderer != null) {
    imageAssetId = resolveImageAssetIdFromTexture(renderer['texture'], ctx);
  }
  if (imageAssetId == null && spriteAsset != null) {
    imageAssetId = resolveImageAssetIdFromTexture(spriteAsset['texture'], ctx);
  }

  const singleSplit = rawSplits?.length === 1
    ? rawSplits[0]
    : rawSplits == null
      ? parseSpriteAssetSplit(spriteAsset)
      : undefined;
  const spriteSplits = rawSplits ?? (singleSplit != null ? [singleSplit] : undefined);
  const imageSourceRect = singleSplit != null ? mapGESplitToSourceRect(singleSplit) : undefined;

  if (options != null) {
    const startColor = options['startColor'] as number[] | undefined;

    if (startColor != null && startColor.length >= 4) {
      const isWhite =
        Math.abs(startColor[0] - 1) < 1e-4 &&
        Math.abs(startColor[1] - 1) < 1e-4 &&
        Math.abs(startColor[2] - 1) < 1e-4 &&
        Math.abs(startColor[3] - 1) < 1e-4;

      if (!isWhite) {
        spriteStartColor = [startColor[0], startColor[1], startColor[2], startColor[3]];
      }
    }
  }

  const type = imageAssetId != null ? ('image' as const) : ('solid' as const);

  return {
    type,
    imageAssetId,
    ...(type === 'image' && imageSourceRect != null && { imageSourceRect }),
    spriteStartColor,
    ...rendererLayerProperties,
    spriteSplits,
  };
}

function parseSpriteAssetSplit(spriteAsset: Record<string, unknown> | undefined): EffectsSpriteSplit | undefined {
  if (spriteAsset == null || spriteAsset['dataType'] !== DataType.Sprite) {
    return undefined;
  }
  const rect = spriteAsset['rect'];
  const rotation = spriteAsset['rotation'] === 1 ? 1 : 0;

  if (!Array.isArray(rect) || rect.length < 4 || rect.slice(0, 4).some(entry => typeof entry !== 'number' ||
    !Number.isFinite(entry))) {
    return rotation === 1 ? [0, 0, 1, 1, 1] : undefined;
  }

  return [rect[0] as number, rect[1] as number, rect[2] as number, rect[3] as number, rotation];
}

function cleanNormalizedCoordinate(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;

  return Math.abs(rounded - value) < 1e-9 ? rounded : value;
}

function mapGESplitToSourceRect(split: EffectsSpriteSplit): IRImageSourceRect | undefined {
  const [sx, sy, sw, sh, flip] = split;
  const rotated = flip === 1;
  const width = cleanNormalizedCoordinate(rotated ? sh : sw);
  const height = cleanNormalizedCoordinate(rotated ? sw : sh);
  const u = cleanNormalizedCoordinate(sx);
  const rawV = 1 - sy - height;
  const v = cleanNormalizedCoordinate(Math.abs(rawV) < 1e-9 ? 0 : rawV);

  if (
    u < 0 || u >= 1 || v < 0 || v >= 1 ||
    width <= 0 || width > 1 || height <= 0 || height > 1 ||
    u + width > 1 + 1e-6 || v + height > 1 + 1e-6
  ) {
    return undefined;
  }
  if (!rotated && u === 0 && v === 0 && width === 1 && height === 1) {
    return undefined;
  }

  return {
    u,
    v,
    width,
    height,
    ...(rotated && { rotated: true }),
  };
}

function mapTextureSheetAnimationToIR(
  sheet: EffectsTextureSheetAnimation,
): IRSpriteSheetAnimation | undefined {
  const maxFrames = sheet.row * sheet.col;
  const totalFrames = sheet.total != null
    ? Math.min(sheet.total, maxFrames)
    : undefined;

  return {
    rows: sheet.row,
    columns: sheet.col,
    ...(totalFrames != null && totalFrames !== maxFrames && { totalFrames }),
    ...(sheet.animate === false && { animate: false }),
    ...(sheet.loop === false && { loop: false }),
  };
}

function parseRendererLayerProperties(
  value: unknown,
  defaultAnchorScale?: [number, number],
): Pick<ParsedComponentData, 'blendMode' | 'anchorScale'> {
  if (!isRecord(value)) {
    return defaultAnchorScale == null ? {} : { anchorScale: defaultAnchorScale };
  }

  const blending = value['blending'];
  const blendMode = typeof blending === 'number' && Number.isFinite(blending)
    ? mapBlendModeToIR(blending)
    : undefined;
  const anchor = value['anchor'];
  const anchorScale = Array.isArray(anchor) && anchor.length >= 2 &&
    typeof anchor[0] === 'number' && Number.isFinite(anchor[0]) &&
    typeof anchor[1] === 'number' && Number.isFinite(anchor[1])
    ? [anchor[0], anchor[1]] satisfies [number, number]
    : defaultAnchorScale;

  return {
    ...(blendMode != null && { blendMode }),
    ...(anchorScale != null && { anchorScale }),
  };
}

function parseSpriteSplits(value: unknown): EffectsSpriteSplit[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const splits: EffectsSpriteSplit[] = [];

  for (const split of value) {
    if (!isSpriteSplit(split)) {
      return undefined;
    }
    splits.push([split[0], split[1], split[2], split[3], split[4]]);
  }

  return splits;
}

function isSpriteSplit(value: unknown): value is EffectsSpriteSplit {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.slice(0, 4).every(entry => typeof entry === 'number' && Number.isFinite(entry)) &&
    (value[4] === 0 || value[4] === 1)
  );
}

function parseTextureSheetAnimation(value: unknown): EffectsTextureSheetAnimation | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const row = value['row'];
  const col = value['col'];
  const total = value['total'];
  const animate = value['animate'];
  const loop = value['loop'];

  if (
    !isPositiveSafeInteger(row) ||
    !isPositiveSafeInteger(col) ||
    (total !== undefined && !isPositiveSafeInteger(total)) ||
    typeof animate !== 'boolean' ||
    (loop !== undefined && typeof loop !== 'boolean')
  ) {
    return undefined;
  }

  return {
    ...normalizeJSONValue(value),
    row,
    col,
    ...(total !== undefined && { total }),
    animate,
    ...(loop !== undefined && { loop }),
  };
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseTextComponent(component: Record<string, unknown>, ctx: GESceneContext): ParsedComponentData {
  const options = component['options'] as Record<string, unknown> | undefined;
  const renderer = component['renderer'] as Record<string, unknown> | undefined;

  if (options == null) {
    return { type: 'text' };
  }

  const textColor = options['textColor'] as number[] | undefined;
  const color: IRColor =
    textColor != null && textColor.length >= 4
      ? [textColor[0], textColor[1], textColor[2], textColor[3]]
      : [0, 0, 0, 1];

  const textAlignCode = options['textAlign'] as number | undefined;
  const textAlign =
    textAlignCode === TextAlignment.middle ? 'center' : textAlignCode === TextAlignment.right ? 'right' : 'left';
  const fontFamily = (options['fontFamily'] as string) || 'sans-serif';
  const fontWeight = normalizeFontAssetWeight(options['fontWeight']);
  const fontStyle = normalizeFontAssetStyle(options['fontStyle']);
  const fontAssetId = registerFontAsset(ctx, fontFamily, fontStyle, fontWeight);
  const fontSize = readPositiveNumber(options['fontSize']) ?? 12;
  const lineHeight = readPositiveNumber(options['lineHeight']) ?? fontSize;
  const textWidth = readPositiveNumber(options['textWidth']);
  const textHeight = readPositiveNumber(options['textHeight']);

  const sizeMode = parseTextSizeMode(options);
  const text: IRTextContent = {
    text: (options['text'] as string) ?? '',
    fontAssetId,
    fontSize,
    color,
    textAlign,
    letterSpacing: (options['letterSpace'] as number) ?? 0,
    lineHeight,
    ...(sizeMode !== 'fixed' && { sizeMode }),
  };
  const textBounds =
    textWidth != null && textHeight != null
      ? { x: 0, y: 0, width: textWidth, height: textHeight }
      : undefined;

  let blendMode: IRBlendMode | undefined;
  let anchorScale: [number, number] | undefined;

  if (renderer != null) {
    blendMode = mapBlendModeToIR(renderer['blending'] as number | undefined);
    const anchor = renderer['anchor'] as [number, number] | undefined;

    if (anchor != null && Array.isArray(anchor) && anchor.length >= 2) {
      anchorScale = [anchor[0], anchor[1]];
    }
  }

  return {
    type: 'text',
    text,
    textBounds,
    blendMode,
    anchorScale,
  };
}

function parseTextSizeMode(options: Record<string, unknown>): NonNullable<IRTextContent['sizeMode']> {
  switch (options['autoResize']) {
    case TextSizeMode.autoWidth:
      return 'auto-width';
    case TextSizeMode.autoHeight:
      return 'auto-height';
    case TextSizeMode.fixed:
      return 'fixed';
  }

  return 'fixed';
}

function registerFontAsset(
  ctx: GESceneContext,
  family: string,
  style: IRFontAsset['style'],
  weight: number,
): string {
  const definition = ctx.fontDefinitionByFamily.get(family);
  const rawUrl = definition?.['fontURL'] ?? definition?.['url'];
  const source = typeof rawUrl === 'string' && rawUrl !== ''
    ? createIRResourceSource(resolveIRResourceUrl(rawUrl, ctx.resourceBaseUrl))
    : { kind: 'system' as const };
  const identity = JSON.stringify([family, style, weight, source]);
  const existingId = ctx.fontAssetIdByIdentity.get(identity);

  if (existingId != null) {
    return existingId;
  }
  const assetId = createId();

  ctx.fontAssetIdByIdentity.set(identity, assetId);
  ctx.fontAssetById.set(assetId, { id: assetId, type: 'font', family, style, weight, source });

  return assetId;
}

function normalizeFontAssetWeight(weight: unknown): number {
  if (typeof weight === 'number') {
    return Number.isInteger(weight) && weight >= 1 && weight <= 1000 ? weight : 400;
  }

  switch (weight) {
    case 'bold':
    case 'bolder':
      return 700;
    case 'lighter':
      return 300;
    default:
      return 400;
  }
}

function normalizeFontAssetStyle(style: unknown): IRFontAsset['style'] {
  return style === 'italic' || style === 'oblique' ? style : 'normal';
}

function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseShapeComponent(component: Record<string, unknown>, ctx: GESceneContext): ParsedComponentData {
  const renderer = component['renderer'] as Record<string, unknown> | undefined;
  let blendMode: IRBlendMode | undefined;

  if (renderer != null) {
    blendMode = mapBlendModeToIR(renderer['blending'] as number | undefined);
  }

  const parsed = parseShapeOptions(component, ctx);

  return {
    type: 'shape',
    shapes: parsed != null ? [parsed.shape] : undefined,
    ...(parsed != null && {
      shapeFillIndexMap: parsed.fillIndexMap,
      shapeStrokeIndexMap: parsed.strokeIndexMap,
    }),
    blendMode,
  };
}

interface ParsedShapeOptions {
  shape: IRShape;
  fillIndexMap: Map<number, number>;
  strokeIndexMap: Map<number, number>;
}

function parseShapeOptions(component: Record<string, unknown>, ctx: GESceneContext): ParsedShapeOptions | undefined {
  const GEType = component['type'] as ShapePrimitiveType | undefined;
  const primitiveType = mapShapePrimitiveTypeToIR(GEType ?? ShapePrimitiveType.Custom);
  const style: IRShapeStyle = {
    position: { type: 'static', value: [0, 0] },
    fills: [],
    strokes: [],
  };

  const GEFills = component['fills'] as Record<string, unknown>[] | undefined;
  const sourceComponentId = typeof component['id'] === 'string' ? component['id'] : undefined;
  const componentPath = sourceComponentId == null
    ? '$.components[shape]'
    : `$.components[id=${JSON.stringify(sourceComponentId)}]`;
  const componentTransform = isRecord(component['transform']) ? component['transform'] : undefined;
  const transformPos = readVector2Record(componentTransform?.['position']);

  if (transformPos != null) {
    style.position = { type: 'static', value: [transformPos.x / ctx.ratio, -transformPos.y / ctx.ratio] };
  }
  const transformAffine = parseGEContourAffine2D(componentTransform);

  if (
    transformAffine != null &&
    (Math.abs(transformAffine.a - 1) > 1e-4 ||
      Math.abs(transformAffine.b) > 1e-4 ||
      Math.abs(transformAffine.c) > 1e-4 ||
      Math.abs(transformAffine.d - 1) > 1e-4)
  ) {
    ctx.diagnostics.push({
      code: 'GE_SHAPE_TRANSFORM_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      path: `${componentPath}.transform`,
      ...(sourceComponentId != null && { sourceId: sourceComponentId }),
      feature: 'shape-transform',
      message:
        'Static rotation or scale on GE ShapeComponent.transform is not represented in IR shape.position ' +
        'and was omitted.',
    });
  }
  const trimPath = parseShapeTrimPath(component, ctx, componentPath, sourceComponentId);

  if (trimPath != null) {
    style.trimPath = trimPath;
  }

  const GEStrokeWidth = component['strokeWidth'];
  const strokeWidth = typeof GEStrokeWidth === 'number' && Number.isFinite(GEStrokeWidth) && GEStrokeWidth >= 0
    ? GEStrokeWidth / ctx.ratio
    : 1 / ctx.ratio;
  const strokeCap = mapLineCapToIR(
    typeof component['strokeCap'] === 'number' ? component['strokeCap'] : LineCap.Butt,
  );
  const strokeJoin = mapLineJoinToIR(
    typeof component['strokeJoin'] === 'number' ? component['strokeJoin'] : LineJoin.Miter,
  );

  let shape: IRShape | undefined;

  switch (primitiveType) {
    case IRShapePrimitiveType.Custom: {
      const customPaths = parseCustomPaths(component, ctx.ratio);

      shape = customPaths[0] != null
        ? { ...style, primitiveType, customPaths: { type: 'static', value: customPaths } }
        : undefined;

      break;
    }
    case IRShapePrimitiveType.Rectangle: {
      const width = readScaledNumber(component, 'width', ctx.ratio);
      const height = readScaledNumber(component, 'height', ctx.ratio);

      shape = width != null && height != null
        ? {
            ...style,
            primitiveType,
            width: { type: 'static', value: width },
            height: { type: 'static', value: height },
            ...readRectangleCornerRadius(component, width, height),
          }
        : undefined;

      break;
    }
    case IRShapePrimitiveType.Ellipse: {
      const xRadius = readScaledNumber(component, 'xRadius', ctx.ratio);
      const yRadius = readScaledNumber(component, 'yRadius', ctx.ratio);

      shape = xRadius != null && yRadius != null
        ? {
            ...style,
            primitiveType,
            xRadius: { type: 'static', value: xRadius },
            yRadius: { type: 'static', value: yRadius },
          }
        : undefined;

      break;
    }
    case IRShapePrimitiveType.Polygon: {
      const pointCount = readPointCount(component);
      const radius = readScaledNumber(component, 'radius', ctx.ratio);

      shape = pointCount != null && radius != null
        ? {
            ...style,
            primitiveType,
            pointCount,
            radius: { type: 'static', value: radius },
            ...readOptionalNumberField(component, 'roundness', clampPercentage),
          }
        : undefined;

      break;
    }
    case IRShapePrimitiveType.Star: {
      const pointCount = readPointCount(component);
      const innerRadius = readScaledNumber(component, 'innerRadius', ctx.ratio);
      const outerRadius = readScaledNumber(component, 'outerRadius', ctx.ratio);

      shape = pointCount != null && innerRadius != null && outerRadius != null
        ? {
            ...style,
            primitiveType,
            pointCount,
            innerRadius: { type: 'static', value: innerRadius },
            outerRadius: { type: 'static', value: outerRadius },
            ...readOptionalNumberField(component, 'innerRoundness', clampPercentage),
            ...readOptionalNumberField(component, 'outerRoundness', clampPercentage),
          }
        : undefined;

      break;
    }
  }

  if (shape == null) {
    return undefined;
  }

  const fillIndexMap = new Map<number, number>();

  if (GEFills != null) {
    for (let index = 0; index < GEFills.length; index++) {
      const parsedFill = parseShapePaint(
        GEFills[index],
        ctx,
        `${componentPath}.fills[${index}]`,
        sourceComponentId,
      );

      if (parsedFill != null) {
        fillIndexMap.set(index, shape.fills.length);
        shape.fills.push(parsedFill);
      }
    }
  }

  const GEStrokes = component['strokes'] as Record<string, unknown>[] | undefined;
  const strokeIndexMap = new Map<number, number>();

  if (GEStrokes != null) {
    for (let index = 0; index < GEStrokes.length; index++) {
      const paint = parseShapePaint(
        GEStrokes[index],
        ctx,
        `${componentPath}.strokes[${index}]`,
        sourceComponentId,
      );

      if (paint != null) {
        strokeIndexMap.set(index, shape.strokes.length);
        shape.strokes.push({
          paint,
          width: { type: 'static', value: strokeWidth },
          cap: strokeCap,
          join: strokeJoin,
        });
      }
    }
  }

  return { shape, fillIndexMap, strokeIndexMap };
}

const GE_TO_SHAPE_PRIMITIVE_TYPE: Record<ShapePrimitiveType, IRShape['primitiveType']> = {
  [ShapePrimitiveType.Custom]: IRShapePrimitiveType.Custom,
  [ShapePrimitiveType.Rectangle]: IRShapePrimitiveType.Rectangle,
  [ShapePrimitiveType.Ellipse]: IRShapePrimitiveType.Ellipse,
  [ShapePrimitiveType.Polygon]: IRShapePrimitiveType.Polygon,
  [ShapePrimitiveType.Star]: IRShapePrimitiveType.Star,
};

function mapShapePrimitiveTypeToIR(GEType: ShapePrimitiveType): IRShape['primitiveType'] {
  return GE_TO_SHAPE_PRIMITIVE_TYPE[GEType] ?? IRShapePrimitiveType.Custom;
}

function parseShapePaint(
  paint: Record<string, unknown>,
  ctx: GESceneContext,
  path: string,
  sourceId?: string,
): IRShapePaint | undefined {
  const GEType = paint['type'] as FillType | undefined;

  if (GEType === FillType.Solid) {
    const color = isRecord(paint['color']) ? paint['color'] : undefined;

    if (color == null) {
      return undefined;
    }
    const r = typeof color['r'] === 'number' && Number.isFinite(color['r']) ? clampUnit(color['r']) : undefined;
    const g = typeof color['g'] === 'number' && Number.isFinite(color['g']) ? clampUnit(color['g']) : undefined;
    const b = typeof color['b'] === 'number' && Number.isFinite(color['b']) ? clampUnit(color['b']) : undefined;
    const a = typeof color['a'] === 'number' && Number.isFinite(color['a']) ? clampUnit(color['a']) : 1;

    if (r == null || g == null || b == null) {
      return undefined;
    }

    return { type: IRPaintType.Solid, color: { type: 'static', value: [r, g, b, a] } };
  }

  if (GEType === FillType.GradientLinear || GEType === FillType.GradientRadial || GEType === FillType.GradientAngular) {
    const typeMap: Record<number, IRShapePaint['type']> = {
      [FillType.GradientLinear]: IRPaintType.LinearGradient,
      [FillType.GradientRadial]: IRPaintType.RadialGradient,
      [FillType.GradientAngular]: IRPaintType.AngularGradient,
    };

    const gradientStopsRaw = paint['gradientStops'] as [number, unknown] | undefined;
    const rawStops =
      Array.isArray(gradientStopsRaw) && gradientStopsRaw.length >= 2 && Array.isArray(gradientStopsRaw[1])
        ? (gradientStopsRaw[1] as unknown[])
        : [];
    const stops: [number, number, number, number, number][] = [];

    for (const stop of rawStops) {
      if (
        Array.isArray(stop) &&
        stop.length >= 5 &&
        stop.slice(0, 5).every(v => typeof v === 'number' && Number.isFinite(v))
      ) {
        const tuple = stop as [number, number, number, number, number];

        stops.push([
          clampUnit(tuple[0]),
          clampUnit(tuple[1]),
          clampUnit(tuple[2]),
          clampUnit(tuple[3]),
          clampUnit(tuple[4]),
        ]);
      }
    }
    stops.sort((a, b) => a[0] - b[0]);

    const startPoint = readVector2Record(paint['startPoint']);
    const endPoint = readVector2Record(paint['endPoint']);

    if (startPoint == null || endPoint == null) {
      ctx.diagnostics.push({
        code: 'GE_SHAPE_GRADIENT_ENDPOINT_MISSING',
        severity: 'warning',
        action: 'dropped',
        path,
        ...(sourceId != null && { sourceId }),
        feature: 'gradient-endpoints',
        message: 'GE gradient paint requires finite startPoint and endPoint values before it can enter Animation IR.',
      });

      return undefined;
    }

    return {
      type: typeMap[GEType] as 'linear-gradient' | 'radial-gradient' | 'angular-gradient',
      gradientStops: { type: 'static', value: stops },
      gradientStart: { type: 'static', value: [startPoint.x / ctx.ratio, -startPoint.y / ctx.ratio] },
      gradientEnd: { type: 'static', value: [endPoint.x / ctx.ratio, -endPoint.y / ctx.ratio] },
    };
  }

  if (GEType === FillType.Texture) {
    const assetId = resolveImageAssetIdFromTexture(paint['texture'], ctx);

    if (assetId == null) {
      return undefined;
    }

    const scaleMode = mapTextureScaleModeToIR(paint['scaleMode']);

    return {
      type: IRPaintType.Texture,
      assetId,
      ...readOptionalNumberField(paint, 'opacity', clampUnit),
      ...(scaleMode != null && { scaleMode }),
    };
  }

  return undefined;
}

function mapLineCapToIR(GECode: number): IRLineCap {
  const lineCapByCode: Record<number, IRLineCap> = {
    [LineCap.Butt]: IRLineCap.Butt,
    [LineCap.Round]: IRLineCap.Round,
    [LineCap.Square]: IRLineCap.Square,
  };

  return lineCapByCode[GECode] ?? IRLineCap.Butt;
}

function mapLineJoinToIR(GECode: number): IRLineJoin {
  const lineJoinByCode: Record<number, IRLineJoin> = {
    [LineJoin.Round]: IRLineJoin.Round,
    [LineJoin.Bevel]: IRLineJoin.Bevel,
    [LineJoin.Miter]: IRLineJoin.Miter,
  };

  return lineJoinByCode[GECode] ?? IRLineJoin.Miter;
}

export function readStaticGETrimField(
  component: Record<string, unknown>,
  target: 'strokeTrimPath' | 'fillTrimPath',
  field: 'start' | 'end' | 'offset',
): number {
  const rawObj = isRecord(component[target]) ? component[target] : undefined;
  const rawVal = rawObj?.[field];
  const defaultVal = field === 'end' ? 1 : 0;

  if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
    return defaultVal;
  }

  return field === 'offset' ? rawVal : clampUnit(rawVal);
}

function normalizeGETrimMode(rawMode: unknown): IRTrimPathMode {
  return rawMode === TrimPathMode.Sequential ? IRTrimPathMode.Sequential : IRTrimPathMode.Simultaneous;
}

export function pushAsymmetricTrimPathDiagnosticOnce(
  ctx: GESceneContext,
  path: string,
  sourceId?: string,
  message = 'GE strokeTrimPath and fillTrimPath differ; IR trimPath applies synchronously to fills and strokes.',
): void {
  const alreadyEmitted = ctx.diagnostics.some(
    diag =>
      diag.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH' &&
      (sourceId != null ? diag.sourceId === sourceId : diag.path === path),
  );

  if (alreadyEmitted) {
    return;
  }
  ctx.diagnostics.push({
    code: 'GE_SHAPE_ASYMMETRIC_TRIM_PATH',
    severity: 'warning',
    action: 'approximated',
    path,
    ...(sourceId != null && { sourceId }),
    feature: 'trimPath',
    message,
  });
}

function parseShapeTrimPath(
  component: Record<string, unknown>,
  ctx: GESceneContext,
  componentPath: string,
  sourceId?: string,
): IRShapeTrimPath | undefined {
  const strokeTrim = isRecord(component['strokeTrimPath']) ? component['strokeTrimPath'] : undefined;
  const fillTrim = isRecord(component['fillTrimPath']) ? component['fillTrimPath'] : undefined;

  if (strokeTrim == null && fillTrim == null) {
    return undefined;
  }
  const hasFills = Array.isArray(component['fills']) && component['fills'].length > 0;
  const hasStrokes = Array.isArray(component['strokes']) && component['strokes'].length > 0;
  const primaryTarget: 'strokeTrimPath' | 'fillTrimPath' = hasStrokes
    ? (strokeTrim != null ? 'strokeTrimPath' : 'fillTrimPath')
    : (fillTrim != null ? 'fillTrimPath' : 'strokeTrimPath');
  const primaryObj = primaryTarget === 'strokeTrimPath' ? strokeTrim : fillTrim;
  const start = readStaticGETrimField(component, primaryTarget, 'start');
  const end = readStaticGETrimField(component, primaryTarget, 'end');
  const offset = readStaticGETrimField(component, primaryTarget, 'offset');
  const mode = normalizeGETrimMode(primaryObj?.['mode']);

  if (strokeTrim != null && fillTrim != null) {
    const startDiff = Math.abs(
      readStaticGETrimField(component, 'strokeTrimPath', 'start') -
        readStaticGETrimField(component, 'fillTrimPath', 'start'),
    );
    const endDiff = Math.abs(
      readStaticGETrimField(component, 'strokeTrimPath', 'end') -
        readStaticGETrimField(component, 'fillTrimPath', 'end'),
    );
    const offsetDiff = Math.abs(
      readStaticGETrimField(component, 'strokeTrimPath', 'offset') -
        readStaticGETrimField(component, 'fillTrimPath', 'offset'),
    );
    const modeDiff = normalizeGETrimMode(strokeTrim['mode']) !== normalizeGETrimMode(fillTrim['mode']);

    if (startDiff > 1e-4 || endDiff > 1e-4 || offsetDiff > 1e-4 || modeDiff) {
      pushAsymmetricTrimPathDiagnosticOnce(ctx, `${componentPath}.fillTrimPath`, sourceId);
    }
  } else if (hasFills && hasStrokes && (start > 1e-4 || end < 1 - 1e-4)) {
    const missingField = strokeTrim == null ? 'strokeTrimPath' : 'fillTrimPath';

    pushAsymmetricTrimPathDiagnosticOnce(
      ctx,
      `${componentPath}.${missingField}`,
      sourceId,
      `GE component defines only ${strokeTrim != null ? 'strokeTrimPath' : 'fillTrimPath'} while both fills and ` +
        'strokes are present; IR trimPath applies synchronously to fills and strokes.',
    );
  }

  return {
    start: { type: 'static', value: start },
    end: { type: 'static', value: end },
    offset: { type: 'static', value: offset },
    mode,
  };
}

interface GEContourAffine2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export function parseGEContourAffine2D(rawTransform: unknown): GEContourAffine2D | undefined {
  if (!isRecord(rawTransform)) {
    return undefined;
  }
  const pos = isRecord(rawTransform['position']) ? rawTransform['position'] : undefined;
  const euler = isRecord(rawTransform['eulerHint']) ? rawTransform['eulerHint'] : undefined;
  const quat = isRecord(rawTransform['quat']) ? rawTransform['quat'] : undefined;
  const scale = isRecord(rawTransform['scale']) ? rawTransform['scale'] : undefined;
  const size = isRecord(rawTransform['size']) ? rawTransform['size'] : undefined;
  const anchor = isRecord(rawTransform['anchor']) ? rawTransform['anchor'] : undefined;
  const px = typeof pos?.['x'] === 'number' && Number.isFinite(pos['x']) ? pos['x'] : 0;
  const py = typeof pos?.['y'] === 'number' && Number.isFinite(pos['y']) ? pos['y'] : 0;
  const ax = typeof anchor?.['x'] === 'number' && Number.isFinite(anchor['x']) ? anchor['x'] : 0;
  const ay = typeof anchor?.['y'] === 'number' && Number.isFinite(anchor['y']) ? anchor['y'] : 0;
  const sx = (typeof scale?.['x'] === 'number' && Number.isFinite(scale['x']) ? scale['x'] : 1) *
    (typeof size?.['x'] === 'number' && Number.isFinite(size['x']) ? size['x'] : 1);
  const sy = (typeof scale?.['y'] === 'number' && Number.isFinite(scale['y']) ? scale['y'] : 1) *
    (typeof size?.['y'] === 'number' && Number.isFinite(size['y']) ? size['y'] : 1);
  let rad = 0;

  if (
    typeof quat?.['x'] === 'number' &&
    typeof quat?.['y'] === 'number' &&
    typeof quat?.['z'] === 'number' &&
    typeof quat?.['w'] === 'number'
  ) {
    rad = Math.atan2(
      2 * (quat['w'] * quat['z'] + quat['x'] * quat['y']),
      1 - 2 * (quat['y'] * quat['y'] + quat['z'] * quat['z']),
    );
  } else if (typeof euler?.['z'] === 'number' && Number.isFinite(euler['z'])) {
    // GE Euler Z positive angle rotates clockwise on screen (-rad in +Y-up GE world coordinates).
    rad = (-euler['z'] * Math.PI) / 180;
  }

  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;

  // Matches `Matrix4.compose(position, quat, scale, anchor)`: T(position) * T(+anchor) * R * S * T(-anchor).
  return {
    a,
    b,
    c,
    d,
    tx: px + ax - (a * ax + c * ay),
    ty: py + ay - (b * ax + d * ay),
  };
}

export function projectGEVertexToIR(
  gx: number,
  gy: number,
  gInX: number,
  gInY: number,
  gOutX: number,
  gOutY: number,
  affine: GEContourAffine2D | undefined,
  ratio: number,
  finalize: (value: number) => number = value => value,
): {
  point: { x: number; y: number };
  inTangent: { x: number; y: number };
  outTangent: { x: number; y: number };
} {
  if (affine == null) {
    return {
      point: { x: finalize(gx / ratio), y: finalize(-gy / ratio) },
      inTangent: { x: finalize(gInX / ratio), y: finalize(-gInY / ratio) },
      outTangent: { x: finalize(gOutX / ratio), y: finalize(-gOutY / ratio) },
    };
  }
  const tx = affine.a * gx + affine.c * gy + affine.tx;
  const ty = affine.b * gx + affine.d * gy + affine.ty;
  const tInX = affine.a * gInX + affine.c * gInY;
  const tInY = affine.b * gInX + affine.d * gInY;
  const tOutX = affine.a * gOutX + affine.c * gOutY;
  const tOutY = affine.b * gOutX + affine.d * gOutY;

  return {
    point: { x: finalize(tx / ratio), y: finalize(-ty / ratio) },
    inTangent: { x: finalize(tInX / ratio), y: finalize(-tInY / ratio) },
    outTangent: { x: finalize(tOutX / ratio), y: finalize(-tOutY / ratio) },
  };
}

function parseCustomPaths(component: Record<string, unknown>, ratio: number): IRBezierPath[] {
  const points = component['points'] as Array<{ x: number; y: number }> | undefined;
  const easingIns = component['easingIns'] as Array<{ x: number; y: number }> | undefined;
  const easingOuts = component['easingOuts'] as Array<{ x: number; y: number }> | undefined;
  const shapes = component['shapes'] as
    | Array<{
        close: boolean;
        indexes: Array<{ point: number; easingIn: number; easingOut: number }>;
        transform?: unknown;
      }>
    | undefined;

  if (points == null || shapes == null) {
    return [];
  }

  return shapes.map(shape => {
    const pathPoints: Array<{ x: number; y: number }> = [];
    const pathInTangents: Array<{ x: number; y: number }> = [];
    const pathOutTangents: Array<{ x: number; y: number }> = [];
    const affine = parseGEContourAffine2D(shape.transform);

    for (const pathIndex of shape.indexes) {
      const point = points[pathIndex.point];

      if (point == null) {
        continue;
      }
      const easingIn = easingIns?.[pathIndex.easingIn];
      const easingOut = easingOuts?.[pathIndex.easingOut];
      const projected = projectGEVertexToIR(
        point.x ?? 0,
        point.y ?? 0,
        easingIn?.x ?? 0,
        easingIn?.y ?? 0,
        easingOut?.x ?? 0,
        easingOut?.y ?? 0,
        affine,
        ratio,
      );

      pathPoints.push(projected.point);
      pathInTangents.push(projected.inTangent);
      pathOutTangents.push(projected.outTangent);
    }

    return {
      points: pathPoints,
      inTangents: pathInTangents,
      outTangents: pathOutTangents,
      closed: shape.close === true,
    };
  }).filter(path => path.points.length > 0);
}

function readScaledNumber(component: Record<string, unknown>, key: string, ratio: number): number | undefined {
  const value = component[key];

  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return value / ratio;
}

function readOptionalNumberField<K extends string>(
  component: Record<string, unknown>,
  key: K,
  normalize: (value: number) => number = value => value,
): Partial<Record<K, IRStaticProperty<number>>> {
  const value = component[key];

  return typeof value === 'number' && Number.isFinite(value)
    ? ({ [key]: { type: 'static', value: normalize(value) } } as Record<K, IRStaticProperty<number>>)
    : {};
}

function readRectangleCornerRadius(
  component: Record<string, unknown>,
  width: number,
  height: number,
): { cornerRadius?: IRStaticProperty<number> } {
  const roundness = component['roundness'];

  if (typeof roundness !== 'number' || !Number.isFinite(roundness)) {
    return {};
  }
  const percentage = Math.min(Math.max(roundness, 0), 100) / 100;

  return { cornerRadius: { type: 'static', value: percentage * Math.min(width, height) / 2 } };
}

function readPointCount(component: Record<string, unknown>): number | undefined {
  const value = component['pointCount'];

  return typeof value === 'number' && Number.isInteger(value) && value >= 2 ? value : undefined;
}

function resolveImageAssetIdFromTexture(textureReference: unknown, ctx: GESceneContext): string | undefined {
  const texture = resolveDataPath(ctx.textureById, textureReference);
  const sourceReference = texture?.['source'];
  const image = sourceReference != null ? resolveDataPath(ctx.imageById, sourceReference) : undefined;
  const sourceId = resolveDataPathId(sourceReference);
  const url = image?.['url'];

  if (sourceId == null || typeof url !== 'string' || url.trim() === '') {
    return undefined;
  }
  const existingId = ctx.imageAssetIdBySourceId.get(sourceId);
  const assetId = isIRId(sourceId) ? sourceId : existingId ?? createId();

  if (!isIRId(sourceId) && existingId == null) {
    ctx.imageAssetIdBySourceId.set(sourceId, assetId);
  }

  ctx.imageAssetById.set(assetId, {
    id: assetId,
    type: 'image',
    source: createIRResourceSource(resolveIRResourceUrl(url, ctx.resourceBaseUrl)),
  });

  return assetId;
}

function mapTextureScaleModeToIR(value: unknown): IRTextureScaleMode | undefined {
  switch (value) {
    case TexturePaintScaleMode.Fill:
      return IRTextureScaleMode.Fill;
    case TexturePaintScaleMode.Fit:
      return IRTextureScaleMode.Fit;
    case TexturePaintScaleMode.Crop:
      return IRTextureScaleMode.Crop;
    case TexturePaintScaleMode.Tile:
      return IRTextureScaleMode.Tile;
    default:
      return undefined;
  }
}

function parseSpriteTexture(
  renderer: unknown,
  spriteAsset: Record<string, unknown> | undefined,
  ctx: GESceneContext,
): EffectsLayerPreservedData['spriteTexture'] {
  const textureRef = isRecord(renderer) && renderer['texture'] != null
    ? renderer['texture']
    : spriteAsset?.['texture'];
  const texture = textureRef == null ? undefined : resolveDataPath(ctx.textureById, textureRef);
  const image = texture == null ? undefined : resolveDataPath(ctx.imageById, texture['source']);

  if (texture == null || image == null) {
    return undefined;
  }
  const textureData = normalizeJSONValue(texture);
  const imageData = normalizeJSONValue(image);

  delete textureData['id'];
  delete textureData['source'];
  delete imageData['id'];
  delete imageData['url'];
  for (const key of ['webp', 'avif', 'ktx2']) {
    const url = imageData[key];

    if (typeof url === 'string' && url !== '') {
      imageData[key] = resolveIRResourceUrl(url, ctx.resourceBaseUrl);
    }
  }

  return { texture: textureData, image: imageData };
}

export interface ParsedItemMaskComponentResult {
  masks?: IRMask[];
  normalizedComponentIds: string[];
}

export function parseItemMaskComponent(
  item: Record<string, unknown>,
  itemId: string,
  origin: [number, number],
  ratio: number,
  ctx: GESceneContext,
): ParsedItemMaskComponentResult {
  const componentRefs = item['components'];

  if (!Array.isArray(componentRefs) || ratio <= 0) {
    return { normalizedComponentIds: [] };
  }
  const normalizedComponentIds: string[] = [];
  const masks: IRMask[] = [];

  for (const ref of componentRefs) {
    const componentId = resolveDataPathId(ref);
    const component = componentId == null ? undefined : ctx.componentById.get(componentId);

    if (componentId == null || component?.['dataType'] !== DataType.MaskComponent) {
      continue;
    }
    if (ctx.itemIdToTrackId.has(componentId) || component['enabled'] === false) {
      ctx.diagnostics.push({
        code: 'GE_MASK_UNSUPPORTED',
        severity: 'warning',
        action: 'unsupported',
        path: `$.components[id=${JSON.stringify(componentId)}]`,
        sourceId: itemId,
        feature: 'mask-component',
        message: 'Animated or disabled GE MaskComponent data was retained in preservedData.',
      });
      continue;
    }
    const rawMasks = component['masks'];

    if (!Array.isArray(rawMasks)) {
      continue;
    }
    const parsedComponentMasks = parsePathMaskEntries(rawMasks, origin, ratio);

    if (parsedComponentMasks == null) {
      ctx.diagnostics.push({
        code: 'GE_MASK_UNSUPPORTED',
        severity: 'warning',
        action: 'unsupported',
        path: `$.components[id=${JSON.stringify(componentId)}].masks`,
        sourceId: itemId,
        feature: 'mask-component',
        message: 'GE MaskComponent contains unsupported contour topology and was retained in preservedData.',
      });
      continue;
    }
    normalizedComponentIds.push(componentId);
    masks.push(...parsedComponentMasks);
  }

  return {
    ...(masks.length > 0 && { masks }),
    normalizedComponentIds,
  };
}

function parsePathMaskEntries(
  rawMasks: unknown[],
  origin: [number, number],
  ratio: number,
): IRMask[] | undefined {
  const result: IRMask[] = [];

  for (const entry of rawMasks) {
    if (!isRecord(entry)) {
      return undefined;
    }
    if (entry['enabled'] === false) {
      continue;
    }
    const mode = mapGEMaskOperationToIR(entry['operation']);
    const path = parseMaskPathData(entry['path'], origin, ratio);

    if (mode == null || path == null) {
      return undefined;
    }
    result.push({
      mode,
      path,
      ...(entry['inverted'] === true && { inverted: true }),
    });
  }

  return result;
}

function mapGEMaskOperationToIR(value: unknown): IRMaskMode | undefined {
  if (value === undefined || value === MaskOperation.Add) {
    return IRMaskMode.Add;
  }
  if (value === MaskOperation.Subtract) {
    return IRMaskMode.Subtract;
  }
  if (value === MaskOperation.Intersect) {
    return IRMaskMode.Intersect;
  }

  return undefined;
}

function parseMaskPathData(
  rawPath: unknown,
  origin: [number, number],
  ratio: number,
): IRBezierPath | undefined {
  if (!isRecord(rawPath)) {
    return undefined;
  }
  const pointsRaw = rawPath['points'];
  const easingInsRaw = Array.isArray(rawPath['easingIns']) ? rawPath['easingIns'] : [];
  const easingOutsRaw = Array.isArray(rawPath['easingOuts']) ? rawPath['easingOuts'] : [];
  const shapesRaw = rawPath['shapes'];

  if (!Array.isArray(pointsRaw) || !Array.isArray(shapesRaw) || shapesRaw.length !== 1) {
    return undefined;
  }
  const contour: unknown = shapesRaw[0];

  if (!isRecord(contour) || contour['close'] !== true || !Array.isArray(contour['indexes'])) {
    return undefined;
  }
  const indexes = contour['indexes'];

  if (indexes.length < 3) {
    return undefined;
  }
  const points: IRBezierPath['points'] = [];
  const inTangents: IRBezierPath['inTangents'] = [];
  const outTangents: IRBezierPath['outTangents'] = [];

  for (const indexEntry of indexes) {
    if (!isRecord(indexEntry)) {
      return undefined;
    }
    const point = readVector2Record(pointsRaw[indexEntry['point'] as number]);
    const inTangent = readVector2Record(easingInsRaw[indexEntry['easingIn'] as number]) ?? { x: 0, y: 0 };
    const outTangent = readVector2Record(easingOutsRaw[indexEntry['easingOut'] as number]) ?? { x: 0, y: 0 };

    if (point == null) {
      return undefined;
    }
    points.push({
      x: cleanNormalizedCoordinate(origin[0] + point.x / ratio),
      y: cleanNormalizedCoordinate(origin[1] - point.y / ratio),
    });
    inTangents.push({
      x: cleanNormalizedCoordinate(inTangent.x / ratio),
      y: cleanNormalizedCoordinate(-inTangent.y / ratio),
    });
    outTangents.push({
      x: cleanNormalizedCoordinate(outTangent.x / ratio),
      y: cleanNormalizedCoordinate(-outTangent.y / ratio),
    });
  }

  return { points, inTangents, outTangents, closed: true };
}

function readVector2Record(value: unknown): { x: number; y: number } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const x = value['x'];
  const y = value['y'];

  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)
    ? { x, y }
    : undefined;
}
