import { DataType, ItemType, JSONSceneVersion, ValueType } from '@galacean/effects-specification';
import { TEXT_WORLD_UNITS_PER_PIXEL } from '../../common/coordinate-mapping';
import { resolveDataPathId, toDataPath } from '../../common/data-path';
import { createId } from '../../common/id';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { migrateLegacyTransformPlayableAssetInPlace } from './legacy-transform-migration';

/** Latest canonical Galacean Effects JSONScene version targeted by scene migration. */
export const LATEST_GE_SCENE_VERSION = JSONSceneVersion.LATEST;

const MIN_SUPPORTED_GE_SCENE_VERSION: ParsedSceneVersion = { major: 3, minor: 5 };

interface ParsedSceneVersion {
  major: number;
  minor: number;
}

interface SceneMigrationStep {
  readonly targetVersion: JSONSceneVersion;
  readonly migrate: (scene: Record<string, unknown>) => Record<string, unknown>;
}

interface TextScaleMigrationInfo {
  item: Record<string, unknown>;
  scaleFactor: number;
  oldScaleX: number;
  oldScaleY: number;
  oldScaleZ: number;
}

const DEFAULT_TRACK_ASSET_DATA_TYPE: Readonly<Record<string, DataType>> = {
  [DataType.ActivationTrack]: DataType.ActivationPlayableAsset,
  [DataType.TransformTrack]: DataType.TransformPlayableAsset,
  [DataType.SpriteColorTrack]: DataType.SpriteColorPlayableAsset,
  [DataType.SubCompositionTrack]: DataType.SubCompositionPlayableAsset,
};

/**
 * Ordered version-upgrade chain mirroring `@galacean/effects` Runtime `getStandardJSON`.
 * Adding support for a newer `JSONSceneVersion` only appends one step here.
 */
const SCENE_MIGRATION_STEPS: readonly SceneMigrationStep[] = [
  { targetVersion: JSONSceneVersion['3_6'], migrate: version35Migration },
  { targetVersion: JSONSceneVersion['3_7'], migrate: version36Migration },
  { targetVersion: JSONSceneVersion['3_8'], migrate: version37Migration },
  { targetVersion: JSONSceneVersion['3_9'], migrate: version38Migration },
  { targetVersion: JSONSceneVersion['3_10'], migrate: version39Migration },
];

/**
 * Migrate a parsed GE JSONScene to `JSONSceneVersion.LATEST` without mutating
 * the caller's input object.
 */
export function migrateGEScene(rawScene: Record<string, unknown>): Record<string, unknown> {
  let scene = normalizeJSONValue(rawScene);
  const initialVersion = parseSceneVersion(scene['version']);

  if (initialVersion != null && compareVersion(initialVersion, MIN_SUPPORTED_GE_SCENE_VERSION) < 0) {
    const rawVersion = typeof scene['version'] === 'string'
      ? scene['version'].trim()
      : typeof scene['version'] === 'number' && Number.isFinite(scene['version'])
        ? String(scene['version'])
        : `${initialVersion.major}.${initialVersion.minor}`;

    throw new RangeError(
      `[ge2ir] Unsupported GE JSONScene version '${rawVersion}'. Versions below 3.5 are not supported.`,
    );
  }

  if (initialVersion != null && initialVersion.major === 3 && initialVersion.minor >= 5) {
    for (const step of SCENE_MIGRATION_STEPS) {
      const currentVersion = parseSceneVersion(scene['version']);
      const stepTarget = parseSceneVersion(step.targetVersion);

      if (currentVersion != null && stepTarget != null && compareVersion(currentVersion, stepTarget) < 0) {
        scene = step.migrate(scene);
      }
    }
  }

  return scene;
}

/** Normalize single-reference `mask.reference` records into `mask.references` (3.7 -> 3.8). */
function normalizeLegacyMaskReferences(scene: Record<string, unknown>): void {
  for (const component of records(scene['components'])) {
    const mask = component['mask'];

    if (!isRecord(mask) || mask['references'] != null || !isRecord(mask['reference'])) {
      continue;
    }
    const { reference, inverted, ...remaining } = mask;

    component['mask'] = {
      ...remaining,
      isMask: mask['isMask'] ?? false,
      alphaMaskEnabled: mask['alphaMaskEnabled'] ?? false,
      references: [{ mask: reference, inverted: inverted ?? false }],
    };
  }
}

