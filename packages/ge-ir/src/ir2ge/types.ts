import type { IRAnimatedProperty, IRComposition, IRFontAsset, IRImageAsset } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type {
  CameraOptions,
  ColorOverLifetime,
  ComponentData,
  DataPath,
  EffectsObjectData,
  JSONScene,
  PositionOverLifetime,
  RotationOverLifetime,
  SizeOverLifetime,
  VFXItemData,
} from '@galacean/effects-specification';
import type { EffectsLayerPreservedData } from '../preserved-data';
import type { InlinedLayerSourceInfo } from './converter/inline-matted-precomps';

/** Generated item with a required transform and optional deprecated content. */
export type GeneratedVFXItemData = Omit<VFXItemData, 'content' | 'transform'> &
  Partial<Pick<VFXItemData, 'content'>> &
  Required<Pick<VFXItemData, 'transform'>>;

/** Generated component with specification fields and preserved extension data. */
export type GeneratedComponentData = ComponentData & Record<string, unknown>;

/** Item and local 2D coordinate frame where an authored IR path mask attaches. */
export interface MaskTargetItemBinding {
  itemId: string;
  origin: [number, number];
  ratio: number;
}

/** Generated misc object with specification fields and timeline payloads. */
export type GeneratedMiscData = EffectsObjectData & Record<string, unknown>;

/** Pools collected while building a GE JSONScene. */
export interface ECSCollector {
  images: JSONScene['images'];
  fonts: NonNullable<JSONScene['fonts']>;
  components: GeneratedComponentData[];
  items: GeneratedVFXItemData[];
  textures: NonNullable<JSONScene['textures']>;
  miscs: GeneratedMiscData[];
}

/** Generated pools and bindings owned by one IR Composition. */
export interface GeneratedCompositionData {
  id: string;
  ir: IRComposition;
  camera: CameraOptions & Record<string, unknown>;
  itemBindings: GeneratedItemBinding[];
  items: GeneratedVFXItemData[];
  precompOutputIdByLayerId: ReadonlyMap<string, string>;
  inheritedHidden?: boolean;
}

/** Links a generated component and its binding track under an owning Item track. */
export interface GeneratedComponentBinding {
  componentId: string;
  objectBindingTrackId: string;
}

/** Links a generated item and its binding track to the originating IR layer. */
export interface GeneratedItemBinding {
  itemId: string;
  objectBindingTrackId?: string;
  layerId?: string;
  componentBindings?: GeneratedComponentBinding[];
  /** Marks one topology-epoch slice generated from a multi-epoch IRCustomShape. */
  isTopologyEpoch?: boolean;
}

/** Specification-defined GE animation data or an opaque preserved payload. */
export type GEAnimationPayload<T> = T | Record<string, unknown>;

/** Per-channel animation payload consumed by the timeline tracks. */
export interface TransformAnimation {
  positionOverLifetime?: GEAnimationPayload<PositionOverLifetime>;
  rotationOverLifetime?: GEAnimationPayload<RotationOverLifetime>;
  sizeOverLifetime?: GEAnimationPayload<SizeOverLifetime>;
  colorOverLifetime?: GEAnimationPayload<ColorOverLifetime>;
}

/** Shared context for layer generation. */
export interface LayerGenerationContext {
  /** IR Composition used for normalized semantics. */
  ir: IRComposition;
  sourceScene?: Readonly<Record<string, unknown>>;
  layerDataById: Readonly<Record<string, EffectsLayerPreservedData>>;
  ratioByCompositionId?: ReadonlyMap<string, number>;
  threeDCompositionIds?: ReadonlySet<string>;
  compositionById: ReadonlyMap<string, IRComposition>;
  inheritedOpacity?: IRAnimatedProperty<number>;
  inheritedHidden?: boolean;
  precompOutputIdByLayerId: ReadonlyMap<string, string>;
  sourceLayerByExpandedId?: ReadonlyMap<string, InlinedLayerSourceInfo>;
  collector: ECSCollector;
  itemBindings: GeneratedItemBinding[];
  layerToItemId: Record<string, string>;
  layerToComponentId: Record<string, string>;
  textureCache: Map<string, DataPath>;
  imageAssetById: ReadonlyMap<string, IRImageAsset>;
  fontAssetById: ReadonlyMap<string, IRFontAsset>;
  fontFamilyByAssetId?: ReadonlyMap<string, string>;
  parentLayerIdSet: Set<string>;
  ratio: number;
  cameraOffset: [number, number];
  width: number;
  height: number;
  frameRate: number;
  diagnostics: ConversionDiagnostic[];
  /** Generated items and local coordinate spaces that receive a layer's MaskComponent. */
  layerToMaskTargets: Record<string, MaskTargetItemBinding[]>;
}
