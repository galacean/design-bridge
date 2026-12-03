import type {
  LottieLayerPreservedData, LottieToIRPreservedData, LottieTransformPreservedData,
} from './preserved-data';

/** Normalized IR aspect whose conflicting Lottie-owned Layer data should be invalidated. */
export type LottieLayerPreservedDataInvalidationTarget =
  | 'position'
  | 'rotation'
  | 'scale'
  | 'opacity'
  | 'anchor'
  | 'time'
  | 'blendMode'
  | 'mask'
  | 'matte'
  | 'parent'
  | 'content';

const TRANSFORM_KEYS_BY_TARGET: Partial<Record<
  LottieLayerPreservedDataInvalidationTarget,
  readonly (keyof LottieTransformPreservedData)[]
>> = {
  position: ['position'],
  rotation: ['rotation', 'rotationX', 'rotationY', 'rotationZ'],
  scale: ['scale'],
  opacity: ['opacity'],
  anchor: ['anchor'],
};

const LAYER_KEYS_BY_TARGET: Record<
  LottieLayerPreservedDataInvalidationTarget,
  readonly (keyof LottieLayerPreservedData)[]
> = {
  position: ['syntheticParentForLayerId'],
  rotation: ['ddd', 'syntheticParentForLayerId'],
  scale: ['syntheticParentForLayerId'],
  opacity: ['syntheticParentForLayerId'],
  anchor: ['syntheticParentForLayerId'],
  time: ['rawIp', 'rawOp', 'sr', 'st', 'timeRemap', 'syntheticParentForLayerId'],
  blendMode: ['blendMode'],
  mask: ['masksProperties'],
  matte: ['matte'],
  parent: ['sourceParentInd', 'syntheticParentForLayerId'],
  content: ['sourceLayerType', 'sourceRefId', 'shapes', 'textData', 'syntheticParentForLayerId'],
};

/** Removes retained Lottie fields that would shadow an edited normalized IR Layer field. */
export function invalidateLottieLayerPreservedData(
  preservedData: LottieToIRPreservedData | undefined,
  compositionId: string,
  layerId: string,
  target: LottieLayerPreservedDataInvalidationTarget,
): string[] {
  const layerDataById = preservedData?.compositionBindings[compositionId]?.layerDataById;
  const layerData = layerDataById?.[layerId];

  if (layerData == null) {
    return [];
  }

  const removed: string[] = [];
  const transformKeys = TRANSFORM_KEYS_BY_TARGET[target] ?? [];

  if (layerData.transform != null && transformKeys.length > 0) {
    for (const transformKey of transformKeys) {
      if (transformKey in layerData.transform) {
        delete layerData.transform[transformKey];
        removed.push(`transform.${transformKey}`);
      }
    }
    if (Object.keys(layerData.transform).length === 0) {
      delete layerData.transform;
    }
  }

  for (const key of LAYER_KEYS_BY_TARGET[target]) {
    if (key in layerData) {
      delete layerData[key];
      removed.push(key);
    }
  }

  if (Object.keys(layerData).length === 0 && layerDataById != null) {
    delete layerDataById[layerId];
  }

  return removed;
}