/** Migrate legacy `component.mask` track-matte records to `component.trackMatte` (3.8 -> 3.9). */
function migrateLegacyMasksToTrackMatte(scene: Record<string, unknown>): void {
  for (const component of records(scene['components'])) {
    const mask = component['mask'];

    if (component['dataType'] === DataType.MaskComponent || !isRecord(mask)) {
      continue;
    }
    if (component['trackMatte'] === undefined) {
      const rawReferences = Array.isArray(mask['references']) ? mask['references'] : undefined;
      const references = rawReferences?.map((entry): unknown => {
        if (!isRecord(entry)) {
          return entry;
        }
        const { mask: legacyMaskRef, ...rest } = entry;

        return legacyMaskRef !== undefined ? { ...rest, source: legacyMaskRef } : rest;
      });

      component['trackMatte'] = {
        isTrackMatte: mask['isMask'] ?? false,
        ...(mask['isMask'] === true && { sourceVisible: true }),
        alphaMaskEnabled: mask['alphaMaskEnabled'] ?? false,
        ...(references !== undefined && { references }),
      };
    }
    delete component['mask'];
  }
}

function migrateTimelineObjects(miscs: unknown[]): void {
  const objects = records(miscs);
  const objectById = indexById(objects);
  const templateById = new Map<string, Record<string, unknown>>();

  for (const object of objects) {
    if (typeof object['id'] === 'string') {
      templateById.set(object['id'], normalizeJSONValue(object));
    }
  }

  const claimedAssetIds = new Set<string>();

  for (const object of objects) {
    const clips = object['clips'];

    if (!Array.isArray(clips)) {
      continue;
    }
    const trackDataType = typeof object['dataType'] === 'string' ? object['dataType'] : '';

    object['clips'] = clips.flatMap(clip => {
      if (!isRecord(clip)) {
        return [];
      }
      const legacyAssetId = resolveDataPathId(clip['asset']);

      if (legacyAssetId != null) {
        const template = templateById.get(legacyAssetId);

        if (template == null) {
          return [toDataPath(legacyAssetId)];
        }
        const targetAsset = claimOrClonePlayableAsset(legacyAssetId, template, claimedAssetIds, objectById, miscs);

        targetAsset['start'] = typeof clip['start'] === 'number' ? clip['start'] : (targetAsset['start'] ?? 0);
        targetAsset['duration'] = typeof clip['duration'] === 'number'
          ? clip['duration']
          : (targetAsset['duration'] ?? 0);
        if (clip['endBehavior'] !== undefined) {
          targetAsset['endBehavior'] = clip['endBehavior'];
        }

        return [toDataPath(String(targetAsset['id']))];
      }

      const clipId = resolveDataPathId(clip);

      if (clipId != null) {
        const template = templateById.get(clipId);

        if (template == null) {
          return [toDataPath(clipId)];
        }
        const targetAsset = claimOrClonePlayableAsset(clipId, template, claimedAssetIds, objectById, miscs);

        return [toDataPath(String(targetAsset['id']))];
      }

      const synthesizedType = DEFAULT_TRACK_ASSET_DATA_TYPE[trackDataType];

      if (synthesizedType != null && (typeof clip['start'] === 'number' || typeof clip['duration'] === 'number')) {
        const synthesizedId = createId();
        const synthesizedAsset: Record<string, unknown> = {
          id: synthesizedId,
          dataType: synthesizedType,
          start: readNumber(clip['start'], 0),
          duration: readNumber(clip['duration'], 0),
          ...(clip['endBehavior'] !== undefined && { endBehavior: clip['endBehavior'] }),
        };

        miscs.push(synthesizedAsset);
        objectById.set(synthesizedId, synthesizedAsset);
        claimedAssetIds.add(synthesizedId);

        return [toDataPath(synthesizedId)];
      }

      return [];
    });
  }
}

function claimOrClonePlayableAsset(
  assetId: string,
  template: Record<string, unknown>,
  claimedAssetIds: Set<string>,
  objectById: Map<string, Record<string, unknown>>,
  miscs: unknown[],
): Record<string, unknown> {
  const existing = objectById.get(assetId);

  if (!claimedAssetIds.has(assetId) && existing != null) {
    claimedAssetIds.add(assetId);

    return existing;
  }
  const clonedId = createId();
  const clonedAsset: Record<string, unknown> = {
    ...normalizeJSONValue(template),
    id: clonedId,
  };

  miscs.push(clonedAsset);
  objectById.set(clonedId, clonedAsset);
  claimedAssetIds.add(clonedId);

  return clonedAsset;
}

function parseSceneVersion(version: unknown): ParsedSceneVersion | undefined {
  const text = version === undefined || version === null || (typeof version === 'string' && version.trim() === '')
    ? JSONSceneVersion['3_6']
    : typeof version === 'string'
      ? version.trim()
      : typeof version === 'number' && Number.isFinite(version)
        ? String(version)
        : '';
  const match = /^(\d+)(?:\.(\d+))?(?:\.\d+)?$/.exec(text);

  if (match == null) {
    return undefined;
  }

  return { major: Number(match[1]), minor: match[2] == null ? 0 : Number(match[2]) };
}

