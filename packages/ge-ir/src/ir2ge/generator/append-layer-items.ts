import type {
  IRAnimatedProperty, IRLayer, IRLocalBounds, IRPrecompLayer, IRShapeLayer,
  IRShapePaint, IRVec3,
} from '@galacean/animation-ir';
import {
  DataType, EndBehavior, ItemType, RenderLevel, RenderMode, type TransformData,
} from '@galacean/effects-specification';
import { resolveGETextRuntimeBounds } from '../../common/anchor-mapping';
import { resolveIRCameraExport } from '../../common/camera-mapping';
import { normalizeZero, TEXT_WORLD_UNITS_PER_PIXEL } from '../../common/coordinate-mapping';
import { compositionHas3DContent } from '../../common/spatial-analysis';
import { toDataPath } from '../../common/data-path';
import { createId } from '../../common/id';
import { roundNumber } from '../../common/math';
import { isDefaultOpacity } from '../converter/opacity';
import { composeAlphaProductProperty, hasAnimatedVec2Variation } from '../converter/shape-property-curves';
import { splitShapeIntoConstantTopologyEpochs } from '../converter/split-shape-topology-epochs';
import { appendShapeTimelineTracks } from './append-shape-timeline-tracks';
import { appendTimelineTracks } from './append-timeline-tracks';
import { computeLayerTiming } from '../converter/timing';
import { buildColorAnimation, buildTransformAnimation } from '../converter/animation';
import {
  buildNormalizedTransformAnimation,
  scaleSizeOverLifetime,
  translatePositionOverLifetime,
} from '../converter/normalized-animation';
import {
  appendComponent, buildShapeOptions, buildShapeRenderStyles, pushShapeDiagnosticOnce,
  readInitialShapeProperty, type ShapeRenderStyle,
} from './append-component';
import {
  copyPreservedMaskToComponent,
  isPreservedTrackMatteSource,
  restoreComponentRenderData,
  shouldDisableComponent,
  shouldRestorePreservedShapeTransform,
} from './component-preservation';
import {
  mapBlendModeToGE, mapEndBehaviorToGE, mapLayerTypeToGETimelineItemType, mapLayerTypeToGEVFXItemType,
} from '../mapping';
import {
  applyScalePositionAdjust,
  computeAnchorInfo,
  computeStaticPosition,
  getLayerLocalBounds,
  getStaticAnchor3D,
  getStaticScale3DFromIR,
} from '../converter/transform';
import { has3DPivotTransform, resolveLayerGenerationStrategy } from './layer-strategy';
import type {
  GeneratedComponentData,
  GeneratedVFXItemData,
  LayerGenerationContext,
  TransformAnimation,
} from '../types';

function buildGETransform(
  position: [number, number, number],
  eulerHint: [number, number, number],
  scale: [number, number, number],
): TransformData {
  return {
    position: { x: position[0], y: position[1], z: position[2] },
    eulerHint: { x: eulerHint[0], y: eulerHint[1], z: eulerHint[2] },
    scale: { x: scale[0], y: scale[1], z: scale[2] },
  };
}

function resolveTransformBaseScale(layer: IRLayer, ctx: LayerGenerationContext, fallback: IRVec3): IRVec3 {
  const layerData = ctx.layerDataById[layer.id];
  const base = layerData?.sizeOverLifetime != null ? layerData.transformBaseScale : undefined;

  return base == null ? fallback : [base[0] * fallback[0], base[1] * fallback[1], base[2] * fallback[2]];
}

function resolveLayerEndBehavior(layer: IRLayer): EndBehavior {
  return layer.endBehavior == null ? EndBehavior.destroy : mapEndBehaviorToGE(layer.endBehavior);
}

function resolveTimelineEndBehavior(
  layer: IRLayer,
  ctx: LayerGenerationContext,
  itemEndBehavior: EndBehavior,
): EndBehavior {
  return ctx.layerDataById[layer.id]?.timelineEndBehavior ?? itemEndBehavior;
}

function createItemId(layer: IRLayer, ctx: LayerGenerationContext, sourceIndex = -1): string {
  const sourceItemIds = ctx.layerDataById[layer.id]?.sourceItemIds ?? [];
  const resolvedIndex = sourceIndex < 0 ? sourceItemIds.length + sourceIndex : sourceIndex;
  const sourceItemId = sourceItemIds[resolvedIndex];

  if (sourceItemId != null && !ctx.collector.items.some(item => item.id === sourceItemId)) {
    return sourceItemId;
  }

  return createId();
}

function resolvePreservedItemAnchor(
  layer: IRLayer,
  itemId: string,
  ctx: LayerGenerationContext,
): { x: number; y: number } | undefined {
  const anchor = ctx.layerDataById[layer.id]?.itemAnchorById?.[itemId];

  return anchor == null ? undefined : { x: anchor[0], y: anchor[1] };
}

