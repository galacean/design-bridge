import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BezierCurve } from '@galacean/effects';
import {
  IRBlendMode, IREndBehavior, IRFillRule, IRPaintType, IRMaskMode,
  IRMatteMode, IRShapePrimitiveType, IRTextureScaleMode,
  type IRComposition, type IRLayer, type IRMask, type IRPrecompLayer,
  type IRShape, type IRTransform,
} from '@galacean/animation-ir';
import { createIRScene } from '@galacean/animation-ir/adapter';
import {
  type BezierKeyframeValue, DataType, EndBehavior, ItemType, LineCap,
  LineJoin, TextOverflow, TextSizeMode, TexturePaintScaleMode, ValueType,
} from '@galacean/effects-specification';
import {
  convertGEToIR, convertIRToGE as convertIRSceneToGE, type GEToIRPreservedData,
} from '../../src';
import { GE_PRESERVED_DATA_VERSION, type EffectsLayerPreservedData } from '../../src/preserved-data';
import { computeShapeLocalPixelBounds } from '../../src/common/shape-gradient';
import { getCompositionItemIds } from '../../src/ge2ir/parser/build-scene-context';
import { convert2dTo3dPoint, get2dTo3dRatio } from '../../src/common/coordinate-mapping';
import { normalizeInlineSVGTextureUrl } from '../../src/ir2ge/generator/normalize-svg-texture';
import {
  createTestIRScene, migrateTestLayerAsset, type TestIRLayerOverrides,
} from '../test-ir';

let idCounter = 0;

vi.mock('uuid', () => ({
  v4: () => `00000000-0000-0000-0000-${String(++idCounter).padStart(12, '0')}`,
}));

beforeEach(() => {
  idCounter = 0;
});

function createMinimalLayer(
  overrides: TestIRLayerOverrides & { orderIndex: number; name: string },
): IRLayer {
  const { orderIndex, imageUrl, imageAssetId, asset, ...layerOverrides } = overrides;
  const id = `layer-${orderIndex}`;

  return {
    id,
    time: { inFrame: 0, outFrame: 90 },
    visible: true,
    transform: {
      position: { type: 'static', value: [360, 640, 0] },
      anchor: { type: 'static', value: [0, 0, 0] },
      scale: { type: 'static', value: [1, 1, 1] },
      rotation: { z: { type: 'static', value: 0 } },
      opacity: { type: 'static', value: 1 },
    },
    ...layerOverrides,
    ...migrateTestLayerAsset(id, overrides.type, imageUrl, imageAssetId, asset),
  } as IRLayer;
}

function createMinimalIR(layers: IRLayer[]): IRComposition {
  return {
    id: 'test-composition',
    name: 'test',
    width: 720,
    height: 1280,
    frameRate: 30,
    inPoint: 0,
    outPoint: 90,
    endBehavior: IREndBehavior.Loop,
    layers,
  };
}

function convertIRToGE(ir: IRComposition, duration?: number): ReturnType<typeof convertIRSceneToGE>['scene'] {
  return convertIRSceneToGE(createTestIRScene(ir), { duration }).scene;
}

function convertIRWithPreservedData(
  ir: IRComposition,
  layerDataById: Record<string, EffectsLayerPreservedData>,
  duration?: number,
  sourceItemOrder: string[] = [],
): ReturnType<typeof convertIRSceneToGE> {
  const scene = createTestIRScene(ir);
  const preservedData: GEToIRPreservedData = {
    version: GE_PRESERVED_DATA_VERSION,
    particleSourceData: { particleEffectGroups: [], layers: [] },
    compositionBindings: Object.fromEntries(scene.compositions.map(composition => [
      composition.id,
      {
        sourceCompositionId: composition.id,
        sourceItemOrder,
        layerDataById: composition.id === ir.id ? layerDataById : {},
      },
    ])),
  };

  return convertIRSceneToGE(scene, { duration, preservedData });
}

