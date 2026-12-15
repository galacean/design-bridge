import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BezierCurve } from '@galacean/effects';
import type { IRComposition, IRLayer, IRShape } from '@galacean/animation-ir';
import { IREndBehavior, IRPaintType, IRShapePrimitiveType } from '@galacean/animation-ir';
import { getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { validateIRScene } from '@galacean/animation-ir/validator';
import {
  type BezierKeyframeValue, BezierKeyframeType, DataType, EndBehavior, FillType,
  ItemType, ValueType,
} from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE, get2dTo3dRatio, updateGEToIRPreservedData } from '../../src';
import { createTestIRScene, migrateTestLayerAsset, type TestIRLayerOverrides } from '../test-ir';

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

function createComposition(layers: IRLayer[], overrides?: Partial<IRComposition>): IRComposition {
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
    ...overrides,
  };
}

function createSingleShapeGEScene(
  shape: IRShape,
  options?: { name?: string; outFrame?: number },
): { geScene: Record<string, unknown>; shapeComp: Record<string, unknown>; ratio: number } {
  const comp = createComposition([
    createMinimalLayer({
      orderIndex: 0,
      name: options?.name ?? 'shape-layer',
      type: 'shape',
      time: { inFrame: 0, outFrame: options?.outFrame ?? 30 },
      content: { shapes: [shape] },
    }),
  ]);
  const geScene = convertIRToGE(createTestIRScene(comp)).scene as unknown as Record<string, unknown>;
  const shapeComp = findComponentByType(geScene, DataType.ShapeComponent)!;

  return { geScene, shapeComp, ratio: get2dTo3dRatio(comp.width, comp.height) };
}

function findComponentByType(
  geScene: Record<string, unknown>,
  dataType: DataType,
): Record<string, unknown> | undefined {
  return (geScene['components'] as Array<Record<string, unknown>>).find(c => c['dataType'] === dataType);
}

function scalarCurve(startValue: number, endValue: number, startTime = 0, endTime = 1): [ValueType, BezierKeyframeValue[]] {
  const timeSpan = endTime - startTime;

  return [
    ValueType.BEZIER_CURVE,
    [
      [BezierKeyframeType.EASE_OUT, [startTime, startValue, startTime + timeSpan / 3, startValue]],
      [BezierKeyframeType.EASE_IN, [startTime + (timeSpan * 2) / 3, endValue, endTime, endValue]],
    ],
  ];
}

function easedCurve(
  v0: number,
  v1: number,
  ox: number,
  oy: number,
  ix: number,
  iy: number,
): [ValueType, BezierKeyframeValue[]] {
  return [
    ValueType.BEZIER_CURVE,
    [
      [BezierKeyframeType.EASE_OUT, [0, v0, ox, v0 + (v1 - v0) * oy]],
      [BezierKeyframeType.EASE_IN, [ix, v0 + (v1 - v0) * iy, 1, v1]],
    ],
  ];
}

function linearScalarCurve(v0: number, v1: number): [ValueType, BezierKeyframeValue[]] {
  return easedCurve(v0, v1, 1 / 3, 1 / 3, 2 / 3, 2 / 3);
}

interface AttachedPropertyTrackSpec {
  id: string;
  trackType: DataType;
  path: string;
  clips: Array<{
    id: string;
    assetType: DataType;
    start: number;
    duration: number;
    curveData: unknown;
    endBehavior?: EndBehavior;
  }>;
}

