import type { IRLayer } from '@galacean/animation-ir';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { createId } from '../../common/id';
import type { GeneratedComponentData, LayerGenerationContext } from '../types';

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

export function restoreComponentRenderData(
  layer: IRLayer,
  component: GeneratedComponentData,
  ctx: LayerGenerationContext,
): void {
  const data = ctx.layerDataById[layer.id];

  if (data?.renderer != null && isRecord(component['renderer'])) {
    component['renderer'] = { ...component['renderer'], ...normalizeJSONValue(data.renderer) };
  }
  if (data?.geometry != null) {
    component['geometry'] = normalizeJSONValue(data.geometry);
  }
}
