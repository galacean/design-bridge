import type { IRComposition, IRFontAsset, IRImageAsset, IRScene } from '@galacean/animation-ir';
import { getIRSceneEntryComposition, type ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { Asset, Layer, Text } from '@lottie-animation-community/lottie-types';
import { formatIRColorToHex } from '../common/color';
import { isJSONValueEqual } from '../common/json-normalization';
import type { IRToLottieImageDimensions, IRToLottieResult, LottieJSON } from '../conversion';
import type { LottieToIRPreservedData } from '../preserved-data';
import { roundLottieNumber } from './converter/convert-ir-keyframe';
import { allocateUniqueAssetId, createLottieAssetPool } from './generator/build-lottie-assets';
import { collectExportedLottieFonts, createLottieFontPool } from './generator/build-lottie-fonts';
import { buildLottieLayer } from './generator/build-lottie-layer';
import { applyNormalizedTrackMattes } from './post-process/apply-track-mattes';
import {
  allocateCompositionLayerIndices,
  applyPreservedDocumentFields,
  assembleOrderedCompositionLayers,
  collectElidedSyntheticHelperIds,
  collectParentReferencedLayerIds,
  synchronizeExportedTrackMattes,
} from './post-process/restore-preserved-data';
import type { CompositionExportContext, LottiePrecompAssetEntry } from './types';

const DEFAULT_LOTTIE_VERSION = '5.7.15';

/** Assembles a complete Lottie `Animation` JSON object from a validated `IRScene`. */
export function assembleLottieAnimation(
  scene: IRScene,
  preservedData?: LottieToIRPreservedData,
  imageDimensions?: Readonly<Record<string, IRToLottieImageDimensions>>,
): IRToLottieResult {
  const entryComposition = getIRSceneEntryComposition(scene);
  const compositionById = new Map(scene.compositions.map(comp => [comp.id, comp] as const));
  const compositionIndexById = new Map(scene.compositions.map((comp, idx) => [comp.id, idx] as const));
  const diagnostics: ConversionDiagnostic[] = [];

  const reservedAssetIds = new Set<string>();

  for (const asset of preservedData?.sourceDocument?.unmappedAssets ?? []) {
    if (typeof asset['id'] === 'string' && asset['id'] !== '') {
      reservedAssetIds.add(asset['id']);
    }
  }

  const reachableChildCompositionIds = collectExportedChildCompositions(scene, entryComposition, preservedData);
  const precompRefIdByCompositionId = new Map<string, string>();

  const imageAssets = scene.assets.filter((asset): asset is IRImageAsset => asset.type === 'image');
  const fontAssets = scene.assets.filter((asset): asset is IRFontAsset => asset.type === 'font');
  const assetPool = createLottieAssetPool(imageAssets, reservedAssetIds);
  const fontPool = createLottieFontPool(fontAssets, preservedData);
  const canRestoreDocumentChars = shouldAllowPreservedDocumentChars(
    entryComposition,
    reachableChildCompositionIds,
    compositionById,
    preservedData,
  );
  const layerIndicesByIRId: Record<string, Record<string, number>> = {};
  let anyCompositionHas3D = false;
  let anyPreservedTextLayers = false;
  let anyNormalizedTextLayers = false;

  const exportComposition = (composition: IRComposition, isEntry: boolean): {
    layers: Layer.Value[];
    width: number;
    height: number;
  } => {
    const compIndex = compositionIndexById.get(composition.id) ?? 0;
    const compositionPath = `$.compositions[${compIndex}]`;
    const binding = preservedData?.compositionBindings[composition.id];
    const parentReferencedLayerIds = collectParentReferencedLayerIds(composition.layers);
    const elidedHelperIds = collectElidedSyntheticHelperIds(composition, binding, parentReferencedLayerIds);
    const { layerIndByIRId, validParentInds, nextAvailableInd } = allocateCompositionLayerIndices(
      composition,
      binding,
      elidedHelperIds,
      parentReferencedLayerIds,
    );

    const ctx: CompositionExportContext = {
      scene,
      composition,
      compositionPath,
      isEntry,
      compositionById,
      precompRefIdByCompositionId,
      assetPool,
      fontPool,
      allowPreservedChars: canRestoreDocumentChars,
      preservedData,
      imageDimensions,
      compositionBinding: binding,
      parentReferencedLayerIds,
      elidedHelperIds,
      validParentInds,
      layerIndByIRId,
      diagnostics,
      has3DLayers: false,
      hasPreservedTextLayers: false,
      hasNormalizedTextLayers: false,
    };

    const builtLayerByIRId = new Map<string, Layer.Value>();
    const activeLayerIndRecord: Record<string, number> = {};

    for (let index = composition.layers.length - 1; index >= 0; index--) {
      const layer = composition.layers[index];

      if (elidedHelperIds.has(layer.id)) {
        continue;
      }
      const assignedInd = layerIndByIRId.get(layer.id) ?? nextAvailableInd;
      const built = buildLottieLayer(layer, index, assignedInd, ctx);

      if (built != null) {
        builtLayerByIRId.set(layer.id, built);
        activeLayerIndRecord[layer.id] = assignedInd;
      }
    }

    layerIndicesByIRId[composition.id] = activeLayerIndRecord;
    if (ctx.has3DLayers) {
      anyCompositionHas3D = true;
    }
    if (ctx.hasPreservedTextLayers) {
      anyPreservedTextLayers = true;
    }
    if (ctx.hasNormalizedTextLayers) {
      anyNormalizedTextLayers = true;
    }

    const orderedLayers = assembleOrderedCompositionLayers(composition, builtLayerByIRId, binding);

    synchronizeExportedTrackMattes(composition, orderedLayers, builtLayerByIRId, layerIndByIRId, binding);
    applyNormalizedTrackMattes(
      composition,
      compositionPath,
      orderedLayers,
      builtLayerByIRId,
      layerIndByIRId,
      binding,
      diagnostics,
    );
    const compWidth = Math.max(1, Math.round(composition.width));
    const compHeight = Math.max(1, Math.round(composition.height));

    if (composition.backgroundColor != null && composition.backgroundColor[3] > 1e-6) {
      orderedLayers.push(buildCompositionBackgroundLayer(composition, compWidth, compHeight, nextAvailableInd));
    }

    return {
      layers: orderedLayers,
      width: compWidth,
      height: compHeight,
    };
  };

  const childPrecompAssets: LottiePrecompAssetEntry[] = [];
  const exportedVariantsBySourceAssetId = new Map<string, Array<{
    refId: string;
    fr: number;
    layers: Layer.Value[];
  }>>();

  // Export child precompositions in post-order (deepest leaves first) so parent compositions resolve final `refId`s.
  for (const childCompId of reachableChildCompositionIds) {
    const childComp = compositionById.get(childCompId);

    if (childComp == null) {
      continue;
    }
    const childExport = exportComposition(childComp, false);
    const binding = preservedData?.compositionBindings[childCompId];
    const fr = roundLottieNumber(childComp.frameRate);

    if (binding?.sourceKind === 'precomp' && binding.sourceAssetId != null) {
      const existingGroup = exportedVariantsBySourceAssetId.get(binding.sourceAssetId) ?? [];
      const reusable = existingGroup.find(
        candidate => candidate.fr === fr && isJSONValueEqual(candidate.layers, childExport.layers),
      );

      if (reusable != null) {
        precompRefIdByCompositionId.set(childCompId, reusable.refId);
        continue;
      }
      const refId = allocateUniqueAssetId(binding.sourceAssetId, reservedAssetIds);

      precompRefIdByCompositionId.set(childCompId, refId);
      existingGroup.push({ refId, fr, layers: childExport.layers });
      exportedVariantsBySourceAssetId.set(binding.sourceAssetId, existingGroup);

      const assetWidth = binding.sourceWidth != null
        ? Math.max(1, Math.round(binding.sourceWidth))
        : childExport.width;
      const assetHeight = binding.sourceHeight != null
        ? Math.max(1, Math.round(binding.sourceHeight))
        : childExport.height;

      childPrecompAssets.push({
        id: refId,
        ...(binding.sourceName != null
          ? { nm: binding.sourceName }
          : childComp.name != null && childComp.name !== refId
            ? { nm: childComp.name }
            : {}),
        w: assetWidth,
        h: assetHeight,
        fr,
        layers: childExport.layers,
      });
      continue;
    }

    const refId = allocateUniqueAssetId(childComp.name ?? childComp.id, reservedAssetIds);

    precompRefIdByCompositionId.set(childCompId, refId);
    childPrecompAssets.push({
      id: refId,
      ...(childComp.name != null && childComp.name !== refId && { nm: childComp.name }),
      w: childExport.width,
      h: childExport.height,
      fr,
      layers: childExport.layers,
    });
  }

  const rootExport = exportComposition(entryComposition, true);

  const assetsList: Asset.Value[] = [
    ...assetPool.imageAssets,
    ...childPrecompAssets,
    ...assetPool.precompAssets,
  ];

  const animationRecord: Record<string, unknown> = {
    v: DEFAULT_LOTTIE_VERSION,
    fr: roundLottieNumber(entryComposition.frameRate),
    ip: roundLottieNumber(entryComposition.inPoint),
    op: roundLottieNumber(entryComposition.outPoint),
    w: rootExport.width,
    h: rootExport.height,
    ...(entryComposition.name != null && { nm: entryComposition.name }),
    ddd: anyCompositionHas3D ? 1 : 0,
    assets: assetsList,
    layers: rootExport.layers,
  };

  const hasExportedTextLayers = anyPreservedTextLayers || anyNormalizedTextLayers;
  const allowPreservedChars = canRestoreDocumentChars && anyPreservedTextLayers && !anyNormalizedTextLayers;

  applyPreservedDocumentFields(
    animationRecord,
    assetsList,
    allowPreservedChars,
    preservedData,
  );

  if (hasExportedTextLayers) {
    const fontList = collectExportedLottieFonts(fontAssets, fontPool, anyPreservedTextLayers, preservedData);

    if (fontList.length > 0) {
      animationRecord['fonts'] = { list: fontList } satisfies Text.FontList;
    }
  }

  return {
    animation: animationRecord as unknown as LottieJSON,
    layerIndicesByIRId,
    diagnostics,
  };
}

function shouldAllowPreservedDocumentChars(
  entryComposition: IRComposition,
  reachableChildCompositionIds: readonly string[],
  compositionById: ReadonlyMap<string, IRComposition>,
  preservedData: LottieToIRPreservedData | undefined,
): boolean {
  if (preservedData?.sourceDocument?.chars == null) {
    return false;
  }

  const exportedCompositions: IRComposition[] = [entryComposition];

  for (const compId of reachableChildCompositionIds) {
    const child = compositionById.get(compId);

    if (child != null) {
      exportedCompositions.push(child);
    }
  }

  for (const comp of exportedCompositions) {
    const binding = preservedData.compositionBindings[comp.id];
    const parentReferencedIds = collectParentReferencedLayerIds(comp.layers);
    const elidedHelperIds = collectElidedSyntheticHelperIds(comp, binding, parentReferencedIds);

    for (const layer of comp.layers) {
      if (elidedHelperIds.has(layer.id) || layer.type !== 'text') {
        continue;
      }
      const preservedLayer = binding?.layerDataById[layer.id];
      const hasPreservedText = preservedLayer?.sourceLayerType === 5 && preservedLayer.textData != null;

      // Any normalized live-font text layer conflicts with `lottie-web`'s global `fontManager.chars` switch.
      if (!hasPreservedText) {
        return false;
      }
    }
  }

  return true;
}

function collectExportedChildCompositions(
  scene: IRScene,
  entryComposition: IRComposition,
  preservedData: LottieToIRPreservedData | undefined,
): string[] {
  const compositionById = new Map(scene.compositions.map(comp => [comp.id, comp] as const));
  const visited = new Set<string>([entryComposition.id]);
  const orderedChildIds: string[] = [];

  const visit = (comp: IRComposition): void => {
    for (const layer of comp.layers) {
      if (layer.type !== 'precomp') {
        continue;
      }
      const targetId = layer.content.compositionId;
      const targetComp = compositionById.get(targetId);

      if (targetComp != null && !visited.has(targetId)) {
        visited.add(targetId);
        visit(targetComp);
        orderedChildIds.push(targetId);
      }
    }
  };

  visit(entryComposition);

  // Retain unreferenced source Precompositions on same-source round-trips in post-order.
  if (preservedData != null) {
    for (const comp of scene.compositions) {
      if (!visited.has(comp.id) && preservedData.compositionBindings[comp.id] != null) {
        visited.add(comp.id);
        visit(comp);
        orderedChildIds.push(comp.id);
      }
    }
  }

  return orderedChildIds;
}

function buildCompositionBackgroundLayer(
  composition: IRComposition,
  width: number,
  height: number,
  ind: number,
): Layer.SolidColor {
  const color = composition.backgroundColor ?? [0, 0, 0, 1];

  return {
    ddd: 0,
    ind,
    ty: 1,
    nm: '__background__',
    sr: 1,
    ks: {
      o: { a: 0, k: roundLottieNumber(color[3] * 100) },
      r: { a: 0, k: 0 },
      p: { a: 0, k: [roundLottieNumber(width / 2), roundLottieNumber(height / 2), 0] },
      a: { a: 0, k: [roundLottieNumber(width / 2), roundLottieNumber(height / 2), 0] },
      s: { a: 0, k: [100, 100, 100] },
    },
    ao: 0,
    sw: width,
    sh: height,
    sc: formatIRColorToHex(color),
    ip: roundLottieNumber(composition.inPoint),
    op: roundLottieNumber(composition.outPoint),
    st: 0,
    bm: 0,
  };
}
