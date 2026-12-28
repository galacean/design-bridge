import type { IRAnimatedProperty, IRAsset, IRComposition, IRLayer, IRScene } from '@galacean/animation-ir';
import { DataType, ValueType } from '@galacean/effects-specification';
import {
  perspectivesMatch, resolveGECameraMapping, resolveIRCameraExport, type IRCameraExportResult,
} from './common/camera-mapping';
import { visitDataPathReferences } from './common/data-path';
import { parseRawGEBurstOffsetsByIndex } from './common/parse-particle-fields';
import { scaleIRParticleScalar } from './common/particle-expression';
import { areIRValuesClose, parseLegacyParticleNumber } from './common/particle-math';
import { compositionHas3DContent } from './common/spatial-analysis';
import {
  invalidateEffectsLayerPreservedData,
  type EffectsLayerPreservedDataInvalidationTarget,
} from './layer-preserved-data';
import { scaleParticleValue } from './particle/sample-particle-values';
import {
  assertGEToIRPreservedDataMatchesScene,
  type EffectsLayerPreservedData, type GECompositionSourceBinding, type GEToIRPreservedData,
} from './preserved-data';

/** A retained GE field invalidated by an IR edit; IDs refer to the baseline IR Composition and Layer. */
export interface GEToIRPreservedDataChange {
  /** IR composition containing the edited layer. */
  compositionId: string;
  /** ID of the edited IR layer. */
  layerId: string;
  /** Path of the invalidated preserved field. */
  field: string;
}

/** Optional reporting of GE fields invalidated during preserved-data reconciliation. */
export interface UpdateGEToIRPreservedDataOptions {
  /** Reports field invalidations synchronously; callback errors propagate to the caller. */
  onChange?: (change: GEToIRPreservedDataChange) => void;
}

/**
 * Reconcile paired GE data against IR edits, returning a cloned sidecar without mutating any input.
 * Conflicting GE fields and deleted bindings are removed so retained values do not override the edits on export.
 *
 * @param baselineScene - Original IR paired with preservedData.
 * @param updatedScene - Edited IR with retained identities for existing Compositions and Layers.
 * @param preservedData - Sidecar returned by the original convertGEToIR call.
 * @param options - Optional callback for invalidated preserved fields.
 * @returns Reconciled sidecar to pass to convertIRToGE with updatedScene.
 */
const CAMERA_RATIO_EPSILON = 1e-9;

interface ReconcileLayerContext {
  baselineScene: IRScene;
  updatedScene: IRScene;
  baselineCompositionById: ReadonlyMap<string, IRComposition>;
  updatedCompositionById: ReadonlyMap<string, IRComposition>;
  baselineCameraById: ReadonlyMap<string, IRCameraExportResult>;
  updatedCameraById: ReadonlyMap<string, IRCameraExportResult>;
  baselineBindings: Readonly<Record<string, GECompositionSourceBinding>>;
  hostProjectionChanged: boolean;
  hostRatioChanged: boolean;
}

