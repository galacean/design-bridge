import {
  IREndBehavior,
  type IRAnimatedProperty,
  type IRComposition,
  type IRImageLayer,
  type IRLayer,
  type IRNullLayer,
  type IRPrecompLayer,
  type IRScene,
  type IRTransform,
  type IRVec3,
} from '@galacean/animation-ir';
import { getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { assertIRScene } from '@galacean/animation-ir/validator';
import { createId } from '../common/utils';
import type { Composition, Layer } from '../dsl/schema';
import type { IRToDSLPreservedData } from '../ir2dsl/types';
import type { DSLSpriteSource, DSLToIRResult } from './types';

const VALID_END_BEHAVIORS = new Set<string>(Object.values(IREndBehavior));

/**
 * Replaces matching ordinary DSL image layers (`type: 'layer'`) in `baseResult.scene` with nested
 * `IRPrecompLayer` instances pointing to namespaced copies of each `DSLSpriteSource.scene`.
 */
export function applySpriteSourcesToIRResult(
  document: Composition,
  baseResult: DSLToIRResult,
  spriteSources: readonly DSLSpriteSource[],
  irLayerIdByDSLId: ReadonlyMap<string, string>,
  preservedData?: IRToDSLPreservedData,
): DSLToIRResult {
  const allDSLLayers = flattenDSLLayers(document.layers);
  const dslLayerById = new Map(allDSLLayers.map(layer => [layer.id, layer] as const));
  const claimedDSLLayerIds = new Set<string>();
  const host = getIRSceneEntryComposition(baseResult.scene);
  const spriteInstances: NonNullable<DSLToIRResult['spriteInstances']> = [];
  const replacedPlaceholderAssetIds = new Set<string>();

  for (const [sourceIndex, source] of spriteSources.entries()) {
    validateSpriteSource(source, sourceIndex);

    const matchedDSLLayers = resolveTargetDSLLayers(source, sourceIndex, allDSLLayers, dslLayerById, claimedDSLLayerIds);
    const { compositions, assets, entryComposition, idMap } = cloneAndNamespaceSourceScene(source.scene);

    baseResult.scene.compositions.push(...compositions);
    baseResult.scene.assets.push(...assets);

    for (const dslLayer of matchedDSLLayers) {
      const targetIRLayerId = resolveTargetIRLayerId(dslLayer.id, irLayerIdByDSLId, preservedData);
      const hostLayerIndex = host.layers.findIndex(layer => layer.id === targetIRLayerId);
      const targetIRLayer = hostLayerIndex >= 0 ? host.layers[hostLayerIndex] : undefined;

      if (targetIRLayer == null || targetIRLayer.type !== 'image') {
        throw new TypeError(
          `[dsl-ir:sprite-sources] Target DSL layer '${dslLayer.id}' did not resolve to an IR image layer in the entry composition.`,
        );
      }

      replacedPlaceholderAssetIds.add(targetIRLayer.content.assetId);

      const hasChildren = host.layers.some(layer => layer.parentId === targetIRLayer.id);
      const precompEndBehavior = source.endBehavior ?? entryComposition.endBehavior ?? IREndBehavior.Loop;
      const contentBounds = resolveContentBounds(source.contentBounds, entryComposition, sourceIndex);

      if (hasChildren) {
        const { containerLayer, precompLayer } = buildParentedSpritePrecomp(
          targetIRLayer,
          dslLayer,
          entryComposition,
          contentBounds,
          precompEndBehavior,
        );

        host.layers.splice(hostLayerIndex, 1, containerLayer, precompLayer);
        spriteInstances.push({
          sourceIndex,
          dslLayerId: dslLayer.id,
          irLayerId: precompLayer.id,
          compositionId: entryComposition.id,
          idMap,
        });
      } else {
        const precompLayer = buildStandaloneSpritePrecomp(
          targetIRLayer,
          dslLayer,
          entryComposition,
          contentBounds,
          precompEndBehavior,
        );

        host.layers[hostLayerIndex] = precompLayer;
        spriteInstances.push({
          sourceIndex,
          dslLayerId: dslLayer.id,
          irLayerId: precompLayer.id,
          compositionId: entryComposition.id,
          idMap,
        });
      }
    }
  }

  pruneUnreferencedPlaceholderAssets(baseResult.scene, replacedPlaceholderAssetIds);
  assertIRScene(baseResult.scene);

  return {
    ...baseResult,
    spriteInstances,
  };
}

function validateSpriteSource(source: DSLSpriteSource, sourceIndex: number): void {
  if (source == null || typeof source !== 'object') {
    throw new TypeError(`[dsl-ir:sprite-sources] spriteSources[${sourceIndex}] must be an object.`);
  }
  assertIRScene(source.scene);

  const hasLayerIds = Array.isArray(source.layerIds) && source.layerIds.length > 0;
  const hasAssetUrl = typeof source.assetUrl === 'string' && source.assetUrl.trim() !== '';

  if (!hasLayerIds && !hasAssetUrl) {
    throw new TypeError(
      `[dsl-ir:sprite-sources] spriteSources[${sourceIndex}] must specify non-empty layerIds or assetUrl.`,
    );
  }
  if (source.endBehavior != null && !VALID_END_BEHAVIORS.has(source.endBehavior)) {
    throw new TypeError(
      `[dsl-ir:sprite-sources] spriteSources[${sourceIndex}] has invalid endBehavior '${String(source.endBehavior)}'.`,
    );
  }
}

function resolveTargetDSLLayers(
  source: DSLSpriteSource,
  sourceIndex: number,
  allDSLLayers: readonly Layer[],
  dslLayerById: ReadonlyMap<string, Layer>,
  claimedDSLLayerIds: Set<string>,
): Layer[] {
  const matched: Layer[] = [];
  const matchedIdSet = new Set<string>();

  if (source.layerIds != null) {
    for (const id of source.layerIds) {
      const layer = dslLayerById.get(id);

      if (layer == null || layer.type !== 'layer') {
        throw new TypeError(
          `[dsl-ir:sprite-sources] spriteSources[${sourceIndex}] layerId '${id}' must reference an existing 'layer' (image) DSL layer.`,
        );
      }
      if (claimedDSLLayerIds.has(id)) {
        throw new TypeError(
          `[dsl-ir:sprite-sources] DSL layer '${id}' cannot be claimed by multiple spriteSources.`,
        );
      }
      if (!matchedIdSet.has(id)) {
        matchedIdSet.add(id);
        matched.push(layer);
      }
    }
  }

  if (typeof source.assetUrl === 'string' && source.assetUrl.trim() !== '') {
    const targetUrl = source.assetUrl.trim();

    for (const layer of allDSLLayers) {
      if (layer.type !== 'layer') {
        continue;
      }
      const layerUrl = layer.asset.source === 'user' ? layer.asset.url : layer.asset.url;

      if (layerUrl !== targetUrl) {
        continue;
      }
      if (claimedDSLLayerIds.has(layer.id)) {
        throw new TypeError(
          `[dsl-ir:sprite-sources] DSL layer '${layer.id}' cannot be claimed by multiple spriteSources.`,
        );
      }
      if (!matchedIdSet.has(layer.id)) {
        matchedIdSet.add(layer.id);
        matched.push(layer);
      }
    }
  }

  if (matched.length === 0) {
    throw new TypeError(
      `[dsl-ir:sprite-sources] spriteSources[${sourceIndex}] did not match any target image layer in the DSL.`,
    );
  }

  for (const layer of matched) {
    claimedDSLLayerIds.add(layer.id);
  }

  return matched;
}

function resolveTargetIRLayerId(
  dslLayerId: string,
  irLayerIdByDSLId: ReadonlyMap<string, string>,
  preservedData?: IRToDSLPreservedData,
): string {
  const preservedMapping = preservedData?.layerMapping.layers[dslLayerId];

  if (preservedMapping != null && preservedMapping.expandedSource == null) {
    return preservedMapping.irLayerId;
  }

  return irLayerIdByDSLId.get(dslLayerId) ?? dslLayerId;
}

function resolveContentBounds(
  rawBounds: DSLSpriteSource['contentBounds'],
  sourceEntry: IRComposition,
  sourceIndex: number,
): readonly [x: number, y: number, width: number, height: number] {
  if (rawBounds == null) {
    return [0, 0, sourceEntry.width, sourceEntry.height];
  }
  if (!Array.isArray(rawBounds) || rawBounds.length !== 4 || !rawBounds.every(val => typeof val === 'number' && Number.isFinite(val))) {
    throw new TypeError(`[dsl-ir:sprite-sources] spriteSources[${sourceIndex}].contentBounds must be a finite [x, y, width, height] tuple.`);
  }
  const [originX, originY, width, height] = rawBounds;

  if (
    originX < -1e-6 ||
    originY < -1e-6 ||
    width <= 0 ||
    height <= 0 ||
    originX + width > sourceEntry.width + 1e-3 ||
    originY + height > sourceEntry.height + 1e-3
  ) {
    throw new TypeError(
      `[dsl-ir:sprite-sources] spriteSources[${sourceIndex}].contentBounds [${originX}, ${originY}, ${width}, ${height}] must fit within source composition ${sourceEntry.width}x${sourceEntry.height}.`,
    );
  }

  return [Math.max(0, originX), Math.max(0, originY), width, height];
}

function buildStandaloneSpritePrecomp(
  placeholder: IRImageLayer,
  dslLayer: Layer,
  sourceEntry: IRComposition,
  contentBounds: readonly [x: number, y: number, width: number, height: number],
  endBehavior: IREndBehavior,
): IRPrecompLayer {
  const [cbX, cbY, cbW, cbH] = contentBounds;
  const { ratioX, ratioY } = resolveFitRatios(placeholder, dslLayer, cbW, cbH);
  const nextTransform = adaptTransformForSourceBounds(placeholder.transform, cbX, cbY, ratioX, ratioY);

  return {
    id: placeholder.id,
    ...(placeholder.name != null && { name: placeholder.name }),
    type: 'precomp',
    time: {
      inFrame: placeholder.time.inFrame,
      outFrame: placeholder.time.outFrame,
      sourceStartFrame: sourceEntry.inPoint,
    },
    ...(placeholder.parentId != null && { parentId: placeholder.parentId }),
    visible: placeholder.visible,
    localBounds: { x: 0, y: 0, width: sourceEntry.width, height: sourceEntry.height },
    transform: nextTransform,
    ...(placeholder.blendMode != null && { blendMode: placeholder.blendMode }),
    ...(placeholder.masks != null && { masks: structuredClone(placeholder.masks) }),
    ...(placeholder.matte != null && { matte: structuredClone(placeholder.matte) }),
    content: {
      compositionId: sourceEntry.id,
      clipToBounds: false,
      endBehavior,
    },
  };
}

function buildParentedSpritePrecomp(
  placeholder: IRImageLayer,
  dslLayer: Layer,
  sourceEntry: IRComposition,
  contentBounds: readonly [x: number, y: number, width: number, height: number],
  endBehavior: IREndBehavior,
): { containerLayer: IRNullLayer; precompLayer: IRPrecompLayer } {
  const [cbX, cbY, cbW, cbH] = contentBounds;
  const { ratioX, ratioY } = resolveFitRatios(placeholder, dslLayer, cbW, cbH);

  const containerLayer: IRNullLayer = {
    id: placeholder.id,
    ...(placeholder.name != null && { name: placeholder.name }),
    type: 'null',
    time: structuredClone(placeholder.time),
    ...(placeholder.parentId != null && { parentId: placeholder.parentId }),
    visible: placeholder.visible,
    ...(placeholder.localBounds != null && { localBounds: structuredClone(placeholder.localBounds) }),
    ...(placeholder.transform != null && { transform: structuredClone(placeholder.transform) }),
  };

  const precompLayer: IRPrecompLayer = {
    id: createId(),
    name: `${placeholder.name ?? placeholder.id}:sprite`,
    type: 'precomp',
    time: {
      inFrame: placeholder.time.inFrame,
      outFrame: placeholder.time.outFrame,
      sourceStartFrame: sourceEntry.inPoint,
    },
    parentId: placeholder.id,
    visible: placeholder.visible,
    localBounds: { x: 0, y: 0, width: sourceEntry.width, height: sourceEntry.height },
    transform: {
      position: { type: 'static', value: [0, 0, 0] },
      anchor: { type: 'static', value: [cbX, cbY, 0] },
      scale: { type: 'static', value: [ratioX, ratioY, 1] },
    },
    ...(placeholder.blendMode != null && { blendMode: placeholder.blendMode }),
    ...(placeholder.masks != null && { masks: structuredClone(placeholder.masks) }),
    ...(placeholder.matte != null && { matte: structuredClone(placeholder.matte) }),
    content: {
      compositionId: sourceEntry.id,
      clipToBounds: false,
      endBehavior,
    },
  };

  return { containerLayer, precompLayer };
}

function resolveFitRatios(
  placeholder: IRImageLayer,
  dslLayer: Layer,
  contentWidth: number,
  contentHeight: number,
): { ratioX: number; ratioY: number } {
  const targetWidth = placeholder.localBounds?.width ?? dslLayer.width;
  const targetHeight = placeholder.localBounds?.height ?? dslLayer.height;
  const ratioX = Number.isFinite(targetWidth) && targetWidth > 0 ? targetWidth / contentWidth : 1;
  const ratioY = Number.isFinite(targetHeight) && targetHeight > 0 ? targetHeight / contentHeight : 1;

  return { ratioX, ratioY };
}

function adaptTransformForSourceBounds(
  transform: IRTransform | undefined,
  cbX: number,
  cbY: number,
  ratioX: number,
  ratioY: number,
): IRTransform {
  const cloned = transform != null ? structuredClone(transform) : {};
  const nextScale = multiplyVec3ScaleProperty(cloned.scale, ratioX, ratioY, 1);
  const hasContentOffset = cbX !== 0 || cbY !== 0;
  const nextAnchor = cloned.anchor != null || hasContentOffset
    ? {
        type: 'static' as const,
        value: [
          cbX + (cloned.anchor?.value[0] ?? 0) / ratioX,
          cbY + (cloned.anchor?.value[1] ?? 0) / ratioY,
          cloned.anchor?.value[2] ?? 0,
        ] as IRVec3,
      }
    : undefined;

  return {
    ...cloned,
    scale: nextScale,
    ...(nextAnchor != null && { anchor: nextAnchor }),
  };
}

function multiplyVec3ScaleProperty(
  property: IRAnimatedProperty<IRVec3> | undefined,
  factorX: number,
  factorY: number,
  factorZ: number,
): IRAnimatedProperty<IRVec3> {
  if (property == null) {
    return { type: 'static', value: [factorX, factorY, factorZ] };
  }

  return scaleStaticOrKeyframedVec3(property, factorX, factorY, factorZ);
}

function scaleStaticOrKeyframedVec3(
  property: IRAnimatedProperty<IRVec3>,
  factorX: number,
  factorY: number,
  factorZ: number,
): IRAnimatedProperty<IRVec3> {
  if (property.type === 'static') {
    return {
      type: 'static',
      value: [property.value[0] * factorX, property.value[1] * factorY, property.value[2] * factorZ],
    };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(keyframe => ({
      ...keyframe,
      value: [keyframe.value[0] * factorX, keyframe.value[1] * factorY, keyframe.value[2] * factorZ],
      ...(keyframe.endValue != null && {
        endValue: [keyframe.endValue[0] * factorX, keyframe.endValue[1] * factorY, keyframe.endValue[2] * factorZ],
      }),
    })),
  };
}

function cloneAndNamespaceSourceScene(sourceScene: IRScene): {
  compositions: IRComposition[];
  assets: IRScene['assets'];
  entryComposition: IRComposition;
  idMap: Record<string, string>;
} {
  const cloned = structuredClone(sourceScene);
  const reachableCompositions = collectReachableCompositions(cloned);
  const reachableAssetIds = collectReferencedAssetIds(reachableCompositions);
  const assets = cloned.assets.filter(asset => reachableAssetIds.has(asset.id));

  const ids = [
    ...assets.map(asset => asset.id),
    ...reachableCompositions.flatMap(comp => [comp.id, ...comp.layers.map(layer => layer.id)]),
  ];
  const idMap = Object.fromEntries(ids.map(id => [id, createId()]));
  const remappedFields = new Set([
    'id', 'entryCompositionId', 'compositionId', 'parentId', 'assetId', 'fontAssetId', 'sourceLayerId', 'matteTargetId',
  ]);
  const remap = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(remap);
    } else if (value != null && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        if (remappedFields.has(key) && typeof entry === 'string' && idMap[entry] != null) {
          Object.assign(value, { [key]: idMap[entry] });
        } else {
          remap(entry);
        }
      }
    }
  };

  remap(reachableCompositions);
  remap(assets);

  const entryId = idMap[sourceScene.entryCompositionId];
  const entryComposition = reachableCompositions.find(comp => comp.id === entryId);

  if (entryComposition == null) {
    throw new TypeError('[dsl-ir:sprite-sources] Source scene is missing its entry composition.');
  }

  return { compositions: reachableCompositions, assets, entryComposition, idMap };
}

