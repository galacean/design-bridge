import { IRMatteMode } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type {
  LottieAsset, LottieFont, LottieImageAsset, LottieLayer,
  LottiePrecompAsset, LottieVisualLayer,
} from '../../conversion';
import { isIRId } from '@galacean/animation-ir/validator';
import { parseHexColorToIR } from '../../common/color';
import { createLottieDiagnostic } from '../../common/conversion-diagnostic';
import { createId } from '../../common/id';
import { isRecord } from '../../common/json-normalization';
import { normalizeSeparatedPosition, toFiniteNumber } from './parse-lottie-property';
import { parseAllLottieTextDocuments } from './parse-lottie-text-document';

/** Source layer with the IR identity and graph references resolved for conversion. */
export interface ParsedLottieLayerContext {
  rawSourceLayer: LottieVisualLayer;
  sourceLayer: LottieVisualLayer;
  sourceStackIndex: number;
  asset?: LottieImageAsset | LottiePrecompAsset;
  layerId: string;
  parentLayerId?: string;
  parentTransformLayers?: LottieVisualLayer[];
  matte?: {
    sourceLayerId: string;
    mode: IRMatteMode;
    inverted?: boolean;
  };
}

export interface UnmappedLottieLayerSlot {
  sourceStackIndex: number;
  rawLayer: Record<string, unknown>;
}

interface ParseLottieLayerStackOptions {
  layers: LottieLayer[];
  evaluatedLayers?: readonly LottieLayer[];
  assetById: ReadonlyMap<string, LottieAsset>;
  fonts: LottieFont[];
  inPoint: number;
  outPoint: number;
  forbiddenPrecompAssetIds?: ReadonlySet<string>;
}

interface ParseLottieLayerStackResult {
  contexts: ParsedLottieLayerContext[];
  unmappedLayers: UnmappedLottieLayerSlot[];
  diagnostics: ConversionDiagnostic[];
}

function recordInvalidStretchRatio(layer: LottieVisualLayer, diagnostics: ConversionDiagnostic[]): void {
  const rawStretchRatio = (layer as unknown as Record<string, unknown>)['sr'];

  if (rawStretchRatio == null) {
    return;
  }
  if (typeof rawStretchRatio === 'number' && Number.isFinite(rawStretchRatio) && rawStretchRatio > 0) {
    return;
  }

  diagnostics.push(createLottieDiagnostic({
    code: 'invalid-stretch-ratio',
    message: `Layer '${layer['nm']}' has an invalid time stretch sr (${String(rawStretchRatio)}); using 1 instead.`,
    layerInd: layer['ind'],
  }));
}

function isSupportedVisualLayer(layer: LottieLayer): layer is LottieVisualLayer {
  return [0, 1, 2, 3, 4, 5].includes(layer.ty);
}

function isPrecompAsset(asset: LottieAsset | undefined): asset is LottiePrecompAsset {
  return asset != null && 'layers' in asset && Array.isArray(asset.layers);
}

function isImageAsset(asset: LottieAsset | undefined): asset is LottieImageAsset {
  return asset != null && 'p' in asset && typeof asset.p === 'string' && asset.p !== '';
}

function wouldCreateMatteCycle(
  sourceContext: ParsedLottieLayerContext,
  targetContext: ParsedLottieLayerContext,
  contextById: ReadonlyMap<string, ParsedLottieLayerContext>,
): boolean {
  let cursor: ParsedLottieLayerContext | undefined = sourceContext;
  const visited = new Set<string>();

  while (cursor != null) {
    if (cursor.layerId === targetContext.layerId) {
      return true;
    }
    if (visited.has(cursor.layerId)) {
      return true;
    }
    visited.add(cursor.layerId);
    const nextSourceId: string | undefined = cursor.matte?.sourceLayerId;

    cursor = nextSourceId != null ? contextById.get(nextSourceId) : undefined;
  }

  return false;
}