export function updateGEToIRPreservedData(
  baselineScene: IRScene,
  updatedScene: IRScene,
  preservedData: GEToIRPreservedData,
  options: UpdateGEToIRPreservedDataOptions = {},
): GEToIRPreservedData {
  assertGEToIRPreservedDataMatchesScene(baselineScene, preservedData);

  const updatedPreservedData = structuredClone(preservedData);
  const baselineCompositionById = new Map(
    baselineScene.compositions.map(composition => [composition.id, composition] as const),
  );
  const updatedCompositionById = new Map(
    updatedScene.compositions.map(composition => [composition.id, composition] as const),
  );
  const baselineCameraById = new Map(
    baselineScene.compositions.map(composition => [
      composition.id,
      resolveIRCameraExport(composition, preservedData.compositionBindings[composition.id]?.camera),
    ] as const),
  );

  for (const baselineComposition of baselineScene.compositions) {
    const updatedComposition = updatedCompositionById.get(baselineComposition.id);
    const binding = updatedPreservedData.compositionBindings[baselineComposition.id];

    if (updatedComposition == null) {
      delete updatedPreservedData.compositionBindings[baselineComposition.id];

      continue;
    }
    if (
      binding?.camera != null &&
      (baselineComposition.width !== updatedComposition.width ||
        baselineComposition.height !== updatedComposition.height ||
        !resolveGECameraMapping(binding.camera, baselineComposition.width, baselineComposition.height).validFrustum ||
        !perspectivesMatch(
          baselineComposition.perspective,
          updatedComposition.perspective,
          updatedComposition.width,
          updatedComposition.height,
        ))
    ) {
      delete binding.camera;
    }
  }

  const updatedCameraById = new Map(
    updatedScene.compositions.map(composition => [
      composition.id,
      resolveIRCameraExport(composition, updatedPreservedData.compositionBindings[composition.id]?.camera),
    ] as const),
  );

  const compositionPasses: Array<{
    baselineComposition: IRComposition;
    updatedComposition: IRComposition;
    layerContext: ReconcileLayerContext;
    precompPairs: Array<{ baselineLayer: IRLayer; updatedLayer: IRLayer }>;
  }> = [];

  for (const baselineComposition of baselineScene.compositions) {
    const updatedComposition = updatedCompositionById.get(baselineComposition.id);
    const binding = updatedPreservedData.compositionBindings[baselineComposition.id];

    if (updatedComposition == null || binding == null) {
      continue;
    }

    const baselineHostCamera = baselineCameraById.get(baselineComposition.id);
    const updatedHostCamera = updatedCameraById.get(updatedComposition.id);
    const hostRatioChanged =
      baselineHostCamera != null && updatedHostCamera != null &&
      Math.abs(baselineHostCamera.ratio - updatedHostCamera.ratio) > CAMERA_RATIO_EPSILON;
    const hostCameraOffsetChanged =
      baselineHostCamera != null && updatedHostCamera != null && (
        Math.abs(baselineHostCamera.cameraOffset[0] - updatedHostCamera.cameraOffset[0]) > CAMERA_RATIO_EPSILON ||
        Math.abs(baselineHostCamera.cameraOffset[1] - updatedHostCamera.cameraOffset[1]) > CAMERA_RATIO_EPSILON
      );
    const hostProjectionChanged =
      baselineComposition.width !== updatedComposition.width ||
      baselineComposition.height !== updatedComposition.height ||
      hostRatioChanged ||
      hostCameraOffsetChanged;

    const retainedIds = new Set(updatedComposition.layers.map(layer => layer.id));
    const baselineIds = baselineComposition.layers.map(layer => layer.id).filter(id => retainedIds.has(id));
    const baselineIdSet = new Set(baselineIds);
    const updatedIds = updatedComposition.layers.map(layer => layer.id).filter(id => baselineIdSet.has(id));

    if (baselineIds.some((id, index) => id !== updatedIds[index])) {
      const ownerByItemId = new Map<string, string>();

      for (const id of updatedIds) {
        for (const itemId of binding.layerDataById[id]?.sourceItemIds ?? []) {
          ownerByItemId.set(itemId, id);
        }
      }
      const itemsByLayer = new Map<string, string[]>();

      for (const itemId of binding.sourceItemOrder) {
        const owner = ownerByItemId.get(itemId);

        if (owner != null) {
          const items = itemsByLayer.get(owner) ?? [];

          items.push(itemId);
          itemsByLayer.set(owner, items);
        }
      }
      const orderedItems = updatedIds.flatMap(id => itemsByLayer.get(id) ?? []);
      let index = 0;

      binding.sourceItemOrder = binding.sourceItemOrder.map(id => ownerByItemId.has(id) ? orderedItems[index++] : id);
    }

    const updatedLayerById = new Map(updatedComposition.layers.map(layer => [layer.id, layer] as const));
    const layerContext: ReconcileLayerContext = {
      baselineScene,
      updatedScene,
      baselineCompositionById,
      updatedCompositionById,
      baselineCameraById,
      updatedCameraById,
      baselineBindings: preservedData.compositionBindings,
      hostProjectionChanged,
      hostRatioChanged,
    };
    const precompPairs: Array<{ baselineLayer: IRLayer; updatedLayer: IRLayer }> = [];

    // Phase 1: reconcile all non-precomp layers (including particles) and prune deleted layers across all compositions
    // before evaluating precomp 3D propagation in Phase 2, regardless of composition array order.
    for (const baselineLayer of baselineComposition.layers) {
      const updatedLayer = updatedLayerById.get(baselineLayer.id);

      if (updatedLayer == null) {
        delete binding.layerDataById[baselineLayer.id];

        continue;
      }

      if (baselineLayer.type === 'precomp' && updatedLayer.type === 'precomp') {
        precompPairs.push({ baselineLayer, updatedLayer });
        continue;
      }

      invalidateChangedLayerData(
        layerContext,
        baselineComposition,
        updatedComposition,
        baselineLayer,
        updatedLayer,
        updatedPreservedData,
        options,
      );
    }

    if (precompPairs.length > 0) {
      compositionPasses.push({ baselineComposition, updatedComposition, layerContext, precompPairs });
    }
  }

  for (const { baselineComposition, updatedComposition, layerContext, precompPairs } of compositionPasses) {
    for (const { baselineLayer, updatedLayer } of precompPairs) {
      invalidateChangedLayerData(
        layerContext,
        baselineComposition,
        updatedComposition,
        baselineLayer,
        updatedLayer,
        updatedPreservedData,
        options,
      );
    }
  }

  reconcileParticleSourceData(updatedScene, updatedPreservedData);
  assertGEToIRPreservedDataMatchesScene(updatedScene, updatedPreservedData);

  return updatedPreservedData;
}

function reconcileParticleSourceData(scene: IRScene, preservedData: GEToIRPreservedData): void {
  const particleLayerIdsByComposition = new Map<string, Set<string>>();

  for (const composition of scene.compositions) {
    particleLayerIdsByComposition.set(
      composition.id,
      new Set(composition.layers.filter(layer => layer.type === 'particle').map(layer => layer.id)),
    );
  }

  preservedData.particleSourceData.layers = preservedData.particleSourceData.layers.filter(layer =>
    particleLayerIdsByComposition.get(layer.irCompositionId)?.has(layer.irLayerId) === true,
  );
  const referencedGroupIds = new Set(
    preservedData.particleSourceData.layers.map(layer => layer.effectGroupId),
  );

  preservedData.particleSourceData.particleEffectGroups =
    preservedData.particleSourceData.particleEffectGroups.filter(group => referencedGroupIds.has(group.id));
}

