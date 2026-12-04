import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  IREndBehavior, IRPaintType, IRShapePrimitiveType,
  type IRBezierPath, type IRFontAsset, type IRLayer, type IRShape,
} from '@galacean/animation-ir';
import { createIRScene } from '@galacean/animation-ir/adapter';
import {
  convertIRToLottie, convertLottieToIR, type LottieJSON,
} from '@galacean/lottie-ir';

class MockDOMElement {
  readonly tagName: string;
  readonly attrs: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly children: MockDOMElement[] = [];
  parentNode: MockDOMElement | null = null;
  textContent = '';
  innerText = '';
  offsetWidth = 50;

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  setAttribute(name: string, value: unknown): void {
    this.attrs[name] = String(value);
  }

  setAttributeNS(_ns: string | null, name: string, value: unknown): void {
    this.attrs[name] = String(value);
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  appendChild(child: MockDOMElement): MockDOMElement {
    child.parentNode = this;
    this.children.push(child);

    return child;
  }

  insertBefore(child: MockDOMElement, ref: MockDOMElement | null): MockDOMElement {
    child.parentNode = this;
    const idx = ref == null ? -1 : this.children.indexOf(ref);

    if (idx >= 0) {
      this.children.splice(idx, 0, child);
    } else {
      this.children.push(child);
    }

    return child;
  }

  removeChild(child: MockDOMElement): MockDOMElement {
    const idx = this.children.indexOf(child);

    if (idx >= 0) {
      this.children.splice(idx, 1);
    }

    return child;
  }

  addEventListener(): void {}
  removeEventListener(): void {}

  getComputedTextLength(): number {
    return this.textContent.length * 60;
  }

  getBBox(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 100, height: 20 };
  }

  querySelectorAll(): MockDOMElement[] {
    return [];
  }

  findAll(predicate: (el: MockDOMElement) => boolean, out: MockDOMElement[] = []): MockDOMElement[] {
    if (predicate(this)) {
      out.push(this);
    }
    for (const child of this.children) {
      child.findAll(predicate, out);
    }

    return out;
  }

  getContext(): Record<string, unknown> {
    return {
      canvas: this,
      fillRect() {},
      clearRect() {},
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      putImageData() {},
      measureText: (txt: unknown) => ({ width: String(txt).length * 60 }),
    };
  }
}

interface LottieRuntimeAnimation {
  setSubframe: (enabled: boolean) => void;
  goToAndStop: (value: number, isFrame: boolean) => void;
  destroy: () => void;
  renderer: {
    elements: Array<Record<string, unknown>>;
  };
}

interface GlobalPropertySnapshot {
  window: PropertyDescriptor | undefined;
  document: PropertyDescriptor | undefined;
  navigator: PropertyDescriptor | undefined;
}

let lottiePlayer: {
  loadAnimation: (params: Record<string, unknown>) => LottieRuntimeAnimation;
} | null = null;
let savedGlobals: GlobalPropertySnapshot | null = null;

function restoreGlobalProperty(name: 'window' | 'document' | 'navigator', desc: PropertyDescriptor | undefined): void {
  if (desc != null) {
    Object.defineProperty(globalThis, name, desc);
  } else {
    Reflect.deleteProperty(globalThis, name);
  }
}

beforeAll(async () => {
  savedGlobals = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  };

  const body = new MockDOMElement('body');

  Object.defineProperty(globalThis, 'window', {
    value: globalThis,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'node' },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: {
      readyState: 'complete',
      body,
      documentElement: new MockDOMElement('html'),
      createElement: (tag: string) => new MockDOMElement(tag),
      createElementNS: (_ns: string, tag: string) => new MockDOMElement(tag),
      getElementsByTagName: (tag: string) => (tag === 'body' ? [body] : []),
      getElementsByClassName: () => [],
      querySelectorAll: () => [],
    },
    configurable: true,
    writable: true,
  });

  const require = createRequire(import.meta.url);

  lottiePlayer = require('lottie-web') as {
    loadAnimation: (params: Record<string, unknown>) => LottieRuntimeAnimation;
  };
  // Allow lottie-web's module-load `setInterval(checkReady, 100)` to observe `readyState === 'complete'` and stop.
  await new Promise(resolve => setTimeout(resolve, 120));
});

const activeAnimations: LottieRuntimeAnimation[] = [];

