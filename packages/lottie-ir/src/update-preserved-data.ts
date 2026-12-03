import type { IRAsset, IRComposition, IRLayer, IRScene } from '@galacean/animation-ir';
import { isJSONValueEqual, isRecord } from './common/json-normalization';
import {
  invalidateLottieLayerPreservedData,
  type LottieLayerPreservedDataInvalidationTarget,
} from './layer-preserved-data';
import {
  assertLottieToIRPreservedDataMatchesScene,
  type LottieCompositionSourceBinding,
  type LottieToIRPreservedData,
} from './preserved-data';

/** A retained Lottie field invalidated by an IR edit; IDs refer to the baseline IR Composition, Layer, or Asset. */
export interface LottieToIRPreservedDataChange {
  compositionId?: string;
  layerId?: string;
  assetId?: string;
  field: string;
}

/** Optional reporting of Lottie fields invalidated during preserved-data reconciliation. */
export interface UpdateLottieToIRPreservedDataOptions {
  /** Reports field invalidations synchronously; callback errors propagate to the caller. */
  onChange?: (change: LottieToIRPreservedDataChange) => void;
}

/**
 * Reconciles paired Lottie data against IR edits, returning a cloned sidecar without mutating any input.
 * Conflicting Lottie fields and deleted bindings are removed so retained values do not override IR edits on export.
 */
export function updateLottieToIRPreservedData(
  baselineScene: IRScene,
  updatedScene: IRScene,
  preservedData: LottieToIRPreservedData,
  options: UpdateLottieToIRPreservedDataOptions = {},
): LottieToIRPreservedData {
  assertLottieToIRPreservedDataMatchesScene(baselineScene, preservedData);

  const updatedPreservedData = structuredClone(preservedData);

  reconcileAssetBindings(baselineScene.assets, updatedScene.assets, updatedPreservedData, options);

  const updatedCompositionById = new Map(
    updatedScene.compositions.map(composition => [composition.id, composition] as const),
  );

  for (const baselineComposition of baselineScene.compositions) {
    const updatedComposition = updatedCompositionById.get(baselineComposition.id);
    const binding = updatedPreservedData.compositionBindings[baselineComposition.id];

    if (updatedComposition == null) {
      delete updatedPreservedData.compositionBindings[baselineComposition.id];
      continue;
    }
    if (binding == null) {
      continue;
    }

    reconcileCompositionLayerOrder(baselineComposition, updatedComposition, binding);

    const updatedLayerById = new Map(updatedComposition.layers.map(layer => [layer.id, layer] as const));

    for (const baselineLayer of baselineComposition.layers) {
      const updatedLayer = updatedLayerById.get(baselineLayer.id);

      if (updatedLayer == null) {
        delete binding.layerDataById[baselineLayer.id];
        clearSyntheticHelpersForDeletedChild(binding, baselineLayer.id, baselineComposition.id, options);
        continue;
      }

      invalidateChangedLayerFields(
        baselineScene,
        updatedScene,
        baselineComposition.id,
        baselineLayer,
        updatedLayer,
        updatedPreservedData,
        options,
      );
    }
  }

  assertLottieToIRPreservedDataMatchesScene(updatedScene, updatedPreservedData);

  return updatedPreservedData;
}

function reconcileAssetBindings(
  baselineAssets: IRAsset[],
  updatedAssets: IRAsset[],
  preservedData: LottieToIRPreservedData,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const baselineAssetById = new Map(baselineAssets.map(asset => [asset.id, asset] as const));
  const updatedAssetById = new Map(updatedAssets.map(asset => [asset.id, asset] as const));

  for (const assetId of Object.keys(preservedData.assetBindings)) {
    const baselineAsset = baselineAssetById.get(assetId);
    const updatedAsset = updatedAssetById.get(assetId);

    if (updatedAsset == null || baselineAsset == null || !isJSONValueEqual(baselineAsset, updatedAsset)) {
      delete preservedData.assetBindings[assetId];
      if (updatedAsset != null) {
        options.onChange?.({ assetId, field: 'assetBinding' });
      }
    }
  }
}