function resolvePreservedItemEulerHint(
  layer: IRLayer,
  itemId: string,
  ctx: LayerGenerationContext,
): [number, number, number] {
  return ctx.layerDataById[layer.id]?.itemEulerHintById?.[itemId] ?? [0, 0, 0];
}

export function appendNullLayer(layer: IRLayer, ctx: LayerGenerationContext): void {
  const itemId = createItemId(layer, ctx);
  const layerId = layer.id;
  const itemAnchor = resolvePreservedItemAnchor(layer, itemId, ctx);

  ctx.layerToItemId[layerId] = itemId;
  ctx.layerToMaskTargets[layerId] = [];

  const { delay, layerDuration } = computeLayerTiming(layer, ctx.frameRate, ctx.ir.inPoint);
  const animation = buildTransformAnimation(layer, ctx);
  const position = computeStaticPosition(layer, ctx);
  const endBehavior = layer.endBehavior == null ? EndBehavior.freeze : mapEndBehaviorToGE(layer.endBehavior);

  const objectBindingTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    resolveTimelineEndBehavior(layer, ctx, endBehavior),
    animation,
    ItemType.null,
  );

  const item: GeneratedVFXItemData = {
    id: itemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: layerDuration,
    type: ItemType.null,
    endBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: [],
    transform: {
      ...buildGETransform(
        position, resolvePreservedItemEulerHint(layer, itemId, ctx), resolveTransformBaseScale(layer, ctx, [1, 1, 1]),
      ),
      ...(itemAnchor != null && { anchor: itemAnchor }),
    },
  };

  ctx.collector.items.push(item);
  ctx.itemBindings.push({ itemId, objectBindingTrackId, layerId });
}

export function appendPrecompLayer(layer: IRPrecompLayer, ctx: LayerGenerationContext): void {
  const isTransformParent = ctx.parentLayerIdSet.has(layer.id) &&
    ctx.layerDataById[layer.id]?.sourceHierarchy !== 'single-item';
  const hasAnchor = layer.transform?.anchor != null;
  const anchor = getStaticAnchor3D(layer);
  const needs3DZPivot = hasAnchor && Math.abs(anchor[2]) > 1e-6 && has3DPivotTransform(layer);
  const isSplitPrecomp = isTransformParent || needs3DZPivot;
  const itemId = isSplitPrecomp ? createId() : createItemId(layer, ctx);
  const layerId = layer.id;

  ctx.layerToItemId[layerId] = itemId;

  const { delay, layerDuration } = computeLayerTiming(layer, ctx.frameRate, ctx.ir.inPoint);
  const animation = buildTransformAnimation(layer, ctx);
  const referencedComposition = ctx.compositionById.get(layer.content.compositionId);
  const referencedRatio = ctx.ratioByCompositionId?.get(layer.content.compositionId) ??
    (referencedComposition == null ? ctx.ratio : resolveIRCameraExport(referencedComposition).ratio);
  const fallbackBounds = referencedComposition == null
    ? undefined
    : { x: 0, y: 0, width: referencedComposition.width, height: referencedComposition.height };
  const bounds = getLayerLocalBounds(layer, fallbackBounds);
  const localAnchorX = hasAnchor ? referencedRatio * (anchor[0] - (bounds.x + bounds.width / 2)) : 0;
  const localAnchorY = hasAnchor ? -referencedRatio * (anchor[1] - (bounds.y + bounds.height / 2)) : 0;
  const localAnchorZ = hasAnchor ? -referencedRatio * anchor[2] : 0;
  const staticScaleZ = getStaticScale3DFromIR(layer)[2];
  const position = computeStaticPosition(layer, ctx);
  // Referenced Composition children already use canvas-centered coordinates. Only
  // compensate an Anchor that is explicitly present in the source-neutral model;
  // an absent channel must not synthesize a corner Anchor for GE-origin Precomps.
  const precompPosition: [number, number, number] = [
    position[0] - localAnchorX,
    position[1] - localAnchorY,
    normalizeZero(position[2] + (hasAnchor ? ctx.ratio * staticScaleZ * anchor[2] : 0)),
  ];
  const intrinsicScale = ctx.ratio / referencedRatio;
  const referencedHas3D = ctx.threeDCompositionIds != null
    ? ctx.threeDCompositionIds.has(layer.content.compositionId)
    : (referencedComposition != null && compositionHas3DContent(referencedComposition, ctx.compositionById));
  const intrinsicScaleZ = layer.content.preserve3D === true && referencedHas3D ? intrinsicScale : 1;
  const endBehavior = mapEndBehaviorToGE(
    layer.content.endBehavior ?? referencedComposition?.endBehavior ?? ctx.ir.endBehavior,
  );
  const referencedDuration = referencedComposition != null && referencedComposition.frameRate > 0
    ? roundNumber((referencedComposition.outPoint - referencedComposition.inPoint) / referencedComposition.frameRate, 4)
    : undefined;
  const subCompositionDuration =
    endBehavior === EndBehavior.restart &&
    referencedDuration != null &&
    referencedDuration > 0 &&
    referencedDuration < layerDuration
      ? referencedDuration
      : layerDuration;
  const layerData = ctx.layerDataById[layer.id];
  const outputCompositionId = ctx.precompOutputIdByLayerId.get(layer.id) ?? layer.content.compositionId;
  const maskOrigin: [number, number] = [
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  ];

  if (isSplitPrecomp) {
    const compositionItemId = appendParentPrecompItems({
      layer,
      ctx,
      itemId,
      layerId,
      delay,
      layerDuration,
      subCompositionDuration,
      animation,
      position,
      localAnchorX,
      localAnchorY,
      localAnchorZ,
      intrinsicScale,
      intrinsicScaleZ,
      endBehavior,
      outputCompositionId,
    });

    ctx.layerToMaskTargets[layerId] = [{ itemId: compositionItemId, origin: maskOrigin, ratio: referencedRatio }];

    return;
  }

  ctx.layerToMaskTargets[layerId] = [{ itemId, origin: maskOrigin, ratio: referencedRatio }];

  if (layerData?.positionOverLifetime == null && animation.positionOverLifetime != null) {
    animation.positionOverLifetime = translatePositionOverLifetime(
      animation.positionOverLifetime,
      [-localAnchorX, -localAnchorY, normalizeZero(precompPosition[2] - position[2])],
    );
  }
  if (layerData?.sizeOverLifetime == null && animation.sizeOverLifetime != null) {
    animation.sizeOverLifetime = scaleSizeOverLifetime(
      animation.sizeOverLifetime,
      [intrinsicScale, intrinsicScale, intrinsicScaleZ],
    );
  }

  const objectBindingTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    endBehavior,
    animation,
    ItemType.composition,
    subCompositionDuration,
  );

  const item: GeneratedVFXItemData = {
    id: itemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: layerDuration,
    type: ItemType.composition,
    refId: outputCompositionId,
    endBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: [],
    transform: {
      ...buildGETransform(
        precompPosition,
        resolvePreservedItemEulerHint(layer, itemId, ctx),
        resolveTransformBaseScale(layer, ctx, [intrinsicScale, intrinsicScale, intrinsicScaleZ]),
      ),
      anchor: resolvePreservedItemAnchor(layer, itemId, ctx) ?? { x: localAnchorX, y: localAnchorY },
    },
  };

  ctx.collector.items.push(item);
  ctx.itemBindings.push({ itemId, objectBindingTrackId, layerId });
}