afterEach(() => {
  while (activeAnimations.length > 0) {
    activeAnimations.pop()?.destroy();
  }
});

afterAll(() => {
  if (savedGlobals != null) {
    restoreGlobalProperty('window', savedGlobals.window);
    restoreGlobalProperty('document', savedGlobals.document);
    restoreGlobalProperty('navigator', savedGlobals.navigator);
    savedGlobals = null;
  }
});

function mountSVGLottie(animationData: LottieJSON): {
  container: MockDOMElement;
  anim: LottieRuntimeAnimation;
} {
  if (lottiePlayer == null) {
    throw new Error('lottie-web player was not initialized.');
  }
  const container = new MockDOMElement('div');
  const anim = lottiePlayer.loadAnimation({
    container,
    renderer: 'svg',
    loop: false,
    autoplay: false,
    animationData: structuredClone(animationData),
  });

  anim.setSubframe(true);
  activeAnimations.push(anim);

  return { container, anim };
}

function makePolygonPath(pts: Array<[number, number]>, closed = true): IRBezierPath {
  return {
    closed,
    points: pts.map(([x, y]) => ({ x, y })),
    inTangents: pts.map(() => ({ x: 0, y: 0 })),
    outTangents: pts.map(() => ({ x: 0, y: 0 })),
  };
}

