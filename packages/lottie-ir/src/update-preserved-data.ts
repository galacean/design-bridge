import type { IRAsset, IRComposition, IRLayer, IRScene } from '@galacean/animation-ir';
import { isJSONValueEqual, isRecord, normalizeJSONValue } from './common/json-normalization';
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

  const { baselineScene: _previousBaseline, ...preservedWithoutBaseline } = preservedData;
  const updatedPreservedData: LottieToIRPreservedData = {
    ...structuredClone(preservedWithoutBaseline),
    baselineScene: normalizeJSONValue(updatedScene),
  };

  reconcileAssetBindings(baselineScene.assets, updatedScene.assets, updatedPreservedData, options);

  const baselineCompositionById = new Map(
    baselineScene.compositions.map(composition => [composition.id, composition] as const),
  );
  const updatedCompositionById = new Map(
    updatedScene.compositions.map(composition => [composition.id, composition] as const),
  );

  for (const baselineComposition of baselineScene.compositions) {
    const updatedComposition = updatedCompositionById.get(baselineComposition.id);
    const baselineBinding = preservedData.compositionBindings[baselineComposition.id];
    const binding = updatedPreservedData.compositionBindings[baselineComposition.id];

    if (updatedComposition == null) {
      delete updatedPreservedData.compositionBindings[baselineComposition.id];
      continue;
    }
    if (binding == null || baselineBinding == null) {
      continue;
    }

    const helperChildrenBySourceAncestorInd = collectHelperChildrenBySourceAncestorInd(baselineBinding);

    reconcileCompositionLayerOrder(baselineComposition, updatedComposition, binding);

    const updatedLayerById = new Map(updatedComposition.layers.map(layer => [layer.id, layer] as const));

    for (const baselineLayer of baselineComposition.layers) {
      const updatedLayer = updatedLayerById.get(baselineLayer.id);
      const baselineLayerData = baselineBinding.layerDataById[baselineLayer.id];

      if (updatedLayer == null) {
        delete binding.layerDataById[baselineLayer.id];
        clearSyntheticHelpersForDeletedChild(binding, baselineLayer.id, baselineComposition.id, options);
        if (baselineLayerData?.syntheticParentForLayerId != null) {
          materializeSyntheticHelperChain(
            binding,
            baselineLayerData.syntheticParentForLayerId,
            baselineComposition.id,
            options,
          );
        }
        if (typeof baselineLayerData?.sourceInd === 'number') {
          for (const childId of helperChildrenBySourceAncestorInd.get(baselineLayerData.sourceInd) ?? []) {
            materializeSyntheticHelperChain(binding, childId, baselineComposition.id, options);
          }
        }
        continue;
      }

      invalidateChangedLayerFields({
        baselineScene,
        updatedScene,
        baselineComposition,
        updatedComposition,
        baselineCompositionById,
        updatedCompositionById,
        baselineBinding,
        helperChildrenBySourceAncestorInd,
        baselineLayer,
        updatedLayer,
        preservedData: updatedPreservedData,
        options,
      });
    }

    reconcileCompositionReferences(
      baselineComposition,
      updatedComposition,
      baselineBinding,
      binding,
      options,
    );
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
      if ('sourceParentInd' in helperData) {
        delete helperData.sourceParentInd;
        options.onChange?.({ compositionId, layerId: helperId, field: 'sourceParentInd' });
      }
      if (Object.keys(helperData).length === 0) {
        delete binding.layerDataById[helperId];
      }
    }
  }
}

function materializeSyntheticHelperChain(
  binding: LottieCompositionSourceBinding,
  childLayerId: string,
  compositionId: string,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  clearSyntheticHelpersForDeletedChild(binding, childLayerId, compositionId, options);

  const childData = binding.layerDataById[childLayerId];

  if (childData != null && 'sourceParentInd' in childData) {
    delete childData.sourceParentInd;
    options.onChange?.({ compositionId, layerId: childLayerId, field: 'sourceParentInd' });
    if (Object.keys(childData).length === 0) {
      delete binding.layerDataById[childLayerId];
    }
  }
}