function invalidateChangedLayerData(
  ctx: ReconcileLayerContext,
  baselineComposition: IRComposition,
  updatedComposition: IRComposition,
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
  preservedData: GEToIRPreservedData,
  options: UpdateGEToIRPreservedDataOptions,
): void {
  const {
    baselineScene, updatedScene, baselineCompositionById, updatedCompositionById,
    baselineCameraById, updatedCameraById, baselineBindings,
    hostProjectionChanged, hostRatioChanged,
  } = ctx;
  const compositionId = baselineComposition.id;
  const targets = new Set<EffectsLayerPreservedDataInvalidationTarget>();

  if (baselineLayer.type !== updatedLayer.type) {
    targets.add('position');
    targets.add('rotation');
    targets.add('scale');
    targets.add('color');
    targets.add('opacity');
    targets.add('anchor');
    targets.add('asset');
    targets.add('mask');
    targets.add('particle');
  } else {
    collectChangedTransformTargets(baselineLayer, updatedLayer, targets);
    if (hostProjectionChanged) {
      targets.add('position');
      targets.add('anchor');
    }
    if (hostRatioChanged && updatedLayer.type === 'text') {
      targets.add('scale');
    }

    if (!isValueEqual(baselineLayer.masks, updatedLayer.masks) || !isValueEqual(baselineLayer.matte, updatedLayer.matte)) {
      targets.add('mask');
    }
    if (baselineLayer.type === 'solid' && updatedLayer.type === 'solid' &&
      !isValueEqual(baselineLayer.content.color, updatedLayer.content.color)) {
      targets.add('color');
    }
    if (baselineLayer.type === 'image' && updatedLayer.type === 'image') {
      if (hasAssetIdOrResourceChanged(
        baselineScene.assets,
        updatedScene.assets,
        baselineLayer.content.assetId,
        updatedLayer.content.assetId,
      )) {
        targets.add('asset');
      } else {
        const imageLayerData = preservedData.compositionBindings[compositionId]?.layerDataById[baselineLayer.id];

        if (imageLayerData?.spriteSplits != null &&
          !isValueEqual(baselineLayer.content.sourceRect, updatedLayer.content.sourceRect)) {
          delete imageLayerData.spriteSplits;
          options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'spriteSplits' });
        }
        if (imageLayerData?.textureSheetAnimation != null &&
          !isValueEqual(baselineLayer.content.spriteSheet, updatedLayer.content.spriteSheet)) {
          delete imageLayerData.textureSheetAnimation;
          options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'textureSheetAnimation' });
        }
      }
    }
    if (baselineLayer.type === 'particle' && updatedLayer.type === 'particle') {
      const baselineHostRatio = baselineCameraById.get(baselineComposition.id)?.ratio;
      const updatedHostRatio = updatedCameraById.get(updatedComposition.id)?.ratio;

      reconcileParticleLayerPreservedData(
        baselineScene.assets,
        updatedScene.assets,
        baselineComposition,
        updatedComposition,
        baselineLayer,
        updatedLayer,
        baselineComposition.frameRate,
        updatedComposition.frameRate,
        hostProjectionChanged,
        hostRatioChanged,
        baselineHostRatio,
        updatedHostRatio,
        preservedData,
        compositionId,
        options,
      );
    }
    if (baselineLayer.type === 'precomp' && updatedLayer.type === 'precomp') {
      const baselineRef = baselineCompositionById.get(baselineLayer.content.compositionId);
      const updatedRef = updatedCompositionById.get(updatedLayer.content.compositionId);
      const baselineRefHas3D = baselineRef != null &&
        compositionHas3DContent(baselineRef, baselineCompositionById, baselineBindings);
      const updatedRefHas3D = updatedRef != null &&
        compositionHas3DContent(updatedRef, updatedCompositionById, preservedData.compositionBindings);
      const baselineHostRatio = baselineCameraById.get(baselineComposition.id)?.ratio;
      const updatedHostRatio = updatedCameraById.get(updatedComposition.id)?.ratio;
      const baselineRefRatio = baselineCameraById.get(baselineLayer.content.compositionId)?.ratio;
      const updatedRefRatio = updatedCameraById.get(updatedLayer.content.compositionId)?.ratio;
      const baselineIntrinsicScale =
        baselineHostRatio != null && baselineRefRatio != null && baselineRefRatio > 0
          ? baselineHostRatio / baselineRefRatio
          : 1;
      const updatedIntrinsicScale =
        updatedHostRatio != null && updatedRefRatio != null && updatedRefRatio > 0
          ? updatedHostRatio / updatedRefRatio
          : 1;
      const intrinsicScaleChanged = Math.abs(baselineIntrinsicScale - updatedIntrinsicScale) > CAMERA_RATIO_EPSILON;
      const refRatioChanged =
        baselineRefRatio != null && updatedRefRatio != null &&
        Math.abs(baselineRefRatio - updatedRefRatio) > CAMERA_RATIO_EPSILON;
      const refFallbackBoundsChanged =
        updatedLayer.localBounds == null && (
          baselineRef?.width !== updatedRef?.width ||
          baselineRef?.height !== updatedRef?.height
        );

      if (
        baselineLayer.content.compositionId !== updatedLayer.content.compositionId ||
        (baselineLayer.content.preserve3D ?? false) !== (updatedLayer.content.preserve3D ?? false) ||
        baselineRefHas3D !== updatedRefHas3D ||
        intrinsicScaleChanged
      ) {
        targets.add('scale');
      }
      if (
        baselineLayer.content.compositionId !== updatedLayer.content.compositionId ||
        refRatioChanged ||
        refFallbackBoundsChanged
      ) {
        targets.add('anchor');
        targets.add('position');
      }
    }
  }

  const layerData = preservedData.compositionBindings[compositionId]?.layerDataById[baselineLayer.id];

  if (layerData?.runtimeParentId != null && baselineLayer.parentId !== updatedLayer.parentId) {
    delete layerData.runtimeParentId;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'runtimeParentId' });
  }
  if (layerData?.additionalComponentIds != null && baselineLayer.type !== updatedLayer.type) {
    delete layerData.additionalComponentIds;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'additionalComponentIds' });
  } else if (layerData?.additionalComponentIds != null && targets.has('mask')) {
    const sourceComponents = Array.isArray(preservedData.sourceScene?.['components'])
      ? preservedData.sourceScene['components'].filter(isRecord)
      : [];
    const maskComponentIds = new Set(
      sourceComponents
        .filter(component => component['dataType'] === DataType.MaskComponent)
        .map(component => component['id']),
    );
    const filtered = layerData.additionalComponentIds.filter(id => !maskComponentIds.has(id));

    if (filtered.length !== layerData.additionalComponentIds.length) {
      if (filtered.length === 0) {
        delete layerData.additionalComponentIds;
      } else {
        layerData.additionalComponentIds = filtered;
      }
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'additionalComponentIds' });
    }
  }

  const changedParticleDuration =
    baselineLayer.type === 'particle' &&
    updatedLayer.type === 'particle' &&
    baselineLayer.content.duration !== updatedLayer.content.duration;

  if (
    layerData?.itemTiming != null &&
    (!isValueEqual(baselineLayer.time, updatedLayer.time) || changedParticleDuration)
  ) {
    delete layerData.itemTiming;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'itemTiming' });
  }
  const changedType = baselineLayer.type !== updatedLayer.type;
  const changedTime = !isValueEqual(baselineLayer.time, updatedLayer.time);
  const changedBounds = !isValueEqual(baselineLayer.localBounds, updatedLayer.localBounds);
  const changedContent = !isValueEqual(
    baselineLayer.type === 'null' ? undefined : baselineLayer.content,
    updatedLayer.type === 'null' ? undefined : updatedLayer.content,
  );
  const changedShapeSpatialRatio = updatedLayer.type === 'shape' && hostRatioChanged;
  const timeline = layerData?.componentTimeline;

  if (timeline != null) {
    const removedIds = new Set(timeline.objects.filter(object => {
      const path = object['path'];

      return changedType || changedTime || (typeof path === 'string' &&
        (changedContent || changedBounds ||
          (changedShapeSpatialRatio &&
            /(^|\.)(points|easingIns|easingOuts|width|height|xRadius|yRadius|radius|position)(\.|$)/.test(path)) ||
          (targets.has('opacity') && /(^|\.)color(\.|$)/.test(path))));
    }).map(object => object['id']));

    if (removedIds.size > 0) {
      timeline.objects = timeline.objects.filter(object => !removedIds.has(object['id']));
      for (const object of timeline.objects) {
        if (Array.isArray(object['children'])) {
          object['children'] = object['children'].filter(reference =>
            !isRecord(reference) || !removedIds.has(reference['id']),
          );
        }
      }
      if (removedIds.has(timeline.root.id)) {
        delete layerData.componentTimeline;
      } else {
        const objectById = new Map(timeline.objects.map(object => [object['id'], object]));
        const reachable = new Set<string>();
        const visit = (id: string): void => {
          const object = objectById.get(id);

          if (object == null || reachable.has(id)) {
            return;
          }
          reachable.add(id);
          visitDataPathReferences(object, visit);
        };

        visit(timeline.root.id);
        timeline.objects = timeline.objects.filter(object => reachable.has(String(object['id'])));
        const rootObject = objectById.get(timeline.root.id);
        const hasRootChildren = Array.isArray(rootObject?.['children']) && rootObject['children'].length > 0;
        const hasRootClips = Array.isArray(rootObject?.['clips']) && rootObject['clips'].length > 0;

        if (!hasRootChildren && !hasRootClips) {
          delete layerData.componentTimeline;
        }
      }
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'componentTimeline' });
    }
  }
  if (layerData?.geometry != null && (changedType || changedBounds || hostRatioChanged)) {
    delete layerData.geometry;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'geometry' });
  }
  const changedShapePayload = changedType || changedTime || changedBounds || changedContent || changedShapeSpatialRatio;

  if (layerData?.customShapeGeometry != null && changedShapePayload) {
    delete layerData.customShapeGeometry;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'customShapeGeometry' });
  }
  if (layerData?.shapeTransform != null && changedShapePayload) {
    delete layerData.shapeTransform;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'shapeTransform' });
  }
  if (layerData?.renderer != null && changedType) {
    delete layerData.renderer;
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'renderer' });
  } else if (
    layerData?.renderer != null &&
    baselineLayer.blendMode !== updatedLayer.blendMode &&
    'blending' in layerData.renderer
  ) {
    delete layerData.renderer['blending'];
    if (Object.keys(layerData.renderer).length === 0) {
      delete layerData.renderer;
    }
    options.onChange?.({ compositionId, layerId: baselineLayer.id, field: 'renderer.blending' });
  }

  for (const target of targets) {
    const removedFields = invalidateEffectsLayerPreservedData(
      preservedData,
      compositionId,
      baselineLayer.id,
      target,
    );

    for (const field of removedFields) {
      options.onChange?.({ compositionId, layerId: baselineLayer.id, field });
    }
  }

  if (layerData != null) {
    reframePreservedAnimation(
      layerData, baselineLayer, updatedLayer, baselineComposition.frameRate, updatedComposition.frameRate,
    );
  }
}

