import type { IRScene } from '@galacean/animation-ir';
import { isRecord } from './common/json-normalization';

export const LOTTIE_PRESERVED_DATA_VERSION = '1.0.0' as const;

/** Root Lottie document metadata outside normalized Animation IR. */
export interface LottieDocumentPreservedData {
  v?: string;
  ddd?: 0 | 1;
  meta?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  markers?: Record<string, unknown>[];
  mb?: Record<string, unknown>;
  slots?: Record<string, unknown>;
  chars?: Record<string, unknown>[];
  comps?: Record<string, unknown>[];
  unmappedAssets?: Record<string, unknown>[];
}

/** Source Lottie Image Asset fields retained for lossless round-trip export. */
export interface LottieImageAssetPreservedData {
  assetType: 'image';
  sourceAssetId: string;
  nm?: string;
  u?: string;
  p: string;
  e?: 0 | 1;
  w?: number;
  h?: number;
  pr?: string;
  sid?: string;
  t?: 'seq';
  extraFields?: Record<string, unknown>;
}

/** Source Lottie Font descriptor fields retained for lossless round-trip export. */
export interface LottieFontAssetPreservedData {
  assetType: 'font';
  fName: string;
  fFamily: string;
  fStyle: string;
  fWeight?: string;
  fPath?: string;
  fClass?: string;
  ascent?: number;
  origin?: number;
  extraFields?: Record<string, unknown>;
}

/** Asset-level Lottie metadata keyed by IR Asset ID. */
export type LottieAssetPreservedData = LottieImageAssetPreservedData | LottieFontAssetPreservedData;

/** Raw Lottie `ks` channel payloads retained when expressions, separated axes, or unsupported tracks exist. */
export interface LottieTransformPreservedData {
  anchor?: Record<string, unknown>;
  position?: Record<string, unknown>;
  scale?: Record<string, unknown>;
  rotation?: Record<string, unknown>;
  rotationX?: Record<string, unknown>;
  rotationY?: Record<string, unknown>;
  rotationZ?: Record<string, unknown>;
  opacity?: Record<string, unknown>;
  skew?: Record<string, unknown>;
  skewAxis?: Record<string, unknown>;
}

/** Lottie Layer payloads that normalized Animation IR or normalized Lottie export does not represent losslessly. */
export interface LottieLayerPreservedData {
  sourceInd?: number;
  sourceLayerType?: number;
  sourceParentInd?: number;
  /** Marks a private Null layer synthesized to preserve Lottie ancestor transform lifetimes. */
  syntheticParentForLayerId?: string;
  ao?: number;
  ddd?: 0 | 1;
  sr?: number;
  st?: number;
  rawIp?: number;
  rawOp?: number;
  blendMode?: number;
  hd?: true;
  td?: number;
  matte?: { tt: number; tp?: number };
  timeRemap?: Record<string, unknown>;
  effects?: Record<string, unknown>[];
  layerStyles?: Record<string, unknown>[];
  transform?: LottieTransformPreservedData;
  masksProperties?: Record<string, unknown>[];
  shapes?: Record<string, unknown>[];
  textData?: Record<string, unknown>;
  extraFields?: Record<string, unknown>;
}

/** Non-visual or unsupported Lottie layer retained in its original top-to-bottom stack slot. */
export interface LottieUnmappedLayerEntry {
  slotKey: string;
  rawLayer: Record<string, unknown>;
}

/** Discriminated entry in the top-to-bottom Lottie composition layer stack. */
export type LottieLayerStackOrderEntry =
  | { kind: 'layer'; layerId: string }
  | { kind: 'unmapped'; slotKey: string };

/** Composition-scoped Lottie preservation binding keyed by IR Composition ID. */
export interface LottieCompositionSourceBinding {
  /** Distinguishes the root Lottie Animation from Precomposition Asset bindings. */
  sourceKind: 'root' | 'precomp';
  /** Source Precomposition Asset ID; required when `sourceKind === 'precomp'`. */
  sourceAssetId?: string;
  sourceName?: string;
  /** Original Precomposition Asset canvas width when explicitly authored on the Lottie asset. */
  sourceWidth?: number;
  /** Original Precomposition Asset canvas height when explicitly authored on the Lottie asset. */
  sourceHeight?: number;
  /** Top-to-bottom Lottie layer stack order of converted IR Layers and `unmappedLayers` slots. */
  sourceLayerOrder: LottieLayerStackOrderEntry[];
  unmappedLayers?: LottieUnmappedLayerEntry[];
  /** IR Layer ID -> Lottie-owned Layer data. */
  layerDataById: Record<string, LottieLayerPreservedData>;
}

/**
 * Opaque Lottie-owned snapshot paired with the `IRScene` returned by `convertLottieToIR`.
 * Pass it unchanged to `convertIRToLottie` to retain data outside normalized IR while automatically
 * reconciling any fields edited on the `IRScene`.
 */
export interface LottieToIRPreservedData {
  version: typeof LOTTIE_PRESERVED_DATA_VERSION;
  readonly baselineScene: IRScene;
  sourceDocument?: LottieDocumentPreservedData;
  assetBindings: Record<string, LottieAssetPreservedData>;
  compositionBindings: Record<string, LottieCompositionSourceBinding>;
}

