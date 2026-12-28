import { describe, expect, it } from 'vitest';
import {
  ANIMATION_IR_SCHEMA_VERSION,
  IREndBehavior,
  IRFillRule,
  IRLineCap,
  IRLineJoin,
  IRPaintType,
  IRShapePrimitiveType,
  IRTrimPathMode,
  type IRScene,
  type IRShape,
  type IRShapeLayer,
} from '@galacean/animation-ir';
import { convertIRToLottie, convertLottieToIR, type LottieJSON } from '../../../src';
import { validateLottieSchema } from '../../helpers/lottie-schema';

function createShapeScene(shapes: IRShape[], layerOverrides: Partial<IRShapeLayer> = {}): IRScene {
  return {
    format: 'animation-ir',
    schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
    entryCompositionId: 'comp-main',
    assets: [
      {
        id: 'tex-asset',
        type: 'image',
        source: { kind: 'url', url: 'https://cdn.example.com/pattern.png' },
      },
    ],
    compositions: [
      {
        id: 'comp-main',
        name: 'Shape Export Test',
        width: 400,
        height: 300,
        frameRate: 30,
        inPoint: 0,
        outPoint: 60,
        endBehavior: IREndBehavior.Loop,
        layers: [
          {
            id: 'shape-layer-1',
            name: 'vector-layer',
            type: 'shape',
            visible: true,
            time: { inFrame: 0, outFrame: 60 },
            transform: {
              position: { type: 'static', value: [200, 150, 0] },
            },
            content: { shapes },
            ...layerOverrides,
          },
        ],
      },
    ],
  };
}

