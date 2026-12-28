import type {
  IRColor, IRImageLayer, IRLayer, IRLayerType, IRParticleLayer,
  IRRotation, IRShapeLayer, IRSolidLayer, IRTextLayer, IRTransform, IRVec3,
} from '@galacean/animation-ir';
import { isIRId } from '@galacean/animation-ir/validator';
import { BlendingMode, ItemType, type EndBehavior } from '@galacean/effects-specification';
import { get2dTo3dRatio, TEXT_WORLD_UNITS_PER_PIXEL } from '../../common/coordinate-mapping';
import { resolveGETextRuntimeBounds, rotateAnchorOffsetForParentedVisual } from '../../common/anchor-mapping';
import { createId } from '../../common/id';
import { resolveDataPathId } from '../../common/data-path';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import {
  hasPreservedCustomVertexTrack, hasPreservedShapeTransformTrack,
} from '../../common/shape-timeline-paths';
import { mapEndBehaviorToIR, mapLayerTimingToIR } from '../mapping';
import type { GESceneContext } from '../types';
import { parseOpacityAnimation, parseTransformAnimation } from './animation';
import { parseComponent, parseItemMaskComponent } from './component';
import { parseShapeComponentTimeline } from './parse-shape-timeline';
import { parseComponentTimeline, parseTimeline } from './timeline';
import { parseStaticTransform } from './transform';
import type { EffectsLayerPreservedData } from '../../preserved-data';

export interface ParsedItemLayer {
  layer: IRLayer;
  preservedData: EffectsLayerPreservedData;
  placementBounds?: IRLayer['localBounds'];
}

