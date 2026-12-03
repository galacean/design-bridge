import type { IRAsset, IRComposition, IRLayer } from '@galacean/animation-ir';
import type { Asset, Layer, Text } from '@lottie-animation-community/lottie-types';
import { normalizeJSONValue } from '../../common/json-normalization';
import type {
  LottieCompositionSourceBinding,
  LottieFontAssetPreservedData,
  LottieToIRPreservedData,
} from '../../preserved-data';

/** Returns whether an IR Layer produces a Lottie Layer (either natively, via preserved data, or as a parent carrier). */
export function willExportIRLayer(
  layer: IRLayer,
  binding: LottieCompositionSourceBinding | undefined,
  parentReferencedLayerIds: ReadonlySet<string>,
): boolean {
  if (layer.type === 'null' || layer.type === 'solid' || layer.type === 'image' || layer.type === 'precomp') {
    return true;
  }
  const preservedLayerData = binding?.layerDataById[layer.id];

  if (preservedLayerData?.sourceLayerType === 4 && preservedLayerData.shapes != null) {
    return true;
  }
  if (preservedLayerData?.sourceLayerType === 5 && preservedLayerData.textData != null) {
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

  const availableSourceInds = new Set<number>();

  for (const entry of binding.unmappedLayers ?? []) {
    const rawInd = entry.rawLayer['ind'];

    if (typeof rawInd === 'number' && Number.isSafeInteger(rawInd) && rawInd > 0) {
      availableSourceInds.add(rawInd);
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
      availableSourceInds.add(data.sourceInd);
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

/** Restores root Lottie document metadata, preserved font descriptors, and unmapped assets. */
export function applyPreservedDocumentFields(
  animationRecord: Record<string, unknown>,
  assetsList: Asset.Value[],
  sceneAssets: readonly IRAsset[],
  hasExportedTextLayers: boolean,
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
  if (doc?.chars != null && hasExportedTextLayers) {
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

  if (hasExportedTextLayers) {
    const fontList = collectPreservedFontList(sceneAssets, preservedData);

    if (fontList.length > 0) {
      animationRecord['fonts'] = { list: fontList } satisfies Text.FontList;
    }
  }
}

function collectPreservedFontList(
  sceneAssets: readonly IRAsset[],
  preservedData: LottieToIRPreservedData,
): Text.Font[] {
  const fonts: Text.Font[] = [];
  const seenNames = new Set<string>();

  for (const asset of sceneAssets) {
    if (asset.type !== 'font') {
      continue;
    }
    const binding = preservedData.assetBindings[asset.id];

    if (binding?.assetType !== 'font' || seenNames.has(binding.fName)) {
      continue;
    }
    seenNames.add(binding.fName);
    fonts.push(buildPreservedFontEntry(binding));
  }

  return fonts;
}

function buildPreservedFontEntry(binding: LottieFontAssetPreservedData): Text.Font {
  const font: Text.Font = {
    ...(binding.extraFields != null ? normalizeJSONValue(binding.extraFields) : {}),
    fName: binding.fName,
    fFamily: binding.fFamily,
    fStyle: binding.fStyle,
    origin: (binding.origin ?? 0) as Text.Font['origin'],
  };

  if (binding.fWeight != null) {
    font.fWeight = binding.fWeight;
  }
  if (binding.fPath != null) {
    font.fPath = binding.fPath;
  }
  if (binding.fClass != null) {
    font.fClass = binding.fClass;
  }
  if (binding.ascent != null) {
    font.ascent = binding.ascent;
  }

  return font;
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