function reconcileCompositionLayerOrder(
  baselineComposition: IRComposition,
  updatedComposition: IRComposition,
  binding: LottieCompositionSourceBinding,
): void {
  const updatedTopDownIds = updatedComposition.layers.map(layer => layer.id).toReversed();
  const updatedIdSet = new Set(updatedTopDownIds);
  const unmappedKeySet = new Set((binding.unmappedLayers ?? []).map(entry => entry.slotKey));

  // Filter removed IR layers while keeping unmapped slots in place.
  const filteredOrder = binding.sourceLayerOrder.filter(entry => (
    entry.kind === 'unmapped'
      ? unmappedKeySet.has(entry.slotKey)
      : updatedIdSet.has(entry.layerId)
  ));
  const existingLayerIdSet = new Set(
    filteredOrder.flatMap(entry => (entry.kind === 'layer' ? [entry.layerId] : [])),
  );
  const baselineTopDownRetained = baselineComposition.layers
    .map(layer => layer.id)
    .toReversed()
    .filter(id => existingLayerIdSet.has(id));
  const updatedRetainedExisting = updatedTopDownIds.filter(id => existingLayerIdSet.has(id));

  let reordered = filteredOrder;

  if (baselineTopDownRetained.some((id, index) => id !== updatedRetainedExisting[index])) {
    let irCursor = 0;

    reordered = filteredOrder.map(entry => (
      entry.kind === 'unmapped'
        ? entry
        : { kind: 'layer', layerId: updatedRetainedExisting[irCursor++] }
    ));
  }

  // Insert newly added IR layers into their relative top-to-bottom painter position.
  for (let index = 0; index < updatedTopDownIds.length; index++) {
    const id = updatedTopDownIds[index];

    if (existingLayerIdSet.has(id)) {
      continue;
    }
    const nextKnownId = updatedTopDownIds.slice(index + 1).find(candidate =>
      reordered.some(entry => entry.kind === 'layer' && entry.layerId === candidate),
    );
    const insertAt = nextKnownId != null
      ? reordered.findIndex(entry => entry.kind === 'layer' && entry.layerId === nextKnownId)
      : reordered.length;

    reordered.splice(insertAt, 0, { kind: 'layer', layerId: id });
    existingLayerIdSet.add(id);
  }

  binding.sourceLayerOrder = reordered;
}

function clearSyntheticHelpersForDeletedChild(
  binding: LottieCompositionSourceBinding,
  deletedChildId: string,
  compositionId: string,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  for (const [helperId, helperData] of Object.entries(binding.layerDataById)) {
    if (helperData.syntheticParentForLayerId === deletedChildId) {
      delete helperData.syntheticParentForLayerId;
      options.onChange?.({ compositionId, layerId: helperId, field: 'syntheticParentForLayerId' });
      if (Object.keys(helperData).length === 0) {
        delete binding.layerDataById[helperId];
      }
    }
  }
}

function invalidateChangedLayerFields(
  baselineScene: IRScene,
  updatedScene: IRScene,
  compositionId: string,
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
  preservedData: LottieToIRPreservedData,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const targets = new Set<LottieLayerPreservedDataInvalidationTarget>();

  if (baselineLayer.type !== updatedLayer.type) {
    for (const target of [
      'position', 'rotation', 'scale', 'opacity', 'anchor',
      'time', 'blendMode', 'mask', 'matte', 'parent', 'content',
    ] as const) {
      targets.add(target);
    }
  } else {
    const baseTransform = baselineLayer.transform;
    const nextTransform = updatedLayer.transform;

    if (!isJSONValueEqual(baseTransform?.position, nextTransform?.position)) {
      targets.add('position');
    }
    if (!isJSONValueEqual(baseTransform?.rotation, nextTransform?.rotation)) {
      targets.add('rotation');
    }
    if (!isJSONValueEqual(baseTransform?.scale, nextTransform?.scale)) {
      targets.add('scale');
    }
    if (!isJSONValueEqual(baseTransform?.opacity, nextTransform?.opacity)) {
      targets.add('opacity');
    }
    if (!isJSONValueEqual(baseTransform?.anchor, nextTransform?.anchor) ||
      !isJSONValueEqual(baselineLayer.localBounds, updatedLayer.localBounds)) {
      targets.add('anchor');
    }
    if (!isJSONValueEqual(baselineLayer.time, updatedLayer.time) ||
      baselineLayer.endBehavior !== updatedLayer.endBehavior) {
      targets.add('time');
    }
    if (baselineLayer.blendMode !== updatedLayer.blendMode) {
      targets.add('blendMode');
    }
    if (!isJSONValueEqual(baselineLayer.masks, updatedLayer.masks)) {
      targets.add('mask');
    }
    if (!isJSONValueEqual(baselineLayer.matte, updatedLayer.matte)) {
      targets.add('matte');
    }
    if (baselineLayer.parentId !== updatedLayer.parentId) {
      targets.add('parent');
      clearChildSyntheticHelperFlags(preservedData, compositionId, baselineLayer.id, options);
    }
    if (hasLayerContentChanged(baselineScene.assets, updatedScene.assets, baselineLayer, updatedLayer)) {
      targets.add('content');
    }
  }

  const changedBounds = baselineLayer.type === updatedLayer.type &&
    !isJSONValueEqual(baselineLayer.localBounds, updatedLayer.localBounds);

  for (const target of targets) {
    const removedFields = invalidateLottieLayerPreservedData(
      preservedData,
      compositionId,
      baselineLayer.id,
      target,
    );

    for (const field of removedFields) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field });
    }
  }

  if (changedBounds) {
    reconcileLayerBoundsPreservedData(
      compositionId,
      baselineLayer,
      updatedLayer,
      preservedData,
      options,
    );
  }
}

