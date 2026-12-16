import type { IRAnimatedProperty, IRLayer, IRLocalBounds, IRShapeLayer, IRVec2, IRVec3 } from '@galacean/animation-ir';
import type { EffectsLayerPreservedData } from '../../preserved-data';
import {
  computeAnchorInfo, getLayerLocalBounds, getStaticAnchor3D, getStaticScale3DFromIR,
} from '../converter/transform';

/**
 * Anchor encoding strategy.
 *
 * - `inline-anchor` encodes the renderer anchor and compensates item position.
 * - `split-null-visual` places transforms on a null parent and visual content
 *   on an anchor-offset child.
 * Effects passthrough data may request the source hierarchy.
 */
type LayerGenerationStrategy =
  | {
      kind: 'inline-anchor';
      anchorScale: [number, number];
      anchorOffset: [number, number, number];
    }
  | { kind: 'split-null-visual' };

export function has3DPivotTransform(layer: IRLayer): boolean {
  const rotation = layer.transform?.rotation;
  const scale = layer.transform?.scale;
  const hasOutOfPlaneRotation =
    hasNonZeroStaticValue(rotation?.x) ||
    hasNonZeroStaticValue(rotation?.y) ||
    hasMultipleKeyframes(rotation?.x) ||
    hasMultipleKeyframes(rotation?.y);
  const hasAnimatedScale = hasMultipleKeyframes(scale);

  return hasOutOfPlaneRotation || hasAnimatedScale;
}

export function resolveLayerGenerationStrategy(
  layer: IRLayer,
  preservedData?: EffectsLayerPreservedData,
  boundsOverride?: IRLocalBounds,
): LayerGenerationStrategy {
  const sourceHierarchy = preservedData?.sourceHierarchy;

  if (sourceHierarchy === 'null-sprite-pair') {
    return { kind: 'split-null-visual' };
  }

  const bounds = boundsOverride ?? getLayerLocalBounds(layer);
  const anchor = getStaticAnchor3D(layer);
  const needs3DZPivot =
    (layer.type === 'particle' ||
      ((layer.type === 'image' || layer.type === 'solid' || layer.type === 'text') &&
        bounds.width > 0 &&
        bounds.height > 0)) &&
    Math.abs(anchor[2]) > 1e-6 &&
    has3DPivotTransform(layer);

  if (needs3DZPivot || (sourceHierarchy !== 'single-item' && needsPivotContainer(layer, bounds, anchor))) {
    return { kind: 'split-null-visual' };
  }

  const info = computeAnchorInfo(layer, bounds);

  return {
    kind: 'inline-anchor',
    anchorScale: [info.anchorScaleX, info.anchorScaleY],
    anchorOffset: [info.anchorOffsetX, info.anchorOffsetY, info.anchorOffsetZ],
  };
}

function needsPivotContainer(layer: IRLayer, bounds: IRLocalBounds, anchor: [number, number, number]): boolean {
  if (layer.type === 'particle') {
    const hasNonZeroAnchor =
      Math.abs(anchor[0]) > 1e-6 || Math.abs(anchor[1]) > 1e-6 || Math.abs(anchor[2]) > 1e-6;

    if (!hasNonZeroAnchor) {
      return false;
    }
    const rotation = layer.transform?.rotation;
    const scale = layer.transform?.scale;
    const hasRotation =
      hasNonZeroStaticValue(rotation?.x) || hasNonZeroStaticValue(rotation?.y) || hasNonZeroStaticValue(rotation?.z) ||
      hasMultipleKeyframes(rotation?.x) || hasMultipleKeyframes(rotation?.y) || hasMultipleKeyframes(rotation?.z);
    const [staticScaleX, staticScaleY] = getStaticScale3DFromIR(layer);
    const hasNonUnitOrAnimatedScale =
      hasMultipleKeyframes(scale) ||
      Math.abs(staticScaleX - 1) > 1e-6 ||
      Math.abs(staticScaleY - 1) > 1e-6;

    return hasRotation || hasNonUnitOrAnimatedScale;
  }
  if (layer.type === 'shape') {
    return needsShapePivotContainer(layer, anchor);
  }
  if (layer.type !== 'image' && layer.type !== 'solid' && layer.type !== 'text') {
    return false;
  }
  const { x, y, width, height } = bounds;

  if (width <= 0 || height <= 0) {
    return false;
  }
  const anchorOffCenter =
    Math.abs(anchor[0] - (x + width / 2)) > 0.5 ||
    Math.abs(anchor[1] - (y + height / 2)) > 0.5 ||
    Math.abs(anchor[2]) > 1e-6;

  if (!anchorOffCenter) {
    return false;
  }
  const transform = layer.transform;
  const rotation = transform?.rotation;
  const hasRotationAnimation =
    layer.type === 'text'
      ? hasMultipleKeyframes(rotation?.x) || hasMultipleKeyframes(rotation?.y) || hasMultipleKeyframes(rotation?.z)
      : rotation?.x?.type === 'keyframed' || rotation?.y?.type === 'keyframed' || rotation?.z?.type === 'keyframed';
  const hasScaleAnimation =
    layer.type === 'text' ? hasMultipleKeyframes(transform?.scale) : transform?.scale?.type === 'keyframed';
  const hasStaticOutOfPlaneRotation =
    hasNonZeroStaticValue(rotation?.x) ||
    hasNonZeroStaticValue(rotation?.y);
  const hasStaticTextRotation = layer.type === 'text' && hasNonZeroStaticValue(rotation?.z);

  return hasRotationAnimation || hasScaleAnimation || hasStaticOutOfPlaneRotation || hasStaticTextRotation;
}