function reframePreservedAnimation(
  data: EffectsLayerPreservedData,
  baseline: IRLayer,
  updated: IRLayer,
  beforeFrameRate: number,
  afterFrameRate: number,
): void {
  const beforeStart = baseline.time.inFrame / beforeFrameRate;
  const afterStart = updated.time.inFrame / afterFrameRate;
  const beforeDuration = (baseline.time.outFrame - baseline.time.inFrame) / beforeFrameRate;
  const afterDuration = (updated.time.outFrame - updated.time.inFrame) / afterFrameRate;

  if ((beforeStart === afterStart && beforeDuration === afterDuration && beforeFrameRate === afterFrameRate) ||
    beforeDuration <= 0 || afterDuration <= 0) {
    return;
  }
  const transform = updated.transform;
  const animations: [Record<string, unknown> | undefined, Record<string, IRAnimatedProperty | undefined>][] = [
    [data.positionOverLifetime, {
      path: transform?.position,
      linearX: transform?.position,
      linearY: transform?.position,
      linearZ: transform?.position,
    }],
    [data.rotationOverLifetime, { x: transform?.rotation?.x, y: transform?.rotation?.y, z: transform?.rotation?.z }],
    [data.sizeOverLifetime, {
      size: transform?.scale, x: transform?.scale, y: transform?.scale, z: transform?.scale,
    }],
    [data.colorOverLifetime, { opacity: transform?.opacity }],
  ];

  // IR keyframes retain frame positions; source-only channels retain their times in seconds.
  for (const [animation, properties] of animations) {
    for (const [channel, expression] of Object.entries(animation ?? {})) {
      if (!Array.isArray(expression) || !Array.isArray(expression[1])) {
        continue;
      }
      const type: unknown = expression[0];
      const payload: unknown[] = expression[1];
      const isPath = type === ValueType.BEZIER_CURVE_PATH;
      const isBezier = isPath || type === ValueType.BEZIER_CURVE;
      const curve: unknown = isPath ? payload[0] : payload;

      if (!Array.isArray(curve) || (!isBezier && type !== ValueType.LINE && type !== ValueType.GRADIENT_COLOR)) {
        continue;
      }
      const timeScale = properties[channel]?.type === 'keyframed' ? beforeFrameRate / afterFrameRate : 1;

      for (const keyframe of curve) {
        const coordinates: unknown = isBezier && Array.isArray(keyframe) ? keyframe[1] : keyframe;

        if (!Array.isArray(coordinates)) {
          continue;
        }
        const count = isBezier ? coordinates.length : Math.min(1, coordinates.length);

        for (let index = 0; index < count; index += 2) {
          const time: unknown = coordinates[index];

          if (typeof time === 'number') {
            coordinates[index] = ((beforeStart + time * beforeDuration) * timeScale - afterStart) / afterDuration;
          }
        }
      }
    }
  }
}