describe('lottie-web runtime regression for @galacean/lottie-ir exports', () => {
  it('plays custom-path topology transitions in lottie-web without crashes or dropped vertices', () => {
    const quad = makePolygonPath([[-10, -10], [10, -10], [10, 10], [-10, 10]]);
    const tri = makePolygonPath([[0, -12], [12, 10], [-12, 10]]);
    const openQuad = makePolygonPath([[-20, 0], [-6, -12], [6, 12], [20, 0]], false);
    const scene = createIRScene({
      id: 'main',
      width: 100,
      height: 100,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Destroy,
      layers: [{
        id: 'morph',
        type: 'shape',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Custom,
            position: { type: 'static', value: [50, 50] },
            customPaths: {
              type: 'keyframed',
              keyframes: [
                { frame: 0, value: [quad], hold: true },
                { frame: 20, value: [tri], hold: true },
                { frame: 40, value: [openQuad, tri] },
              ],
            },
            fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 0, 0, 1] } }],
            strokes: [],
          }],
        },
      }],
    });

    const { animation } = convertIRToLottie(scene);
    const { anim } = mountSVGLottie(animation);
    const layerEl = (anim.renderer.elements[0] as { layerElement: MockDOMElement }).layerElement;

    // Frame 10: 4-vertex closed quad active; Frame 25: 3-vertex triangle active; Frame 45: 2 subpaths active in 1 <path>
    anim.goToAndStop(10, true);
    const visibleGroupsAt10 = layerEl.children.filter(el => el.getAttribute('opacity') === '1');

    expect(visibleGroupsAt10).toHaveLength(1);
    expect(visibleGroupsAt10[0].findAll(el => el.tagName === 'path')[0]?.getAttribute('d')?.split('C')).toHaveLength(5);

    anim.goToAndStop(25, true);
    const visibleGroupsAt25 = layerEl.children.filter(el => el.getAttribute('opacity') === '1');

    expect(visibleGroupsAt25).toHaveLength(1);
    expect(visibleGroupsAt25[0].findAll(el => el.tagName === 'path')[0]?.getAttribute('d')?.split('C')).toHaveLength(4);

    anim.goToAndStop(45, true);
    const visibleGroupsAt45 = layerEl.children.filter(el => el.getAttribute('opacity') === '1');

    expect(visibleGroupsAt45).toHaveLength(1);
    const epoch2PathD = visibleGroupsAt45[0].findAll(el => el.tagName === 'path')[0]?.getAttribute('d') ?? '';

    expect(epoch2PathD.match(/M/g)).toHaveLength(2);
  });

  it('evaluates merged 2D size curves accurately in lottie-web across hold, overshoot, out-of-range handles, and saddle points', () => {
    const shapes: IRShape[] = [
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10, hold: true },
            { frame: 10, value: 20 },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10 },
            { frame: 10, value: 20 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10, outTangent: { x: 1 / 3, y: 1 } },
            { frame: 10, value: 20, inTangent: { x: 2 / 3, y: -4 / 3 } },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 20 },
            { frame: 5, value: 40 },
            { frame: 10, value: 10 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10, outTangent: { x: 1, y: 0.5 } },
            { frame: 10, value: 20, inTangent: { x: 0, y: 1.5 } },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0, value: 10 },
            { frame: 10, value: 20 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
        strokes: [],
      },
      {
        primitiveType: IRShapePrimitiveType.Rectangle,
        position: { type: 'static', value: [0, 0] },
        width: {
          type: 'keyframed',
          keyframes: [
            { frame: 0.0004, value: 100, outTangent: { x: 1, y: 0.5 } },
            { frame: 10.0004, value: 200, inTangent: { x: 0, y: 1.5 } },
          ],
        },
        height: {
          type: 'keyframed',
          keyframes: [
            { frame: 0.0004, value: 10 },
            { frame: 10.0004, value: 20 },
          ],
        },
        fills: [{ type: IRPaintType.Solid, color: { type: 'static', value: [1, 1, 1, 1] } }],
        strokes: [],
      },
    ];

    const scene = createIRScene({
      id: 'main', width: 300, height: 300, frameRate: 30, inPoint: 0, outPoint: 30,
      endBehavior: IREndBehavior.Destroy,
      layers: [{ id: 'rects', type: 'shape', visible: true, time: { inFrame: 0, outFrame: 30 }, content: { shapes } }],
    });
    const { animation, diagnostics } = convertIRToLottie(scene);

    expect(diagnostics).toEqual([]);

    const { anim } = mountSVGLottie(animation);
    const readRectSizes = (frame: number): Array<[number, number]> => {
      anim.goToAndStop(frame, true);
      const shapeElem = anim.renderer.elements[0] as {
        shapes: Array<{ sh: { s: { v: number[] } } }>;
      };

      // `SVGShapeElement.searchShapes` traverses Lottie groups backwards, matching IR `shapes` order `[0..3]`.
      return shapeElem.shapes.map(entry => [entry.sh.s.v[0], entry.sh.s.v[1]]);
    };

    const sizesAt25 = readRectSizes(2.5);

    expect(sizesAt25[1][0]).toBeCloseTo(12.5, 3);
    expect(sizesAt25[1][1]).toBeCloseTo(30, 3);
    const sizesAt5 = readRectSizes(5);

    // Single-axis hold on width (10) while height interpolates linearly (15)!
    expect(sizesAt5[0][0]).toBeCloseTo(10, 4);
    expect(sizesAt5[0][1]).toBeCloseTo(15, 3);
    expect(sizesAt5[1][0]).toBeCloseTo(10, 3);
    expect(sizesAt5[1][1]).toBeCloseTo(40, 3);
    expect(sizesAt5[2][0]).toBeCloseTo(18.75, 4);
    expect(sizesAt5[2][1]).toBeCloseTo(15, 3);
    expect(sizesAt5[3][0]).toBeCloseTo(184.200724, 2);
    expect(sizesAt5[3][1]).toBeCloseTo(14.9996, 2);
  });

  it('evaluates multiplied animated opacity and non-uniform gradientTransform endpoints accurately in lottie-web', () => {
    const steep = { x: 1, y: 0 };
    const stops: [number, number, number, number, number][] = [[0, 1, 0, 0, 1], [1, 0, 0, 1, 1]];
    const scene = createIRScene({
      id: 'main', width: 200, height: 200, frameRate: 30, inPoint: 0, outPoint: 610,
      endBehavior: IREndBehavior.Destroy,
      layers: [{
        id: 'paints',
        type: 'shape',
        visible: true,
        time: { inFrame: 0, outFrame: 610 },
        content: {
          shapes: [{
            primitiveType: IRShapePrimitiveType.Rectangle,
            position: { type: 'static', value: [100, 100] },
            width: { type: 'static', value: 80 },
            height: { type: 'static', value: 80 },
            fills: [
              {
                type: IRPaintType.Solid,
                color: { type: 'keyframed', keyframes: [{ frame: 0, value: [1, 0, 0, 0] }, { frame: 10, value: [1, 0, 0, 1] }] },
                opacity: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 10, value: 1 }] },
              },
              {
                type: IRPaintType.Solid,
                color: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: [0, 1, 0, 0], outTangent: steep },
                    { frame: 600, value: [0, 1, 0, 1], inTangent: steep },
                  ],
                },
                opacity: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: 0, outTangent: steep },
                    { frame: 600, value: 1, inTangent: steep },
                  ],
                },
              },
              {
                type: IRPaintType.LinearGradient,
                gradientStart: { type: 'static', value: [0, 0] },
                gradientEnd: { type: 'keyframed', keyframes: [{ frame: 0, value: [1, 0] }, { frame: 10, value: [0, 1] }] },
                gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
                gradientStops: { type: 'static', value: stops },
              },
              {
                type: IRPaintType.LinearGradient,
                gradientStart: { type: 'static', value: [0, 0] },
                gradientEnd: { type: 'keyframed', keyframes: [{ frame: 0, value: [100, 1] }, { frame: 10, value: [-100, 1] }] },
                gradientTransform: { type: 'static', value: [2, 0, 0, 1, 0, 0] },
                gradientStops: { type: 'static', value: stops },
              },
            ],
            strokes: [],
          }],
        },
      }],
    });

    const { animation, diagnostics } = convertIRToLottie(scene);

    expect(diagnostics.map(d => d.code)).toContain('IR_TO_LOTTIE_NONLINEAR_ANIMATION_APPROXIMATED');

    const { container, anim } = mountSVGLottie(animation);

    anim.goToAndStop(5, true);
    const solidPathsAt5 = container.findAll(
      el => el.tagName === 'path' && (el.getAttribute('fill') ?? '').startsWith('rgb'),
    );
    const linearGradsAt5 = container.findAll(el => el.tagName === 'linearGradient');

    // `SVGShapeElement` builds styles in bottom-to-top painter's order matching IR `fills`:
    // solidPaths[0] = linear `0->1` * `0->1`; solidPaths[1] = steep `0->600`; linearGrads[0] = quarter-turn; linearGrads[1] = hairpin.
    expect(Number(solidPathsAt5[0]?.getAttribute('fill-opacity'))).toBeCloseTo(0.25, 3);
    expect(Number(linearGradsAt5[0]?.getAttribute('x2'))).toBeCloseTo(0.4, 3);
    expect(Number(linearGradsAt5[0]?.getAttribute('y2'))).toBeCloseTo(0.8, 3);

    anim.goToAndStop(5.05, true);
    const linearGradsAt505 = container.findAll(el => el.tagName === 'linearGradient');

    expect(Number(linearGradsAt505[1]?.getAttribute('x2'))).toBeCloseTo(-0.8, 2);
    expect(Number(linearGradsAt505[1]?.getAttribute('y2'))).toBeCloseTo(1.6, 2);

    anim.goToAndStop(599, true);
    const solidPathsAt599 = container.findAll(
      el => el.tagName === 'path' && (el.getAttribute('fill') ?? '').startsWith('rgb'),
    );

    expect(Number(solidPathsAt599[1]?.getAttribute('fill-opacity'))).toBeCloseTo(0.469, 2);
  });

  it('renders paragraph/keyframed glyphs, wrapped box styleRanges, range alpha, and clusters accurately in lottie-web', () => {
    const glyphPath = { c: true, v: [[0, -10], [10, -10], [10, 0]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [150, 60, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const sourceWithGlyphs = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 300,
      h: 200,
      fonts: { list: [{ fName: 'OutlineFont', fFamily: 'Outline', fStyle: 'Regular', ascent: 75 }] },
      chars: [
        {
          ch: 'A', fFamily: 'Outline', style: 'Regular', w: 20, size: 100,
          data: { shapes: [{ ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: glyphPath } }] }] },
        },
        { ch: ' ', fFamily: 'Outline', style: 'Regular', w: 10, size: 100, data: {} },
      ],
      layers: [
        {
          ddd: 0, ind: 1, ty: 5, nm: 'para-glyph', ks,
          t: {
            d: { k: [{ t: 0, s: { s: 100, f: 'OutlineFont', t: 'A A', j: 0, tr: 0, lh: 120, fc: [1, 0, 0], sz: [25, 200], ps: [-10, -20] } }] },
            p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [],
          },
          ip: 0, op: 30, st: 0,
        },
        {
          ddd: 0, ind: 2, ty: 5, nm: 'kf-glyph', ks,
          t: {
            d: {
              k: [
                { t: 0, s: { s: 40, f: 'OutlineFont', t: 'A', j: 2, tr: 0, lh: 40, fc: [1, 0, 0] } },
                { t: 15, s: { s: 40, f: 'OutlineFont', t: 'AA', j: 2, tr: 0, lh: 40, fc: [1, 0, 0] } },
              ],
            },
            p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [],
          },
          ip: 0, op: 30, st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(sourceWithGlyphs);
    const edited = structuredClone(imported.scene);
    const font: IRFontAsset = {
      id: 'font-ui',
      type: 'font',
      family: 'Inter',
      style: 'normal',
      weight: 400,
      source: { kind: 'system' },
    };

    edited.assets.push(font);
    // Box width 200 wraps "🇨🇳A👨‍👩‍👧 B" at the space before 'B' in lottie-web (`finalText` turns `' '` into `'\r'`).
    const text = '🇨🇳A👨‍👩‍👧 B';
    const idxA = text.indexOf('A');
    const idxB = text.indexOf('B');
    const liveLayer: IRLayer = {
      id: 'live-rich-text',
      name: 'live-rich-text',
      type: 'text',
      visible: true,
      time: { inFrame: 0, outFrame: 30 },
      localBounds: { x: 0, y: 0, width: 200, height: 120 },
      content: {
        text,
        fontAssetId: 'font-ui',
        fontSize: 24,
        lineHeight: 28,
        letterSpacing: 0,
        textAlign: 'left',
        sizeMode: 'fixed',
        wrap: true,
        color: [1, 1, 1, 0.5],
        styleRanges: [
          { start: idxA, end: idxA + 1, color: [1, 0, 0, 0.25] },
          { start: idxB, end: idxB + 1, color: [0, 1, 0, 1] },
        ],
      },
    };

    edited.compositions[0].layers.push(liveLayer);
    const { animation } = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const { anim } = mountSVGLottie(animation);

    // Elements in Lottie top-to-bottom order: [0] = live-rich-text, [1] = para-glyph, [2] = kf-glyph
    anim.goToAndStop(5, true);

    const paraLayerEl = (anim.renderer.elements[1] as { layerElement: MockDOMElement }).layerElement;
    const kfLayerEl = (anim.renderer.elements[2] as { layerElement: MockDOMElement }).layerElement;
    const paraPathD = paraLayerEl.findAll(el => el.tagName === 'path')[0]?.getAttribute('d') ?? '';
    const activeKfEpochAt5 = kfLayerEl.children.filter(el => el.getAttribute('opacity') === '1');

    expect(paraPathD.match(/M/g)).toHaveLength(2);
    expect(activeKfEpochAt5).toHaveLength(1);
    expect(activeKfEpochAt5[0].findAll(el => el.tagName === 'path')[0]?.getAttribute('d')?.match(/M/g)).toHaveLength(1);

    // Wrapped live-font box replaces space with '\r', yet 'B' still gets green fill and 1.0 alpha!
    const textElem = anim.renderer.elements[0] as {
      textProperty: { currentData: { finalText: string[] } };
      textAnimator: { renderedLetters: Array<{ fc: string; o: number }> };
    };

    expect(textElem.textProperty.currentData.finalText).toEqual(['🇨🇳', 'A', '👨‍👩‍👧', '\r', 'B']);
    expect(textElem.textAnimator.renderedLetters[0]?.o).toBe(0.5);
    expect(textElem.textAnimator.renderedLetters[1]?.fc).toBe('rgb(255,0,0)');
    expect(textElem.textAnimator.renderedLetters[1]?.o).toBe(0.25);
    expect(textElem.textAnimator.renderedLetters[2]?.o).toBe(0.5);
    expect(textElem.textAnimator.renderedLetters[4]?.fc).toBe('rgb(0,255,0)');
    expect(textElem.textAnimator.renderedLetters[4]?.o).toBe(1);

    // At frame 20, keyframed glyph layer switches from 'A' (1 contour) to 'AA' (2 contours)!
    anim.goToAndStop(20, true);
    const activeKfEpochAt20 = kfLayerEl.children.filter(el => el.getAttribute('opacity') === '1');

    expect(activeKfEpochAt20).toHaveLength(1);
    expect(activeKfEpochAt20[0].findAll(el => el.tagName === 'path')[0]?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
  });
});
