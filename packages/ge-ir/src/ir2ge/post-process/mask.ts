/**
 * Generate GE 3.10 MaskComponent data for masked IR layers and clipped Precomps.
 */
import { IRMaskMode, type IRComposition, type IRLayer, type IRMask } from '@galacean/animation-ir';
import {
  DataType,
  MaskOperation,
  type MaskComponentData,
  type MaskPathData,
  type PathMaskData,
} from '@galacean/effects-specification';
import { toDataPath } from '../../common/data-path';
import { resolveIRCameraExport } from '../../common/camera-mapping';
import { TEXT_WORLD_UNITS_PER_PIXEL } from '../../common/coordinate-mapping';
import { createId } from '../../common/id';
import { roundNumber } from '../../common/math';
import { getLayerLocalBounds, getStaticAnchor } from '../converter/transform';
import { buildRuntimeMaskGeometry, compareMaskContainment } from '../../common/mask-geometry';
import type {
  ECSCollector,
  GeneratedComponentData,
  GeneratedVFXItemData,
  MaskTargetItemBinding,
} from '../types';

/** Resolve stable IR Layer IDs to generated items and mask target spaces. */
export interface MaskLayerLookup {
  getItemId(layerId: string): string | undefined;
  getMaskTargets?(layerId: string): readonly MaskTargetItemBinding[] | undefined;
}

export function applyMasks(
  ir: IRComposition,
  collector: ECSCollector,
  ratio: number,
  lookup: MaskLayerLookup,
  compositionById: ReadonlyMap<string, IRComposition> = new Map([[ir.id, ir]]),
  ratioByCompositionId?: ReadonlyMap<string, number>,
): void {
  const itemById = new Map<string, GeneratedVFXItemData>();

  for (const item of collector.items) {
    itemById.set(item.id, item);
  }
  const componentById = new Map<string, GeneratedComponentData>();

  for (const component of collector.components) {
    componentById.set(component.id, component);
  }

  for (const layer of ir.layers) {
    const resolvedMasks = resolveLayerMasks(layer, compositionById, ratio, ratioByCompositionId);

    if (resolvedMasks.length === 0) {
      continue;
    }

    const targets = resolveLayerMaskTargets(
      layer,
      lookup,
      itemById,
      compositionById,
      ratio,
      ratioByCompositionId,
    );

    for (const target of targets) {
      const targetItem = itemById.get(target.itemId);

      if (targetItem == null) {
        continue;
      }
      const pathMasks = resolvedMasks
        .filter(mask => mask.path.points.length > 0)
        .map(mask => buildPathMaskData(mask, target.origin, target.ratio));

      if (pathMasks.length === 0) {
        continue;
      }
      appendMaskComponentToItem(targetItem, pathMasks, collector, componentById);
    }
  }
}

function resolveLayerMaskTargets(
  layer: IRLayer,
  lookup: MaskLayerLookup,
  itemById: ReadonlyMap<string, GeneratedVFXItemData>,
  compositionById: ReadonlyMap<string, IRComposition>,
  fallbackRatio: number,
  ratioByCompositionId?: ReadonlyMap<string, number>,
): readonly MaskTargetItemBinding[] {
  const explicit = lookup.getMaskTargets?.(layer.id);

  if (explicit != null) {
    return explicit;
  }
  const itemId = lookup.getItemId(layer.id);

  if (itemId == null || !itemById.has(itemId)) {
    return [];
  }

  return [{
    itemId,
    origin: resolveFallbackMaskOrigin(layer, compositionById),
    ratio: resolveFallbackMaskRatio(layer, compositionById, fallbackRatio, ratioByCompositionId),
  }];
}