function hasParticleHierarchyTransformChanged(
  baselineComposition: IRComposition,
  updatedComposition: IRComposition,
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
): boolean {
  const baselineById = new Map(baselineComposition.layers.map(layer => [layer.id, layer] as const));
  const updatedById = new Map(updatedComposition.layers.map(layer => [layer.id, layer] as const));
  const visited = new Set<string>();
  let baseCursor: IRLayer | undefined = baselineLayer;
  let nextCursor: IRLayer | undefined = updatedLayer;

  while (baseCursor != null || nextCursor != null) {
    if (baseCursor == null || nextCursor == null || baseCursor.id !== nextCursor.id) {
      return true;
    }
    if (
      baseCursor.parentId !== nextCursor.parentId ||
      !isValueEqual(baseCursor.transform?.position, nextCursor.transform?.position) ||
      !isValueEqual(baseCursor.transform?.anchor, nextCursor.transform?.anchor) ||
      !isValueEqual(baseCursor.transform?.rotation, nextCursor.transform?.rotation) ||
      !isValueEqual(baseCursor.transform?.scale, nextCursor.transform?.scale)
    ) {
      return true;
    }
    const parentId = baseCursor.parentId;

    if (parentId == null || visited.has(parentId)) {
      break;
    }
    visited.add(parentId);
    baseCursor = baselineById.get(parentId);
    nextCursor = updatedById.get(parentId);
  }

  return false;
}

