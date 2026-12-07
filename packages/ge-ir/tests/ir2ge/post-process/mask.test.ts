import { describe, expect, it } from 'vitest';
import type { IRComposition, IRLayer, IRMask } from '@galacean/animation-ir';
import { IRMaskMode } from '@galacean/animation-ir';
import {
  DataType, EndBehavior, ItemType, MaskOperation, RenderLevel, type MaskComponentData,
} from '@galacean/effects-specification';

import { applyMasks, type MaskLayerLookup } from '../../../src/ir2ge/post-process/mask';
import type {
  ECSCollector,
  GeneratedComponentData,
  GeneratedVFXItemData,
  MaskTargetItemBinding,
} from '../../../src/ir2ge/types';
import { migrateTestLayerAsset, type TestIRLayerOverrides } from '../../test-ir';

function makeRectPath(cx: number, cy: number, w: number, h: number): IRMask['path'] {
  const halfW = w / 2;
  const halfH = h / 2;
  const points = [
    { x: cx - halfW, y: cy - halfH },
    { x: cx + halfW, y: cy - halfH },
    { x: cx + halfW, y: cy + halfH },
    { x: cx - halfW, y: cy + halfH },
  ];
  const zeroes = points.map(() => ({ x: 0, y: 0 }));

  return { points, inTangents: zeroes, outTangents: zeroes, closed: true };
}

function makePolyPath(points: Array<{ x: number; y: number }>): IRMask['path'] {
  const easings = points.map(() => ({ x: 5, y: 5 }));

  return { points, inTangents: easings, outTangents: easings, closed: true };
}

function makeLayer(
  overrides: Omit<TestIRLayerOverrides, 'type'> & { orderIndex?: number; type?: IRLayer['type'] },
): IRLayer {
  const { orderIndex = 0, imageUrl = 'a.png', imageAssetId, asset, ...layerOverrides } = overrides;
  const id = `layer-${orderIndex}`;
  const type = overrides.type ?? 'image';

  return {
    id,
    name: 'layer-0',
    type,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    ...layerOverrides,
    ...migrateTestLayerAsset(id, type, imageUrl, imageAssetId, asset),
  } as IRLayer;
}

function makeIR(layers: IRLayer[]): IRComposition {
  return {
    id: 'test-composition',
    name: 'test',
    width: 200,
    height: 200,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: 'loop',
    layers,
  };
}

function makeCollector(items: GeneratedVFXItemData[] = [], components: Record<string, unknown>[] = []): ECSCollector {
  return {
    images: [],
    fonts: [],
    components: components as GeneratedComponentData[],
    items,
    textures: [],
    miscs: [],
  };
}