interface ParentPrecompItemsOptions {
  layer: IRPrecompLayer;
  ctx: LayerGenerationContext;
  itemId: string;
  layerId: string;
  delay: number;
  layerDuration: number;
  subCompositionDuration: number;
  animation: TransformAnimation;
  position: [number, number, number];
  localAnchorX: number;
  localAnchorY: number;
  localAnchorZ: number;
  intrinsicScale: number;
  intrinsicScaleZ: number;
  endBehavior: EndBehavior;
  outputCompositionId: string;
}

/**
 * Keep a Precomp's layer transform separate from its internal canvas scale.
 * External Lottie children inherit the former, while referenced Composition
 * content inherits both nodes. The wrapper stays at the authored Position;
 * both content and external children are offset from the authored Anchor.
 */
function appendParentPrecompItems(options: ParentPrecompItemsOptions): string {
  const {
    layer, ctx, itemId, layerId, delay,
    layerDuration, subCompositionDuration, animation, position, localAnchorX, localAnchorY, localAnchorZ,
    intrinsicScale, intrinsicScaleZ, endBehavior, outputCompositionId,
  } = options;
  const layerTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    endBehavior,
    animation,
    ItemType.null,
  );
  const layerItem: GeneratedVFXItemData = {
    id: itemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: layerDuration,
    type: ItemType.null,
    endBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: [],
    transform: {
      ...buildGETransform(
        position, resolvePreservedItemEulerHint(layer, itemId, ctx), resolveTransformBaseScale(layer, ctx, [1, 1, 1]),
      ),
      anchor: resolvePreservedItemAnchor(layer, itemId, ctx) ?? { x: 0, y: 0 },
    },
  };

  const compositionItemId = createItemId(layer, ctx);
  const compositionTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    endBehavior,
    {},
    ItemType.composition,
    subCompositionDuration,
  );
  const compositionItem: GeneratedVFXItemData = {
    id: compositionItemId,
    dataType: DataType.VFXItemData,
    name: `${layer.name ?? layer.id} content`,
    duration: layerDuration,
    type: ItemType.composition,
    refId: outputCompositionId,
    endBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: [],
    transform: {
      ...buildGETransform(
        [
          -intrinsicScale * localAnchorX,
          -intrinsicScale * localAnchorY,
          normalizeZero(-intrinsicScale * localAnchorZ),
        ],
        resolvePreservedItemEulerHint(layer, compositionItemId, ctx),
        [intrinsicScale, intrinsicScale, intrinsicScaleZ],
      ),
      anchor: resolvePreservedItemAnchor(layer, compositionItemId, ctx) ?? { x: 0, y: 0 },
    },
    parentId: itemId,
  };

  ctx.collector.items.push(layerItem, compositionItem);
  ctx.itemBindings.push(
    { itemId, objectBindingTrackId: layerTrackId, layerId },
    { itemId: compositionItemId, objectBindingTrackId: compositionTrackId },
  );

  return compositionItemId;
}

