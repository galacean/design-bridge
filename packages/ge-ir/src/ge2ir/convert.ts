import {
  ANIMATION_IR_SCHEMA_VERSION, type IRAsset, type IRComposition, type IRFontAsset, type IRImageAsset,
  type IRPrecompLayer, type IRScene, type IRVec3,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { assertIRScene, isIRId } from '@galacean/animation-ir/validator';
import { DataType, ItemType } from '@galacean/effects-specification';
import { assembleIRComposition } from './assemble';
import { extractGEParticleSourceData } from './extract-particle-source-data';
import { migrateGEScene } from './migration/migrate-scene';
import { preserveSourceScene } from './preserve-scene';
import { resolveGECameraMapping } from '../common/camera-mapping';
import { normalizeZero } from '../common/coordinate-mapping';
import { compositionHas3DContent } from '../common/spatial-analysis';
import { isRecord } from '../common/json-normalization';
import { resolveDataPathId } from '../common/data-path';
import { createId } from '../common/id';
import { buildSceneContext, getCompositionItemIds } from './parser/build-scene-context';
import { parseItemToLayer } from './parser/parse-item-layer';
import { mergeNullVisualPairs, resolveHierarchy, type RawLayerDescriptor } from './post-process';
import { normalizeGEMasks, type GEMaskNormalizationComposition } from './post-process/mask';
import type { GEAssetRegistry, GEToIROptions } from './types';
import type { GEToIRResult } from '../conversion';
import {
  GE_PRESERVED_DATA_VERSION, type EffectsLayerPreservedData,
  type GECompositionSourceBinding, type GEToIRPreservedData,
} from '../preserved-data';

/**
 * Convert a parsed GE scene to validated Animation IR and paired GE-owned preserved data.
 * Inspect diagnostics for unsupported or approximated content, and retain the sidecar for later GE export.
 *
 * @example
 * ```ts
 * const { scene, preservedData, diagnostics } = convertGEToIR(geScene, { frameRate: 30 });
 * ```
 *
 * @param scene - Source GE JSONScene as an object.
 * @param options - Frame rate, resource resolution, and optional particle activity bounds.
 * @returns The IR scene, its GE sidecar, and conversion diagnostics.
 */
export function convertGEToIR(rawScene: Record<string, unknown>, options: GEToIROptions): GEToIRResult {
  const scene = migrateGEScene(rawScene);
  const sourceCompositions = Array.isArray(scene['compositions'])
    ? scene['compositions'].filter(
        (value): value is Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value),
      )
    : [];
  const compositionIdBySourceId = new Map<string, string>();
  const compositionStartFrameBySourceId = new Map<string, number>();
  const compositionSizeBySourceId = new Map<string, { width: number; height: number; ratio: number }>();
  const ratioByIRCompositionId = new Map<string, number>();

  for (const [index, composition] of sourceCompositions.entries()) {
    const sourceId = typeof composition['id'] === 'string' ? composition['id'] : `composition-${index}`;
    const compositionId = isIRId(sourceId)
      ? sourceId
      : createId();
    const startTime = typeof composition['startTime'] === 'number' && Number.isFinite(composition['startTime'])
      ? composition['startTime']
      : 0;
    const previewSize = Array.isArray(composition['previewSize']) ? composition['previewSize'] : undefined;
    const width = typeof previewSize?.[0] === 'number' && Number.isFinite(previewSize[0]) && previewSize[0] > 0
      ? previewSize[0]
      : 512;
    const height = typeof previewSize?.[1] === 'number' && Number.isFinite(previewSize[1]) && previewSize[1] > 0
      ? previewSize[1]
      : 512;
    const rawCamera = isRecord(composition['camera']) ? composition['camera'] : undefined;
    const { ratio } = resolveGECameraMapping(rawCamera, width, height);

    compositionIdBySourceId.set(sourceId, compositionId);
    compositionStartFrameBySourceId.set(sourceId, startTime * options.frameRate);
    compositionSizeBySourceId.set(sourceId, { width, height, ratio });
    ratioByIRCompositionId.set(compositionId, ratio);
  }

  const diagnostics: ConversionDiagnostic[] = [];
  const compositions: IRComposition[] = [];
  const compositionBindings: Record<string, GECompositionSourceBinding> = {};
  const parsedCompositions: Array<GEMaskNormalizationComposition & {
    sourceItemOrder: string[]; runtimeItemIds: string[]; runtimeComponentIds: string[];
  }> = [];
  const assetRegistry: GEAssetRegistry = {
    imageAssetById: new Map<string, IRImageAsset>(),
    imageAssetIdBySourceId: new Map(),
    fontAssetById: new Map<string, IRFontAsset>(),
    fontAssetIdByIdentity: new Map(),
  };
  let shouldPreserveSourceScene = scene['renderSettings'] != null;

  for (const sourceComposition of sourceCompositions) {
    const sourceCompositionId = sourceComposition['id'];

    if (typeof sourceCompositionId !== 'string') {
      continue;
    }
    const ctx = buildSceneContext(
      scene,
      options,
      sourceCompositionId,
      compositionIdBySourceId,
      compositionStartFrameBySourceId,
      assetRegistry,
      diagnostics,
      compositionSizeBySourceId,
    );
    const itemIds = getCompositionItemIds(scene, sourceCompositionId);

    // Source Item types and referenced ParticleSystems cover unsupported items even when parsing yields no descriptor.
    shouldPreserveSourceScene ||= itemIds.some(
      itemId => {
        const item = ctx.itemById.get(itemId);
        const itemType = item?.['type'];

        return itemType === ItemType.composition || typeof item?.['refId'] === 'string' ||
          itemType === ItemType.particle || referencesParticleSystem(item, ctx.componentById);
      },
    );
    const descriptors: RawLayerDescriptor[] = [];
    const runtimeItemIds: string[] = [];
    const runtimeComponentIds = Array.isArray(sourceComposition['components'])
      ? sourceComposition['components'].flatMap(reference => {
          const id = resolveDataPathId(reference);
          const component = id == null ? undefined : ctx.componentById.get(id);

          return id != null && component != null && component['dataType'] !== DataType.CompositionComponent ? [id] : [];
        })
      : [];

    // Resolved GE Items and IR layers both use back-to-front painter order.
    for (const itemId of itemIds) {
      const item = ctx.itemById.get(itemId);

      if (item == null) {
        continue;
      }
      const parsedLayer = parseItemToLayer(item, itemId, ctx);

      if (parsedLayer == null) {
        runtimeItemIds.push(itemId);
        diagnostics.push({
          code: 'GE_RUNTIME_ITEM_PRESERVED',
          severity: 'warning',
          action: 'unsupported',
          path: `$.items[id=${JSON.stringify(itemId)}]`,
          sourceId: itemId,
          feature: String(item['type'] ?? 'unknown-item-type'),
          message: `GE item '${itemId}' is retained in preservedData; its content is not editable through Animation IR.`,
        });
        continue;
      }
      descriptors.push({ itemId, item, ...parsedLayer });
    }
    // Parsed types catch ParticleSystem components attached to Items whose declared type is not Particle.
    shouldPreserveSourceScene ||= descriptors.some(descriptor =>
      descriptor.layer.type === 'particle' || descriptor.preservedData.geometry != null ||
      (descriptor.preservedData.additionalComponentIds?.length ?? 0) > 0,
    ) || runtimeItemIds.length > 0 || runtimeComponentIds.length > 0;

    const mergedDescriptors = mergeNullVisualPairs(descriptors, ctx);

    parsedCompositions.push({
      sourceCompositionId,
      sourceItemOrder: itemIds,
      runtimeItemIds,
      runtimeComponentIds,
      ctx,
      descriptors: mergedDescriptors,
    });
  }

  normalizeGEMasks(parsedCompositions, diagnostics);

  for (const { sourceCompositionId, sourceItemOrder, runtimeItemIds, runtimeComponentIds, ctx, descriptors }
    of parsedCompositions) {
    const layerDataById = Object.fromEntries(
      descriptors.map(descriptor => [descriptor.layer.id, descriptor.preservedData]),
    );

    resolveHierarchy(descriptors, ctx);
    compositionBindings[ctx.irCompositionId] = {
      sourceCompositionId,
      ...(ctx.camera != null && { camera: ctx.camera }),
      sourceItemOrder,
      ...(runtimeItemIds.length > 0 && { runtimeItemIds }),
      ...(runtimeComponentIds.length > 0 && { runtimeComponentIds }),
      layerDataById,
    };
    compositions.push(assembleIRComposition(descriptors.map(descriptor => descriptor.layer), ctx));
  }
  resolve3DPassThroughPrecomps(compositions, compositionBindings, ratioByIRCompositionId, diagnostics);

  const sourceEntryCompositionId = scene['compositionId'];
  const entryCompositionId = typeof sourceEntryCompositionId === 'string'
    ? compositionIdBySourceId.get(sourceEntryCompositionId)
    : undefined;

  if (entryCompositionId == null) {
    throw new Error('[ge2ir] entry composition was not found');
  }
  const assets: IRAsset[] = [
    ...Array.from(assetRegistry.imageAssetById.values()),
    ...Array.from(assetRegistry.fontAssetById.values()),
  ];
  const irScene: IRScene = {
    format: 'animation-ir',
    schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
    entryCompositionId,
    compositions,
    assets,
  };
  const preservedData: GEToIRPreservedData = {
    version: GE_PRESERVED_DATA_VERSION,
    ...(shouldPreserveSourceScene && { sourceScene: preserveSourceScene(scene, options.resourceBaseUrl) }),
    compositionBindings,
    particleSourceData: { particleEffectGroups: [], layers: [] },
  };

  assertIRScene(irScene);
  preservedData.particleSourceData = extractGEParticleSourceData(
    irScene, preservedData, diagnostics, options.particleAuthoringBounds,
  );

  return { scene: irScene, preservedData, diagnostics };
}

