import type {
  LottieAsset, LottieFont, LottieImageAsset, LottieJSON, LottieVisualLayer,
} from '../conversion';
import { isRecord, normalizeJSONValue } from '../common/json-normalization';
import type {
  LottieAssetPreservedData,
  LottieCompositionSourceBinding,
  LottieDocumentPreservedData,
  LottieFontAssetPreservedData,
  LottieImageAssetPreservedData,
  LottieLayerPreservedData,
  LottieLayerStackOrderEntry,
  LottieTransformPreservedData,
} from '../preserved-data';
import { hasDivergentLottieMultiAxisEasing } from './parser/parse-lottie-multi-axis-keyframes';
import type { ParsedLottieLayerContext, UnmappedLottieLayerSlot } from './parser/parse-lottie-layer-stack';

const HANDLED_LAYER_KEYS = new Set([
  'ty', 'nm', 'ind', 'parent', 'ip', 'op', 'st', 'sr', 'ks', 'bm', 'hd',
  'ddd', 'ao', 'td', 'tt', 'tp', 'tm', 'ef', 'sy', 'hasMask', 'masksProperties',
  'refId', 'shapes', 't', 'sc', 'sw', 'sh', 'w', 'h',
]);

const HANDLED_IMAGE_ASSET_KEYS = new Set(['id', 'nm', 'u', 'p', 'e', 'w', 'h', 'pr', 'sid', 't']);
const HANDLED_FONT_KEYS = new Set(['fName', 'fFamily', 'fStyle', 'fWeight', 'fPath', 'fClass', 'ascent', 'origin']);

/** Extracts root Lottie document metadata and unmapped asset entries. */
export function extractLottieDocumentPreservedData(
  json: LottieJSON,
  mappedAssetIds: ReadonlySet<string>,
): LottieDocumentPreservedData | undefined {
  const record = json as unknown as Record<string, unknown>;
  const unmappedAssets = (json.assets ?? [])
    .filter(asset => !mappedAssetIds.has(String(asset.id)))
    .map(asset => normalizeJSONValue(asset as unknown as Record<string, unknown>));

  const documentData: LottieDocumentPreservedData = {
    ...(typeof json.v === 'string' && { v: json.v }),
    ...((json.ddd === 0 || json.ddd === 1) && { ddd: json.ddd }),
    ...(isRecord(record['meta']) && { meta: normalizeJSONValue(record['meta']) }),
    ...(isRecord(record['metadata']) && { metadata: normalizeJSONValue(record['metadata']) }),
    ...(Array.isArray(record['markers']) && {
      markers: normalizeJSONValue(record['markers'] as Record<string, unknown>[]),
    }),
    ...(isRecord(record['mb']) && { mb: normalizeJSONValue(record['mb']) }),
    ...(isRecord(record['slots']) && { slots: normalizeJSONValue(record['slots']) }),
    ...(Array.isArray(record['chars']) && {
      chars: normalizeJSONValue(record['chars'] as Record<string, unknown>[]),
    }),
    ...(Array.isArray(record['comps']) && {
      comps: normalizeJSONValue(record['comps'] as Record<string, unknown>[]),
    }),
    ...(unmappedAssets.length > 0 && { unmappedAssets }),
  };

  return Object.keys(documentData).length > 0 ? documentData : undefined;
}

/** Extracts original Lottie Image Asset fields for lossless round-trip restoration. */
export function extractImageAssetPreservedData(asset: LottieImageAsset): LottieImageAssetPreservedData {
  const record = asset as unknown as Record<string, unknown>;
  const extraFields = pickRemainingFields(record, HANDLED_IMAGE_ASSET_KEYS);

  return {
    assetType: 'image',
    sourceAssetId: asset.id,
    ...(typeof asset.nm === 'string' && { nm: asset.nm }),
    ...(typeof asset.u === 'string' && { u: asset.u }),
    p: asset.p,
    ...((asset.e === 0 || asset.e === 1) && { e: asset.e }),
    ...(typeof asset.w === 'number' && Number.isFinite(asset.w) && { w: asset.w }),
    ...(typeof asset.h === 'number' && Number.isFinite(asset.h) && { h: asset.h }),
    ...(typeof record['pr'] === 'string' && { pr: record['pr'] }),
    ...(typeof asset.sid === 'string' && { sid: asset.sid }),
    ...(asset.t === 'seq' && { t: 'seq' }),
    ...(extraFields != null && { extraFields }),
  };
}

