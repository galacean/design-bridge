import type { IRScene, IRFontAsset, IRLayer } from '@galacean/animation-ir';
import {
  getIRResourceSourceUrl, type ConversionDiagnostic,
} from '@galacean/animation-ir/adapter';
import { assertIRScene } from '@galacean/animation-ir/validator';
import type { DataPath } from '@galacean/effects-specification';
import { resolveIRCameraExport } from '../common/camera-mapping';
import { compositionHas3DContent } from '../common/spatial-analysis';
import { assembleSourcePreservedData } from './assemble-source-preserved-data';
import { assembleGEScene } from './assemble';
import { buildCompositionGenerationPlan, collectPrecompExportDiagnostics } from './converter/precomp';
import { appendNullLayer, appendParentLayer, appendPrecompLayer, appendVisualLayer } from './generator/append-layer-items';
import { applyPostProcess } from './post-process/pipeline';
import { adaptParticleSources } from './post-process/adapt-particle-sources';
import type {
  ECSCollector,
  GeneratedCompositionData,
  GeneratedItemBinding,
  LayerGenerationContext,
  MaskTargetItemBinding,
} from './types';
import type { IRToGEOptions, IRToGEResult } from '../conversion';
import { assertGEToIRPreservedDataMatchesScene, type GEToIRPreservedData } from '../preserved-data';

/**
 * Convert the entry Composition of an IR Scene to a GE JSONScene.
 *
 * `options.preservedData` restores compatible GE-owned data; reconcile it after IR edits before exporting.
 * Pure IR Particle Layers synthesize playable GE ParticleSystem components directly; inspect diagnostics for
 * source-only or engine-specific approximations.
 * `options.duration` overrides the entry duration in seconds, otherwise derived from the IR frame bounds.
 *
 * @example
 * ```ts
 * const { scene, diagnostics } = convertIRToGE(irScene, { preservedData });
 * ```
 *
 * @param irScene - Source-neutral Animation IR scene.
 * @param options - Duration, optional preservation sidecar, and optional particle source settings.
 * @returns The GE scene, item-to-layer IDs, and conversion diagnostics.
 *
 * @throws IRValidationError when the input Scene fails Animation IR validation.
 * @throws TypeError when preserved data is invalid or incompatible with its Scene.
 */
export function convertIRToGE(irScene: IRScene, options: IRToGEOptions = {}): IRToGEResult {
  if (options == null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('[ge-ir:ir2ge] options must be an object.');
  }

  assertIRScene(irScene);

  if (options.preservedData != null) {
    assertGEToIRPreservedDataMatchesScene(irScene, options.preservedData);
  }

  const preservedData = (options.sources?.length ?? 0) > 0
    ? assembleSourcePreservedData(irScene, options)
    : options.preservedData;

  const result = convertIRToGEInternal(irScene, options.duration, preservedData);

  adaptParticleSources(irScene, result, options);

  return result;
}