function canPrecompPreserve3D(layer: IRPrecompLayer): boolean {
  return !layer.content.clipToBounds &&
    (layer.masks?.length ?? 0) === 0 &&
    layer.matte == null &&
    (layer.blendMode == null || layer.blendMode === 'normal');
}

function normalizePrecompScaleZ(
  layer: IRPrecompLayer,
  layerData: EffectsLayerPreservedData | undefined,
  intrinsicScale: number,
): void {
  if (intrinsicScale <= 0 || Math.abs(intrinsicScale - 1) <= 1e-6) {
    return;
  }
  if (layerData?.transformBaseScale != null) {
    const [x, y, z] = layerData.transformBaseScale;

    layerData.transformBaseScale = [x, y, normalizeZero(z / intrinsicScale)];
  }
  const currentScale = layer.transform?.scale ?? { type: 'static' as const, value: [1, 1, 1] as IRVec3 };

  if (currentScale.type === 'static') {
    const normalizedValue: IRVec3 = [
      currentScale.value[0],
      currentScale.value[1],
      normalizeZero(currentScale.value[2] / intrinsicScale),
    ];

    if (normalizedValue.every(axis => Math.abs(axis - 1) < 1e-6)) {
      if (layer.transform != null) {
        delete layer.transform.scale;
        if (Object.keys(layer.transform).length === 0) {
          delete layer.transform;
        }
      }
    } else {
      layer.transform = { ...layer.transform, scale: { type: 'static', value: normalizedValue } };
    }

    return;
  }

  layer.transform = {
    ...layer.transform,
    scale: {
      ...currentScale,
      keyframes: currentScale.keyframes.map(keyframe => ({
        ...keyframe,
        value: [keyframe.value[0], keyframe.value[1], normalizeZero(keyframe.value[2] / intrinsicScale)],
        ...(keyframe.endValue != null && {
          endValue: [
            keyframe.endValue[0],
            keyframe.endValue[1],
            normalizeZero(keyframe.endValue[2] / intrinsicScale),
          ],
        }),
      })),
    },
  };
}