function collectReachableCompositions(scene: IRScene): IRComposition[] {
  const compById = new Map(scene.compositions.map(comp => [comp.id, comp] as const));
  const visited = new Set<string>();
  const ordered: IRComposition[] = [];

  const visit = (compositionId: string): void => {
    if (visited.has(compositionId)) {
      return;
    }
    const composition = compById.get(compositionId);

    if (composition == null) {
      return;
    }
    visited.add(compositionId);
    ordered.push(composition);

    for (const layer of composition.layers) {
      if (layer.type === 'precomp') {
        visit(layer.content.compositionId);
      }
    }
  };

  visit(scene.entryCompositionId);

  return ordered;
}

function collectReferencedAssetIds(compositions: readonly IRComposition[]): Set<string> {
  const assetIds = new Set<string>();

  for (const composition of compositions) {
    for (const layer of composition.layers) {
      collectLayerAssetIds(layer, assetIds);
    }
  }

  return assetIds;
}

function collectLayerAssetIds(layer: IRLayer, assetIds: Set<string>): void {
  if (layer.type === 'image') {
    assetIds.add(layer.content.assetId);
  } else if (layer.type === 'text') {
    assetIds.add(layer.content.fontAssetId);
  } else if (layer.type === 'shape') {
    for (const shape of layer.content.shapes) {
      for (const paint of [...shape.fills, ...shape.strokes.map(stroke => stroke.paint)]) {
        if (paint.type === 'texture') {
          assetIds.add(paint.assetId);
        }
      }
    }
  } else if (layer.type === 'particle') {
    if (layer.content.renderer?.assetId != null) {
      assetIds.add(layer.content.renderer.assetId);
    }
    if (layer.content.trails?.assetId != null) {
      assetIds.add(layer.content.trails.assetId);
    }
    if (layer.content.shape?.type === 'points' && layer.content.shape.assetId != null) {
      assetIds.add(layer.content.shape.assetId);
    }
  }
}

function pruneUnreferencedPlaceholderAssets(scene: IRScene, candidateAssetIds: ReadonlySet<string>): void {
  if (candidateAssetIds.size === 0) {
    return;
  }
  const stillReferenced = collectReferencedAssetIds(scene.compositions);

  scene.assets = scene.assets.filter(asset => !candidateAssetIds.has(asset.id) || stillReferenced.has(asset.id));
}

function flattenDSLLayers(layers: readonly Layer[]): Layer[] {
  return layers.flatMap(layer => [layer, ...flattenDSLLayers(layer.children ?? [])]);
}