function convertIRToGEInternal(
  irScene: IRScene,
  duration?: number,
  preservedData?: GEToIRPreservedData,
): IRToGEResult {
  const itemLayerIds = new Map<string, string>();
  const fontAssets = irScene.assets.filter((asset): asset is IRFontAsset => asset.type === 'font');

  const collector: ECSCollector = {
    images: [],
    fonts: fontAssets.flatMap(asset =>
      asset.source.kind !== 'system'
        ? [{ fontFamily: asset.family, fontURL: getIRResourceSourceUrl(asset.source) }]
        : [],
    ),
    components: [],
    items: [],
    textures: [],
    miscs: [],
  };
  const textureCache = new Map<string, DataPath>();
  const imageAssetById = new Map(
    irScene.assets.filter(asset => asset.type === 'image').map(asset => [asset.id, asset] as const),
  );
  const fontAssetById = new Map(fontAssets.map(asset => [asset.id, asset] as const));
  const diagnostics: ConversionDiagnostic[] = [];
  const { compositionById, requests: generationRequests } = buildCompositionGenerationPlan(irScene, diagnostics);
  const compositions = Array.from(compositionById.values());
  const threeDCompositionIds = new Set(
    compositions
      .filter(composition => compositionHas3DContent(composition, compositionById, preservedData?.compositionBindings))
      .map(composition => composition.id),
  );
  const cameraExportByCompositionId = new Map(
    compositions.map(composition => [
      composition.id,
      resolveIRCameraExport(composition, preservedData?.compositionBindings[composition.id]?.camera, compositionById),
    ] as const),
  );
  const ratioByCompositionId = new Map(
    Array.from(cameraExportByCompositionId.entries()).map(([id, cameraExport]) => [id, cameraExport.ratio] as const),
  );
  const generatedCompositions: GeneratedCompositionData[] = [];
  const diagnosedCompositionIds = new Set<string>();

  for (const request of generationRequests) {
    const { ir } = request;
    const { width, height } = ir;
    const frameRate = ir.frameRate;
    const cameraExport = cameraExportByCompositionId.get(ir.id) ??
      resolveIRCameraExport(ir, preservedData?.compositionBindings[ir.id]?.camera, compositionById);
    const ratio = cameraExport.ratio;
    const cameraOffset = cameraExport.cameraOffset;
    const itemBindings: GeneratedItemBinding[] = [];
    const layerToItemId: Record<string, string> = {};
    const layerToComponentId: Record<string, string> = {};
    const layerToMaskTargets: Record<string, MaskTargetItemBinding[]> = {};
    const parentLayerIdSet = new Set<string>();
    const itemStartIndex = collector.items.length;

    for (const layer of ir.layers) {
      if (layer.parentId != null) {
        parentLayerIdSet.add(layer.parentId);
      }
    }

    const ctx: LayerGenerationContext = {
      ir,
      ...(preservedData?.sourceScene != null && { sourceScene: preservedData.sourceScene }),
      layerDataById: preservedData?.compositionBindings[ir.id]?.layerDataById ?? {},
      ratioByCompositionId,
      threeDCompositionIds,
      compositionById,
      inheritedOpacity: request.inheritedOpacity,
      inheritedHidden: request.inheritedHidden,
      precompOutputIdByLayerId: request.precompOutputIdByLayerId,
      collector,
      itemBindings,
      layerToItemId,
      layerToComponentId,
      layerToMaskTargets,
      textureCache,
      imageAssetById,
      fontAssetById,
      parentLayerIdSet,
      ratio,
      cameraOffset,
      width,
      height,
      frameRate,
      diagnostics,
    };
    const layersInLoweringOrder = [...ir.layers].reverse();
    const collectDiagnostics = !diagnosedCompositionIds.has(ir.id);

    diagnosedCompositionIds.add(ir.id);
    if (collectDiagnostics) {
      for (const cameraDiagnostic of cameraExport.diagnostics) {
        diagnostics.push({
          code: cameraDiagnostic.code,
          severity: 'warning',
          action: 'approximated',
          path: `$.compositions[id=${JSON.stringify(ir.id)}].${cameraDiagnostic.pathSuffix}`,
          sourceId: ir.id,
          feature: 'perspective',
          message: cameraDiagnostic.message,
        });
      }
    }

    for (const layer of layersInLoweringOrder) {
      appendLayer(layer, ctx);
      if (collectDiagnostics && layer.type === 'precomp') {
        collectPrecompExportDiagnostics(layer, compositionById, ir, diagnostics, preservedData?.compositionBindings);
      }
    }

    const geComponentIdToNewId: Record<string, string> = {};

    for (const layer of ir.layers) {
      const GEComponentId = ctx.layerDataById[layer.id]?.sourceComponentId;
      const newId = layerToComponentId[layer.id];

      if (GEComponentId != null && newId != null) {
        geComponentIdToNewId[GEComponentId] = newId;
      }
    }

    applyPostProcess(ir, {
      collector,
      itemBindings,
      compositionById,
      layerToItemId,
      layerToComponentId,
      ratio,
      width,
      height,
      geComponentIdToNewId,
      layerDataById: ctx.layerDataById,
      ratioByCompositionId,
      diagnostics,
      maskLookup: {
        getItemId: layerId => layerToItemId[layerId],
        getMaskTargets: layerId => layerToMaskTargets[layerId],
      },
    });

    const generatedItems = collector.items.splice(itemStartIndex);

    generatedItems.reverse();
    itemBindings.reverse();
    restorePreservedItemOrder(
      ir.layers,
      generatedItems,
      itemBindings,
      preservedData?.compositionBindings[ir.id]?.sourceItemOrder,
    );
    for (const binding of itemBindings) {
      if (binding.layerId != null) {
        itemLayerIds.set(binding.itemId, binding.layerId);
      }
    }
    collector.items.push(...generatedItems);
    generatedCompositions.push({
      id: request.id,
      ir,
      camera: cameraExport.camera,
      itemBindings,
      items: generatedItems,
      precompOutputIdByLayerId: request.precompOutputIdByLayerId,
      ...(request.inheritedHidden === true && { inheritedHidden: true }),
    });
  }

  return {
    itemLayerIds: Object.fromEntries(itemLayerIds),
    scene: assembleGEScene(irScene, collector, generatedCompositions, duration, preservedData),
    diagnostics,
  };
}

