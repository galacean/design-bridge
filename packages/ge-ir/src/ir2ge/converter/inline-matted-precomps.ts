import {
  IREndBehavior, IRMatteMode, IRPaintType, IRShapePrimitiveType,
  type IRAnimatedProperty, type IRComposition, type IRLayer, type IRLayerMatte,
  type IRNullLayer, type IRPrecompLayer, type IRPropertyValue, type IRShape,
  type IRShapeLayer, type IRShapePaint, type IRShapeTrimPath,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { scaleIRParticleScalar } from '../../common/particle-expression';
import type { GECompositionSourceBinding } from '../../preserved-data';
import { hasAnimatedOpacity, multiplyOpacityProperties } from './opacity';

interface ExpandedMattedPrecompComposition {
  ir: IRComposition;
  extraMattesByLayerId: Map<string, IRLayerMatte[]>;
  inlinedPrecompIds: Set<string>;
}

/**
 * Inlines pure-IR, non-looping matted Precomp layers into their owning composition under a Null container.
 *
 * GE runtime isolates `EffectsObjectServer` ID resolution per composition instantiation context, so a
 * component inside a sub-composition cannot reference a `trackMatte` source in a parent composition.
 * When `clipToBounds` is enabled, a hidden rectangular shape layer parented to the Null container is
 * added as an extra geometry track matte so GE's `MaskProcessor` clips descendants to both the parent
 * matte and the precomp bounds. Inlining remains restricted to pure-IR precomps without preserved GE
 * bindings, own masks, stretch, or Freeze endBehavior that a Null container cannot faithfully reproduce.
 */
export function expandMattedPrecompLayers(
  composition: IRComposition,
  compositionById: ReadonlyMap<string, IRComposition>,
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
  diagnostics?: ConversionDiagnostic[],
): ExpandedMattedPrecompComposition {
  const extraMattesByLayerId = new Map<string, IRLayerMatte[]>();
  const inlinedPrecompIds = new Set<string>();
  const rootVisited = new Set([composition.id]);
  const inlineableIds = new Set<string>();
  const externalParentIds = new Set<string>();

  for (const layer of composition.layers) {
    if (layer.parentId != null) {
      externalParentIds.add(layer.parentId);
    }
    if (canInlineMattedPrecomp(
      layer,
      composition.id,
      composition.frameRate,
      compositionById,
      rootVisited,
      compositionBindings,
    )) {
      inlineableIds.add(layer.id);
    }
  }

  if (inlineableIds.size === 0) {
    return { ir: composition, extraMattesByLayerId, inlinedPrecompIds };
  }

  const expandedLayers: IRLayer[] = [];

  for (const layer of composition.layers) {
    if (!inlineableIds.has(layer.id) || layer.type !== 'precomp' || layer.matte == null) {
      expandedLayers.push(layer);
      continue;
    }
    const referenced = compositionById.get(layer.content.compositionId);

    if (referenced == null) {
      expandedLayers.push(layer);
      continue;
    }

    inlinedPrecompIds.add(layer.id);
    appendInlinedPrecompLayers({
      owningCompositionId: composition.id,
      precompLayer: layer,
      referenced,
      parentFrameRate: composition.frameRate,
      hasExternalChildren: externalParentIds.has(layer.id),
      inheritedMattes: [layer.matte],
      compositionById,
      compositionBindings,
      diagnostics,
      visitedCompIds: new Set([composition.id, referenced.id]),
      targetLayers: expandedLayers,
      extraMattesByLayerId,
    });
  }

  return {
    ir: { ...composition, layers: expandedLayers },
    extraMattesByLayerId,
    inlinedPrecompIds,
  };
}

function hasIncompatiblePrecompInliningFeatures(
  layer: IRPrecompLayer,
  referenced: IRComposition,
  parentFrameRate: number,
  owningCompId: string | undefined,
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
): boolean {
  const effectiveEndBehavior = layer.content.endBehavior ?? referenced.endBehavior;
  const frameScale = referenced.frameRate > 0 ? parentFrameRate / referenced.frameRate : 1;
  const sourceStart = layer.time.sourceStartFrame ?? referenced.inPoint;
  const referencedEndInParent = layer.time.inFrame + (referenced.outPoint - sourceStart) * frameScale;
  const extendsBeyondReferencedWindow =
    sourceStart < referenced.inPoint - 1e-6 ||
    layer.time.outFrame > referencedEndInParent + 1e-6;

  if (
    effectiveEndBehavior === IREndBehavior.Loop ||
    layer.content.endBehavior === IREndBehavior.Freeze ||
    layer.endBehavior === IREndBehavior.Loop ||
    layer.endBehavior === IREndBehavior.Freeze ||
    (effectiveEndBehavior === IREndBehavior.Freeze && extendsBeyondReferencedWindow) ||
    (layer.masks?.length ?? 0) > 0 ||
    (layer.time.stretch != null && Math.abs(layer.time.stretch - 1) > 1e-6)
  ) {
    return true;
  }
  if (layer.content.clipToBounds === true) {
    const boundsWidth = layer.localBounds?.width ?? referenced.width;
    const boundsHeight = layer.localBounds?.height ?? referenced.height;

    if (boundsWidth <= 0 || boundsHeight <= 0) {
      return true;
    }
  }
  if (
    (owningCompId != null && compositionBindings?.[owningCompId]?.layerDataById[layer.id] != null) ||
    compositionBindings?.[referenced.id] != null
  ) {
    return true;
  }
  // Child Freeze semantics cannot be bounded to precompLayer.time.outFrame once flattened into parent.
  if (referenced.layers.some(child => child.endBehavior === IREndBehavior.Freeze)) {
    return true;
  }

  return false;
}

function canInlineMattedPrecomp(
  layer: IRLayer,
  owningCompId: string,
  parentFrameRate: number,
  compositionById: ReadonlyMap<string, IRComposition>,
  visitedCompIds: ReadonlySet<string>,
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
): layer is IRPrecompLayer {
  if (layer.type !== 'precomp' || layer.matte == null || layer.matte.mode === IRMatteMode.Luminance) {
    return false;
  }
  const referenced = compositionById.get(layer.content.compositionId);

  if (referenced == null || visitedCompIds.has(referenced.id)) {
    return false;
  }

  return !hasIncompatiblePrecompInliningFeatures(
    layer,
    referenced,
    parentFrameRate,
    owningCompId,
    compositionBindings,
  );
}

function canInlineNestedPrecomp(
  layer: IRPrecompLayer,
  referenced: IRComposition,
  parentFrameRate: number,
  visitedCompIds: ReadonlySet<string>,
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
): boolean {
  if (visitedCompIds.has(referenced.id) || layer.matte?.mode === IRMatteMode.Luminance) {
    return false;
  }

  return !hasIncompatiblePrecompInliningFeatures(
    layer,
    referenced,
    parentFrameRate,
    undefined,
    compositionBindings,
  );
}

function appendInlinedPrecompLayers(options: {
  owningCompositionId: string;
  precompLayer: IRPrecompLayer;
  referenced: IRComposition;
  parentFrameRate: number;
  hasExternalChildren: boolean;
  inheritedMattes: readonly IRLayerMatte[];
  compositionById: ReadonlyMap<string, IRComposition>;
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>;
  diagnostics?: ConversionDiagnostic[];
  visitedCompIds: ReadonlySet<string>;
  targetLayers: IRLayer[];
  extraMattesByLayerId: Map<string, IRLayerMatte[]>;
}): void {
  const {
    owningCompositionId,
    precompLayer,
    referenced,
    parentFrameRate,
    hasExternalChildren,
    inheritedMattes,
    compositionById,
    compositionBindings,
    diagnostics,
    visitedCompIds,
    targetLayers,
    extraMattesByLayerId,
  } = options;

  // Match `appendPrecompLayer`: an omitted anchor centers the referenced composition at `position`,
  // while keeping `[0, 0, 0]` on `precompLayer.id` when external sibling layers are parented to it.
  const boundsX = precompLayer.localBounds?.x ?? 0;
  const boundsY = precompLayer.localBounds?.y ?? 0;
  const boundsWidth = precompLayer.localBounds?.width ?? referenced.width;
  const boundsHeight = precompLayer.localBounds?.height ?? referenced.height;
  const idPrefix = `${precompLayer.id}::`;
  const needsSeparateInnerAnchor = precompLayer.transform?.anchor == null && hasExternalChildren;
  const centeredAnchor = {
    type: 'static' as const,
    value: [boundsX + boundsWidth / 2, boundsY + boundsHeight / 2, 0] as [number, number, number],
  };
  const containerTransform = {
    ...precompLayer.transform,
    ...(!needsSeparateInnerAnchor && { anchor: precompLayer.transform?.anchor ?? centeredAnchor }),
    opacity: { type: 'static' as const, value: 1 },
  };
  const containerLayer: IRNullLayer = {
    id: precompLayer.id,
    ...(precompLayer.name != null && { name: precompLayer.name }),
    type: 'null',
    time: { inFrame: precompLayer.time.inFrame, outFrame: precompLayer.time.outFrame },
    ...(precompLayer.parentId != null && { parentId: precompLayer.parentId }),
    visible: precompLayer.visible,
    transform: containerTransform,
  };

  targetLayers.push(containerLayer);

  let contentParentId = containerLayer.id;

  if (needsSeparateInnerAnchor) {
    const innerContainerLayer: IRNullLayer = {
      id: `${idPrefix}__content__`,
      type: 'null',
      time: { inFrame: precompLayer.time.inFrame, outFrame: precompLayer.time.outFrame },
      parentId: containerLayer.id,
      visible: precompLayer.visible,
      transform: {
        position: { type: 'static', value: [0, 0, 0] },
        anchor: centeredAnchor,
        opacity: { type: 'static', value: 1 },
      },
    };

    targetLayers.push(innerContainerLayer);
    contentParentId = innerContainerLayer.id;
  }

  const frameScale = referenced.frameRate > 0 ? parentFrameRate / referenced.frameRate : 1;
  const sourceStart = precompLayer.time.sourceStartFrame ?? referenced.inPoint;
  const mapFrame = (frame: number): number => precompLayer.time.inFrame + (frame - sourceStart) * frameScale;
  const effectivePrecompIn = Math.max(precompLayer.time.inFrame, mapFrame(referenced.inPoint));
  const effectivePrecompOut = Math.min(precompLayer.time.outFrame, mapFrame(referenced.outPoint));
  const needsFrameMap = Math.abs(frameScale - 1) > 1e-6 || Math.abs(precompLayer.time.inFrame - sourceStart) > 1e-6;
  const rawLayerById = new Map(referenced.layers.map(child => [child.id, child] as const));
  const activeInWindowIds = new Set<string>();

  for (const rawChild of referenced.layers) {
    const mappedIn = Math.max(effectivePrecompIn, mapFrame(rawChild.time.inFrame));
    const mappedOut = Math.min(effectivePrecompOut, mapFrame(rawChild.time.outFrame));

    if (mappedOut > mappedIn) {
      activeInWindowIds.add(rawChild.id);
    }
  }

  // Iteratively prune non-inverted matte targets whose source does not survive (handles chained mattes).
  const survivingIds = new Set<string>(activeInWindowIds);
  let pruned = true;

  while (pruned) {
    pruned = false;
    for (const id of Array.from(survivingIds)) {
      const rawChild = rawLayerById.get(id);

      if (
        rawChild?.matte != null &&
        !survivingIds.has(rawChild.matte.sourceLayerId) &&
        rawChild.matte.inverted !== true
      ) {
        // A non-inverted matte whose source layer is completely outside the active window masks to 0 alpha.
        survivingIds.delete(id);
        pruned = true;
      }
    }
  }

  const survivingMatteSourceIds = new Set<string>();

  for (const id of survivingIds) {
    const rawChild = rawLayerById.get(id);

    if (rawChild?.matte != null && survivingIds.has(rawChild.matte.sourceLayerId)) {
      survivingMatteSourceIds.add(rawChild.matte.sourceLayerId);
    }
  }

  // Keep clipped-out parent ancestors as non-renderable Null containers so surviving children stay attached.
  const requiredAncestorIds = new Set<string>();

  for (const survivingId of survivingIds) {
    let cursor = rawLayerById.get(survivingId)?.parentId;

    while (cursor != null && !survivingIds.has(cursor) && !requiredAncestorIds.has(cursor)) {
      requiredAncestorIds.add(cursor);
      cursor = rawLayerById.get(cursor)?.parentId;
    }
  }

  const effectiveInheritedMattes: IRLayerMatte[] = [...inheritedMattes];

  if (precompLayer.content.clipToBounds === true && survivingIds.size > 0) {
    const clipBoundsLayer = buildClipBoundsMatteLayer(
      `${idPrefix}__clip-bounds__`,
      `${precompLayer.name ?? precompLayer.id}_clip_bounds`,
      contentParentId,
      precompLayer.time.inFrame,
      precompLayer.time.outFrame,
      boundsX,
      boundsY,
      boundsWidth,
      boundsHeight,
    );

    targetLayers.push(clipBoundsLayer);
    effectiveInheritedMattes.push({
      sourceLayerId: clipBoundsLayer.id,
      mode: IRMatteMode.Geometry,
    });
  }

  let emittedOpacityApproxDiag = false;
  const precompOpacityAnimated = hasAnimatedOpacity(precompLayer.transform?.opacity);

  const nestedExternalParents = new Set<string>();

  for (const rawChild of referenced.layers) {
    if (rawChild.parentId != null) {
      nestedExternalParents.add(rawChild.parentId);
    }
  }

  for (const rawChild of referenced.layers) {
    const unclippedIn = mapFrame(rawChild.time.inFrame);
    const mappedIn = Math.max(effectivePrecompIn, unclippedIn);
    const mappedOut = Math.min(effectivePrecompOut, mapFrame(rawChild.time.outFrame));
    const remappedId = `${idPrefix}${rawChild.id}`;

    if (!survivingIds.has(rawChild.id)) {
      if (!requiredAncestorIds.has(rawChild.id)) {
        continue;
      }
      const ancestorNull: IRNullLayer = {
        id: remappedId,
        ...(rawChild.name != null && { name: rawChild.name }),
        type: 'null',
        time: { inFrame: precompLayer.time.inFrame, outFrame: precompLayer.time.outFrame },
        parentId: rawChild.parentId != null ? `${idPrefix}${rawChild.parentId}` : contentParentId,
        visible: false,
        ...(rawChild.transform != null && { transform: structuredClone(rawChild.transform) }),
      };

      if (needsFrameMap) {
        remapLayerKeyframes(ancestorNull, mapFrame, frameScale);
      }
      targetLayers.push(ancestorNull);
      continue;
    }

    const cloned = structuredClone(rawChild);

    cloned.id = remappedId;
    cloned.parentId = cloned.parentId != null ? `${idPrefix}${cloned.parentId}` : contentParentId;
    cloned.visible = cloned.visible && precompLayer.visible;
    cloned.time = {
      ...cloned.time,
      inFrame: mappedIn,
      outFrame: mappedOut,
    };
    if (cloned.type === 'precomp' && mappedIn > unclippedIn + 1e-6) {
      const nestedReferenced = compositionById.get(cloned.content.compositionId);

      if (nestedReferenced != null) {
        const trimmedInReferenced = (mappedIn - unclippedIn) / frameScale;
        const nestedScale = referenced.frameRate > 0 ? nestedReferenced.frameRate / referenced.frameRate : 1;
        const nestedStretch = cloned.time.stretch != null && Math.abs(cloned.time.stretch) > 1e-9
          ? cloned.time.stretch
          : 1;
        const baseSourceStart = cloned.time.sourceStartFrame ?? nestedReferenced.inPoint;

        cloned.time.sourceStartFrame = baseSourceStart + (trimmedInReferenced * nestedScale) / nestedStretch;
      }
    }
    if (cloned.matte != null) {
      if (survivingIds.has(cloned.matte.sourceLayerId)) {
        cloned.matte = { ...cloned.matte, sourceLayerId: `${idPrefix}${cloned.matte.sourceLayerId}` };
      } else {
        // Inverted matte against an inactive (0-alpha) source evaluates to `1 - 0 = 1` across the active window.
        delete cloned.matte;
      }
    }
    if (needsFrameMap) {
      remapLayerKeyframes(cloned, mapFrame, frameScale);
    }

    if (precompLayer.transform?.opacity != null) {
      if (
        !emittedOpacityApproxDiag &&
        precompOpacityAnimated &&
        cloned.type !== 'null' &&
        cloned.type !== 'precomp' &&
        hasAnimatedOpacity(cloned.transform?.opacity)
      ) {
        emittedOpacityApproxDiag = true;
        diagnostics?.push({
          code: 'GE_PRECOMP_OPACITY_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          path:
            `$.compositions[id=${JSON.stringify(owningCompositionId)}]` +
            `.layers[id=${JSON.stringify(precompLayer.id)}].transform.opacity`,
          sourceId: precompLayer.id,
          feature: 'precomp-opacity',
          message: 'Animated Precomp and child opacity curves were multiplied at their keyframe boundaries.',
        });
      }
      const mergedOpacity = multiplyOpacityProperties(
        precompLayer.transform.opacity,
        cloned.transform?.opacity,
        mappedIn,
        mappedOut,
      );

      if (mergedOpacity != null) {
        cloned.transform = { ...cloned.transform, opacity: mergedOpacity };
      }
    }

    if (cloned.type === 'precomp') {
      const nestedReferenced = compositionById.get(cloned.content.compositionId);

      if (
        nestedReferenced != null &&
        canInlineNestedPrecomp(cloned, nestedReferenced, parentFrameRate, visitedCompIds, compositionBindings)
      ) {
        const nestedMattes = cloned.matte != null
          ? [...effectiveInheritedMattes, cloned.matte]
          : effectiveInheritedMattes;
        const nextVisited = new Set(visitedCompIds);

        nextVisited.add(nestedReferenced.id);
        appendInlinedPrecompLayers({
          owningCompositionId: referenced.id,
          precompLayer: cloned,
          referenced: nestedReferenced,
          parentFrameRate,
          hasExternalChildren: nestedExternalParents.has(rawChild.id),
          inheritedMattes: nestedMattes,
          compositionById,
          compositionBindings,
          diagnostics,
          visitedCompIds: nextVisited,
          targetLayers,
          extraMattesByLayerId,
        });
        continue;
      }
    }

    targetLayers.push(cloned);
    if (!survivingMatteSourceIds.has(rawChild.id)) {
      extraMattesByLayerId.set(remappedId, [...effectiveInheritedMattes]);
    }
  }
}

function buildClipBoundsMatteLayer(
  id: string,
  name: string,
  parentId: string,
  inFrame: number,
  outFrame: number,
  boundsX: number,
  boundsY: number,
  boundsWidth: number,
  boundsHeight: number,
): IRShapeLayer {
  return {
    id,
    name,
    type: 'shape',
    time: { inFrame, outFrame },
    parentId,
    visible: false,
    transform: {
      position: { type: 'static', value: [boundsX + boundsWidth / 2, boundsY + boundsHeight / 2, 0] },
      anchor: { type: 'static', value: [0, 0, 0] },
      scale: { type: 'static', value: [1, 1, 1] },
      rotation: { z: { type: 'static', value: 0 } },
      opacity: { type: 'static', value: 1 },
    },
    content: {
      shapes: [{
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: { type: 'static', value: boundsWidth },
        height: { type: 'static', value: boundsHeight },
        fills: [{
          type: IRPaintType.Solid,
          color: { type: 'static', value: [1, 1, 1, 1] },
          opacity: { type: 'static', value: 1 },
        }],
        strokes: [],
      }],
    },
  };
}

function remapAnimatedPropertyFrames<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  mapFrame: (frame: number) => number,
): void {
  if (property == null || property.type !== 'keyframed') {
    return;
  }
  for (const kf of property.keyframes) {
    kf.frame = mapFrame(kf.frame);
  }
}