/** Parse one GE item and its referenced component data into an IR layer. */
export function parseItemToLayer(
  item: Record<string, unknown>,
  itemId: string,
  ctx: GESceneContext,
): ParsedItemLayer | undefined {
  const name = typeof item['name'] === 'string' ? item['name'] : undefined;
  const GEType = item['type'] as ItemType;
  let rawTransformPreservedData: EffectsLayerPreservedData | undefined;

  const timeline = parseTimeline(itemId, ctx);
  const delay = timeline?.delay ?? (item['delay'] as number) ?? 0;
  const duration = timeline?.duration ?? (item['duration'] as number) ?? 0;

  const time = mapLayerTimingToIR(delay, duration, ctx.frameRate, ctx.inPoint);

  const componentData = parseComponent(
    item,
    ctx,
    time.outFrame - time.inFrame,
  );
  const visible = (item['visible'] as boolean | undefined) !== false && (componentData?.enabled ?? true);
  const topLevelRefId = typeof item['refId'] === 'string' ? item['refId'] : undefined;
  let type: IRLayerType | undefined;

  if (GEType === ItemType.null && topLevelRefId == null) {
    type = 'null';
  } else if (componentData?.type === 'text' || GEType === ItemType.text) {
    type = 'text';
  } else if (componentData?.type === 'shape' || GEType === ItemType.shape) {
    type = 'shape';
  } else if (componentData?.type === 'particle' || GEType === ItemType.particle) {
    type = 'particle';
  } else if (componentData?.type === 'image') {
    type = 'image';
  } else if (GEType === ItemType.composition || topLevelRefId != null) {
    type = 'precomp';
  } else if (componentData?.spriteStartColor != null) {
    type = 'solid';
  } else if (GEType === ItemType.sprite) {
    type = 'solid';
  }

  if (type == null) {
    return undefined;
  }
  if (type === 'particle' && componentData?.particle == null) {
    return undefined;
  }
  const precompCompositionId = typeof topLevelRefId === 'string'
    ? ctx.compositionIdBySourceId.get(topLevelRefId)
    : undefined;

  if (type === 'precomp' && precompCompositionId == null) {
    return undefined;
  }

  const precompReferencedSize = type === 'precomp' && typeof topLevelRefId === 'string'
    ? ctx.compositionSizeBySourceId.get(topLevelRefId)
    : undefined;
  const layerEndBehavior = type === 'precomp'
    ? undefined
    : mapEndBehaviorToIR(item['endBehavior'] as EndBehavior | undefined);

  const itemTransform = item['transform'] as Record<string, unknown> | undefined;
  const itemAnchor = readItemAnchor(itemTransform);
  const itemEulerHint = readItemEulerHint(itemTransform);
  const itemSize = readItemSize(itemTransform);
  const sizeRatio = type === 'text' ? TEXT_WORLD_UNITS_PER_PIXEL : ctx.ratio;
  const textBounds = type === 'text' ? componentData?.textBounds : undefined;
  const localBounds: IRLayer['localBounds'] = itemSize != null
    ? {
        x: 0,
        y: 0,
        width: Math.abs(itemSize.x) / sizeRatio,
        height: Math.abs(itemSize.y) / sizeRatio,
      }
    : textBounds ?? (type === 'precomp' && precompReferencedSize != null
      ? { x: 0, y: 0, width: precompReferencedSize.width, height: precompReferencedSize.height }
      : type === 'particle'
      ? { x: 0, y: 0, width: ctx.width, height: ctx.height }
      : undefined);
  let resolvedLocalBounds = localBounds;

  if (type === 'particle' && itemSize == null) {
    ctx.diagnostics.push({
      code: 'GE_PARTICLE_BOUNDS_DEFAULTED',
      severity: 'info',
      action: 'approximated',
      path: `$.items[id=${JSON.stringify(itemId)}].transform.size`,
      sourceId: itemId,
      feature: 'localBounds',
      message: 'Particle item has no display size; Composition bounds were used as source-neutral authoring bounds.',
    });
  }
  const precompReferencedRatio = type === 'precomp'
    ? (precompReferencedSize?.ratio ??
      (localBounds != null && localBounds.width > 0 && localBounds.height > 0
        ? get2dTo3dRatio(localBounds.width, localBounds.height)
        : ctx.ratio))
    : ctx.ratio;
  const precompIntrinsicScale = type === 'precomp' && precompReferencedRatio > 0
    ? ctx.ratio / precompReferencedRatio
    : 1;
  const precompLocalAnchor: [number, number] = type === 'precomp' ? (itemAnchor ?? [0, 0]) : [0, 0];
  const rawItemPosition = isRecord(itemTransform?.['position']) ? itemTransform['position'] : undefined;
  const baseWorldPosition: [number, number, number] = [
    (typeof rawItemPosition?.['x'] === 'number' ? rawItemPosition['x'] : 0) + precompLocalAnchor[0],
    (typeof rawItemPosition?.['y'] === 'number' ? rawItemPosition['y'] : 0) + precompLocalAnchor[1],
    typeof rawItemPosition?.['z'] === 'number' ? rawItemPosition['z'] : 0,
  ];
  const effectiveItemTransform = type === 'precomp'
    ? {
        ...(itemTransform ?? {}),
        position: { x: baseWorldPosition[0], y: baseWorldPosition[1], z: baseWorldPosition[2] },
      }
    : itemTransform;
  let transform: IRTransform | undefined;

  if (effectiveItemTransform != null) {
    const staticChannels = parseStaticTransform(effectiveItemTransform, ctx);

    transform = { ...staticChannels };

    if (type === 'text') {
      const scale = transform.scale?.type === 'static' ? transform.scale.value : [1, 1, 1];
      const ratio = TEXT_WORLD_UNITS_PER_PIXEL / ctx.ratio;
      const value: [number, number, number] = [scale[0] * ratio, scale[1] * ratio, scale[2] * ratio];

      if (value.every(axis => Math.abs(axis - 1) < 1e-6)) {
        delete transform.scale;
      } else {
        transform.scale = { type: 'static', value };
      }
    }
  }

  // Normalize supported channels and preserve raw GE payloads for unsupported encodings.
  if (timeline?.transformAsset != null) {
    const transformAsset = timeline.transformAsset;
    const animationBaseWorldPosition: readonly [number, number, number] = [
      precompLocalAnchor[0],
      precompLocalAnchor[1],
      0,
    ];
    const rawPositionOverLifetime = transformAsset['positionOverLifetime'] as Record<string, unknown> | undefined;
    const animationChannels = parseTransformAnimation(
      transformAsset,
      time.inFrame,
      time.outFrame,
      ctx,
      animationBaseWorldPosition,
    );

    if (transform == null) {
      transform = {};
    }

    if (animationChannels.rotation != null) {
      const mergedRotation = omitZeroStaticRotationAxes({
        ...transform.rotation,
        ...animationChannels.rotation,
      });

      if (mergedRotation == null) {
        delete transform.rotation;
      } else {
        transform.rotation = mergedRotation;
      }
    }
    const basePosition: IRVec3 = transform.position?.type === 'static'
      ? transform.position.value
      : [ctx.width / 2, ctx.height / 2, 0];

    if (animationChannels.position != null) {
      transform.position = animationChannels.position;
    }
    const baseScale: IRVec3 = transform.scale?.type === 'static' ? transform.scale.value : [1, 1, 1];

    if (animationChannels.scale != null) {
      const scale = animationChannels.scale;
      const textInverseFactor = type === 'text' ? TEXT_WORLD_UNITS_PER_PIXEL / ctx.ratio : 1;
      const mapAbsolute = (value: IRVec3): IRVec3 => [
        value[0] * textInverseFactor,
        value[1] * textInverseFactor,
        value[2] * textInverseFactor,
      ];

      if (scale.type === 'static') {
        const mapped = mapAbsolute(scale.value);

        if (mapped.every(axis => Math.abs(axis - 1) < 1e-6)) {
          delete transform.scale;
        } else {
          transform.scale = { type: 'static', value: mapped };
        }
      } else {
        transform.scale = {
          ...scale,
          keyframes: scale.keyframes.map(keyframe => ({
            ...keyframe,
            value: mapAbsolute(keyframe.value),
            ...(keyframe.endValue != null && { endValue: mapAbsolute(keyframe.endValue) }),
          })),
        };
      }
    }

    const preservedTransformData: EffectsLayerPreservedData = {};
    const rawRotationOverLifetime = transformAsset['rotationOverLifetime'] as Record<string, unknown> | undefined;
    const rawSizeOverLifetime = transformAsset['sizeOverLifetime'] as Record<string, unknown> | undefined;

    if (rawPositionOverLifetime != null && Object.keys(rawPositionOverLifetime).length > 0) {
      preservedTransformData.positionOverLifetime = rawPositionOverLifetime;
      preservedTransformData.transformBasePosition = [...basePosition];
    }
    if (rawRotationOverLifetime != null && Object.keys(rawRotationOverLifetime).length > 0) {
      preservedTransformData.rotationOverLifetime = rawRotationOverLifetime;
    }
    if (rawSizeOverLifetime != null && Object.keys(rawSizeOverLifetime).length > 0) {
      preservedTransformData.sizeOverLifetime = rawSizeOverLifetime;
      preservedTransformData.transformBaseScale = [...baseScale];
    }

    if (Object.keys(preservedTransformData).length > 0) {
      rawTransformPreservedData = preservedTransformData;
    }
  }

  if (type === 'precomp' && precompIntrinsicScale > 0 && Math.abs(precompIntrinsicScale - 1) > 1e-6) {
    const normalizeScale = (value: IRVec3): IRVec3 => [
      value[0] / precompIntrinsicScale,
      value[1] / precompIntrinsicScale,
      value[2],
    ];

    if (rawTransformPreservedData?.transformBaseScale != null) {
      rawTransformPreservedData.transformBaseScale = normalizeScale(rawTransformPreservedData.transformBaseScale);
    }

    const currentScale = transform?.scale ?? { type: 'static' as const, value: [1, 1, 1] as IRVec3 };

    if (currentScale.type === 'static') {
      const normalizedValue = normalizeScale(currentScale.value);

      if (normalizedValue.every(axis => Math.abs(axis - 1) < 1e-6)) {
        delete transform?.scale;
      } else {
        transform = { ...transform, scale: { type: 'static', value: normalizedValue } };
      }
    } else {
      transform = {
        ...transform,
        scale: {
          ...currentScale,
          keyframes: currentScale.keyframes.map(keyframe => ({
            ...keyframe,
            value: normalizeScale(keyframe.value),
            ...(keyframe.endValue != null && { endValue: normalizeScale(keyframe.endValue) }),
          })),
        },
      };
    }
  }

  if (type !== 'particle' && itemSize != null && (itemSize.x < 0 || itemSize.y < 0)) {
    const signs = [Math.sign(itemSize.x), Math.sign(itemSize.y), 1];
    const scale = transform?.scale ?? { type: 'static' as const, value: [1, 1, 1] as [number, number, number] };
    const reflect = (value: [number, number, number]): [number, number, number] =>
      [value[0] * signs[0], value[1] * signs[1], value[2]];

    if (rawTransformPreservedData?.transformBaseScale != null) {
      rawTransformPreservedData.transformBaseScale = reflect(rawTransformPreservedData.transformBaseScale);
    }
    transform = {
      ...transform,
      scale: scale.type === 'static'
        ? { ...scale, value: reflect(scale.value) }
        : { ...scale, keyframes: scale.keyframes.map(keyframe => ({
            ...keyframe, value: reflect(keyframe.value),
            ...(keyframe.endValue != null && { endValue: reflect(keyframe.endValue) }),
          })) },
    };
  }

  let rawColorOverLifetime: Record<string, unknown> | undefined;

  if (type !== 'particle' && type !== 'shape' && timeline?.spriteColorAsset != null) {
    const opacity = parseOpacityAnimation(timeline.spriteColorAsset, time.inFrame, time.outFrame);

    if (opacity != null) {
      if (transform == null) {
        transform = {};
      }
      transform.opacity = opacity;
    }

    const rawColor = timeline.spriteColorAsset['colorOverLifetime'] as Record<string, unknown> | undefined;

    if (rawColor != null && Object.keys(rawColor).length > 0) {
      rawColorOverLifetime = rawColor;
    }
  }

  // Renderer anchor metadata preserves the IR anchor relative to normalized local bounds.
  // Item position carries GE's bounds-center compensation for every visual layer, including Text.
  let visualPlacementBounds = localBounds;

  if (type === 'precomp' && localBounds != null) {
    const anchorX = localBounds.x + localBounds.width / 2 + precompLocalAnchor[0] / precompReferencedRatio;
    const anchorY = localBounds.y + localBounds.height / 2 - precompLocalAnchor[1] / precompReferencedRatio;

    if (transform == null) {
      transform = {};
    }

    transform.anchor = {
      type: 'static',
      value: [anchorX, anchorY, 0],
    };
  } else if (type !== 'null' && type !== 'particle' && localBounds != null) {
    const textFontStyle = type === 'text' && componentData?.text != null
      ? ctx.fontAssetById.get(componentData.text.fontAssetId)?.style
      : undefined;
    let placementBounds = localBounds;

    if (type === 'text' && componentData?.text != null) {
      const runtimeFromTextBounds = textBounds != null
        ? resolveGETextRuntimeBounds(textBounds, componentData.text, textFontStyle)
        : undefined;
      const fontOffset = runtimeFromTextBounds != null && textBounds != null
        ? runtimeFromTextBounds.width - textBounds.width
        : 0;
      // Native GE scenes may serialize `item.transform.size.x` already including italic `fontOffset`;
      // avoid adding `fontOffset` a second time and restore unpadded `textBounds.width` on `layer.localBounds`.
      const sizeAlreadyIncludesFontOffset =
        itemSize != null &&
        textBounds != null &&
        runtimeFromTextBounds != null &&
        fontOffset > 1e-3 &&
        Math.abs(localBounds.width - runtimeFromTextBounds.width) <= Math.min(0.5, fontOffset * 0.5) &&
        Math.abs(localBounds.width - runtimeFromTextBounds.width) < Math.abs(localBounds.width - textBounds.width);

      if (sizeAlreadyIncludesFontOffset && textBounds != null) {
        resolvedLocalBounds = { ...localBounds, width: textBounds.width };
      }

      placementBounds = sizeAlreadyIncludesFontOffset && textBounds != null
        ? {
            x: localBounds.x,
            y: localBounds.y,
            width: localBounds.width,
            height: Math.max(localBounds.height, textBounds.height),
          }
        : resolveGETextRuntimeBounds(
            localBounds,
            componentData.text,
            textFontStyle,
            textBounds?.height ?? localBounds.height,
          );
    }
    visualPlacementBounds = placementBounds;
    const layerWidth = placementBounds.width;
    const layerHeight = placementBounds.height;
    const anchorScale = componentData?.anchorScale ?? [0.5, 0.5];
    const anchorInfo = deriveAnchorFromScale(anchorScale, placementBounds);
    const { anchorX, anchorY } = anchorInfo;
    const [anchorOffsetX, anchorOffsetY] = rotateAnchorOffsetForParentedVisual(
      type,
      typeof item['parentId'] === 'string',
      transform,
      anchorInfo.anchorOffsetX,
      anchorInfo.anchorOffsetY,
    );

    if (transform == null) {
      transform = {};
    }

    transform.anchor = {
      type: 'static',
      value: [anchorX, anchorY, 0],
    };

    // Undo the anchor and static-scale position compensation applied during GE generation.
    const position = transform.position;

    if (position != null) {
      const scale =
        transform.scale?.type === 'static' && Array.isArray(transform.scale.value)
          ? transform.scale.value
          : [1, 1, 1];
      const scaleX = scale[0] ?? 1;
      const scaleY = scale[1] ?? 1;
      const anchorDiffX = anchorX - (placementBounds.x + layerWidth / 2);
      const anchorDiffY = anchorY - (placementBounds.y + layerHeight / 2);
      const anchorOffCenter = Math.abs(anchorDiffX) > 0.5 || Math.abs(anchorDiffY) > 0.5;
      const hasStaticScale = !(scaleX === 1 && scaleY === 1);

      let scaleAdjustX = 0;
      let scaleAdjustY = 0;

      if (hasStaticScale && anchorOffCenter && layerWidth > 0 && layerHeight > 0) {
        scaleAdjustX = anchorDiffX * (1 - scaleX);
        scaleAdjustY = anchorDiffY * (1 - scaleY);
      }

      const totalX = anchorOffsetX + scaleAdjustX;
      const totalY = anchorOffsetY + scaleAdjustY;

      if (rawTransformPreservedData?.transformBasePosition != null) {
        const basePos = rawTransformPreservedData.transformBasePosition;

        if (Math.abs(totalX) > 1e-6 || Math.abs(totalY) > 1e-6) {
          rawTransformPreservedData.transformBasePosition = [
            basePos[0] - totalX,
            basePos[1] - totalY,
            basePos[2],
          ];
        }
      }

      if (position.type === 'static') {
        if (Math.abs(totalX) > 1e-6 || Math.abs(totalY) > 1e-6) {
          transform.position = subtractStaticPositionOffset(position, totalX, totalY);
        }
      } else if (Math.abs(totalX) > 1e-6 || Math.abs(totalY) > 1e-6) {
        transform.position = {
          type: 'keyframed',
          keyframes: position.keyframes.map(kf => ({
            ...kf,
            value: [kf.value[0] - totalX, kf.value[1] - totalY, kf.value[2]],
            ...(kf.endValue != null && {
              endValue: [kf.endValue[0] - totalX, kf.endValue[1] - totalY, kf.endValue[2]] as IRVec3,
            }),
          })),
        };
      }
    }
  }

  const text = componentData?.text;
  const solidLayerColor: IRColor | undefined =
    type === 'solid' ? (componentData?.spriteStartColor ?? [1, 1, 1, 1]) : undefined;

  const layer = {
    id: isIRId(itemId) ? itemId : createId(),
    ...(name != null && { name }),
    type,
    time,
    ...(layerEndBehavior != null && { endBehavior: layerEndBehavior }),
    visible,
    transform,
    localBounds: resolvedLocalBounds,
  } as IRLayer;

  if (type === 'image' && componentData?.imageAssetId != null) {
    const rawItemDuration = typeof item['duration'] === 'number' && Number.isFinite(item['duration']) &&
      item['duration'] > 0
      ? item['duration']
      : undefined;
    const rawCycleSeconds = componentData.componentDuration ?? rawItemDuration;
    const rawCycleFrames = rawCycleSeconds != null
      ? Math.round(rawCycleSeconds * ctx.frameRate * 1000) / 1000
      : undefined;
    const activationFrames = time.outFrame - time.inFrame;
    const spriteSheet = componentData.imageSpriteSheet != null
      ? {
          ...componentData.imageSpriteSheet,
          ...(rawCycleFrames != null && rawCycleFrames > 0 &&
            Math.abs(rawCycleFrames - activationFrames) > 1e-6 && { cycleFrames: rawCycleFrames }),
        }
      : undefined;

    (layer as IRImageLayer).content = {
      assetId: componentData.imageAssetId,
      ...(componentData.imageSourceRect != null && { sourceRect: componentData.imageSourceRect }),
      ...(spriteSheet != null && { spriteSheet }),
    };
  }
  if (solidLayerColor != null) {
    (layer as IRSolidLayer).content = { color: solidLayerColor };
  }
  if (type === 'text' && text != null) {
    (layer as IRTextLayer).content = text;
  }
  const GEComponentId = componentData?.GEComponentId;
  const sourceComponent = GEComponentId == null ? undefined : ctx.componentById.get(GEComponentId);
  let consumedShapeTrackIds: ReadonlySet<string> | undefined;

  if (type === 'shape') {
    const rawShapes = componentData?.shapes ?? [];

    if (rawShapes.length === 1 && GEComponentId != null && sourceComponent != null) {
      const applied = parseShapeComponentTimeline({
        shape: rawShapes[0],
        component: sourceComponent,
        componentId: GEComponentId,
        inFrame: time.inFrame,
        outFrame: time.outFrame,
        fillIndexMap: componentData?.shapeFillIndexMap,
        strokeIndexMap: componentData?.shapeStrokeIndexMap,
        ctx,
      });

      (layer as IRShapeLayer).content = { shapes: [applied.shape] };
      consumedShapeTrackIds = applied.consumedTrackIds;
    } else {
      (layer as IRShapeLayer).content = { shapes: rawShapes };
    }
  }
  if (type === 'particle' && componentData?.particle != null) {
    (layer as IRParticleLayer).content = componentData.particle;
  }
  if (componentData?.blendMode != null) {
    layer.blendMode = componentData.blendMode;
  }
  const maskOriginBounds = type === 'text' ? visualPlacementBounds : localBounds;
  const maskOrigin: [number, number] = type === 'shape' || type === 'particle'
    ? [0, 0]
    : maskOriginBounds != null
      ? [maskOriginBounds.x + maskOriginBounds.width / 2, maskOriginBounds.y + maskOriginBounds.height / 2]
      : [0, 0];
  const maskRatio = type === 'precomp'
    ? precompReferencedRatio
    : type === 'text'
      ? TEXT_WORLD_UNITS_PER_PIXEL
      : ctx.ratio;
  const parsedMaskComponent = parseItemMaskComponent(item, itemId, maskOrigin, maskRatio, ctx);

  if (parsedMaskComponent.masks != null) {
    layer.masks = parsedMaskComponent.masks;
  }
  const normalizedMaskIdSet = new Set(parsedMaskComponent.normalizedComponentIds);
  const rawMask = componentData?.rawMask;
  const sourceRenderer = type !== 'particle' ? sourceComponent?.['renderer'] : undefined;
  const renderer = isRecord(sourceRenderer) ? normalizeJSONValue(sourceRenderer) : undefined;

  if (renderer != null) {
    delete renderer['anchor'];
    if (componentData?.blendMode != null || renderer['blending'] === BlendingMode.ALPHA) {
      delete renderer['blending'];
    }
    delete renderer['texture'];
  }
  const geometry = sourceComponent?.['geometry'];
  const additionalComponentIds = Array.isArray(item['components']) ? item['components'].flatMap(reference => {
    const id = resolveDataPathId(reference);

    return id != null && id !== GEComponentId && !normalizedMaskIdSet.has(id) && ctx.componentById.has(id) ? [id] : [];
  }) : [];
  const componentTimeline = GEComponentId == null
    ? undefined
    : parseComponentTimeline(GEComponentId, ctx, consumedShapeTrackIds);
  const customShapeGeometry =
    hasPreservedCustomVertexTrack(componentTimeline) &&
    sourceComponent != null &&
    Array.isArray(sourceComponent['points']) &&
    Array.isArray(sourceComponent['shapes'])
      ? normalizeJSONValue({
          points: sourceComponent['points'],
          ...(Array.isArray(sourceComponent['easingIns']) && { easingIns: sourceComponent['easingIns'] }),
          ...(Array.isArray(sourceComponent['easingOuts']) && { easingOuts: sourceComponent['easingOuts'] }),
          shapes: sourceComponent['shapes'],
        })
      : undefined;
  const shapeTransform = hasPreservedShapeTransformTrack(componentTimeline)
    ? (isRecord(sourceComponent?.['transform'])
        ? normalizeJSONValue(sourceComponent['transform'])
        : {
            position: { x: 0, y: 0, z: 0 },
            eulerHint: { x: 0, y: 0, z: 0 },
            scale: { x: 1, y: 1, z: 1 },
          })
    : undefined;

  if (type === 'precomp' && precompCompositionId != null) {
    const referencedStartFrame = typeof topLevelRefId === 'string'
      ? (ctx.compositionStartFrameBySourceId.get(topLevelRefId) ?? 0)
      : 0;
    const subCompositionOffsetSeconds =
      timeline?.subCompositionStart != null && delay > timeline.subCompositionStart + 1e-6
        ? delay - timeline.subCompositionStart
        : 0;
    const sourceStartFrame =
      Math.round((referencedStartFrame + subCompositionOffsetSeconds * ctx.frameRate) * 1000) / 1000;
    const precompEndBehavior = mapEndBehaviorToIR(item['endBehavior'] as EndBehavior | undefined);

    (layer as Extract<IRLayer, { type: 'precomp' }>).content = {
      compositionId: precompCompositionId,
      clipToBounds: false,
      ...(precompEndBehavior != null && { endBehavior: precompEndBehavior }),
    };
    if (Math.abs(sourceStartFrame) > 1e-6) {
      (layer as Extract<IRLayer, { type: 'precomp' }>).time.sourceStartFrame = sourceStartFrame;
    }
  }

  const preservedData: EffectsLayerPreservedData = {
    sourceHierarchy: 'single-item',
    ...(additionalComponentIds.length > 0 && { additionalComponentIds }),
    ...(typeof item['duration'] === 'number' && Number.isFinite(item['duration']) && (
      item['duration'] !== duration || (typeof item['delay'] === 'number' && item['delay'] !== delay)
    ) && { itemTiming: { duration: item['duration'], delay: typeof item['delay'] === 'number' ? item['delay'] : 0 } }),
    ...(renderer != null && { renderer }),
    ...(isRecord(geometry) && { geometry: normalizeJSONValue(geometry) }),
    ...(customShapeGeometry != null && { customShapeGeometry }),
    ...(shapeTransform != null && { shapeTransform }),
    ...(componentTimeline != null && { componentTimeline }),
    sourceItemIds: [itemId],
    ...(itemAnchor != null && { itemAnchorById: { [itemId]: itemAnchor } }),
    ...(itemEulerHint != null && rawTransformPreservedData?.rotationOverLifetime != null && {
      itemEulerHintById: { [itemId]: itemEulerHint },
    }),
    ...(rawTransformPreservedData ?? {}),
    ...(rawColorOverLifetime != null && { colorOverLifetime: rawColorOverLifetime }),
    ...(type !== 'solid' && componentData?.spriteStartColor != null && {
      spriteStartColor: componentData.spriteStartColor,
    }),
    ...(componentData?.spriteTexture != null && { spriteTexture: componentData.spriteTexture }),
    ...(componentData?.spriteSplits != null && { spriteSplits: componentData.spriteSplits }),
    ...(componentData?.textureSheetAnimation != null && {
      textureSheetAnimation: componentData.textureSheetAnimation,
    }),
    ...(GEComponentId != null && { sourceComponentId: GEComponentId }),
    ...(rawMask != null && { mask: rawMask }),
    ...(componentData?.rawParticleContent != null && {
      particleContent: componentData.rawParticleContent,
    }),
    ...(timeline?.activationEndBehavior != null && {
      timelineEndBehavior: timeline.activationEndBehavior,
    }),
  };

  return {
    layer,
    preservedData,
    ...(visualPlacementBounds != null && { placementBounds: visualPlacementBounds }),
  };
}