function resolveLayerMattes(
  layers: LottieLayer[],
  contextByStackIndex: ReadonlyMap<number, ParsedLottieLayerContext>,
  contextByLayerIndex: ReadonlyMap<number, ParsedLottieLayerContext>,
  diagnostics: ConversionDiagnostic[],
): void {
  const contextById = new Map<string, ParsedLottieLayerContext>();

  for (const ctx of contextByStackIndex.values()) {
    contextById.set(ctx.layerId, ctx);
  }

  for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
    const layer = layers[layerIndex];
    const layerRecord = layer as unknown as Record<string, unknown>;
    const matteType = layerRecord['tt'];

    if (matteType == null || matteType === 0) {
      continue;
    }
    const targetContext = contextByStackIndex.get(layerIndex);
    const explicitSourceInd = layerRecord['tp'];
    const sourceContext = typeof explicitSourceInd === 'number'
      ? contextByLayerIndex.get(explicitSourceInd)
      : layerIndex > 0
        ? contextByStackIndex.get(layerIndex - 1)
        : undefined;
    const mode = matteType === 1 || matteType === 2
      ? IRMatteMode.Alpha
      : matteType === 3 || matteType === 4
        ? IRMatteMode.Luminance
        : undefined;

    if (
      targetContext == null ||
      sourceContext == null ||
      mode == null ||
      wouldCreateMatteCycle(sourceContext, targetContext, contextById)
    ) {
      diagnostics.push(createLottieDiagnostic({
        code: 'unsupported-track-matte',
        message:
          `Layer '${layer['nm']}' has a track matte (tt=${String(matteType)}) without a valid non-cyclic source layer.`,
        layerInd: layer['ind'],
      }));
      continue;
    }

    targetContext.matte = {
      sourceLayerId: sourceContext.layerId,
      mode,
      ...((matteType === 2 || matteType === 4) && { inverted: true }),
    };
  }
}

/**
 * Resolves one Composition's asset, parent, and matte references before layer conversion.
 *
 * Supported layers are returned in IR back-to-front painter order after every reference is known.
 */
