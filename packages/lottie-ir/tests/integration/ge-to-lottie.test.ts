import { describe, expect, it } from 'vitest';
import { BezierKeyframeType, DataType, EndBehavior, ItemType, RenderMode, ValueType } from '@galacean/effects-specification';
import { convertGEToIR } from '@galacean/ge-ir';
import { convertIRToLottie, convertLottieToIR } from '@galacean/lottie-ir';
import { validateLottieSchema } from '../helpers/lottie-schema';

function geBezierCurve(startValue: number, endValue: number): unknown[] {
  return [
    ValueType.BEZIER_CURVE,
    [
      [BezierKeyframeType.EASE_OUT, [0, startValue, 0.3, startValue]],
      [BezierKeyframeType.EASE_IN, [0.7, endValue, 1, endValue]],
    ],
  ];
}

function createGESampleScene(): Record<string, unknown> {
  return {
    version: '3.6',
    compositionId: 'comp-main',
    requires: [],
    compositions: [
      {
        id: 'comp-main',
        name: 'ge-main',
        duration: 2,
        startTime: 0,
        endBehavior: EndBehavior.restart,
        previewSize: [720, 1280],
        camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
        components: [{ id: 'comp-main-component', dataType: DataType.CompositionComponent }],
        children: [
          { id: 'item-parent-null' },
          { id: 'item-sprite-sheet' },
          { id: 'item-seq-1' },
          { id: 'item-seq-2' },
          { id: 'item-subcomp' },
        ],
      },
      {
        id: 'comp-sub',
        name: 'ge-sub',
        duration: 1,
        startTime: 0,
        endBehavior: EndBehavior.destroy,
        previewSize: [200, 200],
        camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
        components: [{ id: 'comp-sub-component', dataType: DataType.CompositionComponent }],
        children: [{ id: 'item-sub-solid' }],
      },
    ],
    images: [
      { id: 'img-sheet', url: 'https://cdn.example.com/explosion-sheet.png' },
      { id: 'img-seq-1', url: 'https://cdn.example.com/frame-01.png' },
      { id: 'img-seq-2', url: 'https://cdn.example.com/frame-02.png' },
    ],
    textures: [
      { id: 'tex-sheet', dataType: DataType.Texture, source: { id: 'img-sheet' } },
      { id: 'tex-seq-1', dataType: DataType.Texture, source: { id: 'img-seq-1' } },
      { id: 'tex-seq-2', dataType: DataType.Texture, source: { id: 'img-seq-2' } },
    ],
    items: [
      {
        id: 'item-parent-null',
        name: 'parent-null',
        type: ItemType.null,
        delay: 0,
        duration: 2,
        endBehavior: EndBehavior.destroy,
        visible: true,
        children: [{ id: 'item-sprite-sheet' }],
        transform: {
          position: { x: 0, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      },
      {
        id: 'item-sprite-sheet',
        name: 'explosion-sheet',
        type: ItemType.sprite,
        delay: 0,
        duration: 2,
        endBehavior: EndBehavior.destroy,
        visible: true,
        components: [{ id: 'comp-sprite-sheet' }],
        transform: {
          position: { x: 0, y: 1, z: 0 },
          eulerHint: { x: 0, y: 0, z: -30 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 2, y: 2 },
        },
      },
      {
        id: 'item-seq-1',
        name: 'seq-frame-1',
        type: ItemType.sprite,
        delay: 0,
        duration: 1,
        endBehavior: EndBehavior.destroy,
        visible: true,
        components: [{ id: 'comp-seq-1' }],
        transform: {
          position: { x: -1, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 1, y: 1 },
        },
      },
      {
        id: 'item-seq-2',
        name: 'seq-frame-2',
        type: ItemType.sprite,
        delay: 1,
        duration: 1,
        endBehavior: EndBehavior.destroy,
        visible: true,
        components: [{ id: 'comp-seq-2' }],
        transform: {
          position: { x: -1, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 1, y: 1 },
        },
      },
      {
        id: 'item-subcomp',
        name: 'badge-subcomp',
        type: ItemType.composition,
        delay: 0.5,
        duration: 1,
        endBehavior: EndBehavior.destroy,
        visible: true,
        content: { options: { refId: 'comp-sub' } },
        transform: {
          position: { x: 1, y: -1, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      },
      {
        id: 'item-sub-solid',
        name: 'sub-solid',
        type: ItemType.sprite,
        delay: 0,
        duration: 1,
        endBehavior: EndBehavior.destroy,
        visible: true,
        components: [{ id: 'comp-sub-solid' }],
        transform: {
          position: { x: 0, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 2, y: 2 },
        },
      },
    ],
    components: [
      {
        id: 'comp-main-component',
        dataType: DataType.CompositionComponent,
        timelineAsset: { id: 'timeline-main' },
        sceneBindings: [
          { key: { id: 'track-parent' }, value: { id: 'item-parent-null' } },
          { key: { id: 'track-sheet' }, value: { id: 'item-sprite-sheet' } },
        ],
      },
      {
        id: 'comp-sub-component',
        dataType: DataType.CompositionComponent,
      },
      {
        id: 'comp-sprite-sheet',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-sprite-sheet' },
        options: { startColor: [1, 1, 1, 1] },
        splits: [[0, 0.5, 0.5, 0.5, 0]],
        textureSheetAnimation: { row: 2, col: 3, total: 5, animate: true, loop: true },
        renderer: { renderMode: RenderMode.MESH, texture: { id: 'tex-sheet' } },
      },
      {
        id: 'comp-seq-1',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-seq-1' },
        options: { startColor: [1, 1, 1, 1] },
        renderer: { renderMode: RenderMode.MESH, texture: { id: 'tex-seq-1' } },
      },
      {
        id: 'comp-seq-2',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-seq-2' },
        options: { startColor: [1, 1, 1, 1] },
        renderer: { renderMode: RenderMode.MESH, texture: { id: 'tex-seq-2' } },
      },
      {
        id: 'comp-sub-solid',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-sub-solid' },
        options: { startColor: [0.2, 0.6, 1, 1] },
        renderer: { renderMode: RenderMode.MESH },
      },
    ],
    miscs: [
      {
        id: 'timeline-main',
        dataType: DataType.TimelineAsset,
        tracks: [{ id: 'track-parent' }, { id: 'track-sheet' }],
      },
      {
        id: 'track-parent',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'track-parent-transform' }],
      },
      {
        id: 'track-parent-transform',
        dataType: DataType.TransformTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.destroy, asset: { id: 'asset-parent-transform' } }],
      },
      {
        id: 'asset-parent-transform',
        dataType: DataType.TransformPlayableAsset,
        positionOverLifetime: {
          asMovement: true,
          linearX: geBezierCurve(0, 2),
        },
        rotationOverLifetime: {
          separateAxes: true,
          asRotation: true,
          y: geBezierCurve(0, 45),
        },
        sizeOverLifetime: {
          separateAxes: false,
          size: geBezierCurve(1, 1.5),
        },
      },
      {
        id: 'track-sheet',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'track-sheet-color' }],
      },
      {
        id: 'track-sheet-color',
        dataType: DataType.SpriteColorTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.destroy, asset: { id: 'asset-sheet-color' } }],
      },
      {
        id: 'asset-sheet-color',
        dataType: DataType.SpriteColorPlayableAsset,
        colorOverLifetime: {
          opacity: geBezierCurve(0.2, 1),
        },
      },
    ],
  };
}

