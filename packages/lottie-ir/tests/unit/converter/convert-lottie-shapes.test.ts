import { describe, expect, it } from 'vitest';
import {
  ANIMATION_IR_SCHEMA_VERSION, IREndBehavior, IRFillRule, IRLineCap, IRLineJoin,
  IRPaintType, IRShapePrimitiveType, IRTrimPathMode,
} from '@galacean/animation-ir';
import type { IRGradientPaint, IRSolidPaint } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { sampleIRScalarAtFrame } from '../../../src/common/ir-property-sampling';
import type { LottieShapeElement } from '../../../src/conversion';
import { convertLottieShapes } from '../../../src/lottie2ir/converter/convert-lottie-shapes';
import {
  expectShapePrimitive, expectStaticValue, minimalTransform, solidFill, solidStroke,
} from '../../helpers/shape-test-helpers';

describe('convertLottieShapes', () => {
  it('parses ellipse shape', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [{ ty: 'el', p: { k: [50, 50] }, s: { k: [100, 80] } }, solidFill([1, 0, 0, 1]), minimalTransform()],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Ellipse);

    expect(expectStaticValue(shape.xRadius)).toBe(50);
    expect(expectStaticValue(shape.yRadius)).toBe(40);
    expect(shape.fills).toHaveLength(1);
    expect(expectStaticValue((shape.fills[0] as IRSolidPaint).color)[0]).toBe(1);
  });

  it('parses rectangle shape', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [50, 50] }, s: { k: [200, 100] }, r: { k: 10 } },
          solidFill([0, 0, 1, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Rectangle);

    expect(expectStaticValue(shape.width)).toBe(200);
    expect(expectStaticValue(shape.height)).toBe(100);
    expect(expectStaticValue(shape.cornerRadius)).toBe(10);
  });

  it('clamps Rectangle corner radius to half of its shorter edge', () => {
    const { shapes: result } = convertLottieShapes([{
      ty: 'gr',
      it: [
        { ty: 'rc', p: { k: [0, 0] }, s: { k: [100, 40] }, r: { k: 80 } },
        solidFill([1, 0, 0, 1]),
        minimalTransform(),
      ],
    }] as unknown as LottieShapeElement[]);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Rectangle);

    expect(expectStaticValue(shape.cornerRadius)).toBe(20);
  });

  it('parses stroke properties', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          { ty: 'el', p: { k: [0, 0] }, s: { k: [100, 100] } },
          solidStroke([0, 1, 0, 1], 3, 100, 2, 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result[0].strokes).toHaveLength(1);
    const stroke = result[0].strokes[0];

    expect(expectStaticValue((stroke.paint as IRSolidPaint).color)[1]).toBe(1);
    expect(stroke).toMatchObject({ width: { type: 'static', value: 3 }, cap: IRLineCap.Round, join: IRLineJoin.Round });
  });

  it('keeps independent geometry while normalizing multiple strokes to bottom-first order', () => {
    const { shapes: result } = convertLottieShapes([{
      ty: 'gr',
      it: [
        { ty: 'el', p: { k: [0, 0] }, s: { k: [100, 100] } },
        solidStroke([1, 0, 0, 1], 2, 100, 1, 1),
        solidStroke([0, 0, 1, 1], 6, 100, 3, 3),
        minimalTransform(),
      ],
    }] as unknown as LottieShapeElement[]);
    const [bottom, top] = result[0].strokes;

    expect(expectStaticValue((bottom.paint as IRSolidPaint).color)).toEqual([0, 0, 1, 1]);
    expect(bottom).toMatchObject({ width: { type: 'static', value: 6 }, cap: IRLineCap.Square, join: IRLineJoin.Bevel });
    expect(expectStaticValue((top.paint as IRSolidPaint).color)).toEqual([1, 0, 0, 1]);
    expect(top).toMatchObject({ width: { type: 'static', value: 2 }, cap: IRLineCap.Butt, join: IRLineJoin.Miter });
  });

  it('keeps group geometry order behavior stable', () => {
    const rectThenEllipse = [
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [200, 100] }, r: { k: 0 } },
          { ty: 'el', p: { k: [0, 0] }, s: { k: [120, 60] } },
          { ty: 'fl', c: { k: [1, 0, 0, 1] }, o: { k: 100 } },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { k: 100 },
            a: { k: [0, 0] },
          },
        ],
      },
    ] as unknown as LottieShapeElement[];

    const ellipseThenRect = [
      {
        ty: 'gr',
        it: [
          { ty: 'el', p: { k: [0, 0] }, s: { k: [120, 60] } },
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [200, 100] }, r: { k: 0 } },
          { ty: 'fl', c: { k: [1, 0, 0, 1] }, o: { k: 100 } },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { k: 100 },
            a: { k: [0, 0] },
          },
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: resultA } = convertLottieShapes(rectThenEllipse);
    const { shapes: resultB } = convertLottieShapes(ellipseThenRect);

    expect(resultA.map(shape => shape.primitiveType)).toEqual([
      IRShapePrimitiveType.Ellipse,
      IRShapePrimitiveType.Rectangle,
    ]);
    expect(resultB.map(shape => shape.primitiveType)).toEqual([
      IRShapePrimitiveType.Rectangle,
      IRShapePrimitiveType.Ellipse,
    ]);

    // When an EvenOdd fill is shared, sibling parametric contours still merge into one compound Custom shape.
    const evenOddGroup = [
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [200, 100] }, r: { k: 0 } },
          { ty: 'el', p: { k: [0, 0] }, s: { k: [120, 60] } },
          { ty: 'fl', r: 2, c: { k: [1, 0, 0, 1] }, o: { k: 100 } },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];
    const { shapes: evenOddResult } = convertLottieShapes(evenOddGroup);

    expect(evenOddResult).toHaveLength(1);
    const mergedEvenOdd = expectShapePrimitive(evenOddResult[0], IRShapePrimitiveType.Custom);

    expect(mergedEvenOdd.fillRule).toBe(IRFillRule.EvenOdd);
    expect(expectStaticValue(mergedEvenOdd.customPaths)).toHaveLength(2);

    // Non-EvenOdd shared gradient fill preserves independent parametric primitives with aligned gradient coordinates.
    const gradientGroup = [
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [20, 0] }, s: { k: [100, 60] }, r: { k: 0 } },
          { ty: 'el', p: { k: [-30, 10] }, s: { k: [80, 40] } },
          {
            ty: 'gf',
            t: 1,
            r: 1,
            o: { k: 100 },
            s: { k: [0, 0] },
            e: { k: [100, 0] },
            g: { p: 2, k: { k: [0, 1, 0, 0, 1, 0, 0, 1] } },
          },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];
    const { shapes: gradShapes } = convertLottieShapes(gradientGroup);

    expect(gradShapes.map(shape => shape.primitiveType)).toEqual([
      IRShapePrimitiveType.Ellipse,
      IRShapePrimitiveType.Rectangle,
    ]);
    const elGrad = gradShapes[0].fills[0] as IRGradientPaint;
    const rcGrad = gradShapes[1].fills[0] as IRGradientPaint;

    expect(expectStaticValue(elGrad.gradientStart)).toEqual([30, -10]);
    expect(expectStaticValue(rcGrad.gradientStart)).toEqual([-20, 0]);
  });

  it('keeps parsing stable with trim-path modifier order changes', () => {
    const modifierAfterGeometry = [
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [10, 20] }, s: { k: [120, 80] }, r: { k: 12 } },
          { ty: 'tm', s: { k: 0 }, e: { k: 100 }, o: { k: 0 } },
          { ty: 'fl', c: { k: [0, 0, 1, 1] }, o: { k: 100 } },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { k: 100 },
            a: { k: [0, 0] },
          },
        ],
      },
    ] as unknown as LottieShapeElement[];

    const modifierBeforeGeometry = [
      {
        ty: 'gr',
        it: [
          { ty: 'tm', s: { k: 0 }, e: { k: 100 }, o: { k: 0 } },
          { ty: 'rc', p: { k: [10, 20] }, s: { k: [120, 80] }, r: { k: 12 } },
          { ty: 'fl', c: { k: [0, 0, 1, 1] }, o: { k: 100 } },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { k: 100 },
            a: { k: [0, 0] },
          },
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: resultA } = convertLottieShapes(modifierAfterGeometry);
    const { shapes: resultB } = convertLottieShapes(modifierBeforeGeometry);

    expect(resultA).toHaveLength(1);
    expect(resultB).toHaveLength(1);
    const shapeA = expectShapePrimitive(resultA[0], IRShapePrimitiveType.Rectangle);
    const shapeB = expectShapePrimitive(resultB[0], IRShapePrimitiveType.Rectangle);

    expect(expectStaticValue(shapeA.width)).toBe(120);
    expect(expectStaticValue(shapeB.width)).toBe(120);
    expect(expectStaticValue(shapeA.cornerRadius)).toBe(12);
    expect(expectStaticValue(shapeB.cornerRadius)).toBe(12);
  });

  it('projects active trim-path modifier into normalized shape trimPath', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [0, 0],
                  [100, 0],
                  [100, 50],
                  [0, 50],
                ],
                i: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                o: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                c: true,
              },
            },
          },
          { ty: 'tm', s: { k: 20 }, e: { k: 80 }, o: { k: 180 }, m: 2 },
          solidStroke([1, 1, 1, 1], 2, 100, 2, 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result, unsupportedFeatures } = convertLottieShapes(shapes);

    expect(unsupportedFeatures).toEqual([]);
    expect(result).toHaveLength(1);
    expect(result[0].trimPath).toEqual({
      start: { type: 'static', value: 0.2 },
      end: { type: 'static', value: 0.8 },
      offset: { type: 'static', value: 0.5 },
      mode: 'sequential',
    });
  });

  it('merges sibling child sub-groups sharing one fill/stroke and sequential trim-path into one Custom shape', () => {
    const unitSegment = {
      c: false,
      v: [[0, 0], [40, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const { shapes, unsupportedFeatures } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: unitSegment } },
              {
                ty: 'tr',
                p: { k: [10, 20] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: unitSegment } },
              {
                ty: 'tr',
                p: { k: [100, 20] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'tm',
            s: { a: 1, k: [{ t: 0, s: [0] }, { t: 24, s: [50] }] },
            e: { a: 0, k: 100 },
            o: { a: 1, k: [{ t: 0, s: [0] }, { t: 24, s: [720] }] },
            m: 2,
          },
          solidStroke([1, 1, 1, 1], 4),
          solidFill([1, 0.5, 0, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(unsupportedFeatures).toEqual([]);
    expect(shapes).toHaveLength(1);
    const merged = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const contours = expectStaticValue(merged.customPaths);

    expect(contours).toHaveLength(2);
    expect(contours[0].points).toEqual([{ x: 10, y: 20 }, { x: 50, y: 20 }]);
    expect(contours[1].points).toEqual([{ x: 100, y: 20 }, { x: 140, y: 20 }]);
    expect(merged.trimPath).toMatchObject({
      mode: 'sequential',
      start: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 24, value: 0.5 }] },
      end: { type: 'static', value: 1 },
      offset: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 24, value: 2 }] },
    });
  });

  it('lowers standalone trimmed parametric rectangle to source contour matching Lottie trim start and direction', () => {
    const makeTrimmedRect = (direction: 1 | 3): LottieShapeElement[] => [
      {
        ty: 'gr',
        it: [
          {
            ty: 'rc',
            d: direction,
            p: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
            r: { a: 0, k: 0 },
          },
          {
            ty: 'tm',
            s: { a: 0, k: 0 },
            e: { a: 0, k: 25 },
            o: { a: 0, k: 0 },
            m: 1,
          },
          solidStroke([1, 1, 1, 1], 4),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const cwShapes = convertLottieShapes(makeTrimmedRect(1)).shapes;
    const cwShape = expectShapePrimitive(cwShapes[0], IRShapePrimitiveType.Custom);
    const cwContour = expectStaticValue(cwShape.customPaths)[0];

    // Clockwise (d=1): starts top-right (50, -50) going down the right edge to (50, 50) first!
    expect(cwContour.closed).toBe(true);
    expect(cwContour.points[0]).toEqual({ x: 50, y: -50 });
    expect(cwContour.points[1]).toEqual({ x: 50, y: 50 });
    expect(cwShape.trimPath).toMatchObject({
      start: { type: 'static', value: 0 },
      end: { type: 'static', value: 0.25 },
    });

    const ccwShapes = convertLottieShapes(makeTrimmedRect(3)).shapes;
    const ccwShape = expectShapePrimitive(ccwShapes[0], IRShapePrimitiveType.Custom);
    const ccwContour = expectStaticValue(ccwShape.customPaths)[0];

    // Counter-clockwise (d=3): starts top-right (50, -50) going left along the top edge to (-50, -50) first!
    expect(ccwContour.points[0]).toEqual({ x: 50, y: -50 });
    expect(ccwContour.points[1]).toEqual({ x: -50, y: -50 });
  });

  it('pre-trims sequential paths in local space before unequal sub-group scales so 50% shows only the first path', () => {
    const seg40 = {
      c: false,
      v: [[0, 0], [40, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const buildUnequalScaleGroup = (endProp: unknown): LottieShapeElement[] => [
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg40 } },
              {
                ty: 'tr',
                p: { k: [0, 0] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg40 } },
              {
                ty: 'tr',
                p: { k: [100, 0] },
                a: { k: [0, 0] },
                s: { k: [200, 200] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'tm',
            s: { a: 0, k: 0 },
            e: endProp,
            o: { a: 0, k: 0 },
            m: 2,
          },
          solidStroke([1, 1, 1, 1], 4),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    // Static 50% trim: local lengths are 40 + 40 = 80, so 50% = 40 local units -> ONLY path 1!
    const staticResult = convertLottieShapes(buildUnequalScaleGroup({ a: 0, k: 50 }));
    const staticShape = expectShapePrimitive(staticResult.shapes[0], IRShapePrimitiveType.Custom);
    const staticContours = expectStaticValue(staticShape.customPaths);

    expect(staticShape.trimPath).toBeUndefined();
    expect(staticContours).toHaveLength(1);
    expect(staticContours[0].points).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }]);

    // Animated 0% -> 50% -> 100%: at frame 15 (50%), path 1 is full [0..40] and path 2 has 0 length!
    const animResult = convertLottieShapes(
      buildUnequalScaleGroup({
        a: 1,
        k: [
          { t: 0, s: [0] },
          { t: 15, s: [50] },
          { t: 30, s: [100] },
        ],
      }),
    );
    const animShape = expectShapePrimitive(animResult.shapes[0], IRShapePrimitiveType.Custom);

    expect(animShape.trimPath).toBeUndefined();
    expect(animShape.customPaths.type).toBe('keyframed');
    if (animShape.customPaths.type === 'keyframed') {
      const kfAt15 = animShape.customPaths.keyframes.find(kf => Math.abs(kf.frame - 15) < 1e-4);
      const kfAt30 = animShape.customPaths.keyframes[animShape.customPaths.keyframes.length - 1];

      expect(kfAt15).toBeDefined();
      const midPaths = kfAt15!.value;

      expect(midPaths[0].points[0]).toEqual({ x: 0, y: 0 });
      expect(midPaths[0].points[midPaths[0].points.length - 1].x).toBeCloseTo(40, 4);
      if (midPaths[1] != null) {
        const startPt = midPaths[1].points[0];
        const endPt = midPaths[1].points[midPaths[1].points.length - 1];

        expect(Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y)).toBeLessThan(1e-2);
      }
      // Endpoint transitions must not waste adaptive subdivision budget on sub-millisecond sliver keyframes.
      expect(animShape.customPaths.keyframes.length).toBeLessThanOrEqual(6);

      expect(kfAt30.value).toHaveLength(2);
      expect(kfAt30.value[1].points[0].x).toBeCloseTo(100, 4);
      expect(kfAt30.value[1].points[kfAt30.value[1].points.length - 1].x).toBeCloseTo(180, 4);
    }
  });

  it('subdivides nonlinear polygon rotation when merging parametric geometry so midpoint radius does not collapse', () => {
    const markerLine = {
      c: false,
      v: [[-100, -100], [-80, -100]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'sr',
            sy: 2,
            d: 1,
            pt: { a: 0, k: 4 },
            p: { a: 0, k: [0, 0] },
            r: {
              a: 1,
              k: [
                { t: 0, s: [0] },
                { t: 30, s: [180] },
              ],
            },
            or: { a: 0, k: 50 },
            os: { a: 0, k: 0 },
          },
          { ty: 'sh', ks: { a: 0, k: markerLine } },
          { ty: 'fl', r: 2, c: { k: [1, 0.2, 0.2, 1] }, o: { k: 100 } },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const merged = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(merged.customPaths.type).toBe('keyframed');
    if (merged.customPaths.type !== 'keyframed') {
      throw new Error('expected keyframed customPaths');
    }
    const kfs = merged.customPaths.keyframes;
    let activeIdx = 0;

    for (let i = 0; i < kfs.length - 1; i++) {
      if (15 >= kfs[i].frame - 1e-6 && 15 <= kfs[i + 1].frame + 1e-6) {
        activeIdx = i;

        break;
      }
    }
    const cur = kfs[activeIdx];
    const next = kfs[activeIdx + 1];
    const span = next.frame - cur.frame;
    const u = span > 1e-9 ? (15 - cur.frame) / span : 0;
    const polyStart = cur.value[0];
    const polyEnd = (cur.endValue ?? next.value)[0];

    for (let vIdx = 0; vIdx < polyStart.points.length; vIdx++) {
      const ox = cur.outTangent?.x ?? 1 / 3;
      const oy = cur.outTangent?.y ?? 1 / 3;
      const ix = next.inTangent?.x ?? 2 / 3;
      const iy = next.inTangent?.y ?? 2 / 3;
      // With uniform handles ox=1/3, ix=2/3 (or linear), u maps directly to cubic parameter
      const inv = 1 - u;
      const eased = Math.abs(ox - 1 / 3) < 1e-4 && Math.abs(ix - 2 / 3) < 1e-4
        ? 3 * inv * inv * u * oy + 3 * inv * u * u * iy + u * u * u
        : u;
      const x = polyStart.points[vIdx].x + (polyEnd.points[vIdx].x - polyStart.points[vIdx].x) * eased;
      const y = polyStart.points[vIdx].y + (polyEnd.points[vIdx].y - polyStart.points[vIdx].y) * eased;

      expect(Math.hypot(x, y)).toBeCloseTo(50, 1);
    }
  });

  it('pre-trims in local space when outer (2,1) and rotating inner (0.5,1) scales break conformality mid-interval', () => {
    // L-path of length 100 + 100 = 200: 50% local trim ends at (100, 0).
    // Outer scale (2, 1) * inner rot(0 -> 360) * inner scale (0.5, 1) equals ±I at t=0, 20, 40,
    // but at quarter time t=10 (90°) equals [[0, -2], [0.5, 0]], mapping (100, 0) -> (0, 50) (not ~(-73.08, 49.98))!
    const lPath = {
      c: false,
      v: [[0, 0], [100, 0], [100, 100]],
      i: [[0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: lPath } },
              {
                ty: 'tr',
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [50, 100] },
                r: {
                  a: 1,
                  k: [
                    { t: 0, s: [0] },
                    { t: 40, s: [360] },
                  ],
                },
                o: { a: 0, k: 100 },
              },
            ],
          },
          {
            ty: 'tm',
            s: { a: 0, k: 0 },
            e: { a: 0, k: 50 },
            o: { a: 0, k: 0 },
            m: 1,
          },
          solidStroke([1, 1, 1, 1], 4),
          {
            ty: 'tr',
            p: { a: 0, k: [0, 0] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [200, 100] },
            r: { a: 0, k: 0 },
            o: { a: 0, k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(shapes).toHaveLength(1);
    const trimmed = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(trimmed.trimPath).toBeUndefined();
    expect(trimmed.customPaths.type).toBe('keyframed');
    if (trimmed.customPaths.type !== 'keyframed') {
      throw new Error('expected keyframed pre-trimmed customPaths');
    }

    const kfs = trimmed.customPaths.keyframes;
    let activeIdx = 0;

    for (let i = 0; i < kfs.length - 1; i++) {
      if (10 >= kfs[i].frame - 1e-6 && 10 <= kfs[i + 1].frame + 1e-6) {
        activeIdx = i;

        break;
      }
    }
    const cur = kfs[activeIdx];
    const next = kfs[activeIdx + 1];
    const span = next.frame - cur.frame;
    const u = span > 1e-9 ? (10 - cur.frame) / span : 0;
    const startPts = cur.value[0].points;
    const endPts = (cur.endValue ?? next.value)[0].points;
    const lastIdx = startPts.length - 1;
    const endX = startPts[lastIdx].x + (endPts[lastIdx].x - startPts[lastIdx].x) * u;
    const endY = startPts[lastIdx].y + (endPts[lastIdx].y - startPts[lastIdx].y) * u;

    expect(endX).toBeCloseTo(0, 1);
    expect(endY).toBeCloseTo(50, 1);
  });

  it('distributes shared sequential trimPath across sibling sub-groups with distinct strokes by cumulative arc length', () => {
    const seg40 = {
      c: false,
      v: [[0, 0], [40, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const buildCrossPaintSequential = (endProp: unknown): LottieShapeElement[] => [
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg40 } },
              solidStroke([1, 0, 0, 1], 4),
              minimalTransform(),
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg40 } },
              solidStroke([0, 0, 1, 1], 4),
              {
                ty: 'tr',
                p: { k: [0, 20] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'tm',
            s: { a: 0, k: 0 },
            e: endProp,
            o: { a: 0, k: 0 },
            m: 2,
          },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    // Static 50%: back-to-front shapes are [Blue (bottom, hidden 0..0), Red (top, full path untrimmed)]
    const staticShapes = convertLottieShapes(buildCrossPaintSequential({ a: 0, k: 50 })).shapes;

    expect(staticShapes).toHaveLength(2);
    const blueStatic = expectShapePrimitive(staticShapes[0], IRShapePrimitiveType.Custom);
    const redStatic = expectShapePrimitive(staticShapes[1], IRShapePrimitiveType.Custom);

    expect(redStatic.trimPath).toBeUndefined();
    expect(expectStaticValue(redStatic.customPaths)[0].points).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    expect(blueStatic.trimPath).toMatchObject({
      start: { type: 'static', value: 0 },
      end: { type: 'static', value: 0 },
      mode: 'sequential',
    });

    // Animated 0% -> 100% across frames 0..60: Blue stays held at 0 on [0, 30] while Red reaches 1 at frame 30!
    const animShapes = convertLottieShapes(
      buildCrossPaintSequential({ a: 1, k: [{ t: 0, s: [0] }, { t: 60, s: [100] }] }),
    ).shapes;
    const blueAnim = expectShapePrimitive(animShapes[0], IRShapePrimitiveType.Custom);
    const redAnim = expectShapePrimitive(animShapes[1], IRShapePrimitiveType.Custom);

    expect(blueAnim.trimPath?.end?.type).toBe('keyframed');
    expect(redAnim.trimPath?.end?.type).toBe('keyframed');
    if (blueAnim.trimPath?.end?.type === 'keyframed' && redAnim.trimPath?.end?.type === 'keyframed') {
      expect(blueAnim.trimPath.end.keyframes[0]).toMatchObject({ frame: 0, value: 0, hold: true });
      const blueAt30 = blueAnim.trimPath.end.keyframes.find(kf => Math.abs(kf.frame - 30) < 1e-2);
      const redAt30 = redAnim.trimPath.end.keyframes.find(kf => Math.abs(kf.frame - 30) < 1e-2);

      expect(blueAt30?.value).toBeCloseTo(0, 4);
      expect(redAt30?.value).toBeCloseTo(1, 4);
    }
  });

  it('does not project repeater into normalized shape data', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [0, 0],
                  [50, 0],
                  [50, 50],
                  [0, 50],
                ],
                i: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                o: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                c: true,
              },
            },
          },
          {
            ty: 'rp',
            c: { k: 3 },
            o: { k: 1 },
            tr: {
              a: { k: [8, 4] },
              p: { k: [12, -6] },
              s: { k: [90, 110] },
              r: { k: 15 },
              so: { k: 90 },
              eo: { k: 20 },
            },
          },
          solidStroke([1, 1, 1, 1], 2, 100, 2, 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty('repeater');
  });

  it('parses star shape with innerRadius', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sr',
            p: { k: [0, 0] },
            pt: { k: 5 },
            or: { k: 80 },
            os: { k: 0 },
            ir: { k: 30 },
            is: { k: 0 },
          },
          solidFill([1, 1, 0, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Star);

    expect(shape.pointCount).toBe(5);
    expect(expectStaticValue(shape.outerRadius)).toBe(80);
    expect(expectStaticValue(shape.innerRadius)).toBe(30);
    expect(expectStaticValue(shape.outerRoundness)).toBe(0);
    expect(expectStaticValue(shape.innerRoundness)).toBe(0);
    expect(shape.fills).toHaveLength(1);
  });

  it('preserves star roundness values', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sr',
            p: { k: [10, 20] },
            pt: { k: 6 },
            or: { k: 50 },
            os: { k: 15 },
            ir: { k: 20 },
            is: { k: 10 },
          },
          solidFill([0, 1, 1, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Star);

    expect(expectStaticValue(shape.outerRoundness)).toBe(15);
    expect(expectStaticValue(shape.innerRoundness)).toBe(10);
    expect(expectStaticValue(shape.position)).toEqual([10, 20]);
  });

  it('parses polygon shape when innerRadius is zero', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sr',
            p: { k: [0, 0] },
            pt: { k: 6 },
            or: { k: 60 },
            os: { k: 5 },
            ir: { k: 0 },
            is: { k: 0 },
          },
          solidFill([0, 0, 1, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Polygon);

    expect(shape.pointCount).toBe(6);
    expect(expectStaticValue(shape.radius)).toBe(60);
    expect(expectStaticValue(shape.roundness)).toBe(5);
  });

  it('parses polygon when ir property is missing', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [{ ty: 'sr', p: { k: [0, 0] }, pt: { k: 3 }, or: { k: 40 } }, solidFill([1, 0, 1, 1]), minimalTransform()],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Polygon);

    expect(shape.pointCount).toBe(3);
    expect(expectStaticValue(shape.radius)).toBe(40);
  });

  it('parses custom path shape (sh)', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [0, 0],
                  [100, 0],
                  [100, 50],
                  [0, 50],
                ],
                i: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                o: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                c: true,
              },
            },
          },
          solidFill([1, 0, 0, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Custom);

    expect(expectStaticValue(shape.customPaths)).toHaveLength(1);

    const path = expectStaticValue(shape.customPaths)[0];

    expect(path.points).toHaveLength(4);
    expect(path.points[0]).toEqual({ x: 0, y: 0 });
    expect(path.points[1]).toEqual({ x: 100, y: 0 });
    expect(path.closed).toBe(true);
    expect(path.inTangents).toHaveLength(4);
    expect(path.outTangents).toHaveLength(4);
  });

  it('parses multiple sh paths within a single group', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [0, 0],
                  [50, 0],
                  [50, 50],
                ],
                i: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                o: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                c: true,
              },
            },
          },
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [60, 0],
                  [110, 0],
                  [110, 50],
                ],
                i: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                o: [
                  [0, 0],
                  [0, 0],
                  [0, 0],
                ],
                c: false,
              },
            },
          },
          solidFill([0, 1, 0, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Custom);

    expect(expectStaticValue(shape.customPaths)).toHaveLength(2);
    expect(expectStaticValue(shape.customPaths)[0].closed).toBe(true);
    expect(expectStaticValue(shape.customPaths)[1].closed).toBe(false);
  });

  it('preserves curved path tangents in custom shape', () => {
    const shapes = [
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              k: {
                v: [
                  [0, 50],
                  [50, 0],
                  [100, 50],
                  [50, 100],
                ],
                i: [
                  [0, 27.6],
                  [-27.6, 0],
                  [0, -27.6],
                  [27.6, 0],
                ],
                o: [
                  [0, -27.6],
                  [27.6, 0],
                  [0, 27.6],
                  [-27.6, 0],
                ],
                c: true,
              },
            },
          },
          solidFill([1, 0, 0, 1]),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);
    const shape = expectShapePrimitive(result[0], IRShapePrimitiveType.Custom);
    const path = expectStaticValue(shape.customPaths)[0];

    expect(path.inTangents[0]).toEqual({ x: 0, y: 27.6 });
    expect(path.outTangents[0]).toEqual({ x: 0, y: -27.6 });
  });

  it('traverses top-level sh, sibling child groups, inherited group transforms, and evenodd fillRule', () => {
    const topLevelResult = convertLottieShapes([
      {
        ty: 'sh',
        ks: {
          k: {
            v: [[0, 0], [20, 0], [20, 20]],
            i: [[0, 0], [0, 0], [0, 0]],
            o: [[0, 0], [0, 0], [0, 0]],
            c: true,
          },
        },
      },
      { ty: 'fl', r: 2, c: { k: [1, 0, 0, 1] }, o: { k: 100 } },
    ] as unknown as LottieShapeElement[]);

    expect(topLevelResult.shapes).toHaveLength(1);
    expect(topLevelResult.shapes[0].primitiveType).toBe(IRShapePrimitiveType.Custom);
    expect(topLevelResult.shapes[0].fillRule).toBe(IRFillRule.EvenOdd);

    const nestedGroupsResult = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'rc', p: { k: [5, 0] }, s: { k: [20, 10] }, r: { k: 0 } },
              solidFill([1, 0, 0, 1]),
              minimalTransform(),
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'el', p: { k: [0, 10] }, s: { k: [40, 20] } },
              solidFill([0, 1, 0, 1]),
              minimalTransform(),
            ],
          },
          {
            ty: 'tr',
            p: { k: [10, 20] },
            a: { k: [0, 0] },
            s: { k: [200, 100] },
            r: { k: 0 },
            o: { k: 50 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(nestedGroupsResult.shapes.map(shape => shape.primitiveType)).toEqual([
      IRShapePrimitiveType.Ellipse,
      IRShapePrimitiveType.Rectangle,
    ]);
    const ellipse = expectShapePrimitive(nestedGroupsResult.shapes[0], IRShapePrimitiveType.Ellipse);
    const rect = expectShapePrimitive(nestedGroupsResult.shapes[1], IRShapePrimitiveType.Rectangle);

    expect(expectStaticValue(ellipse.position)).toEqual([10, 30]);
    expect(expectStaticValue(ellipse.xRadius)).toBe(40);
    expect(expectStaticValue(ellipse.yRadius)).toBe(10);
    expect(expectStaticValue((ellipse.fills[0] as IRSolidPaint).color)).toEqual([0, 1, 0, 0.5]);
    expect(expectStaticValue(rect.position)).toEqual([20, 20]);
    expect(expectStaticValue(rect.width)).toBe(40);
    expect(expectStaticValue(rect.height)).toBe(10);
  });

  it('imports animated shape dimensions and solid fill keyframes without falling back to defaults', () => {
    const { shapes, unsupportedFeatures } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'rc',
            p: { a: 0, k: [0, 0] },
            s: {
              k: [
                { t: 0, s: [20, 10], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } },
                { t: 12, s: [60, 10] },
              ],
            },
            r: { a: 0, k: 0 },
          },
          {
            ty: 'fl',
            c: {
              a: 1,
              k: [
                { t: 0, s: [1, 0, 0, 1], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } },
                { t: 12, s: [0, 0, 1, 1] },
              ],
            },
            o: { a: 0, k: 100 },
          },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(unsupportedFeatures).toEqual([]);
    const rect = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Rectangle);

    expect(rect.width).toMatchObject({
      type: 'keyframed',
      keyframes: [{ frame: 0, value: 20 }, { frame: 12, value: 60 }],
    });
    expect(expectStaticValue(rect.height)).toBe(10);
    expect((rect.fills[0] as IRSolidPaint).color).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: [1, 0, 0, 1] },
        { frame: 12, value: [0, 0, 1, 1] },
      ],
    });
  });

  it('interpolates gradient opacity stops by position instead of pairing by array index', () => {
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [100, 50] }, r: { k: 0 } },
          {
            ty: 'gf',
            t: 1,
            o: { k: 100 },
            s: { k: [0, 0] },
            e: { k: [100, 0] },
            g: {
              p: 3,
              k: {
                k: [
                  0, 1, 0, 0,
                  0.5, 0, 1, 0,
                  1, 0, 0, 1,
                  0, 0,
                  1, 1,
                ],
              },
            },
          },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const gradient = shapes[0].fills[0] as IRGradientPaint;

    expect(gradient.type).toBe(IRPaintType.LinearGradient);
    const stops = expectStaticValue(gradient.gradientStops);

    expect(stops.map(stop => [stop[0], stop[4]])).toEqual([
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ]);
  });

  it('preserves intermediate quadratic curve when multiplying animated group and fill opacities', () => {
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [40, 40] }, r: { k: 0 } },
          {
            ty: 'fl',
            c: { k: [1, 0, 0, 1] },
            o: { a: 1, k: [{ t: 0, s: [0], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } }, { t: 10, s: [100] }] },
          },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            a: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { a: 1, k: [{ t: 0, s: [0], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } }, { t: 10, s: [100] }] },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const composedOpacity = (shapes[0].fills[0] as IRSolidPaint).opacity!;

    expect(sampleIRScalarAtFrame(composedOpacity, 1, 5)).toBeCloseTo(0.25, 4);
  });

  it('merges static outer contour and animated inner hole contour into a single compound custom shape', () => {
    const outerBox = {
      c: true,
      v: [[0, 0], [100, 0], [100, 100], [0, 100]],
      i: [[0, 0], [0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0], [0, 0]],
    };
    const holeStart = {
      c: true,
      v: [[20, 20], [40, 20], [40, 40], [20, 40]],
      i: [[0, 0], [0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0], [0, 0]],
    };
    const holeEnd = {
      c: true,
      v: [[50, 20], [70, 20], [70, 40], [50, 40]],
      i: [[0, 0], [0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: outerBox } },
          {
            ty: 'sh',
            ks: {
              a: 1,
              k: [
                { t: 0, s: [holeStart], o: { x: 0, y: 0 }, i: { x: 1, y: 1 } },
                { t: 10, s: [holeEnd] },
              ],
            },
          },
          { ty: 'fl', r: 2, c: { k: [1, 0, 0, 1] }, o: { k: 100 } },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(shapes).toHaveLength(1);
    const compound = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(compound.fillRule).toBe(IRFillRule.EvenOdd);
    expect(compound.customPaths.type).toBe('keyframed');
    if (compound.customPaths.type === 'keyframed') {
      expect(compound.customPaths.keyframes[0].value).toHaveLength(2);
      expect(compound.customPaths.keyframes[1].value).toHaveLength(2);
      expect(compound.customPaths.keyframes[1].value[1].points[0]).toEqual({ x: 50, y: 20 });
    }
  });

  it('rotates group geometry around a non-zero group anchor without shifting the pivot', () => {
    const unitTriangle = {
      c: true,
      v: [[50, 50], [60, 50], [50, 70]],
      i: [[0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: unitTriangle } },
          solidFill([1, 0, 0, 1]),
          {
            ty: 'tr',
            p: { k: [50, 50] },
            a: { k: [50, 50] },
            s: { k: [100, 100] },
            r: { k: 90 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const rotatedShape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const pos = expectStaticValue(rotatedShape.position);
    const points = expectStaticValue(rotatedShape.customPaths)[0].points;

    expect(pos[0] + points[0].x).toBeCloseTo(50, 6);
    expect(pos[1] + points[0].y).toBeCloseTo(50, 6);
    expect(pos[0] + points[1].x).toBeCloseTo(50, 6);
    expect(pos[1] + points[1].y).toBeCloseTo(60, 6);
  });

  it('bakes animated group scale into custom paths while preserving position easing tangents', () => {
    const unitTriangle = {
      c: true,
      v: [[50, 50], [60, 50], [50, 70]],
      i: [[0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: unitTriangle } },
          solidFill([0, 1, 0, 1]),
          {
            ty: 'tr',
            p: {
              a: 1,
              k: [
                { t: 0, s: [0, 0], o: { x: 0.2, y: 0.9 }, i: { x: 0.8, y: 1 } },
                { t: 10, s: [100, 0] },
              ],
            },
            a: { k: [0, 0] },
            s: {
              a: 1,
              k: [
                { t: 0, s: [0, 0], o: { x: 0.2, y: 1.2 }, i: { x: 0.8, y: 1 } },
                { t: 10, s: [200, 200] },
              ],
            },
            r: { k: 0 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const scalePopShape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(scalePopShape.customPaths).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, outTangent: { x: 0.2, y: 1.2 }, value: [{ points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] }] },
        { frame: 10, inTangent: { x: 0.8, y: 1 }, value: [{ points: [{ x: 100, y: 100 }, { x: 120, y: 100 }, { x: 100, y: 140 }] }] },
      ],
    });
    expect(scalePopShape.position).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, outTangent: { x: 0.2, y: 0.9 } },
        { frame: 10, inTangent: { x: 0.8, y: 1 } },
      ],
    });
  });

  it('composes non-uniform group scale before group rotation', () => {
    const unitVector = {
      c: false,
      v: [[0, 0], [10, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: unitVector } },
          solidStroke([1, 0, 0, 1], 2),
          {
            ty: 'tr',
            p: { k: [0, 0] },
            a: { k: [0, 0] },
            s: { k: [200, 100] },
            r: { k: 90 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const custom = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const tip = expectStaticValue(custom.customPaths)[0].points[1];

    // Scaling `[10, 0]` by `[2, 1]` yields `[20, 0]`, then rotating +90 deg yields `[0, 20]` (not `[0, 10]`).
    expect(tip.x).toBeCloseTo(0, 6);
    expect(tip.y).toBeCloseTo(20, 6);
  });

  it('evaluates stroke width and paint opacity in the group scope where the paint is defined', () => {
    const unitTriangle = {
      c: true,
      v: [[0, 0], [10, 0], [0, 10]],
      i: [[0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: unitTriangle } },
              {
                ty: 'tr',
                p: { k: [0, 0] },
                a: { k: [0, 0] },
                s: { k: [300, 300] },
                r: { k: 0 },
                o: { k: 20 },
              },
            ],
          },
          solidStroke([1, 1, 1, 1], 4, 100, 1, 1),
          {
            ty: 'tr',
            p: { k: [0, 0] },
            a: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 0 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const scopedShape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(expectStaticValue(scopedShape.strokes[0].width)).toBeCloseTo(4, 6);
    expect(expectStaticValue((scopedShape.strokes[0].paint as IRSolidPaint).color)[3]).toBeCloseTo(1, 6);
  });

  it('rotates inner animated translation and outer gradient direction by outer group rotation', () => {
    const unitTriangle = {
      c: true,
      v: [[0, 0], [10, 0], [0, 10]],
      i: [[0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: unitTriangle } },
              {
                ty: 'tr',
                p: { a: 1, k: [{ t: 0, s: [0, 0], h: 1 }, { t: 10, s: [20, 0] }] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'gf',
            t: 1,
            o: { k: 100 },
            s: { k: [0, 0] },
            e: { k: [10, 0] },
            g: { p: 2, k: { k: [0, 1, 0, 0, 1, 0, 0, 1] } },
          },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            a: { k: [0, 0] },
            s: { k: [100, 100] },
            r: { k: 90 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const rotatedShape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(rotatedShape.position).toMatchObject({
      type: 'keyframed',
      keyframes: [
        { frame: 0, value: [0, 0], hold: true },
        { frame: 10, value: [expect.closeTo(0, 5), expect.closeTo(20, 5)] },
      ],
    });
    const gradFill = rotatedShape.fills[0] as IRGradientPaint;
    const startAt0 = gradFill.gradientStart.type === 'keyframed'
      ? gradFill.gradientStart.keyframes[0].value
      : gradFill.gradientStart.value;
    const endAt0 = gradFill.gradientEnd.type === 'keyframed'
      ? gradFill.gradientEnd.keyframes[0].value
      : gradFill.gradientEnd.value;

    expect(endAt0[0] - startAt0[0]).toBeCloseTo(0, 5);
    expect(endAt0[1] - startAt0[1]).toBeCloseTo(10, 5);
  });

  it('keeps stroke-only sibling groups with distinct animated transforms separate instead of baking into one morph', () => {
    const segA = {
      c: false,
      v: [[0, 0], [40, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const segB = {
      c: false,
      v: [[0, 20], [40, 20]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: segA } },
              {
                ty: 'tr',
                p: { a: 1, k: [{ t: 0, s: [0, 0], o: { x: 0.3, y: 0.8 }, i: { x: 0.7, y: 1 } }, { t: 20, s: [50, 0] }] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: segB } },
              {
                ty: 'tr',
                p: { a: 1, k: [{ t: 0, s: [0, 0], o: { x: 0.4, y: 0.1 }, i: { x: 0.8, y: 0.9 } }, { t: 20, s: [-30, 10] }] },
                a: { k: [0, 0] },
                s: { k: [100, 100] },
                r: { k: 0 },
                o: { k: 100 },
              },
            ],
          },
          solidStroke([1, 1, 1, 1], 4),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    // Without shared fill or sequential trim, stroke-only sibling groups stay independent and preserve native position tracks.
    expect(shapes).toHaveLength(2);
    const first = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const second = expectShapePrimitive(shapes[1], IRShapePrimitiveType.Custom);

    expect(first.customPaths.type).toBe('static');
    expect(second.customPaths.type).toBe('static');
    expect(first.position.type).toBe('keyframed');
    expect(second.position.type).toBe('keyframed');
  });

  it('keeps fixed segment slots when animated pre-trimmed start crosses contour vertices without teleporting indices', () => {
    const square = {
      c: true,
      v: [[0, 0], [100, 0], [100, 100], [0, 100]],
      i: [[0, 0], [0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0], [0, 0]],
    };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: square } },
          {
            ty: 'tm',
            s: { a: 1, k: [{ t: 0, s: [0] }, { t: 30, s: [50] }] },
            e: { a: 0, k: 80 },
            o: { a: 0, k: 0 },
            m: 1,
          },
          solidStroke([1, 1, 1, 1], 4),
          // Non-uniform scale forces local-space pre-trimming.
          { ty: 'tr', p: { k: [0, 0] }, a: { k: [0, 0] }, s: { k: [200, 100] }, r: { k: 0 }, o: { k: 100 } },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const shape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(shape.trimPath).toBeUndefined();
    expect(shape.customPaths.type).toBe('keyframed');
    if (shape.customPaths.type === 'keyframed') {
      const kfs = shape.customPaths.keyframes;

      // Exact corner crossing at frame 15 (s=25%): no 64-piece budget exhaustion and no vertex teleportation.
      expect(kfs.length).toBeLessThan(12);
      for (let i = 0; i + 1 < kfs.length; i++) {
        const curPts = kfs[i].value[0].points;
        const nextPts = (kfs[i].endValue ?? kfs[i + 1].value)[0].points;

        expect(curPts.length).toBe(nextPts.length);
        // Vertex 2 (corner [100, 100] scaled -> [200, 100]) must stay anchored instead of shifting indices.
        expect(curPts[2].x).toBeCloseTo(200, 2);
        expect(curPts[2].y).toBeCloseTo(100, 2);
      }
    }
  });

  it('hides statically trimmed-out pre-trimmed groups with declarative 0..0 trimPath and supports shared-matrix multi-step uniform scale', () => {
    const seg = { c: false, v: [[0, 0], [50, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };

    // Case A: cross-paint sequential 50% with unequal scale forces pre-trim; second group is completely hidden.
    const hiddenRes = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg } },
              solidStroke([1, 0, 0, 1], 4),
              minimalTransform(),
            ],
          },
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg } },
              solidStroke([0, 0, 1, 1], 4),
              { ty: 'tr', p: { k: [100, 0] }, a: { k: [0, 0] }, s: { k: [200, 200] }, r: { k: 0 }, o: { k: 100 } },
            ],
          },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 0 }, m: 2 },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(hiddenRes.shapes).toHaveLength(2);
    const hiddenShape = expectShapePrimitive(hiddenRes.shapes[0], IRShapePrimitiveType.Custom);

    expect(hiddenShape.trimPath).toMatchObject({
      start: { type: 'static', value: 0 },
      end: { type: 'static', value: 0 },
      mode: IRTrimPathMode.Sequential,
    });

    // Case B: two contours under one shared matrix with two nested uniform dynamic scales defer trim cleanly.
    const sharedRes = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg } },
              { ty: 'sh', ks: { a: 0, k: seg } },
              { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 60 }, o: { a: 0, k: 0 }, m: 2 },
              solidStroke([1, 1, 1, 1], 2),
              {
                ty: 'tr',
                p: { k: [0, 0] },
                a: { k: [0, 0] },
                s: { a: 1, k: [{ t: 0, s: [50, 50] }, { t: 20, s: [100, 100] }] },
                r: { a: 1, k: [{ t: 0, s: [0] }, { t: 20, s: [90] }] },
                o: { k: 100 },
              },
            ],
          },
          {
            ty: 'tr',
            p: { k: [0, 0] },
            a: { k: [0, 0] },
            s: { a: 1, k: [{ t: 0, s: [100, 100] }, { t: 20, s: [150, 150] }] },
            r: { k: 0 },
            o: { k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const sharedShape = expectShapePrimitive(sharedRes.shapes[0], IRShapePrimitiveType.Custom);

    expect(sharedShape.trimPath).toMatchObject({
      end: { type: 'static', value: 0.6 },
      mode: IRTrimPathMode.Sequential,
    });
  });

  it('does not falsely defer trim when cubic overshoot rotation cancels non-conformal scales at an intermediate position keyframe', () => {
    const seg = { c: false, v: [[0, 0], [80, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'gr',
            it: [
              { ty: 'sh', ks: { a: 0, k: seg } },
              {
                ty: 'tr',
                p: { a: 1, k: [{ t: 0, s: [0, 0] }, { t: 10, s: [20, 0] }, { t: 20, s: [40, 0] }] },
                a: { k: [0, 0] },
                s: { k: [50, 100] },
                // Back-eased overshoot rotation from 0 -> 180; even if checked at sub-intervals, non-constant rotation breaks conformality.
                r: { a: 1, k: [{ t: 0, s: [0], o: { x: 0.3, y: -2 }, i: { x: 0.7, y: 1 } }, { t: 20, s: [180] }] },
                o: { k: 100 },
              },
            ],
          },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 0 }, m: 1 },
          solidStroke([1, 1, 1, 1], 4),
          { ty: 'tr', p: { k: [0, 0] }, a: { k: [0, 0] }, s: { k: [200, 100] }, r: { k: 0 }, o: { k: 100 } },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    const shape = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(shape.trimPath).toBeUndefined();
    const validation = validateIRScene({
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'c1',
      assets: [],
      compositions: [{
        id: 'c1',
        width: 200,
        height: 200,
        frameRate: 30,
        inPoint: 0,
        outPoint: 20,
        endBehavior: IREndBehavior.Freeze,
        layers: [{ id: 'l1', type: 'shape', time: { inFrame: 0, outFrame: 20 }, visible: true, content: { shapes } }],
      }],
    });

    expect(validation.errors).toEqual([]);
  });

  it('lowers trimmed ellipse, rounded rectangle, and star primitives to valid Bezier contours and reports stacked trim paths', () => {
    const { shapes, unsupportedFeatures } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'el', d: 3, p: { k: [0, 0] }, s: { k: [80, 40] } },
          { ty: 'tm', s: { a: 0, k: 10 }, e: { a: 0, k: 60 }, o: { a: 0, k: 90 }, m: 1 },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 80 }, o: { a: 0, k: 0 }, m: 1 },
          solidStroke([1, 1, 1, 1], 2),
          minimalTransform(),
        ],
      },
      {
        ty: 'gr',
        it: [
          { ty: 'rc', d: 1, p: { k: [0, 0] }, s: { k: [100, 60] }, r: { k: 10 } },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 0 }, m: 1 },
          solidStroke([1, 0, 0, 1], 2),
          minimalTransform(),
        ],
      },
      {
        ty: 'gr',
        it: [
          { ty: 'sr', sy: 1, d: 3, p: { k: [0, 0] }, pt: { k: 5.8 }, r: { k: 0 }, or: { k: 40 }, ir: { k: 20 }, os: { k: 10 }, is: { k: 0 } },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 40 }, o: { a: 0, k: 0 }, m: 1 },
          solidStroke([0, 1, 0, 1], 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(unsupportedFeatures).toContain('stacked-trim-path');
    expect(shapes).toHaveLength(3);
    const star = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const roundedRect = expectShapePrimitive(shapes[1], IRShapePrimitiveType.Custom);
    const ellipse = expectShapePrimitive(shapes[2], IRShapePrimitiveType.Custom);

    expect(expectStaticValue(star.customPaths)[0].points).toHaveLength(10);
    expect(expectStaticValue(roundedRect.customPaths)[0].points).toHaveLength(8);
    expect(expectStaticValue(ellipse.customPaths)[0].points).toHaveLength(4);
    expect(expectStaticValue(ellipse.customPaths)[0].points[1].x).toBeCloseTo(-40, 4);
  });

  it('pre-trims swapped start>end, closed-path seam wrap, open-path seam split, and full-range non-zero offset', () => {
    const squarePath = {
      c: true,
      v: [[0, 0], [100, 0], [100, 100], [0, 100]],
      i: [[0, 0], [0, 0], [0, 0], [0, 0]],
      o: [[0, 0], [0, 0], [0, 0], [0, 0]],
    };
    const openLine = {
      c: false,
      v: [[0, 0], [100, 0]],
      i: [[0, 0], [0, 0]],
      o: [[0, 0], [0, 0]],
    };
    const nonUniformScale = {
      ty: 'tr',
      p: { k: [0, 0] },
      a: { k: [0, 0] },
      s: { k: [200, 100] },
      r: { k: 0 },
      o: { k: 100 },
    };

    // 1) s > e (80 -> 20) matches s=20, e=80 on an open line (length 100 -> segment [20, 80] scaled x2 -> [40, 160]).
    const swapped = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: openLine } },
          { ty: 'tm', s: { a: 0, k: 80 }, e: { a: 0, k: 20 }, o: { a: 0, k: 0 }, m: 1 },
          solidStroke([1, 1, 1, 1], 2),
          nonUniformScale,
        ],
      },
    ] as unknown as LottieShapeElement[]);
    const swappedPaths = expectStaticValue(expectShapePrimitive(swapped.shapes[0], IRShapePrimitiveType.Custom).customPaths);

    expect(swappedPaths).toHaveLength(1);
    expect(swappedPaths[0].points[0].x).toBeCloseTo(40, 3);
    expect(swappedPaths[0].points[swappedPaths[0].points.length - 1].x).toBeCloseTo(160, 3);

    // 2) Closed square with s=0, e=50, o=270 (0.75..1.25) wraps across vertex 0 -> 1 stitched open contour.
    const closedWrap = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: squarePath } },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 270 }, m: 1 },
          solidStroke([1, 1, 1, 1], 2),
          nonUniformScale,
        ],
      },
    ] as unknown as LottieShapeElement[]);
    const closedWrapPaths = expectStaticValue(
      expectShapePrimitive(closedWrap.shapes[0], IRShapePrimitiveType.Custom).customPaths,
    );

    expect(closedWrapPaths).toHaveLength(1);
    expect(closedWrapPaths[0].closed).toBe(false);
    // Starts at (0, 100) [t=0.75], passes through (0, 0) [t=0], ends at (100, 0) scaled x2 -> (200, 0) [t=0.25].
    expect(closedWrapPaths[0].points[0]).toEqual({ x: 0, y: 100 });
    expect(closedWrapPaths[0].points[closedWrapPaths[0].points.length - 1]).toEqual({ x: 200, y: 0 });

    // 3) Open line with s=0, e=50, o=270 (0.75..1.25) wraps across seam -> splits into 2 open subpaths [75..100] & [0..25].
    const openWrap = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'sh', ks: { a: 0, k: openLine } },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 270 }, m: 1 },
          solidStroke([1, 1, 1, 1], 2),
          nonUniformScale,
        ],
      },
    ] as unknown as LottieShapeElement[]);
    const openWrapPaths = expectStaticValue(
      expectShapePrimitive(openWrap.shapes[0], IRShapePrimitiveType.Custom).customPaths,
    );

    expect(openWrapPaths).toHaveLength(2);
    expect(openWrapPaths[0].points[0].x).toBeCloseTo(150, 3);
    expect(openWrapPaths[0].points[openWrapPaths[0].points.length - 1].x).toBeCloseTo(200, 3);
    expect(openWrapPaths[1].points[0].x).toBeCloseTo(0, 3);
    expect(openWrapPaths[1].points[openWrapPaths[1].points.length - 1].x).toBeCloseTo(50, 3);

    // 4) Full-range s=0, e=100 with non-zero offset o=90 is NOT skipped as static identity (matching lottie-web).
    const fullWithOffset = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'rc', p: { k: [0, 0] }, s: { k: [100, 100] }, r: { k: 0 } },
          { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 100 }, o: { a: 0, k: 90 }, m: 1 },
          solidStroke([1, 1, 1, 1], 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(fullWithOffset.shapes[0].primitiveType).toBe(IRShapePrimitiveType.Custom);
    expect(fullWithOffset.shapes[0].trimPath).toMatchObject({
      start: { type: 'static', value: 0 },
      end: { type: 'static', value: 1 },
      offset: { type: 'static', value: 0.25 },
    });
  });

  it('merges animated multi-contour shapes with mismatched keyframe times without recursion overflow', () => {
    const triA = { v: [[0, 0], [20, 0], [20, 20]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true };
    const triB = { v: [[0, 0], [30, 0], [30, 30]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true };
    const holeA = { v: [[5, 5], [10, 5], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true };
    const holeB = { v: [[6, 6], [14, 6], [14, 14]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true };
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          {
            ty: 'sh',
            ks: {
              a: 1,
              k: [
                { t: 0, s: [triA], e: [triB], o: { x: [0.5], y: [0.5] }, i: { x: [0.5], y: [0.5] } },
                { t: 10, s: [triB] },
              ],
            },
          },
          {
            ty: 'sh',
            ks: {
              a: 1,
              k: [
                { t: 0, s: [holeA], e: [holeB], o: { x: [0.5], y: [0.5] }, i: { x: [0.5], y: [0.5] } },
                { t: 5, s: [holeB], e: [holeA], o: { x: [0.5], y: [0.5] }, i: { x: [0.5], y: [0.5] } },
                { t: 10, s: [holeA] },
              ],
            },
          },
          { ty: 'fl', r: 2, c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(shapes).toHaveLength(1);
    const custom = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(custom.customPaths.type).toBe('keyframed');
    if (custom.customPaths.type === 'keyframed') {
      expect(custom.customPaths.keyframes.length).toBeGreaterThanOrEqual(3);
      for (const keyframe of custom.customPaths.keyframes) {
        expect(keyframe.value).toHaveLength(2);
      }
    }
  });

  it('lowers rotated parametric ellipses inside rotated groups to custom Bezier paths', () => {
    const { shapes, unsupportedFeatures } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [40, 20] } },
          solidFill([0, 0.5, 1, 1]),
          {
            ty: 'tr',
            p: { a: 0, k: [10, 20] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
            r: { a: 0, k: 90 },
            o: { a: 0, k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(unsupportedFeatures).not.toContain('group-transform');
    expect(shapes).toHaveLength(1);
    const custom = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);
    const paths = expectStaticValue(custom.customPaths);

    expect(expectStaticValue(custom.position)).toEqual([10, 20]);
    expect(paths).toHaveLength(1);
    const xs = paths[0].points.map(point => point.x);
    const ys = paths[0].points.map(point => point.y);

    // 40x20 ellipse rotated 90 degrees around (10, 20) has local span width=20, height=40.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(40, 3);
  });

  it('merges contiguous rotated parametric shapes in the same group into one NonZero compound Custom path', () => {
    const { shapes } = convertLottieShapes([
      {
        ty: 'gr',
        it: [
          { ty: 'el', d: 1, p: { a: 0, k: [0, 0] }, s: { a: 0, k: [80, 40] } },
          { ty: 'el', d: 3, p: { a: 0, k: [0, 0] }, s: { a: 0, k: [40, 20] } },
          solidFill([1, 0, 0, 1]),
          {
            ty: 'tr',
            p: { a: 0, k: [0, 0] },
            a: { a: 0, k: [0, 0] },
            s: { a: 0, k: [100, 100] },
            r: { a: 0, k: 45 },
            o: { a: 0, k: 100 },
          },
        ],
      },
    ] as unknown as LottieShapeElement[]);

    expect(shapes).toHaveLength(1);
    const custom = expectShapePrimitive(shapes[0], IRShapePrimitiveType.Custom);

    expect(expectStaticValue(custom.customPaths)).toHaveLength(2);
  });
});
