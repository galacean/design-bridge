import { describe, expect, it } from 'vitest';
import {
  BezierKeyframeType,
  DataType,
  EndBehavior,
  ItemType,
  JSONSceneVersion,
  ValueType,
  type ComponentData,
  type EffectsObjectData,
  type ParticleSystemData,
  type TrackAssetData,
  type TransformPlayableAssetData,
} from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE } from '../../src';
import { LATEST_GE_SCENE_VERSION, migrateGEScene } from '../../src/ge2ir/migration/migrate-scene';
import { migrateLegacyPositionOverLifetime } from '../../src/ge2ir/migration/legacy-transform-migration';

const isTransformAsset = (misc: EffectsObjectData): misc is TransformPlayableAssetData =>
  misc.dataType === DataType.TransformPlayableAsset;
const isTrackAsset = (misc: EffectsObjectData): misc is TrackAssetData =>
  'clips' in misc && Array.isArray(misc.clips);
const isParticleSystem = (component: ComponentData): component is ParticleSystemData =>
  component.dataType === DataType.ParticleSystem;

interface LegacySceneOptions {
  version?: string;
  duration?: number;
  previewSize?: [number, number];
  items: Record<string, unknown>[];
  components?: Record<string, unknown>[];
  sceneBindings?: Record<string, unknown>[];
  miscs?: Record<string, unknown>[];
  geometries?: Record<string, unknown>[];
  images?: Record<string, unknown>[];
  textures?: Record<string, unknown>[];
}

function createLegacyScene(options: LegacySceneOptions): Record<string, unknown> {
  const version = options.version ?? '3.7';
  const isLegacyFlat = version === '3.5' || version === '3.6';
  const itemRefs = options.items.map(item => ({ id: item['id'] }));
  const hasTimeline = (options.miscs ?? []).some(misc => misc['id'] === 'timeline');

  return {
    version,
    type: 'ge',
    compositionId: 'root',
    compositions: [{
      id: 'root',
      duration: options.duration ?? 2,
      previewSize: options.previewSize ?? [200, 200],
      components: [{ id: 'root-comp' }],
      ...(!isLegacyFlat && { children: itemRefs }),
    }],
    items: options.items,
    components: [
      {
        id: 'root-comp',
        dataType: DataType.CompositionComponent,
        item: { id: 'root' },
        ...(isLegacyFlat && { items: itemRefs }),
        ...(hasTimeline && { timelineAsset: { id: 'timeline' } }),
        sceneBindings: options.sceneBindings ?? [],
      },
      ...(options.components ?? []),
    ],
    miscs: options.miscs ?? [],
    geometries: options.geometries ?? [],
    images: options.images ?? [],
    textures: options.textures ?? [],
  };
}

