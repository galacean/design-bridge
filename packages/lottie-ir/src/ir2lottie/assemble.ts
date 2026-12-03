import type { IRComposition, IRImageAsset, IRScene } from '@galacean/animation-ir';
import { getIRSceneEntryComposition, type ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { Asset, Layer } from '@lottie-animation-community/lottie-types';
import { formatIRColorToHex } from '../common/color';
import type { IRToLottieResult, LottieJSON } from '../conversion';
import type { LottieToIRPreservedData } from '../preserved-data';
import { roundLottieNumber } from './converter/convert-ir-keyframe';
import { allocateUniqueAssetId, createLottieAssetPool } from './generator/build-lottie-assets';
import { buildLottieLayer } from './generator/build-lottie-layer';
import {
  allocateCompositionLayerIndices,
  applyPreservedDocumentFields,
  assembleOrderedCompositionLayers,
  collectElidedSyntheticHelperIds,
  collectParentReferencedLayerIds,
} from './post-process/restore-preserved-data';
import type { CompositionExportContext, LottiePrecompAssetEntry } from './types';

const DEFAULT_LOTTIE_VERSION = '5.7.15';

/** Assembles a complete Lottie `Animation` JSON object from a validated `IRScene`. */
export function assembleLottieAnimation(
  scene: IRScene,
  preservedData?: LottieToIRPreservedData,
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

  for (const compId of reachableChildCompositionIds) {
    const comp = compositionById.get(compId);

    if (comp == null) {
      continue;
    }
    const binding = preservedData?.compositionBindings[compId];
    const preferredId = binding?.sourceKind === 'precomp' && binding.sourceAssetId != null
      ? binding.sourceAssetId
      : comp.name ?? comp.id;
    const refId = allocateUniqueAssetId(preferredId, reservedAssetIds);

    precompRefIdByCompositionId.set(compId, refId);
  }

  const imageAssets = scene.assets.filter((asset): asset is IRImageAsset => asset.type === 'image');
  const assetPool = createLottieAssetPool(imageAssets, reservedAssetIds);
  const layerIndicesByIRId: Record<string, Record<string, number>> = {};
  let anyCompositionHas3D = false;
  let anyExportedTextLayers = false;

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
      preservedData,
      compositionBinding: binding,
      parentReferencedLayerIds,
      elidedHelperIds,
      validParentInds,
      layerIndByIRId,
      diagnostics,
      has3DLayers: false,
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
        if (built.ty === 5) {
          anyExportedTextLayers = true;
        }
      }
    }

    layerIndicesByIRId[composition.id] = activeLayerIndRecord;
    if (ctx.has3DLayers) {
      anyCompositionHas3D = true;
    }

    const orderedLayers = assembleOrderedCompositionLayers(composition, builtLayerByIRId, binding);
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

  const rootExport = exportComposition(entryComposition, true);
  const childPrecompAssets: LottiePrecompAssetEntry[] = [];

  for (const childCompId of reachableChildCompositionIds) {
    const childComp = compositionById.get(childCompId);
    const refId = precompRefIdByCompositionId.get(childCompId);

    if (childComp == null || refId == null) {
      continue;
    }
    const childExport = exportComposition(childComp, false);
    const preservedName = preservedData?.compositionBindings[childCompId]?.sourceName;

    childPrecompAssets.push({
      id: refId,
      ...(preservedName != null
        ? { nm: preservedName }
        : childComp.name != null && childComp.name !== refId
          ? { nm: childComp.name }
          : {}),
      w: childExport.width,
      h: childExport.height,
      fr: roundLottieNumber(childComp.frameRate),
      layers: childExport.layers,
    });
  }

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

  applyPreservedDocumentFields(
    animationRecord,
    assetsList,
    scene.assets,
    anyExportedTextLayers,
    preservedData,
  );

  return {
    animation: animationRecord as unknown as LottieJSON,
    layerIndicesByIRId,
    diagnostics,
  };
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
        orderedChildIds.push(targetId);
        visit(targetComp);
      }
    }
  };

  visit(entryComposition);

  // Retain unreferenced source Precompositions on same-source round-trips.
  if (preservedData != null) {
    for (const comp of scene.compositions) {
      if (!visited.has(comp.id) && preservedData.compositionBindings[comp.id] != null) {
        visited.add(comp.id);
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
