import { describe, expect, it } from 'vitest';
import { ANIMATION_IR_SCHEMA_VERSION } from '@galacean/animation-ir';
import {
  BezierKeyframeType, DataType, EndBehavior, FillType, ItemType,
  LineCap, LineJoin, RenderMode, ShapePrimitiveType, TextAlignment, ValueType,
} from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';
import { convertIRToLottie, convertLottieToIR, type LottieJSON } from '@galacean/lottie-ir';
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

  it('converts GE vector shape primitives, solid/gradient fills, strokes, and unsupported texture fills into schema-valid Lottie', () => {
    const geShapeScene: Record<string, unknown> = {
      version: '3.6',
      compositionId: 'comp-shapes',
      requires: [],
      compositions: [
        {
          id: 'comp-shapes',
          name: 'ge-shapes',
          duration: 1,
          startTime: 0,
          endBehavior: EndBehavior.destroy,
          previewSize: [400, 400],
          camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
          components: [{ id: 'comp-shapes-component', dataType: DataType.CompositionComponent }],
          children: [
            { id: 'shape-rect' },
            { id: 'shape-ellipse' },
            { id: 'shape-polygon' },
            { id: 'shape-star' },
            { id: 'shape-custom' },
          ],
        },
      ],
      images: [
        { id: 'img-pattern', url: 'https://cdn.example.com/pattern.png' },
      ],
      textures: [
        { id: 'tex-pattern', dataType: DataType.Texture, source: { id: 'img-pattern' } },
      ],
      items: [
        {
          id: 'shape-rect',
          name: 'rect-item',
          type: ItemType.sprite,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-rect' }],
          transform: { position: { x: 0, y: 0, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'shape-ellipse',
          name: 'ellipse-item',
          type: ItemType.sprite,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-ellipse' }],
          transform: { position: { x: 0.5, y: 0, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'shape-polygon',
          name: 'polygon-item',
          type: ItemType.sprite,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-polygon' }],
          transform: { position: { x: -0.5, y: 0, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'shape-star',
          name: 'star-item',
          type: ItemType.sprite,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-star' }],
          transform: { position: { x: 0, y: 0.5, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'shape-custom',
          name: 'custom-item',
          type: ItemType.sprite,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-custom' }],
          transform: { position: { x: 0, y: -0.5, z: 0 }, eulerHint: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
      ],
      components: [
        { id: 'comp-shapes-component', dataType: DataType.CompositionComponent },
        {
          id: 'comp-rect',
          dataType: DataType.ShapeComponent,
          type: ShapePrimitiveType.Rectangle,
          width: 2,
          height: 1,
          roundness: 40,
          fills: [{ type: FillType.Solid, color: { r: 1, g: 0.25, b: 0.5, a: 0.8 } }],
          strokes: [{ type: FillType.Solid, color: { r: 1, g: 1, b: 1, a: 1 } }],
          strokeWidth: 0.1,
          strokeCap: LineCap.Round,
          strokeJoin: LineJoin.Round,
        },
        {
          id: 'comp-ellipse',
          dataType: DataType.ShapeComponent,
          type: ShapePrimitiveType.Ellipse,
          xRadius: 0.8,
          yRadius: 0.5,
          fills: [
            {
              type: FillType.GradientLinear,
              startPoint: { x: -0.8, y: 0 },
              endPoint: { x: 0.8, y: 0 },
              gradientStops: [
                ValueType.GRADIENT_COLOR,
                [
                  [0, 0.1, 0.5, 1, 1],
                  [1, 0.9, 0.2, 0.8, 0.5],
                ],
              ],
            },
          ],
        },
        {
          id: 'comp-polygon',
          dataType: DataType.ShapeComponent,
          type: ShapePrimitiveType.Polygon,
          pointCount: 6,
          radius: 0.6,
          roundness: 12,
          fills: [
            {
              type: FillType.GradientRadial,
              startPoint: { x: 0, y: 0 },
              endPoint: { x: 0.6, y: 0 },
              gradientStops: [
                ValueType.GRADIENT_COLOR,
                [
                  [0, 1, 0.9, 0.2, 1],
                  [1, 1, 0.4, 0.1, 1],
                ],
              ],
            },
          ],
        },
        {
          id: 'comp-star',
          dataType: DataType.ShapeComponent,
          type: ShapePrimitiveType.Star,
          pointCount: 5,
          innerRadius: 0.3,
          outerRadius: 0.7,
          innerRoundness: 5,
          outerRoundness: 10,
          fills: [
            { type: FillType.Solid, color: { r: 1, g: 0.8, b: 0, a: 1 } },
            { type: FillType.Texture, texture: { id: 'tex-pattern' } },
          ],
        },
        {
          id: 'comp-custom',
          dataType: DataType.ShapeComponent,
          type: ShapePrimitiveType.Custom,
          points: [
            { x: -0.5, y: 0.5 },
            { x: 0.5, y: 0.5 },
            { x: 0, y: -0.5 },
          ],
          easingIns: [
            { x: 0, y: 0 },
            { x: -0.1, y: 0 },
            { x: 0.1, y: 0.1 },
          ],
          easingOuts: [
            { x: 0.1, y: 0 },
            { x: 0, y: -0.1 },
            { x: -0.1, y: 0.1 },
          ],
          shapes: [
            {
              close: true,
              indexes: [
                { point: 0, easingIn: 0, easingOut: 0 },
                { point: 1, easingIn: 1, easingOut: 1 },
                { point: 2, easingIn: 2, easingOut: 2 },
              ],
            },
          ],
          strokes: [
            {
              type: FillType.GradientLinear,
              startPoint: { x: -0.5, y: 0 },
              endPoint: { x: 0.5, y: 0 },
              gradientStops: [
                ValueType.GRADIENT_COLOR,
                [
                  [0, 0.2, 1, 0.6, 1],
                  [1, 0.2, 0.5, 1, 1],
                ],
              ],
            },
          ],
          strokeWidth: 0.08,
          strokeCap: LineCap.Square,
          strokeJoin: LineJoin.Bevel,
        },
      ],
    };

    const { scene: irScene } = convertGEToIR(geShapeScene, { frameRate: 30 });
    const exported = convertIRToLottie(irScene);
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(exported.animation.layers).toHaveLength(5);
    expect(exported.animation.layers.every(layer => layer.ty === 4)).toBe(true);
    expect(exported.diagnostics.some(item => item.code === 'IR_TO_LOTTIE_UNSUPPORTED_PAINT')).toBe(true);

    const rectLayer = exported.animation.layers.find(layer => layer.nm === 'rect-item') as unknown as Record<string, unknown>;
    const ellipseLayer = exported.animation.layers.find(layer => layer.nm === 'ellipse-item') as unknown as Record<string, unknown>;
    const starLayer = exported.animation.layers.find(layer => layer.nm === 'star-item') as unknown as Record<string, unknown>;
    const customLayer = exported.animation.layers.find(layer => layer.nm === 'custom-item') as unknown as Record<string, unknown>;

    const rectGroupItems = ((rectLayer['shapes'] as Array<Record<string, unknown>>)[0]['it']) as Array<Record<string, unknown>>;
    const ellipseGroupItems = ((ellipseLayer['shapes'] as Array<Record<string, unknown>>)[0]['it']) as Array<Record<string, unknown>>;
    const starGroupItems = ((starLayer['shapes'] as Array<Record<string, unknown>>)[0]['it']) as Array<Record<string, unknown>>;
    const customGroupItems = ((customLayer['shapes'] as Array<Record<string, unknown>>)[0]['it']) as Array<Record<string, unknown>>;

    expect(rectGroupItems.some(item => item['ty'] === 'rc')).toBe(true);
    expect(rectGroupItems.some(item => item['ty'] === 'fl')).toBe(true);
    expect(rectGroupItems.some(item => item['ty'] === 'st' && item['lc'] === 2 && item['lj'] === 2)).toBe(true);
    expect(ellipseGroupItems.some(item => item['ty'] === 'el')).toBe(true);
    expect(ellipseGroupItems.some(item => item['ty'] === 'gf' && item['t'] === 1)).toBe(true);
    expect(starGroupItems.some(item => item['ty'] === 'sr' && item['sy'] === 1)).toBe(true);
    expect(customGroupItems.some(item => item['ty'] === 'sh')).toBe(true);
    expect(customGroupItems.some(item => item['ty'] === 'gs' && item['lc'] === 3 && item['lj'] === 3)).toBe(true);

    const reimported = convertLottieToIR(exported.animation);
    const mainComp = reimported.scene.compositions[0];

    expect(mainComp.layers).toHaveLength(5);
    expect(mainComp.layers.every(layer => layer.type === 'shape')).toBe(true);
  });

  it('converts GE TextComponent items and font descriptors into schema-valid Lottie text layers', () => {
    const geTextScene: Record<string, unknown> = {
      version: '3.6',
      compositionId: 'comp-text',
      requires: [],
      compositions: [
        {
          id: 'comp-text',
          name: 'ge-text',
          duration: 1,
          startTime: 0,
          endBehavior: EndBehavior.destroy,
          previewSize: [400, 200],
          camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
          components: [{ id: 'comp-text-component', dataType: DataType.CompositionComponent }],
          children: [{ id: 'item-title' }],
        },
      ],
      fonts: [
        { id: 'font-brand', fontFamily: 'BrandSans', fontURL: 'https://cdn.example.com/fonts/brand-sans.ttf' },
      ],
      items: [
        {
          id: 'item-title',
          name: 'hero-title',
          type: ItemType.text,
          delay: 0,
          duration: 1,
          endBehavior: EndBehavior.destroy,
          visible: true,
          components: [{ id: 'comp-title' }],
          transform: {
            position: { x: 0, y: 0, z: 0 },
            eulerHint: { x: 0, y: 0, z: 0 },
            scale: { x: 4, y: 4, z: 1 },
          },
        },
      ],
      components: [
        { id: 'comp-text-component', dataType: DataType.CompositionComponent },
        {
          id: 'comp-title',
          dataType: DataType.TextComponent,
          item: { id: 'item-title' },
          options: {
            text: 'Sale 50%',
            fontFamily: 'BrandSans',
            fontWeight: 'bold',
            fontStyle: 'italic',
            fontSize: 32,
            lineHeight: 40,
            letterSpace: 1.6,
            textAlign: TextAlignment.middle,
            textColor: [1, 0.9, 0.2, 1],
            textWidth: 200,
            textHeight: 60,
          },
          renderer: { renderMode: RenderMode.MESH, anchor: [0.5, 0.5] },
        },
      ],
    };

    const { scene: irScene } = convertGEToIR(geTextScene, { frameRate: 30 });
    const exported = convertIRToLottie(irScene);
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(exported.animation.fonts?.list).toEqual([
      {
        fName: 'BrandSans-BoldItalic',
        fFamily: 'BrandSans',
        fStyle: 'Bold Italic',
        fWeight: '700',
        fPath: 'https://cdn.example.com/fonts/brand-sans.ttf',
        ascent: 75,
        origin: 3,
      },
    ]);

    const titleLayer = exported.animation.layers[0] as unknown as Record<string, unknown>;
    const doc = (((titleLayer['t'] as Record<string, Record<string, unknown>>)['d']['k']) as
      Array<Record<string, Record<string, unknown>>>)[0]['s'];

    expect(titleLayer['ty']).toBe(5);
    expect(doc).toMatchObject({
      s: 32,
      f: 'BrandSans-BoldItalic',
      t: 'Sale 50%',
      j: 2,
      tr: 50,
      lh: 40,
      fc: [1, 0.9, 0.2],
    });

    const reimported = convertLottieToIR(exported.animation);
    const reimportedLayer = reimported.scene.compositions[0].layers[0];

    expect(reimportedLayer?.type).toBe('text');
  });

  it('round-trips delayed sourceStartFrame precomps, multiplied opacity, and curved masks across Lottie <-> GE', () => {
    const sourceLottie: LottieJSON = {
      v: '5.7.15', fr: 24, ip: 0, op: 96, w: 1080, h: 570, nm: 'banner-root', ddd: 0,
      assets: [
        {
          id: 'comp_arch', nm: 'arch-content', w: 1080, h: 570, fr: 24,
          layers: [{
            ddd: 0, ind: 1, ty: 0, nm: 'delayed-eye', refId: 'comp_eye',
            w: 180, h: 180, sr: 1, ip: 36, op: 96, st: 0, bm: 0,
            ks: {
              o: {
                a: 1,
                k: [{ t: 36, s: [0], o: { x: 0.167, y: 0.167 }, i: { x: 0.833, y: 0.833 } }, { t: 60, s: [100] }],
              },
              r: { a: 0, k: 0 }, p: { a: 0, k: [540, 285, 0] },
              a: { a: 0, k: [90, 90, 0] }, s: { a: 0, k: [100, 100, 100] },
            },
          }],
        },
        {
          id: 'comp_eye', nm: 'eye', w: 180, h: 180, fr: 24,
          layers: [{
            ddd: 0, ind: 1, ty: 1, nm: 'pupil-star', sc: '#ffcc00', sw: 180, sh: 180,
            sr: 1, ip: 0, op: 96, st: 0, bm: 0,
            ks: {
              o: {
                a: 1,
                k: [
                  { t: 0, s: [20], o: { x: 0.333, y: 0.333 }, i: { x: 0.667, y: 0.667 } },
                  { t: 48, s: [100], o: { x: 0.333, y: 0.333 }, i: { x: 0.667, y: 0.667 } },
                  { t: 96, s: [40] },
                ],
              },
              r: { a: 0, k: 0 }, p: { a: 0, k: [90, 90, 0] },
              a: { a: 0, k: [90, 90, 0] }, s: { a: 0, k: [100, 100, 100] },
            },
          }],
        },
      ],
      layers: [{
        ddd: 0, ind: 1, ty: 0, nm: 'masked-arch', refId: 'comp_arch',
        w: 1080, h: 570, sr: 1, ip: 0, op: 96, st: 0, bm: 0,
        hasMask: true,
        masksProperties: [{
          inv: false, mode: 'a', o: { a: 0, k: 100 }, x: { a: 0, k: 0 },
          pt: {
            a: 0,
            k: {
              c: true,
              v: [[1080, 0], [0, 0], [0, 475], [540, 560], [1080, 475]],
              i: [[0, 0], [0, 0], [0, 0], [-180, 0], [0, 0]],
              o: [[0, 0], [0, 0], [0, 45], [180, 0], [0, 0]],
            },
          },
        }],
        ks: {
          o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [540, 285, 0] },
          a: { a: 0, k: [540, 285, 0] }, s: { a: 0, k: [100, 100, 100] },
        },
      }],
    };

    const geResult = convertIRToGE(convertLottieToIR(sourceLottie).scene);
    const subCompClips = geResult.scene.miscs.filter(
      misc => misc.dataType === DataType.SubCompositionPlayableAsset,
    ) as unknown as Array<{ start?: number; duration?: number }>;

    expect(geResult.scene.items.find(item => item.name === 'delayed-eye')?.delay).toBe(1.5);
    expect(subCompClips.some(clip => clip.start === 1.5 && clip.duration === 2.5)).toBe(true);
    expect(subCompClips.some(clip => (clip.start ?? 0) < 0)).toBe(false);
    expect(geResult.scene.miscs.some(
      misc =>
        misc.dataType === DataType.SpriteColorPlayableAsset &&
        'colorOverLifetime' in misc &&
        misc.colorOverLifetime != null,
    )).toBe(true);

    const irFromGE = convertGEToIR(geResult.scene as unknown as Record<string, unknown>, { frameRate: 24 });
    const lottieFromGE = convertIRToLottie(irFromGE.scene);
    const schemaReport = validateLottieSchema(lottieFromGE.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(lottieFromGE.diagnostics).toEqual([]);

    const exportedArch = lottieFromGE.animation.layers[0] as unknown as Record<string, unknown>;
    const exportedMasks = exportedArch['masksProperties'] as Array<Record<string, unknown>>;
    const exportedArchAsset = (lottieFromGE.animation.assets ?? []).find(
      asset => asset.id === exportedArch['refId'],
    ) as unknown as { layers: Array<Record<string, unknown>> };

    expect(exportedArch['hasMask']).toBe(true);
    expect(exportedMasks).toHaveLength(1);
    expect(exportedMasks[0]?.['mode']).toBe('a');
    expect(((exportedMasks[0]?.['pt'] as Record<string, Record<string, unknown>>)?.['k']?.['v'] as unknown[])?.length)
      .toBe(5);
    expect(exportedArchAsset.layers[0]).toMatchObject({ ty: 0, ip: 36, op: 96, st: 0 });
  });

  it('exports GE 3.10 trackMatte through IR into Lottie track matte layers', () => {
    const geScene = {
      version: '3.10',
      type: 'ge',
      compositionId: 'comp-matte',
      compositions: [{
        id: 'comp-matte', name: 'MatteComp', duration: 2, startTime: 0, endBehavior: EndBehavior.restart,
        previewSize: [200, 200], components: [{ id: 'comp-runtime' }],
        children: [{ id: 'matte-source' }, { id: 'matte-target' }],
      }],
      items: [
        {
          id: 'matte-source', name: 'matte-source', type: ItemType.sprite, delay: 0, duration: 2,
          components: [{ id: 'source-comp' }], children: [],
          transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, size: { x: 2, y: 2 } },
        },
        {
          id: 'matte-target', name: 'matte-target', type: ItemType.sprite, delay: 0, duration: 2,
          components: [{ id: 'target-comp' }], children: [],
          transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, size: { x: 2, y: 2 } },
        },
      ],
      components: [
        { id: 'comp-runtime', dataType: DataType.CompositionComponent, item: { id: 'comp-matte' }, sceneBindings: [] },
        {
          id: 'source-comp', dataType: DataType.SpriteComponent, item: { id: 'matte-source' },
          options: { startColor: [1, 1, 1, 1] }, renderer: {},
          trackMatte: { isTrackMatte: true, alphaMaskEnabled: true },
        },
        {
          id: 'target-comp', dataType: DataType.SpriteComponent, item: { id: 'matte-target' },
          options: { startColor: [1, 0, 0, 1] }, renderer: {},
          trackMatte: { references: [{ source: { id: 'source-comp' }, inverted: true }] },
        },
      ],
      images: [], textures: [], fonts: [], plugins: [], geometries: [], materials: [], shaders: [], animations: [],
      miscs: [],
    };

    const irResult = convertGEToIR(geScene, { frameRate: 30 });
    const lottieResult = convertIRToLottie(irResult.scene);
    const schemaReport = validateLottieSchema(lottieResult.animation);
    const sourceLayer = lottieResult.animation.layers.find(
      layer => layer.nm === 'matte-source',
    ) as unknown as Record<string, unknown>;
    const targetLayer = lottieResult.animation.layers.find(
      layer => layer.nm === 'matte-target',
    ) as unknown as Record<string, unknown>;

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(lottieResult.diagnostics).toEqual([]);
    expect(sourceLayer['td']).toBe(1);
    expect(sourceLayer['hd']).toBeUndefined();
    expect(targetLayer['tt']).toBe(2);
    expect(targetLayer['tp']).toBe(sourceLayer['ind']);
  });

  it('keeps staggered GE EndBehavior.freeze trimmed strokes visible until composition outPoint in Lottie', () => {
    const geScene = {
      version: '3.8',
      type: 'ge',
      compositionId: 'comp-write-freeze',
      compositions: [{
        id: 'comp-write-freeze', name: 'WriteFreeze', duration: 3, startTime: 0, endBehavior: EndBehavior.freeze,
        previewSize: [500, 500], components: [{ id: 'comp-runtime' }],
        children: [{ id: 'stroke-1' }, { id: 'stroke-2' }],
      }],
      items: [
        {
          id: 'stroke-1', name: 'stroke-1', type: ItemType.shape, delay: 0.2, duration: 0.6,
          endBehavior: EndBehavior.freeze, components: [{ id: 'shape-1' }], children: [],
          transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
        {
          id: 'stroke-2', name: 'stroke-2', type: ItemType.shape, delay: 0.8, duration: 0.6,
          endBehavior: EndBehavior.freeze, components: [{ id: 'shape-2' }], children: [],
          transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        },
      ],
      components: [
        {
          id: 'comp-runtime', dataType: DataType.CompositionComponent, item: { id: 'comp-write-freeze' },
          sceneBindings: [
            { key: { id: 'bind-1' }, value: { id: 'shape-1' } },
            { key: { id: 'bind-2' }, value: { id: 'shape-2' } },
          ],
        },
        {
          id: 'shape-1', dataType: DataType.ShapeComponent, item: { id: 'stroke-1' },
          type: ShapePrimitiveType.Custom,
          points: [{ x: -1, y: 0 }, { x: 0, y: 0 }],
          easingIns: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          easingOuts: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          shapes: [{ close: false, indexes: [{ point: 0, easingIn: 0, easingOut: 0 }, { point: 1, easingIn: 1, easingOut: 1 }] }],
          fills: [],
          strokes: [{ type: FillType.Solid, color: { r: 0.2, g: 0.3, b: 0.8, a: 1 } }],
          strokeWidth: 0.1,
          strokeCap: LineCap.Round,
          strokeJoin: LineJoin.Round,
          strokeTrimPath: { start: 0, end: 0, offset: 0, mode: 1 },
          renderer: { renderMode: RenderMode.MESH },
        },
        {
          id: 'shape-2', dataType: DataType.ShapeComponent, item: { id: 'stroke-2' },
          type: ShapePrimitiveType.Custom,
          points: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
          easingIns: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          easingOuts: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          shapes: [{ close: false, indexes: [{ point: 0, easingIn: 0, easingOut: 0 }, { point: 1, easingIn: 1, easingOut: 1 }] }],
          fills: [],
          strokes: [{ type: FillType.Solid, color: { r: 0.2, g: 0.3, b: 0.8, a: 1 } }],
          strokeWidth: 0.1,
          strokeCap: LineCap.Round,
          strokeJoin: LineJoin.Round,
          strokeTrimPath: { start: 0, end: 0, offset: 0, mode: 1 },
          renderer: { renderMode: RenderMode.MESH },
        },
      ],
      images: [], textures: [], fonts: [], plugins: [], geometries: [], materials: [], shaders: [], animations: [],
      miscs: [
        { id: 'bind-1', dataType: DataType.ObjectBindingTrack, children: [{ id: 'trim-track-1' }], clips: [] },
        { id: 'trim-track-1', dataType: DataType.FloatPropertyTrack, path: 'strokeTrimPath.end', children: [], clips: [{ id: 'trim-clip-1' }] },
        { id: 'trim-clip-1', dataType: DataType.FloatPropertyPlayableAsset, start: 0.2, duration: 0.6, endBehavior: EndBehavior.freeze, curveData: geBezierCurve(0, 1) },
        { id: 'bind-2', dataType: DataType.ObjectBindingTrack, children: [{ id: 'trim-track-2' }], clips: [] },
        { id: 'trim-track-2', dataType: DataType.FloatPropertyTrack, path: 'strokeTrimPath.end', children: [], clips: [{ id: 'trim-clip-2' }] },
        { id: 'trim-clip-2', dataType: DataType.FloatPropertyPlayableAsset, start: 0.8, duration: 0.6, endBehavior: EndBehavior.freeze, curveData: geBezierCurve(0, 1) },
      ],
    };

    const irResult = convertGEToIR(geScene, { frameRate: 30 });
    const lottieResult = convertIRToLottie(irResult.scene);
    const schemaReport = validateLottieSchema(lottieResult.animation);
    const layer1 = lottieResult.animation.layers.find(layer => layer.nm === 'stroke-1')!;
    const layer2 = lottieResult.animation.layers.find(layer => layer.nm === 'stroke-2')!;

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(lottieResult.diagnostics).toEqual([]);
    expect(layer1.ip).toBe(6);
    expect(layer1.op).toBe(90);
    expect(layer2.ip).toBe(24);
    expect(layer2.op).toBe(90);
  });

  it('converts a host GE containing an embedded multi-page sprite-sheet Precomp to valid Lottie with natural imageDimensions', () => {
    const geResult = convertIRToGE({
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'host',
      assets: [
        { id: 'bg-img', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/bg.png' } },
        { id: 'sheet-0', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/sheet-0.png' } },
        { id: 'sheet-1', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/sheet-1.png' } },
      ],
      compositions: [
        {
          id: 'host',
          name: 'HostBanner',
          width: 750,
          height: 1624,
          frameRate: 30,
          inPoint: 0,
          outPoint: 120,
          endBehavior: 'loop',
          layers: [
            {
              id: 'bg',
              name: 'Background',
              type: 'image',
              time: { inFrame: 0, outFrame: 120 },
              visible: true,
              localBounds: { x: 0, y: 0, width: 750, height: 1624 },
              transform: {
                position: { type: 'static', value: [375, 812, 0] },
                anchor: { type: 'static', value: [375, 812, 0] },
              },
              content: { assetId: 'bg-img' },
            },
            {
              id: 'hero-precomp',
              name: 'HeroSprite',
              type: 'precomp',
              time: { inFrame: 0, outFrame: 120, sourceStartFrame: 0 },
              visible: true,
              localBounds: { x: 0, y: 0, width: 400, height: 400 },
              transform: {
                position: { type: 'static', value: [375, 800, 0] },
                anchor: { type: 'static', value: [200, 200, 0] },
                scale: { type: 'static', value: [0.625, 0.625, 1] },
              },
              content: { compositionId: 'sprite-sub', clipToBounds: false, endBehavior: 'loop' },
            },
          ],
        },
        {
          id: 'sprite-sub',
          name: 'SpriteSub',
          width: 400,
          height: 400,
          frameRate: 24,
          inPoint: 0,
          outPoint: 48,
          endBehavior: 'loop',
          layers: [
            {
              id: 'sp0',
              name: 'sprite_00',
              type: 'image',
              time: { inFrame: 0, outFrame: 24 },
              endBehavior: 'destroy',
              visible: true,
              localBounds: { x: 0, y: 0, width: 400, height: 400 },
              transform: {
                position: { type: 'static', value: [200, 200, 0] },
                anchor: { type: 'static', value: [200, 200, 0] },
              },
              content: {
                assetId: 'sheet-0',
                spriteSheet: { rows: 5, columns: 5, totalFrames: 24, animate: true, loop: false },
              },
            },
            {
              id: 'sp1',
              name: 'sprite_01',
              type: 'image',
              time: { inFrame: 23.16, outFrame: 48 },
              endBehavior: 'freeze',
              visible: true,
              localBounds: { x: 0, y: 0, width: 400, height: 400 },
              transform: {
                position: { type: 'static', value: [200, 200, 0] },
                anchor: { type: 'static', value: [200, 200, 0] },
              },
              content: {
                assetId: 'sheet-1',
                spriteSheet: { rows: 5, columns: 5, totalFrames: 24, animate: true, loop: false },
              },
            },
          ],
        },
      ],
    });

    const irResult = convertGEToIR(geResult.scene as unknown as Record<string, unknown>, { frameRate: 30 });
    const lottieResult = convertIRToLottie(irResult.scene, {
      imageDimensions: {
        'https://cdn.example.com/sheet-0.png': { width: 2048, height: 2048 },
        'https://cdn.example.com/sheet-1.png': { width: 2048, height: 2048 },
      },
    });
    const schemaReport = validateLottieSchema(lottieResult.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(lottieResult.animation.w).toBe(750);
    expect(lottieResult.animation.h).toBe(1624);

    const sheetAssets = ((lottieResult.animation.assets ?? []) as unknown as Array<Record<string, unknown>>)
      .filter(asset => typeof asset['p'] === 'string' && String(asset['p']).includes('sheet-'));

    expect(sheetAssets).toHaveLength(2);
    for (const asset of sheetAssets) {
      expect(asset['w']).toBe(2048);
      expect(asset['h']).toBe(2048);
      expect(asset['pr']).toBeUndefined();
    }
  });
});