function collectHelperChildrenBySourceAncestorInd(
  baselineBinding: LottieCompositionSourceBinding,
): Map<number, Set<string>> {
  const parentIndByInd = new Map<number, number>();

  for (const layerData of Object.values(baselineBinding.layerDataById)) {
    if (
      layerData.syntheticParentForLayerId == null &&
      typeof layerData.sourceInd === 'number' &&
      typeof layerData.sourceParentInd === 'number'
    ) {
      parentIndByInd.set(layerData.sourceInd, layerData.sourceParentInd);
    }
  }

  const childrenWithHelpers = new Set<string>();

  for (const layerData of Object.values(baselineBinding.layerDataById)) {
    if (layerData.syntheticParentForLayerId != null) {
      childrenWithHelpers.add(layerData.syntheticParentForLayerId);
    }
  }

  const result = new Map<number, Set<string>>();

  for (const childId of childrenWithHelpers) {
    let cursor = baselineBinding.layerDataById[childId]?.sourceParentInd;
    const visited = new Set<number>();

    while (typeof cursor === 'number' && !visited.has(cursor)) {
      visited.add(cursor);
      const set = result.get(cursor) ?? new Set<string>();

      set.add(childId);
      result.set(cursor, set);
      cursor = parentIndByInd.get(cursor);
    }
  }

  return result;
}

function invalidateChangedLayerFields(params: {
  baselineScene: IRScene;
  updatedScene: IRScene;
  baselineComposition: IRComposition;
  updatedComposition: IRComposition;
  baselineCompositionById: ReadonlyMap<string, IRComposition>;
  updatedCompositionById: ReadonlyMap<string, IRComposition>;
  baselineBinding: LottieCompositionSourceBinding;
  helperChildrenBySourceAncestorInd: ReadonlyMap<number, ReadonlySet<string>>;
  baselineLayer: IRLayer;
  updatedLayer: IRLayer;
  preservedData: LottieToIRPreservedData;
  options: UpdateLottieToIRPreservedDataOptions;
}): void {
  const {
    baselineScene,
    updatedScene,
    baselineComposition,
    updatedComposition,
    baselineCompositionById,
    updatedCompositionById,
    baselineBinding,
    helperChildrenBySourceAncestorInd,
    baselineLayer,
    updatedLayer,
    preservedData,
    options,
  } = params;
  const compositionId = baselineComposition.id;
  const binding = preservedData.compositionBindings[compositionId];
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
    if (baselineLayer.type === 'precomp' && updatedLayer.type === 'precomp') {
      const baselineTargetComp = baselineCompositionById.get(baselineLayer.content.compositionId);
      const updatedTargetComp = updatedCompositionById.get(updatedLayer.content.compositionId);

      if (baselineComposition.frameRate !== updatedComposition.frameRate) {
        targets.add('time');
      } else if (
        baselineLayer.content.compositionId !== updatedLayer.content.compositionId ||
        baselineTargetComp?.frameRate !== updatedTargetComp?.frameRate ||
        (updatedLayer.time.sourceStartFrame == null && baselineTargetComp?.inPoint !== updatedTargetComp?.inPoint)
      ) {
        targets.add('precompTiming');
      }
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
  const baselineLayerData = baselineBinding.layerDataById[baselineLayer.id];
  const baselineHelperChildId = baselineLayerData?.syntheticParentForLayerId;

  if (
    binding != null &&
    (baselineLayer.type !== updatedLayer.type || baselineLayer.visible !== updatedLayer.visible) &&
    binding.layerDataById[baselineLayer.id]?.hd != null
  ) {
    delete binding.layerDataById[baselineLayer.id].hd;
    if (Object.keys(binding.layerDataById[baselineLayer.id]).length === 0) {
      delete binding.layerDataById[baselineLayer.id];
    }
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'hd' });
  }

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

  if (
    binding != null &&
    baselineHelperChildId != null &&
    binding.layerDataById[baselineLayer.id]?.syntheticParentForLayerId == null
  ) {
    materializeSyntheticHelperChain(binding, baselineHelperChildId, compositionId, options);
  }

  if (
    binding != null &&
    typeof baselineLayerData?.sourceInd === 'number' &&
    (
      targets.has('position') ||
      targets.has('rotation') ||
      targets.has('scale') ||
      targets.has('anchor') ||
      targets.has('parent')
    )
  ) {
    for (const childId of helperChildrenBySourceAncestorInd.get(baselineLayerData.sourceInd) ?? []) {
      materializeSyntheticHelperChain(binding, childId, compositionId, options);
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
  materializeSyntheticHelperChain(binding, childLayerId, compositionId, options);
}

function ensureLayerSourceInd(
  binding: LottieCompositionSourceBinding,
  layerId: string,
): number {
  const layerData = (binding.layerDataById[layerId] ??= {});

  if (
    typeof layerData.sourceInd === 'number' &&
    Number.isSafeInteger(layerData.sourceInd) &&
    layerData.sourceInd > 0
  ) {
    return layerData.sourceInd;
  }

  const usedInds = new Set<number>();

  for (const entry of binding.unmappedLayers ?? []) {
    const rawInd = entry.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      usedInds.add(rawInd);
    }
  }
  for (const data of Object.values(binding.layerDataById)) {
    if (typeof data.sourceInd === 'number' && Number.isSafeInteger(data.sourceInd) && data.sourceInd > 0) {
      usedInds.add(data.sourceInd);
    }
  }

  let candidate = 1;

  while (usedInds.has(candidate)) {
    candidate++;
  }
  layerData.sourceInd = candidate;

  return candidate;
}