/** Extracts original Lottie Font descriptor fields for lossless round-trip restoration. */
export function extractFontAssetPreservedData(
  fontName: string,
  fontInfo: LottieFont | undefined,
): LottieFontAssetPreservedData {
  const record = (fontInfo ?? {}) as unknown as Record<string, unknown>;
  const extraFields = fontInfo != null ? pickRemainingFields(record, HANDLED_FONT_KEYS) : undefined;

  const resolvedFontName = typeof fontInfo?.fName === 'string' && fontInfo.fName !== ''
    ? fontInfo.fName
    : fontName !== ''
      ? fontName
      : 'sans-serif';

  return {
    assetType: 'font',
    fName: resolvedFontName,
    fFamily: typeof fontInfo?.fFamily === 'string' && fontInfo.fFamily !== '' ? fontInfo.fFamily : resolvedFontName,
    fStyle: typeof fontInfo?.fStyle === 'string' && fontInfo.fStyle !== '' ? fontInfo.fStyle : 'Regular',
    ...(typeof fontInfo?.fWeight === 'string' && { fWeight: fontInfo.fWeight }),
    ...(typeof fontInfo?.fPath === 'string' && { fPath: fontInfo.fPath }),
    ...(typeof fontInfo?.fClass === 'string' && { fClass: fontInfo.fClass }),
    ...(typeof fontInfo?.ascent === 'number' && Number.isFinite(fontInfo.ascent) && { ascent: fontInfo.ascent }),
    ...(typeof fontInfo?.origin === 'number' && Number.isFinite(fontInfo.origin) && { origin: fontInfo.origin }),
    ...(extraFields != null && { extraFields }),
  };
}

/** Collects Asset bindings for converted IR Image and Font Assets. */
export function buildLottieAssetBindings(
  imageAssets: LottieImageAsset[],
  convertedImageAssetIds: ReadonlySet<string>,
  fontAssetIdByName: ReadonlyMap<string, string>,
  fonts: LottieFont[],
): Record<string, LottieAssetPreservedData> {
  const assetBindings: Record<string, LottieAssetPreservedData> = {};

  for (const imageAsset of imageAssets) {
    if (convertedImageAssetIds.has(imageAsset.id)) {
      assetBindings[imageAsset.id] = extractImageAssetPreservedData(imageAsset);
    }
  }

  for (const [fontName, irAssetId] of fontAssetIdByName) {
    const fontInfo = fonts.find(item => item.fName === fontName);

    assetBindings[irAssetId] = extractFontAssetPreservedData(fontName, fontInfo);
  }

  return assetBindings;
}