function compareVersion(left: ParsedSceneVersion, right: ParsedSceneVersion): number {
  return left.major !== right.major ? left.major - right.major : left.minor - right.minor;
}

function version35Migration(scene: Record<string, unknown>): Record<string, unknown> {
  for (const component of records(scene['components'])) {
    const dataType = component['dataType'];
    const options = isRecord(component['options']) ? component['options'] : undefined;

    if (dataType === DataType.RichTextComponent && options != null) {
      if (options['useLegacyRichText'] === undefined) {
        options['useLegacyRichText'] = options['lineGap'] === undefined;
      }
      if (options['TextVerticalAlign'] === undefined && options['textBaseline'] !== undefined) {
        options['TextVerticalAlign'] = options['textBaseline'];
      }
    }
    if (dataType === DataType.TextComponent && options != null) {
      if (options['TextVerticalAlign'] === undefined && options['textBaseline'] !== undefined) {
        options['TextVerticalAlign'] = options['textBaseline'];
      }
      const textColor = options['textColor'];

      if (
        Array.isArray(textColor) &&
        textColor.length >= 3 &&
        textColor.slice(0, 3).some(channel => typeof channel === 'number' && channel > 1)
      ) {
        options['textColor'] = [
          readNumber(textColor[0], 255) / 255,
          readNumber(textColor[1], 255) / 255,
          readNumber(textColor[2], 255) / 255,
          readNumber(textColor[3], 1),
        ];
      }
    }
  }
  scene['version'] = JSONSceneVersion['3_6'];

  return scene;
}

function version36Migration(scene: Record<string, unknown>): Record<string, unknown> {
  const items = records(scene['items']);
  const components = records(scene['components']);
  const compositions = records(scene['compositions']);
  const componentById = indexById(components);
  const itemById = indexById(items);
  const textInfos: TextScaleMigrationInfo[] = [];

  for (const item of items) {
    const transform = isRecord(item['transform']) ? item['transform'] : undefined;
    const scale = isRecord(transform?.['scale']) ? transform['scale'] : undefined;

    if (item['type'] !== ItemType.text || transform == null || scale == null) {
      continue;
    }
    const firstCompId = resolveDataPathId(records(item['components'])[0]);
    const textComponent = firstCompId == null ? undefined : componentById.get(firstCompId);
    const options = isRecord(textComponent?.['options']) ? textComponent['options'] : undefined;
    const textWidth = readPositiveNumber(options?.['textWidth']) ?? 1;
    const textHeight = readPositiveNumber(options?.['textHeight']);
    const oldScaleX = readNumber(scale['x'], 1);
    const oldScaleY = readNumber(scale['y'], 1);
    const oldScaleZ = readNumber(scale['z'], 1);
    const scaleFactor = (oldScaleX / textWidth) / TEXT_WORLD_UNITS_PER_PIXEL;

    if (Number.isFinite(scaleFactor) && Math.abs(scaleFactor) > 1e-12) {
      for (const candidate of items) {
        const childTransform = isRecord(candidate['transform']) ? candidate['transform'] : undefined;
        const childScale = isRecord(childTransform?.['scale']) ? childTransform['scale'] : undefined;

        if (candidate['parentId'] === item['id'] && childScale != null) {
          childScale['x'] = readNumber(childScale['x'], 1) * (oldScaleX / scaleFactor);
          childScale['y'] = readNumber(childScale['y'], 1) * (oldScaleY / scaleFactor);
          childScale['z'] = readNumber(childScale['z'], 1) * (oldScaleZ / scaleFactor);
        }
      }
      scale['x'] = scaleFactor;
      scale['y'] = scaleFactor;
      scale['z'] = scaleFactor;
      if (textHeight != null) {
        transform['size'] = {
          x: textWidth * TEXT_WORLD_UNITS_PER_PIXEL,
          y: textHeight * TEXT_WORLD_UNITS_PER_PIXEL,
        };
      } else {
        delete transform['size'];
      }
      textInfos.push({ item, scaleFactor, oldScaleX, oldScaleY, oldScaleZ });
    }
  }

  if (textInfos.length > 0 && Array.isArray(scene['animations']) && scene['animations'].length > 0) {
    migrateTextAnimatorScaleCurves(scene, textInfos);
  }

  for (const item of items) {
    if (!Array.isArray(item['children'])) {
      item['children'] = [];
    }
  }

  for (const composition of compositions) {
    const hasExistingChildren = Array.isArray(composition['children']) && composition['children'].length > 0;

    if (!hasExistingChildren) {
      composition['children'] = [];
    }
    for (const compRef of records(composition['components'])) {
      const compId = resolveDataPathId(compRef);
      const compData = compId == null ? undefined : componentById.get(compId);

      if (compData?.['dataType'] !== DataType.CompositionComponent) {
        continue;
      }
      if (!hasExistingChildren && Array.isArray(compData['items'])) {
        for (const itemRef of records(compData['items'])) {
          const itemId = resolveDataPathId(itemRef);
          const item = itemId == null ? undefined : itemById.get(itemId);

          if (item != null && item['parentId'] === undefined) {
            (composition['children'] as unknown[]).push(toDataPath(itemId!));
          }
        }
      }
      delete compData['items'];
    }
  }

  for (const item of items) {
    const parentId = item['parentId'];
    const itemId = item['id'];

    if (typeof parentId !== 'string' || typeof itemId !== 'string') {
      continue;
    }
    const parent = itemById.get(parentId);

    if (parent != null && Array.isArray(parent['children'])) {
      const exists = records(parent['children']).some(ref => resolveDataPathId(ref) === itemId);

      if (!exists) {
        parent['children'].push(toDataPath(itemId));
      }
    }
  }

  scene['version'] = JSONSceneVersion['3_7'];

  return scene;
}

