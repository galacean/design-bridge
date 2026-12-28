import type { IRComposition, IRImageAsset, IRScene } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { Asset, Text } from '@lottie-animation-community/lottie-types';
import type { IRToLottieImageDimensions } from '../conversion';
import type { LottieCompositionSourceBinding, LottieToIRPreservedData } from '../preserved-data';

export type LottieImageAssetEntry = Asset.Image & { pr?: string };
export type LottiePrecompAssetEntry = Asset.Precomposition & { w: number; h: number };

/** Shared asset pool accumulated while lowering IR Compositions to Lottie. */
export interface LottieAssetPool {
  imageAssetByIRId: ReadonlyMap<string, IRImageAsset>;
  imageAssets: LottieImageAssetEntry[];
  precompAssets: LottiePrecompAssetEntry[];
  /** Deduplicates generated Image Assets by `(irAssetId, width, height, pr)`. */
  imageRefByKey: Map<string, string>;
  usedAssetIds: Set<string>;
}

/** Shared font pool tracking Lottie `fonts.list` descriptors referenced by exported Text layers. */
export interface LottieFontPool {
  fontByIRId: ReadonlyMap<string, Text.Font>;
  fontByFName: ReadonlyMap<string, Text.Font>;
  emittedFontNames: Set<string>;
}

/** Per-composition state during IR-to-Lottie lowering. */
export interface CompositionExportContext {
  scene: IRScene;
  composition: IRComposition;
  compositionPath: string;
  isEntry: boolean;
  compositionById: ReadonlyMap<string, IRComposition>;
  precompRefIdByCompositionId: ReadonlyMap<string, string>;
  assetPool: LottieAssetPool;
  fontPool: LottieFontPool;
  allowPreservedChars: boolean;
  preservedData?: LottieToIRPreservedData;
  imageDimensions?: Readonly<Record<string, IRToLottieImageDimensions>>;
  compositionBinding?: LottieCompositionSourceBinding;
  parentReferencedLayerIds: ReadonlySet<string>;
  elidedHelperIds: ReadonlySet<string>;
  validParentInds: ReadonlySet<number>;
  layerIndByIRId: Map<string, number>;
  diagnostics: ConversionDiagnostic[];
  has3DLayers: boolean;
  hasPreservedTextLayers: boolean;
  hasNormalizedTextLayers: boolean;
}