/** Builds a Composition-level preserved binding from parsed layer contexts and helper nodes. */
export function buildCompositionSourceBinding(options: {
  sourceKind: 'root' | 'precomp';
  sourceAssetId?: string;
  sourceName?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  contexts: readonly ParsedLottieLayerContext[];
  unmappedLayers: readonly UnmappedLottieLayerSlot[];
  helperIdsByChildLayerId: ReadonlyMap<string, readonly string[]>;
}): LottieCompositionSourceBinding {
  const layerDataById: Record<string, LottieLayerPreservedData> = {};
  const orderedSlots: Array<{ stackIndex: number; entries: LottieLayerStackOrderEntry[] }> = [];
  const unmappedEntries: NonNullable<LottieCompositionSourceBinding['unmappedLayers']> = [];

  for (const context of options.contexts) {
    layerDataById[context.layerId] = extractLayerPreservedData(context.rawSourceLayer);
    const helperIds = options.helperIdsByChildLayerId.get(context.layerId) ?? [];

    for (const helperId of helperIds) {
      layerDataById[helperId] = {
        syntheticParentForLayerId: context.layerId,
      };
    }

    // In top-to-bottom order, converted visual layer precedes its lower-painter-order synthetic helpers.
    orderedSlots.push({
      stackIndex: context.sourceStackIndex,
      entries: [context.layerId, ...helperIds.toReversed()].map(layerId => ({ kind: 'layer', layerId })),
    });
  }

  for (const unmapped of options.unmappedLayers) {
    const slotKey = `unmapped:${unmapped.sourceStackIndex}`;

    unmappedEntries.push({
      slotKey,
      rawLayer: normalizeJSONValue(unmapped.rawLayer),
    });
    orderedSlots.push({
      stackIndex: unmapped.sourceStackIndex,
      entries: [{ kind: 'unmapped', slotKey }],
    });
  }

  orderedSlots.sort((left, right) => left.stackIndex - right.stackIndex);

  return {
    sourceKind: options.sourceKind,
    ...(options.sourceKind === 'precomp' && options.sourceAssetId != null && {
      sourceAssetId: options.sourceAssetId,
    }),
    ...(options.sourceName != null && { sourceName: options.sourceName }),
    ...(typeof options.sourceWidth === 'number' && Number.isFinite(options.sourceWidth) && options.sourceWidth > 0 && {
      sourceWidth: options.sourceWidth,
    }),
    ...(
      typeof options.sourceHeight === 'number' &&
      Number.isFinite(options.sourceHeight) &&
      options.sourceHeight > 0 && {
        sourceHeight: options.sourceHeight,
      }
    ),
    sourceLayerOrder: orderedSlots.flatMap(slot => slot.entries),
    ...(unmappedEntries.length > 0 && { unmappedLayers: unmappedEntries }),
    layerDataById,
  };
}

function extractLayerPreservedData(layer: LottieVisualLayer): LottieLayerPreservedData {
  const record = layer as unknown as Record<string, unknown>;
  const transform = extractTransformPreservedData(record['ks']);
  const extraFields = pickRemainingFields(record, HANDLED_LAYER_KEYS);
  const tt = record['tt'];
  const tp = record['tp'];

  return {
    ...(typeof layer.ind === 'number' && { sourceInd: layer.ind }),
    sourceLayerType: layer.ty,
    ...(typeof layer.parent === 'number' && { sourceParentInd: layer.parent }),
    ...(typeof layer.ao === 'number' && { ao: layer.ao }),
    ...((layer.ddd === 0 || layer.ddd === 1) && { ddd: layer.ddd }),
    ...(typeof layer.sr === 'number' && Number.isFinite(layer.sr) && { sr: layer.sr }),
    ...(typeof layer.st === 'number' && Number.isFinite(layer.st) && { st: layer.st }),
    ...(typeof layer.ip === 'number' && Number.isFinite(layer.ip) && { rawIp: layer.ip }),
    ...(typeof layer.op === 'number' && Number.isFinite(layer.op) && { rawOp: layer.op }),
    ...(typeof layer.bm === 'number' &&
      Number.isFinite(layer.bm) &&
      (!Number.isInteger(layer.bm) || layer.bm < 0 || layer.bm > 16) && { blendMode: layer.bm }),
    ...(layer.hd === true && { hd: true }),
    ...(typeof record['td'] === 'number' && { td: record['td'] }),
    ...(typeof tt === 'number' && tt !== 0 && {
      matte: {
        tt,
        ...(typeof tp === 'number' && { tp }),
      },
    }),
    ...(isRecord(record['tm']) && { timeRemap: normalizeJSONValue(record['tm']) }),
    ...(Array.isArray(record['ef']) && {
      effects: normalizeJSONValue(record['ef'] as Record<string, unknown>[]),
    }),
    ...(Array.isArray(record['sy']) && {
      layerStyles: normalizeJSONValue(record['sy'] as Record<string, unknown>[]),
    }),
    ...(transform != null && { transform }),
    ...(Array.isArray(record['masksProperties']) && {
      masksProperties: normalizeJSONValue(record['masksProperties'] as Record<string, unknown>[]),
    }),
    ...(layer.ty === 4 && Array.isArray(layer.shapes) && {
      shapes: normalizeJSONValue(layer.shapes as unknown as Record<string, unknown>[]),
    }),
    ...(layer.ty === 5 && isRecord(layer.t) && {
      textData: normalizeJSONValue(layer.t as unknown as Record<string, unknown>),
    }),
    ...(extraFields != null && { extraFields }),
  };
}