interface DerivedAnchorInfo {
  anchorX: number;
  anchorY: number;
  anchorOffsetX: number;
  anchorOffsetY: number;
}

export function readItemSize(itemTransform: Record<string, unknown> | undefined): { x: number; y: number } | undefined {
  const size = itemTransform?.['size'];

  if (!isRecord(size)) {
    return undefined;
  }

  const x = size['x'];
  const y = size['y'];

  return typeof x === 'number' && Number.isFinite(x) && x !== 0 && typeof y === 'number' && Number.isFinite(y) && y !== 0
    ? { x, y }
    : undefined;
}

function readItemAnchor(itemTransform: Record<string, unknown> | undefined): [number, number] | undefined {
  const anchor = itemTransform?.['anchor'];

  if (!isRecord(anchor)) {
    return undefined;
  }

  const x = anchor['x'];
  const y = anchor['y'];

  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
    return undefined;
  }

  return Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6 ? [x, y] : undefined;
}

function readItemEulerHint(itemTransform: Record<string, unknown> | undefined): [number, number, number] | undefined {
  const eulerHint = itemTransform?.['eulerHint'];

  if (!isRecord(eulerHint)) {
    return undefined;
  }

  const x = eulerHint['x'];
  const y = eulerHint['y'];
  const z = eulerHint['z'];

  if (
    typeof x !== 'number' || !Number.isFinite(x) ||
    typeof y !== 'number' || !Number.isFinite(y) ||
    typeof z !== 'number' || !Number.isFinite(z)
  ) {
    return undefined;
  }

  return Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6 || Math.abs(z) > 1e-6 ? [x, y, z] : undefined;
}

