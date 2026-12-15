import type { IRComposition, IRLayer } from '@galacean/animation-ir';
import type { Asset, Layer } from '@lottie-animation-community/lottie-types';
import { normalizeJSONValue } from '../../common/json-normalization';
import type {
  LottieCompositionSourceBinding,
  LottieToIRPreservedData,
} from '../../preserved-data';

/** Returns whether an IR Layer produces a Lottie Layer (either natively, via preserved data, or as a parent carrier). */
export function willExportIRLayer(
  layer: IRLayer,
  _binding: LottieCompositionSourceBinding | undefined,
  parentReferencedLayerIds: ReadonlySet<string>,
): boolean {
  if (
    layer.type === 'null' ||
    layer.type === 'solid' ||
    layer.type === 'image' ||
    layer.type === 'precomp' ||
    layer.type === 'shape' ||
    layer.type === 'text'
  ) {
    return true;
  }

  return parentReferencedLayerIds.has(layer.id);
}

/** Determines which synthetic helper Null layers can be elided because their child restores a valid `sourceParentInd`. */
export function collectElidedSyntheticHelperIds(
  composition: IRComposition,
  binding: LottieCompositionSourceBinding | undefined,
  parentReferencedLayerIds: ReadonlySet<string>,
): Set<string> {
  const elidedIds = new Set<string>();

  if (binding == null) {
    return elidedIds;
  }

  const sourceIndCounts = new Map<number, number>();

  for (const entry of binding.unmappedLayers ?? []) {
    const rawInd = entry.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      sourceIndCounts.set(rawInd, (sourceIndCounts.get(rawInd) ?? 0) + 1);
    }
  }
  for (const layer of composition.layers) {
    const data = binding.layerDataById[layer.id];

    if (
      data?.syntheticParentForLayerId == null &&
      typeof data?.sourceInd === 'number' &&
      Number.isSafeInteger(data.sourceInd) &&
      data.sourceInd > 0 &&
      willExportIRLayer(layer, binding, parentReferencedLayerIds)
    ) {
      sourceIndCounts.set(data.sourceInd, (sourceIndCounts.get(data.sourceInd) ?? 0) + 1);
    }
  }

  const availableSourceInds = new Set<number>();

  for (const [ind, count] of sourceIndCounts) {
    if (count === 1) {
      availableSourceInds.add(ind);
    }
  }

  const candidateHelperIds = new Set<string>();

  for (const layer of composition.layers) {
    const data = binding.layerDataById[layer.id];

    if (data?.syntheticParentForLayerId != null) {
      const targetChildData = binding.layerDataById[data.syntheticParentForLayerId];

      if (targetChildData?.sourceParentInd != null && availableSourceInds.has(targetChildData.sourceParentInd)) {
        candidateHelperIds.add(layer.id);
      }
    }
  }

  // Ensure no non-elided layer without a valid `sourceParentInd` still depends on a candidate helper.
  let changed = true;

  while (changed) {
    changed = false;
    for (const layer of composition.layers) {
      if (candidateHelperIds.has(layer.id) || layer.parentId == null || !candidateHelperIds.has(layer.parentId)) {
        continue;
      }
      const layerData = binding.layerDataById[layer.id];

      if (
        layerData?.syntheticParentForLayerId != null ||
        layerData?.sourceParentInd == null ||
        !availableSourceInds.has(layerData.sourceParentInd)
      ) {
        candidateHelperIds.delete(layer.parentId);
        changed = true;
      }
    }
  }

  for (const id of candidateHelperIds) {
    elidedIds.add(id);
  }

  return elidedIds;
}

/** Pre-allocates unique positive integer Lottie `ind` values for every exported IR Layer in a Composition. */
export function allocateCompositionLayerIndices(
  composition: IRComposition,
  binding: LottieCompositionSourceBinding | undefined,
  elidedHelperIds: ReadonlySet<string>,
  parentReferencedLayerIds: ReadonlySet<string>,
): { layerIndByIRId: Map<string, number>; validParentInds: Set<number>; nextAvailableInd: number } {
  const usedIndices = new Set<number>();

  for (const entry of binding?.unmappedLayers ?? []) {
    const rawInd = entry.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      usedIndices.add(rawInd);
    }
  }

  const layerIndByIRId = new Map<string, number>();
  const topDownLayers = composition.layers.toReversed();

  // First pass: honor non-conflicting preserved `sourceInd` values on exported layers.
  for (const layer of topDownLayers) {
    if (elidedHelperIds.has(layer.id) || !willExportIRLayer(layer, binding, parentReferencedLayerIds)) {
      continue;
    }
    const sourceInd = binding?.layerDataById[layer.id]?.sourceInd;

    if (typeof sourceInd === 'number' && Number.isSafeInteger(sourceInd) && sourceInd > 0 && !usedIndices.has(sourceInd)) {
      usedIndices.add(sourceInd);
      layerIndByIRId.set(layer.id, sourceInd);
    }
  }

  // Second pass: assign sequential positive indices to remaining exported layers.
  let cursor = 1;

  for (const layer of topDownLayers) {
    if (
      elidedHelperIds.has(layer.id) ||
      layerIndByIRId.has(layer.id) ||
      !willExportIRLayer(layer, binding, parentReferencedLayerIds)
    ) {
      continue;
    }
    while (usedIndices.has(cursor)) {
      cursor++;
    }
    usedIndices.add(cursor);
    layerIndByIRId.set(layer.id, cursor);
    cursor++;
  }

  while (usedIndices.has(cursor)) {
    cursor++;
  }

  return { layerIndByIRId, validParentInds: usedIndices, nextAvailableInd: cursor };
}