function shouldPreserveTransformChannel(channel: unknown, extraCondition = false): channel is Record<string, unknown> {
  if (!isRecord(channel)) {
    return false;
  }

  return extraCondition || typeof channel['x'] === 'string' || typeof channel['sid'] === 'string';
}

function extractTransformPreservedData(ksValue: unknown): LottieTransformPreservedData | undefined {
  if (!isRecord(ksValue)) {
    return undefined;
  }

  const anchor = ksValue['a'];
  const position = ksValue['p'];
  const scale = ksValue['s'];
  const rotation = ksValue['r'];
  const rotationX = ksValue['rx'];
  const rotationY = ksValue['ry'];
  const rotationZ = ksValue['rz'];
  const opacity = ksValue['o'];
  const skew = ksValue['sk'];
  const skewAxis = ksValue['sa'];

  const preserved: LottieTransformPreservedData = {
    ...(shouldPreserveTransformChannel(anchor, isRecord(anchor) && anchor['a'] === 1) && {
      anchor: normalizeJSONValue(anchor),
    }),
    ...(shouldPreserveTransformChannel(
      position,
      (isRecord(position) && position['s'] === true) || hasDivergentLottieMultiAxisEasing(position, 3),
    ) && {
      position: normalizeJSONValue(position),
    }),
    ...(shouldPreserveTransformChannel(scale, hasDivergentLottieMultiAxisEasing(scale, 3)) && {
      scale: normalizeJSONValue(scale),
    }),
    ...(shouldPreserveTransformChannel(rotation) && { rotation: normalizeJSONValue(rotation) }),
    ...(shouldPreserveTransformChannel(rotationX) && { rotationX: normalizeJSONValue(rotationX) }),
    ...(shouldPreserveTransformChannel(rotationY) && { rotationY: normalizeJSONValue(rotationY) }),
    ...(shouldPreserveTransformChannel(rotationZ) && { rotationZ: normalizeJSONValue(rotationZ) }),
    ...(shouldPreserveTransformChannel(opacity) && { opacity: normalizeJSONValue(opacity) }),
    ...(isRecord(skew) && { skew: normalizeJSONValue(skew) }),
    ...(isRecord(skewAxis) && { skewAxis: normalizeJSONValue(skewAxis) }),
  };

  return Object.keys(preserved).length > 0 ? preserved : undefined;
}

function pickRemainingFields(
  record: Record<string, unknown>,
  excludedKeys: ReadonlySet<string>,
): Record<string, unknown> | undefined {
  const remaining: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (!excludedKeys.has(key) && value !== undefined) {
      remaining[key] = normalizeJSONValue(value);
    }
  }

  return Object.keys(remaining).length > 0 ? remaining : undefined;
}

/** Collects IDs of Lottie assets represented by IR Image Assets or Precomp Compositions. */
export function collectMappedLottieAssetIds(
  convertedImageAssetIds: ReadonlySet<string>,
  precompAssets: readonly LottieAsset[],
): Set<string> {
  const mappedIds = new Set(convertedImageAssetIds);

  for (const asset of precompAssets) {
    if (typeof asset.id === 'string' && asset.id !== '') {
      mappedIds.add(asset.id);
    }
  }

  return mappedIds;
}