function resolveFallbackMaskOrigin(
  layer: IRLayer,
  compositionById: ReadonlyMap<string, IRComposition>,
): [number, number] {
  if (layer.type === 'precomp') {
    const referenced = compositionById.get(layer.content.compositionId);
    const bounds = layer.localBounds ?? (referenced == null
      ? undefined
      : { x: 0, y: 0, width: referenced.width, height: referenced.height });

    return bounds == null ? [0, 0] : [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
  }
  if (layer.localBounds != null) {
    const bounds = getLayerLocalBounds(layer);

    return [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
  }

  return getStaticAnchor(layer);
}

function resolveFallbackMaskRatio(
  layer: IRLayer,
  compositionById: ReadonlyMap<string, IRComposition>,
  fallbackRatio: number,
  ratioByCompositionId?: ReadonlyMap<string, number>,
): number {
  if (layer.type === 'precomp') {
    const precomputed = ratioByCompositionId?.get(layer.content.compositionId);

    if (precomputed != null) {
      return precomputed;
    }
    const referenced = compositionById.get(layer.content.compositionId);

    if (referenced != null && referenced.width > 0 && referenced.height > 0) {
      // A Precomp mask is expressed in the referenced canvas' local pixels and inherits
      // the Precomp item's intrinsicScale (parentRatio / referencedRatio), so use the
      // exact camera ratio of the referenced Composition.
      return resolveIRCameraExport(referenced).ratio;
    }
  }
  if (layer.type === 'text') {
    return TEXT_WORLD_UNITS_PER_PIXEL;
  }

  return fallbackRatio;
}

function resolveLayerMasks(
  layer: IRLayer,
  compositionById: ReadonlyMap<string, IRComposition>,
  fallbackRatio: number,
  ratioByCompositionId?: ReadonlyMap<string, number>,
): IRMask[] {
  const resolved = [...(layer.masks ?? [])];

  if (layer.type === 'precomp' && layer.content.clipToBounds) {
    const referenced = compositionById.get(layer.content.compositionId);
    const width = layer.localBounds?.width ?? referenced?.width;
    const height = layer.localBounds?.height ?? referenced?.height;

    if (width != null && height != null && width > 0 && height > 0) {
      const clipMask = buildClipMask(width, height, resolved.length > 0 ? IRMaskMode.Intersect : IRMaskMode.Add);
      const origin = resolveFallbackMaskOrigin(layer, compositionById);
      const maskRatio = resolveFallbackMaskRatio(layer, compositionById, fallbackRatio, ratioByCompositionId);

      if (!isClipMaskRedundant(resolved, clipMask, maskRatio, origin)) {
        resolved.push(clipMask);
      }
    }
  }

  return resolved;
}

function isClipMaskRedundant(
  authoredMasks: readonly IRMask[],
  clipMask: IRMask,
  ratio: number,
  origin: [number, number],
): boolean {
  if (authoredMasks.length !== 1) {
    return false;
  }
  const authored = authoredMasks[0];

  if (authored == null || resolveGEMaskInverted(authored)) {
    return false;
  }
  const authoredGeometry = buildRuntimeMaskGeometry(authored, ratio, origin);
  const clipGeometry = buildRuntimeMaskGeometry({ ...clipMask, mode: IRMaskMode.Add }, ratio, origin);
  const containment = compareMaskContainment(authoredGeometry, clipGeometry);

  return containment === 'source-contains-existing' || containment === 'equal';
}

function buildClipMask(width: number, height: number, mode: IRMaskMode): IRMask {
  return {
    mode,
    path: {
      points: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
      inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
      outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
      closed: true,
    },
  };
}

function mapMaskModeToGE(mode: IRMaskMode): MaskOperation {
  switch (mode) {
    case IRMaskMode.Add:
      return MaskOperation.Add;
    case IRMaskMode.Subtract:
      return MaskOperation.Subtract;
    case IRMaskMode.Intersect:
      return MaskOperation.Intersect;
  }
}

function buildPathMaskData(
  mask: IRMask,
  coordinateOrigin: [number, number],
  ratio: number,
): PathMaskData {
  const path = mask.path;
  const points: MaskPathData['points'] = [];
  const easingIns: MaskPathData['easingIns'] = [];
  const easingOuts: MaskPathData['easingOuts'] = [];
  const indexes: MaskPathData['shapes'][number]['indexes'] = [];

  for (let pointIndex = 0; pointIndex < path.points.length; pointIndex++) {
    const point = path.points[pointIndex];
    const easingIn = path.inTangents[pointIndex];
    const easingOut = path.outTangents[pointIndex];

    points.push({
      x: roundNumber((point.x - coordinateOrigin[0]) * ratio, 4),
      y: roundNumber(-(point.y - coordinateOrigin[1]) * ratio, 4),
    });
    easingIns.push({
      x: roundNumber((easingIn?.x ?? 0) * ratio, 4),
      y: roundNumber(-(easingIn?.y ?? 0) * ratio, 4),
    });
    easingOuts.push({
      x: roundNumber((easingOut?.x ?? 0) * ratio, 4),
      y: roundNumber(-(easingOut?.y ?? 0) * ratio, 4),
    });
    indexes.push({ point: pointIndex, easingIn: pointIndex, easingOut: pointIndex });
  }

  return {
    id: createId(),
    operation: mapMaskModeToGE(mask.mode),
    ...(mask.inverted === true && { inverted: true }),
    path: {
      points,
      easingIns,
      easingOuts,
      shapes: [{ close: path.closed, indexes }],
    },
  };
}

function appendMaskComponentToItem(
  item: GeneratedVFXItemData,
  pathMasks: PathMaskData[],
  collector: ECSCollector,
  componentById: Map<string, GeneratedComponentData>,
): void {
  const existingRef = item.components?.find(
    ref => componentById.get(ref.id)?.dataType === DataType.MaskComponent,
  );

  if (existingRef != null) {
    const existing = componentById.get(existingRef.id);

    if (existing != null && Array.isArray(existing['masks'])) {
      (existing['masks'] as PathMaskData[]).push(...pathMasks);

      return;
    }
  }

  const maskComponentId = createId();
  const maskComponent: MaskComponentData & GeneratedComponentData = {
    id: maskComponentId,
    dataType: DataType.MaskComponent,
    item: toDataPath(item.id),
    masks: pathMasks,
  };

  collector.components.push(maskComponent);
  componentById.set(maskComponentId, maskComponent);
  item.components = [...(item.components ?? []), toDataPath(maskComponentId)];
}

/** Fold the source-neutral Mask operation and path polarity into one GE reference direction. */
export function resolveGEMaskInverted(mask: Pick<IRMask, 'mode' | 'inverted'>): boolean {
  return mask.mode === IRMaskMode.Subtract ? mask.inverted !== true : mask.inverted === true;
}