/** Merges generated IR Layers with retained unmapped Lottie Layers in top-to-bottom stack order. */
export function assembleOrderedCompositionLayers(
  composition: IRComposition,
  builtLayerByIRId: ReadonlyMap<string, Layer.Value>,
  binding: LottieCompositionSourceBinding | undefined,
): Layer.Value[] {
  if (binding == null) {
    return composition.layers
      .toReversed()
      .flatMap(layer => {
        const built = builtLayerByIRId.get(layer.id);

        return built != null ? [built] : [];
      });
  }

  const unmappedBySlotKey = new Map(
    (binding.unmappedLayers ?? []).map(entry => [entry.slotKey, entry.rawLayer] as const),
  );
  const result: Layer.Value[] = [];
  const emittedIRIds = new Set<string>();

  for (const entry of binding.sourceLayerOrder) {
    if (entry.kind === 'unmapped') {
      const unmapped = unmappedBySlotKey.get(entry.slotKey);

      if (unmapped != null) {
        result.push(normalizeJSONValue(unmapped) as unknown as Layer.Value);
      }
      continue;
    }
    const built = builtLayerByIRId.get(entry.layerId);

    if (built != null && !emittedIRIds.has(entry.layerId)) {
      result.push(built);
      emittedIRIds.add(entry.layerId);
    }
  }

  for (const layer of composition.layers.toReversed()) {
    if (emittedIRIds.has(layer.id)) {
      continue;
    }
    const built = builtLayerByIRId.get(layer.id);

    if (built != null) {
      result.push(built);
    }
  }

  return result;
}