function reconcileLayerBoundsPreservedData(
  compositionId: string,
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
  preservedData: LottieToIRPreservedData,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const binding = preservedData.compositionBindings[compositionId];
  const layerData = binding?.layerDataById[baselineLayer.id];

  if (
    binding != null &&
    baselineLayer.type === 'text' &&
    updatedLayer.type === 'text' &&
    layerData?.textData != null
  ) {
    reconcileTextBoundsPreservedData(compositionId, baselineLayer, updatedLayer, binding, layerData, options);
  }

  if (baselineLayer.type === 'image' && updatedLayer.type === 'image') {
    const sizeChanged = baselineLayer.localBounds.width !== updatedLayer.localBounds.width ||
      baselineLayer.localBounds.height !== updatedLayer.localBounds.height;

    if (sizeChanged) {
      if (layerData?.extraFields != null && ('w' in layerData.extraFields || 'h' in layerData.extraFields)) {
        delete layerData.extraFields['w'];
        delete layerData.extraFields['h'];
        if (Object.keys(layerData.extraFields).length === 0) {
          delete layerData.extraFields;
        }
        options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'extraFields.dimensions' });
      }
      if (layerData?.sourceRefId !== undefined) {
        delete layerData.sourceRefId;
        options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'sourceRefId' });
      }
      if (binding != null && layerData != null && Object.keys(layerData).length === 0) {
        delete binding.layerDataById[baselineLayer.id];
      }
      const assetId = updatedLayer.content.assetId;
      const imageBinding = preservedData.assetBindings[assetId];

      if (imageBinding?.assetType === 'image' && (imageBinding.w !== undefined || imageBinding.h !== undefined)) {
        delete imageBinding.w;
        delete imageBinding.h;
        options.onChange?.({ assetId, field: 'assetBinding.dimensions' });
      }
    }
  }
}