/** Rejects preserved data whose version, asset bindings, or composition bindings do not match the IR Scene. */
export function assertLottieToIRPreservedDataMatchesScene(
  scene: IRScene,
  preservedData: LottieToIRPreservedData,
): void {
  if (!isRecord(preservedData)) {
    throw new TypeError('[lottie-ir:preserved-data] preservedData must be an object.');
  }
  if (preservedData.version !== LOTTIE_PRESERVED_DATA_VERSION) {
    throw new TypeError(
      `[lottie-ir:preserved-data] Unsupported preserved data version '${String(preservedData.version)}'.`,
    );
  }
  if (!isRecord(preservedData.baselineScene)) {
    throw new TypeError('[lottie-ir:preserved-data] baselineScene must be an IRScene object.');
  }
  if (preservedData.sourceDocument !== undefined) {
    if (!isRecord(preservedData.sourceDocument)) {
      throw new TypeError('[lottie-ir:preserved-data] sourceDocument must be an object when present.');
    }
    const sourceDocRecord: Record<string, unknown> = preservedData.sourceDocument;

    for (const recordKey of ['meta', 'metadata', 'mb', 'slots']) {
      if (sourceDocRecord[recordKey] !== undefined && !isRecord(sourceDocRecord[recordKey])) {
        throw new TypeError(`[lottie-ir:preserved-data] sourceDocument.${recordKey} must be an object.`);
      }
    }
    for (const arrayKey of ['markers', 'chars', 'comps', 'unmappedAssets']) {
      if (sourceDocRecord[arrayKey] !== undefined && !Array.isArray(sourceDocRecord[arrayKey])) {
        throw new TypeError(`[lottie-ir:preserved-data] sourceDocument.${arrayKey} must be an array.`);
      }
    }
  }
  if (!isRecord(preservedData.assetBindings)) {
    throw new TypeError('[lottie-ir:preserved-data] assetBindings must be an object.');
  }
  if (!isRecord(preservedData.compositionBindings)) {
    throw new TypeError('[lottie-ir:preserved-data] compositionBindings must be an object.');
  }

  const assetById = new Map(scene.assets.map(asset => [asset.id, asset] as const));

  for (const [assetId, binding] of Object.entries(preservedData.assetBindings)) {
    const asset = assetById.get(assetId);

    if (asset == null) {
      throw new TypeError(`[lottie-ir:preserved-data] Asset binding '${assetId}' does not exist in the IR Scene.`);
    }
    if (!isRecord(binding) || (binding['assetType'] !== 'image' && binding['assetType'] !== 'font')) {
      throw new TypeError(`[lottie-ir:preserved-data] Asset binding '${assetId}' is invalid.`);
    }
    if (
      binding['assetType'] === 'image' &&
      (typeof binding['sourceAssetId'] !== 'string' || typeof binding['p'] !== 'string')
    ) {
      throw new TypeError(`[lottie-ir:preserved-data] Image asset binding '${assetId}' is missing required strings.`);
    }
    if (
      binding['assetType'] === 'font' &&
      (
        typeof binding['fName'] !== 'string' ||
        typeof binding['fFamily'] !== 'string' ||
        typeof binding['fStyle'] !== 'string'
      )
    ) {
      throw new TypeError(`[lottie-ir:preserved-data] Font asset binding '${assetId}' is missing required strings.`);
    }
    if (binding['assetType'] !== asset.type) {
      throw new TypeError(
        `[lottie-ir:preserved-data] Asset binding '${assetId}' expects type '${String(binding['assetType'])}', ` +
          `but IR Asset has type '${asset.type}'.`,
      );
    }
  }

  const compositionById = new Map(scene.compositions.map(composition => [composition.id, composition] as const));
  let hasRootBinding = false;

  for (const [compositionId, binding] of Object.entries(preservedData.compositionBindings)) {
    const composition = compositionById.get(compositionId);

    if (composition == null) {
      throw new TypeError(
        `[lottie-ir:preserved-data] Composition binding '${compositionId}' does not exist in the IR Scene.`,
      );
    }
    if (!isRecord(binding)) {
      throw new TypeError(`[lottie-ir:preserved-data] Composition binding '${compositionId}' is invalid.`);
    }
    const sourceKind = binding['sourceKind'];
    const sourceAssetId = binding['sourceAssetId'];

    if (sourceKind === 'root') {
      if (sourceAssetId !== undefined) {
        throw new TypeError(
          `[lottie-ir:preserved-data] Root Composition binding '${compositionId}' must not specify sourceAssetId.`,
        );
      }
      if (hasRootBinding) {
        throw new TypeError('[lottie-ir:preserved-data] Root Lottie Animation is bound more than once.');
      }
      hasRootBinding = true;
    } else if (sourceKind === 'precomp') {
      if (typeof sourceAssetId !== 'string' || sourceAssetId.length === 0) {
        throw new TypeError(
          `[lottie-ir:preserved-data] Precomp binding '${compositionId}' requires a non-empty sourceAssetId.`,
        );
      }
      for (const dimKey of ['sourceWidth', 'sourceHeight']) {
        const dimVal = binding[dimKey];

        if (dimVal !== undefined && (typeof dimVal !== 'number' || !Number.isFinite(dimVal) || dimVal <= 0)) {
          throw new TypeError(
            `[lottie-ir:preserved-data] Precomp binding '${compositionId}' ${dimKey} must be a positive number.`,
          );
        }
      }
    } else {
      throw new TypeError(`[lottie-ir:preserved-data] Composition binding '${compositionId}' has invalid sourceKind.`);
    }

    if (!Array.isArray(binding['sourceLayerOrder'])) {
      throw new TypeError(
        `[lottie-ir:preserved-data] Composition binding '${compositionId}' sourceLayerOrder must be an array.`,
      );
    }
    if (!isRecord(binding['layerDataById'])) {
      throw new TypeError(
        `[lottie-ir:preserved-data] Composition binding '${compositionId}' layerDataById must be an object.`,
      );
    }
    const unmappedSlotKeys = new Set<string>();

    if (binding['unmappedLayers'] !== undefined) {
      if (!Array.isArray(binding['unmappedLayers'])) {
        throw new TypeError(
          `[lottie-ir:preserved-data] Composition binding '${compositionId}' unmappedLayers is invalid.`,
        );
      }
      for (const entry of binding['unmappedLayers']) {
        if (
          !isRecord(entry) ||
          typeof entry['slotKey'] !== 'string' ||
          entry['slotKey'].length === 0 ||
          unmappedSlotKeys.has(entry['slotKey']) ||
          !isRecord(entry['rawLayer'])
        ) {
          throw new TypeError(
            `[lottie-ir:preserved-data] Composition binding '${compositionId}' unmappedLayers is invalid.`,
          );
        }
        unmappedSlotKeys.add(entry['slotKey']);
      }
    }

    const layerIdSet = new Set(composition.layers.map(layer => layer.id));
    const orderedLayerIds = new Set<string>();
    const orderedUnmappedKeys = new Set<string>();

    for (const entry of binding['sourceLayerOrder']) {
      if (!isRecord(entry)) {
        throw new TypeError(
          `[lottie-ir:preserved-data] Composition binding '${compositionId}' sourceLayerOrder entry is invalid.`,
        );
      }
      if (entry['kind'] === 'layer') {
        const layerId = entry['layerId'];

        if (typeof layerId !== 'string' || !layerIdSet.has(layerId) || orderedLayerIds.has(layerId)) {
          throw new TypeError(
            `[lottie-ir:preserved-data] Composition binding '${compositionId}' sourceLayerOrder layer entry ` +
              `'${String(layerId)}' is invalid.`,
          );
        }
        orderedLayerIds.add(layerId);
      } else if (entry['kind'] === 'unmapped') {
        const slotKey = entry['slotKey'];

        if (typeof slotKey !== 'string' || !unmappedSlotKeys.has(slotKey) || orderedUnmappedKeys.has(slotKey)) {
          throw new TypeError(
            `[lottie-ir:preserved-data] Composition binding '${compositionId}' sourceLayerOrder unmapped entry ` +
              `'${String(slotKey)}' is invalid.`,
          );
        }
        orderedUnmappedKeys.add(slotKey);
      } else {
        throw new TypeError(
          `[lottie-ir:preserved-data] Composition binding '${compositionId}' sourceLayerOrder entry kind is invalid.`,
        );
      }
    }

    for (const [layerId, layerData] of Object.entries(binding['layerDataById'])) {
      if (!layerIdSet.has(layerId)) {
        throw new TypeError(
          `[lottie-ir:preserved-data] Layer data '${compositionId}/${layerId}' does not exist in the IR Scene.`,
        );
      }
      assertLottieLayerPreservedData(layerData, `${compositionId}/${layerId}`);
    }
  }
}

function assertLottieLayerPreservedData(value: unknown, path: string): void {
  if (!isRecord(value)) {
    throw new TypeError(`[lottie-ir:preserved-data] Layer data '${path}' must be an object.`);
  }
  if (value['hd'] !== undefined && value['hd'] !== true) {
    throw new TypeError(`[lottie-ir:preserved-data] Layer data '${path}.hd' must be true when present.`);
  }
  for (const field of ['timeRemap', 'transform', 'extraFields', 'textData', 'matte']) {
    if (value[field] !== undefined && !isRecord(value[field])) {
      throw new TypeError(`[lottie-ir:preserved-data] Layer data '${path}.${field}' must be an object.`);
    }
  }
  if (isRecord(value['matte']) && typeof value['matte']['tt'] !== 'number') {
    throw new TypeError(`[lottie-ir:preserved-data] Layer data '${path}.matte.tt' must be a number.`);
  }
  for (const arrayField of ['effects', 'layerStyles', 'masksProperties', 'shapes']) {
    if (value[arrayField] !== undefined && !Array.isArray(value[arrayField])) {
      throw new TypeError(`[lottie-ir:preserved-data] Layer data '${path}.${arrayField}' must be an array.`);
    }
  }
}