/** Synchronizes `td`, `tt`, and `tp` across the ordered layer stack so track mattes stay bound by layer identity. */
export function synchronizeExportedTrackMattes(
  composition: IRComposition,
  orderedLayers: readonly Layer.Value[],
  builtLayerByIRId: ReadonlyMap<string, Layer.Value>,
  layerIndByIRId: ReadonlyMap<string, number>,
  binding: LottieCompositionSourceBinding | undefined,
): void {
  if (binding == null) {
    return;
  }

  const irIdByBuiltLayer = new Map<Layer.Value, string>();
  const irIdByAssignedInd = new Map<number, string>();

  for (const [irId, builtLayer] of builtLayerByIRId) {
    irIdByBuiltLayer.set(builtLayer, irId);
    const assignedInd = layerIndByIRId.get(irId);

    if (assignedInd != null) {
      irIdByAssignedInd.set(assignedInd, irId);
    }
  }

  const layerById = new Map(composition.layers.map(layer => [layer.id, layer] as const));
  const syncMatteSourceVisibility = (sourceIRId: string, builtSource: Layer.Value): void => {
    const sourceRecord = builtSource as unknown as Record<string, unknown>;
    const preservedSource = binding.layerDataById[sourceIRId];
    const preservedTd = preservedSource?.td;
    const sourceLayer = layerById.get(sourceIRId);

    // IR models layer visibility with a single `visible` flag (`td: 1` and `hd: true` both map to
    // `visible: false`). Authored `hd: true` layers stay disabled; active hidden matte sources emit
    // `td: 1` without `hd: true` so Lottie players hide direct rendering while masking targets.
    if (sourceLayer?.visible === false) {
      if (preservedSource?.hd === true) {
        sourceRecord['hd'] = true;
        if (preservedTd != null) {
          sourceRecord['td'] = preservedTd;
        }
      } else {
        sourceRecord['td'] = 1;
        delete sourceRecord['hd'];
      }
    } else if (preservedTd != null && preservedTd !== 1) {
      sourceRecord['td'] = preservedTd;
    }
  };
  const unmappedInds = new Set<number>();

  for (let index = 0; index < orderedLayers.length; index++) {
    const entry = orderedLayers[index];

    if (irIdByBuiltLayer.has(entry)) {
      continue;
    }
    const rawRecord = entry as unknown as Record<string, unknown>;
    const rawInd = rawRecord['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      unmappedInds.add(rawInd);
    }
    const rawTt = rawRecord['tt'];
    const rawTp = rawRecord['tp'];

    if (typeof rawTt !== 'number' || rawTt === 0) {
      continue;
    }
    if (typeof rawTp === 'number') {
      const sourceIRId = irIdByAssignedInd.get(rawTp);
      const sourceBuilt = sourceIRId != null ? builtLayerByIRId.get(sourceIRId) : undefined;

      if (sourceIRId != null && sourceBuilt != null) {
        syncMatteSourceVisibility(sourceIRId, sourceBuilt);
      }
    } else if (index > 0) {
      const prevBuilt = orderedLayers[index - 1];
      const prevIRId = irIdByBuiltLayer.get(prevBuilt);

      if (prevIRId != null) {
        syncMatteSourceVisibility(prevIRId, prevBuilt);
      }
    }
  }

  for (const layer of composition.layers) {
    const preservedTarget = binding.layerDataById[layer.id];
    const builtTarget = builtLayerByIRId.get(layer.id);

    if (preservedTarget?.matte == null || builtTarget == null) {
      continue;
    }
    const targetRecord = builtTarget as unknown as Record<string, unknown>;
    const targetIndex = orderedLayers.indexOf(builtTarget);

    if (layer.matte == null) {
      // Unmapped matte source retained via `preservedTarget.matte`: restore `tt`/`tp` when the unmapped source exists.
      if (preservedTarget.matte.tp != null) {
        if (unmappedInds.has(preservedTarget.matte.tp)) {
          targetRecord['tt'] = preservedTarget.matte.tt;
          targetRecord['tp'] = preservedTarget.matte.tp;
        }
      } else if (targetIndex > 0 && !irIdByBuiltLayer.has(orderedLayers[targetIndex - 1])) {
        targetRecord['tt'] = preservedTarget.matte.tt;
      }
      continue;
    }

    const builtSource = builtLayerByIRId.get(layer.matte.sourceLayerId);
    const sourceInd = layerIndByIRId.get(layer.matte.sourceLayerId);

    if (builtSource == null || sourceInd == null) {
      continue;
    }

    targetRecord['tt'] = preservedTarget.matte.tt;
    syncMatteSourceVisibility(layer.matte.sourceLayerId, builtSource);
    const sourceLayer = layerById.get(layer.matte.sourceLayerId);

    if (
      targetIndex <= 0 ||
      orderedLayers[targetIndex - 1] !== builtSource ||
      sourceLayer?.visible !== false ||
      preservedTarget.matte.tp != null
    ) {
      targetRecord['tp'] = sourceInd;
    }
  }
}

/** Restores root Lottie document metadata and unmapped assets. */
export function applyPreservedDocumentFields(
  animationRecord: Record<string, unknown>,
  assetsList: Asset.Value[],
  allowPreservedChars: boolean,
  preservedData: LottieToIRPreservedData | undefined,
): void {
  if (preservedData == null) {
    return;
  }

  const doc = preservedData.sourceDocument;

  if (doc?.v != null) {
    animationRecord['v'] = doc.v;
  }
  if (doc?.ddd === 1) {
    animationRecord['ddd'] = 1;
  }
  if (doc?.meta != null) {
    animationRecord['meta'] = normalizeJSONValue(doc.meta);
  }
  if (doc?.metadata != null) {
    animationRecord['metadata'] = normalizeJSONValue(doc.metadata);
  }
  if (doc?.markers != null) {
    animationRecord['markers'] = normalizeJSONValue(doc.markers);
  }
  if (doc?.mb != null) {
    animationRecord['mb'] = normalizeJSONValue(doc.mb);
  }
  if (doc?.slots != null) {
    animationRecord['slots'] = normalizeJSONValue(doc.slots);
  }
  if (doc?.chars != null && allowPreservedChars) {
    animationRecord['chars'] = normalizeJSONValue(doc.chars);
  }
  if (doc?.comps != null) {
    animationRecord['comps'] = normalizeJSONValue(doc.comps);
  }
  if (doc?.unmappedAssets != null) {
    for (const unmappedAsset of doc.unmappedAssets) {
      assetsList.push(normalizeJSONValue(unmappedAsset) as unknown as Asset.Value);
    }
  }
}

/** Collects IDs of IR Layers referenced by any `parentId` within the Composition. */
export function collectParentReferencedLayerIds(layers: readonly IRLayer[]): Set<string> {
  const referenced = new Set<string>();

  for (const layer of layers) {
    if (layer.parentId != null) {
      referenced.add(layer.parentId);
    }
  }

  return referenced;
}