function getItemTimelineTracks(
  scene: ReturnType<typeof convertIRSceneToGE>['scene'],
  itemId: string,
): Record<string, unknown>[] {
  const components = scene.components as unknown as Record<string, unknown>[];
  const sceneBinding = components.flatMap(component =>
    (component['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }> | undefined) ?? [],
  ).find(binding => binding.value.id === itemId);

  if (sceneBinding == null) {
    throw new Error(`expected a Timeline binding for Item '${itemId}'`);
  }

  const miscById = new Map((scene.miscs as unknown as Record<string, unknown>[]).map(
    misc => [String(misc['id']), misc] as const,
  ));
  const objectBindingTrack = miscById.get(sceneBinding.key.id);
  const childReferences = objectBindingTrack?.['children'] as Array<{ id: string }> | undefined;

  if (childReferences == null) {
    throw new Error(`expected ObjectBindingTrack children for Item '${itemId}'`);
  }

  return childReferences.map(reference => {
    const track = miscById.get(reference.id);

    if (track == null) {
      throw new Error(`expected Timeline child Track '${reference.id}'`);
    }

    return track;
  });
}

function collectReachableItemIds(scene: ReturnType<typeof convertIRSceneToGE>['scene']): Set<string> {
  const itemById = new Map(scene.items.map(item => [item.id, item] as const));
  const compositionItemsById = new Map(scene.compositions.map(composition => [
    composition.id,
    getCompositionItemIds(scene as unknown as Record<string, unknown>, composition.id).map(id => ({ id })),
  ]));
  const reachableItemIds = new Set<string>();
  const pendingCompositionIds = [scene.compositionId];
  const visitedCompositionIds = new Set<string>();

  while (pendingCompositionIds.length > 0) {
    const compositionId = pendingCompositionIds.pop();

    if (compositionId == null || visitedCompositionIds.has(compositionId)) {
      continue;
    }
    visitedCompositionIds.add(compositionId);

    for (const reference of compositionItemsById.get(compositionId) ?? []) {
      reachableItemIds.add(reference.id);
      const item = itemById.get(reference.id);
      const refId = item?.refId ?? (item?.content?.options as { refId?: string } | undefined)?.refId;

      if (refId != null) {
        pendingCompositionIds.push(refId);
      }
    }
  }

  return reachableItemIds;
}

function resolveFirstClipAsset(
  scene: ReturnType<typeof convertIRSceneToGE>['scene'],
  track: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const clipRef = (track?.['clips'] as Array<{ id?: string }> | undefined)?.[0];

  if (clipRef?.id == null) {
    return undefined;
  }

  return (scene.miscs as unknown as Record<string, unknown>[]).find(misc => misc['id'] === clipRef.id);
}

function findItemMaskComponent(
  scene: ReturnType<typeof convertIRSceneToGE>['scene'],
  item: { components?: Array<{ id: string }> } | undefined,
): Record<string, unknown> | undefined {
  const maskRefIds = new Set((item?.components ?? []).map(ref => ref.id));

  return (scene.components as unknown as Record<string, unknown>[]).find(
    component => maskRefIds.has(String(component['id'])) && component['dataType'] === DataType.MaskComponent,
  );
}

describe('convertIRToGE', () => {
  it('preserves Precomp depth scale when a scale track uses a different canvas ratio', () => {
    const layer = createMinimalLayer({
      orderIndex: 0, name: 'scaled-precomp', type: 'precomp',
      transform: { scale: { type: 'static', value: [0.6, 0.6, 1] } },
    });
    const document = createTestIRScene(createMinimalIR([layer]));

    document.compositions[1].width = 400;
    document.compositions[1].height = 300;
    const output = convertIRSceneToGE(document).scene;
    const item = output.items.find(value => value.name === 'scaled-precomp')!;
    const asset = findFirstTransformAsset(output as unknown as Record<string, unknown>);
    const animation = asset?.['sizeOverLifetime'] as { z: [number, number] };

    // GE 3.10 TransformPlayable writes absolute Z scale directly onto the item.
    expect(item.transform!.scale.z).toBe(1);
    expect(animation.z[1]).toBeCloseTo(1, 10);
  });

  it('returns the generated scene with structured diagnostics', () => {
    const result = convertIRSceneToGE(createTestIRScene(createMinimalIR([])));

    expect(result.scene.type).toBe('ge');
    expect(result.diagnostics).toEqual([]);
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  });

  it('returns serializable item bindings scoped to each conversion', () => {
    const layer = createMinimalLayer({ orderIndex: 0, name: 'Bound layer', type: 'null' });
    const input = createTestIRScene(createMinimalIR([layer]));
    const snapshot = structuredClone(input);
    const result = convertIRSceneToGE(input);
    const item = result.scene.items.find(entry => entry.name === 'Bound layer');

    expect(item).toBeDefined();
    expect(result.itemLayerIds[item!.id]).toBe(layer.id);
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
    expect(convertIRSceneToGE(createTestIRScene(createMinimalIR([]))).itemLayerIds).toEqual({});
    expect(input).toEqual(snapshot);
  });

  it('uses stable IDs as GE names when optional IR names are omitted', () => {
    const layer = createMinimalLayer({ orderIndex: 0, name: 'temporary', type: 'null' });
    const composition = createMinimalIR([layer]);

    delete composition.name;
    delete layer.name;

    const scene = convertIRToGE(composition);

    expect(scene.compositions[0]?.name).toBe(composition.id);
    expect(scene.items[0]?.name).toBe(layer.id);
  });

  it('uses the canonical zero position when an IR Transform is omitted', () => {
    const layer = createMinimalLayer({ orderIndex: 0, name: 'default-transform', type: 'null' });

    layer.transform = undefined;
    const scene = convertIRToGE(createMinimalIR([layer]));
    const expectedPosition = convert2dTo3dPoint(0, 0, 0, 720, 1280);

    expect(scene.items[0]?.transform).toMatchObject({
      position: { x: expectedPosition[0], y: expectedPosition[1], z: expectedPosition[2] },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    });
  });

  it('generates a valid empty scene', () => {
    const scene = convertIRToGE(createMinimalIR([]));

    expect(scene.type).toBe('ge');
    expect(scene.version).toBe('3.10');
    expect(scene.compositions).toHaveLength(1);
    expect(scene.items).toHaveLength(0);
    expect(JSON.parse(JSON.stringify(scene))).toStrictEqual(scene);
    expect(scene).toMatchSnapshot();
  });

  it('exports only the selected entry graph, omitting unused layers and timelines', () => {
    const entry = { ...createMinimalIR([]), id: 'entry', name: 'entry' };
    const unreferenced = {
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 0, name: 'unused-solid', type: 'solid', content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      })]),
      id: 'unreferenced', name: 'unreferenced',
    };
    const document = createIRScene(entry);

    document.compositions.unshift(unreferenced);

    const scene = convertIRSceneToGE(document).scene;

    expect(scene.compositions).toHaveLength(1);
    expect(scene.compositionId).toBe('entry');
    expect(scene.compositions.find(composition => composition.id === scene.compositionId)?.name).toBe('entry');
    expect(scene.items).toEqual([]);
    expect(scene.components).toHaveLength(1);
    expect(scene.miscs).toEqual([expect.objectContaining({ dataType: DataType.TimelineAsset, tracks: [] })]);
  });

  it('generates only reachable nested variants and retains diagnostics for their source layers', () => {
    const parent = createMinimalLayer({ orderIndex: 0, name: 'parent', type: 'precomp' });
    const nested = createMinimalLayer({
      orderIndex: 1, name: 'nested', type: 'precomp', time: { inFrame: 0, outFrame: 90, stretch: 2 },
    });

    if (parent.type !== 'precomp' || nested.type !== 'precomp') {
      throw new Error('expected Precomp layers');
    }
    parent.content.clipToBounds = true;
    nested.content.clipToBounds = true;
    const document = createTestIRScene(createMinimalIR([parent]));
    const child = document.compositions[1];

    child.layers = [nested];
    document.compositions.push({
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 2, name: 'leaf', type: 'solid', content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      })]),
      id: nested.content.compositionId,
    });
    const { scene, diagnostics } = convertIRSceneToGE(document);

    expect(scene.compositions).toHaveLength(3);
    expect(scene.compositions.map(composition => composition.id)).toContain(child.id);
    expect(scene.compositions.map(composition => composition.id)).toContain(nested.content.compositionId);
    expect(scene.items.filter(item => item.name === 'leaf')).toHaveLength(1);
    expect(collectReachableItemIds(scene).size).toBe(scene.items.length);
    expect(scene.miscs.filter(misc => misc.dataType === DataType.TimelineAsset)).toHaveLength(3);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'GE_PRECOMP_STRETCH_UNSUPPORTED', sourceId: nested.id }),
    ]);
  });

  it('reuses shared compositions while keeping clipped instances isolated', () => {
    const shared = createMinimalLayer({ orderIndex: 0, name: 'shared', type: 'precomp' });

    if (shared.type !== 'precomp') {
      throw new Error('expected Precomp layer');
    }
    const repeated = { ...shared, id: 'repeated', name: 'repeated' };
    const clipped = {
      ...shared, id: 'clipped', name: 'clipped', content: { ...shared.content, clipToBounds: true },
    };
    const document = createTestIRScene(createMinimalIR([shared, repeated, clipped]));

    document.compositions[1].layers = [createMinimalLayer({
      orderIndex: 1, name: 'leaf', type: 'solid', content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    })];
    const { scene } = convertIRSceneToGE(document);
    const precompItems = scene.items.filter(item => item.type === ItemType.composition);
    const references = precompItems.map(item => item.refId);
    const clippedItem = precompItems.find(item => item.name === 'clipped');

    expect(scene.compositions).toHaveLength(2);
    expect(references).toEqual([
      shared.content.compositionId,
      shared.content.compositionId,
      shared.content.compositionId,
    ]);
    expect(findItemMaskComponent(scene, clippedItem)).toBeDefined();
    expect(precompItems.filter(item => item.name !== 'clipped').every(item => item.components.length === 0)).toBe(true);
    expect(scene.items.filter(item => item.name === 'leaf')).toHaveLength(1);
    expect(collectReachableItemIds(scene).size).toBe(scene.items.length);
  });

  it('writes overlapping IR layers to GE in back-to-front painter order', () => {
    const scene = convertIRToGE(
      createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'bottom-blue',
          type: 'solid',
          localBounds: { x: 0, y: 0, width: 720, height: 1280 },
          content: { color: [0, 0, 1, 1] },
        }),
        createMinimalLayer({
          orderIndex: 1,
          name: 'top-red',
          type: 'solid',
          localBounds: { x: 0, y: 0, width: 720, height: 1280 },
          content: { color: [1, 0, 0, 1] },
        }),
      ]),
    );
    const components = scene.components as unknown as Array<Record<string, unknown>>;
    const items = scene.items as unknown as Array<Record<string, unknown>>;
    const itemIds = getCompositionItemIds(scene as unknown as Record<string, unknown>);
    const itemById = new Map(items.map(item => [item['id'], item]));
    const orderedItems = itemIds.map(itemId => itemById.get(itemId));
    const topItemId = itemIds.at(-1);
    const topSprite = components.find(
      component =>
        component['dataType'] === 'SpriteComponent' &&
        (component['item'] as { id?: string } | undefined)?.id === topItemId,
    );

    expect(orderedItems.map(item => item?.['name'])).toEqual(['bottom-blue', 'top-red']);
    expect((topSprite?.['options'] as Record<string, unknown>)['startColor']).toEqual([1, 0, 0, 1]);
  });

  it('preserves bottom-first painter order inside one Shape Layer', () => {
    const scene = convertIRToGE(createMinimalIR([createMinimalLayer({
      orderIndex: 0,
      name: 'shape-stack',
      type: 'shape',
      content: {
        shapes: [
          {
            primitiveType: IRShapePrimitiveType.Rectangle,
            width: { type: 'static', value: 130 },
            height: { type: 'static', value: 90 },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [0, 0, 1, 1] } }],
            strokes: [],
            position: { type: 'static', value: [85, 100] },
          },
          {
            primitiveType: IRShapePrimitiveType.Ellipse,
            xRadius: { type: 'static', value: 55 },
            yRadius: { type: 'static', value: 55 },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
            strokes: [],
            position: { type: 'static', value: [115, 100] },
          },
        ],
      },
    })]));
    const components = scene.components as unknown as Array<Record<string, unknown>>;
    const itemIds = getCompositionItemIds(scene as unknown as Record<string, unknown>);
    const colors = itemIds.map(itemId => {
      const component = components.find(candidate =>
        candidate['dataType'] === DataType.ShapeComponent &&
        (candidate['item'] as { id?: string } | undefined)?.id === itemId,
      );

      return (component?.['fills'] as Array<Record<string, unknown>> | undefined)?.[0]?.['color'];
    });

    expect(colors).toEqual([
      { r: 0, g: 0, b: 1, a: 1 },
      { r: 1, g: 0, b: 0, a: 1 },
    ]);
  });

  it.each([false, true])('keeps split visuals in painter order (preserved=%s)', preserved => {
    const parent = createMinimalLayer({
      id: 'card-parent',
      orderIndex: 0,
      name: 'card-background',
      type: 'image',
      imageUrl: 'https://example.com/card-background.png',
      localBounds: { x: 0, y: 0, width: 200, height: 240 },
    });
    const intervening = createMinimalLayer({
      id: 'card-overlay',
      orderIndex: 1,
      name: 'card-overlay',
      type: 'image',
      imageUrl: 'https://example.com/card-overlay.png',
      localBounds: { x: 0, y: 0, width: 240, height: 280 },
    });
    const child = createMinimalLayer({
      id: 'card-foreground',
      orderIndex: 2,
      name: 'card-foreground',
      type: 'image',
      parentId: parent.id,
      imageUrl: 'https://example.com/card-foreground.png',
      localBounds: { x: 0, y: 0, width: 120, height: 130 },
    });
    const ir = createMinimalIR([parent, intervening, child]);
    const scene = preserved ? convertIRWithPreservedData(ir, {
      [parent.id]: { sourceItemIds: ['source-parent'] },
      [intervening.id]: { sourceItemIds: ['source-overlay'] },
      [child.id]: { sourceItemIds: ['source-child'] },
    }, undefined, ['source-parent', 'source-overlay', 'source-child']).scene : convertIRToGE(ir);
    const components = scene.components as unknown as Array<Record<string, unknown>>;
    const items = scene.items as unknown as Array<Record<string, unknown>>;
    const compositionComponent = components.find(component => component['dataType'] === 'CompositionComponent');
    const itemById = new Map(items.map(item => [item['id'], item]));
    const orderedVisualNames = getCompositionItemIds(scene as unknown as Record<string, unknown>)
      .map(id => itemById.get(id))
      .filter(item => item?.['type'] === '1')
      .map(item => item?.['name']);

    expect(orderedVisualNames).toEqual(['card-background', 'card-overlay', 'card-foreground']);
    const bindings = compositionComponent?.['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }>;
    const itemIdByTrackId = new Map(bindings.map(binding => [binding.key.id, binding.value.id]));
    const timelineId = (compositionComponent?.['timelineAsset'] as { id: string }).id;
    const timeline = scene.miscs.find(misc => misc.id === timelineId) as unknown as { tracks: { id: string }[] };
    const timelineVisualNames = timeline.tracks
      .map(track => itemById.get(itemIdByTrackId.get(track.id)))
      .filter(item => item?.['type'] === '1')
      .map(item => item?.['name']);

    expect(timelineVisualNames).toEqual(['card-background', 'card-overlay', 'card-foreground']);
  });

  it('keeps entry composition startTime at 0 when inPoint is non-zero while keeping layer delay relative', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'relative-time',
        type: 'null',
        time: { inFrame: 30, outFrame: 60 },
      }),
    ]);

    ir.inPoint = 30;
    ir.outPoint = 90;

    const scene = convertIRToGE(ir);
    const composition = scene.compositions[0] as unknown as Record<string, unknown>;
    const item = scene.items[0] as unknown as Record<string, unknown>;

    expect(composition['startTime']).toBe(0);
    expect(composition['duration']).toBe(2);
    expect(item['delay']).toBe(0);
    expect(item['duration']).toBe(1);
  });

  it('maps the half-open layer range to the activation clip without including outFrame', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'delayed-layer',
        type: 'null',
        time: { inFrame: 30, outFrame: 60 },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const item = scene.items[0] as unknown as Record<string, unknown>;
    const activationTrack = (scene.miscs as unknown as Record<string, unknown>[]).find(
      misc => misc['dataType'] === 'ActivationTrack',
    );
    const activationClip = resolveFirstClipAsset(scene, activationTrack);

    expect(item['delay']).toBe(1);
    expect(item['duration']).toBe(1);
    expect(activationClip?.['start']).toBe(1);
    expect(activationClip?.['duration']).toBe(1);
    expect((activationClip?.['start'] as number) + (activationClip?.['duration'] as number)).toBe(2);
  });

  it('treats an omitted layer stretch exactly like stretch 1', () => {
    const timings = [undefined, 1].map(stretch => {
      idCounter = 0;
      const ir = createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'default-stretch',
          type: 'precomp',
          time: { inFrame: 30, outFrame: 60, ...(stretch != null && { stretch }) },
        }),
      ]);
      const scene = convertIRToGE(ir);
      const item = scene.items[0] as unknown as Record<string, unknown>;
      const activationTrack = (scene.miscs as unknown as Record<string, unknown>[]).find(
        misc => misc['dataType'] === 'ActivationTrack',
      );
      const activationClip = resolveFirstClipAsset(scene, activationTrack);

      return {
        itemDelay: item['delay'],
        itemDuration: item['duration'],
        clipStart: activationClip?.['start'],
        clipDuration: activationClip?.['duration'],
      };
    });

    expect(timings[1]).toEqual(timings[0]);
    expect(timings[0]).toEqual({ itemDelay: 1, itemDuration: 1, clipStart: 1, clipDuration: 1 });
  });

  it('rejects a non-positive layer stretch at the GE generation boundary', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'invalid-stretch',
        type: 'precomp',
        time: { inFrame: 0, outFrame: 60, stretch: 0 },
      }),
    ]);

    expect(() => convertIRToGE(ir)).toThrowError(/IR_LAYER_TIME_STRETCH_INVALID/);
  });

  it('uses a Precomp endBehavior override instead of the referenced Composition behavior', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0, name: 'destroying-precomp', type: 'precomp',
    });

    if (precomp.type !== 'precomp') {
      throw new Error('expected precomp test layer');
    }
    precomp.content.endBehavior = IREndBehavior.Destroy;
    const document = createTestIRScene(createMinimalIR([precomp]));

    document.compositions[1].endBehavior = IREndBehavior.Loop;
    const scene = convertIRSceneToGE(document).scene;
    const item = scene.items.find(candidate => candidate.name === 'destroying-precomp');

    expect(item?.endBehavior).toBe(0);
  });

  it('applies Precomp sourceStartFrame via a shifted variant Composition and reports unsupported stretch', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'retimed-precomp',
        type: 'precomp',
        time: { inFrame: 30, outFrame: 90, sourceStartFrame: 12, stretch: 2 },
      }),
    ]);
    const document = createTestIRScene(ir);
    const result = convertIRSceneToGE(document);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'GE_PRECOMP_STRETCH_UNSUPPORTED', sourceId: 'layer-0' }),
    ]);
    const item = result.scene.items.find(candidate => candidate.name === 'retimed-precomp');

    expect(item?.delay).toBe(1);
    expect(item?.duration).toBe(2);
    if (item == null) {
      throw new Error('expected retimed Precomp Item');
    }
    const referencedVariant = result.scene.compositions.find(candidate => candidate.id === item.refId);
    const tracks = getItemTimelineTracks(result.scene, item.id);
    const activationTracks = tracks.filter(track => track['dataType'] === DataType.ActivationTrack);
    const subCompositionTrack = tracks.find(track => track['dataType'] === DataType.SubCompositionTrack);
    const subCompositionClip = resolveFirstClipAsset(result.scene, subCompositionTrack);

    expect(referencedVariant?.startTime).toBeCloseTo(0.4, 6);
    expect(tracks.map(track => track['dataType'])).toEqual([
      DataType.ActivationTrack,
      DataType.TransformTrack,
      DataType.SubCompositionTrack,
    ]);
    expect(activationTracks).toHaveLength(1);
    expect(resolveFirstClipAsset(result.scene, activationTracks[0])).toEqual(
      expect.objectContaining({ start: 1, duration: 2 }),
    );
    expect(subCompositionClip).toEqual(expect.objectContaining({ start: 1, duration: 2 }));
  });

  it('aligns SubCompositionTrack with layer activation on delayed Precomps by shifting variant startTime', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'delayed-precomp',
      type: 'precomp',
      time: { inFrame: 42, outFrame: 91, sourceStartFrame: 42 },
    });
    const ir = createMinimalIR([precomp]);

    ir.frameRate = 24;
    ir.outPoint = 96;
    const document = createTestIRScene(ir);
    const childComp = document.compositions[1];

    childComp.frameRate = 24;
    childComp.layers = [createMinimalLayer({
      orderIndex: 1,
      name: 'precomp-child-solid',
      type: 'solid',
      time: { inFrame: 0, outFrame: 90 },
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    })];
    const result = convertIRSceneToGE(document, {
      preservedData: {
        version: GE_PRESERVED_DATA_VERSION,
        compositionBindings: {
          [ir.id]: {
            sourceCompositionId: ir.id,
            sourceItemOrder: ['source-precomp-item'],
            layerDataById: {
              [precomp.id]: { sourceItemIds: ['source-precomp-item'] },
            },
          },
          [childComp.id]: {
            sourceCompositionId: childComp.id,
            sourceItemOrder: [],
            layerDataById: {},
          },
        },
        particleSourceData: { particleEffectGroups: [], layers: [] },
      },
    });
    const item = result.scene.items.find(candidate => candidate.name === 'delayed-precomp');

    expect(result.diagnostics).toEqual([]);
    expect(item).toMatchObject({
      id: 'source-precomp-item',
      type: ItemType.composition,
      delay: 1.75,
      duration: 2.0417,
    });
    if (item == null) {
      throw new Error('expected delayed Precomp Item');
    }
    const referencedVariant = result.scene.compositions.find(candidate => candidate.id === item.refId);
    const childItem = result.scene.items.find(candidate => candidate.name === 'precomp-child-solid');
    const tracks = getItemTimelineTracks(result.scene, item.id);
    const activationTracks = tracks.filter(track => track['dataType'] === DataType.ActivationTrack);
    const subCompositionTrack = tracks.find(track => track['dataType'] === DataType.SubCompositionTrack);
    const subCompositionClip = resolveFirstClipAsset(result.scene, subCompositionTrack);

    expect(referencedVariant?.startTime).toBe(1.75);
    expect(childItem).toMatchObject({ delay: -1.75, duration: 3.75 });
    expect(tracks.map(track => track['dataType'])).toEqual([
      DataType.ActivationTrack,
      DataType.TransformTrack,
      DataType.SubCompositionTrack,
    ]);
    expect(activationTracks.map(track => resolveFirstClipAsset(result.scene, track))).toEqual([
      expect.objectContaining({ start: 1.75, duration: 2.0417 }),
    ]);
    expect(subCompositionClip).toEqual(expect.objectContaining({ start: 1.75, duration: 2.0417 }));
  });

  it('clamps an unsupported Precomp source frame to the referenced inPoint', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'clamped-precomp',
      type: 'precomp',
      time: { inFrame: 30, outFrame: 90, sourceStartFrame: 6 },
    });
    const ir = createMinimalIR([precomp]);
    const document = createTestIRScene(ir);

    document.compositions[1].inPoint = 12;
    const result = convertIRSceneToGE(document);
    const item = result.scene.items.find(candidate => candidate.name === 'clamped-precomp');

    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PRECOMP_SOURCE_START_UNSUPPORTED', sourceId: precomp.id, action: 'approximated',
    }));
    if (item == null) {
      throw new Error('expected clamped Precomp Item');
    }
    const tracks = getItemTimelineTracks(result.scene, item.id);
    const subCompositionTrack = tracks.find(track => track['dataType'] === DataType.SubCompositionTrack);
    const subCompositionClip = resolveFirstClipAsset(result.scene, subCompositionTrack);

    expect(tracks.map(track => track['dataType'])).toEqual([
      DataType.ActivationTrack,
      DataType.TransformTrack,
      DataType.SubCompositionTrack,
    ]);
    expect(subCompositionClip).toEqual(expect.objectContaining({ start: 1, duration: 2 }));
  });

  it('preserves a Precomp canvas pivot across different parent and child pixel scales', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'offset-precomp',
        type: 'precomp',
        localBounds: { x: 0, y: 0, width: 180, height: 320 },
        transform: {
          position: { type: 'static', value: [200, 300, 0] },
          anchor: { type: 'static', value: [30, 40, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const document = createTestIRScene(ir);
    const childComposition = document.compositions[1];

    childComposition.width = 180;
    childComposition.height = 320;

    const scene = convertIRSceneToGE(document).scene;
    const item = scene.items.find(candidate => candidate.name === 'offset-precomp');
    const parentRatio = get2dTo3dRatio(ir.width, ir.height);
    const childRatio = get2dTo3dRatio(childComposition.width, childComposition.height);
    const position = convert2dTo3dPoint(200, 300, 0, ir.width, ir.height);
    const anchor = {
      x: childRatio * (30 - childComposition.width / 2),
      y: -childRatio * (40 - childComposition.height / 2),
    };

    expect(item?.transform).toBeDefined();
    expect(item!.transform!.anchor).toEqual(anchor);
    expect(item!.transform!.position).toEqual({
      x: position[0] - anchor.x,
      y: position[1] - anchor.y,
      z: 0,
    });
    expect(item!.transform!.scale).toEqual({ x: parentRatio / childRatio, y: parentRatio / childRatio, z: 1 });
  });

  it('keeps a Precomp transform parent pivot fixed during animated scale', () => {
    const parent = createMinimalLayer({
      orderIndex: 0,
      name: 'button-group',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 1080, height: 570 },
      transform: {
        position: { type: 'static', value: [538, 567, 0] },
        anchor: { type: 'static', value: [538, 567, 0] },
        scale: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: [1, 1, 1], endValue: [0.82, 0.82, 1] },
            { frame: 8, value: [0.82, 0.82, 1], endValue: [1.25, 1.25, 1] },
            { frame: 14, value: [1.25, 1.25, 1] },
          ],
        },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });
    const child = createMinimalLayer({
      orderIndex: 1,
      name: 'button-glow',
      type: 'image',
      parentId: parent.id,
      imageUrl: 'https://example.com/button-glow.png',
      localBounds: { x: 0, y: 0, width: 298, height: 55 },
      transform: {
        position: { type: 'static', value: [539.451, 527.5, 0] },
        anchor: { type: 'static', value: [149, 27.5, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });

    if (parent.type !== 'precomp') {
      throw new Error('expected precomp test parent');
    }
    parent.content.clipToBounds = true;
    const ir = createMinimalIR([parent, child]);

    ir.width = 1080;
    ir.height = 570;

    const scene = convertIRToGE(ir);
    const parentItem = scene.items.find(item => item.name === 'button-group');
    const precompContentItem = scene.items.find(item => item.name === 'button-group content');
    const childItem = scene.items.find(item => item.name === 'button-glow');
    const maskComponent = findItemMaskComponent(scene, precompContentItem);
    const childComponent = (scene.components as unknown as Record<string, unknown>[]).find(
      component => component['id'] === childItem?.components?.[0]?.id,
    );
    const expectedParentPosition = convert2dTo3dPoint(538, 567, 0, ir.width, ir.height);
    const expectedContentAnchor = expectedParentPosition;
    const expectedChildPosition = convert2dTo3dPoint(539.451, 527.5, 0, ir.width, ir.height);
    const ratio = get2dTo3dRatio(ir.width, ir.height);

    expect(parentItem?.transform?.position).toEqual({
      x: expectedParentPosition[0], y: expectedParentPosition[1], z: 0,
    });
    expect(parentItem?.transform?.anchor).toEqual({ x: 0, y: 0 });
    expect(precompContentItem?.parentId).toBe(parentItem?.id);
    expect(precompContentItem?.transform?.position).toEqual({
      x: -expectedContentAnchor[0], y: -expectedContentAnchor[1], z: 0,
    });
    expect(precompContentItem?.transform?.anchor).toEqual({ x: 0, y: 0 });
    expect(childItem?.parentId).toBe(parentItem?.id);
    expect(childItem?.transform?.position).toEqual({
      x: expectedChildPosition[0] - ratio * (538 - ir.width / 2),
      y: expectedChildPosition[1] + ratio * (567 - ir.height / 2),
      z: 0,
    });

    const contentPivot = {
      x: precompContentItem!.transform!.position.x +
        precompContentItem!.transform!.scale.x * expectedContentAnchor[0],
      y: precompContentItem!.transform!.position.y +
        precompContentItem!.transform!.scale.y * expectedContentAnchor[1],
    };

    for (const scale of [0.82, 1.25]) {
      expect(parentItem!.transform!.position.x + scale * contentPivot.x).toBeCloseTo(expectedParentPosition[0], 12);
      expect(parentItem!.transform!.position.y + scale * contentPivot.y).toBeCloseTo(expectedParentPosition[1], 12);
    }
    expect(maskComponent?.['item']).toEqual({ id: precompContentItem?.id });
    expect(findItemMaskComponent(scene, childItem)).toBeUndefined();
    expect(childComponent?.['trackMatte']).toBeUndefined();
  });

  it('does not leak a Precomp canvas scale into an external transform child', () => {
    const parent = createMinimalLayer({
      orderIndex: 0,
      name: 'scaled-precomp-parent',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 300, height: 371 },
      transform: {
        position: { type: 'static', value: [56.856, 42.8, 0] },
        anchor: { type: 'static', value: [120, 140, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });
    const child = createMinimalLayer({
      orderIndex: 1,
      name: 'external-glow',
      type: 'image',
      parentId: parent.id,
      imageUrl: 'https://example.com/glow.png',
      localBounds: { x: 0, y: 0, width: 225, height: 259 },
      transform: {
        position: { type: 'static', value: [151.646, 180.373, 0] },
        anchor: { type: 'static', value: [112.5, 129.5, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });

    if (parent.type !== 'precomp') {
      throw new Error('expected precomp test parent');
    }
    const ir = createMinimalIR([parent, child]);
    const document = createTestIRScene(ir);
    const referencedComposition = document.compositions[1];

    referencedComposition.width = 300;
    referencedComposition.height = 371;
    const scene = convertIRSceneToGE(document).scene;
    const parentItem = scene.items.find(item => item.name === 'scaled-precomp-parent');
    const precompContentItem = scene.items.find(item => item.name === 'scaled-precomp-parent content');
    const childItem = scene.items.find(item => item.name === 'external-glow');
    const compositionRatio = get2dTo3dRatio(ir.width, ir.height);
    const referencedRatio = get2dTo3dRatio(300, 371);
    const intrinsicScale = compositionRatio / referencedRatio;
    const expectedParentPosition = convert2dTo3dPoint(56.856, 42.8, 0, ir.width, ir.height);
    const referencedAnchor = {
      x: referencedRatio * (120 - 150),
      y: -referencedRatio * (140 - 185.5),
    };
    const expectedChildPosition = convert2dTo3dPoint(151.646, 180.373, 0, ir.width, ir.height);

    expect(parentItem?.type).toBe(ItemType.null);
    expect(parentItem?.transform?.position).toEqual({
      x: expectedParentPosition[0], y: expectedParentPosition[1], z: 0,
    });
    expect(parentItem?.transform?.scale).toEqual({ x: 1, y: 1, z: 1 });
    expect(precompContentItem?.parentId).toBe(parentItem?.id);
    expect(precompContentItem?.transform?.scale).toEqual({
      x: intrinsicScale,
      y: intrinsicScale,
      z: 1,
    });
    expect(precompContentItem?.transform?.position).toEqual({
      x: -intrinsicScale * referencedAnchor.x,
      y: -intrinsicScale * referencedAnchor.y,
      z: 0,
    });
    expect(precompContentItem?.transform?.anchor).toEqual({ x: 0, y: 0 });
    expect(childItem?.parentId).toBe(parentItem?.id);
    expect(childItem?.transform?.position).toEqual({
      x: expectedChildPosition[0] - compositionRatio * (120 - ir.width / 2),
      y: expectedChildPosition[1] + compositionRatio * (140 - ir.height / 2),
      z: 0,
    });
  });

  it('applies a Precomp mask to renderers inside the referenced Composition', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'masked-precomp',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });
    const document = createTestIRScene(createMinimalIR([precomp]));
    const childComposition = document.compositions[1];

    childComposition.width = 200;
    childComposition.height = 100;
    childComposition.layers = [createMinimalLayer({
      orderIndex: 1,
      name: 'child-solid',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
    })];

    const scene = convertIRSceneToGE(document).scene;
    const precompItem = scene.items.find(item => item.name === 'masked-precomp');
    const maskComponent = findItemMaskComponent(scene, precompItem);

    expect(maskComponent).toBeDefined();
    expect(maskComponent?.['masks']).toHaveLength(1);
  });

  it('positions an inline image mask from the visual bounds center when its anchor is off-center', () => {
    const layer = createMinimalLayer({
      orderIndex: 0,
      name: '红包浅色覆盖',
      type: 'image',
      imageUrl: 'https://example.com/red-packet-highlight.png',
      localBounds: { x: 0, y: 0, width: 968, height: 343 },
      transform: {
        position: { type: 'static', value: [807.5, 359.5, 0] },
        anchor: { type: 'static', value: [943, 211.5, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [
            { x: 847, y: 154.5 }, { x: 819.5, y: 273.5 },
            { x: 930, y: 273 }, { x: 961.5, y: 165 },
          ],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });
    const ir = createMinimalIR([layer]);

    ir.width = 1080;
    ir.height = 570;
    const scene = convertIRToGE(ir);
    const imageItem = scene.items.find(item => item.name === '红包浅色覆盖');
    const maskComponent = findItemMaskComponent(scene, imageItem);
    const firstPoint = ((maskComponent?.['masks'] as Array<{ path: { points: Array<{ x: number; y: number }> } }>)?.[0])
      ?.path.points[0];
    const ratio = get2dTo3dRatio(ir.width, ir.height);

    expect(imageItem?.type).toBe(ItemType.sprite);
    expect(firstPoint?.x).toBeCloseTo((847 - 484) * ratio, 4);
    expect(firstPoint?.y).toBeCloseTo(-(154.5 - 171.5) * ratio, 4);
  });

  it('attaches a pivot-container mask to the visual child in bounds-centered space', () => {
    const layer = createMinimalLayer({
      orderIndex: 0,
      name: 'rotating-masked-image',
      type: 'image',
      imageUrl: 'https://example.com/rotating.png',
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      transform: {
        position: { type: 'static', value: [360, 640, 0] },
        anchor: { type: 'static', value: [10, 10, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: {
          z: {
            type: 'keyframed',
            keyframes: [{ frame: 0, value: 0 }, { frame: 90, value: 360 }],
          },
        },
        opacity: { type: 'static', value: 1 },
      },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: 20, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 50 }, { x: 20, y: 50 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });
    const ir = createMinimalIR([layer]);
    const scene = convertIRToGE(ir);
    const nullItem = scene.items.find(item => item.name === layer.name && item.type === ItemType.null);
    const visualChild = scene.items.find(item => item.parentId === nullItem?.id);
    const maskComponent = findItemMaskComponent(scene, visualChild);
    const firstPoint = ((maskComponent?.['masks'] as Array<{ path: { points: Array<{ x: number; y: number }> } }>)?.[0])
      ?.path.points[0];
    const ratio = get2dTo3dRatio(ir.width, ir.height);

    expect(findItemMaskComponent(scene, nullItem)).toBeUndefined();
    expect(maskComponent).toBeDefined();
    expect(firstPoint?.x).toBeCloseTo((20 - 50) * ratio, 4);
    expect(firstPoint?.y).toBeCloseTo(-(30 - 50) * ratio, 4);
  });

  it('builds a Precomp clip mask in the referenced Composition coordinate scale', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'clipped-precomp',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
    });

    if (precomp.type !== 'precomp') {
      throw new Error('expected precomp test layer');
    }
    precomp.content.clipToBounds = true;
    const document = createTestIRScene(createMinimalIR([precomp]));
    const referencedComposition = document.compositions[1];

    referencedComposition.width = 200;
    referencedComposition.height = 100;
    referencedComposition.layers = [createMinimalLayer({
      orderIndex: 1,
      name: 'clipped-child',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
    })];

    const scene = convertIRSceneToGE(document).scene;
    const precompItem = scene.items.find(item => item.name === 'clipped-precomp');
    const maskComponent = findItemMaskComponent(scene, precompItem);
    const points = ((maskComponent?.['masks'] as Array<{ path: { points: Array<{ x: number; y: number }> } }>)?.[0])
      ?.path.points;
    const referencedRatio = get2dTo3dRatio(referencedComposition.width, referencedComposition.height);

    expect(precompItem?.refId).toBe(referencedComposition.id);
    expect(points?.[0]?.x).toBeCloseTo(-referencedRatio * 100, 4);
    expect(points?.[0]?.y).toBeCloseTo(referencedRatio * 50, 4);
    expect(points?.[2]?.x).toBeCloseTo(referencedRatio * 100, 4);
    expect(points?.[2]?.y).toBeCloseTo(-referencedRatio * 50, 4);
  });

  it('attaches independent MaskComponents across nested Precomp boundaries', () => {
    const outer = createMinimalLayer({
      orderIndex: 0,
      name: 'outer-clipped-precomp',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 620, height: 205 },
    });

    if (outer.type !== 'precomp') {
      throw new Error('expected outer precomp test layer');
    }
    outer.content.clipToBounds = true;
    const document = createTestIRScene(createMinimalIR([outer]));
    const childComposition = document.compositions[1];

    childComposition.width = 620;
    childComposition.height = 205;
    const nested = createMinimalLayer({
      orderIndex: 1,
      name: 'nested-clipped-precomp',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 175, height: 2000 },
    });

    if (nested.type !== 'precomp') {
      throw new Error('expected nested precomp test layer');
    }
    nested.content.clipToBounds = true;
    childComposition.layers = [nested];
    document.compositions.push({
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 2,
        name: 'nested-child-solid',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 175, height: 2000 },
      })]),
      id: nested.content.compositionId,
      name: 'nested-child-composition',
      width: 175,
      height: 2000,
    });

    const scene = convertIRSceneToGE(document).scene;
    const outerItem = scene.items.find(item => item.name === 'outer-clipped-precomp');
    const nestedItem = scene.items.find(item => item.name === 'nested-clipped-precomp');

    expect(findItemMaskComponent(scene, outerItem)).toBeDefined();
    expect(findItemMaskComponent(scene, nestedItem)).toBeDefined();
  });

  it('keeps an authored Precomp MaskComponent separate from a nested automatic clip', () => {
    const outer = createMinimalLayer({
      orderIndex: 0,
      name: 'outer-authored-mask',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [
            { x: 0, y: 0 }, { x: 0, y: 80 }, { x: 20, y: 90 }, { x: 100, y: 98 },
            { x: 180, y: 90 }, { x: 200, y: 80 }, { x: 200, y: 0 },
          ],
          inTangents: [
            { x: 0, y: 0 }, { x: -0.4, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 },
            { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 },
          ],
          outTangents: [
            { x: -0.4, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 },
            { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 },
          ],
          closed: true,
        },
      }],
    });
    const document = createTestIRScene(createMinimalIR([outer]));
    const childComposition = document.compositions[1];

    childComposition.width = 200;
    childComposition.height = 100;
    const nested = createMinimalLayer({
      orderIndex: 1,
      name: 'nested-local-clip',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      transform: {
        position: { type: 'static', value: [100, 50, 0] },
        anchor: { type: 'static', value: [100, 50, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });

    if (nested.type !== 'precomp') {
      throw new Error('expected nested precomp test layer');
    }
    nested.content.clipToBounds = true;
    childComposition.layers = [nested];
    document.compositions.push({
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 2,
        name: 'nested-clipped-renderer',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 200, height: 100 },
      })]),
      id: nested.content.compositionId,
      name: 'nested-local-composition',
      width: 200,
      height: 100,
    });

    const scene = convertIRSceneToGE(document).scene;
    const outerMask = findItemMaskComponent(scene, scene.items.find(item => item.name === 'outer-authored-mask'));
    const nestedMask = findItemMaskComponent(scene, scene.items.find(item => item.name === 'nested-local-clip'));

    expect(((outerMask?.['masks'] as Array<{ path: { points: unknown[] } }>)?.[0])?.path.points).toHaveLength(7);
    expect(((nestedMask?.['masks'] as Array<{ path: { points: unknown[] } }>)?.[0])?.path.points).toHaveLength(4);
  });

  it('keeps a nested automatic clip alongside an outer authored Precomp mask', () => {
    const outer = createMinimalLayer({
      orderIndex: 0,
      name: 'outer-authored-boundary',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });
    const document = createTestIRScene(createMinimalIR([outer]));
    const childComposition = document.compositions[1];

    childComposition.width = 200;
    childComposition.height = 100;
    const nested = createMinimalLayer({
      orderIndex: 1,
      name: 'nested-small-clip',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 100, height: 40 },
      transform: {
        position: { type: 'static', value: [100, 50, 0] },
        anchor: { type: 'static', value: [50, 20, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });

    if (nested.type !== 'precomp') {
      throw new Error('expected nested precomp test layer');
    }
    nested.content.clipToBounds = true;
    childComposition.layers = [nested];
    document.compositions.push({
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 2,
        name: 'nested-small-renderer',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 40 },
      })]),
      id: nested.content.compositionId,
      name: 'nested-small-composition',
      width: 100,
      height: 40,
    });

    const scene = convertIRSceneToGE(document).scene;

    expect(findItemMaskComponent(scene, scene.items.find(item => item.name === 'outer-authored-boundary'))).toBeDefined();
    expect(findItemMaskComponent(scene, scene.items.find(item => item.name === 'nested-small-clip'))).toBeDefined();
  });

  it('keeps an outer Precomp MaskComponent on its placement item across nested transforms', () => {
    const outer = createMinimalLayer({
      orderIndex: 0,
      name: 'outer-hierarchy-mask',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });
    const document = createTestIRScene(createMinimalIR([outer]));
    const rootComposition = document.compositions[0];
    const childComposition = document.compositions[1];
    const transformParent = createMinimalLayer({
      orderIndex: 1,
      name: 'nested-transform-parent',
      type: 'null',
      transform: {
        position: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: [20, 10, 0], endValue: [40, 10, 0] },
            { frame: 12, value: [40, 10, 0] },
          ],
        },
        anchor: { type: 'static', value: [0, 0, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });
    const nested = createMinimalLayer({
      orderIndex: 2,
      name: 'nested-parented-precomp',
      type: 'precomp',
      parentId: transformParent.id,
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      transform: {
        position: { type: 'static', value: [60, 40, 0] },
        anchor: { type: 'static', value: [100, 50, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 0 } },
        opacity: { type: 'static', value: 1 },
      },
    });

    if (nested.type !== 'precomp') {
      throw new Error('expected nested precomp test layer');
    }
    rootComposition.width = 200;
    rootComposition.height = 100;
    childComposition.width = 200;
    childComposition.height = 100;
    childComposition.layers = [transformParent, nested];
    document.compositions.push({
      ...createMinimalIR([createMinimalLayer({
        orderIndex: 3,
        name: 'nested-parented-renderer',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 200, height: 100 },
      })]),
      id: nested.content.compositionId,
      name: 'nested-parented-composition',
      width: 200,
      height: 100,
    });

    const scene = convertIRSceneToGE(document).scene;
    const itemById = new Map(scene.items.map(item => [item.id, item] as const));
    const rootPrecompItem = scene.items.find(item => item.name === 'outer-hierarchy-mask');
    const childOutputId = rootPrecompItem?.refId;
    const childComponent = scene.components.find(component =>
      component.dataType === DataType.CompositionComponent && component.item.id === childOutputId,
    );
    const childItems = getCompositionItemIds(scene as unknown as Record<string, unknown>, childComponent?.item.id)
      .map(id => itemById.get(id));
    const parentItem = childItems.find(item => item?.name === 'nested-transform-parent');
    const nestedItem = childItems.find(item => item?.name === 'nested-parented-precomp');

    expect(findItemMaskComponent(scene, rootPrecompItem)).toBeDefined();
    expect(parentItem).toBeDefined();
    expect(nestedItem?.refId).toBe(nested.content.compositionId);
  });

  it('keeps nested authored MaskComponents on both outer Precomp and inner layer', () => {
    const outerMask: IRMask = {
      mode: IRMaskMode.Add,
      path: {
        points: [{ x: 10, y: 10 }, { x: 190, y: 10 }, { x: 190, y: 90 }, { x: 10, y: 90 }],
        inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
        outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
        closed: true,
      },
    };
    const innerMask: IRMask = {
      mode: IRMaskMode.Add,
      path: {
        points: [{ x: 30, y: 20 }, { x: 170, y: 20 }, { x: 170, y: 80 }, { x: 30, y: 80 }],
        inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
        outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
        closed: true,
      },
    };
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'outer-masked-precomp',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [outerMask],
    });
    const document = createTestIRScene(createMinimalIR([precomp]));
    const childComposition = document.compositions[1];

    childComposition.width = 200;
    childComposition.height = 100;
    childComposition.layers = [createMinimalLayer({
      orderIndex: 0,
      name: 'inner-masked-solid',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [innerMask],
    })];

    const scene = convertIRSceneToGE(document).scene;

    expect(findItemMaskComponent(scene, scene.items.find(item => item.name === 'outer-masked-precomp'))).toBeDefined();
    expect(findItemMaskComponent(scene, scene.items.find(item => item.name === 'inner-masked-solid'))).toBeDefined();
  });

  it('combines an authored Precomp mask with clipToBounds', () => {
    const precomp = createMinimalLayer({
      orderIndex: 0,
      name: 'authored-and-clipped',
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: -10, y: 10 }, { x: 190, y: 10 }, { x: 190, y: 90 }, { x: -10, y: 90 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
    });

    if (precomp.type !== 'precomp') {
      throw new Error('expected precomp test layer');
    }
    precomp.content.clipToBounds = true;
    const document = createTestIRScene(createMinimalIR([precomp]));
    const childComposition = document.compositions[1];

    childComposition.layers = [createMinimalLayer({
      orderIndex: 1,
      name: 'child-solid',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 200, height: 100 },
    })];
    const result = convertIRSceneToGE(document);
    const precompItem = result.scene.items.find(item => item.name === 'authored-and-clipped');
    const maskComponent = findItemMaskComponent(result.scene, precompItem);

    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({
      code: 'GE_PRECOMP_CLIP_MASK_CONFLICT',
    }));
    expect((maskComponent?.['masks'] as Array<{ operation?: number }> | undefined)?.map(m => m.operation)).toEqual([
      0,
      2,
    ]);
  });

  it('combines an authored path mask with a Layer matte reference', () => {
    const source = createMinimalLayer({
      orderIndex: 0,
      name: 'combined-matte-source',
      type: 'solid',
      content: { color: [1, 1, 1, 1] },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    });
    const target = createMinimalLayer({
      orderIndex: 1,
      name: 'combined-mask-target',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: {
          points: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }],
          inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
          closed: true,
        },
      }],
      matte: { sourceLayerId: source.id, mode: IRMatteMode.Geometry, inverted: true },
    });
    const result = convertIRSceneToGE(createTestIRScene(createMinimalIR([source, target])));
    const sourceItem = result.scene.items.find(item => item.name === (source.name ?? source.id));
    const targetItem = result.scene.items.find(item => item.name === (target.name ?? target.id));
    const sourceComponent = (result.scene.components as unknown as Record<string, unknown>[]).find(
      component => component['item'] != null &&
        (component['item'] as { id?: string }).id === sourceItem?.id &&
        component['dataType'] === DataType.SpriteComponent,
    );
    const targetComponent = (result.scene.components as unknown as Record<string, unknown>[]).find(
      component => component['item'] != null &&
        (component['item'] as { id?: string }).id === targetItem?.id &&
        component['dataType'] === DataType.SpriteComponent,
    );
    const pathMaskComponent = findItemMaskComponent(result.scene, targetItem);

    expect(sourceComponent?.['trackMatte']).toEqual({
      isTrackMatte: true,
      sourceVisible: true,
    });
    expect(targetComponent?.['trackMatte']).toEqual({
      references: [{ source: { id: sourceComponent?.['id'] }, inverted: true }],
    });
    expect(pathMaskComponent?.['masks']).toHaveLength(1);
    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({ code: 'GE_MASK_MATTE_CONFLICT' }));
  });

  it('keeps a Precomp mask out of the parent Timeline binding order', () => {
    const layers = [
      createMinimalLayer({
        orderIndex: 0,
        name: 'bottom',
        type: 'solid',
        content: { color: [0, 0, 1, 1] },
        localBounds: { x: 0, y: 0, width: 720, height: 1280 },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'masked-precomp',
        type: 'precomp',
        localBounds: { x: 0, y: 0, width: 200, height: 100 },
        masks: [{
          mode: IRMaskMode.Add,
          path: {
            points: [{ x: 10, y: 10 }, { x: 190, y: 10 }, { x: 190, y: 90 }, { x: 10, y: 90 }],
            inTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
            outTangents: Array.from({ length: 4 }, () => ({ x: 0, y: 0 })),
            closed: true,
          },
        }],
      }),
      createMinimalLayer({
        orderIndex: 2,
        name: 'top',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 720, height: 1280 },
      }),
    ];
    const document = createTestIRScene(createMinimalIR(layers));
    const scene = convertIRSceneToGE(document).scene;
    const itemById = new Map(scene.items.map(item => [item.id, item] as const));
    const entryComponent = scene.components.find(component =>
      component.dataType === DataType.CompositionComponent && component.item.id === document.entryCompositionId,
    ) as (typeof scene.components[number] & {
      sceneBindings: Array<{ value: { id: string } }>;
    }) | undefined;
    const orderedNames = getCompositionItemIds(scene as unknown as Record<string, unknown>, entryComponent?.item.id)
      .map(id => itemById.get(id)?.name);
    const timelineNames = entryComponent?.sceneBindings.map(binding => itemById.get(binding.value.id)?.name);
    const precompItem = scene.items.find(item => item.name === 'masked-precomp');

    expect(orderedNames).toEqual(['bottom', 'masked-precomp', 'top']);
    expect(timelineNames).toEqual(['bottom', 'masked-precomp', 'top']);
    expect(findItemMaskComponent(scene, precompItem)).toBeDefined();
  });

  it('lowers instance-local Precomp opacity through a generated Composition variant', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'transparent-precomp',
        type: 'precomp',
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          opacity: { type: 'static', value: 0.5 },
        },
      }),
    ]);
    const document = createTestIRScene(ir);
    const childComposition = document.compositions[1];

    childComposition.layers = [createMinimalLayer({
      orderIndex: 1,
      name: 'child-solid',
      type: 'solid',
      content: { color: [1, 0, 0, 1] },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    })];

    const result = convertIRSceneToGE(document);
    const precompItem = result.scene.items.find(item => item.name === 'transparent-precomp');
    const outputCompositionId = precompItem?.refId;
    const opacityAsset = (result.scene.miscs as unknown as Array<Record<string, unknown>>).find(misc => {
      const color = misc['colorOverLifetime'] as Record<string, unknown> | undefined;

      return misc['dataType'] === DataType.SpriteColorPlayableAsset &&
        JSON.stringify(color?.['opacity']) === JSON.stringify([ValueType.CONSTANT, 0.5]);
    });

    expect(result.diagnostics).toEqual([]);
    expect(outputCompositionId).not.toBe(childComposition.id);
    expect(result.scene.compositions.some(composition => composition.id === outputCompositionId)).toBe(true);
    expect(opacityAsset).toBeDefined();
  });

  it('uses a fractional numeric frame rate when deriving GE duration', () => {
    const ir = createMinimalIR([]);

    ir.frameRate = 30_000 / 1_001;
    ir.outPoint = 30_000;

    const scene = convertIRToGE(ir);

    expect(scene.compositions[0]?.duration).toBe(1_001);
  });

  it('preserves a repeated position path with an instantaneous reset', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'jumping-position',
        type: 'null',
        transform: {
          position: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: [0, 0, 0], endValue: [10, 10, 0] },
              { frame: 45, value: [0, 0, 0], endValue: [10, 10, 0] },
              { frame: 90, value: [10, 10, 0] },
            ],
          },
        },
      }),
    ]);

    const scene = convertIRToGE(ir);
    const transformAsset = (scene.miscs as unknown as Record<string, unknown>[])
      .find(misc => misc['dataType'] === DataType.TransformPlayableAsset);
    const position = transformAsset?.['positionOverLifetime'] as { path: [number, [unknown[], number[][]]] };
    const [timing, points] = position.path[1];

    expect(timing).toHaveLength(4);
    expect(points).toHaveLength(4);
    expect(points[0]).toEqual(points[2]);
    expect(points[1]).toEqual(points[3]);
    expect(points[0]).not.toEqual(points[1]);
    expect(timing[1]).toMatchObject([1, [expect.any(Number), expect.any(Number), 0.5, 0.5, 0.5, 0.5]]);
    expect(timing[2]).toMatchObject([1, [0.5, 0.5, 0.5, 0.5, expect.any(Number), expect.any(Number)]]);
  });

  it('generates an image scene', () => {
    const scene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'bg',
        type: 'image',
        imageUrl: 'https://example.com/bg.png',
        localBounds: { x: 0, y: 0, width: 720, height: 1280 },
      }),
    ]));

    expect(scene.items).toHaveLength(1);
    expect(scene.images).toHaveLength(1);
    expect(scene.textures).toHaveLength(1);
    expect(scene).toMatchSnapshot();
  });

  it('resolves Image Layer content from the Scene Asset Registry', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'ref-image',
        type: 'image',
        imageAssetId: 'img-0',
        imageUrl: 'https://example.com/ref-only.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
    ]);
    const scene = convertIRToGE(ir);

    expect(scene.images).toEqual([expect.objectContaining({ url: 'https://example.com/ref-only.png' })]);
    expect(scene.textures).toHaveLength(1);
  });

  it('shares one GE Image and Texture for two layers referencing one Image Asset', () => {
    const sharedAssetId = 'image:shared';
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'first',
        type: 'image',
        imageAssetId: sharedAssetId,
        imageUrl: 'https://example.com/shared.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'second',
        type: 'image',
        imageAssetId: sharedAssetId,
        imageUrl: 'https://example.com/shared.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const miscById = new Map(scene.miscs.map(misc => [misc.id, misc] as const));
    const textureIds = scene.components
      .filter(component => component.dataType === DataType.SpriteComponent)
      .map(component => {
        const spriteId = (component as unknown as { sprite?: { id: string } }).sprite?.id;
        const sprite = spriteId == null ? undefined : miscById.get(spriteId);

        return (sprite as unknown as { texture?: { id: string } } | undefined)?.texture?.id;
      });

    expect(scene.images).toHaveLength(1);
    expect(scene.textures).toHaveLength(1);
    expect(textureIds).toEqual([scene.textures?.[0]?.id, scene.textures?.[0]?.id]);
  });

  it('serializes an Embedded Image Asset as a GE data URL', () => {
    const layer = createMinimalLayer({
      orderIndex: 0,
      name: 'embedded',
      type: 'image',
      content: { assetId: 'image:embedded' },
      localBounds: { x: 0, y: 0, width: 1, height: 1 },
    });
    const document = createIRScene(createMinimalIR([layer]), [{
      id: 'image:embedded',
      type: 'image',
      source: { kind: 'embedded', mimeType: 'image/png', data: 'AQID' },
    }]);
    const scene = convertIRSceneToGE(document).scene;

    expect(scene.images).toEqual([expect.objectContaining({ url: 'data:image/png;base64,AQID' })]);
  });

  it('resolves a textured shape through the Image Asset registry', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'textured-shape',
        type: 'shape',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              fills: [
                {
                  type: IRPaintType.Texture,
                  assetId: 'image:shape-texture',
                  scaleMode: IRTextureScaleMode.Crop,
                },
              ],
              strokes: [],
              position: { type: 'static', value: [0, 0] },
            },
          ],
        },
      }),
    ]);
    const document = createIRScene(ir, [{
      id: 'image:shape-texture',
      type: 'image',
      source: { kind: 'url', url: 'https://example.com/shape-texture.png' },
    }]);
    const scene = convertIRSceneToGE(document).scene;
    const shapeComponent = (scene.components as unknown as Array<Record<string, unknown>>).find(
      component => component['dataType'] === DataType.ShapeComponent,
    );
    const fill = (shapeComponent?.['fills'] as Array<Record<string, unknown>> | undefined)?.[0];
    const textureId = (fill?.['texture'] as { id?: string } | undefined)?.id;
    const texture = (scene.textures as Array<{ id?: string; source?: { id?: string } }> | undefined)?.find(
      candidate => candidate.id === textureId,
    );

    expect(scene.images).toEqual([expect.objectContaining({ url: 'https://example.com/shape-texture.png' })]);
    expect(texture?.source?.id).toBe(scene.images[0]?.id);
    expect(fill?.['scaleMode']).toBe(TexturePaintScaleMode.Crop);
  });

  it('generates only GE schema fields for primitive size and gradient paint', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'gradient-rectangle',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 60 },
              fills: [
                {
                  type: IRPaintType.LinearGradient,
                  gradientStops: { type: 'static', value: [
                    [0, 1, 0, 0, 1],
                    [1, 0, 0, 1, 1],
                  ] },
                  gradientStart: { type: 'static', value: [0, 0] },
                  gradientEnd: { type: 'static', value: [100, 0] },
                },
              ],
              strokes: [],
              position: { type: 'static', value: [0, 0] },
            },
          ],
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const component = (scene.components as unknown as Record<string, unknown>[]).find(
      candidate => candidate['dataType'] === 'ShapeComponent',
    );
    const fill = (component?.['fills'] as Record<string, unknown>[] | undefined)?.[0];
    const width = component?.['width'] as number;
    const height = component?.['height'] as number;

    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(width / height).toBeCloseTo(100 / 60, 3);
    expect(component).not.toHaveProperty('xSize');
    expect(component).not.toHaveProperty('ySize');
    expect(fill).not.toHaveProperty('color');
  });

  it('maps Rectangle cornerRadius pixels to GE roundness percentage', () => {
    const ir = createMinimalIR([createMinimalLayer({
      orderIndex: 0,
      name: 'rounded-rectangle',
      type: 'shape',
      content: {
        shapes: [{
          primitiveType: IRShapePrimitiveType.Rectangle,
          width: { type: 'static', value: 100 },
          height: { type: 'static', value: 60 },
          cornerRadius: { type: 'static', value: 15 },
          fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
          strokes: [],
          position: { type: 'static', value: [0, 0] },
        }],
      },
    })]);
    const scene = convertIRToGE(ir);
    const component = (scene.components as unknown as Record<string, unknown>[]).find(
      candidate => candidate['dataType'] === DataType.ShapeComponent,
    );

    expect(component?.['roundness']).toBe(50);
  });

  it('multiplies static paint opacity into solid and gradient alpha without mutating IR', () => {
    const shape: IRShape = {
      primitiveType: 'rectangle', width: { type: 'static', value: 100 }, height: { type: 'static', value: 60 },
      position: { type: 'static', value: [0, 0] }, strokes: [],
      fills: [
        { type: 'solid', color: { type: 'static', value: [1, 0, 0, 0.8] }, opacity: { type: 'static', value: 0.5 } },
        {
          type: 'linear-gradient', gradientStops: { type: 'static', value: [[0, 1, 0, 0, 0.6], [1, 0, 0, 1, 1]] },
          gradientStart: { type: 'static', value: [0, 0] }, gradientEnd: { type: 'static', value: [100, 0] },
          opacity: { type: 'static', value: 0.5 },
        },
      ],
    };
    const ir = createMinimalIR([createMinimalLayer({
      orderIndex: 0, name: 'paint-opacity', type: 'shape', content: { shapes: [shape] },
    })]);
    const before = structuredClone(ir);
    const scene = convertIRToGE(ir);
    const component = scene.components?.find(item => item.dataType === DataType.ShapeComponent);

    expect(component).toMatchObject({ fills: [
      { color: { r: 1, g: 0, b: 0, a: 0.4 } },
      { gradientStops: [ValueType.GRADIENT_COLOR, [[0, 1, 0, 0, 0.3], [1, 0, 0, 1, 0.5]]] },
    ] });
    expect(ir).toEqual(before);
  });

  it('generates ShapeComponent property tracks for multi-subpath morphing, synchronous trimPath, and paints', () => {
    const shape: IRShape = {
      primitiveType: 'custom',
      position: {
        type: 'keyframed',
        keyframes: [{ frame: 0, value: [0, 0] }, { frame: 30, value: [20, -10] }],
      },
      customPaths: {
        type: 'keyframed',
        keyframes: [
          {
            frame: 0,
            value: [
              {
                points: [{ x: 0, y: 0 }, { x: 40, y: 0 }],
                inTangents: [{ x: 0, y: 0 }, { x: -5, y: 0 }],
                outTangents: [{ x: 5, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              },
              {
                points: [{ x: 60, y: 0 }, { x: 100, y: 0 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              },
            ],
          },
          {
            frame: 30,
            value: [
              {
                points: [{ x: 0, y: 0 }, { x: 40, y: 30 }],
                inTangents: [{ x: 0, y: 0 }, { x: -10, y: -5 }],
                outTangents: [{ x: 5, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              },
              {
                points: [{ x: 60, y: 0 }, { x: 120, y: 0 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              },
            ],
          },
        ],
      },
      trimPath: {
        start: { type: 'static', value: 0.1 },
        end: { type: 'keyframed', keyframes: [{ frame: 0, value: 0.2 }, { frame: 30, value: 1 }] },
        offset: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: 2 }] },
        mode: 'sequential',
      },
      fills: [
        {
          type: 'solid',
          color: { type: 'static', value: [1, 0, 0, 1] },
          opacity: { type: 'keyframed', keyframes: [{ frame: 0, value: 1 }, { frame: 30, value: 0.4 }] },
        },
      ],
      strokes: [
        {
          paint: {
            type: 'solid',
            color: {
              type: 'keyframed',
              keyframes: [{ frame: 0, value: [0, 1, 0, 1] }, { frame: 30, value: [0, 0, 1, 1] }],
            },
          },
          width: { type: 'keyframed', keyframes: [{ frame: 0, value: 2 }, { frame: 30, value: 6 }] },
          cap: 'round',
          join: 'round',
        },
      ],
    };
    const ir = createMinimalIR([createMinimalLayer({
      orderIndex: 0, name: 'animated-shape', type: 'shape', content: { shapes: [shape] },
    })]);
    const scene = convertIRToGE(ir);
    const components = scene.components as unknown as Array<Record<string, unknown>>;
    const shapeComp = components.find(item => item['dataType'] === DataType.ShapeComponent);
    const compComp = components.find(item => item['dataType'] === DataType.CompositionComponent);

    expect(shapeComp).toBeDefined();
    expect((shapeComp?.['shapes'] as unknown[]).length).toBe(2);
    expect(shapeComp?.['strokeTrimPath']).toEqual({ start: 0.1, end: 0.2, offset: 0, mode: 1 });
    expect(shapeComp?.['fillTrimPath']).toEqual({ start: 0.1, end: 0.2, offset: 0, mode: 1 });

    const sceneBindings = compComp?.['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }>;
    const shapeBinding = sceneBindings.find(entry => entry.value.id === shapeComp?.['id']);

    expect(shapeBinding).toBeDefined();
    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const componentTrack = miscById.get(shapeBinding!.key.id);
    const trackPaths = ((componentTrack?.['children'] as Array<{ id: string }>) ?? [])
      .map(ref => miscById.get(ref.id)?.['path']);

    expect(trackPaths).toEqual([
      // Stationary point 0 & 2 and stationary tangents are omitted; only varying indices emit tracks!
      'shape.points.1',
      'shape.easingIns.1',
      'shape.points.3',
      'shape.transform.position',
      'strokeTrimPath.end',
      'fillTrimPath.end',
      'strokeTrimPath.offset',
      'fillTrimPath.offset',
      'strokeWidth',
      'fills.0.color',
      'strokes.0.color',
    ]);
  });

  it('preserves pre-switch endValue morphing and easing when splitting topology epochs', () => {
    const triSmall = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const triLarge = {
      points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 60 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 80 }, { x: 0, y: 80 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'epoch-morph',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  {
                    frame: 0,
                    value: [triSmall],
                    endValue: [triLarge],
                    outTangent: { x: 0.25, y: 0.75 },
                  },
                  {
                    frame: 30,
                    value: [quad],
                    inTangent: { x: 0.75, y: 0.9 },
                  },
                ],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0.5, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const scene = convertIRToGE(ir);
    const shapeItems = (scene.items as unknown as Array<Record<string, unknown>>).filter(
      item => item['type'] === ItemType.shape,
    );

    expect(shapeItems).toHaveLength(2);
    expect(shapeItems[0]).toMatchObject({ delay: 0, duration: 1 });
    expect(shapeItems[1]).toMatchObject({ delay: 1, duration: 1 });

    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const point1Track = Array.from(miscById.values()).find(misc => misc['path'] === 'shape.points.1');

    expect(point1Track).toBeDefined();
    const point1ClipRef = (point1Track!['clips'] as Array<{ id: string }>)[0];
    const point1Clip = miscById.get(point1ClipRef.id)!;
    const [xBezier] = (point1Clip['curveData'] as [number, [[number, BezierKeyframeValue[]], unknown]])[1];
    const xCurve = new BezierCurve(xBezier[1]);
    const ratio = get2dTo3dRatio(ir.width, ir.height);

    expect(xCurve.getValue(0)).toBeCloseTo(40 * ratio, 4);
    expect(xCurve.getValue(1)).toBeCloseTo(80 * ratio, 4);
    // Fast ease-out (outTangent 0.25, 0.75) means midpoint t=0.5 has progressed well past linear 60 * ratio!
    expect(xCurve.getValue(0.5)).toBeGreaterThan(68 * ratio);
  });

  it('preserves RGB hold and jump semantics when solid paint color and opacity animate simultaneously', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'hold-color-fade-opacity',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              fills: [
                {
                  type: IRPaintType.Solid,
                  color: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: [1, 0, 0, 1], hold: true },
                      { frame: 30, value: [0, 0, 1, 1] },
                    ],
                  },
                  opacity: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: 1 },
                      { frame: 30, value: 0.5 },
                    ],
                  },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const scene = convertIRToGE(ir);
    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const colorTrack = Array.from(miscById.values()).find(misc => misc['path'] === 'fills.0.color')!;
    const colorClip = miscById.get((colorTrack['clips'] as Array<{ id: string }>)[0].id)!;
    const [rRaw, gRaw, bRaw, aRaw] = (
      colorClip['curveData'] as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];
    const rCurve = new BezierCurve(rRaw[1]);
    const gCurve = new BezierCurve(gRaw[1]);
    const bCurve = new BezierCurve(bRaw[1]);
    const aCurve = new BezierCurve(aRaw[1]);

    // At midpoint t=0.5: color MUST hold pure red [1, 0, 0] (not [0.5, 0, 0.5] purple), while alpha is 0.75!
    expect(rCurve.getValue(0.5)).toBeCloseTo(1, 5);
    expect(gCurve.getValue(0.5)).toBeCloseTo(0, 5);
    expect(bCurve.getValue(0.5)).toBeCloseTo(0, 5);
    expect(aCurve.getValue(0.5)).toBeCloseTo(0.75, 4);

    // At end t=1: jumps to pure blue [0, 0, 1] with alpha 0.5!
    expect(rCurve.getValue(1)).toBeCloseTo(0, 5);
    expect(bCurve.getValue(1)).toBeCloseTo(1, 5);
    expect(aCurve.getValue(1)).toBeCloseTo(0.5, 4);
  });

  it('keeps absolute pixel cornerRadius constant across intermediate frames when rectangle dimensions animate', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'animated-size-fixed-corner',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: 100 },
                  { frame: 30, value: 200 },
                ],
              },
              height: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: 100 },
                  { frame: 30, value: 200 },
                ],
              },
              cornerRadius: { type: 'static', value: 10 },
              position: { type: 'static', value: [0, 0] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const scene = convertIRToGE(ir);
    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const readFloatCurve = (path: string): BezierCurve => {
      const track = Array.from(miscById.values()).find(misc => misc['path'] === path);

      expect(track).toBeDefined();
      const clip = miscById.get((track!['clips'] as Array<{ id: string }>)[0].id)!;
      const curveData = clip['curveData'] as [number, BezierKeyframeValue[]];

      return new BezierCurve(curveData[1]);
    };

    const ratio = get2dTo3dRatio(ir.width, ir.height);
    const widthCurve = readFloatCurve('shape.width');
    const heightCurve = readFloatCurve('shape.height');
    const roundnessCurve = readFloatCurve('shape.roundness');

    for (const t of [0, 0.15, 0.25, 0.5, 0.75, 0.85, 1]) {
      const wPx = widthCurve.getValue(t) / ratio;
      const hPx = heightCurve.getValue(t) / ratio;
      const maxRadiusPx = 0.5 * Math.min(wPx, hPx);
      const actualCornerPx = (roundnessCurve.getValue(t) / 100) * maxRadiusPx;

      expect(actualCornerPx).toBeCloseTo(10, 1);
      expect(Math.abs(actualCornerPx - 10)).toBeLessThanOrEqual(0.02);
    }
  });

  it('emits trimPath and its property tracks only for paints actually present on the shape', () => {
    const trimPath = {
      start: { type: 'static' as const, value: 0 },
      end: {
        type: 'keyframed' as const,
        keyframes: [{ frame: 0, value: 0.2 }, { frame: 30, value: 1 }],
      },
      offset: { type: 'static' as const, value: 0 },
      mode: 'simultaneous' as const,
    };
    const strokeOnlyScene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'stroke-only-trim',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              trimPath,
              fills: [],
              strokes: [
                {
                  paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
                  width: { type: 'static', value: 4 },
                  cap: 'round',
                  join: 'round',
                },
              ],
            },
          ],
        },
      }),
    ]));
    const strokeComp = (strokeOnlyScene.components as unknown as Array<Record<string, unknown>>).find(
      c => c['dataType'] === DataType.ShapeComponent,
    );
    const strokeTrackPaths = (strokeOnlyScene.miscs as unknown as Array<Record<string, unknown>>)
      .map(m => m['path'])
      .filter((p): p is string => typeof p === 'string');

    expect(strokeComp?.['strokeTrimPath']).toEqual({ start: 0, end: 0.2, offset: 0, mode: 0 });
    expect(strokeComp?.['fillTrimPath']).toBeUndefined();
    expect(strokeTrackPaths).toContain('strokeTrimPath.end');
    expect(strokeTrackPaths).not.toContain('fillTrimPath.end');

    const fillOnlyScene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'fill-only-trim',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              trimPath,
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]));
    const fillComp = (fillOnlyScene.components as unknown as Array<Record<string, unknown>>).find(
      c => c['dataType'] === DataType.ShapeComponent,
    );
    const fillTrackPaths = (fillOnlyScene.miscs as unknown as Array<Record<string, unknown>>)
      .map(m => m['path'])
      .filter((p): p is string => typeof p === 'string');

    expect(fillComp?.['fillTrimPath']).toEqual({ start: 0, end: 0.2, offset: 0, mode: 0 });
    expect(fillComp?.['strokeTrimPath']).toBeUndefined();
    expect(fillTrackPaths).toContain('fillTrimPath.end');
    expect(fillTrackPaths).not.toContain('strokeTrimPath.end');
  });

  it('splits topology-switching parent shape layers into epoch child items and respects per-epoch timing', () => {
    const triangle = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'parent-shape',
        orderIndex: 0,
        name: 'parent-shape',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [triangle], hold: true },
                  { frame: 30, value: [quad] },
                ],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
      createMinimalLayer({
        id: 'child-solid',
        orderIndex: 1,
        name: 'child-solid',
        type: 'solid',
        parentId: 'parent-shape',
        time: { inFrame: 0, outFrame: 60 },
        content: { color: [0, 1, 0, 1] },
        localBounds: { x: 0, y: 0, width: 40, height: 40 },
      }),
    ]);

    const scene = convertIRWithPreservedData(ir, {
      'parent-shape': { itemTiming: { delay: 0, duration: 2 } },
    }).scene;
    const items = scene.items as unknown as Array<Record<string, unknown>>;
    const nullParent = items.find(item => item['type'] === ItemType.null && item['name'] === 'parent-shape');
    const childSolid = items.find(item => item['name'] === 'child-solid');
    const shapeEpochItems = items.filter(item => item['type'] === ItemType.shape);
    const componentById = new Map(
      (scene.components as unknown as Array<Record<string, unknown>>).map(c => [String(c['id']), c]),
    );

    expect(nullParent).toBeDefined();
    expect(childSolid?.['parentId']).toBe(nullParent?.['id']);
    expect(shapeEpochItems).toHaveLength(2);
    expect(shapeEpochItems[0]).toMatchObject({ parentId: nullParent?.['id'], delay: 0, duration: 1 });
    expect(shapeEpochItems[1]).toMatchObject({ parentId: nullParent?.['id'], delay: 1, duration: 1 });
    const epoch0CompId = (shapeEpochItems[0]['components'] as Array<{ id: string }>)[0].id;
    const epoch1CompId = (shapeEpochItems[1]['components'] as Array<{ id: string }>)[0].id;

    expect((componentById.get(epoch0CompId)?.['points'] as unknown[]).length).toBe(3);
    expect((componentById.get(epoch1CompId)?.['points'] as unknown[]).length).toBe(4);
  });

  it('fits steep color alpha * opacity accurately and keeps near-singular curves bounded with an approximation diagnostic', () => {
    const buildSteepAlphaResult = (tangentX: number) =>
      convertIRSceneToGE(createTestIRScene(createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'steep-alpha-opacity',
          type: 'shape',
          time: { inFrame: 0, outFrame: 30 },
          content: {
            shapes: [
              {
                primitiveType: IRShapePrimitiveType.Rectangle,
                width: { type: 'static', value: 100 },
                height: { type: 'static', value: 100 },
                position: { type: 'static', value: [0, 0] },
                fills: [
                  {
                    type: IRPaintType.Solid,
                    color: {
                      type: 'keyframed',
                      keyframes: [
                        { frame: 0, value: [1, 0, 0, 1], outTangent: { x: tangentX, y: 1 } },
                        { frame: 30, value: [1, 0, 0, 0], inTangent: { x: tangentX, y: 1 } },
                      ],
                    },
                    opacity: {
                      type: 'keyframed',
                      keyframes: [{ frame: 0, value: 1 }, { frame: 30, value: 0.5 }],
                    },
                  },
                ],
                strokes: [],
              },
            ],
          },
        }),
      ])));
    const extractAlphaCurve = (scene: ReturnType<typeof convertIRSceneToGE>['scene']): BezierCurve => {
      const miscById = new Map(
        (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
      );
      const track = Array.from(miscById.values()).find(misc => misc['path'] === 'fills.0.color')!;
      const clip = miscById.get((track['clips'] as Array<{ id: string }>)[0].id)!;
      const [, , , aRaw] = (clip['curveData'] as [number, Array<[number, BezierKeyframeValue[]]>])[1];

      return new BezierCurve(aRaw[1]);
    };

    // Case A: steep ease-out (0.01, 1, 0.01, 1) * linear opacity -> exact ~0.4607 at t = 1/60s, no approximation warning.
    const steepResult = buildSteepAlphaResult(0.01);
    const steepAlphaCurve = extractAlphaCurve(steepResult.scene);

    expect(steepAlphaCurve.getValue(1 / 60)).toBeCloseTo(0.4607, 3);
    expect(steepResult.diagnostics.filter(d => d.code === 'GE_SHAPE_TRACK_APPROXIMATED')).toHaveLength(0);

    // Case B: near-singular ease-out (0.0001, 1, 0.0001, 1) hits wire-time / depth limit ->
    // stays strictly within [0, 1] (never negative overshoot) and emits GE_SHAPE_TRACK_APPROXIMATED.
    const singularResult = buildSteepAlphaResult(0.0001);
    const singularAlphaCurve = extractAlphaCurve(singularResult.scene);
    const sampleTimes = [
      0, 0.00005, 0.0001, 0.00025, 0.0005, 0.001, 0.002, 0.005, 0.01, 1 / 60, 0.05, 0.25, 0.5, 0.75, 1,
    ];

    for (const t of sampleTimes) {
      const val = singularAlphaCurve.getValue(t);

      expect(val).toBeGreaterThanOrEqual(-1e-4);
      expect(val).toBeLessThanOrEqual(1 + 1e-4);
    }
    expect(singularResult.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'GE_SHAPE_TRACK_APPROXIMATED',
        severity: 'warning',
        action: 'approximated',
        feature: 'fills.0.color',
      }),
    );
  });

  it('keeps near-singular rectangle roundness fitting bounded within 0..100 and emits an approximation diagnostic', () => {
    const result = convertIRSceneToGE(createTestIRScene(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'singular-rect-roundness',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: 40, outTangent: { x: 0.0001, y: 1 } },
                  { frame: 30, value: 200, inTangent: { x: 0.0001, y: 1 } },
                ],
              },
              height: { type: 'static', value: 200 },
              cornerRadius: { type: 'static', value: 15 },
              position: { type: 'static', value: [0, 0] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ])));
    const miscById = new Map(
      (result.scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const roundnessTrack = Array.from(miscById.values()).find(misc => misc['path'] === 'shape.roundness')!;
    const roundnessClip = miscById.get((roundnessTrack['clips'] as Array<{ id: string }>)[0].id)!;
    const roundnessCurve = new BezierCurve((roundnessClip['curveData'] as [number, BezierKeyframeValue[]])[1]);

    for (const t of [0, 0.0001, 0.0005, 0.001, 0.005, 0.01, 0.05, 0.25, 0.5, 1]) {
      const pct = roundnessCurve.getValue(t);

      expect(pct).toBeGreaterThanOrEqual(-1e-3);
      expect(pct).toBeLessThanOrEqual(100 + 1e-3);
    }
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'GE_SHAPE_TRACK_APPROXIMATED',
        severity: 'warning',
        action: 'approximated',
        feature: 'shape.roundness',
      }),
    );
  });

  it('preserves arch-shaped color.a * opacity without collapsing when endpoints round to 0', () => {
    const scene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'arch-alpha-opacity',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              fills: [
                {
                  type: IRPaintType.Solid,
                  color: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: [1, 1, 1, 0] },
                      { frame: 30, value: [1, 1, 1, 1] },
                    ],
                  },
                  opacity: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: 1 },
                      { frame: 30, value: 0.00004 },
                    ],
                  },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
    ]));
    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const colorTrack = Array.from(miscById.values()).find(misc => misc['path'] === 'fills.0.color')!;
    const colorClip = miscById.get((colorTrack['clips'] as Array<{ id: string }>)[0].id)!;
    const [, , , aRaw] = (colorClip['curveData'] as [number, Array<[number, BezierKeyframeValue[]]>])[1];
    const alphaCurve = new BezierCurve(aRaw[1]);

    expect(alphaCurve.getValue(0)).toBeCloseTo(0, 4);
    expect(alphaCurve.getValue(0.5)).toBeCloseTo(0.25, 3);
    expect(alphaCurve.getValue(1)).toBeCloseTo(0, 4);
  });

  it('attaches parenting and trackMatte references to every epoch item of a topology-switching child shape layer', () => {
    const triangle = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'parent-null',
        orderIndex: 0,
        name: 'parent-null',
        type: 'null',
        time: { inFrame: 0, outFrame: 60 },
      }),
      createMinimalLayer({
        id: 'matte-source',
        orderIndex: 1,
        name: 'matte-source',
        type: 'solid',
        time: { inFrame: 0, outFrame: 60 },
        content: { color: [1, 1, 1, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
      createMinimalLayer({
        id: 'child-epoch-shape',
        orderIndex: 2,
        name: 'child-epoch-shape',
        type: 'shape',
        parentId: 'parent-null',
        matte: { sourceLayerId: 'matte-source', mode: IRMatteMode.Geometry },
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [triangle], hold: true },
                  { frame: 30, value: [quad] },
                ],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const scene = convertIRToGE(ir);
    const items = scene.items as unknown as Array<Record<string, unknown>>;
    const components = scene.components as unknown as Array<Record<string, unknown>>;
    const componentById = new Map(components.map(c => [String(c['id']), c]));
    const outerParent = items.find(item => item['name'] === 'parent-null')!;
    const wrapperNull = items.find(item => item['type'] === ItemType.null && item['name'] === 'child-epoch-shape')!;
    const epochItems = items.filter(item => item['type'] === ItemType.shape);
    const matteSourceComp = components.find(c => c['dataType'] === DataType.SpriteComponent)!;

    expect(wrapperNull['parentId']).toBe(outerParent['id']);
    expect(epochItems).toHaveLength(2);
    for (const epochItem of epochItems) {
      expect(epochItem['parentId']).toBe(wrapperNull['id']);
      const compId = (epochItem['components'] as Array<{ id: string }>)[0].id;
      const comp = componentById.get(compId)!;

      expect(comp['trackMatte']).toEqual({
        references: [{ source: { id: matteSourceComp['id'] } }],
      });
    }
  });

  it('re-normalizes layer transform animations per epoch instead of replaying whole-layer preservedData verbatim', () => {
    const triangle = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'epoch-preserved-pos',
        orderIndex: 0,
        name: 'epoch-preserved-pos',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        transform: {
          position: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: [360, 640, 0] },
              { frame: 60, value: [560, 640, 0] },
            ],
          },
          anchor: { type: 'static', value: [0, 0, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [triangle], hold: true },
                  { frame: 30, value: [quad] },
                ],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const preservedScene = convertIRWithPreservedData(ir, {
      'epoch-preserved-pos': {
        positionOverLifetime: { path: [ValueType.CONSTANT_VEC3, [99, 99, 0]] },
      },
    }).scene;
    const transformAssets = (preservedScene.miscs as unknown as Array<Record<string, unknown>>).filter(
      misc => misc['dataType'] === DataType.TransformPlayableAsset,
    );

    expect(transformAssets).toHaveLength(2);
    for (const asset of transformAssets) {
      const posOverLifetime = asset['positionOverLifetime'] as { path: [number, unknown] };

      expect(posOverLifetime.path[0]).toBe(ValueType.BEZIER_CURVE_PATH);
    }
  });

  it('lowers static parent shape layers with and without localBounds cleanly', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'parent-shape-no-bounds',
        orderIndex: 0,
        name: 'parent-shape-no-bounds',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 80 },
              height: { type: 'static', value: 40 },
              position: { type: 'static', value: [20, -10] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
      createMinimalLayer({
        id: 'child-solid-a',
        orderIndex: 1,
        name: 'child-solid-a',
        type: 'solid',
        parentId: 'parent-shape-no-bounds',
        content: { color: [0, 1, 0, 1] },
        localBounds: { x: 0, y: 0, width: 20, height: 20 },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const ratio = get2dTo3dRatio(ir.width, ir.height);
    const items = scene.items as unknown as Array<Record<string, unknown>>;
    const nullParent = items.find(item => item['type'] === ItemType.null && item['name'] === 'parent-shape-no-bounds')!;
    const shapeChild = items.find(item => item['type'] === ItemType.shape)!;
    const childSolid = items.find(item => item['name'] === 'child-solid-a')!;
    const shapePos = (shapeChild['transform'] as { position: { x: number; y: number } }).position;

    expect(shapeChild['parentId']).toBe(nullParent['id']);
    expect(childSolid['parentId']).toBe(nullParent['id']);
    expect((shapeChild['transform'] as Record<string, unknown>)['size']).toBeUndefined();
    expect(shapePos.x).toBeCloseTo(20 * ratio, 4);
    expect(shapePos.y).toBeCloseTo(10 * ratio, 4);
  });

  it('does not double-apply preserved shapeTransform when a shape splits into multiple stroke render styles', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'multi-stroke-preserved',
        orderIndex: 0,
        name: 'multi-stroke-preserved',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 60 },
              position: { type: 'static', value: [40, 0] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
              strokes: [
                {
                  paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } },
                  width: { type: 'static', value: 2 },
                  cap: 'butt',
                  join: 'miter',
                },
                {
                  paint: { type: IRPaintType.Solid, color: { type: 'static', value: [0, 0, 1, 1] } },
                  width: { type: 'static', value: 6 },
                  cap: 'round',
                  join: 'round',
                },
              ],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'multi-stroke-preserved': {
        shapeTransform: {
          position: { x: 1, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        componentTimeline: {
          root: { id: 'ct-root' },
          objects: [
            { id: 'ct-root', dataType: DataType.ObjectBindingTrack, children: [{ id: 'ct-pos' }], clips: [] },
            { id: 'ct-pos', dataType: DataType.Vector2PropertyTrack, path: 'shape.transform.position', children: [], clips: [] },
          ],
        },
      },
    }).scene;
    const shapeComponents = (scene.components as unknown as Array<Record<string, unknown>>).filter(
      comp => comp['dataType'] === DataType.ShapeComponent,
    );

    expect(shapeComponents).toHaveLength(2);
    for (const comp of shapeComponents) {
      expect(comp['transform']).toBeUndefined();
    }
  });

  it('emits valid indexed diagnostic paths for animated gradient opacity and multi-component matte sources', () => {
    const triangle = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const result = convertIRSceneToGE(createTestIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'multi-epoch-matte-source',
        orderIndex: 0,
        name: 'multi-epoch-matte-source',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [triangle], hold: true },
                  { frame: 30, value: [quad] },
                ],
              },
              fills: [
                {
                  type: IRPaintType.LinearGradient,
                  gradientStops: {
                    type: 'static',
                    value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]],
                  },
                  gradientStart: { type: 'static', value: [0, 0] },
                  gradientEnd: { type: 'static', value: [40, 0] },
                  opacity: {
                    type: 'keyframed',
                    keyframes: [{ frame: 0, value: 1 }, { frame: 60, value: 0.2 }],
                  },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
      createMinimalLayer({
        id: 'matte-target-solid',
        orderIndex: 1,
        name: 'matte-target-solid',
        type: 'solid',
        matte: { sourceLayerId: 'multi-epoch-matte-source', mode: IRMatteMode.Geometry },
        time: { inFrame: 0, outFrame: 60 },
        content: { color: [1, 1, 1, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
      }),
    ])));

    const opacityDiags = result.diagnostics.filter(d => d.code === 'GE_SHAPE_ANIMATED_PAINT_OPACITY_APPROXIMATED');

    expect(opacityDiags).toHaveLength(1);
    expect(opacityDiags[0].path).toContain('.content.shapes[0].fills[0].opacity');
    expect(result.diagnostics.filter(d => d.code === 'GE_MATTE_SOURCE_MULTI_COMPONENT')).toHaveLength(1);
  });

  it('clamps rectangle roundness within 0..100 when cornerRadius easing overshoots maxRadius on static dimensions', () => {
    const scene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'overshoot-corner-radius',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              cornerRadius: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: 0, outTangent: { x: 0.33, y: 1.8 } },
                  { frame: 30, value: 50, inTangent: { x: 0.67, y: 1.8 } },
                ],
              },
              position: { type: 'static', value: [0, 0] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]));
    const miscById = new Map(
      (scene.miscs as unknown as Array<Record<string, unknown>>).map(misc => [String(misc['id']), misc]),
    );
    const track = Array.from(miscById.values()).find(misc => misc['path'] === 'shape.roundness')!;
    const clip = miscById.get((track['clips'] as Array<{ id: string }>)[0].id)!;
    const curve = new BezierCurve((clip['curveData'] as [number, BezierKeyframeValue[]])[1]);

    for (const t of [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 1]) {
      expect(curve.getValue(t)).toBeGreaterThanOrEqual(-1e-3);
      expect(curve.getValue(t)).toBeLessThanOrEqual(100 + 1e-3);
    }
  });

  it('preserves root clips when merging preserved componentTimeline into generated shape property tracks', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'shape-with-root-clip',
        orderIndex: 0,
        name: 'shape-with-root-clip',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: {
                type: 'keyframed',
                keyframes: [{ frame: 0, value: 100 }, { frame: 30, value: 200 }],
              },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'shape-with-root-clip': {
        componentTimeline: {
          root: { id: 'preserved-root-track' },
          objects: [
            {
              id: 'preserved-root-track',
              dataType: DataType.ObjectBindingTrack,
              children: [],
              clips: [{ id: 'preserved-root-clip' }],
            },
            {
              id: 'preserved-root-clip',
              dataType: DataType.FloatPropertyPlayableAsset,
              start: 0,
              duration: 1,
              endBehavior: EndBehavior.freeze,
            },
          ],
        },
      },
    }).scene;
    const miscs = scene.miscs as unknown as Array<Record<string, unknown>>;
    const compTrack = miscs.find(
      m =>
        m['dataType'] === DataType.ObjectBindingTrack &&
        Array.isArray(m['clips']) &&
        (m['clips'] as Array<{ id: string }>).some(c => c.id === 'preserved-root-clip'),
    );

    expect(compTrack).toBeDefined();
    expect(Array.isArray(compTrack?.['children']) && (compTrack['children'] as unknown[]).length).toBeGreaterThan(0);
  });

  it('clones preserved componentTimeline with unique IDs onto every split topology epoch', () => {
    const triangle = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const quad = {
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        id: 'epoch-preserved-timeline',
        orderIndex: 0,
        name: 'epoch-preserved-timeline',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [triangle], hold: true },
                  { frame: 30, value: [quad] },
                ],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'epoch-preserved-timeline': {
        componentTimeline: {
          root: { id: 'epoch-ct-root' },
          objects: [
            {
              id: 'epoch-ct-root',
              dataType: DataType.ObjectBindingTrack,
              children: [{ id: 'epoch-ct-color' }],
              clips: [],
            },
            {
              id: 'epoch-ct-color',
              dataType: DataType.FloatPropertyTrack,
              path: 'strokeWidth',
              children: [],
              clips: [{ id: 'epoch-ct-clip' }],
            },
            {
              id: 'epoch-ct-clip',
              dataType: DataType.FloatPropertyPlayableAsset,
              start: 0,
              duration: 2,
              endBehavior: EndBehavior.freeze,
            },
          ],
        },
      },
    }).scene;
    const miscs = scene.miscs as unknown as Array<Record<string, unknown>>;
    const compComp = (scene.components as unknown as Array<Record<string, unknown>>).find(
      c => c['dataType'] === DataType.CompositionComponent,
    )!;
    const shapeComponents = (scene.components as unknown as Array<Record<string, unknown>>).filter(
      c => c['dataType'] === DataType.ShapeComponent,
    );
    const bindings = compComp['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }>;
    const restoredTracks = miscs.filter(m => m['path'] === 'strokeWidth');
    const restoredClips = miscs.filter(m => m['dataType'] === DataType.FloatPropertyPlayableAsset);

    expect(shapeComponents).toHaveLength(2);
    expect(restoredTracks).toHaveLength(2);
    expect(new Set(restoredTracks.map(t => t['id'])).size).toBe(2);
    expect(restoredClips).toHaveLength(2);
    // Both epoch clips keep composition-time start=0, duration=2 so Epoch 0 samples [0..1s] and Epoch 1 samples [1..2s].
    for (const clip of restoredClips) {
      expect(clip['start']).toBe(0);
      expect(clip['duration']).toBe(2);
    }
    for (const shapeComp of shapeComponents) {
      expect(bindings.some(b => b.value.id === shapeComp['id'])).toBe(true);
    }
  });

  it('splits divergent stroke geometry into independent GE Shape components', () => {
    const ir = createMinimalIR([createMinimalLayer({
      orderIndex: 0,
      name: 'multi-stroke',
      type: 'shape',
      content: {
        shapes: [{
          primitiveType: IRShapePrimitiveType.Rectangle,
          width: { type: 'static', value: 100 },
          height: { type: 'static', value: 60 },
          fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
          strokes: [
            {
              paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } },
              width: { type: 'static', value: 2 },
              cap: 'butt',
              join: 'miter',
            },
            {
              paint: { type: IRPaintType.Solid, color: { type: 'static', value: [0, 0, 1, 1] } },
              width: { type: 'static', value: 6 },
              cap: 'square',
              join: 'bevel',
            },
          ],
          position: { type: 'static', value: [0, 0] },
        }],
      },
    })]);
    const scene = convertIRToGE(ir);
    const allComponents = scene.components as unknown as Record<string, unknown>[];
    const components = allComponents.filter(
      candidate => candidate['dataType'] === DataType.ShapeComponent,
    );
    const itemIds = getCompositionItemIds(scene as unknown as Record<string, unknown>);
    const orderedComponents = itemIds.flatMap(itemId => {
      const component = components.find(candidate =>
        (candidate['item'] as { id?: string } | undefined)?.id === itemId,
      );

      return component == null ? [] : [component];
    });
    const ratio = get2dTo3dRatio(ir.width, ir.height);

    expect(components).toHaveLength(2);
    expect(orderedComponents[0]?.['fills']).toHaveLength(1);
    expect(orderedComponents[0]).toMatchObject({ strokeCap: LineCap.Butt, strokeJoin: LineJoin.Miter });
    expect(orderedComponents[0]?.['strokeWidth']).toBeCloseTo(2 * ratio, 4);
    expect(orderedComponents[1]?.['fills']).toEqual([]);
    expect(orderedComponents[1]).toMatchObject({ strokeCap: LineCap.Square, strokeJoin: LineJoin.Bevel });
    expect(orderedComponents[1]?.['strokeWidth']).toBeCloseTo(6 * ratio, 4);
  });

  it('emits explicit strokeWidth=0 on fill-only ShapeComponents so runtime does not default to 1 world unit', () => {
    const ir = createMinimalIR([createMinimalLayer({
      orderIndex: 0,
      name: 'fill-only-shape',
      type: 'shape',
      content: {
        shapes: [{
          primitiveType: IRShapePrimitiveType.Custom,
          customPaths: {
            type: 'static',
            value: [{
              points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
              inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
              outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
              closed: true,
            }],
          },
          fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
          strokes: [],
          position: { type: 'static', value: [0, 0] },
        }],
      },
    })]);
    const scene = convertIRToGE(ir);
    const shapeComponent = (scene.components as unknown as Record<string, unknown>[]).find(
      candidate => candidate['dataType'] === DataType.ShapeComponent,
    );

    expect(shapeComponent).toBeDefined();
    expect(shapeComponent?.['strokes']).toEqual([]);
    expect(shapeComponent?.['strokeWidth']).toBe(0);
  });

  it('maps visibility.visible=false onto GE 3.10 ComponentData.enabled=false', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'hidden',
        type: 'solid',
        content: { color: [1, 0, 0, 1] },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        visible: false,
      }),
    ]);
    const scene = convertIRToGE(ir);

    expect(scene.items[0]).not.toHaveProperty('visible');
    expect(scene.components.find(c => c.dataType === DataType.SpriteComponent)?.enabled).toBe(false);
  });

  it('generates a null layer', () => {
    const ir = createMinimalIR([createMinimalLayer({ orderIndex: 0, name: 'ctrl', type: 'null' })]);
    const scene = convertIRToGE(ir);

    expect(scene.items).toHaveLength(1);
    expect(scene.images).toHaveLength(0);
  });

  it('generates text component', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'title',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Hello',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'center',
        },
      }),
    ]);
    const scene = convertIRSceneToGE(createTestIRScene(ir, [{
      id: 'font:test-arial',
      type: 'font',
      family: 'Arial',
      style: 'italic',
      weight: 650,
      source: { kind: 'system' },
    }])).scene;

    expect(scene.items).toHaveLength(1);
    const textComponent = (scene.components as unknown as Record<string, unknown>[]).find(
      c => c['dataType'] === 'TextComponent',
    );

    expect(textComponent).toBeDefined();
    expect(textComponent?.['options']).toMatchObject({
      text: 'Hello',
      fontFamily: 'Arial',
      fontWeight: 650,
      fontStyle: 'italic',
      lineHeight: 24,
      textWidth: 200,
      textHeight: 40,
      autoResize: TextSizeMode.fixed,
    });
  });

  it('keeps text bounds as item size while line height expands the GE text height', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'multiline-title',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Hello\nWorld',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 56,
          textAlign: 'left',
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const textComponent = (scene.components as unknown as Record<string, unknown>[]).find(
      component => component['dataType'] === DataType.TextComponent,
    );
    const textItem = scene.items.find(item => item.type === ItemType.text);

    expect(textComponent?.['options']).toMatchObject({
      lineHeight: 56,
      textWidth: 200,
      textHeight: 56,
    });
    expect((textComponent?.['options'] as Record<string, unknown>)['size']).toEqual([
      textItem?.transform?.size?.x,
      textItem?.transform?.size?.y,
    ]);
    expect((textItem?.transform?.size?.x ?? 0) / (textItem?.transform?.size?.y ?? 1)).toBeCloseTo(5, 3);
  });

  it.each([
    { textAlign: 'left' as const },
    { textAlign: 'center' as const },
    { textAlign: 'right' as const },
  ])('keeps the $textAlign layout inside the standard IR bounds transform', ({ textAlign }) => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: `${textAlign}-title`,
        type: 'text',
        localBounds: { x: -70, y: -15, width: 200, height: 40 },
        content: {
          text: 'Hello',
          fontAssetId: 'font:test-sans',
          fontSize: 24,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign,
        },
        transform: {
          position: { type: 'static', value: [300, 500, 0] },
          anchor: { type: 'static', value: [20, 10, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const textComponent = (scene.components as unknown as Record<string, unknown>[]).find(
      component => component['dataType'] === DataType.TextComponent,
    );
    const textItem = scene.items.find(item => item.type === ItemType.text);
    const expectedPosition = convert2dTo3dPoint(310, 495, 0, 720, 1280);

    expect((textComponent?.['renderer'] as Record<string, unknown>)['anchor']).toEqual([0.45, 0.625]);
    expect(textItem?.transform?.position.x).toBeCloseTo(expectedPosition[0], 12);
    expect(textItem?.transform?.position.y).toBeCloseTo(expectedPosition[1], 12);
  });

  it('keeps animated text position paths additive to the anchor-compensated item position', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'animated-title',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Hello',
          fontAssetId: 'font:test-sans',
          fontSize: 24,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'center',
        },
        transform: {
          position: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: [300, 500, 0] },
              { frame: 90, value: [420, 620, 0] },
            ],
          },
          anchor: { type: 'static', value: [20, 10, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const textItem = scene.items.find(item => item.type === ItemType.text);
    const transformAsset = findFirstTransformAsset(scene as unknown as Record<string, unknown>);
    const positionOverLifetime = transformAsset?.['positionOverLifetime'] as Record<string, unknown> | undefined;
    const path = positionOverLifetime?.['path'] as unknown[] | undefined;
    const payload = path?.[1] as unknown[] | undefined;
    const pathPoints = payload?.[1] as Array<[number, number, number]> | undefined;

    expect(textItem?.transform?.position).toMatchObject({
      x: convert2dTo3dPoint(440, 650, 0, 720, 1280)[0],
      y: convert2dTo3dPoint(440, 650, 0, 720, 1280)[1],
    });
    const expectedPathPoints = [
      convert2dTo3dPoint(380, 510, 0, 720, 1280),
      convert2dTo3dPoint(500, 630, 0, 720, 1280),
    ];

    expect(pathPoints).toHaveLength(expectedPathPoints.length);
    for (let index = 0; index < expectedPathPoints.length; index++) {
      expect(pathPoints?.[index]?.[0]).toBeCloseTo(expectedPathPoints[index][0], 4);
      expect(pathPoints?.[index]?.[1]).toBeCloseTo(expectedPathPoints[index][1], 4);
      expect(pathPoints?.[index]?.[2]).toBe(expectedPathPoints[index][2]);
    }
  });

  it.each([
    {
      caseName: 'static rotation',
      scale: { type: 'static', value: [1, 1, 1] },
      rotation: { z: { type: 'static', value: 90 } },
      expectedAnimationField: 'rotationOverLifetime',
    },
    {
      caseName: 'animated rotation',
      scale: { type: 'static', value: [1, 1, 1] },
      rotation: {
        z: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 0, outTangent: { x: 0.33, y: 0.33 } },
            { frame: 90, value: 90, inTangent: { x: 0.67, y: 0.67 } },
          ],
        },
      },
      expectedAnimationField: 'rotationOverLifetime',
    },
    {
      caseName: 'animated scale',
      scale: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [1, 1, 1], outTangent: { x: 0.33, y: 0.33 } },
          { frame: 90, value: [1.5, 0.75, 1], inTangent: { x: 0.67, y: 0.67 } },
        ],
      },
      rotation: { z: { type: 'static', value: 0 } },
      expectedAnimationField: 'sizeOverLifetime',
    },
  ] satisfies Array<{
    caseName: string;
    scale: NonNullable<IRTransform['scale']>;
    rotation: NonNullable<IRTransform['rotation']>;
    expectedAnimationField: 'rotationOverLifetime' | 'sizeOverLifetime';
  }>)('uses a Text pivot container for $caseName around a non-center Anchor', ({
    scale,
    rotation,
    expectedAnimationField,
  }) => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'pivoted-title',
        type: 'text',
        localBounds: { x: 30, y: 15, width: 200, height: 40 },
        content: {
          text: 'Hello',
          fontAssetId: 'font:test-sans',
          fontSize: 24,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'center',
        },
        transform: {
          position: { type: 'static', value: [300, 500, 0] },
          anchor: { type: 'static', value: [50, 25, 0] },
          scale,
          rotation,
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const nullItem = scene.items.find(item => item.type === ItemType.null);
    const textItem = scene.items.find(item => item.type === ItemType.text);
    const ratio = get2dTo3dRatio(ir.width, ir.height);
    const transformAsset = findFirstTransformAsset(scene as unknown as Record<string, unknown>);

    expect(scene.items).toHaveLength(2);
    expect(nullItem).toBeDefined();
    expect(textItem?.parentId).toBe(nullItem?.id);
    expect(textItem?.transform?.position.x).toBeCloseTo(80 * ratio, 12);
    expect(textItem?.transform?.position.y).toBeCloseTo(-10 * ratio, 12);
    expect(transformAsset?.[expectedAnimationField]).toBeDefined();
  });

  it('extends Parent activation for Transform inheritance without mutating the input IR', () => {
    const parent = createMinimalLayer({
      orderIndex: 0,
      name: 'parent',
      type: 'null',
      time: { inFrame: 0, outFrame: 10 },
    });
    const child = createMinimalLayer({
      orderIndex: 1,
      name: 'child',
      type: 'image',
      parentId: 'layer-0',
      time: { inFrame: 0, outFrame: 90 },
      imageUrl: 'https://example.com/child.png',
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    });
    const ir = createMinimalIR([parent, child]);

    const scene = convertIRToGE(ir);
    const parentItem = scene.items.find(item => item.name === 'parent');

    expect(ir.layers[0].time.outFrame).toBe(10);
    expect(parentItem?.delay).toBe(0);
    expect(parentItem?.duration).toBe(3);
  });

  it('uses GE-preserved animation data only through the explicit API', () => {
    const rawPosition = { path: ['raw-ge-path'] };
    const lottieScene = convertIRToGE(
      createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'lottie-layer',
          type: 'image',
          imageUrl: 'https://example.com/img.png',
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
        }),
      ]),
    );
    const effectsIR = createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'ge-layer',
          type: 'image',
          imageUrl: 'https://example.com/img.png',
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
        }),
      ]);
    const effectsScene = convertIRWithPreservedData(effectsIR, {
      'layer-0': { positionOverLifetime: rawPosition },
    }).scene;
    const lottieTransformAsset = findFirstTransformAsset(lottieScene as unknown as Record<string, unknown>);
    const effectsTransformAsset = findFirstTransformAsset(effectsScene as unknown as Record<string, unknown>);

    expect(lottieTransformAsset?.['positionOverLifetime']).toEqual({});
    expect(effectsTransformAsset?.['positionOverLifetime']).toEqual(rawPosition);
  });
});