export function parseLottieLayerStack({
  layers,
  evaluatedLayers,
  assetById,
  fonts,
  inPoint,
  outPoint,
  forbiddenPrecompAssetIds,
}: ParseLottieLayerStackOptions): ParseLottieLayerStackResult {
  const contexts: ParsedLottieLayerContext[] = [];
  const unmappedLayers: UnmappedLottieLayerSlot[] = [];
  const contextByStackIndex = new Map<number, ParsedLottieLayerContext>();
  const contextByLayerIndex = new Map<number, ParsedLottieLayerContext>();
  const diagnostics: ConversionDiagnostic[] = [];
  const appendParsedLayer = (context: Omit<ParsedLottieLayerContext, 'layerId'>): void => {
    const parsedContext: ParsedLottieLayerContext = {
      ...context,
      layerId: createId(),
    };

    contexts.push(parsedContext);
    contextByStackIndex.set(context.sourceStackIndex, parsedContext);
    if (typeof context.sourceLayer['ind'] === 'number') {
      contextByLayerIndex.set(context.sourceLayer['ind'], parsedContext);
    }
  };

  // Lottie lists topmost layers first; IR uses back-to-front painter order.
  for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex--) {
    const layer = layers[layerIndex];
    const evalLayer = evaluatedLayers?.[layerIndex] ?? layer;
    const layerRecord = layer as unknown as Record<string, unknown>;
    const refId = layerRecord['refId'];
    const asset = refId != null ? assetById.get(String(refId)) : undefined;

    if (!isSupportedVisualLayer(layer) || !isSupportedVisualLayer(evalLayer)) {
      unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
      diagnostics.push(createLottieDiagnostic({
        code: 'unsupported-layer-type',
        message: `Layer '${layer['nm']}' has an unsupported type (${String(layer['ty'])}).`,
        layerInd: layer['ind'],
      }));

      continue;
    }

    const normalizedPosition = normalizeSeparatedPosition(evalLayer);
    const layerForTransform = normalizedPosition.layer;

    if (normalizedPosition.approximated) {
      diagnostics.push(createLottieDiagnostic({
        code: 'separated-position-fallback',
        message:
          `Layer '${layer['nm']}' has separated position axes with incompatible animation timing; ` +
          'the axes were merged by sampling their combined keyframe times.',
        layerInd: layer['ind'],
      }));
    }

    const precompAsset = layer.ty === 0 && isPrecompAsset(asset) ? asset : undefined;
    const imageAsset = layer.ty === 2 && isImageAsset(asset) ? asset : undefined;

    if (layer.ty === 0) {
      if (precompAsset != null && forbiddenPrecompAssetIds?.has(String(precompAsset.id)) === true) {
        unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
        diagnostics.push(createLottieDiagnostic({
          code: 'cyclic-precomp-broken',
          message:
            `Precomposition layer '${layer['nm']}' creates a cyclic reference to '${String(precompAsset.id)}'; ` +
            'the cycle edge was ignored.',
          layerInd: layer['ind'],
        }));
      } else if (precompAsset != null) {
        recordInvalidStretchRatio(layer, diagnostics);
        appendParsedLayer({
          rawSourceLayer: layer,
          sourceLayer: layerForTransform,
          sourceStackIndex: layerIndex,
          asset: precompAsset,
        });
      } else {
        unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
        diagnostics.push(createLottieDiagnostic({
          code: 'unsupported-layer-type',
          message:
            `Precomposition layer '${layer['nm']}' references missing asset '${String(layer['refId'])}'; ` +
            'the layer was ignored.',
          layerInd: layer['ind'],
          featureKinds: ['missing-precomp-asset'],
        }));
      }
    } else if (layer.ty === 1) {
      const solidColor = parseHexColorToIR(layerRecord['sc']);
      const sw = toFiniteNumber(layerRecord['sw'], 0);
      const sh = toFiniteNumber(layerRecord['sh'], 0);

      if (solidColor != null && sw > 0 && sh > 0) {
        appendParsedLayer({
          rawSourceLayer: layer,
          sourceLayer: layerForTransform,
          sourceStackIndex: layerIndex,
        });
      } else {
        unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
        diagnostics.push(createLottieDiagnostic({
          code: 'invalid-solid-layer',
          message:
            `Solid layer '${layer['nm']}' has invalid color (${String(layerRecord['sc'])}) or dimensions ` +
            `(${String(layerRecord['sw'])}x${String(layerRecord['sh'])}); the layer was ignored.`,
          layerInd: layer['ind'],
        }));
      }
    } else if (layer.ty === 2) {
      if (imageAsset != null && isIRId(imageAsset.id)) {
        appendParsedLayer({
          rawSourceLayer: layer,
          sourceLayer: layerForTransform,
          sourceStackIndex: layerIndex,
          asset: imageAsset,
        });
      } else {
        unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
        diagnostics.push(createLottieDiagnostic({
          code: 'missing-image-asset',
          message:
            `Image layer '${layer['nm']}' references missing asset '${String(layer['refId'])}'; ` +
            'the layer was ignored.',
          layerInd: layer['ind'],
          featureKinds: ['missing-image-asset'],
        }));
      }
    } else if (layer.ty === 5) {
      const textDocuments = parseAllLottieTextDocuments(layerForTransform);
      const firstDoc = textDocuments[0];

      if (firstDoc != null && typeof firstDoc['t'] === 'string') {
        const checkedFontNames = new Set<string>();

        for (const doc of textDocuments) {
          const fontName = doc['f'];
          const fontKey = String(fontName);

          if (checkedFontNames.has(fontKey)) {
            continue;
          }
          checkedFontNames.add(fontKey);
          const fontInfo = typeof fontName === 'string' ? fonts.find(item => item.fName === fontName) : undefined;

          if (fontInfo === undefined) {
            diagnostics.push(createLottieDiagnostic({
              code: 'missing-font',
              message: `Text layer '${layer['nm']}' references font '${fontKey}' which is not in the fonts list`,
              layerInd: layer['ind'],
            }));
          }
        }
        appendParsedLayer({
          rawSourceLayer: layer,
          sourceLayer: layerForTransform,
          sourceStackIndex: layerIndex,
        });
      } else {
        unmappedLayers.push({ sourceStackIndex: layerIndex, rawLayer: layerRecord });
        diagnostics.push(createLottieDiagnostic({
          code: 'missing-text-data',
          message: `Text layer '${layer['nm']}' has no text data`,
          layerInd: layer['ind'],
        }));
      }
    } else {
      appendParsedLayer({
        rawSourceLayer: layer,
        sourceLayer: layerForTransform,
        sourceStackIndex: layerIndex,
      });
    }
  }

  type ParentGraphNode =
    | {
        kind: 'converted';
        id: string;
        sourceStackIndex: number;
        context: ParsedLottieLayerContext;
        transformLayer: LottieVisualLayer;
      }
    | {
        kind: 'unmapped';
        id: string;
        sourceStackIndex: number;
        transformLayer: LottieVisualLayer;
      };

  const unmappedByStackIndex = new Map<number, Record<string, unknown>>();

  for (const unmapped of unmappedLayers) {
    unmappedByStackIndex.set(unmapped.sourceStackIndex, unmapped.rawLayer);
  }

  const nodesByIndex = new Map<number, ParentGraphNode[]>();
  const convertedNodeById = new Map<string, Extract<ParentGraphNode, { kind: 'converted' }>>();
  const allNodes: ParentGraphNode[] = [];

  for (let stackIdx = 0; stackIdx < layers.length; stackIdx++) {
    const convertedCtx = contextByStackIndex.get(stackIdx);

    if (convertedCtx != null) {
      const node: Extract<ParentGraphNode, { kind: 'converted' }> = {
        kind: 'converted',
        id: convertedCtx.layerId,
        sourceStackIndex: stackIdx,
        context: convertedCtx,
        transformLayer: convertedCtx.sourceLayer,
      };

      convertedNodeById.set(convertedCtx.layerId, node);
      allNodes.push(node);
      if (typeof convertedCtx.sourceLayer.ind === 'number') {
        const list = nodesByIndex.get(convertedCtx.sourceLayer.ind) ?? [];

        list.push(node);
        nodesByIndex.set(convertedCtx.sourceLayer.ind, list);
      }
      continue;
    }

    const unmappedRaw = unmappedByStackIndex.get(stackIdx);
    const unmappedEval = (evaluatedLayers?.[stackIdx] as unknown as Record<string, unknown> | undefined) ?? unmappedRaw;

    if (unmappedEval != null && typeof unmappedEval['ind'] === 'number' && isRecord(unmappedEval['ks'])) {
      const normalized = normalizeSeparatedPosition(unmappedEval as unknown as LottieVisualLayer).layer;
      const node: ParentGraphNode = {
        kind: 'unmapped',
        id: `unmapped:${stackIdx}`,
        sourceStackIndex: stackIdx,
        transformLayer: normalized,
      };

      allNodes.push(node);
      const list = nodesByIndex.get(unmappedEval['ind']) ?? [];

      list.push(node);
      nodesByIndex.set(unmappedEval['ind'], list);
    }
  }

  for (const [index, matches] of nodesByIndex) {
    if (matches.filter(m => m.kind === 'converted').length > 1) {
      diagnostics.push(createLottieDiagnostic({
        code: 'duplicate-layer-index',
        message: `Layer index ${index} is duplicated; parent transforms follow lottie-web's source-order hierarchy.`,
        layerInd: index,
      }));
    }
  }

  const visitStateById = new Map<string, 1 | 2>();
  const brokenParentNodeIds = new Set<string>();
  const markCyclicParentEdges = (node: ParentGraphNode): void => {
    visitStateById.set(node.id, 1);
    const parentIndex = node.transformLayer.parent;
    const matches = typeof parentIndex === 'number' ? nodesByIndex.get(parentIndex) ?? [] : [];

    for (const parent of matches) {
      const parentState = visitStateById.get(parent.id);

      if (parentState === 1) {
        if (!brokenParentNodeIds.has(node.id)) {
          brokenParentNodeIds.add(node.id);
          diagnostics.push(createLottieDiagnostic({
            code: 'cyclic-parent-broken',
            message:
              `Layer '${node.transformLayer['nm']}' has a cyclic parent reference (${String(parentIndex)}); ` +
              'the cycle edge was broken.',
            layerInd: node.transformLayer['ind'],
          }));
        }
      } else if (parentState == null) {
        markCyclicParentEdges(parent);
      }
    }
    visitStateById.set(node.id, 2);
  };

  for (const node of allNodes) {
    if (!visitStateById.has(node.id)) {
      markCyclicParentEdges(node);
    }
  }

  const collectParents = (
    node: ParentGraphNode,
    ancestors: Set<string>,
  ): { parents: ParentGraphNode[]; ambiguous: boolean } => {
    if (brokenParentNodeIds.has(node.id)) {
      return { parents: [], ambiguous: false };
    }
    const parentIndex = node.transformLayer.parent;
    const matches = typeof parentIndex === 'number' ? nodesByIndex.get(parentIndex) ?? [] : [];
    const parents: ParentGraphNode[] = [];
    let ambiguous = matches.length > 1;

    ancestors.add(node.id);
    for (const parent of matches) {
      if (ancestors.has(parent.id)) {
        continue;
      }
      const inherited = collectParents(parent, ancestors);

      parents.push(parent, ...inherited.parents);
      ambiguous ||= inherited.ambiguous;
    }
    ancestors.delete(node.id);

    return { parents, ambiguous };
  };

  for (const context of contexts) {
    const startNode = convertedNodeById.get(context.layerId);

    if (startNode == null) {
      continue;
    }
    const { parents, ambiguous } = collectParents(startNode, new Set());
    const hasUnmappedAncestor = parents.some(parent => parent.kind === 'unmapped');
    const childIn = Math.max(inPoint, toFiniteNumber(context.sourceLayer.ip, 0));
    const childOut = Math.min(outPoint, toFiniteNumber(context.sourceLayer.op, 0));
    // Lottie evaluates ancestor transforms even when their own content is inactive or degraded.
    const needsIndependentLifetime = childOut > childIn && parents.some(parent =>
      childIn < toFiniteNumber(parent.transformLayer.ip, 0) || childOut > toFiniteNumber(parent.transformLayer.op, 0));

    if (ambiguous || hasUnmappedAncestor || needsIndependentLifetime) {
      context.parentTransformLayers = parents.map(parent => parent.transformLayer);
    } else if (parents[0]?.kind === 'converted') {
      context.parentLayerId = parents[0].context.layerId;
    }
  }

  resolveLayerMattes(layers, contextByStackIndex, contextByLayerIndex, diagnostics);

  return { contexts, unmappedLayers, diagnostics };
}