describe('migrateGEScene', () => {
  it.each(['3.4', '3.3', '3.4.0', '2.0', '2', 2, 2.0, 3.0, 3.4])('rejects GE JSONScene version %j below 3.5', version => {
    const source = createLegacyScene({
      version: '3.6',
      items: [{
        id: 'particle-item', name: 'particle-item', type: ItemType.particle, delay: 0, duration: 2,
        components: [],
      }],
    });

    source['version'] = version;
    const expectedText = String(version).replaceAll('.', '\\.');

    expect(() => migrateGEScene(source)).toThrow(RangeError);
    expect(() => migrateGEScene(source)).toThrow(new RegExp(`'${expectedText}'.*below 3\\.5`));
    expect(() => convertGEToIR(source, { frameRate: 30 })).toThrow(RangeError);
  });

  it('migrates 3.5 scenes step-by-step to LATEST_GE_SCENE_VERSION without mutating input', () => {
    const source = createLegacyScene({
      version: '3.5',
      duration: 1,
      items: [{
        id: 'title-item', name: 'title-item', type: ItemType.text, delay: 0, duration: 1,
        components: [{ id: 'title-comp' }],
        transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 2.46, y: 2.46, z: 2.46 } },
      }],
      components: [{
        id: 'title-comp', dataType: DataType.TextComponent, item: { id: 'title-item' },
        options: { text: 'Hi', textWidth: 200, textHeight: 50, textColor: [255, 128, 0, 1], textBaseline: 1 },
      }],
    });
    const snapshot = structuredClone(source);
    const migrated = migrateGEScene(source);

    expect(source).toEqual(snapshot);
    expect(LATEST_GE_SCENE_VERSION).toBe(JSONSceneVersion.LATEST);
    expect(migrated['version']).toBe(LATEST_GE_SCENE_VERSION);
    expect((migrated['compositions'] as Record<string, unknown>[])[0]['children']).toEqual([{ id: 'title-item' }]);
    expect(
      (migrated['components'] as Record<string, unknown>[]).find(c => c['id'] === 'title-comp')?.['options'],
    ).toMatchObject({ TextVerticalAlign: 1, textColor: [1, 128 / 255, 0, 1] });
  });

  it('migrates 3.7 EffectComponent transforms, visibility=false, and ParticleSystem emitterTransform paths', () => {
    const source = createLegacyScene({
      previewSize: [640, 480],
      items: [
        {
          id: 'effect-item', name: 'effect-item', type: 'effect', visible: false, delay: 0, duration: 2,
          components: [{ id: 'effect-comp' }], children: [],
          transform: { position: { x: 1, y: -2, z: 0 }, eulerHint: { x: 0, y: 0, z: 15 }, scale: { x: 3, y: 4, z: 1 } },
        },
        {
          id: 'particle-item', name: 'particle-item', type: ItemType.particle, delay: 0, duration: 2,
          components: [{ id: 'particle-comp' }], children: [],
          transform: { position: { x: 2, y: 3, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
      ],
      sceneBindings: [
        { key: { id: 'effect-binding' }, value: { id: 'effect-item' } },
        { key: { id: 'particle-binding' }, value: { id: 'particle-item' } },
      ],
      components: [
        {
          id: 'effect-comp', dataType: DataType.EffectComponent, item: { id: 'effect-item' },
          geometry: { id: 'geo' }, materials: [],
        },
        {
          id: 'particle-comp', dataType: DataType.ParticleSystem, item: { id: 'particle-item' },
          options: {
            startLifetime: [ValueType.CONSTANT, 1], startSpeed: [ValueType.CONSTANT, 1],
            startSize: [ValueType.CONSTANT, 1], maxCount: 10,
          },
          emission: { rateOverTime: [ValueType.CONSTANT, 5] },
          renderer: { renderMode: 0 },
          emitterTransform: {
            path: [ValueType.LINEAR_PATH, [[[0, 0, 1, 1], [1, 1, 1, 1]], [[0, 0, 0], [4, -1, 0]]]],
          },
        },
      ],
      miscs: [
        {
          id: 'timeline', dataType: DataType.TimelineAsset,
          tracks: [{ id: 'effect-binding' }, { id: 'particle-binding' }],
        },
        {
          id: 'effect-binding', dataType: DataType.ObjectBindingTrack,
          children: [{ id: 'effect-tf-track' }], clips: [],
        },
        {
          id: 'effect-tf-track', dataType: DataType.TransformTrack, children: [],
          clips: [{ start: 0, duration: 2, endBehavior: 0, asset: { id: 'effect-tf-asset' } }],
        },
        {
          id: 'effect-tf-asset', dataType: DataType.TransformPlayableAsset,
          sizeOverLifetime: {
            size: [ValueType.BEZIER_CURVE, [[BezierKeyframeType.LINE, [0, 0.5]], [BezierKeyframeType.LINE, [1, 2]]]],
          },
          rotationOverLifetime: { asRotation: true, z: [ValueType.CONSTANT, 30] },
          positionOverLifetime: {
            linearX: [
              ValueType.BEZIER_CURVE,
              [[BezierKeyframeType.LINE, [0, -0.5]], [BezierKeyframeType.LINE, [1, 1.5]]],
            ],
            asMovement: true,
          },
        },
        {
          id: 'particle-binding', dataType: DataType.ObjectBindingTrack,
          children: [{ id: 'particle-tf-track' }], clips: [],
        },
        {
          id: 'particle-tf-track', dataType: DataType.TransformTrack, children: [],
          clips: [{ start: 0, duration: 2, endBehavior: 0, asset: { id: 'particle-tf-asset' } }],
        },
        {
          id: 'particle-tf-asset', dataType: DataType.TransformPlayableAsset,
          rotationOverLifetime: { separateAxes: true, asRotation: true, x: [ValueType.CONSTANT, 90] },
          positionOverLifetime: {},
        },
      ],
      geometries: [{ id: 'geo', dataType: DataType.Geometry, attributes: {} }],
    });

    const snapshot = structuredClone(source);
    const imported = convertGEToIR(source, { frameRate: 30 });
    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData }).scene;

    expect(source).toEqual(snapshot);
    expect(exported.version).toBe(LATEST_GE_SCENE_VERSION);

    const exportedEffectItem = exported.items.find(item => item.id === 'effect-item');
    const exportedEffectComp = exported.components.find(component => component.id === 'effect-comp');

    expect(exportedEffectItem != null && 'visible' in exportedEffectItem).toBe(false);
    expect(exportedEffectComp?.enabled).toBe(false);

    const effectAsset = exported.miscs.find(
      (misc): misc is TransformPlayableAssetData => isTransformAsset(misc) && misc.id === 'effect-tf-asset',
    );

    expect(effectAsset).toMatchObject({
      start: 0, duration: 2,
      sizeOverLifetime: {
        separateAxes: true,
        x: [ValueType.BEZIER_CURVE, [[BezierKeyframeType.LINE, [0, 1.5]], [BezierKeyframeType.LINE, [1, 6]]]],
        y: [ValueType.BEZIER_CURVE, [[BezierKeyframeType.LINE, [0, 2]], [BezierKeyframeType.LINE, [1, 8]]]],
        z: [ValueType.BEZIER_CURVE, [[BezierKeyframeType.LINE, [0, 1.5]], [BezierKeyframeType.LINE, [1, 6]]]],
      },
      rotationOverLifetime: {
        separateAxes: true, asRotation: true,
        x: [ValueType.CONSTANT, 0], y: [ValueType.CONSTANT, 0], z: [ValueType.CONSTANT, 45],
      },
      positionOverLifetime: {
        path: [ValueType.LINEAR_PATH, [expect.any(Array), [[0.5, -2, 0], [2.5, -2, 0]]]],
      },
    });

    const exportedParticle = exported.components.find(isParticleSystem);

    expect(exportedParticle != null && 'emitterTransform' in exportedParticle).toBe(false);
    expect(
      exported.miscs.filter(
        (misc): misc is TransformPlayableAssetData => isTransformAsset(misc) && misc.id !== 'effect-tf-asset',
      ),
    ).toContainEqual(expect.objectContaining({
      positionOverLifetime: { path: [ValueType.LINEAR_PATH, [expect.any(Array), [[2, 3, 0], [6, 2, 0]]]] },
    }));
  });

  it(
    'preserves Hermite LINEAR_PATH and spatial BEZIER_CURVE_PATH semantics under zero and mixed linear movement',
    () => {
    const bezierPath = [
      ValueType.BEZIER_CURVE_PATH,
      [
        [[BezierKeyframeType.LINE, [0, 0]], [BezierKeyframeType.LINE, [1, 1]]],
        [[0, 0, 0], [10, 0, 0]],
        [[0, 6, 0], [10, 6, 0]],
      ],
    ];
    const linearPath = [ValueType.LINEAR_PATH, [[[0, 0, 1, 1], [1, 1, 1, 1]], [[0, 0, 0], [8, -2, 0]]]];

    expect(migrateLegacyPositionOverLifetime({ linearX: [ValueType.CONSTANT, 0], path: bezierPath }, [1, 2, 0], 2))
      .toEqual({
        path: [
          ValueType.BEZIER_CURVE_PATH,
          [
            [[BezierKeyframeType.LINE, [0, 0]], [BezierKeyframeType.LINE, [1, 1]]],
            [[1, 2, 0], [11, 2, 0]],
            [[1, 8, 0], [11, 8, 0]],
          ],
        ],
      });
    expect(migrateLegacyPositionOverLifetime({ linearX: 0, path: linearPath }, [1, 2, 0], 2)).toEqual({
      path: [ValueType.LINEAR_PATH, [[[0, 0, 1, 1], [1, 1, 1, 1]], [[1, 2, 0], [9, 0, 0]]]],
    });

    const mixedBezier = migrateLegacyPositionOverLifetime(
      { linearX: [ValueType.CONSTANT, 2], asMovement: false, path: bezierPath },
      [1, 2, 0],
      2,
    );
    const sampledBezier = (((mixedBezier?.['path'] as unknown[])?.[1] as unknown[])?.[1] ?? []) as number[][];

    expect(sampledBezier[0]).toEqual([1, 2, 0]);
    expect(sampledBezier[sampledBezier.length - 1]).toEqual([15, 2, 0]);
    expect(Math.max(...sampledBezier.map(point => point[1]))).toBeGreaterThan(6.4);

    const mixedLinear = migrateLegacyPositionOverLifetime(
      { linearY: [ValueType.CONSTANT, 1.5], asMovement: false, path: linearPath },
      [1, 2, 0],
      2,
    );
    const sampledLinear = (((mixedLinear?.['path'] as unknown[])?.[1] as unknown[])?.[1] ?? []) as number[][];

    expect(sampledLinear[0]).toEqual([1, 2, 0]);
    expect(sampledLinear[sampledLinear.length - 1]).toEqual([9, 3, 0]);
  });

  it('isolates shared TransformPlayableAssets across distinct bound items and clip timings', () => {
    const source = createLegacyScene({
      duration: 6,
      previewSize: [400, 400],
      items: [
        {
          id: 'item-a', name: 'item-a', type: 'effect', delay: 0, duration: 1, components: [], children: [],
          transform: { position: { x: 1, y: 2, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'item-b', name: 'item-b', type: 'effect', delay: 2, duration: 4, components: [], children: [],
          transform: { position: { x: 10, y: 20, z: 0 }, scale: { x: 2, y: 3, z: 1 } },
        },
      ],
      sceneBindings: [
        { key: { id: 'bind-a' }, value: { id: 'item-a' } },
        { key: { id: 'bind-b' }, value: { id: 'item-b' } },
      ],
      miscs: [
        { id: 'timeline', dataType: DataType.TimelineAsset, tracks: [{ id: 'bind-a' }, { id: 'bind-b' }] },
        { id: 'bind-a', dataType: DataType.ObjectBindingTrack, children: [{ id: 'tf-a' }], clips: [] },
        { id: 'bind-b', dataType: DataType.ObjectBindingTrack, children: [{ id: 'tf-b' }], clips: [] },
        {
          id: 'tf-a', dataType: DataType.TransformTrack, children: [],
          clips: [{ start: 0, duration: 1, endBehavior: EndBehavior.destroy, asset: { id: 'shared-tf' } }],
        },
        {
          id: 'tf-b', dataType: DataType.TransformTrack, children: [],
          clips: [{ start: 2, duration: 4, endBehavior: EndBehavior.freeze, asset: { id: 'shared-tf' } }],
        },
        {
          id: 'shared-tf', dataType: DataType.TransformPlayableAsset,
          sizeOverLifetime: { size: [ValueType.CONSTANT, 2] },
          positionOverLifetime: { linearX: [ValueType.CONSTANT, 3], asMovement: false },
        },
      ],
    });

    const miscs = migrateGEScene(source)['miscs'] as EffectsObjectData[];
    const assetAId = miscs.find((m): m is TrackAssetData => isTrackAsset(m) && m.id === 'tf-a')?.clips[0]?.id;
    const assetBId = miscs.find((m): m is TrackAssetData => isTrackAsset(m) && m.id === 'tf-b')?.clips[0]?.id;

    expect(assetAId).toBeDefined();
    expect(assetBId).toBeDefined();
    expect(assetAId).not.toBe(assetBId);
    expect(miscs.find((m): m is TransformPlayableAssetData => isTransformAsset(m) && m.id === assetAId)).toMatchObject({
      start: 0, duration: 1, endBehavior: EndBehavior.destroy,
      sizeOverLifetime: { separateAxes: true, x: [ValueType.CONSTANT, 2], y: [ValueType.CONSTANT, 2] },
      positionOverLifetime: { path: [ValueType.LINEAR_PATH, [expect.any(Array), [[1, 2, 0], [4, 2, 0]]]] },
    });
    expect(miscs.find((m): m is TransformPlayableAssetData => isTransformAsset(m) && m.id === assetBId)).toMatchObject({
      start: 2, duration: 4, endBehavior: EndBehavior.freeze,
      sizeOverLifetime: { separateAxes: true, x: [ValueType.CONSTANT, 4], y: [ValueType.CONSTANT, 6] },
      positionOverLifetime: { path: [ValueType.LINEAR_PATH, [expect.any(Array), [[10, 20, 0], [22, 20, 0]]]] },
    });
  });

  it(
    'synthesizes PlayableAssets for asset-less clips and overrides static rotation when absolute rotation is 0',
    () => {
    const source = createLegacyScene({
      images: [{ id: 'img', url: 'https://example.com/a.png' }],
      textures: [{ id: 'tex', source: { id: 'img' } }],
      items: [{
        id: 'sprite-item', name: 'sprite-item', type: ItemType.sprite, delay: 0, duration: 2,
        components: [{ id: 'sprite-comp' }], children: [],
        transform: {
          position: { x: 0, y: 0, z: 0 }, eulerHint: { x: 0, y: 0, z: 45 },
          scale: { x: 1, y: 1, z: 1 }, size: { x: 2, y: 2 },
        },
      }],
      components: [{
        id: 'sprite-comp', dataType: DataType.SpriteComponent, item: { id: 'sprite-item' },
        renderer: { texture: { id: 'tex' } }, options: { startColor: [1, 1, 1, 1] },
      }],
      sceneBindings: [
        { key: { id: 'sprite-binding' }, value: { id: 'sprite-item' } },
        { key: { id: 'comp-binding' }, value: { id: 'sprite-comp' } },
      ],
      miscs: [
        {
          id: 'timeline', dataType: DataType.TimelineAsset,
          tracks: [{ id: 'sprite-binding' }, { id: 'comp-binding' }],
        },
        { id: 'sprite-binding', dataType: DataType.ObjectBindingTrack, children: [{ id: 'sprite-tf' }], clips: [] },
        {
          id: 'sprite-tf', dataType: DataType.TransformTrack, children: [],
          clips: [{ start: 0, duration: 2, asset: { id: 'sprite-tf-asset' } }],
        },
        {
          id: 'sprite-tf-asset', dataType: DataType.TransformPlayableAsset,
          rotationOverLifetime: { asRotation: true, z: [ValueType.CONSTANT, -45] },
        },
        { id: 'comp-binding', dataType: DataType.ObjectBindingTrack, children: [{ id: 'comp-act' }], clips: [] },
        {
          id: 'comp-act', dataType: DataType.ActivationTrack, children: [],
          clips: [{ start: 0.25, duration: 1.5, endBehavior: EndBehavior.freeze }],
        },
      ],
    });

    const imported = convertGEToIR(source, { frameRate: 30 });
    const layer = imported.scene.compositions[0]?.layers.find(candidate => candidate.name === 'sprite-item');

    expect(layer?.transform?.rotation).toBeUndefined();

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData }).scene;
    const compActTrack = exported.miscs.find((m): m is TrackAssetData => isTrackAsset(m) && m.id === 'comp-act');

    expect(compActTrack?.clips).toHaveLength(1);
    expect(exported.miscs.find(m => m.id === compActTrack?.clips[0]?.id)).toMatchObject({
      dataType: DataType.ActivationPlayableAsset,
      start: 0.25,
      duration: 1.5,
      endBehavior: EndBehavior.freeze,
    });
  });
});
