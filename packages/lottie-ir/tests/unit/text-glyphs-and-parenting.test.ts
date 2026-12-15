import { describe, expect, it } from 'vitest';
import { convertLottieToIR } from '@galacean/lottie-ir';
import type { LottieJSON } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';
import { DataType, FillType } from '@galacean/effects-specification';
import { expectStaticValue } from '../helpers/shape-test-helpers';

const transform = {
  p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] },
  s: { a: 0, k: [100, 100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 },
};

function scene(layers: unknown[], extra: object = {}): LottieJSON {
  return { v: '5.7.0', w: 200, h: 100, fr: 24, ip: 0, op: 48, layers, ...extra } as LottieJSON;
}
function layer(ind: number, extra: object = {}) {
  return { ty: 3, ind, nm: String(ind), ip: 0, op: 48, st: 0, ks: transform, ...extra };
}
const path = { c: true, v: [[0, -10], [10, -10], [10, 0]], i: [[0, 0], [0, 0], [0, 0]],
  o: [[0, 0], [0, 0], [0, 0]] };

function textScene(text = 'AA ', extra: object = {}) {
  return scene([layer(1, { ty: 5, t: { d: { k: [{ t: 0, s: {
    t: text, f: 'Test', s: 50, j: 2, tr: 100, lh: 60, fc: [1, 0, 0], ...extra,
  } }] } } })], {
    fonts: { list: [{ fName: 'Test', fFamily: 'Outline', fStyle: 'Regular', ascent: 75 }] },
    chars: [{ ch: 'A', fFamily: 'Outline', style: 'Regular', w: 20, size: 100,
      data: { shapes: [{ ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: path } }] },
      { ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: { ...path, v: [[2, -8], [4, -6], [4, -8]] } } }] }] } },
    { ch: ' ', fFamily: 'Outline', style: 'Regular', w: 10, size: 100, data: {} }],
  });
}

