import { IRAssetSourceKind, type IRImageAsset } from '@galacean/animation-ir';
import { getIRResourceSourceUrl } from '@galacean/animation-ir/adapter';
import { normalizeJSONValue } from '../../common/json-normalization';
import type { LottieImageAssetPreservedData, LottieToIRPreservedData } from '../../preserved-data';
import { roundLottieNumber } from '../converter/convert-ir-keyframe';
import type { LottieAssetPool, LottieImageAssetEntry } from '../types';

/** Creates an empty shared asset pool seeded with the Scene's Image Assets and reserved IDs. */
export function createLottieAssetPool(
  imageAssets: readonly IRImageAsset[],
  reservedAssetIds: Iterable<string>,
): LottieAssetPool {
  return {
    imageAssetByIRId: new Map(imageAssets.map(asset => [asset.id, asset] as const)),
    imageAssets: [],
    precompAssets: [],
    imageRefByKey: new Map(),
    usedAssetIds: new Set(reservedAssetIds),
  };
}

export function allocateUniqueAssetId(preferredId: string, usedIds: Set<string>): string {
  const baseId = preferredId.trim() !== '' ? preferredId : 'asset';

  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);

    return baseId;
  }

  let suffix = 2;

  while (usedIds.has(`${baseId}_${suffix}`)) {
    suffix++;
  }
  const uniqueId = `${baseId}_${suffix}`;

  usedIds.add(uniqueId);

  return uniqueId;
}

function resolvePreservedImageBinding(
  irAssetId: string,
  preservedData: LottieToIRPreservedData | undefined,
): LottieImageAssetPreservedData | undefined {
  const binding = preservedData?.assetBindings[irAssetId];

  return binding?.assetType === 'image' ? binding : undefined;
}

/**
 * Registers or reuses a Lottie `Asset.Image` for an `IRImageAsset` at the requested pixel dimensions.
 * Distinct display aspect ratios or sprite-sheet virtual dimensions receive separate asset entries so
 * `lottie-web` renders each instance without unintended aspect-ratio cropping.
 */
export function acquireLottieImageAssetRef(options: {
  irAssetId: string;
  width: number;
  height: number;
  preserveAspectRatio?: string;
  allowPreservedDimensions?: boolean;
  assetPool: LottieAssetPool;
  preservedData?: LottieToIRPreservedData;
}): { refId: string; width: number; height: number } {
  const { irAssetId, assetPool, preservedData } = options;
  const irAsset = assetPool.imageAssetByIRId.get(irAssetId);

  if (irAsset == null) {
    throw new TypeError(`[lottie-ir:ir2lottie] Missing IR Image Asset '${irAssetId}'.`);
  }

  const preserved = resolvePreservedImageBinding(irAssetId, preservedData);
  const resolvedWidth = options.allowPreservedDimensions === true && preserved?.w != null && preserved.w > 0
    ? preserved.w
    : roundLottieNumber(options.width);
  const resolvedHeight = options.allowPreservedDimensions === true && preserved?.h != null && preserved.h > 0
    ? preserved.h
    : roundLottieNumber(options.height);
  const pr = options.preserveAspectRatio ?? preserved?.pr;

  const cacheKey = `${irAssetId}|${resolvedWidth}|${resolvedHeight}|${pr ?? ''}`;
  const existingRefId = assetPool.imageRefByKey.get(cacheKey);

  if (existingRefId != null) {
    return { refId: existingRefId, width: resolvedWidth, height: resolvedHeight };
  }

  const preferredId = preserved?.sourceAssetId ?? irAssetId;
  const assetId = allocateUniqueAssetId(preferredId, assetPool.usedAssetIds);
  const fileLocation = buildLottieFileLocation(irAsset, preserved);

  const entry: LottieImageAssetEntry = {
    ...(preserved?.extraFields != null ? normalizeJSONValue(preserved.extraFields) : {}),
    id: assetId,
    ...(preserved?.nm != null && { nm: preserved.nm }),
    w: resolvedWidth,
    h: resolvedHeight,
    u: fileLocation.u,
    p: fileLocation.p,
    e: fileLocation.e,
    ...(pr != null && { pr }),
    ...(preserved?.sid != null && { sid: preserved.sid }),
    ...(preserved?.t != null && { t: preserved.t }),
  };

  assetPool.imageAssets.push(entry);
  assetPool.imageRefByKey.set(cacheKey, assetId);

  return { refId: assetId, width: resolvedWidth, height: resolvedHeight };
}

function buildLottieFileLocation(
  asset: IRImageAsset,
  preserved: LottieImageAssetPreservedData | undefined,
): { u: string; p: string; e: 0 | 1 } {
  if (preserved != null) {
    return {
      u: preserved.u ?? '',
      p: preserved.p,
      e: preserved.e ?? (preserved.p.startsWith('data:') ? 1 : 0),
    };
  }

  if (asset.source.kind === IRAssetSourceKind.Embedded) {
    return {
      u: '',
      p: getIRResourceSourceUrl(asset.source),
      e: 1,
    };
  }

  return {
    u: '',
    p: asset.source.url,
    e: 0,
  };
}