function version37Migration(scene: Record<string, unknown>): Record<string, unknown> {
  const miscs = ensureArray(scene, 'miscs');

  normalizeLegacyMaskReferences(scene);

  for (const component of records(scene['components'])) {
    if (component['dataType'] !== DataType.SpriteComponent || component['sprite'] != null) {
      continue;
    }
    const splits = component['splits'];

    if (Array.isArray(splits) && splits.length > 1) {
      continue;
    }
    const renderer = isRecord(component['renderer']) ? component['renderer'] : undefined;
    const texture = renderer?.['texture'];
    const firstSplit = Array.isArray(splits) && Array.isArray(splits[0]) ? splits[0] as unknown[] : undefined;

    if (texture == null && firstSplit == null) {
      continue;
    }
    const rect: [number, number, number, number] = firstSplit != null && firstSplit.length >= 4
      ? [
          readNumber(firstSplit[0], 0),
          readNumber(firstSplit[1], 0),
          readNumber(firstSplit[2], 1),
          readNumber(firstSplit[3], 1),
        ]
      : [0, 0, 1, 1];
    const hasCustomRect = rect[0] !== 0 || rect[1] !== 0 || rect[2] !== 1 || rect[3] !== 1;
    const rotation = firstSplit?.[4] === 1 ? 1 : 0;
    const spriteId = createId();

    miscs.push({
      id: spriteId,
      dataType: DataType.Sprite,
      ...(texture != null && { texture }),
      ...(hasCustomRect && { rect }),
      ...(rotation === 1 && { rotation: 1 }),
    });
    component['sprite'] = toDataPath(spriteId);
    delete component['splits'];
    if (renderer != null) {
      delete renderer['texture'];
    }
  }

  scene['version'] = JSONSceneVersion['3_8'];

  return scene;
}

function version38Migration(scene: Record<string, unknown>): Record<string, unknown> {
  const rawComponents = records(scene['components']);
  const legacySkyboxIds = new Set<string>(
    rawComponents
      .filter(component => component['dataType'] === DataType.SkyboxComponent && !('environmentTexture' in component))
      .map(component => component['id'])
      .filter((id): id is string => typeof id === 'string'),
  );

  if (legacySkyboxIds.size > 0) {
    scene['components'] = rawComponents.filter(
      component => typeof component['id'] !== 'string' || !legacySkyboxIds.has(component['id']),
    );
    for (const composition of records(scene['compositions'])) {
      if (Array.isArray(composition['components'])) {
        composition['components'] = records(composition['components']).filter(ref => {
          const id = resolveDataPathId(ref);

          return id == null || !legacySkyboxIds.has(id);
        });
      }
    }
  }

  const items = records(scene['items']);

  for (const item of items) {
    if (legacySkyboxIds.size > 0 && Array.isArray(item['components'])) {
      item['components'] = records(item['components']).filter(ref => {
        const id = resolveDataPathId(ref);

        return id == null || !legacySkyboxIds.has(id);
      });
    }
    const content = isRecord(item['content']) ? item['content'] : undefined;
    const options = isRecord(content?.['options']) ? content['options'] : undefined;

    if (options != null && typeof options['refId'] === 'string') {
      item['refId'] = options['refId'];
      delete options['refId'];
      if (Object.keys(options).length === 0 && content != null) {
        delete content['options'];
      }
      if (content != null && Object.keys(content).length === 0) {
        delete item['content'];
      }
    }
  }

  const miscs = ensureArray(scene, 'miscs');
  const itemById = indexById(items);
  const components = records(scene['components']);
  const componentById = indexById(components);
  const bindings: Record<string, unknown>[] = [];

  migrateLegacyItemVisibility(items, componentById);

  for (const component of components) {
    if (component['dataType'] === DataType.CompositionComponent) {
      for (const binding of records(component['sceneBindings'])) {
        bindings.push(binding);
      }
    }
  }

  migrateLegacyMasksToTrackMatte(scene);
  migrateParticleEmitterPaths(components, itemById, indexById(records(miscs)), miscs, bindings);
  // Split shared PlayableAssets per clip slot first so each clip owns its timing before curve baking.
  migrateTimelineObjects(miscs);
  migrateSceneTransformAnimations(components, itemById, indexById(records(miscs)), miscs);

  scene['version'] = JSONSceneVersion['3_9'];

  return scene;
}

