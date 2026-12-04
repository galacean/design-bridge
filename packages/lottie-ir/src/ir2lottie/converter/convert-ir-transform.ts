import type { IRAnimatedProperty, IRTransform } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { AnimatedProperty, Helpers } from '@lottie-animation-community/lottie-types';
import { normalizeJSONValue } from '../../common/json-normalization';
import type { LottieLayerPreservedData } from '../../preserved-data';
import {
  convertIRMultiDimensionalProperty,
  convertIRPositionProperty,
  convertIRScalarProperty,
  roundLottieNumber,
} from './convert-ir-keyframe';

export interface ConvertIRTransformOptions {
  transform: IRTransform | undefined;
  /** Non-zero `localBounds.x/y` offset subtracted from `anchor` so `[0, 0, w, h]` content aligns in local space. */
  boundsOriginOffset?: readonly [number, number];
  /** Optional factor in `0..1` multiplied into `opacity`. */
  opacityMultiplier?: number;
  preservedLayerData?: LottieLayerPreservedData;
  layerPath: string;
  layerId: string;
  diagnostics: ConversionDiagnostic[];
}

export interface ConvertedLottieTransform {
  ks: Helpers.Transform;
  is3D: boolean;
}

function hasNonZeroScalarAnimation(property: IRAnimatedProperty<number> | undefined): boolean {
  if (property == null) {
    return false;
  }
  if (property.type === 'static') {
    return Math.abs(property.value) > 1e-6;
  }

  return property.keyframes.some(kf =>
    Math.abs(kf.value) > 1e-6 || (kf.endValue != null && Math.abs(kf.endValue) > 1e-6),
  );
}

function hasNonZeroZChannel(property: IRAnimatedProperty<[number, number, number]> | undefined): boolean {
  if (property == null) {
    return false;
  }
  if (property.type === 'static') {
    return Math.abs(property.value[2]) > 1e-6;
  }

  return property.keyframes.some(kf =>
    Math.abs(kf.value[2]) > 1e-6 ||
    (kf.endValue != null && Math.abs(kf.endValue[2]) > 1e-6) ||
    (kf.spatialOut?.[2] != null && Math.abs(kf.spatialOut[2]) > 1e-6) ||
    (kf.spatialIn?.[2] != null && Math.abs(kf.spatialIn[2]) > 1e-6),
  );
}

/** Converts an `IRTransform` into a Lottie `ks` object, preserving 3D channels and retained expressions. */
export function convertIRTransform(options: ConvertIRTransformOptions): ConvertedLottieTransform {
  const { transform, preservedLayerData, layerPath, layerId, diagnostics } = options;
  const preservedTransform = preservedLayerData?.transform;
  const offsetX = options.boundsOriginOffset?.[0] ?? 0;
  const offsetY = options.boundsOriginOffset?.[1] ?? 0;
  const opacityMultiplier = options.opacityMultiplier ?? 1;

  const is3D = preservedLayerData?.ddd === 1 ||
    hasNonZeroScalarAnimation(transform?.rotation?.x) ||
    hasNonZeroScalarAnimation(transform?.rotation?.y) ||
    hasNonZeroZChannel(transform?.position) ||
    (transform?.anchor != null && Math.abs(transform.anchor.value[2]) > 1e-6);

  const rawAnchor = transform?.anchor?.value ?? [0, 0, 0];
  const anchor: AnimatedProperty.Position =
    preservedTransform?.anchor != null && Math.abs(offsetX) <= 1e-6 && Math.abs(offsetY) <= 1e-6
      ? normalizeJSONValue(preservedTransform.anchor) as unknown as AnimatedProperty.Position
      : {
          a: 0,
          k: [
            roundLottieNumber(rawAnchor[0] - offsetX),
            roundLottieNumber(rawAnchor[1] - offsetY),
            roundLottieNumber(rawAnchor[2]),
          ],
        };

  const position: AnimatedProperty.Position = preservedTransform?.position != null
    ? normalizeJSONValue(preservedTransform.position) as unknown as AnimatedProperty.Position
    : convertIRPositionProperty(transform?.position, [0, 0, 0], {
        path: `${layerPath}.transform.position`,
        sourceId: layerId,
        diagnostics,
      });

  const scale = preservedTransform?.scale != null
    ? normalizeJSONValue(preservedTransform.scale) as unknown as AnimatedProperty.MultiDimensional
    : convertIRMultiDimensionalProperty(transform?.scale, [1, 1, 1], 100, {
        path: `${layerPath}.transform.scale`,
        sourceId: layerId,
        diagnostics,
      });

  const opacity = preservedTransform?.opacity != null && Math.abs(opacityMultiplier - 1) <= 1e-6
    ? normalizeJSONValue(preservedTransform.opacity) as unknown as AnimatedProperty.Value
    : convertIRScalarProperty(transform?.opacity, 1, 100 * opacityMultiplier, {
        path: `${layerPath}.transform.opacity`,
        sourceId: layerId,
        diagnostics,
      });

  const ksRecord: Record<string, unknown> = {
    o: opacity,
    p: position,
    a: anchor,
    s: scale,
  };

  if (is3D) {
    ksRecord['or'] = { a: 0, k: [0, 0, 0] };
    ksRecord['rx'] = preservedTransform?.rotationX != null
      ? normalizeJSONValue(preservedTransform.rotationX)
      : convertIRScalarProperty(transform?.rotation?.x, 0, 1, {
          path: `${layerPath}.transform.rotation.x`,
          sourceId: layerId,
          diagnostics,
        });
    ksRecord['ry'] = preservedTransform?.rotationY != null
      ? normalizeJSONValue(preservedTransform.rotationY)
      : convertIRScalarProperty(transform?.rotation?.y, 0, 1, {
          path: `${layerPath}.transform.rotation.y`,
          sourceId: layerId,
          diagnostics,
        });
    ksRecord['rz'] = preservedTransform?.rotationZ != null
      ? normalizeJSONValue(preservedTransform.rotationZ)
      : convertIRScalarProperty(transform?.rotation?.z, 0, 1, {
          path: `${layerPath}.transform.rotation.z`,
          sourceId: layerId,
          diagnostics,
        });
  } else {
    ksRecord['r'] = preservedTransform?.rotation != null
      ? normalizeJSONValue(preservedTransform.rotation)
      : convertIRScalarProperty(transform?.rotation?.z, 0, 1, {
          path: `${layerPath}.transform.rotation.z`,
          sourceId: layerId,
          diagnostics,
        });
  }

  if (preservedTransform?.skew != null) {
    ksRecord['sk'] = normalizeJSONValue(preservedTransform.skew);
  }
  if (preservedTransform?.skewAxis != null) {
    ksRecord['sa'] = normalizeJSONValue(preservedTransform.skewAxis);
  }

  return {
    ks: ksRecord,
    is3D,
  };
}