function remapPaintKeyframes(paint: IRShapePaint, mapFrame: (frame: number) => number): void {
  remapAnimatedPropertyFrames(paint.opacity, mapFrame);
  if (paint.type === 'solid') {
    remapAnimatedPropertyFrames(paint.color, mapFrame);
  } else if (paint.type !== 'texture') {
    remapAnimatedPropertyFrames(paint.gradientStops, mapFrame);
    remapAnimatedPropertyFrames(paint.gradientStart, mapFrame);
    remapAnimatedPropertyFrames(paint.gradientEnd, mapFrame);
  }
}

function remapTrimKeyframes(trimPath: IRShapeTrimPath | undefined, mapFrame: (frame: number) => number): void {
  if (trimPath == null) {
    return;
  }
  remapAnimatedPropertyFrames(trimPath.start, mapFrame);
  remapAnimatedPropertyFrames(trimPath.end, mapFrame);
  remapAnimatedPropertyFrames(trimPath.offset, mapFrame);
}

function remapShapeKeyframes(shape: IRShape, mapFrame: (frame: number) => number): void {
  remapAnimatedPropertyFrames(shape.position, mapFrame);
  remapTrimKeyframes(shape.trimPath, mapFrame);
  for (const fill of shape.fills) {
    remapPaintKeyframes(fill, mapFrame);
  }
  for (const stroke of shape.strokes) {
    remapAnimatedPropertyFrames(stroke.width, mapFrame);
    remapPaintKeyframes(stroke.paint, mapFrame);
  }
  switch (shape.primitiveType) {
    case 'custom':
      remapAnimatedPropertyFrames(shape.customPaths, mapFrame);

      break;
    case 'rectangle':
      remapAnimatedPropertyFrames(shape.width, mapFrame);
      remapAnimatedPropertyFrames(shape.height, mapFrame);
      remapAnimatedPropertyFrames(shape.cornerRadius, mapFrame);

      break;
    case 'ellipse':
      remapAnimatedPropertyFrames(shape.xRadius, mapFrame);
      remapAnimatedPropertyFrames(shape.yRadius, mapFrame);

      break;
    case 'polygon':
      remapAnimatedPropertyFrames(shape.radius, mapFrame);
      remapAnimatedPropertyFrames(shape.roundness, mapFrame);

      break;
    case 'star':
      remapAnimatedPropertyFrames(shape.innerRadius, mapFrame);
      remapAnimatedPropertyFrames(shape.outerRadius, mapFrame);
      remapAnimatedPropertyFrames(shape.innerRoundness, mapFrame);
      remapAnimatedPropertyFrames(shape.outerRoundness, mapFrame);

      break;
  }
}

