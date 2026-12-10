import type { IRLayer } from '@galacean/animation-ir';
import { DataType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { resolveDataPathId } from '../../common/data-path';
import type { EffectsLayerPreservedData } from '../../preserved-data';
import { translatePositionOverLifetime } from '../converter/normalized-animation';
import { getStaticAnchor3D } from '../converter/transform';
import type { GeneratedItemBinding, GeneratedMiscData, GeneratedVFXItemData } from '../types';

export function applyParenting(
  layers: IRLayer[],
  items: GeneratedVFXItemData[],
  layerToItemId: Record<string, string>,
  ratio: number,
  width: number,
  height: number,
  itemBindings: readonly GeneratedItemBinding[] = [],
  miscs: readonly GeneratedMiscData[] = [],
  layerDataById: Readonly<Record<string, EffectsLayerPreservedData>> = {},
): void {
  const layerById = new Map<string, IRLayer>();

  for (const layer of layers) {
    layerById.set(layer.id, layer);
  }

  const itemById = new Map<string, GeneratedVFXItemData>();

  for (const item of items) {
    itemById.set(item.id, item);
  }
  const bindingByItemId = new Map<string, GeneratedItemBinding>();

  for (const binding of itemBindings) {
    bindingByItemId.set(binding.itemId, binding);
  }
  const miscById = new Map<string, GeneratedMiscData>();

  for (const misc of miscs) {
    miscById.set(misc.id, misc);
  }

  for (const layer of layers) {
    if (layer.parentId == null) {
      continue;
    }

    const childItemId = layerToItemId[layer.id];
    const parentLayer = layerById.get(layer.parentId);

    if (parentLayer == null || childItemId == null) {
      continue;
    }

    const parentItemId = layerToItemId[parentLayer.id];

    if (parentItemId == null) {
      continue;
    }

    const childItem = itemById.get(childItemId);

    if (childItem == null) {
      continue;
    }

    childItem.parentId = parentItemId;

    const parentAnchor = getStaticAnchor3D(parentLayer);
    const adjustX = -ratio * (parentAnchor[0] - width / 2);
    const adjustY = ratio * (parentAnchor[1] - height / 2);
    const adjustZ = ratio * parentAnchor[2];

    childItem.transform.position.x = normalizeZero(childItem.transform.position.x + adjustX);
    childItem.transform.position.y = normalizeZero(childItem.transform.position.y + adjustY);
    childItem.transform.position.z = normalizeZero(childItem.transform.position.z + adjustZ);

    if (layerDataById[layer.id]?.positionOverLifetime == null) {
      translateBoundItemPositionTrack(childItemId, [adjustX, adjustY, adjustZ], bindingByItemId, miscById);
    }
  }
}

function translateBoundItemPositionTrack(
  itemId: string,
  delta: readonly [number, number, number],
  bindingByItemId: ReadonlyMap<string, GeneratedItemBinding>,
  miscById: ReadonlyMap<string, GeneratedMiscData>,
): void {
  const binding = bindingByItemId.get(itemId);

  if (binding?.objectBindingTrackId == null) {
    return;
  }
  const objectBindingTrack = miscById.get(binding.objectBindingTrackId);
  const childRefs = objectBindingTrack?.['children'];

  if (!Array.isArray(childRefs)) {
    return;
  }
  for (const childRef of childRefs) {
    const childTrackId = resolveDataPathId(childRef);
    const childTrack = childTrackId == null ? undefined : miscById.get(childTrackId);

    if (childTrack?.dataType !== DataType.TransformTrack || !Array.isArray(childTrack['clips'])) {
      continue;
    }
    for (const clipRef of childTrack['clips']) {
      const clipId = resolveDataPathId(clipRef);
      const asset = clipId == null ? undefined : miscById.get(clipId);

      if (asset?.dataType !== DataType.TransformPlayableAsset || asset['positionOverLifetime'] == null) {
        continue;
      }
      asset['positionOverLifetime'] = translatePositionOverLifetime(
        asset['positionOverLifetime'],
        delta,
      );
    }
  }
}