function findEffectivePreviousStackEntry(
  order: LottieCompositionSourceBinding['sourceLayerOrder'],
  targetIndex: number,
  binding: LottieCompositionSourceBinding,
): LottieCompositionSourceBinding['sourceLayerOrder'][number] | undefined {
  for (let index = targetIndex - 1; index >= 0; index--) {
    const entry = order[index];

    if (entry.kind === 'layer' && binding.layerDataById[entry.layerId]?.syntheticParentForLayerId != null) {
      continue;
    }

    return entry;
  }

  return undefined;
}

function reconcileCompositionReferences(
  baselineComposition: IRComposition,
  updatedComposition: IRComposition,
  baselineBinding: LottieCompositionSourceBinding,
  binding: LottieCompositionSourceBinding,
  options: UpdateLottieToIRPreservedDataOptions,
): void {
  const compositionId = baselineComposition.id;
  const updatedLayerById = new Map(updatedComposition.layers.map(layer => [layer.id, layer] as const));
  const remainingInds = new Set<number>();

  for (const unmapped of binding.unmappedLayers ?? []) {
    const rawInd = unmapped.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      remainingInds.add(rawInd);
    }
  }
  for (const data of Object.values(binding.layerDataById)) {
    if (typeof data.sourceInd === 'number' && Number.isSafeInteger(data.sourceInd) && data.sourceInd > 0) {
      remainingInds.add(data.sourceInd);
    }
  }

  const deletedSourceInds = new Set<number>();

  for (const baselineLayer of baselineComposition.layers) {
    if (updatedLayerById.has(baselineLayer.id)) {
      continue;
    }
    const sourceInd = baselineBinding.layerDataById[baselineLayer.id]?.sourceInd;

    if (
      typeof sourceInd === 'number' &&
      Number.isSafeInteger(sourceInd) &&
      sourceInd > 0 &&
      !remainingInds.has(sourceInd)
    ) {
      deletedSourceInds.add(sourceInd);
    }
  }

  for (const unmapped of binding.unmappedLayers ?? []) {
    const rawParent = unmapped.rawLayer['parent'];
    const rawTp = unmapped.rawLayer['tp'];
    const rawTt = unmapped.rawLayer['tt'];

    if (typeof rawParent === 'number' && deletedSourceInds.has(rawParent)) {
      delete unmapped.rawLayer['parent'];
    }
    if (typeof rawTp === 'number' && deletedSourceInds.has(rawTp)) {
      delete unmapped.rawLayer['tp'];
      delete unmapped.rawLayer['tt'];
    } else if (typeof rawTt === 'number' && rawTt !== 0 && rawTp == null) {
      const baseIdx = baselineBinding.sourceLayerOrder.findIndex(
        entry => entry.kind === 'unmapped' && entry.slotKey === unmapped.slotKey,
      );
      const basePrev = baseIdx > 0
        ? findEffectivePreviousStackEntry(baselineBinding.sourceLayerOrder, baseIdx, baselineBinding)
        : undefined;

      if (basePrev?.kind === 'layer') {
        if (!updatedLayerById.has(basePrev.layerId)) {
          delete unmapped.rawLayer['tt'];
        } else {
          const currIdx = binding.sourceLayerOrder.findIndex(
            entry => entry.kind === 'unmapped' && entry.slotKey === unmapped.slotKey,
          );
          const currPrev = currIdx > 0
            ? findEffectivePreviousStackEntry(binding.sourceLayerOrder, currIdx, binding)
            : undefined;

          if (currPrev?.kind !== 'layer' || currPrev.layerId !== basePrev.layerId) {
            unmapped.rawLayer['tp'] = ensureLayerSourceInd(binding, basePrev.layerId);
          }
        }
      }
    }
  }

  const unmappedBySlotKey = new Map(
    (binding.unmappedLayers ?? []).map(entry => [entry.slotKey, entry] as const),
  );
  const ensureUnmappedInd = (slotKey: string): number | undefined => {
    const entry = unmappedBySlotKey.get(slotKey);

    if (entry == null) {
      return undefined;
    }
    const rawInd = entry.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      return rawInd;
    }
    const usedInds = new Set<number>();

    for (const u of binding.unmappedLayers ?? []) {
      const ind = u.rawLayer['ind'];

      if (typeof ind === 'number' && Number.isSafeInteger(ind) && ind > 0) {
        usedInds.add(ind);
      }
    }
    for (const d of Object.values(binding.layerDataById)) {
      if (typeof d.sourceInd === 'number' && Number.isSafeInteger(d.sourceInd) && d.sourceInd > 0) {
        usedInds.add(d.sourceInd);
      }
    }
    let next = 1;

    while (usedInds.has(next)) {
      next++;
    }
    entry.rawLayer['ind'] = next;

    return next;
  };

  for (const [layerId, layerData] of Object.entries(binding.layerDataById)) {
    if (layerData.matte == null) {
      continue;
    }
    const updatedLayer = updatedLayerById.get(layerId);

    if (updatedLayer == null) {
      delete layerData.matte;
      continue;
    }
    if (updatedLayer.matte != null) {
      if (!updatedLayerById.has(updatedLayer.matte.sourceLayerId)) {
        delete layerData.matte;
        options.onChange?.({ compositionId, layerId, field: 'matte' });
        if (Object.keys(layerData).length === 0) {
          delete binding.layerDataById[layerId];
        }
      }
      continue;
    }

    // `updatedLayer.matte == null` with retained `layerData.matte` means the matte source was an unmapped layer.
    if (typeof layerData.matte.tp === 'number') {
      const existsInUnmapped = (binding.unmappedLayers ?? []).some(u => u.rawLayer['ind'] === layerData.matte?.tp);

      if (!existsInUnmapped) {
        delete layerData.matte;
        options.onChange?.({ compositionId, layerId, field: 'matte' });
        if (Object.keys(layerData).length === 0) {
          delete binding.layerDataById[layerId];
        }
      }
    } else {
      const baseIdx = baselineBinding.sourceLayerOrder.findIndex(
        entry => entry.kind === 'layer' && entry.layerId === layerId,
      );
      const basePrev = baseIdx > 0
        ? findEffectivePreviousStackEntry(baselineBinding.sourceLayerOrder, baseIdx, baselineBinding)
        : undefined;

      if (basePrev?.kind === 'unmapped' && unmappedBySlotKey.has(basePrev.slotKey)) {
        const currIdx = binding.sourceLayerOrder.findIndex(
          entry => entry.kind === 'layer' && entry.layerId === layerId,
        );
        const currPrev = currIdx > 0
          ? findEffectivePreviousStackEntry(binding.sourceLayerOrder, currIdx, binding)
          : undefined;

        if (currPrev?.kind !== 'unmapped' || currPrev.slotKey !== basePrev.slotKey) {
          const allocatedInd = ensureUnmappedInd(basePrev.slotKey);

          if (allocatedInd != null) {
            layerData.matte.tp = allocatedInd;
            options.onChange?.({ compositionId, layerId, field: 'matte.tp' });
          }
        }
      } else {
        delete layerData.matte;
        options.onChange?.({ compositionId, layerId, field: 'matte' });
        if (Object.keys(layerData).length === 0) {
          delete binding.layerDataById[layerId];
        }
      }
    }
  }

  const activeMatteSourceIRIds = new Set<string>();
  const baselineMatteSourceIRIds = new Set<string>();

  for (const layer of baselineComposition.layers) {
    if (layer.matte != null) {
      baselineMatteSourceIRIds.add(layer.matte.sourceLayerId);
    }
  }

  for (const layer of updatedComposition.layers) {
    if (layer.matte != null) {
      const sourceLayerId = layer.matte.sourceLayerId;

      if (binding.layerDataById[layer.id]?.matte != null) {
        activeMatteSourceIRIds.add(sourceLayerId);
      }
      // If a previously non-matte hidden layer (`hd: true`) is newly assigned as a track matte source,
      // clear `hd` so IR→Lottie emits an active `td: 1` matte instead of keeping the source disabled.
      if (!baselineMatteSourceIRIds.has(sourceLayerId) && binding.layerDataById[sourceLayerId]?.hd === true) {
        delete binding.layerDataById[sourceLayerId].hd;
        if (Object.keys(binding.layerDataById[sourceLayerId]).length === 0) {
          delete binding.layerDataById[sourceLayerId];
        }
        options.onChange?.({ compositionId, layerId: sourceLayerId, field: 'hd' });
      }
    }
  }
  for (const unmapped of binding.unmappedLayers ?? []) {
    const rawTt = unmapped.rawLayer['tt'];
    const rawTp = unmapped.rawLayer['tp'];

    if (typeof rawTt !== 'number' || rawTt === 0) {
      continue;
    }
    if (typeof rawTp === 'number') {
      for (const [layerId, layerData] of Object.entries(binding.layerDataById)) {
        if (layerData.sourceInd === rawTp) {
          activeMatteSourceIRIds.add(layerId);
        }
      }
    } else {
      const currIdx = binding.sourceLayerOrder.findIndex(
        entry => entry.kind === 'unmapped' && entry.slotKey === unmapped.slotKey,
      );
      const currPrev = currIdx > 0
        ? findEffectivePreviousStackEntry(binding.sourceLayerOrder, currIdx, binding)
        : undefined;

      if (currPrev?.kind === 'layer') {
        activeMatteSourceIRIds.add(currPrev.layerId);
      }
    }
  }

  for (const [layerId, layerData] of Object.entries(binding.layerDataById)) {
    const updatedLayer = updatedLayerById.get(layerId);
    const removeHiddenMatteTd = layerData.td === 1 && updatedLayer?.visible === true;

    if (layerData.td != null && (!activeMatteSourceIRIds.has(layerId) || removeHiddenMatteTd)) {
      delete layerData.td;
      options.onChange?.({ compositionId, layerId, field: 'td' });
      if (Object.keys(layerData).length === 0) {
        delete binding.layerDataById[layerId];
      }
    }
  }

  for (const layer of updatedComposition.layers) {
    const targetData = binding.layerDataById[layer.id];

    if (layer.matte == null || targetData?.matte == null) {
      continue;
    }
    const sourceLayerId = layer.matte.sourceLayerId;
    const sourceLayer = updatedLayerById.get(sourceLayerId);
    const sourceData = binding.layerDataById[sourceLayerId];
    const targetOrderIdx = binding.sourceLayerOrder.findIndex(
      entry => entry.kind === 'layer' && entry.layerId === layer.id,
    );
    const prevEntry = targetOrderIdx > 0
      ? findEffectivePreviousStackEntry(binding.sourceLayerOrder, targetOrderIdx, binding)
      : undefined;
    const isAdjacentToSource = prevEntry?.kind === 'layer' && prevEntry.layerId === sourceLayerId;

    if (!isAdjacentToSource || sourceLayer?.visible !== false) {
      const sourceInd = ensureLayerSourceInd(binding, sourceLayerId);

      if (targetData.matte.tp !== sourceInd) {
        targetData.matte.tp = sourceInd;
        options.onChange?.({ compositionId, layerId: layer.id, field: 'matte.tp' });
      }
    } else if (
      targetData.matte.tp != null &&
      typeof sourceData?.sourceInd === 'number' &&
      targetData.matte.tp !== sourceData.sourceInd
    ) {
      targetData.matte.tp = sourceData.sourceInd;
      options.onChange?.({ compositionId, layerId: layer.id, field: 'matte.tp' });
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