function remapLayerKeyframes(
  layer: IRLayer,
  mapFrame: (frame: number) => number,
  frameScale: number,
): void {
  if (layer.transform != null) {
    remapAnimatedPropertyFrames(layer.transform.position, mapFrame);
    remapAnimatedPropertyFrames(layer.transform.scale, mapFrame);
    remapAnimatedPropertyFrames(layer.transform.opacity, mapFrame);
    remapAnimatedPropertyFrames(layer.transform.rotation?.x, mapFrame);
    remapAnimatedPropertyFrames(layer.transform.rotation?.y, mapFrame);
    remapAnimatedPropertyFrames(layer.transform.rotation?.z, mapFrame);
  }
  if (layer.type === 'image' && layer.content.spriteSheet?.cycleFrames != null && Math.abs(frameScale - 1) > 1e-6) {
    layer.content = {
      ...layer.content,
      spriteSheet: {
        ...layer.content.spriteSheet,
        cycleFrames: layer.content.spriteSheet.cycleFrames * frameScale,
      },
    };
  } else if (layer.type === 'shape') {
    for (const shape of layer.content.shapes) {
      remapShapeKeyframes(shape, mapFrame);
    }
  } else if (layer.type === 'particle' && Math.abs(frameScale - 1) > 1e-6) {
    const content = layer.content;

    if (content.duration != null) {
      content.duration *= frameScale;
    }
    if (content.startDelay != null) {
      const scaledDelay = scaleIRParticleScalar(content.startDelay, frameScale);

      if (scaledDelay.type !== 'curve') {
        content.startDelay = scaledDelay;
      }
    }
    content.startLifetime = scaleIRParticleScalar(content.startLifetime, frameScale);
    if (content.emission.bursts != null) {
      content.emission = {
        ...content.emission,
        bursts: content.emission.bursts.map(burst => ({
          ...burst,
          frameOffset: burst.frameOffset * frameScale,
          repeatIntervalFrames: burst.repeatIntervalFrames * frameScale,
        })),
      };
    }
    if (content.trails != null) {
      content.trails = {
        ...content.trails,
        lifetime: scaleIRParticleScalar(content.trails.lifetime, frameScale),
      };
    }
  }
}