describe('Lottie glyph outlines and duplicate parent indices', () => {
  it('preserves every matching parent transform in source order without changing the visual parents', () => {
    const input = scene([
      layer(7, { nm: 'first', ks: { ...transform, s: { a: 0, k: [50, 50, 100] }, o: { a: 0, k: 20 } } }),
      layer(2, { nm: 'child', parent: 7 }),
      layer(7, { nm: 'second', ks: { ...transform, s: { a: 0, k: [80, 80, 100] } } }),
    ]);
    const before = JSON.stringify(input);
    const result = convertLottieToIR(input);
    const layers = result.scene.compositions[0].layers;
    const child = layers.find(item => item.name === 'child')!;
    const firstParent = layers.find(item => item.id === child.parentId)!;
    const secondParent = layers.find(item => item.id === firstParent.parentId)!;

    expect(firstParent.transform?.scale).toEqual({ type: 'static', value: [0.5, 0.5, 1] });
    expect(secondParent.transform?.scale).toEqual({ type: 'static', value: [0.8, 0.8, 1] });
    expect(firstParent.transform?.opacity).toBeUndefined();
    expect(secondParent.transform?.opacity).toBeUndefined();
    expect(layers.find(item => item.name === 'first')?.parentId).toBeUndefined();
    expect(layers.find(item => item.name === 'second')?.parentId).toBeUndefined();
    expect(result.diagnostics.some(item => item.code === 'LOTTIE_DUPLICATE_LAYER_INDEX')).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('uses glyph advances, tracking and point-text alignment while preserving compound contours', () => {
    const input = textScene();
    const before = JSON.stringify(input);
    const result = convertLottieToIR(input);
    const output = result.scene.compositions[0].layers[0];

    expect(output.type).toBe('shape');
    if (output.type !== 'shape') {
      throw new Error('Expected outline shape');
    }
    const shape = output.content.shapes[0];

    expect(shape.primitiveType).toBe('custom');
    if (shape.primitiveType !== 'custom') {
      throw new Error('Expected compound path');
    }
    const paths = expectStaticValue(shape.customPaths);

    expect(paths).toHaveLength(4);
    expect(paths[0].points[0]).toEqual({ x: -12.5, y: -5 });
    expect(paths[2].points[0]).toEqual({ x: 2.5, y: -5 });
    expect(shape.position).toEqual({ type: 'static', value: [0, 0] });
    expect(shape.fills).toEqual([{ type: 'solid', color: { type: 'static', value: [1, 0, 0, 1] } }]);
    const exported = convertIRToGE(result.scene).scene;
    const component = exported.components?.find(item => item.dataType === DataType.ShapeComponent);

    expect(component).toMatchObject({
      fills: [{ type: FillType.Solid, color: { r: 1, g: 0, b: 0, a: 1 } }],
      // Each glyph's inner hole contour is bridged into its enclosing outer contour for GE cutout fills.
      shapes: Array.from({ length: 2 }, () => expect.objectContaining({ close: true })),
    });
    expect(JSON.stringify(input)).toBe(before);
  });

  it('aligns each line independently and retains line height and baseline shift', () => {
    const result = convertLottieToIR(textScene('AA\rA', { j: 1, ls: 3 }));
    const output = result.scene.compositions[0].layers[0];

    if (output.type !== 'shape' || output.content.shapes[0].primitiveType !== 'custom') {
      throw new Error('Expected outline shape');
    }
    const paths = expectStaticValue(output.content.shapes[0].customPaths);

    expect(paths[0].points[0]).toEqual({ x: -25, y: -8 });
    expect(paths[4].points[0]).toEqual({ x: -10, y: 53 });
  });

  it('reports a missing embedded glyph instead of silently claiming outline fidelity', () => {
    const result = convertLottieToIR(textScene('AB'));

    expect(result.scene.compositions[0].layers[0].type).toBe('text');
    expect(result.diagnostics.some(item => item.code === 'LOTTIE_UNSUPPORTED_TEXT_GLYPHS')).toBe(true);
  });

  it('bakes paragraph sz/ps boxes and discrete text keyframes, while flagging unbaked text animators', () => {
    const boxedAndKeyframed = scene([
      layer(1, {
        ty: 5,
        nm: 'boxed',
        t: { d: { k: [{ t: 0, s: { t: 'A A', f: 'Test', s: 100, j: 0, tr: 0, lh: 120, fc: [1, 0, 0], sz: [25, 300], ps: [-10, -20] } }] } },
      }),
      layer(2, {
        ty: 5,
        nm: 'keyframed',
        t: {
          d: {
            k: [
              { t: 0, s: { t: 'A', f: 'Test', s: 50, j: 0, tr: 0, lh: 60, fc: [1, 0, 0] } },
              { t: 12, s: { t: 'AA', f: 'Test', s: 50, j: 0, tr: 0, lh: 60, fc: [1, 0, 0] } },
            ],
          },
        },
      }),
      layer(3, {
        ty: 5,
        nm: 'animator-driven',
        t: {
          d: { k: [{ t: 0, s: { t: 'A', f: 'Test', s: 50, j: 0, tr: 0, lh: 60, fc: [1, 0, 0] } }] },
          a: [{ nm: 'fade', s: { b: 1, sh: 1, r: 1, s: { a: 0, k: 0 }, e: { a: 0, k: 100 }, a: { a: 0, k: 100 } }, a: { o: { a: 0, k: 0 } } }],
        },
      }),
    ], {
      fonts: { list: [{ fName: 'Test', fFamily: 'Outline', fStyle: 'Regular', ascent: 75 }] },
      chars: [
        { ch: 'A', fFamily: 'Outline', style: 'Regular', w: 20, size: 100, data: { shapes: [{ ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: path } }] }] } },
        { ch: ' ', fFamily: 'Outline', style: 'Regular', w: 10, size: 100, data: {} },
      ],
    });

    const result = convertLottieToIR(boxedAndKeyframed);
    const byName = new Map(result.scene.compositions[0].layers.map(item => [item.name, item]));
    const boxed = byName.get('boxed')!;
    const keyframed = byName.get('keyframed')!;
    const animatorDriven = byName.get('animator-driven')!;

    expect(boxed.type).toBe('shape');
    if (boxed.type === 'shape' && boxed.content.shapes[0].primitiveType === 'custom') {
      const boxedPaths = expectStaticValue(boxed.content.shapes[0].customPaths);

      // 'A A' wraps at space in width 25; ps=[-10,-20] + ascent=75 => line 0 at (-10, 45), line 1 at (-10, 166).
      expect(boxedPaths).toHaveLength(2);
      expect(boxedPaths[0].points[0]).toEqual({ x: -10, y: 45 });
      expect(boxedPaths[1].points[0]).toEqual({ x: -10, y: 166 });
    }

    expect(keyframed.type).toBe('shape');
    if (keyframed.type === 'shape' && keyframed.content.shapes[0].primitiveType === 'custom') {
      const customPaths = keyframed.content.shapes[0].customPaths;

      expect(customPaths.type).toBe('keyframed');
      if (customPaths.type === 'keyframed') {
        expect(customPaths.keyframes.map(kf => [kf.frame, kf.value.length, kf.hold])).toEqual([
          [0, 1, true],
          [12, 2, true],
        ]);
      }
    }

    expect(animatorDriven.type).toBe('text');
    expect(result.diagnostics.some(item => item.code === 'LOTTIE_UNSUPPORTED_TEXT_GLYPHS')).toBe(true);
  });

  it('imports glyph text transitioning to an empty string as a valid invisible state', () => {
    const emptyTransition = scene([
      layer(1, {
        ty: 5,
        nm: 'blink-glyph',
        t: {
          d: {
            k: [
              { t: 0, s: { t: 'A', f: 'Test', s: 50, j: 0, tr: 0, lh: 60, fc: [1, 0, 0] } },
              { t: 10, s: { t: '', f: 'Test', s: 50, j: 0, tr: 0, lh: 60, fc: [1, 0, 0] } },
            ],
          },
        },
      }),
    ], {
      fonts: { list: [{ fName: 'Test', fFamily: 'Outline', fStyle: 'Regular', ascent: 75 }] },
      chars: [
        { ch: 'A', fFamily: 'Outline', style: 'Regular', w: 20, size: 100, data: { shapes: [{ ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: path } }] }] } },
      ],
    });

    const result = convertLottieToIR(emptyTransition);
    const resultSecond = convertLottieToIR(emptyTransition);
    const convertedLayer = result.scene.compositions[0].layers[0];
    const secondLayer = resultSecond.scene.compositions[0].layers[0];

    expect(convertedLayer.type).toBe('shape');
    if (
      convertedLayer.type === 'shape' &&
      convertedLayer.content.shapes[0].primitiveType === 'custom' &&
      secondLayer.type === 'shape' &&
      secondLayer.content.shapes[0].primitiveType === 'custom'
    ) {
      const shape = convertedLayer.content.shapes[0];
      const secondShape = secondLayer.content.shapes[0];

      expect(shape.customPaths).toMatchObject({
        type: 'keyframed',
        keyframes: [
          { frame: 0, hold: true },
          { frame: 10, hold: true, value: [{ points: [{ x: 0, y: 0 }] }] },
        ],
      });
      if (shape.customPaths.type === 'keyframed' && secondShape.customPaths.type === 'keyframed') {
        shape.customPaths.keyframes[1].value[0].points[0].x = 999;
        expect(secondShape.customPaths.keyframes[1].value[0].points[0].x).toBe(0);
      }
      expect(shape.fills[0]).toMatchObject({
        type: 'solid',
        color: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: [1, 0, 0, 1], hold: true },
            { frame: 10, value: [0, 0, 0, 0], hold: true },
          ],
        },
      });
    }
  });

  it('skips relative HSV text animator shifts after dynamic/partial fill modifiers and rejects non-Add/expression selectors', () => {
    const doc = scene([
      layer(1, {
        ty: 5,
        nm: 'dynamic-fc-then-fh',
        t: {
          d: { k: [{ t: 0, s: { t: 'A', f: 'Test', s: 40, j: 0, tr: 0, lh: 48, fc: [1, 0, 0] } }] },
          a: [
            {
              s: { sh: 1, r: 1, s: { a: 0, k: 0 }, e: { a: 0, k: 100 } },
              a: {
                fc: { a: 1, k: [{ t: 0, s: [0, 0, 1] }, { t: 10, s: [0, 1, 0] }] },
                fh: { a: 0, k: 120 },
              },
            },
          ],
        },
      }),
      layer(2, {
        ty: 5,
        nm: 'partial-then-fh',
        t: {
          d: { k: [{ t: 0, s: { t: 'B', f: 'Test', s: 40, j: 0, tr: 0, lh: 48, fc: [1, 0, 0] } }] },
          a: [
            {
              s: { sh: 1, r: 1, s: { a: 0, k: 0 }, e: { a: 0, k: 50 } },
              a: { fc: { a: 0, k: [0, 0, 1] } },
            },
            {
              s: { sh: 1, r: 1, s: { a: 0, k: 0 }, e: { a: 0, k: 100 } },
              a: { fh: { a: 0, k: 120 } },
            },
          ],
        },
      }),
      layer(3, {
        ty: 5,
        nm: 'subtract-mode-and-expr-selector',
        t: {
          d: { k: [{ t: 0, s: { t: 'C', f: 'Test', s: 40, j: 0, tr: 0, lh: 48, fc: [1, 0, 0] } }] },
          a: [
            {
              s: { sh: 1, r: 1, m: 2, s: { a: 0, k: 0 }, e: { a: 0, k: 100 } },
              a: { fc: { a: 0, k: [0, 1, 0] } },
            },
            {
              s: { sh: 1, r: 1, x: 'selectorValue', s: { a: 0, k: 0 }, e: { a: 0, k: 100 } },
              a: { fc: { a: 0, k: [0, 0, 1] } },
            },
          ],
        },
      }),
    ], {
      fonts: { list: [{ fName: 'Test', fFamily: 'Sans', fStyle: 'Regular', ascent: 75 }] },
    });

    const result = convertLottieToIR(doc);

    for (const name of ['dynamic-fc-then-fh', 'partial-then-fh', 'subtract-mode-and-expr-selector']) {
      const textLayer = result.scene.compositions[0].layers.find(item => item.name === name);

      expect(textLayer?.type).toBe('text');
      if (textLayer?.type === 'text') {
        expect(textLayer.content.color).toEqual([1, 0, 0, 1]);
      }
    }
  });
});