function findFirstTransformAsset(scene: Record<string, unknown>): Record<string, unknown> | undefined {
  const miscs = scene['miscs'] as Array<Record<string, unknown>> | undefined;

  return miscs?.find(misc => misc['dataType'] === 'TransformPlayableAsset');
}

describe('GE layer generation', () => {
  it('rejects shape layers without required content', () => {
    const ir = createMinimalIR([
      createMinimalLayer({ orderIndex: 0, name: 'empty-shape', type: 'shape' }),
    ]);

    expect(() => convertIRToGE(ir)).toThrowError(/IR_SHAPE_DATA_MISSING/);
  });

  it('keeps a boundless GE mask shape at its authored position', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'mask',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              customPaths: { type: 'static', value: [
                {
                  points: [{ x: 0, y: 0 }],
                  inTangents: [{ x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }],
                  closed: true,
                },
              ] },
              fills: [],
              strokes: [],
              position: { type: 'static', value: [0, 0] },
            },
          ],
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'layer-0': { mask: { isTrackMatte: true, alphaMaskEnabled: false } },
    }).scene;
    const item = scene.items[0] as unknown as {
      transform: { position: { x: number; y: number; z: number } };
    };

    expect(item.transform.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('derives a static-anchor plan from normalized IR geometry', () => {
    const scene = convertIRToGE(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'static-icon',
        type: 'image',
        imageUrl: 'https://example.com/static.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          anchor: { type: 'static', value: [10, 10, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 15 } },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]));
    const signature = (scene.items as Array<{ type: string; parentId?: string }>).map(item => ({
      type: item.type,
      parented: item.parentId != null,
    }));

    expect(signature).toEqual([{ type: '1', parented: false }]);
  });

  it('derives a pivot container from off-center geometry and animated rotation', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'icon',
        type: 'image',
        imageUrl: 'https://example.com/icon.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          anchor: { type: 'static', value: [10, 10, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: {
            z: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0, outTangent: { x: 0.33, y: 0 } },
                { frame: 90, value: 360, inTangent: { x: 0.67, y: 1 } },
              ],
            },
          },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const scene = convertIRToGE(ir);

    // GE generation produces a null pivot container plus a sprite child.
    expect(scene.items).toHaveLength(2);
    const items = scene.items as Array<{ type: string; parentId?: string; id: string }>;
    const nullItem = items.find(i => i.type === '3');
    const spriteItem = items.find(i => i.type !== '3');

    expect(nullItem).toBeDefined();
    expect(spriteItem).toBeDefined();
    expect(spriteItem!.parentId).toBe(nullItem!.id);
    expect(scene).toMatchSnapshot();
  });

  it('preserves a GE single-item hierarchy with off-center animated rotation', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'authored-single',
        type: 'image',
        imageUrl: 'https://example.com/single.png',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          anchor: { type: 'static', value: [10, 10, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: {
            z: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0 },
                { frame: 90, value: 360 },
              ],
            },
          },
          opacity: { type: 'static', value: 1 },
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'layer-0': { sourceHierarchy: 'single-item' },
    }).scene;

    expect(scene.items).toHaveLength(1);
    expect(scene.items[0].parentId).toBeUndefined();
  });

  it('lowers a single keyframe exactly like the equivalent static transform', () => {
    const makeIR = (animated: boolean): IRComposition =>
      createMinimalIR([
        createMinimalLayer({
          orderIndex: 0,
          name: 'single-keyframe',
          type: 'image',
          imageUrl: 'https://example.com/single-keyframe.png',
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: {
            position: animated
              ? { type: 'keyframed', keyframes: [{ frame: 0, value: [120, 240, 0] }] }
              : { type: 'static', value: [120, 240, 0] },
            anchor: { type: 'static', value: [50, 50, 0] },
            scale: animated
              ? { type: 'keyframed', keyframes: [{ frame: 0, value: [1.5, 0.75, 1] }] }
              : { type: 'static', value: [1.5, 0.75, 1] },
            rotation: {
              z: animated
                ? { type: 'keyframed', keyframes: [{ frame: 0, value: 45 }] }
                : { type: 'static', value: 45 },
            },
            opacity: animated
              ? { type: 'keyframed', keyframes: [{ frame: 0, value: 0.4 }] }
              : { type: 'static', value: 0.4 },
          },
        }),
      ]);

    idCounter = 0;
    const staticScene = convertIRToGE(makeIR(false));

    idCounter = 0;
    const singleKeyframeScene = convertIRToGE(makeIR(true));

    expect(singleKeyframeScene).toEqual(staticScene);
  });

  it('preserves text scale when restoring a GE null-text pair', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'paired-text',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          color: [1, 1, 1, 1],
          text: 'paired',
          fontAssetId: 'font:test-sans',
          fontSize: 24,
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'left',
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'layer-0': { sourceHierarchy: 'null-sprite-pair' },
    }).scene;
    const items = scene.items as Array<{
      type: string;
      transform: { scale: { x: number; y: number; z: number }; size?: { x: number; y: number } };
    }>;
    const textItem = items.find(item => item.type === 'text');

    expect(scene.items).toHaveLength(2);
    expect(textItem).toBeDefined();
    const textScale = get2dTo3dRatio(ir.width, ir.height) / 0.0123;

    expect(textItem!.transform.scale.x).toBeCloseTo(textScale, 4);
    expect(textItem!.transform.scale.y).toBeCloseTo(textScale, 4);
    expect(textItem!.transform.scale.z).toBeCloseTo(textScale, 4);
  });

  it('restores a GE null-shape pair before generic multi-shape generation', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'paired-shape',
        type: 'shape',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
              position: { type: 'static', value: [0, 0] },
            },
          ],
        },
      }),
    ]);
    const scene = convertIRWithPreservedData(ir, {
      'layer-0': { sourceHierarchy: 'null-sprite-pair' },
    }).scene;
    const items = scene.items as Array<{ id: string; type: string; parentId?: string }>;
    const nullItem = items.find(item => item.type === '3');
    const shapeItem = items.find(item => item.type === 'shape');

    expect(scene.items).toHaveLength(2);
    expect(shapeItem?.parentId).toBe(nullItem?.id);
  });
});

