import {
  IREndBehavior, type IRComposition, type IRColor, type IRScene,
} from '@galacean/animation-ir';
import type {
  CompositionComponentData,
  CompositionData,
  DataPath,
  JSONScene,
  RGBAColorValue,
  TimelineAssetData,
} from '@galacean/effects-specification';
import { DataType, EndBehavior, ItemType, JSONSceneVersion } from '@galacean/effects-specification';
import { toDataPath } from '../common/data-path';
import { createId } from '../common/id';
import { normalizeJSONValue } from '../common/json-normalization';
import { roundNumber } from '../common/math';
import { restoreComponentTimelines } from './generator/append-timeline-tracks';
import { mergePreservedResources } from './post-process/merge-preserved-resources';
import { restoreRuntimeGraph } from './post-process/restore-runtime-graph';
import type { GEToIRPreservedData } from '../preserved-data';
import type { ECSCollector, GeneratedComponentData, GeneratedCompositionData, GeneratedMiscData } from './types';

const DEFAULT_PLAYER_VERSION = {
  web: '2.11.0',
  native: '0.0.1.202311221223',
};

/**
 * Assemble a GE JSONScene from generated pools and preserved source resources.
 * `duration` overrides the value derived from the IR frame bounds.
 */
export function assembleGEScene(
  irScene: IRScene,
  collector: ECSCollector,
  generatedCompositions: GeneratedCompositionData[],
  duration?: number,
  preservedData?: GEToIRPreservedData,
): JSONScene {
  const sourceCompositionById = new Map(irScene.compositions.map(comp => [comp.id, comp] as const));
  const compositions: Array<CompositionData & Record<string, unknown>> = [];

  for (const { id, ir, camera, itemBindings, items } of generatedCompositions) {
    const itemById = new Map(items.map(item => [item.id, item]));
    const layerById = new Map(ir.layers.map(layer => [layer.id, layer] as const));
    const children: DataPath[] = [];
    const sourceInPoint = sourceCompositionById.get(ir.id)?.inPoint ?? ir.inPoint;
    const inPointShiftSeconds = (ir.inPoint - sourceInPoint) / ir.frameRate;

    for (const binding of itemBindings) {
      if (binding.isTopologyEpoch === true) {
        continue;
      }
      const layer = binding.layerId == null ? undefined : layerById.get(binding.layerId);
      const item = itemById.get(binding.itemId);
      const timing = binding.layerId == null ? undefined
        : preservedData?.compositionBindings[ir.id]?.layerDataById[binding.layerId]?.itemTiming;

      if (item != null && timing != null) {
        if (layer?.type === 'particle') {
          if (item.type === ItemType.particle) {
            const expectedFrames = layer.content.duration ?? (layer.time.outFrame - layer.time.inFrame);

            if (Math.abs(timing.duration * ir.frameRate - expectedFrames) <= 1e-3) {
              item.duration = timing.duration;
            }
          }
        } else {
          item.duration = timing.duration;
        }
        item.delay = roundNumber(timing.delay - inPointShiftSeconds, 4);
      }
    }

    for (const item of items) {
      item.children = [];
    }
    for (const item of items) {
      const parent = item.parentId == null ? undefined : itemById.get(item.parentId);

      if (parent != null) {
        parent.children!.push(toDataPath(item.id));
      } else {
        children.push(toDataPath(item.id));
      }
    }
    const timelineAssetId = createId();
    const timelineBindings = itemBindings.filter(
      (binding): binding is typeof binding & { objectBindingTrackId: string } => binding.objectBindingTrackId != null,
    );
    const objectBindingTrackRefs: DataPath[] = timelineBindings.map(binding => toDataPath(binding.objectBindingTrackId));
    const timelineAsset: TimelineAssetData & GeneratedMiscData = {
      id: timelineAssetId,
      dataType: DataType.TimelineAsset,
      tracks: objectBindingTrackRefs,
    };

    collector.miscs.push(timelineAsset);

    const compositionComponentId = createId();
    const sceneBindings = timelineBindings.flatMap(binding => [
      {
        key: toDataPath(binding.objectBindingTrackId),
        value: toDataPath(binding.itemId),
      },
      ...(binding.componentBindings ?? []).map(componentBinding => ({
        key: toDataPath(componentBinding.objectBindingTrackId),
        value: toDataPath(componentBinding.componentId),
      })),
    ]);

    sceneBindings.push(...restoreComponentTimelines(
      collector, ir, itemBindings, preservedData?.compositionBindings[ir.id]?.layerDataById ?? {},
    ));
    const compositionComponent: CompositionComponentData & GeneratedComponentData = {
      id: compositionComponentId,
      dataType: DataType.CompositionComponent,
      item: toDataPath(id),
      timelineAsset: toDataPath(timelineAssetId),
      sceneBindings,
    };

    collector.components.push(compositionComponent);

    const isEntryComposition = id === irScene.entryCompositionId;
    const composition: CompositionData & Record<string, unknown> = {
      id,
      name: ir.name ?? ir.id,
      duration: isEntryComposition && duration != null ? duration : deriveDuration(ir),
      // Entry composition items and timeline clips are shifted relative to ir.inPoint ([0, duration]);
      // effects-core evaluates the root timeline at [startTime, startTime + duration], so entry startTime must be 0.
      startTime: isEntryComposition ? 0 : ir.inPoint / ir.frameRate,
      endBehavior: mapCompositionEndBehavior(ir.endBehavior),
      previewSize: [ir.width, ir.height],
      camera,
      components: [toDataPath(compositionComponentId)],
      children,
    };

    if (ir.backgroundColor != null) {
      composition['background'] = { color: colorToRoundedRgba(ir.backgroundColor) };
    }
    compositions.push(composition);
  }

  const generatedScene: JSONScene = {
    version: JSONSceneVersion.LATEST,
    playerVersion: DEFAULT_PLAYER_VERSION,
    images: collector.images,
    fonts: collector.fonts,
    plugins: [],
    type: 'ge',
    compositionId: irScene.entryCompositionId,
    compositions,
    components: collector.components,
    geometries: [],
    materials: [],
    items: collector.items,
    shaders: [],
    bins: [],
    textures: collector.textures,
    animations: [],
    miscs: collector.miscs,
  };

  restoreRuntimeGraph(generatedScene as unknown as Record<string, unknown>, generatedCompositions, preservedData);

  return normalizeJSONValue(
    mergePreservedResources(generatedScene as unknown as Record<string, unknown>, preservedData),
  ) as unknown as JSONScene;
}

function deriveDuration(ir: IRComposition): number {
  return (ir.outPoint - ir.inPoint) / ir.frameRate;
}

/** Map the required IR composition end behavior to GE. */
function mapCompositionEndBehavior(endBehavior: IREndBehavior): EndBehavior {
  switch (endBehavior) {
    case IREndBehavior.Loop:
      return EndBehavior.restart;
    case IREndBehavior.Continue:
      return EndBehavior.forward;
    case IREndBehavior.Freeze:
      return EndBehavior.freeze;
    case IREndBehavior.Destroy:
      return EndBehavior.destroy;
  }
}

function colorToRoundedRgba(color: IRColor): RGBAColorValue {
  return [roundNumber(color[0]), roundNumber(color[1]), roundNumber(color[2]), roundNumber(color[3], 4)];
}