function makeItem(id: string, type: ItemType = ItemType.sprite, componentIds: string[] = []): GeneratedVFXItemData {
  return {
    id,
    dataType: DataType.VFXItemData,
    name: id,
    duration: 2,
    type,
    endBehavior: EndBehavior.destroy,
    delay: 0,
    renderLevel: RenderLevel.BPlus,
    components: componentIds.map(compId => ({ id: compId })),
    transform: {
      position: { x: 0, y: 0, z: 0 },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
  };
}

function makeLookup(
  itemByLayerId: Record<string, string>,
  targetsByLayerId?: Record<string, MaskTargetItemBinding[]>,
): MaskLayerLookup {
  return {
    getItemId: layerId => itemByLayerId[layerId],
    getMaskTargets: targetsByLayerId == null ? undefined : layerId => targetsByLayerId[layerId],
  };
}

describe('applyMasks', () => {
  it('no-ops when no layer has a mask', () => {
    const ir = makeIR([makeLayer({})]);
    const collector = makeCollector();

    applyMasks(ir, collector, 0.01, makeLookup({ 'layer-0': 'item-0' }));

    expect(collector.items).toHaveLength(0);
    expect(collector.components).toHaveLength(0);
  });

  it('attaches a MaskComponent with 4 closed vertices for an axis-aligned rectangle mask', () => {
    const layer = makeLayer({
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      masks: [{ mode: IRMaskMode.Add, path: makeRectPath(50, 50, 40, 20) }],
    });
    const layerItem = makeItem('item-0', ItemType.sprite, ['comp-0']);
    const collector = makeCollector([layerItem], [{ id: 'comp-0', renderer: {} }]);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-0' }));

    expect(collector.items).toHaveLength(1);
    expect(collector.components).toHaveLength(2);
    const maskComponent = collector.components[1] as unknown as MaskComponentData;

    expect(maskComponent.dataType).toBe(DataType.MaskComponent);
    expect(maskComponent.item).toEqual({ id: 'item-0' });
    expect(layerItem.components).toEqual([{ id: 'comp-0' }, { id: maskComponent.id }]);
    expect(maskComponent.masks).toHaveLength(1);
    expect(maskComponent.masks[0]?.operation).toBe(MaskOperation.Add);
    expect(maskComponent.masks[0]?.path.points).toEqual([
      { x: -20, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: -10 },
      { x: -20, y: -10 },
    ]);
    expect(maskComponent.masks[0]?.path.shapes[0]?.close).toBe(true);
  });

  it('preserves Bezier tangents on a custom polygon path mask', () => {
    const layer = makeLayer({
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      masks: [{
        mode: IRMaskMode.Add,
        path: makePolyPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 25, y: 50 }]),
      }],
    });
    const layerItem = makeItem('item-0', ItemType.sprite, ['comp-0']);
    const collector = makeCollector([layerItem], [{ id: 'comp-0', renderer: {} }]);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-0' }));

    const maskComponent = collector.components[1] as unknown as MaskComponentData;

    expect(maskComponent.masks[0]?.path.points).toHaveLength(3);
    expect(maskComponent.masks[0]?.path.easingIns[0]).toEqual({ x: 5, y: -5 });
    expect(maskComponent.masks[0]?.path.easingOuts[0]).toEqual({ x: 5, y: -5 });
  });

  it.each([
    { mode: IRMaskMode.Add, expectedOperation: MaskOperation.Add, expectedInverted: undefined },
    { mode: IRMaskMode.Add, inverted: true, expectedOperation: MaskOperation.Add, expectedInverted: true },
    { mode: IRMaskMode.Subtract, expectedOperation: MaskOperation.Subtract, expectedInverted: undefined },
    { mode: IRMaskMode.Subtract, inverted: true, expectedOperation: MaskOperation.Subtract, expectedInverted: true },
    { mode: IRMaskMode.Intersect, expectedOperation: MaskOperation.Intersect, expectedInverted: undefined },
    { mode: IRMaskMode.Intersect, inverted: true, expectedOperation: MaskOperation.Intersect, expectedInverted: true },
  ])('maps $mode inverted=$inverted directly onto PathMaskData', ({
    mode, inverted, expectedOperation, expectedInverted,
  }) => {
    const layer = makeLayer({ masks: [{ mode, inverted, path: makeRectPath(50, 50, 40, 20) }] });
    const item = makeItem('item-0', ItemType.sprite, ['comp-0']);
    const collector = makeCollector([item], [{ id: 'comp-0', renderer: {} }]);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-0' }));

    const maskComponent = collector.components[1] as unknown as MaskComponentData;

    expect(maskComponent.masks[0]?.operation).toBe(expectedOperation);
    expect(maskComponent.masks[0]?.inverted).toBe(expectedInverted);
  });

  it('retains ordered multi-mask stacks including multiple Add masks in a single MaskComponent', () => {
    const layer = makeLayer({
      masks: [
        { mode: IRMaskMode.Add, path: makeRectPath(20, 50, 20, 20) },
        { mode: IRMaskMode.Add, path: makeRectPath(80, 50, 20, 20) },
        { mode: IRMaskMode.Subtract, path: makeRectPath(50, 50, 10, 10) },
      ],
    });
    const item = makeItem('item-0', ItemType.sprite, ['comp-0']);
    const collector = makeCollector([item], [{ id: 'comp-0', renderer: {} }]);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-0' }));

    const maskComponent = collector.components[1] as unknown as MaskComponentData;

    expect(collector.components).toHaveLength(2);
    expect(maskComponent.masks.map(entry => entry.operation)).toEqual([
      MaskOperation.Add,
      MaskOperation.Add,
      MaskOperation.Subtract,
    ]);
  });

  it('materializes Precomp clipToBounds as a MaskComponent on the Precomp item without mutating IR', () => {
    const layer = makeLayer({
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 100, height: 80 },
    });

    if (layer.type !== 'precomp') {
      throw new Error('expected precomp test layer');
    }
    layer.content.clipToBounds = true;
    const precompItem = makeItem('item-precomp', ItemType.composition);
    const collector = makeCollector([precompItem], []);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-precomp' }));

    expect(layer.masks).toBeUndefined();
    expect(collector.items).toHaveLength(1);
    expect(collector.components).toHaveLength(1);
    const maskComponent = collector.components[0] as unknown as MaskComponentData;

    expect(maskComponent.dataType).toBe(DataType.MaskComponent);
    expect(maskComponent.item).toEqual({ id: 'item-precomp' });
    expect(precompItem.components).toEqual([{ id: maskComponent.id }]);
  });

  it('omits a redundant Precomp clipToBounds rect when the authored positive mask is strictly inside bounds', () => {
    const layer = makeLayer({
      type: 'precomp',
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      masks: [{ mode: IRMaskMode.Add, path: makeRectPath(50, 50, 60, 60) }],
    });

    if (layer.type !== 'precomp') {
      throw new Error('expected precomp test layer');
    }
    layer.content.clipToBounds = true;
    const precompItem = makeItem('item-precomp', ItemType.composition);
    const collector = makeCollector([precompItem], []);

    applyMasks(makeIR([layer]), collector, 1, makeLookup({ 'layer-0': 'item-precomp' }));

    const maskComponent = collector.components[0] as unknown as MaskComponentData;

    expect(maskComponent.masks).toHaveLength(1);
  });

  it('attaches distinct MaskComponents to each explicit target item of a multi-shape layer', () => {
    const layer = makeLayer({
      type: 'shape',
      masks: [{ mode: IRMaskMode.Add, path: makeRectPath(50, 50, 40, 20) }],
    });
    const shapeA = makeItem('shape-a', ItemType.shape, ['comp-a']);
    const shapeB = makeItem('shape-b', ItemType.shape, ['comp-b']);
    const collector = makeCollector([shapeA, shapeB], [{ id: 'comp-a' }, { id: 'comp-b' }]);

    applyMasks(
      makeIR([layer]),
      collector,
      1,
      makeLookup(
        { 'layer-0': 'shape-a' },
        {
          'layer-0': [
            { itemId: 'shape-a', origin: [0, 0], ratio: 1 },
            { itemId: 'shape-b', origin: [10, 20], ratio: 1 },
          ],
        },
      ),
    );

    expect(collector.components).toHaveLength(4);
    expect(shapeA.components).toHaveLength(2);
    expect(shapeB.components).toHaveLength(2);
  });
});