function resolve3DPassThroughPrecomps(
  compositions: IRComposition[],
  compositionBindings: Readonly<Record<string, GECompositionSourceBinding>>,
  ratioByIRCompositionId: ReadonlyMap<string, number>,
  diagnostics: ConversionDiagnostic[],
): void {
  const compositionById = new Map(compositions.map(composition => [composition.id, composition] as const));
  const visiting = new Set<string>();
  const resolved = new Set<string>();

  const visitComposition = (composition: IRComposition): void => {
    if (resolved.has(composition.id) || visiting.has(composition.id)) {
      return;
    }
    visiting.add(composition.id);

    for (const layer of composition.layers) {
      if (layer.type !== 'precomp') {
        continue;
      }
      const referenced = compositionById.get(layer.content.compositionId);

      if (referenced != null) {
        visitComposition(referenced);
      }
    }

    visiting.delete(composition.id);
    resolved.add(composition.id);

    const parentRatio = ratioByIRCompositionId.get(composition.id);
    const layerDataById = compositionBindings[composition.id]?.layerDataById;

    for (const layer of composition.layers) {
      if (layer.type !== 'precomp') {
        continue;
      }
      const referenced = compositionById.get(layer.content.compositionId);
      const referencedHas3D = referenced != null &&
        compositionHas3DContent(referenced, compositionById, compositionBindings);

      if (!referencedHas3D) {
        continue;
      }
      if (!canPrecompPreserve3D(layer)) {
        diagnostics.push({
          code: 'GE_PRECOMP_3D_FLATTENED',
          severity: 'warning',
          action: 'approximated',
          path: `$.compositions[id=${JSON.stringify(composition.id)}].layers[id=${JSON.stringify(layer.id)}].content`,
          sourceId: layer.id,
          feature: 'precomp-preserve3d',
          message: 'Referenced GE composition contains 3D content, but 2D clipping, masks, matte, or blend mode flattens this Precomp instance in Animation IR.',
        });
        continue;
      }
      const referencedRatio = ratioByIRCompositionId.get(layer.content.compositionId);
      const intrinsicScale = parentRatio != null && referencedRatio != null && referencedRatio > 0
        ? parentRatio / referencedRatio
        : 1;

      layer.content.preserve3D = true;
      normalizePrecompScaleZ(layer, layerDataById?.[layer.id], intrinsicScale);
    }
  };

  for (const composition of compositions) {
    visitComposition(composition);
  }
}

function referencesParticleSystem(
  item: Record<string, unknown> | undefined,
  componentById: ReadonlyMap<string, Record<string, unknown>>,
): boolean {
  const componentReferences = item?.['components'];

  return Array.isArray(componentReferences) && componentReferences.some(reference => {
    const componentId = resolveDataPathId(reference);

    return componentId != null && componentById.get(componentId)?.['dataType'] === DataType.ParticleSystem;
  });
}
