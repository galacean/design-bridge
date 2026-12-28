import { describe, expect, it } from 'vitest';
import {
  ANIMATION_IR_SCHEMA_VERSION, IREndBehavior, IRMaskMode, IRMatteMode, IRPaintType,
  IRShapePrimitiveType, IRTrimPathMode, type IRComposition, type IRScene,
} from '@galacean/animation-ir';
import { createIRScene } from '@galacean/animation-ir/adapter';
import {
  convertIRToLottie,
  convertLottieToIR,
  LOTTIE_CONVERTER_ERROR_CODES,
  LottieConverterError,
} from '@galacean/lottie-ir';
import { validateLottieSchema } from '../../helpers/lottie-schema';

function makeRootComposition(overrides: Partial<IRComposition> = {}): IRComposition {
  return {
    id: 'root',
    name: 'root-comp',
    width: 360,
    height: 240,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
    ...overrides,
  };
}

describe('convertIRToLottie', () => {
  it('validates input scene and options boundaries', () => {
    expect(() => convertIRToLottie({} as IRScene)).toThrowError(LottieConverterError);
    try {
      convertIRToLottie({} as IRScene);
    } catch (error) {
      expect((error as LottieConverterError).code).toBe(LOTTIE_CONVERTER_ERROR_CODES.IR_VALIDATION_FAILED);
    }

    const validScene = createIRScene(makeRootComposition());

    expect(() => convertIRToLottie(validScene, null as unknown as Record<string, never>)).toThrowError(TypeError);
  });

  it('converts 2D and 3D transform keyframes with temporal, spatial, hold, and discontinuous segments', () => {
    const scene = createIRScene(makeRootComposition({
      backgroundColor: [0.1, 0.2, 0.3, 1],
      layers: [
        {
          id: 'card-3d',
          name: 'card-3d',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: -20, y: -10, width: 100.4, height: 50.2 },
          content: { color: [1, 0.5, 0, 0.5] },
          blendMode: 'screen',
          transform: {
            anchor: { type: 'static', value: [30, 15, 0] },
            position: {
              type: 'keyframed',
              keyframes: [
                {
                  frame: 0,
                  value: [50, 60, 0],
                  outTangent: { x: 0.33, y: 0 },
                  spatialOut: [20, -10, 5],
                },
                {
                  frame: 30,
                  value: [200, 120, 40],
                  inTangent: { x: 0.67, y: 1 },
                  spatialIn: [-20, 10, -5],
                  hold: true,
                },
                {
                  frame: 60,
                  value: [260, 140, 0],
                },
              ],
            },
            scale: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [1, 1, 1], endValue: [1.5, 1.5, 1] },
                { frame: 30, value: [0.8, 0.8, 1] },
              ],
            },
            rotation: {
              x: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: 0, outTangent: { x: 0.25, y: 0.1 } },
                  { frame: 60, value: 180, inTangent: { x: 0.75, y: 0.9 } },
                ],
              },
              y: { type: 'static', value: -30 },
              z: { type: 'static', value: 15 },
            },
            opacity: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0 },
                { frame: 30, value: 1 },
              ],
            },
          },
        },
      ],
    }));

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(result.animation.ddd).toBe(1);
    expect(result.animation.layers).toHaveLength(2);
    expect(result.animation.layers[1]?.nm).toBe('__background__');

    const cardLayer = result.animation.layers[0] as unknown as Record<string, unknown>;
    const ks = cardLayer['ks'] as Record<string, Record<string, unknown>>;

    expect(cardLayer['ddd']).toBe(1);
    expect(cardLayer['bm']).toBe(2);
    expect(ks['r']).toBeUndefined();
    expect(ks['or']).toEqual({ a: 0, k: [0, 0, 0] });
    expect(ks['ry']).toEqual({ a: 0, k: -30 });
    expect(ks['rz']).toEqual({ a: 0, k: 15 });

    // Temporal inTangent from frame 30 moved onto frame 0's `i`; spatial tangents attached as `to` and `ti`.
    const positionKeyframes = ks['p']['k'] as Array<Record<string, unknown>>;

    expect(positionKeyframes[0]).toMatchObject({
      t: 0,
      s: [50, 60, 0],
      o: { x: 0.33, y: 0 },
      i: { x: 0.67, y: 1 },
      to: [20, -10, 5],
      ti: [-20, 10, -5],
    });
    expect(positionKeyframes[1]).toEqual({
      t: 30,
      s: [200, 120, 40],
      h: 1,
    });

    // Translucent solid alpha (0.5) folded into opacity (max 50 instead of 100).
    const opacityKeyframes = ks['o']['k'] as Array<Record<string, unknown>>;

    expect(opacityKeyframes[1]?.['s']).toEqual([50]);
    expect(result.diagnostics.map(item => item.code)).toEqual(
      expect.arrayContaining([
        'IR_TO_LOTTIE_SOLID_ALPHA_NORMALIZED',
        'IR_TO_LOTTIE_DISCONTINUOUS_KEYFRAME_APPROXIMATED',
      ]),
    );
  });

  it('lowers sprite-sheet and rotated sourceRect image layers into clipped precompositions', () => {
    const scene = createIRScene(makeRootComposition({
      layers: [
        {
          id: 'sheet-loop',
          name: 'sheet-loop',
          type: 'image',
          visible: true,
          time: { inFrame: 10, outFrame: 50 },
          localBounds: { x: 0, y: 0, width: 64, height: 48 },
          content: {
            assetId: 'atlas-embedded',
            sourceRect: { u: 0.25, v: 0.5, width: 0.5, height: 0.5, rotated: true },
            spriteSheet: { rows: 2, columns: 2, totalFrames: 3, animate: true, loop: true, cycleFrames: 20 },
          },
          transform: {
            anchor: { type: 'static', value: [32, 24, 0] },
            position: { type: 'static', value: [180, 120, 0] },
          },
        },
      ],
    }), [
      {
        id: 'atlas-embedded',
        type: 'image',
        source: { kind: 'embedded', mimeType: 'image/png', data: 'AQIDBA==' },
      },
    ]);

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const outerLayer = result.animation.layers[0] as unknown as Record<string, unknown>;

    expect(outerLayer['ty']).toBe(0);
    expect(outerLayer['ip']).toBe(10);
    expect(outerLayer['op']).toBe(50);
    expect(outerLayer['st']).toBe(10);
    expect(outerLayer['w']).toBe(64);
    expect(outerLayer['h']).toBe(48);

    const sheetPrecomp = (result.animation.assets ?? []).find(
      asset => asset.id === outerLayer['refId'],
    ) as unknown as Record<string, unknown>;

    expect(sheetPrecomp).toBeDefined();
    expect(sheetPrecomp['w']).toBe(64);
    expect(sheetPrecomp['h']).toBe(48);

    const innerLayer = (sheetPrecomp['layers'] as Array<Record<string, unknown>>)[0];
    const innerKs = innerLayer['ks'] as Record<string, Record<string, unknown>>;

    expect(innerLayer['ty']).toBe(2);
    expect(innerKs['r']).toEqual({ a: 0, k: -90 });
    expect(innerKs['p']['a']).toBe(1);

    const stepKeyframes = innerKs['p']['k'] as Array<Record<string, unknown>>;

    // Two 20-frame cycles over a 40-frame activation interval -> wraps back to [0, 0, 0] at t=20!
    expect(stepKeyframes[0]).toEqual({ t: 0, s: [0, 0, 0], h: 1 });
    expect(stepKeyframes.some(kf => kf['t'] === 20 && JSON.stringify(kf['s']) === '[0,0,0]')).toBe(true);
  });

  it('maps precomp timing across frame rates and degrades parent-referenced unsupported layers to Null', () => {
    const scene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'main',
      assets: [],
      compositions: [
        makeRootComposition({
          id: 'main',
          frameRate: 30,
          inPoint: 0,
          outPoint: 60,
          layers: [
            {
              id: 'particle-parent',
              name: 'particle-parent',
              type: 'particle',
              visible: true,
              time: { inFrame: 0, outFrame: 60 },
              localBounds: { x: 0, y: 0, width: 50, height: 50 },
              content: {
                maxParticles: 10,
                startLifetime: { type: 'constant', value: 15 },
                emission: { rateOverTime: { type: 'constant', value: 5 } },
              },
              transform: { position: { type: 'static', value: [100, 50, 0] } },
            },
            {
              id: 'particle-leaf',
              name: 'particle-leaf',
              type: 'particle',
              visible: true,
              time: { inFrame: 0, outFrame: 60 },
              localBounds: { x: 0, y: 0, width: 50, height: 50 },
              content: {
                maxParticles: 10,
                startLifetime: { type: 'constant', value: 15 },
                emission: { rateOverTime: { type: 'constant', value: 5 } },
              },
            },
            {
              id: 'child-precomp',
              name: 'child-precomp',
              type: 'precomp',
              parentId: 'particle-parent',
              visible: true,
              time: { inFrame: 15, outFrame: 45, sourceStartFrame: 4, stretch: 2 },
              content: { compositionId: 'sub', clipToBounds: false, endBehavior: IREndBehavior.Destroy },
            },
          ],
        }),
        makeRootComposition({
          id: 'sub',
          width: 120,
          height: 120,
          frameRate: 15,
          inPoint: 0,
          outPoint: 30,
          layers: [
            {
              id: 'sub-solid',
              type: 'solid',
              visible: true,
              time: { inFrame: 0, outFrame: 30 },
              localBounds: { x: 0, y: 0, width: 120, height: 120 },
              content: { color: [0, 0.8, 0.4, 1] },
            },
          ],
        }),
      ],
    };

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    // particle-leaf dropped; child-precomp and Null-degraded shape-parent kept.
    expect(result.animation.layers).toHaveLength(2);

    const precompLayer = result.animation.layers[0] as unknown as Record<string, unknown>;
    const parentNullLayer = result.animation.layers[1] as unknown as Record<string, unknown>;

    expect(parentNullLayer['ty']).toBe(3);
    expect(precompLayer['parent']).toBe(parentNullLayer['ind']);
    // stretch=2, parentFps=30, sourceFps=15 => sr = 2 * (30/15) = 4; st = 15 - 4 * 4 = -1
    expect(precompLayer['sr']).toBe(4);
    expect(precompLayer['st']).toBe(-1);

    expect(result.diagnostics.map(item => item.code)).toEqual(
      expect.arrayContaining([
        'IR_TO_LOTTIE_UNSUPPORTED_LAYER_AS_PARENT_NULL',
        'IR_TO_LOTTIE_UNSUPPORTED_LAYER_TYPE',
        'IR_TO_LOTTIE_PRECOMP_CLIP_FORCED',
      ]),
    );

    // Re-importing the exported Lottie back into IR succeeds cleanly.
    const roundTripped = convertLottieToIR(result.animation);

    expect(roundTripped.scene.compositions).toHaveLength(2);
  });

  it('exports IRMask stacks across modes and inversion with quantized bounds alignment', () => {
    const scene = createIRScene(makeRootComposition({
      layers: [
        {
          id: 'masked-solid',
          name: 'masked-solid',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 10, y: 20, width: 100.5, height: 50.25 },
          content: { color: [0.2, 0.6, 1, 1] },
          masks: [
            {
              mode: IRMaskMode.Add,
              path: {
                closed: true,
                points: [{ x: 10, y: 20 }, { x: 110.5, y: 20 }, { x: 60.25, y: 70.25 }],
                inTangents: [{ x: 0, y: 0 }, { x: -10.05, y: 0 }, { x: 5.025, y: -5.025 }],
                outTangents: [{ x: 10.05, y: 0 }, { x: 0, y: 0 }, { x: -5.025, y: -5.025 }],
              },
            },
            {
              mode: IRMaskMode.Subtract,
              inverted: true,
              path: {
                closed: true,
                points: [{ x: 30.1, y: 30.05 }, { x: 50.2, y: 30.05 }, { x: 50.2, y: 50.15 }, { x: 30.1, y: 50.15 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
              },
            },
            {
              mode: IRMaskMode.Intersect,
              path: {
                closed: true,
                points: [{ x: 10, y: 20 }, { x: 110.5, y: 20 }, { x: 110.5, y: 70.25 }, { x: 10, y: 70.25 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
              },
            },
          ],
        },
      ],
    }));

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(result.diagnostics).toEqual([]);

    const layer = result.animation.layers[0] as unknown as Record<string, unknown>;
    const masksProperties = layer['masksProperties'] as Array<Record<string, unknown>>;

    expect(layer['hasMask']).toBe(true);
    expect(masksProperties).toHaveLength(3);
    // width 100.5 -> sw 101 (fx = 100.5 / 101), height 50.25 -> sh 50 (fy = 50.25 / 50)
    expect(masksProperties[0]).toMatchObject({
      inv: false,
      mode: 'a',
      o: { a: 0, k: 100 },
      pt: {
        a: 0,
        k: {
          c: true,
          v: [[0, 0], [101, 0], [50.5, 50]],
          i: [[0, 0], [-10.1, 0], [5.05, -5]],
          o: [[10.1, 0], [0, 0], [-5.05, -5]],
        },
      },
    });
    expect(masksProperties[1]).toMatchObject({ inv: true, mode: 's' });
    expect(masksProperties[2]).toMatchObject({ inv: false, mode: 'i' });

    const roundTripped = convertLottieToIR(result.animation);

    expect(roundTripped.scene.compositions[0].layers[0]?.masks).toHaveLength(3);
  });

  it('exports pure-IR track mattes across modes, inversion, visibility, fan-in, and missing sources', () => {
    const makeSolid = (
      id: string,
      visible: boolean,
      matte?: { sourceLayerId: string; mode: IRMatteMode; inverted?: boolean },
    ) => ({
      id,
      name: id,
      type: 'solid' as const,
      visible,
      time: { inFrame: 0, outFrame: 60 },
      localBounds: { x: 0, y: 0, width: 100, height: 100 },
      content: { color: [1, 1, 1, 1] as [number, number, number, number] },
      ...(matte != null && { matte }),
    });

    const scene = createIRScene(makeRootComposition({
      layers: [
        makeSolid('target-luma-inv', true, {
          sourceLayerId: 'visible-source',
          mode: IRMatteMode.Luminance,
          inverted: true,
        }),
        makeSolid('visible-source', true),
        makeSolid('target-geom', true, {
          sourceLayerId: 'hidden-source',
          mode: IRMatteMode.Geometry,
        }),
        makeSolid('target-alpha-inv', true, {
          sourceLayerId: 'hidden-source',
          mode: IRMatteMode.Alpha,
          inverted: true,
        }),
        makeSolid('hidden-source', false),
        {
          id: 'particle-source',
          name: 'particle-source',
          type: 'particle',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: {
            maxParticles: 10,
            startLifetime: { type: 'constant', value: 30 },
            emission: { rateOverTime: { type: 'constant', value: 5 } },
          },
        },
        makeSolid('target-dropped-source', true, {
          sourceLayerId: 'particle-source',
          mode: IRMatteMode.Alpha,
        }),
      ],
    }));

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);
    const byName = new Map(
      result.animation.layers.map(layer => [layer.nm, layer as unknown as Record<string, unknown>] as const),
    );

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(result.diagnostics.map(d => d.code)).toEqual([
      'IR_TO_LOTTIE_UNSUPPORTED_LAYER_TYPE',
      'IR_TO_LOTTIE_UNSUPPORTED_MATTE',
    ]);

    const hiddenSource = byName.get('hidden-source')!;
    const visibleSource = byName.get('visible-source')!;

    expect(hiddenSource['td']).toBe(1);
    expect(hiddenSource['hd']).toBeUndefined();
    expect(visibleSource['td']).toBeUndefined();

    expect(byName.get('target-alpha-inv')).toMatchObject({ tt: 2, tp: hiddenSource['ind'] });
    expect(byName.get('target-geom')).toMatchObject({ tt: 1, tp: hiddenSource['ind'] });
    expect(byName.get('target-luma-inv')).toMatchObject({ tt: 4, tp: visibleSource['ind'] });
    expect(byName.get('target-dropped-source')?.['tt']).toBeUndefined();

    const roundTripped = convertLottieToIR(result.animation);
    const layers = roundTripped.scene.compositions[0].layers;

    expect(layers.find(layer => layer.name === 'target-alpha-inv')?.matte).toMatchObject({
      mode: IRMatteMode.Alpha,
      inverted: true,
    });
    expect(layers.find(layer => layer.name === 'target-luma-inv')?.matte).toMatchObject({
      mode: IRMatteMode.Luminance,
      inverted: true,
    });
  });

  it('extends Lottie op for freeze/continue non-precomp layers, clamps post-outFrame freeze keys, and keeps loop diagnostics', () => {
    const scene = createIRScene(makeRootComposition({
      outPoint: 90,
      layers: [
        {
          id: 'freeze-shape',
          name: 'freeze-shape',
          type: 'shape',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          endBehavior: IREndBehavior.Freeze,
          transform: {
            position: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [0, 0, 0] },
                { frame: 60, value: [120, 60, 0] },
              ],
            },
          },
          content: {
            shapes: [
              {
                primitiveType: IRShapePrimitiveType.Rectangle,
                position: { type: 'static', value: [0, 0] },
                width: { type: 'static', value: 40 },
                height: { type: 'static', value: 40 },
                trimPath: {
                  start: { type: 'static', value: 0 },
                  end: {
                    type: 'keyframed',
                    keyframes: [
                      { frame: 0, value: 0 },
                      { frame: 60, value: 1 },
                    ],
                  },
                  offset: { type: 'static', value: 0 },
                  mode: IRTrimPathMode.Simultaneous,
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
              },
            ],
          },
        },
        {
          id: 'continue-solid',
          name: 'continue-solid',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          endBehavior: IREndBehavior.Continue,
          localBounds: { x: 0, y: 0, width: 20, height: 20 },
          content: { color: [1, 0, 0, 1] },
          transform: {
            opacity: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0 },
                { frame: 60, value: 1 },
              ],
            },
          },
        },
        {
          id: 'loop-solid',
          name: 'loop-solid',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          endBehavior: IREndBehavior.Loop,
          localBounds: { x: 0, y: 0, width: 20, height: 20 },
          content: { color: [0, 1, 0, 1] },
        },
        {
          id: 'freeze-sheet',
          name: 'freeze-sheet',
          type: 'image',
          visible: true,
          time: { inFrame: 10, outFrame: 30 },
          endBehavior: IREndBehavior.Freeze,
          localBounds: { x: 0, y: 0, width: 32, height: 32 },
          content: {
            assetId: 'img-sheet',
            spriteSheet: { rows: 1, columns: 2, totalFrames: 2, animate: true, loop: true, cycleFrames: 20 },
          },
        },
      ],
    }), [
      { id: 'img-sheet', type: 'image', source: { kind: 'url', url: 'https://example.com/sheet.png' } },
    ]);

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);
    const byName = new Map(
      result.animation.layers.map(layer => [layer.nm, layer as unknown as Record<string, unknown>] as const),
    );

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    // Only the looping layer emits an end-behavior approximation diagnostic.
    expect(result.diagnostics.map(d => ({ code: d.code, sourceId: d.sourceId }))).toEqual([
      { code: 'IR_TO_LOTTIE_END_BEHAVIOR_APPROXIMATED', sourceId: 'loop-solid' },
    ]);

    const freezeShape = byName.get('freeze-shape')!;
    const freezePosKfs = ((freezeShape['ks'] as Record<string, Record<string, unknown>>)['p']['k']) as Array<Record<string, unknown>>;
    const freezeShapeGroup = (freezeShape['shapes'] as Array<Record<string, unknown>>)[0];
    const freezeTrim = (freezeShapeGroup['it'] as Array<Record<string, unknown>>).find(item => item['ty'] === 'tm')!;
    const freezeTrimEndKfs = (freezeTrim['e'] as Record<string, unknown>)['k'] as Array<Record<string, unknown>>;

    expect(freezeShape['ip']).toBe(0);
    expect(freezeShape['op']).toBe(90);
    expect(freezePosKfs[freezePosKfs.length - 1]).toMatchObject({ t: 30, s: [60, 30, 0] });
    expect(freezeTrimEndKfs[freezeTrimEndKfs.length - 1]).toMatchObject({ t: 30, s: [50] });

    const continueSolid = byName.get('continue-solid')!;
    const continueOpacityKfs = ((continueSolid['ks'] as Record<string, Record<string, unknown>>)['o']['k']) as Array<Record<string, unknown>>;

    expect(continueSolid['op']).toBe(90);
    expect(continueOpacityKfs[continueOpacityKfs.length - 1]).toMatchObject({ t: 60, s: [100] });

    expect(byName.get('loop-solid')?.['op']).toBe(30);

    const freezeSheet = byName.get('freeze-sheet')!;
    const sheetPrecomp = (result.animation.assets ?? []).find(
      asset => asset.id === freezeSheet['refId'],
    ) as unknown as { layers: Array<Record<string, unknown>> };

    expect(freezeSheet['ip']).toBe(10);
    expect(freezeSheet['op']).toBe(90);
    expect(sheetPrecomp.layers[0]?.['op']).toBeGreaterThanOrEqual(80);
  });
});