function version39Migration(scene: Record<string, unknown>): Record<string, unknown> {
  scene['version'] = JSONSceneVersion['3_10'];

  return scene;
}

function migrateLegacyItemVisibility(
  items: readonly Record<string, unknown>[],
  componentById: ReadonlyMap<string, Record<string, unknown>>,
): void {
  for (const item of items) {
    if (item['visible'] === undefined) {
      continue;
    }
    const targetComponents = records(item['components'])
      .map(ref => componentById.get(resolveDataPathId(ref) ?? ''))
      .filter((comp): comp is Record<string, unknown> => comp != null && comp['dataType'] !== DataType.MaskComponent);

    if (item['visible'] === false) {
      for (const component of targetComponents) {
        component['enabled'] = false;
      }
      const isComponentlessEditableItem =
        targetComponents.length === 0 &&
        (item['type'] === ItemType.null || item['type'] === ItemType.composition || typeof item['refId'] === 'string');

      if (!isComponentlessEditableItem) {
        delete item['visible'];
      }
    } else {
      delete item['visible'];
    }
  }
}

function migrateParticleEmitterPaths(
  components: readonly Record<string, unknown>[],
  itemById: ReadonlyMap<string, Record<string, unknown>>,
  miscById: Map<string, Record<string, unknown>>,
  miscs: unknown[],
  bindings: readonly Record<string, unknown>[],
): void {
  const assetRefCount = countClipAssetReferences(records(miscs));

  for (const component of components) {
    if (component['dataType'] !== DataType.ParticleSystem) {
      continue;
    }
    const emitterTransform = isRecord(component['emitterTransform']) ? component['emitterTransform'] : undefined;
    const path = emitterTransform?.['path'];

    if (path == null) {
      continue;
    }
    const itemId = resolveDataPathId(component['item']);
    const item = itemId == null ? undefined : itemById.get(itemId);

    if (item == null || itemId == null) {
      delete component['emitterTransform'];
      continue;
    }
    const itemBindings = bindings.filter(binding => resolveDataPathId(binding['value']) === itemId);

    for (const binding of itemBindings) {
      const parentTrackId = resolveDataPathId(binding['key']);
      const parentTrack = parentTrackId == null ? undefined : miscById.get(parentTrackId);

      if (parentTrack?.['dataType'] !== DataType.ObjectBindingTrack) {
        continue;
      }
      const children = Array.isArray(parentTrack['children']) ? parentTrack['children'] : [];
      const existingTransformTrack = records(children)
        .map(ref => {
          const id = resolveDataPathId(ref);

          return id == null ? undefined : miscById.get(id);
        })
        .find(track => track?.['dataType'] === DataType.TransformTrack);

      if (
        existingTransformTrack != null &&
        tryAttachPathToEmptySingleClip(existingTransformTrack, path, miscById, assetRefCount)
      ) {
        continue;
      }

      const playableId = createId();
      const playable: Record<string, unknown> = {
        id: playableId,
        dataType: DataType.TransformPlayableAsset,
        start: readNumber(item['delay'], 0),
        duration: readNumber(item['duration'], 0),
        ...(item['endBehavior'] !== undefined && { endBehavior: item['endBehavior'] }),
        positionOverLifetime: { path: normalizeJSONValue(path) },
      };
      const clipRef = toDataPath(playableId);

      miscs.push(playable);
      miscById.set(playableId, playable);

      if (existingTransformTrack != null && Array.isArray(existingTransformTrack['clips'])) {
        existingTransformTrack['clips'].push(clipRef);
      } else {
        const trackId = createId();
        const track: Record<string, unknown> = {
          id: trackId,
          dataType: DataType.TransformTrack,
          children: [],
          clips: [clipRef],
        };

        children.unshift(toDataPath(trackId));
        parentTrack['children'] = children;
        miscs.push(track);
        miscById.set(trackId, track);
      }
    }

    delete component['emitterTransform'];
  }
}

