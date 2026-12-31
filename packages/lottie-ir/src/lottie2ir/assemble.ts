import type {
  LottieAsset, LottieImageAsset, LottieJSON, LottieLayer, LottiePrecompAsset,
  LottieToIRResult,
} from '../conversion';
import {
  ANIMATION_IR_SCHEMA_VERSION, IREndBehavior, type IRComposition,
  type IRLayer,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { createId } from '../common/id';
import { normalizeJSONValue } from '../common/json-normalization';
import {
  LOTTIE_PRESERVED_DATA_VERSION,
  type LottieCompositionSourceBinding,
  type LottieToIRPreservedData,
} from '../preserved-data';
import { convertLottieImageAssets } from './converter/convert-lottie-image-assets';
import { convertLottieTransform } from './converter/convert-lottie-transform';
import { convertLottieLayer } from './converter/convert-lottie-layer';
import { buildLottieFontAssetRegistry } from './converter/convert-lottie-text';
import { evaluateLottieCompositionExpressions } from './expression/evaluate-lottie-expressions';
import type { ExpressionCompositionSource } from './expression/expression-runtime';
import { parseLottieLayerStack } from './parser/parse-lottie-layer-stack';
import {
  buildCompositionSourceBinding,
  buildLottieAssetBindings,
  collectMappedLottieAssetIds,
  extractLottieDocumentPreservedData,
} from './preserve-scene';

interface AssembleLottieIRSceneOptions {
  resolveResourceUrl?: (url: string) => string;
}

function buildIRCompositionFromIRLayers(
  layers: IRLayer[],
  options: {
    id: string;
    name?: string;
    width: number;
    height: number;
    frameRate: number;
    inPoint: number;
    outPoint: number;
  },
): IRComposition {
  return {
    id: options.id,
    ...(options.name != null && { name: options.name }),
    width: options.width,
    height: options.height,
    frameRate: options.frameRate,
    inPoint: options.inPoint,
    outPoint: options.outPoint,
    endBehavior: IREndBehavior.Loop,
    layers,
  };
}

/**
 * Assembles a Lottie animation into one root Composition plus one Composition per precomposition asset.
 *
 * Layer references are resolved before conversion, while image and font resources are collected into the shared Scene
 * asset registry. Unsupported or approximated source features are returned as diagnostics.
 */
export function assembleLottieIRScene(
  json: LottieJSON,
  options?: AssembleLottieIRSceneOptions,
): LottieToIRResult {
  const frameRate = Number(json['fr']);
  const width = Math.round(Number(json['w']));
  const height = Math.round(Number(json['h']));
  const name = typeof json['nm'] === 'string' ? json['nm'] : undefined;
  const ip = json['ip'];
  const op = json['op'];
  const assets = json['assets'] ?? [];
  const layers = json['layers'];

  const diagnostics: ConversionDiagnostic[] = [];
  const fonts = json.fonts?.list ?? [];
  const rootCompositionId = createId();
  const seenPrecompAssetIds = new Set<string>();
  const precompAssets = assets.filter((asset): asset is LottiePrecompAsset => {
    if (!isPrecompAsset(asset) || typeof asset.id !== 'string' || asset.id === '') {
      return false;
    }
    if (seenPrecompAssetIds.has(asset.id)) {
      return false;
    }
    seenPrecompAssetIds.add(asset.id);

    return true;
  });
  const assetById = new Map<string, LottieAsset>();

  for (const asset of assets) {
    if (typeof asset.id === 'string' && asset.id !== '' && !assetById.has(asset.id)) {
      assetById.set(asset.id, asset);
    }
  }
  const precompAssetById = new Map(precompAssets.map(asset => [String(asset.id), asset] as const));
  const precompVariantIdByKey = new Map<string, string>();
  const emittedPrecompAssetIds = new Set<string>();
  const pendingPrecompQueue: Array<{
    asset: LottiePrecompAsset;
    irCompositionId: string;
    width: number;
    height: number;
  }> = [];
  const forbiddenBackEdgesByPrecompId = collectCyclicPrecompBackEdges(precompAssets);
  const fontSourceLayers = [
    ...layers.toReversed(),
    ...precompAssets.flatMap(asset => asset.layers.toReversed()),
  ];
  const fontRegistry = buildLottieFontAssetRegistry(fontSourceLayers, fonts, options?.resolveResourceUrl);

  const resolveOrAllocatePrecompVariant = (
    refId: string,
    layerWidth: unknown,
    layerHeight: unknown,
    parentWidth: number,
    parentHeight: number,
  ): string | undefined => {
    const targetAsset = precompAssetById.get(refId);

    if (targetAsset == null) {
      return undefined;
    }
    const instWidth = resolvePositiveDimension(layerWidth, resolvePositiveDimension(targetAsset.w, parentWidth));
    const instHeight = resolvePositiveDimension(layerHeight, resolvePositiveDimension(targetAsset.h, parentHeight));
    const variantKey = `${refId}|${instWidth}x${instHeight}`;
    let variantId = precompVariantIdByKey.get(variantKey);

    if (variantId == null) {
      variantId = createId();
      precompVariantIdByKey.set(variantKey, variantId);
      emittedPrecompAssetIds.add(refId);
      pendingPrecompQueue.push({
        asset: targetAsset,
        irCompositionId: variantId,
        width: instWidth,
        height: instHeight,
      });
    }

    return variantId;
  };

  const compositionBindings: Record<string, LottieCompositionSourceBinding> = {};
  const compositionsByName = new Map<string, ExpressionCompositionSource>();

  if (name != null && name !== '') {
    compositionsByName.set(name, {
      name,
      width,
      height,
      frameRate,
      inPoint: ip,
      outPoint: op,
      layers: layers as unknown as readonly Record<string, unknown>[],
    });
  }
  for (const asset of precompAssets) {
    const precompSource: ExpressionCompositionSource = {
      ...(typeof asset.nm === 'string' && asset.nm !== '' && { name: asset.nm }),
      width: resolvePositiveDimension(asset.w, width),
      height: resolvePositiveDimension(asset.h, height),
      frameRate,
      inPoint: 0,
      outPoint: resolvePrecompOutPoint(asset.layers, ip, op),
      layers: asset.layers as unknown as readonly Record<string, unknown>[],
    };

    if (typeof asset.nm === 'string' && asset.nm !== '' && !compositionsByName.has(asset.nm)) {
      compositionsByName.set(asset.nm, precompSource);
    }
    if (!compositionsByName.has(String(asset.id))) {
      compositionsByName.set(String(asset.id), precompSource);
    }
  }

  // Layer parsing resolves graph references before individual layers are lowered to IR.
  const convertCompositionLayers = (
    compositionLayers: LottieLayer[],
    compositionInPoint: number,
    compositionOutPoint: number,
    compositionWidth: number,
    compositionHeight: number,
    sourceMeta: {
      sourceKind: 'root' | 'precomp';
      sourceAssetId?: string;
      sourceName?: string;
      sourceWidth?: number;
      sourceHeight?: number;
      irCompositionId?: string;
      forbiddenPrecompAssetIds?: ReadonlySet<string>;
    },
  ): IRLayer[] => {
    const evaluatedExpressions = evaluateLottieCompositionExpressions({
      layers: compositionLayers,
      frameRate,
      width: compositionWidth,
      height: compositionHeight,
      inPoint: compositionInPoint,
      outPoint: compositionOutPoint,
      name: sourceMeta.sourceName,
      compositionsByName,
    });
    const parsed = parseLottieLayerStack({
      layers: compositionLayers,
      evaluatedLayers: evaluatedExpressions.layers,
      assetById,
      fonts,
      inPoint: compositionInPoint,
      outPoint: compositionOutPoint,
      forbiddenPrecompAssetIds: sourceMeta.forbiddenPrecompAssetIds,
    });
    const convertedLayers: IRLayer[] = [];
    const helperIdsByChildLayerId = new Map<string, string[]>();

    diagnostics.push(...evaluatedExpressions.diagnostics, ...parsed.diagnostics);
    for (const context of parsed.contexts) {
      const sourceRecord = context.sourceLayer as unknown as Record<string, unknown>;
      const refId = 'refId' in context.sourceLayer ? context.sourceLayer.refId : undefined;
      const precompCompositionId = context.sourceLayer.ty === 0 && typeof refId === 'string' && refId !== ''
        ? resolveOrAllocatePrecompVariant(
            refId,
            sourceRecord['w'],
            sourceRecord['h'],
            compositionWidth,
            compositionHeight,
          )
        : undefined;
      let parentLayerId = context.parentLayerId;
      const helperIds: string[] = [];

      // Private null layers retain ancestor transforms independently of visible
      // content lifetimes and preserve source-order multiplication for duplicate indices.
      for (const parent of context.parentTransformLayers?.toReversed() ?? []) {
        const transform = convertLottieTransform(parent);
        const id = createId();

        delete transform.opacity;
        convertedLayers.push({
          id,
          type: 'null',
          time: { inFrame: compositionInPoint, outFrame: compositionOutPoint },
          visible: true,
          transform,
          ...(parentLayerId != null && { parentId: parentLayerId }),
        });
        helperIds.push(id);
        parentLayerId = id;
      }
      if (helperIds.length > 0) {
        helperIdsByChildLayerId.set(context.layerId, helperIds);
      }
      const converted = convertLottieLayer({
        layer: context.sourceLayer,
        asset: context.asset,
        id: context.layerId,
        parentLayerId,
        matte: context.matte,
        compositionRange: {
          inPoint: compositionInPoint,
          outPoint: compositionOutPoint,
          width: compositionWidth,
          height: compositionHeight,
        },
        precompCompositionId,
        fontAssetIdByName: fontRegistry.assetIdByFontName,
        fonts,
        chars: json.chars,
      });

      diagnostics.push(...converted.diagnostics);
      convertedLayers.push(converted.layer);
    }

    if (sourceMeta.irCompositionId != null) {
      compositionBindings[sourceMeta.irCompositionId] = buildCompositionSourceBinding({
        sourceKind: sourceMeta.sourceKind,
        sourceAssetId: sourceMeta.sourceAssetId,
        sourceName: sourceMeta.sourceName,
        sourceWidth: sourceMeta.sourceWidth,
        sourceHeight: sourceMeta.sourceHeight,
        contexts: parsed.contexts,
        unmappedLayers: parsed.unmappedLayers,
        helperIdsByChildLayerId,
      });
    }

    return convertedLayers;
  };

  const rootLayers = convertCompositionLayers(layers, ip, op, width, height, {
    sourceKind: 'root',
    sourceName: name,
    irCompositionId: rootCompositionId,
  });
  const compositions: IRComposition[] = [
    buildIRCompositionFromIRLayers(rootLayers, {
      id: rootCompositionId,
      name,
      width,
      height,
      frameRate,
      inPoint: ip,
      outPoint: op,
    }),
  ];

  const emitPrecompVariantComposition = (
    asset: LottiePrecompAsset,
    compositionId: string,
    compositionWidth: number,
    compositionHeight: number,
  ): void => {
    const assetLayers = asset.layers;
    const sourceAssetId = String(asset.id);
    const inPoint = 0;
    const outPoint = resolvePrecompOutPoint(assetLayers, ip, op);
    const sourceName = typeof asset.nm === 'string' && asset.nm !== '' ? asset.nm : undefined;
    const authoredAssetWidth = resolvePositiveDimension(asset.w, 0);
    const authoredAssetHeight = resolvePositiveDimension(asset.h, 0);
    const childLayers = convertCompositionLayers(
      assetLayers,
      inPoint,
      outPoint,
      compositionWidth,
      compositionHeight,
      {
        sourceKind: 'precomp',
        sourceAssetId,
        sourceName,
        ...(authoredAssetWidth > 0 && { sourceWidth: authoredAssetWidth }),
        ...(authoredAssetHeight > 0 && { sourceHeight: authoredAssetHeight }),
        irCompositionId: compositionId,
        forbiddenPrecompAssetIds: forbiddenBackEdgesByPrecompId.get(sourceAssetId),
      },
    );

    compositions.push(buildIRCompositionFromIRLayers(childLayers, {
      id: compositionId,
      name: sourceName ?? sourceAssetId,
      width: compositionWidth,
      height: compositionHeight,
      frameRate,
      inPoint,
      outPoint,
    }));
  };

  for (let queueIndex = 0; queueIndex < pendingPrecompQueue.length; queueIndex++) {
    const pending = pendingPrecompQueue[queueIndex];

    emitPrecompVariantComposition(pending.asset, pending.irCompositionId, pending.width, pending.height);
  }

  for (const asset of precompAssets) {
    const sourceAssetId = String(asset.id);

    if (emittedPrecompAssetIds.has(sourceAssetId)) {
      continue;
    }
    emittedPrecompAssetIds.add(sourceAssetId);
    emitPrecompVariantComposition(
      asset,
      createId(),
      resolvePositiveDimension(asset.w, width),
      resolvePositiveDimension(asset.h, height),
    );
  }

  // Drain any nested precomps discovered inside initially unreferenced precomposition assets.
  for (let queueIndex = compositions.length - 1; queueIndex < pendingPrecompQueue.length; queueIndex++) {
    const pending = pendingPrecompQueue[queueIndex];

    if (pending != null && !compositions.some(comp => comp.id === pending.irCompositionId)) {
      emitPrecompVariantComposition(pending.asset, pending.irCompositionId, pending.width, pending.height);
    }
  }

  const referencedImageAssets = collectReferencedImageAssets(layers, precompAssets, assetById);
  const convertedImageAssets = convertLottieImageAssets(referencedImageAssets, options?.resolveResourceUrl);
  const convertedImageAssetIdSet = new Set(convertedImageAssets.map(asset => asset.id));
  const mappedLottieAssetIds = collectMappedLottieAssetIds(convertedImageAssetIdSet, precompAssets);
  const sourceDocument = extractLottieDocumentPreservedData(json, mappedLottieAssetIds);
  const scene: LottieToIRResult['scene'] = {
    format: 'animation-ir',
    schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
    entryCompositionId: rootCompositionId,
    compositions,
    assets: [
      ...convertedImageAssets,
      ...fontRegistry.assets,
    ],
  };

  const preservedData: LottieToIRPreservedData = {
    version: LOTTIE_PRESERVED_DATA_VERSION,
    baselineScene: normalizeJSONValue(scene),
    ...(sourceDocument != null && { sourceDocument }),
    assetBindings: buildLottieAssetBindings(
      referencedImageAssets,
      convertedImageAssetIdSet,
      fontRegistry.assetIdByFontName,
      fonts,
    ),
    compositionBindings,
  };

  return {
    scene,
    preservedData,
    diagnostics,
  };
}

function resolvePositiveDimension(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function collectCyclicPrecompBackEdges(
  precompAssets: readonly LottiePrecompAsset[],
): Map<string, Set<string>> {
  const precompById = new Map(precompAssets.map(asset => [String(asset.id), asset] as const));
  const backEdges = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const activeStack = new Set<string>();

  const visit = (assetId: string): void => {
    visited.add(assetId);
    activeStack.add(assetId);
    const asset = precompById.get(assetId);

    for (const layer of asset?.layers ?? []) {
      if (layer.ty !== 0 || typeof layer.refId !== 'string' || !precompById.has(layer.refId)) {
        continue;
      }
      if (activeStack.has(layer.refId)) {
        let set = backEdges.get(assetId);

        if (set == null) {
          set = new Set<string>();
          backEdges.set(assetId, set);
        }
        set.add(layer.refId);
      } else if (!visited.has(layer.refId)) {
        visit(layer.refId);
      }
    }
    activeStack.delete(assetId);
  };

  for (const asset of precompAssets) {
    const id = String(asset.id);

    if (!visited.has(id)) {
      visit(id);
    }
  }

  return backEdges;
}

function isPrecompAsset(asset: LottieAsset): asset is LottiePrecompAsset {
  return 'layers' in asset && Array.isArray(asset.layers);
}

function collectReferencedImageAssets(
  rootLayers: LottieLayer[],
  precompAssets: LottiePrecompAsset[],
  assetById: ReadonlyMap<string, LottieAsset>,
): LottieImageAsset[] {
  const imageAssetIds = new Set<string>();

  for (const layers of [rootLayers, ...precompAssets.map(asset => asset.layers)]) {
    for (const layer of layers) {
      if (layer.ty === 2 && layer.refId !== '') {
        imageAssetIds.add(layer.refId);
      }
    }
  }

  return Array.from(imageAssetIds).flatMap(assetId => {
    const asset = assetById.get(assetId);

    return asset != null && 'p' in asset && typeof asset.p === 'string' && asset.p !== ''
      ? [asset as LottieImageAsset]
      : [];
  });
}

/** Derives an asset timeline because Lottie precomposition assets do not declare their own `ip` and `op`. */
function resolvePrecompOutPoint(layers: LottieLayer[], fallbackIn: number, fallbackOut: number): number {
  const outPoints = layers.map(layer => layer.op).filter(value => Number.isFinite(value));
  const fallbackDuration = fallbackOut - fallbackIn;
  const outPoint = outPoints.length > 0 ? Math.max(...outPoints) : fallbackDuration;

  return outPoint > 0 ? outPoint : Math.max(1, fallbackDuration);
}
