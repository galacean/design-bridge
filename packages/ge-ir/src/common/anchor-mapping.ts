import type { IRFontAsset, IRLayerType, IRLocalBounds, IRTextContent, IRTransform } from '@galacean/animation-ir';

// Matches `@galacean/effects-core` `TextStyle.update` italic overhang padding.
const GE_TEXT_ITALIC_SLANT_TAN = Math.tan(12 * 0.0174532925);

/**
 * Resolves the effective local quad bounds rendered by GE `TextComponent.updateTexture`.
 *
 * GE expands `baseWidth = textWidth + fontOffset` on the right for non-normal font styles
 * (`italic` / `oblique`) while keeping `TextLayout.getOffsetX/Y` anchored at the top-left of
 * the canvas. Using these bounds for quad center and anchor placement keeps glyphs aligned with
 * `(bounds.x, bounds.y)` across both `ge2ir` and `ir2ge`.
 */
export function resolveGETextRuntimeBounds(
  bounds: IRLocalBounds,
  text: IRTextContent,
  fontStyle: IRFontAsset['style'] | undefined,
  minHeight = bounds.height,
): IRLocalBounds {
  const fontOffset = fontStyle != null && fontStyle !== 'normal'
    ? text.fontSize * GE_TEXT_ITALIC_SLANT_TAN
    : 0;
  const width = bounds.width + fontOffset;
  const height = Math.max(bounds.height, minHeight);

  if (width === bounds.width && height === bounds.height) {
    return bounds;
  }

  return { x: bounds.x, y: bounds.y, width, height };
}

/** Apply GE's parented visual rotation convention to an anchor position offset. */
export function rotateAnchorOffsetForParentedVisual(
  layerType: IRLayerType,
  hasParent: boolean,
  transform: IRTransform | undefined,
  offsetX: number,
  offsetY: number,
): [number, number] {
  if ((layerType !== 'image' && layerType !== 'solid') || !hasParent) {
    return [offsetX, offsetY];
  }
  const rotationZ = transform?.rotation?.z;

  if (rotationZ == null || rotationZ.type === 'keyframed' || rotationZ.value === 0) {
    return [offsetX, offsetY];
  }
  const radians = (rotationZ.value * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);

  return [offsetX * cosine - offsetY * sine, offsetX * sine + offsetY * cosine];
}