function reconcileParticleLayerPreservedData(
  baselineAssets: IRAsset[],
  updatedAssets: IRAsset[],
  baselineComposition: IRComposition,
  updatedComposition: IRComposition,
  baselineLayer: Extract<IRLayer, { type: 'particle' }>,
  updatedLayer: Extract<IRLayer, { type: 'particle' }>,
  baselineFrameRate: number,
  updatedFrameRate: number,
  hostProjectionChanged: boolean,
  hostRatioChanged: boolean,
  baselineRatio: number | undefined,
  updatedRatio: number | undefined,
  preservedData: GEToIRPreservedData,
  compositionId: string,
  options: UpdateGEToIRPreservedDataOptions,
): void {
  const layerId = baselineLayer.id;
  const particleContent = preservedData.compositionBindings[compositionId]?.layerDataById[layerId]?.particleContent;

  if (!isRecord(particleContent)) {
    return;
  }

  const baseContent = baselineLayer.content;
  const nextContent = updatedLayer.content;
  const startLifetimeSecondsChanged = !areIRValuesClose(
    scaleIRParticleScalar(baseContent.startLifetime, 1 / baselineFrameRate),
    scaleIRParticleScalar(nextContent.startLifetime, 1 / updatedFrameRate),
  );
  const rawEmission = isRecord(particleContent['emission']) ? particleContent['emission'] : undefined;

  if (hostRatioChanged || hasParticleBurstStructureChanged(baselineLayer, updatedLayer)) {
    removeParticleBurstOffsets(preservedData, compositionId, layerId, options);
  } else {
    const changedIndices = collectChangedParticleBurstOffsetIndices(
      baseContent.emission.bursts,
      nextContent.emission.bursts,
      rawEmission?.['burstOffsets'],
    );

    if (changedIndices.size > 0) {
      pruneParticleBurstOffsetsByIndices(preservedData, compositionId, layerId, changedIndices, options);
    }
  }

  const rawOptions = isRecord(particleContent['options']) ? particleContent['options'] : undefined;

  if (
    rawOptions != null &&
    Object.hasOwn(rawOptions, 'sizeAspect') &&
    !isValueEqual(baseContent.startSize, nextContent.startSize)
  ) {
    delete rawOptions['sizeAspect'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.options.sizeAspect' });
  }
  if (rawOptions != null && !isValueEqual(baseContent.startRotation, nextContent.startRotation)) {
    const hadStartRotation =
      Object.hasOwn(rawOptions, 'start3DRotation') ||
      Object.hasOwn(rawOptions, 'startRotationX') ||
      Object.hasOwn(rawOptions, 'startRotationY') ||
      Object.hasOwn(rawOptions, 'startRotationZ');

    delete rawOptions['start3DRotation'];
    delete rawOptions['startRotationX'];
    delete rawOptions['startRotationY'];
    delete rawOptions['startRotationZ'];
    if (hadStartRotation) {
      options.onChange?.({ compositionId, layerId, field: 'particleContent.options.startRotation' });
    }
  }

  const rawRenderer = isRecord(particleContent['renderer']) ? particleContent['renderer'] : undefined;

  if (
    rawRenderer != null &&
    Object.hasOwn(rawRenderer, 'texture') &&
    hasAssetIdOrResourceChanged(
      baselineAssets,
      updatedAssets,
      baseContent.renderer?.assetId,
      nextContent.renderer?.assetId,
    )
  ) {
    delete rawRenderer['texture'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.renderer.texture' });
  }
  if (
    rawRenderer != null &&
    Object.hasOwn(rawRenderer, 'blending') &&
    (baselineLayer.blendMode !== updatedLayer.blendMode ||
      baseContent.renderer?.blendMode !== nextContent.renderer?.blendMode)
  ) {
    delete rawRenderer['blending'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.renderer.blending' });
  }
  if (
    rawRenderer != null &&
    Object.hasOwn(rawRenderer, 'renderMode') &&
    baseContent.renderer?.renderMode !== nextContent.renderer?.renderMode
  ) {
    delete rawRenderer['renderMode'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.renderer.renderMode' });
  }

  if (
    Object.hasOwn(particleContent, 'splits') &&
    !isValueEqual(baseContent.renderer?.sourceRect, nextContent.renderer?.sourceRect)
  ) {
    delete particleContent['splits'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.splits' });
  }

  if (
    Object.hasOwn(particleContent, 'colorOverLifetime') &&
    !isValueEqual(baseContent.colorOverLifetime, nextContent.colorOverLifetime)
  ) {
    const rawColorOverLifetime = isRecord(particleContent['colorOverLifetime'])
      ? particleContent['colorOverLifetime']
      : undefined;

    if (rawColorOverLifetime == null) {
      delete particleContent['colorOverLifetime'];
      options.onChange?.({ compositionId, layerId, field: 'particleContent.colorOverLifetime' });
    } else {
      if (
        Object.hasOwn(rawColorOverLifetime, 'color') &&
        !isValueEqual(baseContent.colorOverLifetime?.color, nextContent.colorOverLifetime?.color)
      ) {
        delete rawColorOverLifetime['color'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.colorOverLifetime.color' });
      }
      if (
        Object.hasOwn(rawColorOverLifetime, 'opacity') &&
        !isValueEqual(baseContent.colorOverLifetime?.opacity, nextContent.colorOverLifetime?.opacity)
      ) {
        delete rawColorOverLifetime['opacity'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.colorOverLifetime.opacity' });
      }
      if (Object.keys(rawColorOverLifetime).length === 0) {
        delete particleContent['colorOverLifetime'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.colorOverLifetime' });
      }
    }
  }

  if (
    Object.hasOwn(particleContent, 'trails') &&
    ((nextContent.trails == null && baseContent.trails != null) ||
      (baseContent.trails == null && nextContent.trails != null))
  ) {
    delete particleContent['trails'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.trails' });
  } else {
    const rawTrails = isRecord(particleContent['trails']) ? particleContent['trails'] : undefined;

    if (rawTrails != null) {
      if (
        Object.hasOwn(rawTrails, 'texture') &&
        hasAssetIdOrResourceChanged(
          baselineAssets,
          updatedAssets,
          baseContent.trails?.assetId,
          nextContent.trails?.assetId,
        )
      ) {
        delete rawTrails['texture'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.trails.texture' });
      }
      if (
        Object.hasOwn(rawTrails, 'blending') &&
        baseContent.trails?.blendMode !== nextContent.trails?.blendMode
      ) {
        delete rawTrails['blending'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.trails.blending' });
      }
      if (
        Object.hasOwn(rawTrails, 'colorOverTrail') &&
        !isValueEqual(baseContent.trails?.colorOverTrail, nextContent.trails?.colorOverTrail)
      ) {
        delete rawTrails['colorOverTrail'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.trails.colorOverTrail' });
      }
      if (
        Object.hasOwn(rawTrails, 'colorOverLifetime') &&
        !isValueEqual(baseContent.trails?.colorOverLifetime, nextContent.trails?.colorOverLifetime)
      ) {
        delete rawTrails['colorOverLifetime'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.trails.colorOverLifetime' });
      }
      if (
        Object.hasOwn(rawTrails, 'opacityOverLifetime') &&
        !isValueEqual(baseContent.trails?.opacityOverLifetime, nextContent.trails?.opacityOverLifetime)
      ) {
        delete rawTrails['opacityOverLifetime'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.trails.opacityOverLifetime' });
      }
    }
  }

  if (Object.hasOwn(particleContent, 'shape') && !isValueEqual(baseContent.shape, nextContent.shape)) {
    const rawShape = isRecord(particleContent['shape']) ? particleContent['shape'] : undefined;
    const rectangleFillModeChanged =
      baseContent.shape?.type === 'rectangle' &&
      nextContent.shape?.type === 'rectangle' &&
      ((baseContent.shape.thickness ?? 1) > 1e-6) !== ((nextContent.shape.thickness ?? 1) > 1e-6);

    if (rawShape == null || baseContent.shape?.type !== nextContent.shape?.type || rectangleFillModeChanged) {
      delete particleContent['shape'];
      options.onChange?.({ compositionId, layerId, field: 'particleContent.shape' });
    } else {
      if (
        !isValueEqual(baseContent.shape?.rotation, nextContent.shape?.rotation) ||
        baseContent.shape?.spread !== nextContent.shape?.spread
      ) {
        const hadTurb =
          Object.hasOwn(rawShape, 'turbulenceX') ||
          Object.hasOwn(rawShape, 'turbulenceY') ||
          Object.hasOwn(rawShape, 'turbulenceZ');

        delete rawShape['turbulenceX'];
        delete rawShape['turbulenceY'];
        delete rawShape['turbulenceZ'];
        if (hadTurb) {
          options.onChange?.({ compositionId, layerId, field: 'particleContent.shape.turbulence' });
        }
      }
      if (
        baseContent.shape?.type === 'torus' &&
        nextContent.shape?.type === 'torus' &&
        (baseContent.shape.radius !== nextContent.shape.radius ||
          baseContent.shape.tubeRadius !== nextContent.shape.tubeRadius)
      ) {
        delete rawShape['radius'];
        delete rawShape['donutRadius'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.shape.radius' });
      }
      if (
        baseContent.shape?.type === 'points' &&
        nextContent.shape?.type === 'points' &&
        !isValueEqual(baseContent.shape.points, nextContent.shape.points)
      ) {
        delete rawShape['detail'];
        delete rawShape['random'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.shape.detail' });
      }
      if (
        Object.hasOwn(rawShape, 'upDirection') &&
        (
          !isValueEqual(baseContent.shape?.upDirection, nextContent.shape?.upDirection) ||
          baseContent.shape?.alignToDirection !== nextContent.shape?.alignToDirection
        )
      ) {
        delete rawShape['upDirection'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.shape.upDirection' });
      }
    }
  }

  const rawMotion = isRecord(particleContent['positionOverLifetime'])
    ? particleContent['positionOverLifetime']
    : undefined;

  if (rawMotion != null) {
    if (
      Object.hasOwn(rawMotion, 'startSpeed') &&
      !isValueEqual(baseContent.startSpeed, nextContent.startSpeed)
    ) {
      delete rawMotion['startSpeed'];
      options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.startSpeed' });
    }
    if (
      Object.hasOwn(rawMotion, 'gravity') &&
      !isValueEqual(baseContent.velocityOverLifetime?.gravity, nextContent.velocityOverLifetime?.gravity)
    ) {
      delete rawMotion['gravity'];
      options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.gravity' });
    }

    const baseLinear = baseContent.velocityOverLifetime?.linear;
    const nextLinear = nextContent.velocityOverLifetime?.linear;

    if (!isValueEqual(baseLinear, nextLinear)) {
      if (rawMotion['asMovement'] === true) {
        delete rawMotion['asMovement'];
        delete rawMotion['linearX'];
        delete rawMotion['linearY'];
        delete rawMotion['linearZ'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.asMovement' });
      } else {
        delete rawMotion['asMovement'];
        if (Object.hasOwn(rawMotion, 'linearX') && !isValueEqual(baseLinear?.x, nextLinear?.x)) {
          delete rawMotion['linearX'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.linearX' });
        }
        if (Object.hasOwn(rawMotion, 'linearY') && !isValueEqual(baseLinear?.y, nextLinear?.y)) {
          delete rawMotion['linearY'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.linearY' });
        }
        if (Object.hasOwn(rawMotion, 'linearZ') && !isValueEqual(baseLinear?.z, nextLinear?.z)) {
          delete rawMotion['linearZ'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.linearZ' });
        }
      }
    }

    const baseOrbital = baseContent.velocityOverLifetime?.orbital;
    const nextOrbital = nextContent.velocityOverLifetime?.orbital;

    if (!isValueEqual(baseOrbital, nextOrbital)) {
      if (rawMotion['asRotation'] === true) {
        delete rawMotion['asRotation'];
        delete rawMotion['orbitalX'];
        delete rawMotion['orbitalY'];
        delete rawMotion['orbitalZ'];
        delete rawMotion['orbCenter'];
        options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.asRotation' });
      } else {
        delete rawMotion['asRotation'];
        if (Object.hasOwn(rawMotion, 'orbitalX') && !isValueEqual(baseOrbital?.x, nextOrbital?.x)) {
          delete rawMotion['orbitalX'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.orbitalX' });
        }
        if (Object.hasOwn(rawMotion, 'orbitalY') && !isValueEqual(baseOrbital?.y, nextOrbital?.y)) {
          delete rawMotion['orbitalY'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.orbitalY' });
        }
        if (Object.hasOwn(rawMotion, 'orbitalZ') && !isValueEqual(baseOrbital?.z, nextOrbital?.z)) {
          delete rawMotion['orbitalZ'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.orbitalZ' });
        }
        if (
          Object.hasOwn(rawMotion, 'orbCenter') &&
          (nextOrbital == null || !isValueEqual(baseOrbital?.center, nextOrbital.center))
        ) {
          delete rawMotion['orbCenter'];
          options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.orbCenter' });
        }
      }
    }
    if (
      rawMotion['asRotation'] !== true &&
      rawOptions?.['particleFollowParent'] !== true &&
      Object.hasOwn(rawMotion, 'orbCenter') &&
      (hostProjectionChanged ||
        hasParticleHierarchyTransformChanged(baselineComposition, updatedComposition, baselineLayer, updatedLayer))
    ) {
      delete rawMotion['orbCenter'];
      options.onChange?.({ compositionId, layerId, field: 'particleContent.positionOverLifetime.orbCenter' });
    }
  }

  if (
    Object.hasOwn(particleContent, 'rotationOverLifetime') &&
    (startLifetimeSecondsChanged ||
      !isValueEqual(baseContent.rotationOverLifetime, nextContent.rotationOverLifetime))
  ) {
    delete particleContent['rotationOverLifetime'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.rotationOverLifetime' });
  }

  if (
    Object.hasOwn(particleContent, 'textureSheetAnimation') &&
    (startLifetimeSecondsChanged ||
      !isValueEqual(baseContent.textureSheetAnimation, nextContent.textureSheetAnimation))
  ) {
    delete particleContent['textureSheetAnimation'];
    options.onChange?.({ compositionId, layerId, field: 'particleContent.textureSheetAnimation' });
  }

  if (hostRatioChanged && baselineRatio != null && updatedRatio != null && baselineRatio > 0 && updatedRatio > 0) {
    const ratioScale = updatedRatio / baselineRatio;

    if (rawMotion != null) {
      for (const vecField of ['target', 'orbCenter'] as const) {
        if (Array.isArray(rawMotion[vecField]) && rawMotion[vecField].length >= 3) {
          const tuple: unknown[] = rawMotion[vecField];

          if (
            typeof tuple[0] === 'number' &&
            typeof tuple[1] === 'number' &&
            typeof tuple[2] === 'number'
          ) {
            rawMotion[vecField] = [tuple[0] * ratioScale, tuple[1] * ratioScale, tuple[2] * ratioScale];
          }
        }
      }
      if (rawMotion['asMovement'] === true) {
        for (const axisKey of ['linearX', 'linearY', 'linearZ']) {
          if (rawMotion[axisKey] != null) {
            rawMotion[axisKey] = tryScaleParticleValue(rawMotion[axisKey], ratioScale);
          }
        }
      }
    }
    const interaction = isRecord(particleContent['interaction']) ? particleContent['interaction'] : undefined;

    if (interaction != null && typeof interaction['radius'] === 'number' && Number.isFinite(interaction['radius'])) {
      interaction['radius'] = interaction['radius'] * ratioScale;
    }
  }
}

function tryScaleParticleValue(rawExpr: unknown, factor: number): unknown {
  try {
    return scaleParticleValue(rawExpr, factor);
  } catch (ignoreError) {
    return rawExpr;
  }
}

function collectChangedParticleBurstOffsetIndices(
  baselineBursts: Extract<IRLayer, { type: 'particle' }>['content']['emission']['bursts'],
  updatedBursts: Extract<IRLayer, { type: 'particle' }>['content']['emission']['bursts'],
  rawBurstOffsets: unknown,
): Set<number> {
  const left = baselineBursts ?? [];
  const right = updatedBursts ?? [];
  const rawOffsetsByIndex = parseRawGEBurstOffsetsByIndex(rawBurstOffsets, Math.max(left.length, right.length));
  const changed = new Set<number>();

  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const burst = left[index];
    const candidate = right[index];
    const hasOffset = burst?.offset != null || candidate?.offset != null || rawOffsetsByIndex.has(index);

    if (
      !isValueEqual(burst?.offset, candidate?.offset) ||
      (hasOffset && burst?.cycleCount !== candidate?.cycleCount)
    ) {
      changed.add(index);
    }
  }

  return changed;
}

function readRawBurstOffsetEntryIndex(entry: unknown): number | undefined {
  if (Array.isArray(entry) && entry.length >= 4) {
    return parseLegacyParticleNumber(entry[0]);
  }
  if (isRecord(entry)) {
    return parseLegacyParticleNumber(entry['index']);
  }

  return undefined;
}

function pruneParticleBurstOffsetsByIndices(
  preservedData: GEToIRPreservedData,
  compositionId: string,
  layerId: string,
  changedIndices: ReadonlySet<number>,
  options: UpdateGEToIRPreservedDataOptions,
): void {
  const particleContent = preservedData.compositionBindings[compositionId]?.layerDataById[layerId]?.particleContent;
  const emission = particleContent?.['emission'];

  if (!isRecord(emission) || !Object.hasOwn(emission, 'burstOffsets')) {
    return;
  }
  const rawOffsets = emission['burstOffsets'];

  if (!Array.isArray(rawOffsets)) {
    delete emission['burstOffsets'];
    options.onChange?.({
      compositionId,
      layerId,
      field: 'particleContent.emission.burstOffsets',
    });

    return;
  }

  const remaining = rawOffsets.filter(entry => {
    const entryIndex = readRawBurstOffsetEntryIndex(entry);

    return entryIndex == null || !changedIndices.has(entryIndex);
  });

  if (remaining.length === rawOffsets.length) {
    return;
  }
  if (remaining.length === 0) {
    delete emission['burstOffsets'];
  } else {
    emission['burstOffsets'] = remaining;
  }
  options.onChange?.({
    compositionId,
    layerId,
    field: 'particleContent.emission.burstOffsets',
  });
}

function hasAssetIdOrResourceChanged(
  baselineAssets: IRAsset[],
  updatedAssets: IRAsset[],
  baselineAssetId: string | undefined,
  updatedAssetId: string | undefined,
): boolean {
  if (baselineAssetId !== updatedAssetId) {
    return true;
  }
  if (baselineAssetId == null) {
    return false;
  }

  const baselineAsset = baselineAssets.find(asset => asset.id === baselineAssetId);
  const updatedAsset = updatedAssets.find(asset => asset.id === updatedAssetId);

  return !isValueEqual(baselineAsset, updatedAsset);
}

function hasParticleBurstStructureChanged(
  baselineLayer: Extract<IRLayer, { type: 'particle' }>,
  updatedLayer: Extract<IRLayer, { type: 'particle' }>,
): boolean {
  const baselineBursts = baselineLayer.content.emission.bursts ?? [];
  const updatedBursts = updatedLayer.content.emission.bursts ?? [];

  if (baselineBursts.length !== updatedBursts.length) {
    return true;
  }

  const matchedUpdatedIndices = new Set<number>();

  for (let baselineIndex = 0; baselineIndex < baselineBursts.length; baselineIndex++) {
    const matchingUpdatedIndex = updatedBursts.findIndex((updatedBurst, updatedIndex) =>
      !matchedUpdatedIndices.has(updatedIndex) && isValueEqual(baselineBursts[baselineIndex], updatedBurst),
    );

    if (matchingUpdatedIndex === -1) {
      continue;
    }
    if (matchingUpdatedIndex !== baselineIndex) {
      return true;
    }
    matchedUpdatedIndices.add(matchingUpdatedIndex);
  }

  return false;
}

function removeParticleBurstOffsets(
  preservedData: GEToIRPreservedData,
  compositionId: string,
  layerId: string,
  options: UpdateGEToIRPreservedDataOptions,
): void {
  const particleContent = preservedData.compositionBindings[compositionId]?.layerDataById[layerId]?.particleContent;
  const emission = particleContent?.['emission'];

  if (!isRecord(emission) || !Object.hasOwn(emission, 'burstOffsets')) {
    return;
  }

  delete emission['burstOffsets'];
  options.onChange?.({
    compositionId,
    layerId,
    field: 'particleContent.emission.burstOffsets',
  });
}

function collectChangedTransformTargets(
  baselineLayer: IRLayer,
  updatedLayer: IRLayer,
  targets: Set<EffectsLayerPreservedDataInvalidationTarget>,
): void {
  const baselineTransform = baselineLayer.transform;
  const updatedTransform = updatedLayer.transform;

  if (!isValueEqual(baselineTransform?.position, updatedTransform?.position)) {
    targets.add('position');
  }
  if (!isValueEqual(baselineTransform?.rotation, updatedTransform?.rotation)) {
    targets.add('rotation');
  }
  if (!isValueEqual(baselineTransform?.scale, updatedTransform?.scale)) {
    targets.add('scale');
  }
  if (!isValueEqual(baselineTransform?.anchor, updatedTransform?.anchor)) {
    targets.add('anchor');
  }
  if (!isValueEqual(baselineTransform?.opacity, updatedTransform?.opacity)) {
    targets.add('opacity');
  }
}

function isValueEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, index) => isValueEqual(entry, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();

  return leftKeys.length === rightKeys.length && leftKeys.every(
    (key, index) => key === rightKeys[index] && isValueEqual(left[key], right[key]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}