describe('GE -> IR -> Lottie integration', () => {
  it('converts GE basic 2D/3D animations, subcompositions, sprite sheets, and frame sequences into schema-valid Lottie', () => {
    const geScene = createGESampleScene();
    const { scene: irScene } = convertGEToIR(geScene, { frameRate: 30 });
    const exported = convertIRToLottie(irScene);
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(exported.animation.fr).toBe(30);
    expect(exported.animation.w).toBe(720);
    expect(exported.animation.h).toBe(1280);
    // 3D rotation on parent-null sets root ddd = 1
    expect(exported.animation.ddd).toBe(1);

    const parentLayer = exported.animation.layers.find(layer => layer.nm === 'parent-null') as unknown as Record<string, unknown>;
    const sheetLayer = exported.animation.layers.find(layer => layer.nm === 'explosion-sheet') as unknown as Record<string, unknown>;
    const seq1Layer = exported.animation.layers.find(layer => layer.nm === 'seq-frame-1') as unknown as Record<string, unknown>;
    const seq2Layer = exported.animation.layers.find(layer => layer.nm === 'seq-frame-2') as unknown as Record<string, unknown>;
    const subcompLayer = exported.animation.layers.find(layer => layer.nm === 'badge-subcomp') as unknown as Record<string, unknown>;

    expect(parentLayer['ty']).toBe(3);
    expect(parentLayer['ddd']).toBe(1);
    expect((parentLayer['ks'] as Record<string, Record<string, unknown>>)['p']['a']).toBe(1);
    expect((parentLayer['ks'] as Record<string, Record<string, unknown>>)['s']['a']).toBe(1);
    expect((parentLayer['ks'] as Record<string, Record<string, unknown>>)['ry']['a']).toBe(1);

    // Explosion sprite sheet is parented to parent-null, has keyframed opacity, and points to a generated sheet Precomp!
    expect(sheetLayer['ty']).toBe(0);
    expect(sheetLayer['parent']).toBe(parentLayer['ind']);
    expect((sheetLayer['ks'] as Record<string, Record<string, unknown>>)['o']['a']).toBe(1);

    const sheetPrecomp = (exported.animation.assets ?? []).find(
      asset => asset.id === sheetLayer['refId'],
    ) as unknown as Record<string, unknown>;
    const sheetInnerImage = (sheetPrecomp['layers'] as Array<Record<string, unknown>>)[0];
    const sheetPos = (sheetInnerImage['ks'] as Record<string, Record<string, unknown>>)['p'];

    expect(sheetPos['a']).toBe(1);
    expect((sheetPos['k'] as Array<Record<string, unknown>>).some(kf => kf['h'] === 1)).toBe(true);

    // Consecutive standalone image layers preserve [0, 30) and [30, 60) intervals.
    expect(seq1Layer).toMatchObject({ ty: 2, ip: 0, op: 30 });
    expect(seq2Layer).toMatchObject({ ty: 2, ip: 30, op: 60 });

    // Subcomposition instance preserves [15, 45) interval and references exported subcomp asset.
    expect(subcompLayer).toMatchObject({ ty: 0, ip: 15, op: 45 });

    // Re-importing the generated Lottie produces a valid IRScene.
    const reimported = convertLottieToIR(exported.animation);

    expect(reimported.scene.compositions.length).toBeGreaterThanOrEqual(3);
  });
});
