import { DataType, type DataPath, EndBehavior } from '@galacean/effects-specification';
import { resolveDataPathId, visitDataPathReferences } from '../../common/data-path';
import type { GESceneContext } from '../types';
import type { EffectsLayerPreservedData } from '../../preserved-data';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';

interface ParsedTimelineData {
  delay?: number;
  duration?: number;
  activationEndBehavior?: EndBehavior;
  subCompositionStart?: number;
  transformAsset?: Record<string, unknown>;
  spriteColorAsset?: Record<string, unknown>;
}

interface ResolvedTimelineClip {
  start?: number;
  duration?: number;
  endBehavior?: EndBehavior;
  asset?: Record<string, unknown>;
}

export function parseTimeline(itemId: string, ctx: GESceneContext): ParsedTimelineData | undefined {
  const trackId = ctx.itemIdToTrackId.get(itemId);

  if (trackId == null) {
    return undefined;
  }

  const objectBindingTrack = ctx.miscById.get(trackId);

  if (objectBindingTrack == null) {
    return undefined;
  }

  const childReferences = objectBindingTrack['children'] as DataPath[] | undefined;

  if (childReferences == null) {
    return undefined;
  }

  let delay: number | undefined;
  let duration: number | undefined;
  let activationEndBehavior: EndBehavior | undefined;
  let subCompositionStart: number | undefined;
  let transformAsset: Record<string, unknown> | undefined;
  let spriteColorAsset: Record<string, unknown> | undefined;

  for (const childReference of childReferences) {
    const childTrackId = resolveDataPathId(childReference);

    if (childTrackId == null) {
      continue;
    }

    const childTrack = ctx.miscById.get(childTrackId);

    if (childTrack == null) {
      continue;
    }

    const dataType = childTrack['dataType'];
    const clips = childTrack['clips'];

    if (!Array.isArray(clips) || clips.length === 0) {
      continue;
    }

    const resolvedClip = resolveTimelineClip(clips[0], ctx);

    if (resolvedClip == null) {
      continue;
    }

    if (dataType === DataType.ActivationTrack) {
      delay = resolvedClip.start ?? 0;
      duration = resolvedClip.duration ?? 0;
      activationEndBehavior = resolvedClip.endBehavior ?? EndBehavior.destroy;
    } else if (dataType === DataType.SubCompositionTrack) {
      subCompositionStart = resolvedClip.start ?? 0;
    } else if (dataType === DataType.TransformTrack) {
      if (resolvedClip.asset != null) {
        transformAsset = resolvedClip.asset;
      }
    } else if (dataType === DataType.SpriteColorTrack) {
      if (resolvedClip.asset != null) {
        spriteColorAsset = resolvedClip.asset;
      }
    }
  }

  return { delay, duration, activationEndBehavior, subCompositionStart, transformAsset, spriteColorAsset };
}

export function resolveTimelineClip(clip: unknown, ctx: GESceneContext): ResolvedTimelineClip | undefined {
  if (!isRecord(clip)) {
    return undefined;
  }
  const clipRefId = resolveDataPathId(clip);
  const asset = clipRefId == null ? undefined : ctx.miscById.get(clipRefId);

  if (asset == null) {
    return undefined;
  }

  return {
    start: typeof asset['start'] === 'number' ? asset['start'] : undefined,
    duration: typeof asset['duration'] === 'number' ? asset['duration'] : undefined,
    endBehavior: asset['endBehavior'] as EndBehavior | undefined,
    asset,
  };
}

function isSupportedTimelineDataType(value: unknown): boolean {
  return typeof value === 'string' && (Object.values(DataType) as string[]).includes(value);
}

export function parseComponentTimeline(
  componentId: string,
  ctx: GESceneContext,
  consumedTrackIds?: ReadonlySet<string>,
): EffectsLayerPreservedData['componentTimeline'] {
  const rootId = ctx.itemIdToTrackId.get(componentId);

  if (rootId == null || !ctx.miscById.has(rootId)) {
    return undefined;
  }
  const objects: Record<string, unknown>[] = [];
  const visited = new Set<string>();
  const collect = (id: string): void => {
    if (consumedTrackIds?.has(id) === true) {
      return;
    }
    const object = ctx.miscById.get(id);

    if (object == null || visited.has(id)) {
      return;
    }
    visited.add(id);
    const copy = normalizeJSONValue(object);

    if (id === rootId && consumedTrackIds != null && consumedTrackIds.size > 0 && Array.isArray(copy['children'])) {
      copy['children'] = copy['children'].filter(ref => {
        const refId = isRecord(ref) ? resolveDataPathId(ref) : undefined;

        return refId == null || !consumedTrackIds.has(refId);
      });
    }
    objects.push(copy);
    visitDataPathReferences(copy, collect);
  };

  collect(rootId);
  const rootObject = objects[0];

  if (
    consumedTrackIds != null &&
    consumedTrackIds.size > 0 &&
    rootObject != null &&
    (!Array.isArray(rootObject['children']) || rootObject['children'].length === 0) &&
    (!Array.isArray(rootObject['clips']) || rootObject['clips'].length === 0)
  ) {
    return undefined;
  }
  const unsupported = objects.find(object => !isSupportedTimelineDataType(object['dataType']));

  if (unsupported != null) {
    ctx.diagnostics.push({
      code: 'GE_COMPONENT_TRACK_UNSUPPORTED', severity: 'warning', action: 'unsupported',
      path: `$.miscs[id=${JSON.stringify(unsupported['id'])}]`, sourceId: componentId,
      feature: String(unsupported['dataType']),
      message: 'The component timeline contains an unsupported runtime object and was not retained.',
    });

    return undefined;
  }

  return { root: { id: rootId }, objects };
}