function attachShapePropertyTracks(
  geScene: Record<string, unknown>,
  bindingId: string,
  tracks: AttachedPropertyTrackSpec[],
): void {
  const shapeComp = findComponentByType(geScene, DataType.ShapeComponent)!;
  const rootComp = findComponentByType(geScene, DataType.CompositionComponent)!;
  const bindings = rootComp['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }>;
  const miscs = geScene['miscs'] as Array<Record<string, unknown>>;
  const itemTrack = miscs.find(m => m['id'] === bindings[0].key.id)!;

  for (const track of tracks) {
    for (const clip of track.clips) {
      miscs.push({
        id: clip.id,
        dataType: clip.assetType,
        start: clip.start,
        duration: clip.duration,
        endBehavior: clip.endBehavior ?? EndBehavior.freeze,
        curveData: clip.curveData,
      });
    }
    miscs.push({
      id: track.id,
      dataType: track.trackType,
      path: track.path,
      children: [],
      clips: track.clips.map(clip => ({ id: clip.id })),
    });
  }
  miscs.push({
    id: bindingId,
    dataType: DataType.ObjectBindingTrack,
    children: tracks.map(track => ({ id: track.id })),
    clips: [],
  });
  (itemTrack['children'] as Array<{ id: string }>).push({ id: bindingId });
  bindings.push({ key: { id: bindingId }, value: { id: String(shapeComp['id']) } });
}

function readTrackClipCurveData(geScene: Record<string, unknown>, path: string, clipIndex = 0): unknown {
  const miscById = new Map(
    (geScene['miscs'] as Array<Record<string, unknown>>).map(m => [String(m['id']), m]),
  );
  const track = Array.from(miscById.values()).find(m => m['path'] === path);

  expect(track).toBeDefined();
  const clipRefs = track!['clips'] as Array<{ id: string }>;
  const resolvedIndex = clipIndex < 0 ? clipRefs.length + clipIndex : clipIndex;

  return miscById.get(clipRefs[resolvedIndex].id)?.['curveData'];
}

function getFirstImportedShape(geScene: Record<string, unknown>, frameRate = 30): {
  imported: ReturnType<typeof convertGEToIR>;
  shape: IRShape;
} {
  const imported = convertGEToIR(geScene, { frameRate });

  expect(validateIRScene(imported.scene).errors).toEqual([]);
  const comp = getIRSceneEntryComposition(imported.scene);
  const layer = comp.layers[0];

  expect(layer?.type).toBe('shape');
  if (layer?.type !== 'shape') {
    throw new Error('expected shape layer');
  }

  return { imported, shape: layer.content.shapes[0] };
}

describe('GE shape timeline round-trip', () => {
  it('round-trips animated multi-subpath morphing, synchronous trimPath, and per-contour GE transforms', () => {
    const irComp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'morph-trim-shape',
        type: 'shape',
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Custom,
              position: {
                type: 'keyframed',
                keyframes: [{ frame: 0, value: [0, 0] }, { frame: 90, value: [30, -20] }],
              },
              customPaths: {
                type: 'keyframed',
                keyframes: [
                  {
                    frame: 0,
                    value: [
                      {
                        points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 25, y: 40 }],
                        inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                        outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                        closed: true,
                      },
                      {
                        points: [{ x: 80, y: 0 }, { x: 120, y: 0 }],
                        inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                        outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                        closed: false,
                      },
                    ],
                  },
                  {
                    frame: 90,
                    value: [
                      {
                        points: [{ x: 0, y: 0 }, { x: 80, y: 10 }, { x: 25, y: 60 }],
                        inTangents: [{ x: 0, y: 0 }, { x: -5, y: 0 }, { x: 0, y: 0 }],
                        outTangents: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 0 }],
                        closed: true,
                      },
                      {
                        points: [{ x: 80, y: 0 }, { x: 150, y: 20 }],
                        inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                        outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                        closed: false,
                      },
                    ],
                  },
                ],
              },
              trimPath: {
                start: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 90, value: 0.3 }] },
                end: { type: 'keyframed', keyframes: [{ frame: 0, value: 0.5 }, { frame: 90, value: 1 }] },
                offset: { type: 'static', value: 0.25 },
                mode: 'sequential',
              },
              fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0.4, 0.2, 1] } }],
              strokes: [
                {
                  paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
                  width: { type: 'keyframed', keyframes: [{ frame: 0, value: 2 }, { frame: 90, value: 8 }] },
                  cap: 'round',
                  join: 'miter',
                },
              ],
            },
          ],
        },
      }),
    ]);

    const geScene = convertIRToGE(createTestIRScene(irComp)).scene as unknown as Record<string, unknown>;
    const { imported, shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (shape.primitiveType !== IRShapePrimitiveType.Custom) {
      throw new Error('expected custom shape');
    }
    expect(shape.customPaths.type).toBe('keyframed');
    if (shape.customPaths.type === 'keyframed') {
      expect(shape.customPaths.keyframes).toHaveLength(2);
      expect(shape.customPaths.keyframes[1].value).toHaveLength(2);
      expect(shape.customPaths.keyframes[1].value[0].points[1].x).toBeCloseTo(80, 1);
      expect(shape.customPaths.keyframes[1].value[1].points[1].x).toBeCloseTo(150, 1);
    }
    expect(shape.trimPath).toMatchObject({
      mode: 'sequential',
      offset: { type: 'static', value: 0.25 },
      start: { type: 'keyframed' },
      end: { type: 'keyframed' },
    });
    expect(shape.strokes[0]?.width.type).toBe('keyframed');

    // Re-export with preservedData must not duplicate ShapeComponent ObjectBindingTracks.
    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const compComp = findComponentByType(reExported, DataType.CompositionComponent);
    const shapeComp = findComponentByType(reExported, DataType.ShapeComponent);
    const bindingsForShape = (
      compComp?.['sceneBindings'] as Array<{ key: { id: string }; value: { id: string } }>
    ).filter(b => b.value.id === shapeComp?.['id']);

    expect(bindingsForShape).toHaveLength(1);
  });

  it('maps delayed single-clip GE shape PropertyTracks by clip timing and preserves multi-clip and looping tracks', () => {
    const baseRect: IRShape = {
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
      position: { type: 'static', value: [0, 0] },
    };

    // Case A: 90-frame layer (3s at 30fps) with a single 1..2s clip on shape.width -> frames 30..60.
    const delayed = createSingleShapeGEScene(baseRect, { name: 'clip-timing-rect', outFrame: 90 });

    attachShapePropertyTracks(delayed.geScene, 'delayed-comp-binding-track', [
      {
        id: 'delayed-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'delayed-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 1,
            duration: 1,
            curveData: scalarCurve(100 * delayed.ratio, 200 * delayed.ratio),
          },
        ],
      },
    ]);

    const { shape: delayedRect } = getFirstImportedShape(delayed.geScene, 30);

    expect(delayedRect.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (delayedRect.primitiveType === IRShapePrimitiveType.Rectangle) {
      expect(delayedRect.width).toMatchObject({
        type: 'keyframed',
        keyframes: [
          { frame: 30, value: expect.closeTo(100, 2) },
          { frame: 60, value: expect.closeTo(200, 2) },
        ],
      });
    }

    // Case B: Multi-clip tracks (which sum in GE TrackMixerPlayable) and EndBehavior.restart looping clips
    // stay unconsumed in preservedData.componentTimeline and round-trip losslessly.
    const multi = createSingleShapeGEScene(baseRect, { name: 'clip-timing-rect', outFrame: 90 });

    attachShapePropertyTracks(multi.geScene, 'multi-comp-binding-track', [
      {
        id: 'width-multi-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'width-clip-1',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1.5,
            curveData: scalarCurve(100 * multi.ratio, 200 * multi.ratio),
          },
          {
            id: 'width-clip-2',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 1.5,
            duration: 1.5,
            curveData: scalarCurve(200 * multi.ratio, 300 * multi.ratio),
          },
        ],
      },
      {
        id: 'loop-height-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.height',
        clips: [
          {
            id: 'loop-height-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            endBehavior: EndBehavior.restart,
            curveData: scalarCurve(100 * multi.ratio, 180 * multi.ratio),
          },
        ],
      },
    ]);

    const { imported: multiImported, shape: multiShape } = getFirstImportedShape(multi.geScene, 30);

    expect(multiShape.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (multiShape.primitiveType === IRShapePrimitiveType.Rectangle) {
      expect(multiShape.width).toEqual({ type: 'static', value: expect.closeTo(100, 2) });
      expect(multiShape.height).toEqual({ type: 'static', value: expect.closeTo(100, 2) });
    }

    const exported = convertIRToGE(multiImported.scene, {
      preservedData: multiImported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const miscs = exported['miscs'] as Array<Record<string, unknown>>;
    const widthTrack = miscs.find(m => m['path'] === 'shape.width');
    const heightTrack = miscs.find(m => m['path'] === 'shape.height');
    const heightClipId = (heightTrack?.['clips'] as Array<{ id: string }> | undefined)?.[0]?.id;
    const heightClip = miscs.find(m => m['id'] === heightClipId);

    expect((widthTrack?.['clips'] as unknown[] | undefined)?.length).toBe(2);
    expect(heightClip?.['endBehavior']).toBe(EndBehavior.restart);
  });

  it('applies per-contour CustomShape.transform to animated vertex and tangent tracks alongside stationary vertices', () => {
    const { geScene, shapeComp, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            points: [{ x: 10, y: 0 }, { x: 25, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
            closed: false,
          },
        ],
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    });
    const contours = shapeComp['shapes'] as Array<Record<string, unknown>>;

    contours[0]['transform'] = {
      position: { x: 100 * ratio, y: 0, z: 0 },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 2, y: 2, z: 1 },
    };

    attachShapePropertyTracks(geScene, 'contour-xf-comp-track', [
      {
        id: 'pt1-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.1',
        clips: [
          {
            id: 'pt1-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [scalarCurve(25 * ratio, 50 * ratio), scalarCurve(0, 0)]],
          },
        ],
      },
      {
        id: 'out1-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.easingOuts.1',
        clips: [
          {
            id: 'out1-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [scalarCurve(5 * ratio, 10 * ratio), scalarCurve(0, 0)]],
          },
        ],
      },
    ]);

    const { shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (shape.primitiveType === IRShapePrimitiveType.Custom && shape.customPaths.type === 'keyframed') {
      const kf0 = shape.customPaths.keyframes[0].value[0];
      const kf1 = shape.customPaths.keyframes[shape.customPaths.keyframes.length - 1].value[0];

      expect(kf0.points[0].x).toBeCloseTo(120, 2);
      expect(kf1.points[0].x).toBeCloseTo(120, 2);
      expect(kf0.points[1].x).toBeCloseTo(150, 2);
      expect(kf1.points[1].x).toBeCloseTo(200, 2);
      expect(kf0.outTangents[1].x).toBeCloseTo(10, 2);
      expect(kf1.outTangents[1].x).toBeCloseTo(20, 2);
    } else {
      throw new Error('expected keyframed custom shape');
    }
  });

  it('preserves per-channel color easing across GE -> IR -> GE when RGB and Alpha use different easings', () => {
    const { geScene } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });
    const rSource = easedCurve(1, 0, 0.7, 0.05, 0.9, 0.25);
    const gSource = scalarCurve(0, 0);
    const bSource = easedCurve(0, 1, 0.7, 0.05, 0.9, 0.25);
    const aSource = linearScalarCurve(1, 0.5);
    const expectedMidR = new BezierCurve(rSource[1]).getValue(0.5);
    const expectedMidB = new BezierCurve(bSource[1]).getValue(0.5);
    const expectedMidA = new BezierCurve(aSource[1]).getValue(0.5);

    attachShapePropertyTracks(geScene, 'color-eased-comp-track', [
      {
        id: 'color-eased-track',
        trackType: DataType.ColorPropertyTrack,
        path: 'fills.0.color',
        clips: [
          {
            id: 'color-eased-clip',
            assetType: DataType.ColorPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.COLOR_CURVE, [rSource, gSource, bSource, aSource]],
          },
        ],
      },
    ]);

    const imported = convertGEToIR(geScene, { frameRate: 30 });
    const reExported = convertIRToGE(imported.scene).scene as unknown as Record<string, unknown>;
    const [rOut, gOut, bOut, aOut] = (
      readTrackClipCurveData(reExported, 'fills.0.color') as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];

    expect(new BezierCurve(rOut[1]).getValue(0.5)).toBeCloseTo(expectedMidR, 3);
    expect(new BezierCurve(gOut[1]).getValue(0.5)).toBeCloseTo(0, 4);
    expect(new BezierCurve(bOut[1]).getValue(0.5)).toBeCloseTo(expectedMidB, 3);
    expect(new BezierCurve(aOut[1]).getValue(0.5)).toBeCloseTo(expectedMidA, 3);

    // Sub-case B: R (ease-in) and B (ease-out) differ -> stays losslessly in preservedData.componentTimeline.
    const distinctBSource = easedCurve(0, 1, 0.1, 0.75, 0.3, 0.95);
    const expectedDistinctMidB = new BezierCurve(distinctBSource[1]).getValue(0.5);
    const colorClipObj = (geScene['miscs'] as Array<Record<string, unknown>>).find(
      m => m['id'] === 'color-eased-clip',
    )!;

    colorClipObj['curveData'] = [ValueType.COLOR_CURVE, [rSource, gSource, distinctBSource, aSource]];
    const { imported: importedDistinct, shape: distinctShape } = getFirstImportedShape(geScene, 30);

    expect(distinctShape.fills[0]).toMatchObject({
      type: IRPaintType.Solid,
      color: { type: 'static', value: [1, 0, 0, 1] },
    });
    const reExportedDistinct = convertIRToGE(importedDistinct.scene, {
      preservedData: importedDistinct.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const [rDist, , bDist, aDist] = (
      readTrackClipCurveData(reExportedDistinct, 'fills.0.color') as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];

    expect(new BezierCurve(rDist[1]).getValue(0.5)).toBeCloseTo(expectedMidR, 5);
    expect(new BezierCurve(bDist[1]).getValue(0.5)).toBeCloseTo(expectedDistinctMidB, 5);
    expect(new BezierCurve(aDist[1]).getValue(0.5)).toBeCloseTo(expectedMidA, 5);
  });

  it('reconstructs animated cornerRadius when GE rectangle dimensions animate with static roundness percentage', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 200 },
      cornerRadius: { type: 'static', value: 10 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
      strokes: [],
    });

    attachShapePropertyTracks(geScene, 'rect-w-comp-track', [
      {
        id: 'rect-w-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'rect-w-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(100 * ratio, 200 * ratio),
          },
        ],
      },
    ]);

    const { imported, shape: rectShape } = getFirstImportedShape(geScene, 30);

    expect(rectShape.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (rectShape.primitiveType !== IRShapePrimitiveType.Rectangle) {
      throw new Error('expected rectangle shape');
    }
    expect(rectShape.cornerRadius?.type).toBe('keyframed');
    if (rectShape.cornerRadius?.type === 'keyframed') {
      const kfs = rectShape.cornerRadius.keyframes;

      expect(kfs[0].value).toBeCloseTo(10, 2);
      expect(kfs[kfs.length - 1].value).toBeCloseTo(20, 2);
    }

    const reExported = convertIRToGE(imported.scene).scene as unknown as Record<string, unknown>;
    const outWidthCurve = new BezierCurve(
      (readTrackClipCurveData(reExported, 'shape.width') as [number, BezierKeyframeValue[]])[1],
    );
    const outRoundTrack = (reExported['miscs'] as Array<Record<string, unknown>>).find(
      m => m['path'] === 'shape.roundness',
    );
    const midRoundPct = outRoundTrack == null
      ? (findComponentByType(reExported, DataType.ShapeComponent)?.['roundness'] as number)
      : new BezierCurve(
          (readTrackClipCurveData(reExported, 'shape.roundness') as [number, BezierKeyframeValue[]])[1],
        ).getValue(0.5);
    const midMaxRadiusPx = 0.5 * Math.min(outWidthCurve.getValue(0.5) / ratio, 200);
    const midCornerPx = (midRoundPct / 100) * midMaxRadiusPx;

    expect(midCornerPx).toBeCloseTo(15, 2);
  });

  it('retains mismatched per-channel tracks losslessly in preservedData while consuming compatible tracks', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });
    const steepRCurve = easedCurve(1, 0, 0.01, 1, 0.01, 1);
    const linearBCurve = linearScalarCurve(0, 1);
    const steepPosXCurve = easedCurve(0, 100 * ratio, 0.01, 1, 0.01, 1);
    const linearPosYCurve = linearScalarCurve(0, 50 * ratio);
    const expectedRAt1Over60 = new BezierCurve(steepRCurve[1]).getValue(1 / 60);
    const expectedPosXAt1Over60 = new BezierCurve(steepPosXCurve[1]).getValue(1 / 60);

    attachShapePropertyTracks(geScene, 'steep-comp-binding-track', [
      {
        id: 'steep-color-track',
        trackType: DataType.ColorPropertyTrack,
        path: 'fills.0.color',
        clips: [
          {
            id: 'steep-color-clip',
            assetType: DataType.ColorPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.COLOR_CURVE, [steepRCurve, scalarCurve(0, 0), linearBCurve, scalarCurve(1, 1)]],
          },
        ],
      },
      {
        id: 'steep-pos-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.transform.position',
        clips: [
          {
            id: 'steep-pos-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [steepPosXCurve, linearPosYCurve]],
          },
        ],
      },
      {
        id: 'normal-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'normal-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: scalarCurve(100 * ratio, 140 * ratio),
          },
        ],
      },
    ]);

    const { imported, shape: rect } = getFirstImportedShape(geScene, 30);

    expect(rect.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (rect.primitiveType === IRShapePrimitiveType.Rectangle) {
      expect(rect.width.type).toBe('keyframed');
      expect(rect.fills[0]).toMatchObject({
        type: IRPaintType.Solid,
        color: { type: 'static', value: [1, 0, 0, 1] },
      });
      expect(rect.position).toEqual({ type: 'static', value: [0, 0] });
    }

    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const [rOut] = (
      readTrackClipCurveData(reExported, 'fills.0.color') as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];
    const [posXOut] = (
      readTrackClipCurveData(reExported, 'shape.transform.position') as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];

    expect(expectedRAt1Over60).toBeCloseTo(0.4646, 3);
    expect(new BezierCurve(rOut[1]).getValue(1 / 60)).toBeCloseTo(expectedRAt1Over60, 5);
    expect(new BezierCurve(posXOut[1]).getValue(1 / 60)).toBeCloseTo(expectedPosXAt1Over60, 5);
  });

  it('preserves raw CustomShape geometry, indexes, contour transform, and component transform on vertex track fallback', () => {
    const { geScene, shapeComp, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            closed: false,
            points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          },
        ],
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    });
    const shapeItem = (geScene['items'] as Array<Record<string, unknown>>).find(
      item => item['type'] === ItemType.shape,
    )!;
    const baseItemPosX = ((shapeItem['transform'] as Record<string, unknown>)['position'] as { x: number }).x;

    shapeComp['points'] = [{ x: 10 * ratio, y: 0 }, { x: 50 * ratio, y: 0 }];
    shapeComp['easingIns'] = [{ x: 0, y: 0 }];
    delete shapeComp['easingOuts'];
    shapeComp['shapes'] = [
      {
        close: false,
        indexes: [
          { point: 1, easingIn: 0, easingOut: 0 },
          { point: 0, easingIn: 0, easingOut: 0 },
        ],
        transform: {
          position: { x: 100 * ratio, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 2, y: 2, z: 1 },
        },
      },
    ];
    shapeComp['transform'] = {
      position: { x: 30 * ratio, y: 0, z: 0 },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };

    const steepVertexXCurve = easedCurve(50 * ratio, 100 * ratio, 0.01, 1, 0.01, 1);
    const linearVertexYCurve = linearScalarCurve(0, 40 * ratio);
    const steepCompPosXCurve = easedCurve(30 * ratio, 80 * ratio, 0.01, 1, 0.01, 1);
    const expectedRawVertexXAt1Over60 = new BezierCurve(steepVertexXCurve[1]).getValue(1 / 60) / ratio;
    const expectedTransformedVertexXAt1Over60 = 2 * expectedRawVertexXAt1Over60 + 100;

    attachShapePropertyTracks(geScene, 'steep-vertex-binding-track', [
      {
        id: 'steep-vertex-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.1',
        clips: [
          {
            id: 'steep-vertex-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [steepVertexXCurve, linearVertexYCurve]],
          },
        ],
      },
      {
        id: 'steep-shape-pos-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.transform.position',
        clips: [
          {
            id: 'steep-shape-pos-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [steepCompPosXCurve, linearVertexYCurve]],
          },
        ],
      },
    ]);

    const { imported, shape: customShape } = getFirstImportedShape(geScene, 30);

    expect(customShape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (customShape.primitiveType === IRShapePrimitiveType.Custom) {
      expect(customShape.customPaths.type).toBe('static');
      if (customShape.customPaths.type === 'static') {
        expect(customShape.customPaths.value[0].points[0].x).toBeCloseTo(200, 4);
        expect(customShape.customPaths.value[0].points[1].x).toBeCloseTo(120, 4);
      }
      expect(customShape.position).toEqual({ type: 'static', value: [30, 0] });
    }

    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const outShapeComp = findComponentByType(reExported, DataType.ShapeComponent)!;
    const outShapeItem = (reExported['items'] as Array<Record<string, unknown>>).find(
      item => item['type'] === ItemType.shape,
    )!;
    const outItemPosX = ((outShapeItem['transform'] as Record<string, unknown>)['position'] as { x: number }).x;

    expect(outItemPosX).toBeCloseTo(baseItemPosX, 5);
    expect(((outShapeComp['transform'] as Record<string, unknown>)['position'] as { x: number }).x).toBeCloseTo(
      30 * ratio,
      5,
    );
    expect(outShapeComp['easingOuts']).toEqual([]);

    const outContour = (outShapeComp['shapes'] as Array<Record<string, unknown>>)[0];
    const outIndexes = outContour['indexes'] as Array<{ point: number }>;
    const outContourTransform = outContour['transform'] as { position: { x: number }; scale: { x: number } };
    const outPoints = outShapeComp['points'] as Array<{ x: number; y: number }>;

    expect(outIndexes.map(idx => idx.point)).toEqual([1, 0]);
    expect(outContourTransform.position.x).toBeCloseTo(100 * ratio, 5);
    expect(outContourTransform.scale.x).toBeCloseTo(2, 5);

    const stationaryOutX =
      (outContourTransform.scale.x * outPoints[outIndexes[1].point].x + outContourTransform.position.x) / ratio;
    const [vertexXOut] = (
      readTrackClipCurveData(reExported, 'shape.points.1') as [number, Array<[number, BezierKeyframeValue[]]>]
    )[1];
    const sampledRawOutX = new BezierCurve(vertexXOut[1]).getValue(1 / 60);
    const effectiveVertexXAt1Over60 =
      (outContourTransform.scale.x * sampledRawOutX + outContourTransform.position.x) / ratio;

    expect(stationaryOutX).toBeCloseTo(120, 4);
    expect(expectedTransformedVertexXAt1Over60).toBeCloseTo(253.5, 1);
    expect(effectiveVertexXAt1Over60).toBeCloseTo(expectedTransformedVertexXAt1Over60, 5);

    const editedScene = structuredClone(imported.scene);
    const editedComp = getIRSceneEntryComposition(editedScene);
    const editedShape = (editedComp.layers[0] as Extract<IRLayer, { type: 'shape' }>).content.shapes[0];

    if (editedShape.primitiveType === IRShapePrimitiveType.Custom && editedShape.customPaths.type === 'static') {
      editedShape.customPaths.value[0].points[0].x = 240;
    }
    const invalidatedFields: string[] = [];
    const reconciledPreserved = updateGEToIRPreservedData(imported.scene, editedScene, imported.preservedData, {
      onChange: change => invalidatedFields.push(change.field),
    });

    expect(invalidatedFields).toEqual(
      expect.arrayContaining(['componentTimeline', 'customShapeGeometry', 'shapeTransform']),
    );

    const editedExport = convertIRToGE(editedScene, {
      preservedData: reconciledPreserved,
    }).scene as unknown as Record<string, unknown>;
    const editedOutComp = findComponentByType(editedExport, DataType.ShapeComponent)!;
    const editedOutContour = (editedOutComp['shapes'] as Array<Record<string, unknown>>)[0];
    const editedOutPoints = editedOutComp['points'] as Array<{ x: number; y: number }>;

    expect(editedOutContour['transform']).toBeUndefined();
    expect(editedOutPoints[0].x).toBeCloseTo(240 * ratio, 4);
  });

  it('pivots CustomShape contour transform around non-zero anchor matching GE Matrix4.compose', () => {
    const baseCustomShape: IRShape = {
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            closed: false,
            points: [{ x: 20, y: 0 }, { x: 40, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          },
        ],
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 2 },
          cap: 'butt',
          join: 'miter',
        },
      ],
    };

    // Case A: identity scale & rotation with non-zero anchor must NOT translate vertices (anchor cancels out).
    const identityCase = createSingleShapeGEScene(baseCustomShape);

    identityCase.shapeComp['points'] = [
      { x: 20 * identityCase.ratio, y: 0 },
      { x: 40 * identityCase.ratio, y: 0 },
    ];
    const identityContour = (identityCase.shapeComp['shapes'] as Array<Record<string, unknown>>)[0];

    identityContour['transform'] = {
      position: { x: 10 * identityCase.ratio, y: 0, z: 0 },
      anchor: { x: 20 * identityCase.ratio, y: 0 },
      eulerHint: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };

    const { shape: identityImported } = getFirstImportedShape(identityCase.geScene, 30);

    if (identityImported.primitiveType !== IRShapePrimitiveType.Custom || identityImported.customPaths.type !== 'static') {
      throw new Error('expected static custom shape');
    }
    expect(identityImported.customPaths.value[0].points[0].x).toBeCloseTo(30, 5);
    expect(identityImported.customPaths.value[0].points[1].x).toBeCloseTo(50, 5);

    // Case B: 2x scale + 90-degree Z rotation around anchor (20, 0) with position (10, 0).
    // Matrix4.compose pivots around anchor: p' = position + anchor + R(-90 deg) * S(2, 2) * (p - anchor).
    // At pivot (20, 0): GE (30, 0) -> IR (30, 0).
    // At (40, 0): offset (20, 0) -> scaled (40, 0) -> R(-90 deg) in GE Y-up = (0, -40) -> GE (30, -40) -> IR (30, +40).
    const scaledCase = createSingleShapeGEScene(baseCustomShape);

    scaledCase.shapeComp['points'] = [
      { x: 20 * scaledCase.ratio, y: 0 },
      { x: 40 * scaledCase.ratio, y: 0 },
    ];
    const scaledContour = (scaledCase.shapeComp['shapes'] as Array<Record<string, unknown>>)[0];

    scaledContour['transform'] = {
      position: { x: 10 * scaledCase.ratio, y: 0, z: 0 },
      anchor: { x: 20 * scaledCase.ratio, y: 0 },
      eulerHint: { x: 0, y: 0, z: 90 },
      scale: { x: 2, y: 2, z: 1 },
    };

    const { shape: scaledImported } = getFirstImportedShape(scaledCase.geScene, 30);

    if (scaledImported.primitiveType !== IRShapePrimitiveType.Custom || scaledImported.customPaths.type !== 'static') {
      throw new Error('expected static custom shape');
    }
    expect(scaledImported.customPaths.value[0].points[0].x).toBeCloseTo(30, 5);
    expect(scaledImported.customPaths.value[0].points[0].y).toBeCloseTo(0, 5);
    expect(scaledImported.customPaths.value[0].points[1].x).toBeCloseTo(30, 5);
    expect(scaledImported.customPaths.value[0].points[1].y).toBeCloseTo(40, 5);
  });

  it('reconciles delayed symmetric and asymmetric strokeTrimPath / fillTrimPath tracks accurately', () => {
    const baseTrimmedRect: IRShape = {
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      trimPath: {
        start: { type: 'static', value: 0 },
        end: { type: 'static', value: 0.2 },
        offset: { type: 'static', value: 0 },
        mode: 'simultaneous',
      },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    };

    // Case A: delayed symmetric clips (1..2s on a 3s layer) starting at 0.5 while static end is 0.2 ->
    // BOTH strokeTrimPath.end and fillTrimPath.end must prepend the initial hold (0 -> 0.2) and match!
    const symmetric = createSingleShapeGEScene(baseTrimmedRect, { outFrame: 90 });

    attachShapePropertyTracks(symmetric.geScene, 'sym-trim-binding', [
      {
        id: 'sym-stroke-end',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeTrimPath.end',
        clips: [
          {
            id: 'sym-stroke-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 1,
            duration: 1,
            curveData: linearScalarCurve(0.5, 1),
          },
        ],
      },
      {
        id: 'sym-fill-end',
        trackType: DataType.FloatPropertyTrack,
        path: 'fillTrimPath.end',
        clips: [
          {
            id: 'sym-fill-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 1,
            duration: 1,
            curveData: linearScalarCurve(0.5, 1),
          },
        ],
      },
    ]);

    const { imported: symImported, shape: symShape } = getFirstImportedShape(symmetric.geScene, 30);

    expect(symImported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(0);
    expect(symShape.trimPath?.end).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: expect.closeTo(0.2, 4), hold: true },
        { frame: 30, value: expect.closeTo(0.5, 4) },
        { frame: 60, value: expect.closeTo(1, 4) },
      ],
    });

    // Case B: asymmetric tracks on a shape with both fill & stroke -> emits warning once and keeps strokeTrimPath.
    const asymmetric = createSingleShapeGEScene(baseTrimmedRect, { outFrame: 30 });

    attachShapePropertyTracks(asymmetric.geScene, 'asym-trim-binding', [
      {
        id: 'asym-stroke-end',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeTrimPath.end',
        clips: [
          {
            id: 'asym-stroke-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(0.2, 0.9),
          },
        ],
      },
      {
        id: 'asym-fill-end',
        trackType: DataType.FloatPropertyTrack,
        path: 'fillTrimPath.end',
        clips: [
          {
            id: 'asym-fill-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(0.2, 0.4),
          },
        ],
      },
    ]);

    const { imported: asymImported, shape: asymShape } = getFirstImportedShape(asymmetric.geScene, 30);

    expect(asymImported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(1);
    expect(asymShape.trimPath?.end).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: expect.closeTo(0.2, 4) },
        { frame: 30, value: expect.closeTo(0.9, 4) },
      ],
    });

    // Case C: only strokeTrimPath.end is animated while static fillTrimPath exists -> emits asymmetric diagnostic.
    const oneSided = createSingleShapeGEScene(baseTrimmedRect, { outFrame: 30 });

    attachShapePropertyTracks(oneSided.geScene, 'onesided-trim-binding', [
      {
        id: 'onesided-stroke-end',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeTrimPath.end',
        clips: [
          {
            id: 'onesided-stroke-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(0.2, 1),
          },
        ],
      },
    ]);

    const { imported: oneSidedImported } = getFirstImportedShape(oneSided.geScene, 30);

    expect(oneSidedImported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(1);
  });

  it('maps GE paint property tracks through filtered GE-to-IR paint indices when an invalid fill is dropped', () => {
    const { geScene, shapeComp } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });
    const validSolidFill = (shapeComp['fills'] as Array<Record<string, unknown>>)[0];

    // Prepend an invalid gradient fill (missing startPoint/endPoint) at GE fills[0]; valid solid moves to fills[1].
    shapeComp['fills'] = [
      { type: FillType.GradientLinear, gradientStops: [ValueType.GRADIENT_COLOR, [[0, 1, 0, 0, 1]]] },
      validSolidFill,
    ];

    attachShapePropertyTracks(geScene, 'remapped-fill-binding', [
      {
        id: 'fill1-color-track',
        trackType: DataType.ColorPropertyTrack,
        path: 'fills.1.color',
        clips: [
          {
            id: 'fill1-color-clip',
            assetType: DataType.ColorPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [
              ValueType.COLOR_CURVE,
              [linearScalarCurve(1, 0), scalarCurve(0, 0), linearScalarCurve(0, 1), scalarCurve(1, 1)],
            ],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);

    expect(imported.diagnostics.some(d => d.code === 'GE_SHAPE_GRADIENT_ENDPOINT_MISSING')).toBe(true);
    expect(shape.fills).toHaveLength(1);
    expect(shape.fills[0]).toMatchObject({
      type: IRPaintType.Solid,
      color: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [1, 0, 0, 1] },
          { frame: 30, value: [0, 0, 1, 1] },
        ],
      },
    });
  });

  it('round-trips hold and discontinuous endValue scalar shape tracks into IR keyframes', () => {
    const irComp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'stepped-trim-and-stroke',
        type: 'shape',
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [
            {
              primitiveType: IRShapePrimitiveType.Rectangle,
              width: { type: 'static', value: 100 },
              height: { type: 'static', value: 100 },
              position: { type: 'static', value: [0, 0] },
              trimPath: {
                start: { type: 'static', value: 0 },
                end: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: 0.2, hold: true },
                    { frame: 30, value: 0.6, endValue: 0.9 },
                    { frame: 60, value: 1 },
                  ],
                },
                offset: { type: 'static', value: 0 },
                mode: 'simultaneous',
              },
              fills: [],
              strokes: [
                {
                  paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
                  width: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: 2, hold: true },
                      { frame: 30, value: 8 },
                    ],
                  },
                  cap: 'round',
                  join: 'round',
                },
              ],
            },
          ],
        },
      }),
    ]);

    const geScene = convertIRToGE(createTestIRScene(irComp)).scene as unknown as Record<string, unknown>;
    const { shape } = getFirstImportedShape(geScene, 30);

    expect(shape.trimPath?.end).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: expect.closeTo(0.2, 4), hold: true },
        { frame: 30, value: expect.closeTo(0.6, 4), endValue: expect.closeTo(0.9, 4) },
        { frame: 60, value: expect.closeTo(1, 4) },
      ],
    });
    expect(shape.strokes[0]?.width).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: expect.closeTo(2, 2), hold: true },
        { frame: 30, value: expect.closeTo(8, 2) },
      ],
    });
  });

  it('projects constant custom vertex tracks into static customPaths and preserves unmatched vertex tracks', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            closed: false,
            points: [{ x: 0, y: 0 }, { x: 20, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          },
        ],
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    });

    // Constant track overrides vertex 1 from x=20 to x=75 throughout the clip.
    attachShapePropertyTracks(geScene, 'const-vertex-binding', [
      {
        id: 'const-pt1-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.1',
        clips: [
          {
            id: 'const-pt1-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [scalarCurve(75 * ratio, 75 * ratio), scalarCurve(0, 0)]],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (shape.primitiveType !== IRShapePrimitiveType.Custom || shape.customPaths.type !== 'static') {
      throw new Error('expected static custom shape');
    }
    expect(shape.customPaths.value[0].points[1].x).toBeCloseTo(75, 4);

    // Track was consumed, so preservedData must not keep a leftover componentTimeline for it.
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerData = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id];

    expect(layerData?.componentTimeline).toBeUndefined();

    // Unmatched vertex track on a Rectangle shape must remain preserved rather than silently consumed.
    const rectCase = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });

    attachShapePropertyTracks(rectCase.geScene, 'unmatched-vertex-binding', [
      {
        id: 'unmatched-pt0-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.0',
        clips: [
          {
            id: 'unmatched-pt0-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: [ValueType.VECTOR2_CURVE, [scalarCurve(10 * ratio, 20 * ratio), scalarCurve(0, 0)]],
          },
        ],
      },
    ]);

    const { imported: rectImported } = getFirstImportedShape(rectCase.geScene, 30);
    const rectComp = getIRSceneEntryComposition(rectImported.scene);
    const rectLayerData = rectImported.preservedData.compositionBindings[rectComp.id]?.layerDataById[rectComp.layers[0].id];

    expect(rectLayerData?.componentTimeline).toBeDefined();
  });

  it('rolls back rectangle geometry tracks atomically when shape.roundness is unconsumable', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      cornerRadius: { type: 'static', value: 10 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
      strokes: [],
    });

    attachShapePropertyTracks(geScene, 'rect-atomic-binding', [
      {
        id: 'rect-atomic-width',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'rect-atomic-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(100 * ratio, 200 * ratio),
          },
        ],
      },
      {
        id: 'rect-atomic-roundness',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.roundness',
        clips: [
          {
            id: 'rect-atomic-roundness-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            endBehavior: EndBehavior.restart,
            curveData: linearScalarCurve(20, 80),
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (shape.primitiveType === IRShapePrimitiveType.Rectangle) {
      expect(shape.width.type).toBe('static');
      expect(shape.cornerRadius?.type).toBe('static');
    }

    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const miscs = reExported['miscs'] as Array<Record<string, unknown>>;

    expect(miscs.filter(m => m['path'] === 'shape.width')).toHaveLength(1);
    expect(miscs.filter(m => m['path'] === 'shape.roundness')).toHaveLength(1);
  });

  it('emits GE_SHAPE_ASYMMETRIC_TRIM_PATH for single-sided static or animated trimPath when fills and strokes coexist', () => {
    const { geScene, shapeComp } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'butt',
          join: 'miter',
        },
      ],
    });

    shapeComp['strokeTrimPath'] = { start: 0, end: 0.5, offset: 0, mode: 0 };
    delete shapeComp['fillTrimPath'];

    const { imported: staticImported } = getFirstImportedShape(geScene, 30);

    expect(staticImported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(1);

    // Animated single-sided strokeTrimPath on top of identity static trimPath also emits one diagnostic.
    shapeComp['strokeTrimPath'] = { start: 0, end: 1, offset: 0, mode: 0 };
    attachShapePropertyTracks(geScene, 'single-sided-trim-binding', [
      {
        id: 'single-sided-stroke-trim-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeTrimPath.end',
        clips: [
          {
            id: 'single-sided-stroke-trim-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(0, 1),
          },
        ],
      },
    ]);

    const { imported: animatedImported } = getFirstImportedShape(geScene, 30);

    expect(animatedImported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(1);
  });

  it('reconstructs arch-shaped cornerRadius without collapsing when endpoints round to the same 4-decimal value', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      cornerRadius: { type: 'static', value: 25 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
      strokes: [],
    });

    // At t=0: 0.5 * 100 * 50% = 25; at t=0.5: 0.5 * 150 * 37.50002% = 28.125; at t=1: 0.5 * 200 * 25.00004% = 25.00004.
    attachShapePropertyTracks(geScene, 'arch-corner-binding', [
      {
        id: 'arch-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'arch-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(100 * ratio, 200 * ratio),
          },
        ],
      },
      {
        id: 'arch-height-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.height',
        clips: [
          {
            id: 'arch-height-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(100 * ratio, 200 * ratio),
          },
        ],
      },
      {
        id: 'arch-roundness-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.roundness',
        clips: [
          {
            id: 'arch-roundness-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            curveData: linearScalarCurve(50, 25.00004),
          },
        ],
      },
    ]);

    const { shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (shape.primitiveType !== IRShapePrimitiveType.Rectangle || shape.cornerRadius?.type !== 'keyframed') {
      throw new Error('expected keyframed cornerRadius');
    }
    const peak = Math.max(...shape.cornerRadius.keyframes.map(kf => kf.value));

    expect(peak).toBeCloseTo(28.125, 2);
  });

  it('matches alternating flat-axis Vector2 keyframes and equivalent linear tangent variants cleanly', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
      strokes: [],
    });

    // L-shaped position: [0, 0] -> [100, 0] (0.33/0.67 linear) -> [100, -50] (1/3, 2/3 linear).
    const xCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE_OUT, [0, 0, 0.165, 33 * ratio]],
        [BezierKeyframeType.EASE, [0.335, 67 * ratio, 0.5, 100 * ratio, 0.665, 100 * ratio]],
        [BezierKeyframeType.EASE_IN, [0.835, 100 * ratio, 1, 100 * ratio]],
      ],
    ];
    const yCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE_OUT, [0, 0, 0.1667, 0]],
        [BezierKeyframeType.EASE, [0.3333, 0, 0.5, 0, 0.6667, (50 / 3) * ratio]],
        [BezierKeyframeType.EASE_IN, [0.8333, (100 / 3) * ratio, 1, 50 * ratio]],
      ],
    ];

    attachShapePropertyTracks(geScene, 'l-path-binding', [
      {
        id: 'l-path-pos-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.transform.position',
        clips: [
          {
            id: 'l-path-pos-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: [ValueType.VECTOR2_CURVE, [xCurve, yCurve]],
          },
        ],
      },
    ]);

    const { shape } = getFirstImportedShape(geScene, 30);

    expect(shape.position.type).toBe('keyframed');
    if (shape.position.type === 'keyframed') {
      expect(shape.position.keyframes).toHaveLength(3);
      expect(shape.position.keyframes[0].value).toEqual([0, 0]);
      expect(shape.position.keyframes[1].value[0]).toBeCloseTo(100, 1);
      expect(shape.position.keyframes[1].value[1]).toBeCloseTo(0, 1);
      expect(shape.position.keyframes[2].value[0]).toBeCloseTo(100, 1);
      expect(shape.position.keyframes[2].value[1]).toBeCloseTo(-50, 1);
    }
  });

  it('removes empty componentTimeline shells during updateGEToIRPreservedData after content edits', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });

    attachShapePropertyTracks(geScene, 'shell-prune-binding', [
      {
        id: 'shell-prune-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'shell-prune-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            endBehavior: EndBehavior.restart,
            curveData: linearScalarCurve(100 * ratio, 180 * ratio),
          },
        ],
      },
    ]);

    const { imported } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerId = comp.layers[0].id;

    expect(imported.preservedData.compositionBindings[comp.id]?.layerDataById[layerId]?.componentTimeline).toBeDefined();

    const edited = structuredClone(imported.scene);
    const editedLayer = getIRSceneEntryComposition(edited).layers[0];

    if (editedLayer.type === 'shape' && editedLayer.content.shapes[0].primitiveType === IRShapePrimitiveType.Rectangle) {
      editedLayer.content.shapes[0].width = { type: 'static', value: 140 };
    }

    const updatedPreserved = updateGEToIRPreservedData(imported.scene, edited, imported.preservedData);

    expect(updatedPreserved.compositionBindings[comp.id]?.layerDataById[layerId]?.componentTimeline).toBeUndefined();
  });

  it('retains early-ending EndBehavior.destroy clips in preservedData while consuming full-duration destroy clips', () => {
    const baseEllipse: IRShape = {
      primitiveType: IRShapePrimitiveType.Ellipse,
      xRadius: { type: 'static', value: 50 },
      yRadius: { type: 'static', value: 50 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    };
    const { geScene, ratio } = createSingleShapeGEScene(baseEllipse, { outFrame: 90 });

    attachShapePropertyTracks(geScene, 'destroy-clip-binding', [
      {
        id: 'early-destroy-rx-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.xRadius',
        clips: [
          {
            id: 'early-destroy-rx-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 1,
            endBehavior: EndBehavior.destroy,
            curveData: linearScalarCurve(50 * ratio, 100 * ratio),
          },
        ],
      },
      {
        id: 'full-destroy-ry-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.yRadius',
        clips: [
          {
            id: 'full-destroy-ry-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 3,
            endBehavior: EndBehavior.destroy,
            curveData: linearScalarCurve(50 * ratio, 90 * ratio),
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Ellipse);
    if (shape.primitiveType === IRShapePrimitiveType.Ellipse) {
      expect(shape.xRadius).toEqual({ type: 'static', value: expect.closeTo(50, 2) });
      expect(shape.yRadius.type).toBe('keyframed');
    }

    const comp = getIRSceneEntryComposition(imported.scene);
    const timeline = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id]
      ?.componentTimeline;

    expect(timeline?.objects.some(obj => obj['path'] === 'shape.xRadius')).toBe(true);
    expect(timeline?.objects.some(obj => obj['path'] === 'shape.yRadius')).toBe(false);
  });

  it('normalizes trimPath mode defaults, diagnoses static shape rotation/scale, and preserves orphan strokeWidth tracks', () => {
    const { geScene, shapeComp, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    });

    // Mode 0 vs omitted mode represent the same Simultaneous mode -> no false-positive warning.
    shapeComp['strokeTrimPath'] = { start: 0.1, end: 0.9, offset: 0, mode: 0 };
    shapeComp['fillTrimPath'] = { start: 0.1, end: 0.9, offset: 0 };
    // Non-identity static rotation/scale on ShapeComponent.transform -> GE_SHAPE_TRANSFORM_UNSUPPORTED.
    shapeComp['transform'] = {
      position: { x: 10 * ratio, y: 0, z: 0 },
      eulerHint: { x: 0, y: 0, z: 30 },
      scale: { x: 1.5, y: 1, z: 1 },
    };
    // Orphan strokeWidth track on a fill-only shape must not be consumed.
    attachShapePropertyTracks(geScene, 'orphan-sw-binding', [
      {
        id: 'orphan-sw-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeWidth',
        clips: [
          {
            id: 'orphan-sw-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 3,
            curveData: linearScalarCurve(2 * ratio, 6 * ratio),
          },
        ],
      },
    ]);

    const { imported } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const timeline = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id]
      ?.componentTimeline;

    expect(imported.diagnostics.filter(d => d.code === 'GE_SHAPE_ASYMMETRIC_TRIM_PATH')).toHaveLength(0);
    expect(imported.diagnostics.filter(d => d.code === 'GE_SHAPE_TRANSFORM_UNSUPPORTED')).toHaveLength(1);
    expect(timeline?.objects.some(obj => obj['path'] === 'strokeWidth')).toBe(true);
  });

  it('imports custom vertex morph tracks when GE encodes endpoint keyframes with BezierKeyframeType.EASE', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            closed: false,
            points: [{ x: 0, y: 0 }, { x: 40, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
          },
        ],
      },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    }, { outFrame: 60 });

    const x0 = 40 * ratio;
    const x1 = 100 * ratio;
    const easeAllXCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE, [0, 0, 0, x0, 0.3, x0]],
        [BezierKeyframeType.EASE, [0.7, x1, 1, x1, 1, x1]],
      ],
    ];
    const easeAllYCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE, [0, 0, 0, 0, 0.3, 0]],
        [BezierKeyframeType.EASE, [0.7, 0, 1, 0, 1, 0]],
      ],
    ];

    attachShapePropertyTracks(geScene, 'ease-endpoints-binding', [
      {
        id: 'ease-endpoints-pt1-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.1',
        clips: [
          {
            id: 'ease-endpoints-pt1-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: [ValueType.VECTOR2_CURVE, [easeAllXCurve, easeAllYCurve]],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerData = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id];

    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (shape.primitiveType !== IRShapePrimitiveType.Custom || shape.customPaths.type !== 'keyframed') {
      throw new Error('expected keyframed customPaths');
    }
    expect(shape.customPaths.keyframes).toHaveLength(2);
    expect(shape.customPaths.keyframes[0].value[0].points[1].x).toBeCloseTo(40, 2);
    expect(shape.customPaths.keyframes[1].value[0].points[1].x).toBeCloseTo(100, 2);
    expect(shape.customPaths.keyframes[0].outTangent).toEqual({ x: expect.closeTo(0.3, 4), y: expect.closeTo(0, 4) });
    expect(shape.customPaths.keyframes[1].inTangent).toEqual({ x: expect.closeTo(0.7, 4), y: expect.closeTo(1, 4) });
    expect(layerData?.componentTimeline).toBeUndefined();
    expect(layerData?.customShapeGeometry).toBeUndefined();
  });

  it('imports GE LINE, AUTO, HOLD, mixed EASE/LINE, and clamped-X Bezier curves matching runtime evaluation', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      trimPath: {
        start: { type: 'static', value: 0 },
        end: { type: 'static', value: 0 },
        offset: { type: 'static', value: 0 },
        mode: 'simultaneous',
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    }, { outFrame: 60 });

    // Mixed EASE_OUT -> LINE -> EASE_IN curve (matching GE getControlPoints 1/10th handle rule).
    const mixedEaseLineCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE_OUT, [0, 0, 0.2, 0]],
        [BezierKeyframeType.LINE, [0.5, 0.4]],
        [BezierKeyframeType.EASE_IN, [0.85, 1, 1, 1]],
      ],
    ];
    // Explicit HOLD (with EASE_IN + LINE marks) curve.
    const holdCurve: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.EASE_OUT, [0, 2 * ratio, 0.15, 2 * ratio]],
        [BezierKeyframeType.HOLD, [0.35, 6 * ratio, 0.5, 6 * ratio], BezierKeyframeType.EASE_IN],
        [BezierKeyframeType.HOLD, [0.75, 10 * ratio], BezierKeyframeType.LINE],
        [BezierKeyframeType.LINE, [1, 14 * ratio]],
      ],
    ];
    // Out-of-range horizontal control points (clamped to [0, 1] by GE buildBezierEasing).
    const clampedXWidthCurve: [ValueType.BEZIER_CURVE, unknown[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.AUTO, [0, 100 * ratio, 0, 100 * ratio, -0.05, 120 * ratio]],
        [BezierKeyframeType.AUTO, [1.05, 180 * ratio, 1, 200 * ratio, 1, 200 * ratio]],
      ],
    ];

    attachShapePropertyTracks(geScene, 'relaxed-bezier-binding', [
      {
        id: 'mixed-trim-end-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeTrimPath.end',
        clips: [
          {
            id: 'mixed-trim-end-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: mixedEaseLineCurve,
          },
        ],
      },
      {
        id: 'hold-stroke-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'strokeWidth',
        clips: [
          {
            id: 'hold-stroke-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: holdCurve,
          },
        ],
      },
      {
        id: 'clamped-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'clamped-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: clampedXWidthCurve,
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerData = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id];

    expect(layerData?.componentTimeline).toBeUndefined();
    expect(shape.trimPath?.end?.type).toBe('keyframed');
    expect(shape.strokes[0]?.width.type).toBe('keyframed');
    expect(shape.primitiveType === IRShapePrimitiveType.Rectangle ? shape.width.type : undefined).toBe('keyframed');

    const reExported = convertIRToGE(imported.scene).scene as unknown as Record<string, unknown>;
    const checks: Array<{ path: string; orig: BezierKeyframeValue[]; tol: number }> = [
      { path: 'strokeTrimPath.end', orig: mixedEaseLineCurve[1], tol: 1e-3 },
      { path: 'strokeWidth', orig: holdCurve[1], tol: 1e-3 },
      { path: 'shape.width', orig: clampedXWidthCurve[1] as BezierKeyframeValue[], tol: 1e-3 },
    ];

    for (const check of checks) {
      const origCurve = new BezierCurve(check.orig);
      const outCurve = new BezierCurve(
        (readTrackClipCurveData(reExported, check.path) as [number, BezierKeyframeValue[]])[1],
      );

      for (const t of [0, 0.1, 0.25, 0.45, 0.6, 0.8, 0.95, 1]) {
        expect(Math.abs(outCurve.getValue(t) - origCurve.getValue(t))).toBeLessThan(check.tol);
      }
    }
  });

  it('imports ValueType.CONSTANT, ValueType.LINE, ValueType.CURVE, and single-keyframe sub-channels on shape tracks', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      position: { type: 'static', value: [0, 0] },
      fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
      strokes: [],
    }, { outFrame: 60 });

    attachShapePropertyTracks(geScene, 'valuetype-variants-binding', [
      {
        id: 'line-width-track',
        trackType: DataType.FloatPropertyTrack,
        path: 'shape.width',
        clips: [
          {
            id: 'line-width-clip',
            assetType: DataType.FloatPropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: [ValueType.LINE, [[0, 100 * ratio], [0.5, 160 * ratio], [1, 200 * ratio]]],
          },
        ],
      },
      {
        id: 'mixed-vec2-pos-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.transform.position',
        clips: [
          {
            id: 'mixed-vec2-pos-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: [
              ValueType.VECTOR2_CURVE,
              [
                [ValueType.LINE, [[0, 0], [1, 80 * ratio]]],
                [ValueType.CONSTANT, -20 * ratio],
              ],
            ],
          },
        ],
      },
      {
        id: 'single-kf-color-track',
        trackType: DataType.ColorPropertyTrack,
        path: 'fills.0.color',
        clips: [
          {
            id: 'single-kf-color-clip',
            assetType: DataType.ColorPropertyPlayableAsset,
            start: 0,
            duration: 2,
            curveData: [
              ValueType.COLOR_CURVE,
              [
                [ValueType.BEZIER_CURVE, [[BezierKeyframeType.LINE, [0, 0.2]]]],
                [ValueType.LINE, [[0, 0.1], [1, 0.9]]],
                [ValueType.CONSTANT, 0.5],
                1,
              ],
            ],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerData = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id];

    expect(layerData?.componentTimeline).toBeUndefined();
    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Rectangle);
    if (shape.primitiveType === IRShapePrimitiveType.Rectangle) {
      expect(shape.width).toMatchObject({
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: expect.closeTo(100, 2) },
          { frame: 30, value: expect.closeTo(160, 2) },
          { frame: 60, value: expect.closeTo(200, 2) },
        ],
      });
    }
    expect(shape.position).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: [expect.closeTo(0, 2), expect.closeTo(20, 2)] },
        { frame: 60, value: [expect.closeTo(80, 2), expect.closeTo(20, 2)] },
      ],
    });
    expect(shape.fills[0]).toMatchObject({
      type: IRPaintType.Solid,
      color: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [0.2, 0.1, 0.5, 1] },
          { frame: 60, value: [0.2, 0.9, 0.5, 1] },
        ],
      },
    });
  });

  it('aligns vertex morph channels across interior flat holds, linear splits, 4-decimal jitter, and empty sibling tracks', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Custom,
      position: { type: 'static', value: [0, 0] },
      customPaths: {
        type: 'static',
        value: [
          {
            closed: false,
            points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 40, y: 0 }],
            inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
            outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
          },
        ],
      },
      fills: [],
      strokes: [
        {
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: 'round',
          join: 'round',
        },
      ],
    }, { outFrame: 90 });

    // Point 1: moves linearly 0 -> 1/3 (with 4-decimal time 0.3333 -> frame 29.997) then holds flat to 1.0 (3 keys).
    const pt1X: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.LINE, [0, 20 * ratio]],
        [BezierKeyframeType.LINE, [0.3333, 60 * ratio]],
        [BezierKeyframeType.LINE, [1, 60 * ratio]],
      ],
    ];
    // Point 2: moves linearly across [0, 0.3334, 0.6667, 1] (4 keys, 0.009-frame rounding jitter at 1/3 + extra knot at 2/3).
    const pt2X: [ValueType.BEZIER_CURVE, BezierKeyframeValue[]] = [
      ValueType.BEZIER_CURVE,
      [
        [BezierKeyframeType.LINE, [0, 40 * ratio]],
        [BezierKeyframeType.LINE, [0.3334, 80 * ratio]],
        [BezierKeyframeType.LINE, [0.6667, 120 * ratio]],
        [BezierKeyframeType.LINE, [1, 100 * ratio]],
      ],
    ];
    // Point 2 Y: simple 2-keyframe linear [0 -> 1] (gets losslessly split at 1/3 and 2/3).
    const pt2Y: [ValueType.LINE, [number, number][]] = [ValueType.LINE, [[0, 0], [1, 90 * ratio]]];

    attachShapePropertyTracks(geScene, 'aligned-morph-binding', [
      {
        id: 'empty-pt0-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.0',
        clips: [],
      },
      {
        id: 'aligned-pt1-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.1',
        clips: [
          {
            id: 'aligned-pt1-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 3,
            curveData: [ValueType.VECTOR2_CURVE, [pt1X, [ValueType.CONSTANT, 0]]],
          },
        ],
      },
      {
        id: 'aligned-pt2-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'shape.points.2',
        clips: [
          {
            id: 'aligned-pt2-clip',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 3,
            curveData: [ValueType.VECTOR2_CURVE, [pt2X, pt2Y]],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const comp = getIRSceneEntryComposition(imported.scene);
    const layerData = imported.preservedData.compositionBindings[comp.id]?.layerDataById[comp.layers[0].id];

    expect(layerData?.componentTimeline).toBeUndefined();
    expect(layerData?.customShapeGeometry).toBeUndefined();
    expect(shape.primitiveType).toBe(IRShapePrimitiveType.Custom);
    if (shape.primitiveType !== IRShapePrimitiveType.Custom || shape.customPaths.type !== 'keyframed') {
      throw new Error('expected keyframed customPaths');
    }
    expect(shape.customPaths.keyframes).toHaveLength(4);
    expect(shape.customPaths.keyframes[1].value[0].points[1].x).toBeCloseTo(60, 1);
    expect(shape.customPaths.keyframes[2].value[0].points[1].x).toBeCloseTo(60, 1);
    expect(shape.customPaths.keyframes[2].value[0].points[2].x).toBeCloseTo(120, 1);
    expect(shape.customPaths.keyframes[2].value[0].points[2].y).toBeCloseTo(-60, 1);
    expect(shape.customPaths.keyframes[3].value[0].points[2].y).toBeCloseTo(-90, 1);
  });

  it('rolls back both anisotropic linear gradient endpoint tracks atomically when one track cannot combine', () => {
    const gradShape: IRShape = {
      primitiveType: IRShapePrimitiveType.Rectangle,
      position: { type: 'static', value: [0, 0] },
      width: { type: 'static', value: 200 },
      height: { type: 'static', value: 100 },
      fills: [{
        type: IRPaintType.LinearGradient,
        gradientStart: { type: 'static', value: [-100, -50] },
        gradientEnd: { type: 'static', value: [100, 50] },
        gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
      }],
      strokes: [],
    };
    const { geScene } = createSingleShapeGEScene(gradShape, { outFrame: 30 });

    attachShapePropertyTracks(geScene, 'aniso-grad-binding', [
      {
        id: 'grad-start-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'fills.0.startPoint',
        clips: [{
          id: 'grad-start-clip',
          assetType: DataType.Vector2PropertyPlayableAsset,
          start: 0,
          duration: 1,
          // Steep cubic-bezier X vs linear Y exceeds 2D shared-schedule tolerance so combinedStart is undefined.
          curveData: [ValueType.VECTOR2_CURVE, [easedCurve(0, 0.5, 0.001, 1, 0.001, 1), linearScalarCurve(0, 1)]],
        }],
      },
      {
        id: 'grad-end-track',
        trackType: DataType.Vector2PropertyTrack,
        path: 'fills.0.endPoint',
        clips: [{
          id: 'grad-end-clip',
          assetType: DataType.Vector2PropertyPlayableAsset,
          start: 0,
          duration: 1,
          curveData: [ValueType.VECTOR2_CURVE, [linearScalarCurve(1, 0.8), linearScalarCurve(1, 0.8)]],
        }],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const fill = shape.fills[0];

    expect(fill.type).toBe(IRPaintType.LinearGradient);
    if (fill.type === IRPaintType.LinearGradient) {
      expect(fill.gradientStart.type).toBe('static');
      expect(fill.gradientEnd.type).toBe('static');
    }

    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const miscs = reExported['miscs'] as Array<Record<string, unknown>>;

    expect(miscs.filter(m => m['path'] === 'fills.0.startPoint')).toHaveLength(1);
    expect(miscs.filter(m => m['path'] === 'fills.0.endPoint')).toHaveLength(1);
  });

  it('skips anisotropic linear gradient startPoint commit when sibling endPoint has multi-clip track', () => {
    const gradShape: IRShape = {
      primitiveType: IRShapePrimitiveType.Rectangle,
      position: { type: 'static', value: [0, 0] },
      width: { type: 'static', value: 200 },
      height: { type: 'static', value: 100 },
      fills: [{
        type: IRPaintType.LinearGradient,
        gradientStart: { type: 'static', value: [-100, -50] },
        gradientEnd: { type: 'static', value: [100, 50] },
        gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
      }],
      strokes: [],
    };
    const { geScene } = createSingleShapeGEScene(gradShape, { outFrame: 30 });

    attachShapePropertyTracks(geScene, 'aniso-grad-multiclip-binding', [
      {
        id: 'grad-start-track-single',
        trackType: DataType.Vector2PropertyTrack,
        path: 'fills.0.startPoint',
        clips: [{
          id: 'grad-start-clip-single',
          assetType: DataType.Vector2PropertyPlayableAsset,
          start: 0,
          duration: 1,
          curveData: [ValueType.VECTOR2_CURVE, [linearScalarCurve(0, 0.2), linearScalarCurve(0, 0.2)]],
        }],
      },
      {
        id: 'grad-end-track-multi',
        trackType: DataType.Vector2PropertyTrack,
        path: 'fills.0.endPoint',
        clips: [
          {
            id: 'grad-end-clip-1',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0,
            duration: 0.5,
            curveData: [ValueType.VECTOR2_CURVE, [linearScalarCurve(1, 0.8), linearScalarCurve(1, 0.8)]],
          },
          {
            id: 'grad-end-clip-2',
            assetType: DataType.Vector2PropertyPlayableAsset,
            start: 0.5,
            duration: 0.5,
            curveData: [ValueType.VECTOR2_CURVE, [linearScalarCurve(0.8, 0.6), linearScalarCurve(0.8, 0.6)]],
          },
        ],
      },
    ]);

    const { imported, shape } = getFirstImportedShape(geScene, 30);
    const fill = shape.fills[0];

    expect(fill.type).toBe(IRPaintType.LinearGradient);
    if (fill.type === IRPaintType.LinearGradient) {
      expect(fill.gradientStart.type).toBe('static');
      expect(fill.gradientEnd.type).toBe('static');
    }

    const reExported = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const miscs = reExported['miscs'] as Array<Record<string, unknown>>;

    expect(miscs.filter(m => m['path'] === 'fills.0.startPoint')).toHaveLength(1);
    expect(miscs.filter(m => m['path'] === 'fills.0.endPoint')).toHaveLength(1);
  });

  it('compensates gradient UV tracks for non-degenerate animated shape bounds and avoids collapse on zero-start bounds', () => {
    // 1. Non-degenerate animated width (`100 -> 200`) with static LinearGradient `[-50, 0] -> [50, 0]`:
    //    UV must adjust from `0..1` at frame 0 to `0.25..0.75` at frame 30 and round-trip back to `[-50, 0] -> [50, 0]`.
    const expandingComp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'expanding-gradient-rect',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Rectangle,
            position: { type: 'static', value: [0, 0] },
            width: {
              type: 'keyframed',
              keyframes: [{ frame: 0, value: 100 }, { frame: 30, value: 200 }],
            },
            height: { type: 'static', value: 100 },
            fills: [{
              type: IRPaintType.LinearGradient,
              gradientStart: { type: 'static', value: [-50, 0] },
              gradientEnd: { type: 'static', value: [50, 0] },
              gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
            }],
            strokes: [],
          }],
        },
      }),
    ]);
    const expandingGE = convertIRToGE(createTestIRScene(expandingComp));
    const expandingMiscs = expandingGE.scene.miscs as unknown as Array<Record<string, unknown>>;

    expect(expandingMiscs.some(m => m['path'] === 'fills.0.startPoint')).toBe(true);
    expect(expandingMiscs.some(m => m['path'] === 'fills.0.endPoint')).toBe(true);
    expect(expandingGE.diagnostics.some(d => d.code === 'GE_SHAPE_GRADIENT_BOUNDS_APPROXIMATED')).toBe(false);

    const { shape: reimportedExpanding } = getFirstImportedShape(
      expandingGE.scene as unknown as Record<string, unknown>,
      30,
    );
    const reimportedFill = reimportedExpanding.fills[0];

    expect(reimportedFill.type).toBe(IRPaintType.LinearGradient);
    if (reimportedFill.type === IRPaintType.LinearGradient) {
      const startStart = reimportedFill.gradientStart.type === 'static'
        ? reimportedFill.gradientStart.value
        : reimportedFill.gradientStart.keyframes[0].value;
      const startEnd = reimportedFill.gradientStart.type === 'static'
        ? reimportedFill.gradientStart.value
        : reimportedFill.gradientStart.keyframes[reimportedFill.gradientStart.keyframes.length - 1].value;
      const endEnd = reimportedFill.gradientEnd.type === 'static'
        ? reimportedFill.gradientEnd.value
        : reimportedFill.gradientEnd.keyframes[reimportedFill.gradientEnd.keyframes.length - 1].value;

      expect(startStart[0]).toBeCloseTo(-50, 1);
      expect(startEnd[0]).toBeCloseTo(-50, 1);
      expect(endEnd[0]).toBeCloseTo(50, 1);
    }

    // 2. Zero-width start (`0 -> 200`) must not permanently collapse `endPoint` onto `startPoint`.
    const zeroStartComp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'zero-start-gradient-rect',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Rectangle,
            position: { type: 'static', value: [0, 0] },
            width: {
              type: 'keyframed',
              keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: 200 }],
            },
            height: { type: 'static', value: 100 },
            fills: [{
              type: IRPaintType.LinearGradient,
              gradientStart: { type: 'static', value: [-100, 0] },
              gradientEnd: { type: 'static', value: [100, 0] },
              gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
            }],
            strokes: [],
          }],
        },
      }),
    ]);
    const zeroStartGE = convertIRToGE(createTestIRScene(zeroStartComp));
    const zeroShapeComp = (zeroStartGE.scene.components as unknown as Array<Record<string, unknown>>).find(
      c => c['dataType'] === DataType.ShapeComponent,
    );
    const zeroFill = (zeroShapeComp?.['fills'] as Array<{
      startPoint: { x: number; y: number };
      endPoint: { x: number; y: number };
    }>)?.[0];

    expect(zeroFill?.startPoint.x).toBeCloseTo(0, 4);
    expect(zeroFill?.endPoint.x).toBeCloseTo(1, 4);
    expect(zeroStartGE.diagnostics.some(d => d.code === 'GE_SHAPE_GRADIENT_BOUNDS_APPROXIMATED')).toBe(true);
  });

  it('samples single-epoch gradient paint opacity at epoch.inFrame rather than pre-inFrame keyframes[0]', () => {
    const comp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'delayed-single-epoch-gradient',
        type: 'shape',
        time: { inFrame: 30, outFrame: 60 },
        transform: {
          opacity: {
            type: 'keyframed',
            keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: 1 }, { frame: 60, value: 1 }],
          },
        },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Rectangle,
            position: { type: 'static', value: [0, 0] },
            width: { type: 'static', value: 100 },
            height: { type: 'static', value: 100 },
            fills: [{
              type: IRPaintType.LinearGradient,
              gradientStart: { type: 'static', value: [-50, 0] },
              gradientEnd: { type: 'static', value: [50, 0] },
              gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
            }],
            strokes: [],
          }],
        },
      }),
    ]);
    const result = convertIRToGE(createTestIRScene(comp));
    const shapeComp = (result.scene.components as unknown as Array<Record<string, unknown>>).find(
      c => c['dataType'] === DataType.ShapeComponent,
    );
    const stops = ((shapeComp?.['fills'] as Array<{ gradientStops?: [number, number[][]] }>)?.[0])?.gradientStops?.[1];

    expect(stops?.[0]?.[4]).toBeCloseTo(1, 3);
  });

  it('reconstructs animated IR pixel gradient endpoints for GE static-UV gradients on animated-bounds shapes', () => {
    const { geScene, ratio } = createSingleShapeGEScene({
      primitiveType: IRShapePrimitiveType.Rectangle,
      position: { type: 'static', value: [0, 0] },
      width: { type: 'static', value: 100 },
      height: { type: 'static', value: 100 },
      fills: [{
        type: IRPaintType.LinearGradient,
        gradientStart: { type: 'static', value: [-50, 0] },
        gradientEnd: { type: 'static', value: [50, 0] },
        gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
      }],
      strokes: [],
    }, { outFrame: 30 });

    // Animate width 100 -> 200 while keeping GE gradient startPoint/endPoint UV completely static (0..1).
    attachShapePropertyTracks(geScene, 'static-uv-animated-width-binding', [{
      id: 'width-track',
      trackType: DataType.FloatPropertyTrack,
      path: 'shape.width',
      clips: [{
        id: 'width-clip',
        assetType: DataType.FloatPropertyPlayableAsset,
        start: 0,
        duration: 1,
        curveData: linearScalarCurve(100 * ratio, 200 * ratio),
      }],
    }]);

    const { shape } = getFirstImportedShape(geScene, 30);
    const fill = shape.fills[0];

    expect(fill.type).toBe(IRPaintType.LinearGradient);
    if (fill.type === IRPaintType.LinearGradient) {
      expect(fill.gradientStart.type).toBe('keyframed');
      expect(fill.gradientEnd.type).toBe('keyframed');
      if (fill.gradientStart.type === 'keyframed' && fill.gradientEnd.type === 'keyframed') {
        expect(fill.gradientStart.keyframes[0].value[0]).toBeCloseTo(-50, 1);
        expect(fill.gradientStart.keyframes[fill.gradientStart.keyframes.length - 1].value[0]).toBeCloseTo(-100, 1);
        expect(fill.gradientEnd.keyframes[0].value[0]).toBeCloseTo(50, 1);
        expect(fill.gradientEnd.keyframes[fill.gradientEnd.keyframes.length - 1].value[0]).toBeCloseTo(100, 1);
      }
    }
  });

  it('keeps final-segment hold bounds intact on tau=1 when fitting gradient UV for custom path morphs', () => {
    const makeSquare = (half: number) => [{
      closed: true,
      points: [
        { x: -half, y: -half },
        { x: half, y: -half },
        { x: half, y: half },
        { x: -half, y: half },
      ],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    }];
    const comp = createComposition([
      createMinimalLayer({
        orderIndex: 0,
        name: 'held-custom-morph-gradient',
        type: 'shape',
        time: { inFrame: 0, outFrame: 30 },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [0, 0] },
            customPaths: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: makeSquare(50), hold: true },
                { frame: 30, value: makeSquare(100) },
              ],
            },
            fills: [{
              type: IRPaintType.LinearGradient,
              gradientStart: { type: 'static', value: [-50, 0] },
              gradientEnd: { type: 'static', value: [50, 0] },
              gradientStops: { type: 'static', value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]] },
            }],
            strokes: [],
          }],
        },
      }),
    ]);
    const exported = convertIRToGE(createTestIRScene(comp));
    const startTrack = (exported.scene.miscs as unknown as Array<Record<string, unknown>>).find(
      m => m['path'] === 'fills.0.startPoint',
    );
    const clipId = ((startTrack?.['clips'] as Array<{ id: string }> | undefined)?.[0])?.id;
    const asset = (exported.scene.miscs as unknown as Array<Record<string, unknown>>).find(m => m['id'] === clipId);
    const xCurve = ((asset?.['curveData'] as [number, [[number, unknown], unknown]] | undefined)?.[1])?.[0];

    expect(xCurve).toBeDefined();
    // On [0, 30) the custom path is held at half=50 so gradientStart x=-50 maps to UV x=0 across the entire span,
    // jumping to UV x=0.25 only at frame 30 (t=1).
    const bezier = new BezierCurve(xCurve![1] as ConstructorParameters<typeof BezierCurve>[0]);

    expect(bezier.getValue(0)).toBeCloseTo(0, 3);
    expect(bezier.getValue(0.5)).toBeCloseTo(0, 3);
    expect(bezier.getValue(0.99)).toBeCloseTo(0, 3);
    expect(bezier.getValue(1)).toBeCloseTo(0.25, 3);
  });
});