function countClipAssetReferences(miscObjects: readonly Record<string, unknown>[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const object of miscObjects) {
    for (const clip of records(object['clips'])) {
      const assetId = resolveDataPathId(clip['asset']) ?? resolveDataPathId(clip);

      if (assetId != null) {
        counts.set(assetId, (counts.get(assetId) ?? 0) + 1);
      }
    }
  }

  return counts;
}

function tryAttachPathToEmptySingleClip(
  transformTrack: Record<string, unknown>,
  path: unknown,
  miscById: ReadonlyMap<string, Record<string, unknown>>,
  assetRefCount: ReadonlyMap<string, number>,
): boolean {
  const clips = records(transformTrack['clips']);

  if (clips.length !== 1) {
    return false;
  }
  const assetId = resolveDataPathId(clips[0]['asset']) ?? resolveDataPathId(clips[0]);
  const asset = assetId == null ? undefined : miscById.get(assetId);

  if (asset?.['dataType'] !== DataType.TransformPlayableAsset || (assetRefCount.get(assetId!) ?? 0) > 1) {
    return false;
  }
  const existingPos = asset['positionOverLifetime'];

  if (existingPos != null && (!isRecord(existingPos) || Object.keys(existingPos).length > 0)) {
    return false;
  }
  asset['positionOverLifetime'] = { path: normalizeJSONValue(path) };

  return true;
}

function migrateSceneTransformAnimations(
  components: readonly Record<string, unknown>[],
  itemById: ReadonlyMap<string, Record<string, unknown>>,
  miscById: Map<string, Record<string, unknown>>,
  miscs: unknown[],
): void {
  const assetTemplates = new Map<string, Record<string, unknown>>();
  const trackTemplates = new Map<string, Record<string, unknown>>();

  for (const [id, misc] of miscById) {
    if (misc['dataType'] === DataType.TransformPlayableAsset) {
      assetTemplates.set(id, normalizeJSONValue(misc));
    } else if (Array.isArray(misc['children']) || Array.isArray(misc['clips'])) {
      trackTemplates.set(id, normalizeJSONValue(misc));
    }
  }

  const claimedRootTracks = new Set<string>();
  const claimedTransformTracks = new Set<string>();
  const convertedAssetIds = new Set<string>();

  for (const component of components) {
    if (component['dataType'] !== DataType.CompositionComponent) {
      continue;
    }
    const timelineId = resolveDataPathId(component['timelineAsset']);
    const timeline = timelineId == null ? undefined : miscById.get(timelineId);
    const sceneBindings = records(component['sceneBindings']);

    if (sceneBindings.length === 0) {
      continue;
    }
    // Clone ObjectBindingTrack trees shared across multiple sceneBindings so each bound target owns its tracks.
    for (const binding of sceneBindings) {
      const trackId = resolveDataPathId(binding['key']);

      if (trackId == null) {
        continue;
      }
      if (!claimedRootTracks.has(trackId)) {
        claimedRootTracks.add(trackId);
        continue;
      }
      const clonedRootId = cloneTrackSubtree(trackId, trackTemplates, miscById, miscs);

      if (clonedRootId != null) {
        binding['key'] = toDataPath(clonedRootId);
        claimedRootTracks.add(clonedRootId);
        if (timeline != null && Array.isArray(timeline['tracks'])) {
          timeline['tracks'].push(toDataPath(clonedRootId));
        }
      }
    }

    const boundItemByTrackId = new Map<string, Record<string, unknown> | undefined>();

    for (const binding of records(component['sceneBindings'])) {
      const trackId = resolveDataPathId(binding['key']);
      const targetId = resolveDataPathId(binding['value']);

      if (trackId != null) {
        boundItemByTrackId.set(trackId, targetId == null ? undefined : itemById.get(targetId));
      }
    }

    const visitedRoots = new Set<string>();
    const visit = (trackId: string, parentItem?: Record<string, unknown>): void => {
      const track = miscById.get(trackId);

      if (track == null) {
        return;
      }
      // Explicit component bindings must not inherit the parent item's transform context.
      const item = boundItemByTrackId.has(trackId) ? boundItemByTrackId.get(trackId) : parentItem;

      if (item != null && track['dataType'] === DataType.TransformTrack && Array.isArray(track['clips'])) {
        const clips = track['clips'] as unknown[];

        for (let index = 0; index < clips.length; index++) {
          const assetId = resolveDataPathId(clips[index]);

          if (assetId == null) {
            continue;
          }
          let targetAsset = miscById.get(assetId);

          if (targetAsset?.['dataType'] !== DataType.TransformPlayableAsset) {
            continue;
          }
          if (convertedAssetIds.has(assetId)) {
            const template = assetTemplates.get(assetId);

            if (template == null) {
              continue;
            }
            const clonedAssetId = createId();
            const clonedAsset: Record<string, unknown> = {
              ...normalizeJSONValue(template),
              id: clonedAssetId,
            };

            miscs.push(clonedAsset);
            miscById.set(clonedAssetId, clonedAsset);
            clips[index] = toDataPath(clonedAssetId);
            targetAsset = clonedAsset;
            convertedAssetIds.add(clonedAssetId);
          } else {
            convertedAssetIds.add(assetId);
          }
          migrateLegacyTransformPlayableAssetInPlace(
            targetAsset,
            item['transform'],
            readNumber(targetAsset['duration'], 0),
          );
        }
      }
      if (!Array.isArray(track['children'])) {
        return;
      }
      const children = track['children'] as unknown[];

      for (let index = 0; index < children.length; index++) {
        let childId = resolveDataPathId(children[index]);

        if (childId == null) {
          continue;
        }
        const childTrack = miscById.get(childId);

        if (childTrack?.['dataType'] === DataType.TransformTrack) {
          if (claimedTransformTracks.has(childId)) {
            const clonedChildId = cloneTrackSubtree(childId, trackTemplates, miscById, miscs);

            if (clonedChildId != null) {
              children[index] = toDataPath(clonedChildId);
              childId = clonedChildId;
            }
          }
          claimedTransformTracks.add(childId);
        }
        visit(childId, item);
      }
    };

    if (timeline != null) {
      for (const trackRef of records(timeline['tracks'])) {
        const trackId = resolveDataPathId(trackRef);

        if (trackId != null && !visitedRoots.has(trackId)) {
          visitedRoots.add(trackId);
          visit(trackId);
        }
      }
    }
    for (const trackId of boundItemByTrackId.keys()) {
      if (!visitedRoots.has(trackId)) {
        visitedRoots.add(trackId);
        visit(trackId);
      }
    }
  }
}