/**
 * Shape items encode `(shape.position - layer.anchor)` directly on the item position when emitted
 * inline, which does not commute with layer rotation or non-unit scale. Wrap them in a null pivot
 * container whenever any shape is offset from the layer anchor under rotation or scale.
 */
function needsShapePivotContainer(
  layer: IRShapeLayer,
  anchor: readonly [number, number, number],
): boolean {
  const shapes = layer.content?.shapes;

  if (shapes == null || shapes.length === 0) {
    return false;
  }

  const transform = layer.transform;
  const rotation = transform?.rotation;
  const hasRotation =
    hasMultipleKeyframes(rotation?.x) ||
    hasNonZeroStaticValue(rotation?.x) ||
    hasMultipleKeyframes(rotation?.y) ||
    hasNonZeroStaticValue(rotation?.y) ||
    hasMultipleKeyframes(rotation?.z) ||
    hasNonZeroStaticValue(rotation?.z);
  const hasScale = hasAnimatedOrNonUnitScale(transform?.scale);

  if (!hasRotation && !hasScale) {
    return false;
  }

  return shapes.some(shape => hasOffsetFromAnchor(shape.position, anchor));
}

function hasAnimatedOrNonUnitScale(property: IRAnimatedProperty<IRVec3> | undefined): boolean {
  if (property == null) {
    return false;
  }
  if (property.type === 'keyframed') {
    if (property.keyframes.length > 1) {
      return true;
    }
    const single = property.keyframes[0]?.value;

    return single != null && (Math.abs(single[0] - 1) > 1e-6 || Math.abs(single[1] - 1) > 1e-6);
  }

  return Math.abs(property.value[0] - 1) > 1e-6 || Math.abs(property.value[1] - 1) > 1e-6;
}

function hasOffsetFromAnchor(
  position: IRAnimatedProperty<IRVec2>,
  anchor: readonly [number, number, number],
): boolean {
  if (position.type === 'keyframed') {
    if (position.keyframes.length > 1) {
      return true;
    }
    const single = position.keyframes[0]?.value;

    return single != null && (Math.abs(single[0] - anchor[0]) > 1e-4 || Math.abs(single[1] - anchor[1]) > 1e-4);
  }

  return Math.abs(position.value[0] - anchor[0]) > 1e-4 || Math.abs(position.value[1] - anchor[1]) > 1e-4;
}

function hasMultipleKeyframes(property: IRAnimatedProperty | undefined): boolean {
  return property?.type === 'keyframed' && property.keyframes.length > 1;
}

function hasNonZeroStaticValue(property: IRAnimatedProperty<number> | undefined): boolean {
  if (property == null) {
    return false;
  }
  let value: number | undefined;

  if (property.type === 'keyframed') {
    value = property.keyframes?.length === 1 ? property.keyframes[0]?.value : undefined;
  } else {
    value = property.value;
  }

  return value != null && Math.abs(value) > 1e-6;
}