function resolveLayerPlacementBounds(
  layer: IRLayer,
  bounds: IRLocalBounds,
  ctx: LayerGenerationContext,
): IRLocalBounds {
  if (layer.type !== 'text') {
    return bounds;
  }
  const fontAsset = ctx.fontAssetById.get(layer.content.fontAssetId);

  return resolveGETextRuntimeBounds(bounds, layer.content, fontAsset?.style, layer.content.lineHeight);
}

/**
 * Append a null/visual pair. The null owns the layer transform; the child owns
 * anchor-offset visual content.
 */
function appendNullVisualPair(layer: IRLayer, ctx: LayerGenerationContext): void {
  const layerId = layer.id;
  const { delay, layerDuration } = computeLayerTiming(layer, ctx.frameRate, ctx.ir.inPoint);
  const bounds = getLayerLocalBounds(layer);
  const { width: layerWidth, height: layerHeight } = bounds;
  const placementBounds = resolveLayerPlacementBounds(layer, bounds, ctx);

  const nullItemId = createItemId(layer, ctx, 0);
  const nullItemAnchor = resolvePreservedItemAnchor(layer, nullItemId, ctx);

  ctx.layerToItemId[layerId] = nullItemId;

  const nullAnimation = buildTransformAnimation(layer, ctx);
  const nullPosition = computeStaticPosition(layer, ctx);

  const nullTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    EndBehavior.freeze,
    nullAnimation,
    ItemType.null,
  );

  const nullItem: GeneratedVFXItemData = {
    id: nullItemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: layerDuration,
    type: ItemType.null,
    endBehavior: EndBehavior.freeze,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: [],
    transform: {
      ...buildGETransform(
        nullPosition, resolvePreservedItemEulerHint(layer, nullItemId, ctx),
        resolveTransformBaseScale(layer, ctx, [1, 1, 1]),
      ),
      ...(nullItemAnchor != null && { anchor: nullItemAnchor }),
    },
  };

  ctx.collector.items.push(nullItem);
  ctx.itemBindings.push({ itemId: nullItemId, objectBindingTrackId: nullTrackId, layerId });

  if (layer.type === 'shape' && (layer.content?.shapes.length ?? 0) > 0) {
    appendShapeLayerItems(layer, ctx, nullItemId);

    return;
  }

  const childItemId = createItemId(layer, ctx);

  const anchor = getStaticAnchor3D(layer);
  const centerX = layer.type === 'particle' ? 0 : placementBounds.x + placementBounds.width / 2;
  const centerY = layer.type === 'particle' ? 0 : placementBounds.y + placementBounds.height / 2;
  const childPosition: [number, number, number] = [
    normalizeZero(-ctx.ratio * (anchor[0] - centerX)),
    normalizeZero(ctx.ratio * (anchor[1] - centerY)),
    normalizeZero(ctx.ratio * anchor[2]),
  ];

  const childColorAnimation = buildColorAnimation(layer, ctx, ctx.inheritedOpacity);
  const itemEndBehavior = resolveLayerEndBehavior(layer);
  const timelineEndBehavior = resolveTimelineEndBehavior(layer, ctx, itemEndBehavior);
  const childTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    timelineEndBehavior,
    { colorOverLifetime: childColorAnimation },
    mapLayerTypeToGETimelineItemType(layer.type),
  );

  const componentId = appendComponent(layer, childItemId, 0.5, 0.5, ctx);

  if (componentId != null) {
    ctx.layerToComponentId[layerId] = componentId;
  }

  const sizeRatio = layer.type === 'text' ? TEXT_WORLD_UNITS_PER_PIXEL : ctx.ratio;
  // Preserve the visual child's world-width precision when separating size from scale.
  const textScale = layerWidth > 0
    ? roundNumber(ctx.ratio * layerWidth, 4) / (layerWidth * TEXT_WORLD_UNITS_PER_PIXEL)
    : ctx.ratio / TEXT_WORLD_UNITS_PER_PIXEL;
  const childScale: [number, number, number] = layer.type === 'text' ? [textScale, textScale, textScale] : [1, 1, 1];
  const maskRatio = layer.type === 'text' ? ctx.ratio / childScale[0] : ctx.ratio;

  ctx.layerToMaskTargets[layerId] = [{ itemId: childItemId, origin: [centerX, centerY], ratio: maskRatio }];

  const childItemDuration = layer.type === 'particle' && layer.content.duration != null
    ? roundNumber(layer.content.duration / ctx.frameRate, 4)
    : layerDuration;
  const childItem: GeneratedVFXItemData = {
    id: childItemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: childItemDuration,
    type: mapLayerTypeToGEVFXItemType(layer.type),
    endBehavior: itemEndBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: componentId != null ? [toDataPath(componentId)] : [],
    transform: {
      ...buildGETransform(childPosition, resolvePreservedItemEulerHint(layer, childItemId, ctx), childScale),
      anchor: resolvePreservedItemAnchor(layer, childItemId, ctx) ?? { x: 0, y: 0 },
      ...(layer.type !== 'text' || layer.content.sizeMode !== 'auto-width'
        ? { size: { x: roundNumber(sizeRatio * layerWidth, 4), y: roundNumber(sizeRatio * layerHeight, 4) } }
        : {}),
    },
    parentId: nullItemId,
  };

  ctx.collector.items.push(childItem);
  ctx.itemBindings.push({ itemId: childItemId, objectBindingTrackId: childTrackId, layerId });
}