function reconcileTextBoundsPreservedData(
  compositionId: string,
  baselineLayer: Extract<IRLayer, { type: 'text' }>,
  updatedLayer: Extract<IRLayer, { type: 'text' }>,
  binding: LottieCompositionSourceBinding,
  layerData: LottieCompositionSourceBinding['layerDataById'][string],
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const textData = layerData.textData;
  const documentProp = isRecord(textData) ? textData['d'] : undefined;
  const keyframes = isRecord(documentProp) && Array.isArray(documentProp['k']) ? documentProp['k'] : undefined;
  const documentRecords = keyframes
    ?.map(entry => (isRecord(entry) && isRecord(entry['s']) ? entry['s'] : undefined))
    .filter((doc): doc is Record<string, unknown> => doc != null);

  if (documentRecords == null || documentRecords.length === 0) {
    delete layerData.textData;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData' });
    if (Object.keys(layerData).length === 0) {
      delete binding.layerDataById[baselineLayer.id];
    }

    return;
  }

  const nextBounds = updatedLayer.localBounds;

  if (nextBounds == null) {
    let removedPs = false;
    let removedSz = false;

    for (const doc of documentRecords) {
      if ('ps' in doc) {
        delete doc['ps'];
        removedPs = true;
      }
      if ('sz' in doc) {
        delete doc['sz'];
        removedSz = true;
      }
    }
    if (removedPs) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData.d.k.s.ps' });
    }
    if (removedSz) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData.d.k.s.sz' });
    }

    return;
  }

  const sizeMode = updatedLayer.content.sizeMode;
  const usesTextBox = hasAuthoredTextBox(documentRecords[0]) || sizeMode === 'fixed' || sizeMode === 'auto-height';

  if (!usesTextBox) {
    delete layerData.textData;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData' });
    if (Object.keys(layerData).length === 0) {
      delete binding.layerDataById[baselineLayer.id];
    }

    return;
  }

  const prevBounds = baselineLayer.localBounds;
  const xChanged = prevBounds?.x !== nextBounds.x;
  const yChanged = prevBounds?.y !== nextBounds.y;
  const widthChanged = prevBounds?.width !== nextBounds.width;
  const heightChanged = prevBounds?.height !== nextBounds.height;
  let updatedPs = false;
  let updatedSz = false;

  if (xChanged || yChanged) {
    for (const doc of documentRecords) {
      if (!hasAuthoredTextBox(doc) && sizeMode !== 'fixed' && sizeMode !== 'auto-height') {
        continue;
      }
      const currentPs = Array.isArray(doc['ps']) ? doc['ps'] : undefined;
      const currentX = readFiniteCoordinate(currentPs?.[0], 0);
      const currentY = readFiniteCoordinate(currentPs?.[1], 0);
      const nextPs = [
        xChanged ? nextBounds.x : currentX,
        yChanged ? nextBounds.y : currentY,
      ];

      if (!isJSONValueEqual([currentX, currentY], nextPs) || (currentPs != null && !isJSONValueEqual(currentPs, nextPs))) {
        doc['ps'] = nextPs;
        updatedPs = true;
      }
    }
    if (updatedPs) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData.d.k.s.ps' });
    }
  }

  if (widthChanged || heightChanged) {
    for (const doc of documentRecords) {
      if (!hasAuthoredTextBox(doc) && sizeMode !== 'fixed' && sizeMode !== 'auto-height') {
        continue;
      }
      const currentSz = Array.isArray(doc['sz']) ? doc['sz'] : undefined;
      const nextSz = [
        widthChanged ? nextBounds.width : readFiniteCoordinate(currentSz?.[0], prevBounds?.width ?? 1),
        heightChanged ? nextBounds.height : readFiniteCoordinate(currentSz?.[1], prevBounds?.height ?? 1),
      ];

      if (!isJSONValueEqual(doc['sz'], nextSz)) {
        doc['sz'] = nextSz;
        updatedSz = true;
      }
    }
    if (updatedSz) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textData.d.k.s.sz' });
    }
  }
}

function hasAuthoredTextBox(doc: Record<string, unknown>): boolean {
  const sz = doc['sz'];

  return Array.isArray(sz) &&
    typeof sz[0] === 'number' && Number.isFinite(sz[0]) && sz[0] > 0 &&
    typeof sz[1] === 'number' && Number.isFinite(sz[1]) && sz[1] > 0;
}

function readFiniteCoordinate(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clearChildSyntheticHelperFlags(
  preservedData: LottieToIRPreservedData,
  compositionId: string,
  childLayerId: string,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const binding = preservedData.compositionBindings[compositionId];

  if (binding == null) {
    return;
  }
  for (const [helperId, helperData] of Object.entries(binding.layerDataById)) {
    if (helperData.syntheticParentForLayerId === childLayerId) {
      delete helperData.syntheticParentForLayerId;
      options.onChange?.({ compositionId, layerId: helperId, field: 'syntheticParentForLayerId' });
      if (Object.keys(helperData).length === 0) {
        delete binding.layerDataById[helperId];
      }
    }
  }
}

function hasLayerContentChanged(
  baselineAssets: IRAsset[],
  updatedAssets: IRAsset[],
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
): boolean {
  if (baselineLayer.type === 'null' && updatedLayer.type === 'null') {
    return false;
  }
  const baseContent = baselineLayer.type === 'null' ? undefined : baselineLayer.content;
  const nextContent = updatedLayer.type === 'null' ? undefined : updatedLayer.content;

  if (!isJSONValueEqual(baseContent, nextContent)) {
    return true;
  }
  if (baselineLayer.type === 'image' && updatedLayer.type === 'image') {
    const baseAsset = baselineAssets.find(asset => asset.id === baselineLayer.content.assetId);
    const nextAsset = updatedAssets.find(asset => asset.id === updatedLayer.content.assetId);

    return !isJSONValueEqual(baseAsset, nextAsset);
  }
  if (baselineLayer.type === 'text' && updatedLayer.type === 'text') {
    const baseFont = baselineAssets.find(asset => asset.id === baselineLayer.content.fontAssetId);
    const nextFont = updatedAssets.find(asset => asset.id === updatedLayer.content.fontAssetId);

    return !isJSONValueEqual(baseFont, nextFont);
  }

  return false;
}