function cloneTrackSubtree(
  trackId: string,
  trackTemplates: ReadonlyMap<string, Record<string, unknown>>,
  miscById: Map<string, Record<string, unknown>>,
  miscs: unknown[],
): string | undefined {
  const source = trackTemplates.get(trackId) ?? miscById.get(trackId);

  if (source == null) {
    return undefined;
  }
  const clonedId = createId();
  const cloned: Record<string, unknown> = {
    ...normalizeJSONValue(source),
    id: clonedId,
  };

  if (Array.isArray(cloned['children'])) {
    cloned['children'] = records(cloned['children']).flatMap(childRef => {
      const childId = resolveDataPathId(childRef);
      const clonedChildId = childId == null ? undefined : cloneTrackSubtree(childId, trackTemplates, miscById, miscs);

      return clonedChildId == null ? [] : [toDataPath(clonedChildId)];
    });
  }
  miscs.push(cloned);
  miscById.set(clonedId, cloned);

  return clonedId;
}

function migrateTextAnimatorScaleCurves(
  scene: Record<string, unknown>,
  textInfos: readonly TextScaleMigrationInfo[],
): void {
  const items = records(scene['items']);
  const components = records(scene['components']);
  const animations = records(scene['animations']);
  const compositions = records(scene['compositions']);
  const itemById = indexById(items);
  const componentById = indexById(components);
  const animationById = indexById(animations);
  const childrenByParentId = new Map<string, Record<string, unknown>[]>();

  for (const item of items) {
    const parentId = item['parentId'];

    if (typeof parentId === 'string') {
      const list = childrenByParentId.get(parentId) ?? [];

      list.push(item);
      childrenByParentId.set(parentId, list);
    }
  }

  const selfInfoById = new Map<string, TextScaleMigrationInfo>();
  const childInfoById = new Map<string, TextScaleMigrationInfo>();

  for (const info of textInfos) {
    const itemId = info.item['id'];

    if (typeof itemId !== 'string') {
      continue;
    }
    selfInfoById.set(itemId, info);
    for (const child of childrenByParentId.get(itemId) ?? []) {
      if (typeof child['id'] === 'string') {
        childInfoById.set(child['id'], info);
      }
    }
  }

  for (const composition of compositions) {
    let animator: Record<string, unknown> | undefined;
    let compositionComp: Record<string, unknown> | undefined;

    for (const compRef of records(composition['components'])) {
      const comp = componentById.get(resolveDataPathId(compRef) ?? '');

      if (comp?.['dataType'] === DataType.Animator) {
        animator = comp;
      } else if (comp?.['dataType'] === DataType.CompositionComponent) {
        compositionComp = comp;
      }
    }
    if (animator == null) {
      continue;
    }
    const topItems = collectCompositionTopItems(composition, compositionComp, itemById);
    const graphAsset = animationById.get(resolveDataPathId(animator['graphAsset']) ?? '');
    const graphDataSet = isRecord(graphAsset?.['graphDataSet']) ? graphAsset['graphDataSet'] : undefined;

    for (const resourceRef of records(graphDataSet?.['resources'])) {
      const clip = animationById.get(resolveDataPathId(resourceRef) ?? '');

      for (const scaleCurve of records(clip?.['scaleCurves'])) {
        const path = typeof scaleCurve['path'] === 'string' ? scaleCurve['path'] : '';
        const target = resolveItemPath(topItems, path, childrenByParentId);
        const targetId = typeof target?.['id'] === 'string' ? target['id'] : undefined;

        if (targetId == null) {
          continue;
        }
        const selfInfo = selfInfoById.get(targetId);

        if (selfInfo != null) {
          scaleVector3CurveInPlace(
            scaleCurve['keyFrames'],
            selfInfo.scaleFactor / selfInfo.oldScaleX,
            selfInfo.scaleFactor / selfInfo.oldScaleY,
            selfInfo.scaleFactor / selfInfo.oldScaleZ,
          );
          continue;
        }
        const childInfo = childInfoById.get(targetId);

        if (childInfo != null) {
          scaleVector3CurveInPlace(
            scaleCurve['keyFrames'],
            childInfo.oldScaleX / childInfo.scaleFactor,
            childInfo.oldScaleY / childInfo.scaleFactor,
            childInfo.oldScaleZ / childInfo.scaleFactor,
          );
        }
      }
    }
  }
}

