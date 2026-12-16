import { IRShapePrimitiveType, type IRLayer } from '@galacean/animation-ir';
import { BlendingMode, DataType, type DataPath, ShapePrimitiveType } from '@galacean/effects-specification';
import { toDataPath } from '../../common/data-path';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { createId } from '../../common/id';
import {
  hasPreservedCustomVertexTrack, hasPreservedShapeTransformTrack,
} from '../../common/shape-timeline-paths';
import type { EffectsLayerPreservedData } from '../../preserved-data';
import { isMappedGEBlendingMode } from '../mapping';
import type { ECSCollector, GeneratedComponentData, LayerGenerationContext } from '../types';

export function resolveComponentId(layer: IRLayer, ctx: LayerGenerationContext): string {
  const sourceComponentId = ctx.layerDataById[layer.id]?.sourceComponentId;

  if (
    sourceComponentId != null &&
    !ctx.collector.components.some(component => component.id === sourceComponentId)
  ) {
    return sourceComponentId;
  }

  return createId();
}

export function isPreservedTrackMatteSource(mask: Record<string, unknown> | undefined): boolean {
  return mask?.['isTrackMatte'] === true;
}

export function shouldDisableComponent(layer: IRLayer, ctx: LayerGenerationContext): boolean {
  return !layer.visible || ctx.inheritedHidden === true;
}

/** Copy a preserved GE track matte whose target references are remapped after generation. */
export function copyPreservedMaskToComponent(
  layer: IRLayer,
  component: GeneratedComponentData,
  ctx: LayerGenerationContext,
): void {
  const preservedMask = ctx.layerDataById[layer.id]?.mask;

  if (preservedMask == null || component['trackMatte'] != null) {
    return;
  }
  if (isPreservedTrackMatteSource(preservedMask)) {
    const sourceVisible = layer.visible && ctx.inheritedHidden !== true;

    delete component['enabled'];
    component['trackMatte'] = {
      isTrackMatte: true,
      ...(sourceVisible && { sourceVisible: true }),
      ...(preservedMask['alphaMaskEnabled'] === true && { alphaMaskEnabled: true }),
    };

    return;
  }

  const normalized = normalizeJSONValue(preservedMask);

  if (normalized['isTrackMatte'] === false) {
    delete normalized['isTrackMatte'];
  }
  component['trackMatte'] = normalized;
}

/**
 * Determines whether a generated GE `ShapeComponent` should preserve its source `component.transform`
 * (and zero out item-level shape position offset to avoid double-applying the offset).
 */
export function shouldRestorePreservedShapeTransform(
  layer: IRLayer,
  renderStyleCount: number,
  isMultiEpoch: boolean,
  layerData: EffectsLayerPreservedData | undefined,
): boolean {
  return (
    layer.type === 'shape' &&
    layer.content.shapes.length === 1 &&
    renderStyleCount === 1 &&
    !isMultiEpoch &&
    hasPreservedShapeTransformTrack(layerData?.componentTimeline)
  );
}

export function restoreComponentRenderData(
  layer: IRLayer,
  component: GeneratedComponentData,
  ctx: LayerGenerationContext,
  shapeOptions?: { renderStyleCount?: number; isMultiEpoch?: boolean },
): void {
  const data = ctx.layerDataById[layer.id];

  if (data?.renderer != null && isRecord(component['renderer'])) {
    const preservedRenderer = normalizeJSONValue(data.renderer);

    if (
      layer.blendMode != null ||
      component['renderer']['blending'] !== undefined ||
      preservedRenderer['blending'] === BlendingMode.ALPHA ||
      isMappedGEBlendingMode(preservedRenderer['blending'])
    ) {
      delete preservedRenderer['blending'];
    }
    component['renderer'] = { ...component['renderer'], ...preservedRenderer };
  }
  if (data?.geometry != null) {
    component['geometry'] = normalizeJSONValue(data.geometry);
  }
  if (
    data?.customShapeGeometry != null &&
    component['dataType'] === DataType.ShapeComponent &&
    component['type'] === ShapePrimitiveType.Custom &&
    layer.type === 'shape' &&
    layer.content.shapes.length === 1 &&
    layer.content.shapes[0].primitiveType === IRShapePrimitiveType.Custom &&
    layer.content.shapes[0].customPaths.type === 'static' &&
    shapeOptions?.isMultiEpoch !== true &&
    hasPreservedCustomVertexTrack(data.componentTimeline)
  ) {
    const rawGeo = normalizeJSONValue(data.customShapeGeometry);

    for (const key of ['points', 'easingIns', 'easingOuts', 'shapes'] as const) {
      if (rawGeo[key] !== undefined) {
        component[key] = rawGeo[key];
      } else if (key === 'easingIns' || key === 'easingOuts') {
        component[key] = [];
      }
    }
  }
  if (
    data?.shapeTransform != null &&
    component['dataType'] === DataType.ShapeComponent &&
    shouldRestorePreservedShapeTransform(
      layer,
      shapeOptions?.renderStyleCount ?? 1,
      shapeOptions?.isMultiEpoch === true,
      data,
    )
  ) {
    component['transform'] = normalizeJSONValue(data.shapeTransform);
  }
}

export function registerGETexture(
  collector: ECSCollector,
  imageUrl: string,
  cache: Map<string, DataPath>,
  preserved?: EffectsLayerPreservedData['spriteTexture'],
): DataPath {
  const cacheKey = JSON.stringify([imageUrl, preserved]);
  const cached = cache.get(cacheKey);

  if (cached != null) {
    return cached;
  }

  const imageId = createId();
  const textureId = createId();

  collector.images.push({ ...preserved?.image, id: imageId, url: imageUrl });
  collector.textures.push({
    flipY: true,
    ...preserved?.texture,
    id: textureId,
    dataType: DataType.Texture,
    source: toDataPath(imageId),
  });

  const dataPathRef = toDataPath(textureId);

  cache.set(cacheKey, dataPathRef);

  return dataPathRef;
}