describe('parent-child relationship', () => {
  it('uses source-neutral Parent pivot semantics', () => {
    const parent = createMinimalLayer({ id: 'parent', orderIndex: 0, name: 'parent', type: 'null' });
    const child = createMinimalLayer({
      id: 'child',
      orderIndex: 1,
      name: 'child',
      type: 'image',
      parentId: 'parent',
      imageUrl: 'https://example.com/child.png',
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      transform: {
        position: { type: 'static', value: [100, 200, 0] },
        anchor: { type: 'static', value: [10, 10, 0] },
        scale: { type: 'static', value: [1, 1, 1] },
        rotation: { z: { type: 'static', value: 15 } },
        opacity: { type: 'static', value: 1 },
      },
    });
    const scene = convertIRToGE(createMinimalIR([parent, child]));
    const childItem = scene.items.find(item => item.name === 'child');
    const radians = (15 * Math.PI) / 180;
    const rotatedOffsetX = 40 * Math.cos(radians) - 40 * Math.sin(radians);
    const rotatedOffsetY = 40 * Math.sin(radians) + 40 * Math.cos(radians);
    const expectedPosition = convert2dTo3dPoint(100 + rotatedOffsetX, 200 + rotatedOffsetY, 0, 720, 1280);
    const ratio = get2dTo3dRatio(720, 1280);

    expectedPosition[0] += ratio * 360;
    expectedPosition[1] -= ratio * 640;

    expect(childItem?.transform?.position.x).toBeCloseTo(expectedPosition[0], 12);
    expect(childItem?.transform?.position.y).toBeCloseTo(expectedPosition[1], 12);
  });

  it('keeps a Child active when its invisible Parent has a non-overlapping time range', () => {
    const child = createMinimalLayer({
      id: 'child',
      orderIndex: 0,
      name: 'child',
      type: 'image',
      parentId: 'parent',
      time: { inFrame: 0, outFrame: 30 },
      imageUrl: 'https://example.com/child.png',
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
    });
    const parent = createMinimalLayer({
      id: 'parent',
      orderIndex: 1,
      name: 'parent',
      type: 'null',
      time: { inFrame: 60, outFrame: 90 },
      visible: false,
    });
    const scene = convertIRToGE(createMinimalIR([child, parent]));
    const childItem = scene.items.find(item => item.name === 'child');
    const parentItem = scene.items.find(item => item.name === 'parent');

    expect(childItem).toMatchObject({ delay: 0, duration: 1, parentId: parentItem?.id });
    expect(parentItem).toMatchObject({ delay: 0, duration: 3 });
  });

  it('establishes parentId from normalized IR hierarchy', () => {
    const ir = createMinimalIR([
      createMinimalLayer({ orderIndex: 0, name: 'parent-layer', type: 'null' }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'child-layer',
        type: 'image',
        parentId: 'layer-0',
        imageUrl: 'https://example.com/child.png',
        localBounds: { x: 0, y: 0, width: 200, height: 200 },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const items = scene.items as Array<{ id: string; name: string; parentId?: string }>;
    const parentItem = items.find(item => item.name === 'parent-layer');
    const childItem = items.find(item => item.name === 'child-layer');

    expect(scene.items).toHaveLength(2);
    expect(parentItem).toBeDefined();
    expect(childItem).toBeDefined();
    expect(childItem!.parentId).toBe(parentItem!.id);
  });

  it('resolves hierarchy by stable layer id after indexes and array positions change', () => {
    const child = createMinimalLayer({
      id: 'stable-child',
      orderIndex: 3,
      name: 'child-layer',
      type: 'image',
      parentId: 'stable-parent',
      imageUrl: 'https://example.com/child.png',
      localBounds: { x: 0, y: 0, width: 200, height: 200 },
    });
    const parent = createMinimalLayer({ id: 'stable-parent', orderIndex: 9, name: 'parent-layer', type: 'null' });
    const scene = convertIRToGE(createMinimalIR([child, parent]));
    const items = scene.items as Array<{ id: string; name: string; parentId?: string }>;
    const childItem = items.find(item => item.name === 'child-layer');
    const parentItem = items.find(item => item.name === 'parent-layer');

    expect(scene.items.map(item => item.name)).toEqual(['child-layer', 'parent-layer']);
    expect(childItem?.parentId).toBe(parentItem?.id);
  });

  it('uses a pivot null container for rotated offset shapes and folds layer opacity into paint alpha', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'offset-shape',
        type: 'shape',
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          anchor: { type: 'static', value: [0, 0, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 45 } },
          opacity: { type: 'static', value: 0.4 },
        },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              position: { type: 'static', value: [80, 0] },
              width: { type: 'static', value: 40 },
              height: { type: 'static', value: 20 },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 0.5] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const nullItem = scene.items.find(item => item.type === ItemType.null);
    const shapeItem = scene.items.find(item => item.type === ItemType.shape);
    const shapeComp = (scene.components as unknown as Record<string, unknown>[]).find(
      component => component['dataType'] === DataType.ShapeComponent,
    );
    const fills = shapeComp?.['fills'] as Array<{ color?: { a: number } }> | undefined;
    const shapeTracks = shapeItem == null ? [] : getItemTimelineTracks(scene, shapeItem.id);

    expect(nullItem).toBeDefined();
    expect(shapeItem?.parentId).toBe(nullItem?.id);
    expect(fills?.[0]?.color?.a).toBeCloseTo(0.2, 4);
    expect(shapeTracks.some(track => track['dataType'] === 'SpriteColorTrack')).toBe(false);
  });

  it('bridges nested cutout holes into their enclosing outer contour while preserving disjoint contours', () => {
    const outer = {
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const hole = {
      points: [{ x: 25, y: 25 }, { x: 25, y: 75 }, { x: 75, y: 75 }, { x: 75, y: 25 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const island = {
      points: [{ x: 150, y: 0 }, { x: 180, y: 0 }, { x: 180, y: 30 }, { x: 150, y: 30 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'cutout-and-island',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: { type: 'static', value: [outer, hole, island] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [0, 0.5, 1, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const shapeComp = (scene.components as unknown as Record<string, unknown>[]).find(
      component => component['dataType'] === DataType.ShapeComponent,
    );
    const geShapes = shapeComp?.['shapes'] as Array<{ indexes: unknown[] }> | undefined;

    expect(geShapes).toHaveLength(2);
    expect(geShapes?.[0]?.indexes.length).toBeGreaterThan(outer.points.length);
    expect(geShapes?.[1]?.indexes).toHaveLength(island.points.length);
  });

  it('inlines a matted non-looping precomp into its parent composition and binds the parent track matte', () => {
    const childComp: IRComposition = {
      id: 'child-comp',
      name: 'Child',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        createMinimalLayer({
          id: 'child-solid',
          orderIndex: 0,
          name: 'child-solid',
          type: 'solid',
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 200, height: 200 },
          content: { color: [0, 0, 1, 1] },
        }),
      ],
    };
    const entryComp: IRComposition = {
      id: 'entry-comp',
      name: 'Entry',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        {
          id: 'matted-precomp',
          name: 'matted-precomp',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 200, height: 200 },
          transform: {
            position: { type: 'static', value: [200, 200, 0] },
            anchor: { type: 'static', value: [100, 100, 0] },
            scale: { type: 'static', value: [1, 1, 1] },
            rotation: { z: { type: 'static', value: 0 } },
            opacity: { type: 'static', value: 1 },
          },
          content: { compositionId: 'child-comp', clipToBounds: false },
          matte: { sourceLayerId: 'matte-source', mode: IRMatteMode.Alpha },
        },
        createMinimalLayer({
          id: 'matte-source',
          orderIndex: 1,
          name: 'matte-source',
          type: 'solid',
          visible: false,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: { color: [1, 1, 1, 1] },
        }),
      ],
    };
    const irScene = createIRScene(entryComp, []);

    irScene.compositions.push(childComp);
    const result = convertIRSceneToGE(irScene);
    const components = result.scene.components as unknown as Array<Record<string, unknown>>;
    const matteSourceComp = components.find(
      component => (component['trackMatte'] as Record<string, unknown> | undefined)?.['isTrackMatte'] === true,
    );
    const mattedChildComp = components.find(
      component => Array.isArray((component['trackMatte'] as Record<string, unknown> | undefined)?.['references']),
    );

    expect(result.diagnostics.some(d => d.code === 'GE_MATTE_COMPONENT_UNSUPPORTED')).toBe(false);
    expect(result.scene.compositions).toHaveLength(1);
    expect(matteSourceComp).toBeDefined();
    expect(mattedChildComp?.['trackMatte']).toEqual({
      references: [{ source: { id: matteSourceComp?.['id'] } }],
    });
  });

  it('disambiguates colliding custom font URLs sharing a family and round-trips italic text fontOffset', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'bold-italic',
        type: 'text',
        localBounds: { x: 0, y: -50, width: 250, height: 67.5 },
        content: {
          text: 'Speed',
          fontAssetId: 'font:inst-bold-italic',
          fontSize: 50,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 50,
          textAlign: 'left',
        },
        transform: {
          position: { type: 'static', value: [400, 100, 0] },
          anchor: { type: 'static', value: [50, -20, 0] },
          scale: { type: 'static', value: [1.5, 1.5, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'regular-italic',
        type: 'text',
        localBounds: { x: 0, y: -50, width: 250, height: 67.5 },
        content: {
          text: 'Fast',
          fontAssetId: 'font:inst-regular-italic',
          fontSize: 50,
          color: [1, 0, 0, 1],
          letterSpacing: 0,
          lineHeight: 50,
          textAlign: 'left',
        },
      }),
    ]);
    const irScene = createTestIRScene(ir, [
      {
        id: 'font:inst-bold-italic',
        type: 'font',
        family: 'Instrument Sans',
        style: 'italic',
        weight: 700,
        source: { kind: 'url', url: 'https://example.com/fonts/inst-bold-italic.ttf' },
      },
      {
        id: 'font:inst-regular-italic',
        type: 'font',
        family: 'Instrument Sans',
        style: 'italic',
        weight: 400,
        source: { kind: 'url', url: 'https://example.com/fonts/inst-regular-italic.ttf' },
      },
    ]);
    const exported = convertIRSceneToGE(irScene).scene;
    const textComponents = (exported.components as unknown as Array<Record<string, unknown>>).filter(
      component => component['dataType'] === DataType.TextComponent,
    );
    const exportedFamilies = new Set(
      textComponents.map(component => (component['options'] as Record<string, unknown>)['fontFamily']),
    );

    expect(exported.fonts).toHaveLength(2);
    expect(exportedFamilies.size).toBe(2);

    const reimported = convertGEToIR(exported as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const boldLayer = reimported.compositions[0].layers.find(layer => layer.name === 'bold-italic');

    expect(boldLayer?.transform?.position).toMatchObject({ type: 'static' });
    if (boldLayer?.transform?.position?.type === 'static') {
      expect(boldLayer.transform.position.value[0]).toBeCloseTo(400, 3);
      expect(boldLayer.transform.position.value[1]).toBeCloseTo(100, 3);
    }
  });

  it('maps diagonal shape linear gradients between IR local pixels and GE UV space across non-square bounds', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'gradient-rect',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              position: { type: 'static', value: [0, 0] },
              width: { type: 'static', value: 200 },
              height: { type: 'static', value: 100 },
              fills: [
                {
                  type: IRPaintType.LinearGradient,
                  gradientStart: { type: 'static', value: [-100, -50] },
                  gradientEnd: { type: 'static', value: [100, 50] },
                  gradientStops: {
                    type: 'static',
                    value: [
                      [0, 1, 0, 0, 1],
                      [1, 0, 0, 1, 1],
                    ],
                  },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const exported = convertIRToGE(ir);
    const shapeComp = (exported.components as unknown as Record<string, unknown>[]).find(
      component => component['dataType'] === DataType.ShapeComponent,
    );
    const fill = (shapeComp?.['fills'] as Array<{
      startPoint?: { x: number; y: number };
      endPoint?: { x: number; y: number };
    }>)?.[0];

    // On a 200x100 box, pixel gradient (-100,-50)->(100,50) maps UV start to (0,1) and
    // anisotropic-corrected UV end to (20/17, 12/17) so pixel-space projection matches at every corner.
    expect(fill?.startPoint?.x).toBeCloseTo(0, 4);
    expect(fill?.startPoint?.y).toBeCloseTo(1, 4);
    expect(fill?.endPoint?.x).toBeCloseTo(20 / 17, 4);
    expect(fill?.endPoint?.y).toBeCloseTo(12 / 17, 4);

    const reimported = convertGEToIR(exported as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const layer = reimported.compositions[0].layers[0];

    expect(layer.type).toBe('shape');
    if (layer.type === 'shape') {
      const grad = layer.content.shapes[0].fills[0];

      expect(grad.type).toBe(IRPaintType.LinearGradient);
      if (
        grad.type === IRPaintType.LinearGradient &&
        grad.gradientStart.type === 'static' &&
        grad.gradientEnd.type === 'static'
      ) {
        expect(grad.gradientStart.value[0]).toBeCloseTo(-100, 2);
        expect(grad.gradientStart.value[1]).toBeCloseTo(-50, 2);
        expect(grad.gradientEnd.value[0]).toBeCloseTo(100, 2);
        expect(grad.gradientEnd.value[1]).toBeCloseTo(50, 2);
      }
    }
  });

  it('expands shape gradient bounds by (1 - strokeAlignment) and centers open paths', () => {
    const rectShape: IRShape = {
      primitiveType: IRShapePrimitiveType.Rectangle,
      position: { type: 'static', value: [0, 0] },
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 50 },
      fills: [],
      strokes: [],
    };
    const openCustomShape: IRShape = {
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [{
          points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
          inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          closed: false,
        }],
      },
      fills: [],
      strokes: [],
    };

    expect(computeShapeLocalPixelBounds(rectShape, 20, 0)).toMatchObject({ width: 140, height: 90 });
    expect(computeShapeLocalPixelBounds(rectShape, 20, 0.5)).toMatchObject({ width: 120, height: 70 });
    expect(computeShapeLocalPixelBounds(rectShape, 20, 1)).toMatchObject({ width: 100, height: 50 });
    expect(computeShapeLocalPixelBounds(openCustomShape, 20, 1)).toMatchObject({
      minX: -10, maxX: 110, minY: -10, maxY: 10,
    });
  });

  it('round-trips animated anisotropic linear gradients including static endPoint with animated startPoint', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'anim-grad',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              position: { type: 'static', value: [0, 0] },
              width: { type: 'static', value: 200 },
              height: { type: 'static', value: 100 },
              fills: [
                {
                  type: IRPaintType.LinearGradient,
                  gradientStart: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: [-100, -50] },
                      { frame: 60, value: [-50, 50] },
                    ],
                  },
                  gradientEnd: { type: 'static', value: [100, 50] },
                  gradientStops: {
                    type: 'static',
                    value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]],
                  },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const exported = convertIRToGE(ir);
    const reimported = convertGEToIR(exported as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const layer = reimported.compositions[0].layers[0];

    expect(layer.type).toBe('shape');
    if (layer.type === 'shape') {
      const fill = layer.content.shapes[0].fills[0];

      expect(fill.type).toBe(IRPaintType.LinearGradient);
      if (fill.type === IRPaintType.LinearGradient) {
        expect(fill.gradientStart.type).toBe('keyframed');
        expect(fill.gradientEnd.type).toBe('keyframed');
        if (fill.gradientEnd.type === 'keyframed') {
          const first = fill.gradientEnd.keyframes[0].value;
          const last = fill.gradientEnd.keyframes[fill.gradientEnd.keyframes.length - 1].value;

          expect(first[0]).toBeCloseTo(100, 1);
          expect(first[1]).toBeCloseTo(50, 1);
          expect(last[0]).toBeCloseTo(100, 1);
          expect(last[1]).toBeCloseTo(50, 1);
        }
      }
    }
  });

  it('inlines matted precomps with clipToBounds via a hidden bounds track matte and fixes omitted anchor & clipped parents', () => {
    const childComp: IRComposition = {
      id: 'child-comp',
      name: 'Child',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        createMinimalLayer({
          id: 'clipped-parent',
          orderIndex: 0,
          name: 'clipped-parent',
          type: 'null',
          time: { inFrame: 0, outFrame: 5 },
          transform: {
            position: { type: 'static', value: [120, 100, 0] },
            anchor: { type: 'static', value: [0, 0, 0] },
            scale: { type: 'static', value: [1, 1, 1] },
            rotation: { z: { type: 'static', value: 0 } },
            opacity: { type: 'static', value: 1 },
          },
        }),
        createMinimalLayer({
          id: 'surviving-child',
          orderIndex: 1,
          name: 'surviving-child',
          type: 'solid',
          parentId: 'clipped-parent',
          time: { inFrame: 10, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 40, height: 40 },
          content: { color: [0, 1, 0, 1] },
        }),
      ],
    };
    const matteSource = createMinimalLayer({
      id: 'matte-src',
      orderIndex: 1,
      name: 'matte-src',
      type: 'solid',
      time: { inFrame: 0, outFrame: 60 },
      localBounds: { x: 0, y: 0, width: 200, height: 200 },
      content: { color: [1, 1, 1, 1] },
    });
    const entryWithoutClip: IRComposition = {
      id: 'entry-comp',
      name: 'Entry',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        {
          id: 'matted-precomp',
          name: 'matted-precomp',
          type: 'precomp',
          visible: true,
          time: { inFrame: 10, outFrame: 60, sourceStartFrame: 10 },
          localBounds: { x: 0, y: 0, width: 200, height: 200 },
          // Omitted anchor must still center referenced composition at position [200, 200].
          transform: { position: { type: 'static', value: [200, 200, 0] } },
          content: { compositionId: 'child-comp', clipToBounds: false },
          matte: { mode: IRMatteMode.Alpha, sourceLayerId: 'matte-src' },
        },
        matteSource,
      ],
    };
    const sceneWithoutClip = createIRScene(entryWithoutClip, []);

    sceneWithoutClip.compositions.push(childComp);
    const inlinedResult = convertIRSceneToGE(sceneWithoutClip);
    const childItem = inlinedResult.scene.items.find(item => item.name === 'surviving-child');
    const parentNullItem = inlinedResult.scene.items.find(item => item.name === 'clipped-parent');
    const containerNullItem = inlinedResult.scene.items.find(item => item.name === 'matted-precomp');

    expect(inlinedResult.scene.compositions).toHaveLength(1);
    expect(parentNullItem).toBeDefined();
    expect(childItem?.parentId).toBe(parentNullItem?.id);
    expect(parentNullItem?.parentId).toBe(containerNullItem?.id);

    // clipToBounds: true inlines into a Null container and adds a hidden bounds rect track matte.
    const entryWithClip = structuredClone(entryWithoutClip);

    (entryWithClip.layers[0] as IRPrecompLayer).content.clipToBounds = true;
    const sceneWithClip = createIRScene(entryWithClip, []);

    sceneWithClip.compositions.push(childComp);
    const clippedResult = convertIRSceneToGE(sceneWithClip);
    const clippedChildItem = clippedResult.scene.items.find(item => item.name === 'surviving-child');
    const clipBoundsItem = clippedResult.scene.items.find(item => item.name === 'matted-precomp_clip_bounds');
    const clippedChildComp = clippedResult.scene.components.find(
      comp => comp.item?.id === clippedChildItem?.id,
    ) as Record<string, unknown> | undefined;
    const clipBoundsComp = clippedResult.scene.components.find(
      comp => comp.item?.id === clipBoundsItem?.id,
    ) as Record<string, unknown> | undefined;
    const matteSourceItem = clippedResult.scene.items.find(item => item.name === 'matte-src');
    const matteSourceComp = clippedResult.scene.components.find(
      comp => comp.item?.id === matteSourceItem?.id,
    ) as Record<string, unknown> | undefined;
    const childMatteRefs = (
      clippedChildComp?.['trackMatte'] as { references?: Array<{ source?: { id?: string } }> } | undefined
    )?.references ?? [];

    expect(clippedResult.scene.compositions).toHaveLength(1);
    expect(clipBoundsItem?.parentId).toBe(
      clippedResult.scene.items.find(item => item.name === 'matted-precomp')?.id,
    );
    expect(clipBoundsComp?.['dataType']).toBe(DataType.ShapeComponent);
    expect(clipBoundsComp?.['enabled']).toBeUndefined();
    expect(clipBoundsComp?.['trackMatte']).toEqual({ isTrackMatte: true });
    expect(childMatteRefs.map(ref => ref.source?.id)).toEqual([matteSourceComp?.['id'], clipBoundsComp?.['id']]);
  });

  it('falls back to default alpha blending for IRBlendMode.SoftLight instead of GE WEAK_LIGHT', () => {
    const ir = createIRScene(createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'soft-light-shape',
        type: 'shape',
        blendMode: IRBlendMode.SoftLight,
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Ellipse,
            position: { type: 'static', value: [0, 0] },
            xRadius: { type: 'static', value: 40 },
            yRadius: { type: 'static', value: 40 },
            fills: [{
              type: IRPaintType.Solid,
              color: { type: 'static', value: [0.64, 0.77, 0.93, 1] },
              opacity: { type: 'static', value: 1 },
            }],
            strokes: [],
          }],
        },
      }),
    ]), []);
    const generatedResult = convertIRSceneToGE(ir);
    const shapeComp = generatedResult.scene.components.find(
      comp => comp.dataType === DataType.ShapeComponent,
    ) as Record<string, unknown> | undefined;

    expect((shapeComp?.['renderer'] as Record<string, unknown> | undefined)?.['blending']).toBeUndefined();
    expect(generatedResult.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'GE_BLEND_MODE_UNSUPPORTED',
        severity: 'warning',
        action: 'approximated',
        feature: 'blend-mode',
      }),
    ]));
  });

  it('prevents colliding font disambiguation from shadowing non-colliding fonts and uses safe family names', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 't1',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 100, height: 40 },
        content: {
          text: 'A',
          fontAssetId: 'font:foo-bold',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'left',
        },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 't2',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 100, height: 40 },
        content: {
          text: 'B',
          fontAssetId: 'font:foo-regular',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'left',
        },
      }),
      createMinimalLayer({
        orderIndex: 2,
        name: 't3',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 100, height: 40 },
        content: {
          text: 'C',
          fontAssetId: 'font:literal-match',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 24,
          textAlign: 'left',
        },
      }),
    ]);
    const exported = convertIRSceneToGE(createTestIRScene(ir, [
      {
        id: 'font:foo-bold',
        type: 'font',
        family: 'Foo',
        style: 'italic',
        weight: 700,
        source: { kind: 'url', url: 'https://example.com/foo-bold.ttf' },
      },
      {
        id: 'font:foo-regular',
        type: 'font',
        family: 'Foo',
        style: 'normal',
        weight: 400,
        source: { kind: 'url', url: 'https://example.com/foo-reg.ttf' },
      },
      {
        id: 'font:literal-match',
        type: 'font',
        family: 'Foo-700-italic',
        style: 'normal',
        weight: 400,
        source: { kind: 'url', url: 'https://example.com/literal.ttf' },
      },
    ])).scene;

    const exportedFonts = (exported.fonts ?? []) as Array<{ fontFamily?: string; fontURL?: string }>;

    expect(exportedFonts).toHaveLength(3);
    expect(exportedFonts.map(f => f.fontURL)).toEqual([
      'https://example.com/foo-bold.ttf',
      'https://example.com/foo-reg.ttf',
      'https://example.com/literal.ttf',
    ]);
    for (const font of exportedFonts) {
      expect(font.fontFamily).toMatch(/^[^\d.][\w-]*$/);
    }
  });

  it('bridges 2-vertex curved cutouts, 4-level nested holes, and multi-epoch shape opacity', () => {
    const circle2 = (r: number, reverse = false) => {
      const k = r * 1.3333;

      return reverse
        ? {
            points: [{ x: 0, y: -r }, { x: 0, y: r }],
            inTangents: [{ x: -k, y: 0 }, { x: k, y: 0 }],
            outTangents: [{ x: k, y: 0 }, { x: -k, y: 0 }],
            closed: true,
          }
        : {
            points: [{ x: 0, y: -r }, { x: 0, y: r }],
            inTangents: [{ x: k, y: 0 }, { x: -k, y: 0 }],
            outTangents: [{ x: -k, y: 0 }, { x: k, y: 0 }],
            closed: true,
          };
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'nested-rings',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              fillRule: IRFillRule.EvenOdd,
              customPaths: {
                type: 'static',
                value: [circle2(100), circle2(70, true), circle2(40), circle2(15, true)],
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'multi-epoch-fade',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        transform: {
          position: { type: 'static', value: [100, 100, 0] },
          anchor: { type: 'static', value: [0, 0, 0] },
          scale: { type: 'static', value: [1, 1, 1] },
          rotation: { z: { type: 'static', value: 0 } },
          opacity: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: 0.2 },
              { frame: 30, value: 0.8 },
              { frame: 60, value: 0.8 },
            ],
          },
        },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [circle2(40)], hold: true },
                  {
                    frame: 30,
                    value: [{
                      points: [{ x: 0, y: -40 }, { x: 40, y: 40 }, { x: -40, y: 40 }],
                      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                      closed: true,
                    }],
                  },
                ],
              },
              fills: [
                {
                  type: IRPaintType.LinearGradient,
                  gradientStart: { type: 'static', value: [-40, 0] },
                  gradientEnd: { type: 'static', value: [40, 0] },
                  gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
                },
              ],
              strokes: [],
            },
          ],
        },
      }),
    ]);
    const scene = convertIRToGE(ir);
    const comps = scene.components as unknown as Array<Record<string, unknown>>;
    const items = scene.items;
    const ringsItem = items.find(item => item.name === 'nested-rings');
    const ringsComp = comps.find(comp => (comp['item'] as { id?: string })?.id === ringsItem?.id);

    // 4 nested contours (outer -> hole -> island -> innerHole) bridge into 2 contours (outer+hole, island+innerHole).
    expect((ringsComp?.['shapes'] as unknown[])?.length).toBe(2);

    const epochItems = items
      .filter(item => item.name.startsWith('multi-epoch-fade'))
      .sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0));

    expect(epochItems).toHaveLength(2);
    const secondEpochComp = comps.find(comp => (comp['item'] as { id?: string })?.id === epochItems[1].id);
    const secondStops = (
      (secondEpochComp?.['fills'] as Array<{ gradientStops: [number, number[][]] }>)?.[0]?.gradientStops?.[1]
    );

    // Second epoch starts at frame 30 where layer opacity is 0.8 (not frame 0's 0.2).
    expect(secondStops?.[0]?.[4]).toBeCloseTo(0.8, 3);
  });

  it('handles inherited precomp endBehavior, external children, stretch/matte clipping, and deep far plane', () => {
    const matteSource = createMinimalLayer({
      id: 'matte-src',
      orderIndex: 9,
      name: 'matte-src',
      type: 'solid',
      time: { inFrame: 0, outFrame: 60 },
      localBounds: { x: 0, y: 0, width: 200, height: 200 },
      content: { color: [1, 1, 1, 1] },
    });

    // 1. Inherited `referenced.endBehavior = Loop` (with omitted `content.endBehavior`) must NOT be inlined.
    const loopingSubcomp: IRComposition = {
      id: 'loop-sub',
      name: 'LoopSub',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Loop,
      layers: [createMinimalLayer({
        id: 'loop-child',
        orderIndex: 0,
        name: 'loop-child',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: { color: [1, 0, 0, 1] },
      })],
    };
    const loopEntry: IRComposition = {
      id: 'loop-entry',
      name: 'LoopEntry',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        {
          id: 'loop-precomp',
          name: 'loop-precomp',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          content: { compositionId: 'loop-sub', clipToBounds: false },
          matte: { mode: IRMatteMode.Alpha, sourceLayerId: 'matte-src' },
        },
        matteSource,
      ],
    };
    const loopScene = createIRScene(loopEntry, []);

    loopScene.compositions.push(loopingSubcomp);
    expect(convertIRSceneToGE(loopScene).scene.compositions).toHaveLength(2);

    // 2. Omitted precomp anchor keeps external sibling child anchored at `[0, 0, 0]`, handles clipped internal
    //    matte sources & nested `stretch`, and expands `camera.far` for deep-Z inlined layers.
    const nestedLeaf: IRComposition = {
      id: 'nested-leaf',
      name: 'NestedLeaf',
      width: 100,
      height: 100,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Loop,
      layers: [createMinimalLayer({
        id: 'leaf-solid',
        orderIndex: 0,
        name: 'leaf-solid',
        type: 'solid',
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: { color: [0, 1, 1, 1] },
      })],
    };
    const richSubcomp: IRComposition = {
      id: 'rich-sub',
      name: 'RichSub',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        createMinimalLayer({
          id: 'dead-matte-src',
          orderIndex: 0,
          name: 'dead-matte-src',
          type: 'solid',
          time: { inFrame: 0, outFrame: 5 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: { color: [1, 1, 1, 1] },
        }),
        {
          ...createMinimalLayer({
            id: 'masked-by-dead',
            orderIndex: 1,
            name: 'masked-by-dead',
            type: 'solid',
            time: { inFrame: 10, outFrame: 60 },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            content: { color: [1, 0, 0, 1] },
          }),
          matte: { mode: IRMatteMode.Alpha, sourceLayerId: 'dead-matte-src' },
        },
        {
          ...createMinimalLayer({
            id: 'inv-masked-by-dead',
            orderIndex: 2,
            name: 'inv-masked-by-dead',
            type: 'solid',
            time: { inFrame: 10, outFrame: 60 },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [100, 100, 3000] } },
            content: { color: [0, 1, 0, 1] },
          }),
          matte: { mode: IRMatteMode.Alpha, sourceLayerId: 'dead-matte-src', inverted: true },
        },
        {
          id: 'stretched-nested',
          name: 'stretched-nested',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 60, stretch: 2 },
          content: { compositionId: 'nested-leaf', clipToBounds: false },
        },
      ],
    };
    const richEntry: IRComposition = {
      id: 'rich-entry',
      name: 'RichEntry',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        {
          id: 'rich-precomp',
          name: 'rich-precomp',
          type: 'precomp',
          visible: true,
          time: { inFrame: 10, outFrame: 60, sourceStartFrame: 10 },
          localBounds: { x: 0, y: 0, width: 200, height: 200 },
          transform: { position: { type: 'static', value: [200, 200, 0] } },
          content: { compositionId: 'rich-sub', clipToBounds: false },
          matte: { mode: IRMatteMode.Alpha, sourceLayerId: 'matte-src' },
        },
        {
          ...createMinimalLayer({
            id: 'external-child',
            orderIndex: 8,
            name: 'external-child',
            type: 'null',
            parentId: 'rich-precomp',
            time: { inFrame: 10, outFrame: 60 },
          }),
          transform: { position: { type: 'static', value: [30, 0, 0] } },
        },
        matteSource,
      ],
    };
    const richScene = createIRScene(richEntry, []);

    richScene.compositions.push(richSubcomp, nestedLeaf);
    const richResult = convertIRSceneToGE(richScene);
    const ratio = get2dTo3dRatio(400, 400);
    const externalItem = richResult.scene.items.find(item => item.name === 'external-child');

    // External child sits at +30px from precomp's `[0, 0, 0]`, NOT shifted by `-100px` from precomp center.
    expect(externalItem?.transform?.position.x).toBeCloseTo(30 * ratio, 5);
    expect(externalItem?.transform?.position.y).toBeCloseTo(0, 5);
    // Target of clipped-out non-inverted matte is dropped; target of clipped-out inverted matte survives unmasked.
    expect(richResult.scene.items.find(item => item.name === 'masked-by-dead')).toBeUndefined();
    expect(richResult.scene.items.find(item => item.name === 'inv-masked-by-dead')).toBeDefined();
    // Deep-Z layer inlined from matted precomp expands root camera far plane past default 40.
    expect(richResult.scene.compositions[0].camera.far).toBeGreaterThan(40);
    // Nested `stretch: 2` trimmed by 10 frames shifts `nested-leaf` variant inPoint by `10 / 2 = 5` frames (`5/30`s).
    const nestedComp = richResult.scene.compositions.find(comp => comp.id !== 'rich-entry');

    expect(nestedComp?.startTime).toBeCloseTo(5 / 30, 4);
  });

  it('preserves linear gradient iso-lines under anisotropic transform, nonzero winding, and italic split text', () => {
    const sq = (half: number, ccw: boolean) => {
      const pts = ccw
        ? [{ x: -half, y: -half }, { x: half, y: -half }, { x: half, y: half }, { x: -half, y: half }]
        : [{ x: -half, y: -half }, { x: -half, y: half }, { x: half, y: half }, { x: half, y: -half }];

      return {
        points: pts,
        inTangents: pts.map(() => ({ x: 0, y: 0 })),
        outTangents: pts.map(() => ({ x: 0, y: 0 })),
        closed: true,
      };
    };
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'aniso-grad-and-nonzero',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              position: { type: 'static', value: [0, 0] },
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              fills: [{
                type: IRPaintType.LinearGradient,
                gradientStart: { type: 'static', value: [0, 0] },
                gradientEnd: { type: 'static', value: [10, 10] },
                gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
                gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
              }],
              strokes: [],
            },
            {
              // 3 concentric `(+, +, -)` contours under `nonzero` stay completely solid (1 contour, no false hole).
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              fillRule: IRFillRule.NonZero,
              customPaths: { type: 'static', value: [sq(50, true), sq(35, true), sq(20, false)] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
          ],
        },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'rotated-italic-text',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 50 },
        content: {
          text: 'Slant',
          fontAssetId: 'font:italic-sans',
          fontSize: 40,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 60,
          textAlign: 'left',
        },
        transform: {
          position: { type: 'static', value: [300, 250, 0] },
          anchor: { type: 'static', value: [25, 10, 0] },
          rotation: { z: { type: 'static', value: 30 } },
        },
      }),
    ]);
    const scene = createTestIRScene(ir, [{
      id: 'font:italic-sans',
      type: 'font',
      family: 'Italic Sans',
      style: 'italic',
      weight: 400,
      source: { kind: 'url', url: 'https://example.com/italic.ttf' },
    }]);
    const exported = convertIRSceneToGE(scene).scene;
    const shapeComps = (exported.components as unknown as Array<Record<string, unknown>>).filter(
      comp => comp['dataType'] === DataType.ShapeComponent,
    );
    const rectComp = shapeComps.find(comp => !Array.isArray(comp['shapes']))!;
    const customComp = shapeComps.find(comp => Array.isArray(comp['shapes']))!;
    const fill0 = (rectComp['fills'] as Array<{
      startPoint: { x: number; y: number };
      endPoint: { x: number; y: number };
    }>)?.[0];
    // At pixel `(20, -10)` on the `tau = 0` iso-line (`u = 0.7, v = 0.6`), UV projection onto `end - start` must be 0.
    const du = fill0.endPoint.x - fill0.startPoint.x;
    const dv = fill0.endPoint.y - fill0.startPoint.y;
    const tauAtIsoPoint = ((0.7 - fill0.startPoint.x) * du + (0.6 - fill0.startPoint.y) * dv) / (du * du + dv * dv);

    expect(tauAtIsoPoint).toBeCloseTo(0, 5);
    expect(customComp['shapes']).toHaveLength(1);
    expect(((customComp['shapes'] as Array<{ indexes: unknown[] }>)[0]).indexes).toHaveLength(4);

    // Split rotated italic text round-trips its off-center anchor without italic overhang or lineHeight drift.
    const reimported = convertGEToIR(exported as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const textLayer = reimported.compositions[0].layers.find(l => l.name === 'rotated-italic-text');

    expect(textLayer?.transform?.anchor?.value[0]).toBeCloseTo(25, 3);
    expect(textLayer?.transform?.anchor?.value[1]).toBeCloseTo(10, 3);
  });

  it('keeps partially overlapping same-winding nonzero contours and couples animated non-similarity linear gradients on squares', () => {
    const rectPath = (x0: number, y0: number, x1: number, y1: number) => ({
      closed: true,
      points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    });
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'overlap-and-square-gradient',
        type: 'shape',
        content: {
          shapes: [
            {
              // Smaller contour protrudes past the larger contour's right edge -> must NOT be omitted as nested.
              primitiveType: IRShapePrimitiveType.Custom,
              position: { type: 'static', value: [0, 0] },
              fillRule: IRFillRule.NonZero,
              customPaths: { type: 'static', value: [rectPath(-50, -50, 50, 50), rectPath(-10, -20, 70, 20)] },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
              strokes: [],
            },
            {
              // Square 100x100 with non-uniform scale gradientTransform [2, 0, 0, 1, 0, 0] and animated gradientStart.
              primitiveType: IRShapePrimitiveType.Rectangle,
              position: { type: 'static', value: [0, 0] },
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              fills: [{
                type: IRPaintType.LinearGradient,
                gradientStart: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: [0, 0] },
                    { frame: 30, value: [10, 0] },
                  ],
                },
                gradientEnd: { type: 'static', value: [25, 25] },
                gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
                gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
              }],
              strokes: [],
            },
          ],
        },
      }),
    ]);

    const exported = convertIRSceneToGE(createTestIRScene(ir)).scene;
    const shapeComps = (exported.components as unknown as Array<Record<string, unknown>>).filter(
      comp => comp['dataType'] === DataType.ShapeComponent,
    );
    const customComp = shapeComps.find(comp => Array.isArray(comp['shapes']))!;
    const miscs = (exported.miscs ?? []) as unknown as Array<Record<string, unknown>>;

    // Both overlapping contours remain in `shapes` (none falsely omitted).
    expect(customComp['shapes']).toHaveLength(2);
    // Coupled covariant endPoint track is emitted even though width === height and only gradientStart is animated.
    expect(miscs.some(m => m['path'] === 'fills.0.startPoint')).toBe(true);
    expect(miscs.some(m => m['path'] === 'fills.0.endPoint')).toBe(true);
  });

  it('prunes chained time-clipped mattes, warns on inlined animated opacity, and merges split auto-width text on round-trip', () => {
    const childComp = createMinimalIR([
      createMinimalLayer({
        id: 'c-clipped-source',
        orderIndex: 0,
        name: 'c-clipped-source',
        type: 'solid',
        time: { inFrame: 40, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 40, height: 40 },
        content: { color: [1, 1, 1, 1] },
      }),
      createMinimalLayer({
        id: 'b-mid-matte',
        orderIndex: 1,
        name: 'b-mid-matte',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 40, height: 40 },
        content: { color: [1, 1, 1, 1] },
        matte: { sourceLayerId: 'c-clipped-source', mode: IRMatteMode.Alpha },
      }),
      createMinimalLayer({
        id: 'a-chained-target',
        orderIndex: 2,
        name: 'a-chained-target',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 40, height: 40 },
        content: { color: [1, 0, 0, 1] },
        matte: { sourceLayerId: 'b-mid-matte', mode: IRMatteMode.Alpha },
      }),
      createMinimalLayer({
        id: 'visible-animated-child',
        orderIndex: 3,
        name: 'visible-animated-child',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 40, height: 40 },
        content: { color: [0, 1, 0, 1] },
        transform: {
          opacity: {
            type: 'keyframed',
            keyframes: [{ frame: 0, value: 0.2 }, { frame: 30, value: 1 }],
          },
        },
      }),
    ]);

    childComp.id = 'chained-matte-child';
    childComp.endBehavior = IREndBehavior.Destroy;

    const entryComp = createMinimalIR([
      createMinimalLayer({
        id: 'outer-matte-src',
        orderIndex: 0,
        name: 'outer-matte-src',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        visible: false,
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: { color: [1, 1, 1, 1] },
      }),
      {
        id: 'matted-precomp-layer',
        name: 'matted-precomp-layer',
        type: 'precomp',
        visible: true,
        time: { inFrame: 0, outFrame: 30 },
        content: { compositionId: 'chained-matte-child', clipToBounds: false },
        matte: { sourceLayerId: 'outer-matte-src', mode: IRMatteMode.Alpha },
        transform: {
          position: { type: 'static', value: [360, 640, 0] },
          opacity: {
            type: 'keyframed',
            keyframes: [{ frame: 0, value: 1 }, { frame: 30, value: 0.5 }],
          },
        },
      },
      createMinimalLayer({
        id: 'auto-width-rotated-text',
        orderIndex: 2,
        name: 'auto-width-rotated-text',
        type: 'text',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 160, height: 40 },
        content: {
          text: 'AutoWidth',
          fontAssetId: 'font:auto-sans',
          fontSize: 32,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 40,
          textAlign: 'left',
          sizeMode: 'auto-width',
        },
        transform: {
          position: { type: 'static', value: [250, 200, 0] },
          anchor: { type: 'static', value: [20, 10, 0] },
          rotation: { z: { type: 'static', value: 25 } },
        },
      }),
    ]);
    const scene = createIRScene(entryComp, [{
      id: 'font:auto-sans',
      type: 'font',
      family: 'Auto Sans',
      style: 'normal',
      weight: 400,
      source: { kind: 'system' },
    }]);

    scene.compositions.push(childComp);
    const result = convertIRSceneToGE(scene);

    expect(result.scene.items.some(item => item.name === 'a-chained-target')).toBe(false);
    expect(result.scene.items.some(item => item.name === 'b-mid-matte')).toBe(false);
    expect(result.diagnostics.some(d => d.code === 'GE_MATTE_COMPONENT_UNSUPPORTED')).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PRECOMP_OPACITY_APPROXIMATED',
    }));

    const reimported = convertGEToIR(result.scene as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const mergedTextLayers = reimported.compositions[0].layers.filter(l => l.name === 'auto-width-rotated-text');

    expect(mergedTextLayers).toHaveLength(1);
    expect(mergedTextLayers[0].type).toBe('text');
  });

  it('bridges thin curved rings, preserves NonZero overlapping crossbars, avoids concave notch deletion, and splits fill+stroke cutouts', () => {
    const circle2 = (radius: number, ccw: boolean) => {
      const k = (4 / 3) * radius;

      return ccw
        ? {
            closed: true,
            points: [{ x: 0, y: -radius }, { x: 0, y: radius }],
            inTangents: [{ x: -k, y: 0 }, { x: k, y: 0 }],
            outTangents: [{ x: k, y: 0 }, { x: -k, y: 0 }],
          }
        : {
            closed: true,
            points: [{ x: 0, y: -radius }, { x: 0, y: radius }],
            inTangents: [{ x: k, y: 0 }, { x: -k, y: 0 }],
            outTangents: [{ x: -k, y: 0 }, { x: k, y: 0 }],
          };
    };
    const rectPath = (x0: number, y0: number, x1: number, y1: number, ccw: boolean) => ({
      closed: true,
      points: ccw
        ? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
        : [{ x: x0, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }, { x: x1, y: y0 }],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    });

    // 1. Thin 2-vertex curved ring (`R=100` + `R=95`) must bridge into 1 contour.
    const thinRingScene = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'thin-ring',
        orderIndex: 0,
        name: 'thin-ring',
        type: 'shape',
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            fillRule: IRFillRule.EvenOdd,
            customPaths: { type: 'static', value: [circle2(100, true), circle2(95, true)] },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
            strokes: [],
          }],
        },
      }),
    ]), []);
    const thinRingComp = convertIRSceneToGE(thinRingScene).scene.components.find(
      c => c.dataType === DataType.ShapeComponent,
    ) as unknown as { shapes?: unknown[] };

    expect(thinRingComp.shapes).toHaveLength(1);

    // 2. NonZero ring + overlapping crossbar (`Θ`) must keep crossbar (`shapes.length === 2`), not drop it.
    const thetaScene = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'theta',
        orderIndex: 0,
        name: 'theta',
        type: 'shape',
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            fillRule: IRFillRule.NonZero,
            customPaths: {
              type: 'static',
              value: [circle2(100, true), circle2(80, false), rectPath(-90, -10, 90, 10, true)],
            },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [0, 1, 0, 1] } }],
            strokes: [],
          }],
        },
      }),
    ]), []);
    const thetaComp = convertIRSceneToGE(thetaScene).scene.components.find(
      c => c.dataType === DataType.ShapeComponent,
    ) as unknown as { shapes?: unknown[] };

    expect(thetaComp.shapes).toHaveLength(2);

    // 3. Concave notched outer + protruding rect under NonZero must keep both contours.
    const notchOuter = {
      closed: true,
      points: [
        { x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 50 }, { x: 25, y: 65 }, { x: 35, y: 50 },
        { x: 35, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
      ],
      inTangents: Array.from({ length: 9 }, () => ({ x: 0, y: 0 })),
      outTangents: Array.from({ length: 9 }, () => ({ x: 0, y: 0 })),
    };
    const notchScene = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'notched',
        orderIndex: 0,
        name: 'notched',
        type: 'shape',
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            fillRule: IRFillRule.NonZero,
            customPaths: { type: 'static', value: [notchOuter, rectPath(5, 50, 95, 95, true)] },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [0, 0, 1, 1] } }],
            strokes: [],
          }],
        },
      }),
    ]), []);
    const notchComp = convertIRSceneToGE(notchScene).scene.components.find(
      c => c.dataType === DataType.ShapeComponent,
    ) as unknown as { shapes?: unknown[] };

    expect(notchComp.shapes).toHaveLength(2);

    // 4. Coincident outer squares + inner hole: NonZero keeps 1 solid outer; EvenOdd cancels coincident pair & keeps inner.
    const makeCoincident = (fillRule: IRFillRule) => createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'coincident',
        orderIndex: 0,
        name: 'coincident',
        type: 'shape',
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            fillRule,
            customPaths: {
              type: 'static',
              value: [rectPath(-50, -50, 50, 50, true), rectPath(-50, -50, 50, 50, true), rectPath(-20, -20, 20, 20, false)],
            },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 0, 1] } }],
            strokes: [],
          }],
        },
      }),
    ]), []);
    const nzCoincComp = convertIRSceneToGE(makeCoincident(IRFillRule.NonZero)).scene.components.find(
      c => c.dataType === DataType.ShapeComponent,
    ) as unknown as { points?: unknown[]; shapes?: unknown[] };
    const eoCoincComp = convertIRSceneToGE(makeCoincident(IRFillRule.EvenOdd)).scene.components.find(
      c => c.dataType === DataType.ShapeComponent,
    ) as unknown as { points?: unknown[]; shapes?: unknown[] };

    expect(nzCoincComp.shapes).toHaveLength(1);
    expect(nzCoincComp.points).toHaveLength(4);
    expect(eoCoincComp.shapes).toHaveLength(1);
    expect(eoCoincComp.points).toHaveLength(4);

    // 5. Fill + stroke compound cutout splits into fill-only bridged component + unbridged stroke component.
    const fillStrokeScene = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'fill-and-stroke-cutout',
        orderIndex: 0,
        name: 'fill-and-stroke-cutout',
        type: 'shape',
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            fillRule: IRFillRule.EvenOdd,
            customPaths: {
              type: 'static',
              value: [rectPath(-50, -50, 50, 50, true), rectPath(-20, -20, 20, 20, true)],
            },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
            strokes: [{
              paint: { type: IRPaintType.Solid, color: { type: 'static', value: [0, 0, 0, 1] } },
              width: { type: 'static', value: 4 },
              cap: 'round',
              join: 'round',
            }],
          }],
        },
      }),
    ]), []);
    const fillStrokeGE = convertIRSceneToGE(fillStrokeScene).scene;
    const compByItemId = new Map(
      (fillStrokeGE.components as unknown as Array<Record<string, unknown>>).map(c => [
        (c['item'] as { id?: string } | undefined)?.id,
        c as { fills?: unknown[]; strokes?: unknown[]; shapes?: unknown[] },
      ]),
    );
    const orderedComps = fillStrokeGE.items.map(item => compByItemId.get(item.id)!);

    // Painter order in `scene.items`: fill-only bridged component first (bottom), unbridged stroke component second (top).
    expect(orderedComps).toHaveLength(2);
    expect(orderedComps[0].fills).toHaveLength(1);
    expect(orderedComps[0].strokes).toHaveLength(0);
    expect(orderedComps[0].shapes).toHaveLength(1);
    expect(orderedComps[1].fills).toHaveLength(0);
    expect(orderedComps[1].strokes).toHaveLength(1);
    expect(orderedComps[1].shapes).toHaveLength(2);
  });

  it('preserves internal matte alpha, clips visible internal matte sources, avoids ID collisions, and handles child Loop/Continue', () => {
    // 1. Precomp opacity=0.5 with hidden Alpha matte source + visible Alpha matte source + colliding layer ID.
    const subComp: IRComposition = {
      id: 'sub-matte',
      name: 'SubMatte',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [
        createMinimalLayer({
          id: 'hidden-src',
          orderIndex: 0,
          name: 'hidden-src',
          type: 'solid',
          visible: false,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: { color: [1, 1, 1, 1] },
        }),
        {
          ...createMinimalLayer({
            id: 'target-hidden',
            orderIndex: 1,
            name: 'target-hidden',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            content: { color: [1, 0, 0, 1] },
          }),
          matte: { sourceLayerId: 'hidden-src', mode: IRMatteMode.Alpha },
        },
        createMinimalLayer({
          id: 'visible-src',
          orderIndex: 2,
          name: 'visible-src',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 80, height: 80 },
          content: { color: [0, 1, 0, 1] },
        }),
        {
          ...createMinimalLayer({
            id: 'target-visible',
            orderIndex: 3,
            name: 'target-visible',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            localBounds: { x: 0, y: 0, width: 80, height: 80 },
            content: { color: [0, 0, 1, 1] },
          }),
          matte: { sourceLayerId: 'visible-src', mode: IRMatteMode.Alpha },
        },
      ],
    };
    const entryComp: IRComposition = {
      id: 'entry-matte',
      name: 'EntryMatte',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [
        // Pre-existing layer whose ID collides with `matted::hidden-src`.
        createMinimalLayer({
          id: 'matted::hidden-src',
          orderIndex: 0,
          name: 'colliding-sibling',
          type: 'solid',
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 20, height: 20 },
          content: { color: [0.5, 0.5, 0.5, 1] },
        }),
        {
          id: 'matted',
          name: 'matted',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { compositionId: 'sub-matte', clipToBounds: true },
          matte: { sourceLayerId: 'outer-src', mode: IRMatteMode.Alpha },
          transform: { opacity: { type: 'static', value: 0.5 } },
        },
        createMinimalLayer({
          id: 'outer-src',
          orderIndex: 2,
          name: 'outer-src',
          type: 'solid',
          visible: false,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 300, height: 300 },
          content: { color: [1, 1, 1, 1] },
        }),
      ],
    };
    const scene = createIRScene(entryComp, []);

    scene.compositions.push(subComp);
    const result = convertIRSceneToGE(scene);
    const itemById = new Map(result.scene.items.map(item => [item.id, item]));
    const compsByName = (name: string) =>
      (result.scene.components as unknown as Array<Record<string, unknown>>).filter(comp => {
        const itemRef = comp['item'] as { id?: string } | undefined;

        return itemRef?.id != null && itemById.get(itemRef.id)?.name === name;
      });

    // Hidden internal matte source must keep opacity 1 (NOT multiplied by precomp opacity 0.5).
    const reimportedMatte = convertGEToIR(result.scene as unknown as Record<string, unknown>, { frameRate: 30 }).scene;
    const reimportedLayers = reimportedMatte.compositions[0].layers;
    const readLayerOpacity = (layer: IRLayer | undefined): number =>
      layer?.transform?.opacity?.type === 'static' ? layer.transform.opacity.value : 1;

    expect(readLayerOpacity(reimportedLayers.find(l => l.name === 'hidden-src'))).toBeCloseTo(1, 4);
    expect(readLayerOpacity(reimportedLayers.find(l => l.name === 'target-hidden'))).toBeCloseTo(0.5, 4);

    // Visible internal matte source splits into 1 hidden matte-source copy (opacity 1) + 1 visible copy (opacity 0.5 + outer/clip mattes).
    const visibleSrcComps = compsByName('visible-src');

    expect(visibleSrcComps).toHaveLength(2);
    const matteSourceCopy = visibleSrcComps.find(c => (c['trackMatte'] as Record<string, unknown> | undefined)?.['isTrackMatte'] === true);
    const visibleRenderCopy = visibleSrcComps.find(c => Array.isArray((c['trackMatte'] as Record<string, unknown> | undefined)?.['references']));

    expect(matteSourceCopy).toBeDefined();
    expect((matteSourceCopy?.['trackMatte'] as Record<string, unknown>)['sourceVisible']).toBeUndefined();
    expect(visibleRenderCopy).toBeDefined();
    expect((visibleRenderCopy?.['trackMatte'] as { references: unknown[] }).references).toHaveLength(2);

    const visibleSrcLayers = reimportedLayers.filter(l => l.name === 'visible-src');
    const reimportedHiddenCopy = visibleSrcLayers.find(l => !l.visible);
    const reimportedVisibleCopy = visibleSrcLayers.find(l => l.visible);

    expect(readLayerOpacity(reimportedHiddenCopy)).toBeCloseTo(1, 4);
    expect(readLayerOpacity(reimportedVisibleCopy)).toBeCloseTo(0.5, 4);

    // Colliding sibling survives intact, and `itemLayerIds` never exposes synthetic `::` helper IDs.
    expect(compsByName('colliding-sibling')).toHaveLength(1);
    expect(Object.values(result.itemLayerIds).some(id => id.includes('__clip-bounds__'))).toBe(false);

    // 2. Child with `endBehavior: Loop` or `Continue` rejects inlining.
    for (const childEndBehavior of [IREndBehavior.Loop, IREndBehavior.Continue] as const) {
      const sub: IRComposition = {
        id: `sub-${childEndBehavior}`,
        name: 'SubEnd',
        width: 100,
        height: 100,
        frameRate: 30,
        inPoint: 0,
        outPoint: 30,
        endBehavior: IREndBehavior.Destroy,
        layers: [createMinimalLayer({
          id: 'child',
          orderIndex: 0,
          name: 'child',
          type: 'solid',
          endBehavior: childEndBehavior,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 50, height: 50 },
          content: { color: [1, 0, 0, 1] },
        })],
      };
      const entry: IRComposition = {
        id: `entry-${childEndBehavior}`,
        name: 'EntryEnd',
        width: 200,
        height: 200,
        frameRate: 30,
        inPoint: 0,
        outPoint: 60,
        endBehavior: IREndBehavior.Destroy,
        layers: [
          {
            id: 'p',
            name: 'p',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { compositionId: sub.id, clipToBounds: false },
            matte: { sourceLayerId: 'm', mode: IRMatteMode.Alpha },
          },
          createMinimalLayer({
            id: 'm',
            orderIndex: 1,
            name: 'm',
            type: 'solid',
            visible: false,
            time: { inFrame: 0, outFrame: 60 },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            content: { color: [1, 1, 1, 1] },
          }),
        ],
      };
      const s = createIRScene(entry, []);

      s.compositions.push(sub);
      expect(convertIRSceneToGE(s).scene.compositions).toHaveLength(2);
    }

    // 3. `preserve3D` wrapping a subcomp with an inlined 3D matted precomp detects 3D on the expanded comp.
    const leaf3D: IRComposition = {
      id: 'leaf-3d',
      name: 'Leaf3D',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [createMinimalLayer({
        id: 'z-layer',
        orderIndex: 0,
        name: 'z-layer',
        type: 'solid',
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 50, height: 50 },
        transform: { position: { type: 'static', value: [100, 100, 50] } },
        content: { color: [1, 0, 0, 1] },
      })],
    };
    const midComp: IRComposition = {
      id: 'mid-comp',
      name: 'MidComp',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [
        {
          id: 'inner-matted',
          name: 'inner-matted',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { compositionId: 'leaf-3d', clipToBounds: false },
          matte: { sourceLayerId: 'mid-matte', mode: IRMatteMode.Alpha },
        },
        createMinimalLayer({
          id: 'mid-matte',
          orderIndex: 1,
          name: 'mid-matte',
          type: 'solid',
          visible: false,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 200, height: 200 },
          content: { color: [1, 1, 1, 1] },
        }),
      ],
    };
    const root3D: IRComposition = {
      id: 'root-3d',
      name: 'Root3D',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [{
        id: 'outer-3d-precomp',
        name: 'outer-3d-precomp',
        type: 'precomp',
        visible: true,
        time: { inFrame: 0, outFrame: 30 },
        content: { compositionId: 'mid-comp', preserve3D: true, clipToBounds: false },
      }],
    };
    const scene3D = createIRScene(root3D, []);

    scene3D.compositions.push(midComp, leaf3D);
    const res3D = convertIRSceneToGE(scene3D);
    const outerItem = res3D.scene.items.find(item => item.name === 'outer-3d-precomp');
    const expectedScale = get2dTo3dRatio(400, 400) / get2dTo3dRatio(200, 200);

    expect(outerItem?.transform?.scale?.z).toBeCloseTo(expectedScale, 4);
  });

  it('fills missing inline SVG root width/height preserving viewBox ratio and warns when unresolvable', () => {
    const viewBoxOnlySVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>';
    const percentageSVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 80 40"></svg>';
    const sizedSVG = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24"></svg>';
    const unsizedSVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="5"/></svg>';
    const subEpsilonSVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0.00001 0.00001"></svg>';
    const toSVGDataUrl = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    const decodeSVGDataUrl = (url: string) => Buffer.from(url.split(',')[1] ?? '', 'base64').toString('utf8');

    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'viewbox-only',
        type: 'image',
        imageUrl: toSVGDataUrl(viewBoxOnlySVG),
        localBounds: { x: 0, y: 0, width: 300, height: 100 },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'percentage-size',
        type: 'image',
        imageUrl: toSVGDataUrl(percentageSVG),
        localBounds: { x: 0, y: 0, width: 160, height: 80 },
      }),
      createMinimalLayer({
        orderIndex: 2,
        name: 'already-sized',
        type: 'image',
        imageUrl: toSVGDataUrl(sizedSVG),
        localBounds: { x: 0, y: 0, width: 96, height: 48 },
      }),
      {
        id: 'layer-3',
        name: 'unsized-particle-svg',
        type: 'particle',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 200, height: 200 },
        content: {
          maxParticles: 10,
          startLifetime: { type: 'constant', value: 30 },
          emission: { rateOverTime: { type: 'constant', value: 5 } },
          renderer: { assetId: 'img-unsized-svg' },
        },
      },
    ]);

    const testScene = createTestIRScene(ir);

    testScene.assets.push({
      id: 'img-unsized-svg',
      type: 'image',
      source: {
        kind: 'embedded',
        mimeType: 'image/svg+xml',
        data: Buffer.from(unsizedSVG, 'utf8').toString('base64'),
      },
    });
    const result = convertIRSceneToGE(testScene);
    const images = (result.scene.images ?? []) as Array<{ url?: string }>;
    const decodedSVGs = images.map(image => decodeSVGDataUrl(image.url ?? ''));

    expect(images).toHaveLength(4);
    expect(decodedSVGs).toEqual(expect.arrayContaining([
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="300" height="300"><rect width="100" height="100"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" viewBox="0 0 80 40"></svg>',
      sizedSVG,
      unsizedSVG,
    ]));

    expect(result.diagnostics.filter(diag => diag.code === 'GE_SVG_DIMENSIONS_NORMALIZED')).toHaveLength(2);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_SVG_MISSING_DIMENSIONS',
      severity: 'warning',
      sourceId: 'img-unsized-svg',
    }));

    const viewBoxFallback = normalizeInlineSVGTextureUrl(toSVGDataUrl(percentageSVG));

    expect(viewBoxFallback.status).toBe('normalized');
    expect(decodeSVGDataUrl(viewBoxFallback.url)).toContain('width="80" height="40"');
    expect(normalizeInlineSVGTextureUrl(toSVGDataUrl(subEpsilonSVG)).status).toBe('missing-dimensions');
  });

  it('maps fixed-box text overflow to prevent fallback-font clipping while preserving wrapping and explicit modes', () => {
    const ir = createMinimalIR([
      createMinimalLayer({
        orderIndex: 0,
        name: 'fixed-default',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Default fixed',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
        },
      }),
      createMinimalLayer({
        orderIndex: 1,
        name: 'fixed-wrap',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 80 },
        content: {
          text: 'Wrapped fixed paragraph',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
          sizeMode: 'fixed',
          wrap: true,
        },
      }),
      createMinimalLayer({
        orderIndex: 2,
        name: 'fixed-clip',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Explicit clip',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
          sizeMode: 'fixed',
          overflow: 'clip',
        },
      }),
      createMinimalLayer({
        orderIndex: 3,
        name: 'fixed-ellipsis',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Explicit ellipsis',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
          sizeMode: 'fixed',
          overflow: 'ellipsis',
        },
      }),
      createMinimalLayer({
        orderIndex: 4,
        name: 'auto-width',
        type: 'text',
        localBounds: { x: 0, y: 0, width: 200, height: 40 },
        content: {
          text: 'Auto width',
          fontAssetId: 'font:test-arial',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
          sizeMode: 'auto-width',
        },
      }),
    ]);

    const result = convertIRSceneToGE(createTestIRScene(ir, [{
      id: 'font:test-arial',
      type: 'font',
      family: 'Arial',
      style: 'normal',
      weight: 400,
      source: { kind: 'system' },
    }]));
    const optionsByText = new Map(
      (result.scene.components as unknown as Record<string, unknown>[])
        .filter(component => component['dataType'] === DataType.TextComponent)
        .map(component => {
          const options = component['options'] as Record<string, unknown>;

          return [String(options['text']), options] as const;
        }),
    );

    expect(optionsByText.get('Default fixed')).toMatchObject({
      autoResize: TextSizeMode.fixed,
      textOverflow: TextOverflow.display,
    });
    expect(optionsByText.get('Wrapped fixed paragraph')?.['textOverflow']).toBeUndefined();
    expect(optionsByText.get('Explicit clip')).toMatchObject({
      autoResize: TextSizeMode.fixed,
      textOverflow: TextOverflow.clip,
    });
    expect(optionsByText.get('Explicit ellipsis')).toMatchObject({
      autoResize: TextSizeMode.fixed,
      textOverflow: TextOverflow.ellipsis,
    });
    expect(optionsByText.get('Auto width')?.['textOverflow']).toBeUndefined();
  });

  it('skips matte warnings for non-renderable empty shape targets while warning on empty matte sources', () => {
    const ir = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'empty-target',
        orderIndex: 0,
        name: 'Icon null',
        type: 'shape',
        content: { shapes: [] },
        matte: { sourceLayerId: 'valid-source', mode: IRMatteMode.Alpha },
      }),
      createMinimalLayer({
        id: 'valid-source',
        orderIndex: 1,
        name: 'matte-source',
        type: 'solid',
        visible: false,
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: { color: [1, 1, 1, 1] },
      }),
      createMinimalLayer({
        id: 'visible-target-with-empty-source',
        orderIndex: 2,
        name: 'matted-solid',
        type: 'solid',
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: { color: [1, 0, 0, 1] },
        matte: { sourceLayerId: 'empty-source', mode: IRMatteMode.Alpha },
      }),
      createMinimalLayer({
        id: 'empty-source',
        orderIndex: 3,
        name: 'empty-matte-source',
        type: 'shape',
        visible: false,
        content: { shapes: [] },
      }),
    ]), []);

    const result = convertIRSceneToGE(ir);
    const matteWarnings = result.diagnostics.filter(d => d.code === 'GE_MATTE_COMPONENT_UNSUPPORTED');

    expect(matteWarnings).toHaveLength(1);
    expect(matteWarnings[0]?.sourceId).toBe('visible-target-with-empty-source');
  });

  it('warns once per layer when sprite or text uses a blend mode unsupported by GE', () => {
    const ir = createIRScene(createMinimalIR([
      createMinimalLayer({
        id: 'unsupported-solid',
        orderIndex: 0,
        name: 'color-burn-solid',
        type: 'solid',
        blendMode: IRBlendMode.ColorBurn,
        localBounds: { x: 0, y: 0, width: 50, height: 50 },
        content: { color: [1, 0, 0, 1] },
      }),
      createMinimalLayer({
        id: 'supported-solid',
        orderIndex: 1,
        name: 'multiply-solid',
        type: 'solid',
        blendMode: IRBlendMode.Multiply,
        localBounds: { x: 0, y: 0, width: 50, height: 50 },
        content: { color: [0, 1, 0, 1] },
      }),
      createMinimalLayer({
        id: 'unsupported-text',
        orderIndex: 2,
        name: 'screen-text',
        type: 'text',
        blendMode: IRBlendMode.Screen,
        localBounds: { x: 0, y: 0, width: 100, height: 40 },
        content: {
          text: 'Hi',
          fontAssetId: 'font:sans',
          fontSize: 24,
          color: [1, 1, 1, 1],
          letterSpacing: 0,
          lineHeight: 28,
          textAlign: 'left',
        },
      }),
    ]), [{
      id: 'font:sans',
      type: 'font',
      family: 'Sans',
      style: 'normal',
      weight: 400,
      source: { kind: 'system' },
    }]);

    const result = convertIRSceneToGE(ir);
    const blendWarnings = result.diagnostics.filter(d => d.code === 'GE_BLEND_MODE_UNSUPPORTED');

    expect(blendWarnings.map(d => d.sourceId).sort()).toEqual(['unsupported-solid', 'unsupported-text']);
  });

  it('resolves original composition and layer IDs when deduplicating blend mode warnings across inlined precomps', () => {
    const childComp: IRComposition = {
      id: 'child-comp',
      name: 'ChildComp',
      width: 100,
      height: 100,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        createMinimalLayer({
          id: 'child-screen',
          orderIndex: 0,
          name: 'screen-child',
          type: 'solid',
          time: { inFrame: 0, outFrame: 60 },
          blendMode: IRBlendMode.Screen,
          localBounds: { x: 0, y: 0, width: 50, height: 50 },
          content: { color: [1, 0, 0, 1] },
        }),
      ],
    };
    const rootComp: IRComposition = {
      id: 'root-comp',
      name: 'RootComp',
      width: 200,
      height: 200,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [
        {
          id: 'precomp-inst-1',
          name: 'Precomp1',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 60, sourceStartFrame: 0 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: { position: { type: 'static', value: [50, 50, 0] } },
          content: { compositionId: 'child-comp', clipToBounds: false },
          matte: { sourceLayerId: 'matte-src', mode: IRMatteMode.Alpha },
        },
        {
          id: 'precomp-inst-2',
          name: 'Precomp2',
          type: 'precomp',
          visible: true,
          time: { inFrame: 0, outFrame: 60, sourceStartFrame: 0 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: { position: { type: 'static', value: [150, 50, 0] } },
          content: { compositionId: 'child-comp', clipToBounds: false },
          matte: { sourceLayerId: 'matte-src', mode: IRMatteMode.Alpha },
        },
        createMinimalLayer({
          id: 'matte-src',
          orderIndex: 2,
          name: 'MatteSource',
          type: 'solid',
          visible: false,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: { color: [1, 1, 1, 1] },
        }),
      ],
    };
    const scene = {
      ...createIRScene(rootComp, []),
      compositions: [rootComp, childComp],
    };

    const result = convertIRSceneToGE(scene);
    const blendWarnings = result.diagnostics.filter(d => d.code === 'GE_BLEND_MODE_UNSUPPORTED');

    expect(blendWarnings).toHaveLength(1);
    expect(blendWarnings[0]).toMatchObject({
      sourceId: 'child-screen',
      path: '$.compositions[id="child-comp"].layers[id="child-screen"].blendMode',
    });
  });
});