export function appendParentLayer(layer: IRLayer, ctx: LayerGenerationContext): void {
  appendNullVisualPair(layer, ctx);
}

export function appendVisualLayer(layer: IRLayer, ctx: LayerGenerationContext): void {
  const bounds = getLayerLocalBounds(layer);
  const placementBounds = resolveLayerPlacementBounds(layer, bounds, ctx);
  const strategy = resolveLayerGenerationStrategy(layer, ctx.layerDataById[layer.id], placementBounds);

  if (strategy.kind === 'split-null-visual') {
    appendNullVisualPair(layer, ctx);

    return;
  }

  if (layer.type === 'shape' && (layer.content?.shapes.length ?? 0) > 0) {
    const needs3DZPivot = Math.abs(getStaticAnchor3D(layer)[2]) > 1e-6 && has3DPivotTransform(layer);

    if (needs3DZPivot || (layer.parentId != null && hasMultipleShapeItems(layer))) {
      appendNullVisualPair(layer, ctx);

      return;
    }
    appendShapeLayerItems(layer, ctx);

    return;
  }

  const itemId = createItemId(layer, ctx);
  const layerId = layer.id;

  ctx.layerToItemId[layerId] = itemId;

  const { delay, layerDuration } = computeLayerTiming(layer, ctx.frameRate, ctx.ir.inPoint);
  const { width: layerWidth, height: layerHeight } = bounds;
  const sizeRatio = layer.type === 'text' ? TEXT_WORLD_UNITS_PER_PIXEL : ctx.ratio;

  const [anchorScaleX, anchorScaleY] = strategy.anchorScale;
  const [anchorOffsetX, anchorOffsetY, anchorOffsetZ] = strategy.anchorOffset;
  const animation = buildTransformAnimation(layer, ctx);
  const colorAnimation = buildColorAnimation(layer, ctx, ctx.inheritedOpacity);
  const fullAnimation: TransformAnimation = {
    ...animation,
    colorOverLifetime: colorAnimation,
  };

  const rawPosition = computeStaticPosition(layer, ctx, anchorOffsetX, anchorOffsetY, anchorOffsetZ);
  // Particle bounds describe the effect region; scaling the emitter must not translate it like a sprite rectangle.
  const position = layer.type === 'particle'
    ? rawPosition
    : applyScalePositionAdjust(rawPosition, layer, placementBounds, ctx.ratio);
  const unshiftedPosition = computeStaticPosition(layer, ctx, 0, 0);
  const textScale = ctx.ratio / TEXT_WORLD_UNITS_PER_PIXEL;
  const itemScale: [number, number, number] = layer.type === 'text' ? [textScale, textScale, textScale] : [1, 1, 1];
  const layerData = ctx.layerDataById[layer.id];

  if (layerData?.positionOverLifetime == null && fullAnimation.positionOverLifetime != null) {
    fullAnimation.positionOverLifetime = translatePositionOverLifetime(
      fullAnimation.positionOverLifetime,
      [position[0] - unshiftedPosition[0], position[1] - unshiftedPosition[1], position[2] - unshiftedPosition[2]],
    );
  }
  if (layerData?.sizeOverLifetime == null && fullAnimation.sizeOverLifetime != null) {
    fullAnimation.sizeOverLifetime = scaleSizeOverLifetime(fullAnimation.sizeOverLifetime, itemScale);
  }

  const timelineItemType = mapLayerTypeToGETimelineItemType(layer.type);
  const itemEndBehavior = resolveLayerEndBehavior(layer);
  const timelineEndBehavior = resolveTimelineEndBehavior(layer, ctx, itemEndBehavior);
  const objectBindingTrackId = appendTimelineTracks(
    ctx.collector,
    delay,
    layerDuration,
    timelineEndBehavior,
    fullAnimation,
    timelineItemType,
  );

  const componentId = appendComponent(layer, itemId, anchorScaleX, anchorScaleY, ctx);

  ctx.layerToMaskTargets[layerId] = [{
    itemId,
    origin: layer.type === 'particle'
      ? [0, 0]
      : [placementBounds.x + placementBounds.width / 2, placementBounds.y + placementBounds.height / 2],
    ratio: sizeRatio,
  }];

  if (componentId != null) {
    ctx.layerToComponentId[layerId] = componentId;
  }

  const itemDuration = layer.type === 'particle' && layer.content.duration != null
    ? roundNumber(layer.content.duration / ctx.frameRate, 4)
    : layerDuration;
  const item: GeneratedVFXItemData = {
    id: itemId,
    dataType: DataType.VFXItemData,
    name: layer.name ?? layer.id,
    duration: itemDuration,
    type: mapLayerTypeToGEVFXItemType(layer.type),
    endBehavior: itemEndBehavior,
    delay,
    renderLevel: RenderLevel.BPlus,
    components: componentId != null ? [toDataPath(componentId)] : [],
    transform: {
      ...buildGETransform(
        position, resolvePreservedItemEulerHint(layer, itemId, ctx), resolveTransformBaseScale(layer, ctx, itemScale),
      ),
      anchor: resolvePreservedItemAnchor(layer, itemId, ctx) ?? { x: 0, y: 0 },
      ...(layer.type !== 'text' || layer.content.sizeMode !== 'auto-width'
        ? { size: { x: roundNumber(sizeRatio * layerWidth, 4), y: roundNumber(sizeRatio * layerHeight, 4) } }
        : {}),
    },
  };

  ctx.collector.items.push(item);
  ctx.itemBindings.push({ itemId, objectBindingTrackId, layerId });
}