function restorePreservedItemOrder(
  layers: readonly IRLayer[],
  items: GeneratedCompositionData['items'],
  bindings: GeneratedItemBinding[],
  sourceItemOrder: readonly string[] | undefined,
): void {
  if (sourceItemOrder == null) {
    return;
  }
  const orderByItemId = new Map(sourceItemOrder.map((itemId, index) => [itemId, index]));
  const fallbackOrder = sourceItemOrder.length;
  const orderByLayerId = new Map<string, number>();
  const firstOrderByLayerId = new Map<string, number>();

  for (const binding of bindings) {
    const order = orderByItemId.get(binding.itemId);

    if (binding.layerId != null && order != null) {
      orderByLayerId.set(binding.layerId, Math.max(orderByLayerId.get(binding.layerId) ?? order, order));
      firstOrderByLayerId.set(binding.layerId, Math.min(firstOrderByLayerId.get(binding.layerId) ?? order, order));
    }
  }
  // New layer groups precede the next retained group; equal ranks keep their authored order.
  let nextOrder = fallbackOrder + 0.5;

  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index];
    const firstOrder = firstOrderByLayerId.get(layer.id);

    if (firstOrder != null) {
      nextOrder = firstOrder;
    } else {
      orderByLayerId.set(layer.id, nextOrder - 0.5);
    }
  }
  // Split visuals share their source layer's painter slot, including Timeline bindings.
  for (const binding of bindings) {
    const order = binding.layerId != null ? orderByLayerId.get(binding.layerId) : undefined;

    if (!orderByItemId.has(binding.itemId) && order != null) {
      orderByItemId.set(binding.itemId, order);
    }
  }

  items.sort((left, right) =>
    (orderByItemId.get(left.id) ?? fallbackOrder) - (orderByItemId.get(right.id) ?? fallbackOrder),
  );
  bindings.sort((left, right) =>
    (orderByItemId.get(left.itemId) ?? fallbackOrder) - (orderByItemId.get(right.itemId) ?? fallbackOrder),
  );
}

function appendLayer(layer: IRLayer, ctx: LayerGenerationContext): void {
  if (layer.type === 'precomp') {
    appendPrecompLayer(layer, ctx);
  } else if (layer.type === 'null') {
    appendNullLayer(layer, ctx);
  } else if (ctx.parentLayerIdSet.has(layer.id) && ctx.layerDataById[layer.id]?.sourceHierarchy !== 'single-item') {
    appendParentLayer(layer, ctx);
  } else {
    appendVisualLayer(layer, ctx);
  }
}
