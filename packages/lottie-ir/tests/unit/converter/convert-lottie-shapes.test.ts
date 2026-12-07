import { describe, expect, it } from 'vitest';
import {
  IRFillRule, IRLineCap, IRLineJoin, IRPaintType, IRShapePrimitiveType,
} from '@galacean/animation-ir';
import type { IRGradientPaint, IRSolidPaint } from '@galacean/animation-ir';
import type { LottieShapeElement } from '../../../src/conversion';
import { sampleAnimatedScalar } from '../../../src/lottie2ir/converter/compose-lottie-shape-transform';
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

  it('does not project trim-path into normalized shape data', () => {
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
          { ty: 'tm', s: { k: 20 }, e: { k: 80 }, o: { k: 10 } },
          solidStroke([1, 1, 1, 1], 2, 100, 2, 2),
          minimalTransform(),
        ],
      },
    ] as unknown as LottieShapeElement[];

    const { shapes: result } = convertLottieShapes(shapes);

    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty('trimPath');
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

    expect(sampleAnimatedScalar(composedOpacity, 5)).toBeCloseTo(0.25, 4);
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
});