function hasMultipleShapeItems(layer: IRShapeLayer): boolean {
  if (layer.content.shapes.length > 1) {
    return true;
  }
  const shapeData = layer.content.shapes[0];

  if (shapeData == null) {
    return false;
  }
  if (buildShapeRenderStyles(shapeData).length > 1) {
    return true;
  }

  return splitShapeIntoConstantTopologyEpochs(shapeData, layer.time.inFrame, layer.time.outFrame).length > 1;
}

function applyLayerOpacityToRenderStyle(
  renderStyle: ShapeRenderStyle,
  layerOpacity: IRAnimatedProperty<number> | undefined,
  timeContext: { inFrame: number; outFrame: number },
): { renderStyle: ShapeRenderStyle; approximated: boolean } {
  if (layerOpacity == null || isDefaultOpacity(layerOpacity)) {
    return { renderStyle, approximated: false };
  }

  let approximated = false;
  const applyToPaint = (paint: IRShapePaint): IRShapePaint => {
    if (paint.opacity == null) {
      return { ...paint, opacity: layerOpacity };
    }
    const composed = composeAlphaProductProperty(paint.opacity, layerOpacity, timeContext);

    if (composed.approximated) {
      approximated = true;
    }

    return { ...paint, opacity: composed.property };
  };

  return {
    renderStyle: {
      fills: renderStyle.fills.map(applyToPaint),
      strokes: renderStyle.strokes.map(stroke => ({
        ...stroke,
        paint: applyToPaint(stroke.paint),
      })),
    },
    approximated,
  };
}

function resolveEffectiveShapeLayerOpacity(
  inheritedOpacity: IRAnimatedProperty<number> | undefined,
  layerOpacity: IRAnimatedProperty<number> | undefined,
  timeContext: { inFrame: number; outFrame: number },
): { property: IRAnimatedProperty<number> | undefined; approximated: boolean } {
  if (inheritedOpacity == null || isDefaultOpacity(inheritedOpacity)) {
    return {
      property: layerOpacity == null || isDefaultOpacity(layerOpacity) ? undefined : layerOpacity,
      approximated: false,
    };
  }
  if (layerOpacity == null || isDefaultOpacity(layerOpacity)) {
    return { property: inheritedOpacity, approximated: false };
  }

  return composeAlphaProductProperty(inheritedOpacity, layerOpacity, timeContext);
}