describe('convertIRToLottie shape export (ty: 4)', () => {
  it('exports static and animated rectangle, ellipse, polygon, star, and compound custom paths with valid schema', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [-60, -40] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 80, outTangent: { x: 0.4, y: 0 } },
            { frame: 30, value: 120, inTangent: { x: 0.6, y: 1 } },
          ],
        },
        height: { type: 'static', value: 50 },
        cornerRadius: { type: 'static', value: 12 },
        fillRule: IRFillRule.EvenOdd,
        fills: [
          {
            type: IRPaintType.Solid,
            color: { type: 'static', value: [0.2, 0.5, 1, 0.8] },
            opacity: { type: 'static', value: 0.5 },
          },
        ],
        strokes: [
          {
            paint: {
              type: IRPaintType.Solid,
              color: { type: 'static', value: [1, 1, 1, 1] },
            },
            width: { type: 'static', value: 4 },
            cap: IRLineCap.Round,
            join: IRLineJoin.Bevel,
          },
        ],
      },
      {
        primitiveType: IRShapePrimitiveType.Ellipse,
        position: { type: 'static', value: [60, -40] },
        xRadius: { type: 'static', value: 35 },
        yRadius: { type: 'static', value: 25 },
        fills: [
          {
            type: IRPaintType.Solid,
            color: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [1, 0, 0, 1] },
                { frame: 30, value: [0, 1, 0, 0.4] },
              ],
            },
          },
        ],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Polygon,
        position: { type: 'static', value: [-60, 50] },
        pointCount: 6,
        radius: { type: 'static', value: 30 },
        roundness: { type: 'static', value: 15 },
        fills: [
          {
            type: IRPaintType.Solid,
            color: { type: 'static', value: [0.9, 0.7, 0.1, 1] },
          },
        ],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Star,
        position: { type: 'static', value: [60, 50] },
        pointCount: 5,
        innerRadius: { type: 'static', value: 14 },
        outerRadius: { type: 'static', value: 32 },
        innerRoundness: { type: 'static', value: 10 },
        outerRoundness: { type: 'static', value: 20 },
        fills: [
          {
            type: IRPaintType.Solid,
            color: { type: 'static', value: [1, 0.4, 0.2, 1] },
          },
        ],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Custom,
        position: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: [0, 0], outTangent: { x: 0.4, y: 0 } },
            { frame: 30, value: [20, 10], inTangent: { x: 0.6, y: 1 } },
          ],
        },
        customPaths: {
          type: 'keyframed',
          keyframes: [
            {
              frame: 0,
              value: [
                {
                  points: [{ x: -20, y: -10 }, { x: 20, y: -10 }, { x: 0, y: 20 }],
                  inTangents: [{ x: 0, y: 0 }, { x: -5, y: 0 }, { x: 0, y: -5 }],
                  outTangents: [{ x: 5, y: 0 }, { x: 0, y: 5 }, { x: -5, y: 0 }],
                  closed: true,
                },
              ],
              outTangent: { x: 0.33, y: 0 },
            },
            {
              frame: 30,
              value: [
                {
                  points: [{ x: -30, y: -15 }, { x: 30, y: -15 }, { x: 0, y: 30 }],
                  inTangents: [{ x: 0, y: 0 }, { x: -5, y: 0 }, { x: 0, y: -5 }],
                  outTangents: [{ x: 5, y: 0 }, { x: 0, y: 5 }, { x: -5, y: 0 }],
                  closed: true,
                },
              ],
              inTangent: { x: 0.67, y: 1 },
              hold: true,
            },
            {
              frame: 45,
              value: [
                {
                  points: [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: true,
                },
                {
                  points: [{ x: -4, y: -4 }, { x: 4, y: 4 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: false,
                },
              ],
            },
          ],
        },
        fills: [],
        strokes: [
          {
            paint: { type: IRPaintType.Solid, color: { type: 'static', value: [0.3, 0.9, 0.6, 1] } },
            width: { type: 'static', value: 2 },
            cap: IRLineCap.Square,
            join: IRLineJoin.Miter,
          },
        ],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(exported.diagnostics).toEqual([]);

    const exportedLayer = exported.animation.layers[0] as unknown as Record<string, unknown>;
    const groups = exportedLayer['shapes'] as Array<Record<string, unknown>>;

    expect(exportedLayer['ty']).toBe(4);
    // Top-to-bottom Lottie group order reverses IR bottom-to-top shapes[0..4];
    // shapes[4] splits into 2 constant-topology epochs across frame 45 -> 6 groups total.
    expect(groups).toHaveLength(6);

    // Custom shape Epoch 1 [45, +inf) (Lottie group 0): 2 static subpaths (4-pt closed + 2-pt open)
    const epoch1Items = groups[0]['it'] as Array<Record<string, unknown>>;
    const epoch1Sh = epoch1Items.filter(item => item['ty'] === 'sh');

    expect(epoch1Sh).toHaveLength(2);
    expect((epoch1Items[epoch1Items.length - 1]['o'] as { a: number }).a).toBe(1);

    // Custom shape Epoch 0 (-inf, 45) (Lottie group 1): 1 animated subpath (3-pt closed) with scalar o/i handles!
    const epoch0Items = groups[1]['it'] as Array<Record<string, unknown>>;
    const epoch0Sh = epoch0Items.filter(item => item['ty'] === 'sh');

    expect(epoch0Sh).toHaveLength(1);
    const firstShKeyframes = (epoch0Sh[0]['ks'] as { a: number; k: Array<Record<string, unknown>> }).k;

    expect(firstShKeyframes[0]['o']).toEqual({ x: 0.33, y: 0 });
    expect(firstShKeyframes[0]['i']).toEqual({ x: 0.67, y: 1 });

    // Star (IR index 3 -> Lottie group 2) & Polygon (IR index 2 -> Lottie group 3)
    const starItem = (groups[2]['it'] as Array<Record<string, unknown>>)[0];
    const polyItem = (groups[3]['it'] as Array<Record<string, unknown>>)[0];

    expect(starItem).toMatchObject({ ty: 'sr', sy: 1, pt: { a: 0, k: 5 }, ir: { a: 0, k: 14 }, or: { a: 0, k: 32 } });
    expect(polyItem).toMatchObject({ ty: 'sr', sy: 2, pt: { a: 0, k: 6 }, or: { a: 0, k: 30 }, os: { a: 0, k: 15 } });

    // Ellipse (IR index 1 -> Lottie group 4): radii [35, 25] -> diameter [70, 50]; animated alpha -> animated o!
    const ellipseItems = groups[4]['it'] as Array<Record<string, unknown>>;

    expect(ellipseItems[0]).toMatchObject({ ty: 'el', s: { a: 0, k: [70, 50] } });
    expect((ellipseItems[1]['o'] as { a: number }).a).toBe(1);

    // Rectangle (IR index 0 -> Lottie group 5): stroke placed before fill in `it`, fillRule evenodd -> r: 2, alpha 0.8 * 0.5 = 40%
    const rectItems = groups[5]['it'] as Array<Record<string, unknown>>;

    expect(rectItems.map(item => item['ty'])).toEqual(['rc', 'st', 'fl', 'tr']);
    expect(rectItems[1]).toMatchObject({ ty: 'st', lc: 2, lj: 3, w: { a: 0, k: 4 } });
    expect(rectItems[2]).toMatchObject({ ty: 'fl', r: 2, o: { a: 0, k: 40 } });
  });

  it('exports linear and radial gradients with affine gradientTransform and reports unsupported paints', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: { type: 'static', value: 200 },
        height: { type: 'static', value: 100 },
        fills: [
          {
            type: IRPaintType.LinearGradient,
            gradientStart: { type: 'static', value: [0, 0] },
            gradientEnd: { type: 'static', value: [1, 1] },
            // Non-uniform scale (sx=100, sy=50) + translation (10, 20)
            gradientTransform: { type: 'static', value: [100, 0, 0, 50, 10, 20] },
            gradientStops: {
              type: 'static',
              value: [
                [0, 1, 0, 0, 1],
                [1, 0, 0, 1, 0.5],
              ],
            },
          },
          {
            type: IRPaintType.AngularGradient,
            gradientStart: { type: 'static', value: [0, 0] },
            gradientEnd: { type: 'static', value: [50, 0] },
            gradientStops: { type: 'static', value: [[0, 1, 1, 1, 1], [1, 0, 0, 0, 1]] },
          },
        ],
        strokes: [
          {
            paint: {
              type: IRPaintType.RadialGradient,
              gradientStart: { type: 'static', value: [0, 0] },
              gradientEnd: { type: 'static', value: [10, 0] },
              // Non-conformal elliptical stretch triggers approximation diagnostic
              gradientTransform: { type: 'static', value: [2, 0, 0, 1, 5, -5] },
              gradientStops: {
                type: 'static',
                value: [
                  [0, 1, 1, 0, 1],
                  [1, 0, 1, 1, 1],
                ],
              },
            },
            width: { type: 'static', value: 6 },
            cap: IRLineCap.Butt,
            join: IRLineJoin.Round,
          },
          {
            paint: {
              type: IRPaintType.Texture,
              assetId: 'tex-asset',
            },
            width: { type: 'static', value: 2 },
            cap: IRLineCap.Butt,
            join: IRLineJoin.Miter,
          },
        ],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const groupItems = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;
    const gs = groupItems.find(item => item['ty'] === 'gs')!;
    const gf = groupItems.find(item => item['ty'] === 'gf')!;

    // Radial gradient stroke: t=2, geometric-mean conformal radius 10 * sqrt(2), pure opaque stops -> 8 numbers
    expect(gs['t']).toBe(2);
    expect(gs['s']).toEqual({ a: 0, k: [5, -5] });
    expect(gs['e']).toEqual({ a: 0, k: [19.142136, -5] });
    expect(gs['g']).toEqual({
      p: 2,
      k: { a: 0, k: [0, 1, 1, 0, 1, 0, 1, 1] },
    });

    // Linear gradient fill: t=1, semi-transparent stop -> 8 RGB + 4 alpha = 12 numbers!
    // Exact dual-vector endpoint for M=[100,0,0,50,10,20], s=[0,0], e=[1,1]:
    // w = [1/(2*100), 1/(2*50)] = [0.005, 0.01], ||w||^2 = 0.000125 => d_L = [40, 80], e_L = [10+40, 20+80] = [50, 100]!
    // Check projection at M([1,1]) = [110, 70]: ((110-10)*40 + (70-20)*80) / (1600+6400) = 8000 / 8000 = 1!
    // Check projection at M([1,-1]) = [110, -30]: ((110-10)*40 + (-30-20)*80) / 8000 = (4000 - 4000) / 8000 = 0!
    expect(gf['t']).toBe(1);
    expect(gf['s']).toEqual({ a: 0, k: [10, 20] });
    expect(gf['e']).toEqual({ a: 0, k: [50, 100] });
    expect(gf['g']).toEqual({
      p: 2,
      k: { a: 0, k: [0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0.5] },
    });

    expect(exported.diagnostics.map(d => d.code)).toEqual([
      'IR_TO_LOTTIE_UNSUPPORTED_PAINT',
      'IR_TO_LOTTIE_ELLIPTICAL_GRADIENT_APPROXIMATED',
      'IR_TO_LOTTIE_UNSUPPORTED_PAINT',
    ]);

    // Round-trip back through convertLottieToIR produces zero paint-order warnings.
    const reimported = convertLottieToIR(exported.animation);

    expect(reimported.diagnostics).toEqual([]);
  });

  it('invalidates preserved Lottie shapes on IR shape edits and re-exports normalized ty=4 geometry', () => {
    const sourceLottie: LottieJSON = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 60,
      w: 200,
      h: 200,
      nm: 'shape-edit-roundtrip',
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 4,
          nm: 'editable-badge',
          sr: 1,
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [100, 100, 0] },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          ao: 0,
          shapes: [
            {
              ty: 'gr',
              nm: 'badge-group',
              it: [
                { ty: 'rc', d: 1, s: { a: 0, k: [60, 40] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 6 } },
                { ty: 'rd', r: { a: 0, k: 4 } },
                { ty: 'fl', c: { a: 0, k: [1, 0, 0] }, o: { a: 0, k: 100 }, r: 1 },
                {
                  ty: 'tr',
                  p: { a: 0, k: [0, 0] },
                  a: { a: 0, k: [0, 0] },
                  s: { a: 0, k: [100, 100] },
                  r: { a: 0, k: 0 },
                  o: { a: 0, k: 100 },
                },
              ],
            },
          ],
          ip: 0,
          op: 60,
          st: 0,
          bm: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(sourceLottie);
    // Unedited round-trip retains `tm` modifier via preservedData.shapes
    const uneditedExport = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const uneditedGroupItems = ((uneditedExport.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;

    expect(uneditedGroupItems.some(item => item['ty'] === 'rd')).toBe(true);

    // Edit rectangle dimensions in IR -> preservedData.shapes invalidated -> normalized rc=[120, 90] exported!
    const editedScene = structuredClone(imported.scene);
    const shapeLayer = editedScene.compositions[0].layers[0];

    if (shapeLayer.type !== 'shape' || shapeLayer.content.shapes[0]?.primitiveType !== 'rectangle') {
      throw new Error('expected rectangle shape layer');
    }
    shapeLayer.content.shapes[0].width = { type: 'static', value: 120 };
    shapeLayer.content.shapes[0].height = { type: 'static', value: 90 };

    const editedExport = convertIRToLottie(editedScene, { preservedData: imported.preservedData });
    const schemaReport = validateLottieSchema(editedExport.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const editedGroupItems = ((editedExport.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;

    expect(editedGroupItems.some(item => item['ty'] === 'rd')).toBe(false);
    expect(editedGroupItems[0]).toMatchObject({ ty: 'rc', s: { a: 0, k: [120, 90] } });
  });

  it('splits topology-changing custom paths into constant-topology group epochs safe for lottie-web', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Custom,
        position: { type: 'static', value: [0, 0] },
        customPaths: {
          type: 'keyframed',
          keyframes: [
            // Frame 0..20 (hold): 4 vertices closed
            {
              frame: 0,
              hold: true,
              value: [
                {
                  points: [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: true,
                },
              ],
            },
            // Frame 20..40 (interpolated 3 vertices closed, then endValue -> next.value jumps to 4 vertices open + 2nd subpath!)
            {
              frame: 20,
              value: [
                {
                  points: [{ x: 0, y: -12 }, { x: 12, y: 12 }, { x: -12, y: 12 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: true,
                },
              ],
              endValue: [
                {
                  points: [{ x: 0, y: -24 }, { x: 24, y: 24 }, { x: -24, y: 24 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: true,
                },
              ],
            },
            // Frame 40..60: 2 subpaths (4 vertices open + 3 vertices closed)
            {
              frame: 40,
              value: [
                {
                  points: [{ x: -20, y: 0 }, { x: -5, y: -15 }, { x: 5, y: 15 }, { x: 20, y: 0 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: false,
                },
                {
                  points: [{ x: 0, y: -6 }, { x: 6, y: 6 }, { x: -6, y: 6 }],
                  inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                  closed: true,
                },
              ],
            },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0.2, 0.2, 1] } }],
        strokes: [],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const groups = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ nm: string; it: Array<Record<string, unknown>> }>);

    expect(groups).toHaveLength(3);

    // Every animated `sh` across all groups has strictly constant vertex count and `c` flag across keyframes!
    for (const group of groups) {
      for (const item of group.it.filter(entry => entry['ty'] === 'sh')) {
        const ks = item['ks'] as { a: number; k: unknown };

        if (ks.a === 1) {
          const kfs = ks.k as Array<{ s: Array<{ c: boolean; v: number[][] }> }>;
          const initLen = kfs[0].s[0].v.length;
          const initClosed = kfs[0].s[0].c;

          for (const kf of kfs) {
            expect(kf.s[0].v).toHaveLength(initLen);
            expect(kf.s[0].c).toBe(initClosed);
          }
        }
      }
    }

    // Groups are reversed top-to-bottom: [epoch-2 ([40,+inf)), epoch-1 ([20,40)), epoch-0 ((-inf,20))].
    // Epoch visibility hold keyframes switch cleanly at frames 20 and 40 (runtime behavior verified in lottie-web).
    const epochOpacities = groups.map(group => {
      const tr = group.it.find(item => item['ty'] === 'tr')!;

      return (tr['o'] as { a: number; k: Array<{ t: number; s: number[]; h?: number }> }).k;
    });

    expect(epochOpacities[2].map(kf => [kf.t, kf.s[0], kf.h])).toEqual([[-1, 100, 1], [20, 0, undefined]]);
    expect(epochOpacities[1].map(kf => [kf.t, kf.s[0], kf.h])).toEqual([[-1, 0, 1], [20, 100, 1], [40, 0, undefined]]);
    expect(epochOpacities[0].map(kf => [kf.t, kf.s[0], kf.h])).toEqual([[-1, 0, 1], [40, 100, undefined]]);

    // Epoch 1 ([20, 40)) smoothly interpolates 3-vertex triangle from value (y=-12) to endValue (y=-24),
    // and Epoch 2 ([40, +inf)) preserves all 4 vertices of subpath 0 (open) plus all 3 vertices of subpath 1 (closed).
    const epoch1Ks = (groups[1].it.find(item => item['ty'] === 'sh')!['ks']) as {
      a: number;
      k: Array<{ t: number; s: Array<{ c: boolean; v: number[][] }> }>;
    };
    const epoch2Paths = groups[0].it.filter(item => item['ty'] === 'sh').map(
      item => (item['ks'] as { a: number; k: { c: boolean; v: number[][] } }).k,
    );

    expect(epoch1Ks.a).toBe(1);
    expect(epoch1Ks.k[0].s[0].v[0]).toEqual([0, -12]);
    expect(epoch1Ks.k[1].s[0].v[0]).toEqual([0, -24]);
    expect(epoch2Paths).toHaveLength(2);
    expect(epoch2Paths[0].c).toBe(false);
    expect(epoch2Paths[0].v).toHaveLength(4);
    expect(epoch2Paths[1].c).toBe(true);
    expect(epoch2Paths[1].v).toHaveLength(3);
  });

  it('subdivides merged 2D size curves across hold, out-of-range handles, and interior overshoot extrema', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10, hold: true },
            { frame: 10.0004, value: 100, outTangent: { x: 1, y: 0.5 } },
            { frame: 20.0004, value: 200, inTangent: { x: 0, y: 1.5 } },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10 },
            { frame: 10.0004, value: 20 },
            { frame: 20.0004, value: 30 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Ellipse,
        position: { type: 'static', value: [0, 0] },
        xRadius: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 5, outTangent: { x: 1 / 3, y: 1 } },
            { frame: 10, value: 10, inTangent: { x: 2 / 3, y: -4 / 3 } },
          ],
        },
        yRadius: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 20 },
            { frame: 5, value: 40 },
            { frame: 10, value: 10 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [0, 1, 1, 1] } }],
        strokes: [],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);

    const groups = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>);
    const rectKfs = (groups[1].it.find(item => item['ty'] === 'rc')!['s'] as {
      k: Array<{ t: number; s: number[]; h?: number; o?: { x: number[] }; i?: { x: number[] } }>;
    }).k;
    const ellipseKfs = (groups[0].it.find(item => item['ty'] === 'el')!['s'] as {
      k: Array<{ t: number; s: number[]; h?: number }>;
    }).k;

    // Continuous segment [10.0004, 20.0004] keeps all handle x values in [0, 1] with no bogus hold keyframes.
    const postJumpKfs = rectKfs.filter(kf => kf.t >= 10.0004);

    expect(postJumpKfs.every(kf => kf.h !== 1)).toBe(true);
    for (const kf of postJumpKfs) {
      for (const x of [...(kf.o?.x ?? []), ...(kf.i?.x ?? [])]) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
      }
    }

    // Overshoot xRadius*2 equals 10 at both frame 0 and frame 5 (dy = 0), so [0, 5] must split at its interior extremum.
    expect(ellipseKfs.some(kf => kf.t > 0 && kf.t < 5 && kf.s[0] > 12)).toBe(true);
  });

  it('subdivides animated opacity products and reports steep cusp approximations', () => {
    const steepHandle = { x: 1, y: 0 };
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: { type: 'static', value: 50 },
        height: { type: 'static', value: 50 },
        fills: [
          {
            type: IRPaintType.Solid,
            color: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [1, 0, 0, 0] },
                { frame: 10, value: [1, 0, 0, 1] },
              ],
            },
            opacity: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0 },
                { frame: 10, value: 1 },
              ],
            },
          },
          {
            type: IRPaintType.Solid,
            color: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [0, 1, 0, 0], outTangent: steepHandle },
                { frame: 600, value: [0, 1, 0, 1], inTangent: steepHandle },
              ],
            },
            opacity: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 0, outTangent: steepHandle },
                { frame: 600, value: 1, inTangent: steepHandle },
              ],
            },
          },
        ],
        strokes: [],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);
    expect(exported.diagnostics).toHaveLength(1);
    expect(exported.diagnostics[0]).toMatchObject({
      code: 'IR_TO_LOTTIE_NONLINEAR_ANIMATION_APPROXIMATED',
      path: '$.compositions[0].layers[0].content.shapes[0].fills[1].opacity',
    });

    const groupItems = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;
    const fills = groupItems.filter(item => item['ty'] === 'fl');
    const steepKfs = (fills[0]['o'] as { k: Array<{ t: number; s: number[] }> }).k;
    const linearProductKfs = (fills[1]['o'] as {
      k: Array<{ t: number; s: number[]; o?: { y: number[] }; i?: { y: number[] } }>;
    }).k;

    // Exact quadratic product `(t/10)^2` has derivative 0 at t=0 and 2 at t=10 => cubic handles o.y=0, i.y=1/3.
    expect(linearProductKfs[0]?.s[0]).toBe(0);
    expect(linearProductKfs[0]?.o?.y[0]).toBeCloseTo(0, 3);
    expect(linearProductKfs[0]?.i?.y[0]).toBeCloseTo(1 / 3, 3);
    expect(linearProductKfs[linearProductKfs.length - 1]?.s[0]).toBe(100);
    expect(steepKfs[0]?.s[0]).toBe(0);
    expect(steepKfs[steepKfs.length - 1]?.s[0]).toBe(100);
    for (let i = 1; i < steepKfs.length; i++) {
      expect(steepKfs[i].s[0]).toBeGreaterThanOrEqual(steepKfs[i - 1].s[0] - 1e-4);
    }
  });

  it('refines sharp non-uniform gradientTransform turns without emitting approximation diagnostics', () => {
    const stops: [number, number, number, number, number][] = [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]];
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: { type: 'static', value: 100 },
        height: { type: 'static', value: 100 },
        fills: [
          {
            type: IRPaintType.LinearGradient,
            gradientStart: { type: 'static', value: [0, 0] },
            gradientEnd: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [1, 0] },
                { frame: 10, value: [0, 1] },
              ],
            },
            gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
            gradientStops: { type: 'static', value: stops },
          },
          {
            type: IRPaintType.LinearGradient,
            gradientStart: { type: 'static', value: [0, 0] },
            gradientEnd: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [100, 1] },
                { frame: 10, value: [-100, 1] },
              ],
            },
            gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
            gradientStops: { type: 'static', value: stops },
          },
        ],
        strokes: [],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);
    expect(exported.diagnostics).toEqual([]);

    const groupItems = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;
    const gradientFills = groupItems.filter(item => item['ty'] === 'gf');
    const sampleLinearPolyline = (
      kfs: Array<{ t: number; s: number[] }>,
      frame: number,
    ): [number, number] => {
      const idx = kfs.findIndex((_, i) => i + 1 < kfs.length && frame >= kfs[i].t && frame <= kfs[i + 1].t);
      const a = kfs[Math.max(0, idx)];
      const b = kfs[Math.min(kfs.length - 1, Math.max(0, idx) + 1)];
      const u = b.t > a.t ? (frame - a.t) / (b.t - a.t) : 0;

      return [a.s[0] + (b.s[0] - a.s[0]) * u, a.s[1] + (b.s[1] - a.s[1]) * u];
    };
    const hairpinEndKfs = (gradientFills[0]['e'] as { k: Array<{ t: number; s: number[] }> }).k;
    const quarterTurnEndKfs = (gradientFills[1]['e'] as { k: Array<{ t: number; s: number[] }> }).k;

    expect(sampleLinearPolyline(quarterTurnEndKfs, 5)[0]).toBeCloseTo(0.4, 3);
    expect(sampleLinearPolyline(quarterTurnEndKfs, 5)[1]).toBeCloseTo(0.8, 3);
    expect(sampleLinearPolyline(hairpinEndKfs, 5.05)[0]).toBeCloseTo(-0.8, 2);
    expect(sampleLinearPolyline(hairpinEndKfs, 5.05)[1]).toBeCloseTo(1.6, 2);
  });

  it('handles collapsed scalar-pair frames, emits ml on miter strokes, diagnoses tiny endValue jumps, and resamples mismatched gradient stops', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 40, outTangent: { x: 0.2, y: 0.8 } },
            { frame: 1e-7, value: 60, inTangent: { x: 0.8, y: 0.2 } },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 20 },
            { frame: 1e-7, value: 30 },
          ],
        },
        fills: [
          {
            type: IRPaintType.LinearGradient,
            gradientStart: { type: 'static', value: [0, 0] },
            gradientEnd: { type: 'static', value: [100, 0] },
            gradientStops: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]], hold: true },
                { frame: 10, value: [[0, 1, 0, 0, 1], [0.5, 0, 1, 0, 1], [1, 0, 0, 1, 1]] },
              ],
            },
          },
        ],
        strokes: [
          {
            paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
            width: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: 2, endValue: 6 },
                { frame: 0.001, value: 1 },
              ],
            },
            cap: IRLineCap.Butt,
            join: IRLineJoin.Miter,
          },
        ],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);
    const groupItems = ((exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as
      Array<{ it: Array<Record<string, unknown>> }>)[0].it;
    const strokeItem = groupItems.find(item => item['ty'] === 'st')!;
    const gradientFillItem = groupItems.find(item => item['ty'] === 'gf')!;
    const gradientColors = gradientFillItem['g'] as { p: number; k: { k: Array<{ s: number[] }> } };

    expect(strokeItem['ml']).toBe(4);
    expect(gradientColors.p).toBe(3);
    // Initial 2-stop red->blue ramp resampled at midpoint 0.5 equals [0.5, 0.5, 0, 0.5].
    expect(gradientColors.k.k[0].s.slice(4, 8)).toEqual([0.5, 0.5, 0, 0.5]);
    expect(exported.diagnostics.some(d => d.code === 'IR_TO_LOTTIE_DISCONTINUOUS_KEYFRAME_APPROXIMATED')).toBe(true);
    expect(exported.diagnostics.some(d => d.code === 'IR_TO_LOTTIE_GRADIENT_STOP_COUNT_APPROXIMATED')).toBe(true);
  });

  it('exports static, keyframed, and multi-epoch IR shape trimPath to Lottie tm modifiers and round-trips cleanly', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Custom,
        position: { type: 'static', value: [0, 0] },
        trimPath: {
          start: { type: 'static', value: 0.1 },
          end: { type: 'keyframed', keyframes: [{ frame: 0, value: 0.2 }, { frame: 30, value: 0.9 }] },
          offset: { type: 'keyframed', keyframes: [{ frame: 0, value: -0.5 }, { frame: 30, value: 1.5 }] },
          mode: IRTrimPathMode.Sequential,
        },
        customPaths: {
          type: 'keyframed',
          keyframes: [
            {
              frame: 0,
              hold: true,
              value: [{
                points: [{ x: 0, y: 0 }, { x: 40, y: 0 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              }],
            },
            {
              frame: 15,
              value: [{
                points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }],
                inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
                closed: false,
              }],
            },
          ],
        },
        fills: [],
        strokes: [{
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } },
          width: { type: 'static', value: 4 },
          cap: IRLineCap.Round,
          join: IRLineJoin.Round,
        }],
      },
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        width: { type: 'static', value: 80 },
        height: { type: 'static', value: 60 },
        position: { type: 'static', value: [0, 0] },
        trimPath: {
          start: { type: 'static', value: 0 },
          end: { type: 'static', value: 0.5 },
          offset: { type: 'static', value: 0.25 },
          mode: IRTrimPathMode.Simultaneous,
        },
        fills: [],
        strokes: [{
          paint: { type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } },
          width: { type: 'static', value: 2 },
          cap: IRLineCap.Butt,
          join: IRLineJoin.Miter,
        }],
      },
    ];

    const exported = convertIRToLottie(createShapeScene(shapes));

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);
    const groups = (exported.animation.layers[0] as unknown as Record<string, unknown>)['shapes'] as Array<{
      nm: string;
      it: Array<Record<string, unknown>>;
    }>;

    // 1 rectangle group + 2 multi-epoch custom groups = 3 groups (reversed top-to-bottom).
    expect(groups).toHaveLength(3);
    const rectTrim = groups[0].it.find(item => item['ty'] === 'tm');
    const epoch0Trim = groups[2].it.find(item => item['ty'] === 'tm');
    const epoch1Trim = groups[1].it.find(item => item['ty'] === 'tm');

    expect(rectTrim).toMatchObject({
      ty: 'tm',
      s: { a: 0, k: 0 },
      e: { a: 0, k: 50 },
      o: { a: 0, k: 90 },
      m: 1,
    });
    expect(epoch0Trim).toMatchObject({
      ty: 'tm',
      s: { a: 0, k: 10 },
      e: { a: 1, k: [{ t: 0, s: [20] }, { t: 30, s: [90] }] },
      o: { a: 1, k: [{ t: 0, s: [-180] }, { t: 30, s: [540] }] },
      m: 2,
    });
    expect(epoch1Trim).toEqual(epoch0Trim);
    expect(epoch1Trim).not.toBe(epoch0Trim);

    const reimported = convertLottieToIR(exported.animation);
    const reimportedLayer = reimported.scene.compositions[0].layers[0] as IRShapeLayer;

    expect(reimportedLayer.content.shapes.some(s => s.trimPath?.mode === IRTrimPathMode.Sequential)).toBe(true);
  });
});