function deriveAnchorFromScale(
  anchorScale: [number, number],
  bounds: NonNullable<IRLayer['localBounds']>,
): DerivedAnchorInfo {
  const { x, y, width, height } = bounds;
  const localAnchorX = anchorScale[0] * width;
  const localAnchorY = anchorScale[1] * height;

  return {
    anchorX: x + localAnchorX,
    anchorY: y + localAnchorY,
    anchorOffsetX: -(localAnchorX - width / 2),
    anchorOffsetY: -(localAnchorY - height / 2),
  };
}

function omitZeroStaticRotationAxes(rotation: IRRotation): IRRotation | undefined {
  const x = omitZeroStaticRotation(rotation.x);
  const y = omitZeroStaticRotation(rotation.y);
  const z = omitZeroStaticRotation(rotation.z);

  if (x == null && y == null && z == null) {
    return undefined;
  }

  return {
    ...(x != null && { x }),
    ...(y != null && { y }),
    ...(z != null && { z }),
  };
}

function omitZeroStaticRotation(channel: IRRotation['z']): IRRotation['z'] {
  return channel?.type === 'static' && Math.abs(channel.value) <= 1e-6 ? undefined : channel;
}

function subtractStaticPositionOffset(
  position: Extract<NonNullable<IRTransform['position']>, { type: 'static' }>,
  offsetX: number,
  offsetY: number,
): Extract<NonNullable<IRTransform['position']>, { type: 'static' }> {
  return {
    type: 'static',
    value: [position.value[0] - offsetX, position.value[1] - offsetY, position.value[2] ?? 0],
  };
}