function collectCompositionTopItems(
  composition: Record<string, unknown>,
  compositionComp: Record<string, unknown> | undefined,
  itemById: ReadonlyMap<string, Record<string, unknown>>,
): Record<string, unknown>[] {
  if (Array.isArray(compositionComp?.['items'])) {
    return records(compositionComp['items'])
      .map(ref => itemById.get(resolveDataPathId(ref) ?? ''))
      .filter((item): item is Record<string, unknown> => item != null && item['parentId'] == null);
  }

  return records(composition['children'])
    .map(ref => itemById.get(resolveDataPathId(ref) ?? ''))
    .filter((item): item is Record<string, unknown> => item != null);
}

function resolveItemPath(
  topItems: readonly Record<string, unknown>[],
  path: string,
  childrenByParentId: ReadonlyMap<string, Record<string, unknown>[]>,
): Record<string, unknown> | undefined {
  if (path === '') {
    return undefined;
  }
  const segments = path.split('/');
  let current = topItems.find(item => item['name'] === segments[0]);

  for (let index = 1; index < segments.length && current != null; index++) {
    const currentId = typeof current['id'] === 'string' ? current['id'] : '';

    current = (childrenByParentId.get(currentId) ?? []).find(child => child['name'] === segments[index]);
  }

  return current;
}

function scaleVector3CurveInPlace(keyFrames: unknown, fx: number, fy: number, fz: number): void {
  if (!Array.isArray(keyFrames) || keyFrames[0] !== ValueType.VECTOR3_CURVE || !Array.isArray(keyFrames[1])) {
    return;
  }
  const axes = keyFrames[1] as unknown[];

  scaleBezierAxisInPlace(axes[0], fx);
  scaleBezierAxisInPlace(axes[1], fy);
  scaleBezierAxisInPlace(axes[2], fz);
}

function scaleBezierAxisInPlace(bezier: unknown, factor: number): void {
  if (!Array.isArray(bezier) || bezier[0] !== ValueType.BEZIER_CURVE || !Array.isArray(bezier[1])) {
    return;
  }
  for (const kf of bezier[1] as unknown[]) {
    if (!Array.isArray(kf) || kf.length < 2 || !Array.isArray(kf[1])) {
      continue;
    }
    const coords = kf[1] as number[];

    for (let index = 1; index < coords.length; index += 2) {
      coords[index] *= factor;
    }
  }
}

function ensureArray(record: Record<string, unknown>, key: string): unknown[] {
  if (Array.isArray(record[key])) {
    return record[key] as unknown[];
  }
  const created: unknown[] = [];

  record[key] = created;

  return created;
}

function indexById(items: readonly Record<string, unknown>[]): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();

  for (const item of items) {
    if (typeof item['id'] === 'string') {
      map.set(item['id'], item);
    }
  }

  return map;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}