function appendShapeLayerItems(
  layer: IRShapeLayer,
  ctx: LayerGenerationContext,
  parentNullItemId?: string,
): void {
  const layerId = layer.id;
  const { delay, layerDuration } = computeLayerTiming(layer, ctx.frameRate, ctx.ir.inPoint);
  // Shape items may omit transform.size. Empty bounds avoid the half-pixel
  // anchor offset introduced by the generic 1×1 fallback.
  const bounds = getLayerLocalBounds(layer, { x: 0, y: 0, width: 0, height: 0 });
  const anchor = getStaticAnchor3D(layer);
  const { anchorOffsetX, anchorOffsetY, anchorOffsetZ } = computeAnchorInfo(layer, bounds);
  const isChildOfNull = parentNullItemId != null;
  const isPreservedNullPair = ctx.layerDataById[layer.id]?.sourceHierarchy === 'null-sprite-pair';
  const animation = isChildOfNull ? {} : buildTransformAnimation(layer, ctx);
  const fullAnimation: TransformAnimation = { ...animation };
  const hasNullPivotBounds =
    isChildOfNull && isPreservedNullPair && layer.localBounds != null && bounds.width > 0 && bounds.height > 0;
  const pivotCenterX = hasNullPivotBounds ? bounds.x + bounds.width / 2 : 0;
  const pivotCenterY = hasNullPivotBounds ? bounds.y + bounds.height / 2 : 0;
  const basePosition: [number, number, number] = isChildOfNull
    ? [0, 0, normalizeZero(ctx.ratio * anchor[2])]
    : computeStaticPosition(layer, ctx, anchorOffsetX, anchorOffsetY, anchorOffsetZ);
  const unshiftedBasePosition: [number, number, number] = isChildOfNull
    ? [0, 0, 0]
    : computeStaticPosition(layer, ctx, 0, 0, 0);
  const blending = mapBlendModeToGE(layer.blendMode);
  const itemEndBehavior = resolveLayerEndBehavior(layer);
  const timelineEndBehavior = resolveTimelineEndBehavior(layer, ctx, itemEndBehavior);
  const disableComponent = shouldDisableComponent(layer, ctx);
  let renderIndex = 0;

  ctx.layerToMaskTargets[layerId] = [];

  // Composition assembly reverses generated Items once. Generate the Shape-local
  // stack top-first so the final GE Item order remains IR bottom-first.
  for (let shapeIndex = layer.content.shapes.length - 1; shapeIndex >= 0; shapeIndex -= 1) {
    const rawShapeData = layer.content.shapes[shapeIndex];
    const topologyEpochs = splitShapeIntoConstantTopologyEpochs(rawShapeData, layer.time.inFrame, layer.time.outFrame);

    for (let epochIndex = topologyEpochs.length - 1; epochIndex >= 0; epochIndex -= 1) {
      const epoch = topologyEpochs[epochIndex];
      const shapeData = epoch.shapeData;
      const isMultiEpoch = topologyEpochs.length > 1;
      const epochTiming = isMultiEpoch
        ? computeLayerTiming(
            { ...layer, time: { inFrame: epoch.inFrame, outFrame: epoch.outFrame } },
            ctx.frameRate,
            ctx.ir.inPoint,
          )
        : { delay, layerDuration };
      const effectiveItemEndBehavior = isMultiEpoch && epochIndex < topologyEpochs.length - 1
        ? EndBehavior.destroy
        : itemEndBehavior;
      const effectiveTimelineEndBehavior = isMultiEpoch && epochIndex < topologyEpochs.length - 1
        ? EndBehavior.destroy
        : timelineEndBehavior;
      const renderStyles = buildShapeRenderStyles(shapeData);
      const preservedLayerData = ctx.layerDataById[layer.id];
      const hasPreservedShapeTransform = shouldRestorePreservedShapeTransform(
        layer,
        renderStyles.length,
        isMultiEpoch,
        preservedLayerData,
      );
      const isPositionAnimated = hasAnimatedVec2Variation(shapeData.position) || hasPreservedShapeTransform;
      const position = isPositionAnimated ? [0, 0] : readInitialShapeProperty(shapeData.position);

      const epochTimeContext = { inFrame: epoch.inFrame, outFrame: epoch.outFrame };
      const effectiveLayerOpacity = resolveEffectiveShapeLayerOpacity(
        ctx.inheritedOpacity,
        layer.transform?.opacity,
        epochTimeContext,
      );

      for (let styleIndex = renderStyles.length - 1; styleIndex >= 0; styleIndex -= 1) {
        const appliedStyle = applyLayerOpacityToRenderStyle(
          renderStyles[styleIndex],
          effectiveLayerOpacity.property,
          epochTimeContext,
        );
        const renderStyle = appliedStyle.renderStyle;

        if (effectiveLayerOpacity.approximated || appliedStyle.approximated) {
          pushShapeDiagnosticOnce({
            diagnostics: ctx.diagnostics,
            compositionId: ctx.ir.id,
            layerId,
            shapeIndex,
            subpath: 'opacity',
            code: 'GE_SHAPE_TRACK_APPROXIMATED',
            feature: 'opacity',
            message:
              'Animated shape layer and paint opacity product exceeded cubic fit precision and was approximated.',
          });
        }
        const currentRenderIndex = renderIndex;
        const shapeItemId = isChildOfNull && isPreservedNullPair
          ? createItemId(layer, ctx)
          : createItemId(layer, ctx, currentRenderIndex);

        renderIndex += 1;
        if (currentRenderIndex === 0 && !isChildOfNull) {
          ctx.layerToItemId[layerId] = shapeItemId;
        }
        ctx.layerToMaskTargets[layerId].push({
          itemId: shapeItemId,
          origin: [position[0] + pivotCenterX, position[1] + pivotCenterY],
          ratio: ctx.ratio,
        });

        const shapeOffsetX = ctx.ratio * (position[0] + pivotCenterX - anchor[0]);
        const shapeOffsetY = -ctx.ratio * (position[1] + pivotCenterY - anchor[1]);
        const shapePosition: [number, number, number] = [
          basePosition[0] + shapeOffsetX,
          basePosition[1] + shapeOffsetY,
          basePosition[2],
        ];

        const sourceComponentId = currentRenderIndex === 0
          ? ctx.layerDataById[layer.id]?.sourceComponentId
          : undefined;
        const shapeComponentId = sourceComponentId != null &&
          !ctx.collector.components.some(component => component.id === sourceComponentId)
          ? sourceComponentId
          : createId();

        const component: GeneratedComponentData = {
          id: shapeComponentId,
          dataType: DataType.ShapeComponent,
          item: toDataPath(shapeItemId),
          ...(disableComponent && { enabled: false }),
          ...buildShapeOptions(
            shapeData,
            ctx.ratio,
            ctx,
            renderStyle,
            layerId,
            shapeIndex,
            epoch.inFrame,
          ),
          renderer: {
            renderMode: RenderMode.MESH,
            ...(blending !== undefined && { blending }),
          },
        };

        // Attach preserved render/mask metadata; multi-epoch items each inherit non-source masks.
        if (currentRenderIndex === 0) {
          copyPreservedMaskToComponent(layer, component, ctx);
          restoreComponentRenderData(layer, component, ctx, {
            renderStyleCount: renderStyles.length,
            isMultiEpoch,
          });
        } else if (isMultiEpoch && !isPreservedTrackMatteSource(preservedLayerData?.mask)) {
          copyPreservedMaskToComponent(layer, component, ctx);
        }

        ctx.collector.components.push(component);
        if (currentRenderIndex === 0) {
          ctx.layerToComponentId[layerId] = shapeComponentId;
        }

        const epochLayer: IRShapeLayer | undefined = isMultiEpoch
          ? { ...layer, time: { inFrame: epoch.inFrame, outFrame: epoch.outFrame } }
          : undefined;
        const epochFullAnimation: TransformAnimation = epochLayer != null
          ? (isChildOfNull ? {} : buildNormalizedTransformAnimation(epochLayer, ctx))
          : fullAnimation;
        const shapeAnimation: TransformAnimation =
          !isChildOfNull &&
          (isMultiEpoch || ctx.layerDataById[layer.id]?.positionOverLifetime == null) &&
          epochFullAnimation.positionOverLifetime != null
            ? {
                ...epochFullAnimation,
                positionOverLifetime: translatePositionOverLifetime(
                  epochFullAnimation.positionOverLifetime,
                  [
                    shapePosition[0] - unshiftedBasePosition[0],
                    shapePosition[1] - unshiftedBasePosition[1],
                    shapePosition[2] - unshiftedBasePosition[2],
                  ],
                ),
              }
            : epochFullAnimation;
        const objectBindingTrackId = appendTimelineTracks(
          ctx.collector,
          epochTiming.delay,
          epochTiming.layerDuration,
          effectiveTimelineEndBehavior,
          shapeAnimation,
          ItemType.shape,
        );
        const componentBinding = appendShapeTimelineTracks({
          collector: ctx.collector,
          itemObjectBindingTrackId: objectBindingTrackId,
          componentId: shapeComponentId,
          shapeData,
          renderStyle,
          ratio: ctx.ratio,
          delay: epochTiming.delay,
          duration: epochTiming.layerDuration,
          endBehavior: effectiveTimelineEndBehavior,
          timeContext: { inFrame: epoch.inFrame, outFrame: epoch.outFrame },
          diagnostics: ctx.diagnostics,
          compositionId: ctx.ir.id,
          layerId,
          shapeIndex,
        });

        const shapeItem: GeneratedVFXItemData = {
          id: shapeItemId,
          dataType: DataType.VFXItemData,
          name: currentRenderIndex === 0
            ? (layer.name ?? layer.id)
            : `${layer.name ?? layer.id}_shape_${currentRenderIndex}`,
          duration: epochTiming.layerDuration,
          type: ItemType.shape,
          endBehavior: effectiveItemEndBehavior,
          delay: epochTiming.delay,
          renderLevel: RenderLevel.BPlus,
          components: [toDataPath(shapeComponentId)],
          transform: {
            ...buildGETransform(
              shapePosition,
              resolvePreservedItemEulerHint(layer, shapeItemId, ctx),
              isChildOfNull || isMultiEpoch ? [1, 1, 1] : resolveTransformBaseScale(layer, ctx, [1, 1, 1]),
            ),
            anchor: resolvePreservedItemAnchor(layer, shapeItemId, ctx) ?? { x: 0, y: 0 },
            ...(hasNullPivotBounds && {
              size: { x: roundNumber(ctx.ratio * bounds.width, 4), y: roundNumber(ctx.ratio * bounds.height, 4) },
            }),
          },
          ...(parentNullItemId != null && { parentId: parentNullItemId }),
        };

        ctx.collector.items.push(shapeItem);
        ctx.itemBindings.push({
          itemId: shapeItemId,
          objectBindingTrackId,
          layerId,
          ...(componentBinding != null && { componentBindings: [componentBinding] }),
          ...(isMultiEpoch && { isTopologyEpoch: true }),
        });
      }
    }
  }
}
