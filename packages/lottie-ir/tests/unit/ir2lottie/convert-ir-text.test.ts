import { describe, expect, it } from 'vitest';
import {
  IREndBehavior,
  type IRFontAsset, type IRLayer, type IRScene,
} from '@galacean/animation-ir';
import { createIRScene } from '@galacean/animation-ir/adapter';
import {
  convertIRToLottie, convertLottieToIR, type LottieJSON,
} from '@galacean/lottie-ir';
import { validateLottieSchema } from '../../helpers/lottie-schema';

function buildTextScene(layers: IRLayer[], fonts: IRFontAsset[]): IRScene {
  return createIRScene({
    id: 'main',
    width: 400,
    height: 300,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Destroy,
    layers,
  }, fonts);
}

describe('IR -> Lottie text and font export', () => {
  it('exports system/URL/embedded fonts, point-text baseline alignment, stroke order, and round-trips to IR', () => {
    const fonts: IRFontAsset[] = [
      { id: 'font-sys', type: 'font', family: 'Inter', style: 'normal', weight: 700, source: { kind: 'system' } },
      {
        id: 'font-url', type: 'font', family: 'Roboto', style: 'italic', weight: 400,
        source: { kind: 'url', url: 'https://cdn.example.com/fonts/roboto-italic.woff2' },
      },
      {
        id: 'font-emb', type: 'font', family: 'Mono', style: 'oblique', weight: 300,
        source: { kind: 'embedded', mimeType: 'font/woff2', data: 'AQIDBA==' },
      },
    ];

    const scene = buildTextScene([
      {
        id: 'point-center',
        name: 'point-center',
        type: 'text',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 200, height: 50 },
        transform: {
          anchor: { type: 'static', value: [100, 25, 0] },
          position: { type: 'static', value: [200, 150, 0] },
        },
        content: {
          text: 'Line 1\nLine 2',
          fontAssetId: 'font-sys',
          fontSize: 30,
          lineHeight: 36,
          letterSpacing: 3,
          baselineShift: 4,
          textAlign: 'center',
          color: [1, 0.5, 0.25, 0.8],
          stroke: { color: [0, 0, 0, 0.8], width: 2, paintOrder: 'fill-first' },
        },
      },
      {
        id: 'url-text',
        name: 'url-text',
        type: 'text',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        content: {
          text: 'URL Font',
          fontAssetId: 'font-url',
          fontSize: 20,
          lineHeight: 20,
          letterSpacing: 0,
          textAlign: 'right',
          color: [1, 1, 1, 1],
        },
      },
      {
        id: 'emb-text',
        name: 'emb-text',
        type: 'text',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        content: {
          text: 'Embedded',
          fontAssetId: 'font-emb',
          fontSize: 18,
          lineHeight: 18,
          letterSpacing: 0,
          textAlign: 'left',
          color: [0.2, 0.8, 1, 1],
        },
      },
    ], fonts);

    const exported = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    expect(exported.animation.fonts?.list).toEqual([
      { fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold', fWeight: '700', ascent: 75, origin: 0 },
      {
        fName: 'Roboto-Italic', fFamily: 'Roboto', fStyle: 'Italic', fWeight: '400',
        fPath: 'https://cdn.example.com/fonts/roboto-italic.woff2', ascent: 75, origin: 3,
      },
      {
        fName: 'Mono-LightOblique', fFamily: 'Mono', fStyle: 'Light Oblique', fWeight: '300',
        fPath: 'data:font/woff2;base64,AQIDBA==', ascent: 75, origin: 3,
      },
    ]);

    const centerLayer = exported.animation.layers.find(l => l.nm === 'point-center') as unknown as Record<string, unknown>;
    const ks = centerLayer['ks'] as Record<string, Record<string, unknown>>;
    const doc = (((centerLayer['t'] as Record<string, Record<string, unknown>>)['d']['k']) as
      Array<Record<string, Record<string, unknown>>>)[0]['s'];

    // Center alignment ref is x=100, top baseline is y=30+(36-30)/3=32 => Lottie anchor = [100-100, 25-32, 0] = [0, -7, 0]
    expect(ks['a']).toEqual({ a: 0, k: [0, -7, 0] });
    expect(ks['o']).toEqual({ a: 0, k: 80 });
    expect(doc).toMatchObject({
      s: 30,
      f: 'Inter-Bold',
      t: 'Line 1\rLine 2',
      j: 2,
      tr: 100,
      lh: 36,
      ls: 4,
      fc: [1, 0.5, 0.25],
      sc: [0, 0, 0],
      sw: 2,
      of: true,
    });
    expect(doc['sz']).toBeUndefined();

    const reimported = convertLottieToIR(exported.animation);
    const reimportedCenter = reimported.scene.compositions[0].layers.find(l => l.name === 'point-center');

    expect(reimportedCenter?.type).toBe('text');
    if (reimportedCenter?.type === 'text') {
      expect(reimportedCenter.content).toMatchObject({
        text: 'Line 1\nLine 2',
        fontSize: 30,
        lineHeight: 36,
        letterSpacing: 3,
        baselineShift: 4,
        textAlign: 'center',
        stroke: { color: [0, 0, 0, 1], width: 2, paintOrder: 'fill-first' },
      });
    }
  });

  it('prevents base/range alpha double-multiplying and maps flag/ZWJ/modifier/decomposed Unicode clusters accurately', () => {
    const fonts: IRFontAsset[] = [
      { id: 'f-main', type: 'font', family: 'Noto Sans', style: 'normal', weight: 400, source: { kind: 'system' } },
      { id: 'f-alt', type: 'font', family: 'Noto Serif', style: 'normal', weight: 700, source: { kind: 'system' } },
    ];
    // Text: '🇨🇳A\n👨‍👩‍👧 B👋🏽Ce\u0301D' (note ASCII space before 'B' inside wrapped fixed box!)
    // Non-space clusters in lottie-web (based=2 skips both '\r' and ' '):
    // 0: '🇨🇳', 1: 'A', 2: '👨‍👩‍👧', 3: 'B', 4: '👋🏽', 5: 'C', 6: 'e', 7: '\u0301', 8: 'D'
    const text = '🇨🇳A\n👨‍👩‍👧 B👋🏽Ce\u0301D';
    const idxA = text.indexOf('A');
    const idxB = text.indexOf('B');
    const idxC = text.indexOf('C');
    const idxD = text.indexOf('D');

    const scene = buildTextScene([
      {
        id: 'rich-box',
        name: 'rich-box',
        type: 'text',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 12, y: 20, width: 240, height: 100 },
        content: {
          text,
          fontAssetId: 'f-main',
          fontSize: 20,
          lineHeight: 26,
          letterSpacing: 0,
          textAlign: 'justify',
          sizeMode: 'fixed',
          wrap: true,
          overflow: 'ellipsis',
          verticalAlign: 'center',
          paragraphSpacing: 8,
          decoration: 'underline',
          color: [1, 1, 1, 0.5],
          styleRanges: [
            { start: idxA, end: idxA + 1, fontAssetId: 'f-alt', fontSize: 30, color: [1, 0, 0, 0.25] },
            { start: idxB, end: idxB + 1, baselineShift: 5 },
            { start: idxC, end: idxC + 1, color: [0, 1, 0, 1] },
            { start: idxD, end: idxD + 1, letterSpacing: 2, stroke: { color: [0, 0, 1, 1], width: 1.5 } },
          ],
        },
      },
    ], fonts);

    const exported = convertIRToLottie(scene);

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);

    const layer = exported.animation.layers[0] as unknown as Record<string, unknown>;
    const ks = layer['ks'] as Record<string, Record<string, unknown>>;
    const textPayload = layer['t'] as Record<string, unknown>;
    const doc = ((textPayload['d'] as Record<string, unknown>)['k'] as Array<Record<string, Record<string, unknown>>>)[0]['s'];
    const animators = textPayload['a'] as Array<Record<string, Record<string, unknown>>>;

    // Layer opacity stays 100% (not 50%) so range alpha 0.25 does not become 0.125 and 1.0 is not capped at 0.5!
    expect(ks['o']).toEqual({ a: 0, k: 100 });
    expect(doc['j']).toBe(3);
    expect(doc['sz']).toEqual([240, 100]);
    expect((doc['ps'] as number[])?.[0]).toBe(12);

    const byName = new Map(animators.map(item => [String(item['nm']), item]));

    // Wrapped box uses `b: 2` (Characters Excluding Spaces) so indices stay invariant across space->newline wrapping:
    // Base alpha 50% covers [0,1) ('🇨🇳'), [2,5) ('👨‍👩‍👧', 'B', '👋🏽'), and [6,9) ('e\u0301D')
    expect(byName.get('base-alpha-0')?.['s']).toMatchObject({ b: 2, s: { k: 0 }, e: { k: 1 } });
    expect(byName.get('base-alpha-0')?.['a']).toEqual({ o: { a: 0, k: 50 } });
    expect(byName.get('base-alpha-1')?.['s']).toMatchObject({ b: 2, s: { k: 2 }, e: { k: 5 } });
    expect(byName.get('base-alpha-2')?.['s']).toMatchObject({ b: 2, s: { k: 6 }, e: { k: 9 } });

    // 'A' -> [1, 2) with exact o: 25; 'B' (after space!) -> [3, 4); 'C' -> [5, 6) with o omitted (100%); 'D' -> [8, 9)
    expect(byName.get('style-range-0')?.['s']).toMatchObject({ b: 2, s: { k: 1 }, e: { k: 2 } });
    expect(byName.get('style-range-0')?.['a']).toMatchObject({ o: { a: 0, k: 25 }, s: { a: 0, k: [150, 150, 100] } });
    expect(byName.get('style-range-1')?.['s']).toMatchObject({ b: 2, s: { k: 3 }, e: { k: 4 } });
    expect(byName.get('style-range-2')?.['s']).toMatchObject({ b: 2, s: { k: 5 }, e: { k: 6 } });
    expect(byName.get('style-range-2')?.['a']['o']).toBeUndefined();
    expect(byName.get('style-range-3')?.['s']).toMatchObject({ b: 2, s: { k: 8 }, e: { k: 9 } });

    expect(exported.diagnostics.map(d => d.code)).toEqual(expect.arrayContaining([
      'IR_TO_LOTTIE_UNSUPPORTED_TEXT_FEATURE',
      'IR_TO_LOTTIE_TEXT_LAYOUT_APPROXIMATED',
      'IR_TO_LOTTIE_TEXT_STYLE_RANGE_APPROXIMATED',
    ]));
  });

  it('preserves paragraph sz/ps glyphs, discrete glyph keyframes, and diagnoses unbaked glyph animators in mixed export', () => {
    const glyphPath = { c: true, v: [[0, -10], [10, -10], [10, 0]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [100, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const sourceLottie = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 200,
      h: 100,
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
        {
          ddd: 0, ind: 3, ty: 5, nm: 'anim-glyph', ks,
          t: {
            d: { k: [{ t: 0, s: { s: 40, f: 'OutlineFont', t: 'A', j: 0, tr: 0, lh: 40, fc: [1, 0, 0] } }] },
            p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } },
            a: [{ nm: 'fade', s: { b: 1, sh: 1, r: 1, s: { a: 0, k: 0 }, e: { a: 0, k: 100 }, a: { a: 0, k: 100 } }, a: { o: { a: 0, k: 0 } } }],
          },
          ip: 0, op: 30, st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(sourceLottie);

    // Without live-font edits, same-source round-trip keeps all three as `ty: 5` + `chars`.
    const untouched = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });

    expect(untouched.animation.layers.map(l => l.ty)).toEqual([5, 5, 5]);
    expect((untouched.animation as unknown as Record<string, unknown>)['chars']).toHaveLength(2);

    // Adding a live-font IRTextLayer omits `chars` while keeping paragraph outlines, A->AA epochs, and diagnosing flattened `t.a`!
    const edited = structuredClone(imported.scene);

    edited.assets.push({
      id: 'font-live', type: 'font', family: 'Inter', style: 'normal', weight: 400, source: { kind: 'system' },
    });
    edited.compositions[0].layers.push({
      id: 'live-subtitle',
      name: 'live-subtitle',
      type: 'text',
      visible: true,
      time: { inFrame: 0, outFrame: 30 },
      content: {
        text: 'A B',
        fontAssetId: 'font-live',
        fontSize: 18,
        lineHeight: 22,
        letterSpacing: 0,
        textAlign: 'center',
        color: [1, 1, 1, 1],
        styleRanges: [{ start: 2, end: 3, color: [0, 1, 1, 1] }],
      },
    });

    const mixedExport = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const subtitleOut = mixedExport.animation.layers.find(l => l.nm === 'live-subtitle') as unknown as Record<string, unknown>;
    const paraOut = mixedExport.animation.layers.find(l => l.nm === 'para-glyph') as unknown as Record<string, unknown>;
    const kfOut = mixedExport.animation.layers.find(l => l.nm === 'kf-glyph') as unknown as Record<string, unknown>;
    const animOut = mixedExport.animation.layers.find(l => l.nm === 'anim-glyph') as unknown as Record<string, unknown>;

    expect(subtitleOut?.['ty']).toBe(5);
    // Point text (`sz` absent) keeps `b: 1` (`Characters`) so `[2, 3)` selects `'B'`.
    expect((((subtitleOut?.['t'] as Record<string, unknown>)['a'] as Array<Record<string, unknown>>)[0]['s'])).toMatchObject({
      b: 1, s: { k: 2 }, e: { k: 3 },
    });
    expect(paraOut?.['ty']).toBe(4);
    expect((paraOut?.['shapes'] as Array<{ it: Array<Record<string, unknown>> }>)[0].it.filter(
      item => item['ty'] === 'sh',
    )).toHaveLength(2);
    expect(kfOut?.['ty']).toBe(4);
    expect(kfOut?.['shapes']).toHaveLength(2);
    expect(animOut?.['ty']).toBe(4);
    expect((mixedExport.animation as unknown as Record<string, unknown>)['chars']).toBeUndefined();
    expect(mixedExport.diagnostics.some(
      d => d.code === 'IR_TO_LOTTIE_UNSUPPORTED_TEXT_FEATURE' && d.feature === 'embedded-glyph-text-animation',
    )).toBe(true);
  });

  it('preserves multi-keyframe fonts on round-trip, keeps stroke-only text hollow, and protects base stroke visibility under range alpha', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const multiFontAndHollowSource = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 200,
      h: 100,
      fonts: {
        list: [
          { fName: 'F1', fFamily: 'FamilyOne', fStyle: 'Regular' },
          { fName: 'F2', fFamily: 'FamilyTwo', fStyle: 'Bold' },
        ],
      },
      layers: [
        {
          ddd: 0, ind: 1, ty: 5, nm: 'multi-font', ks,
          t: {
            d: {
              k: [
                { t: 0, s: { s: 24, f: 'F1', t: 'One', j: 0, tr: 0, lh: 28, fc: [1, 1, 1] } },
                { t: 15, s: { s: 24, f: 'F2', t: 'Two', j: 0, tr: 0, lh: 28, fc: [1, 1, 1] } },
              ],
            },
            p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [],
          },
          ip: 0, op: 30, st: 0,
        },
        {
          ddd: 0, ind: 2, ty: 5, nm: 'hollow-stroke', ks,
          t: {
            d: {
              k: [{ t: 0, s: { s: 24, f: 'F1', t: 'Outline', j: 0, tr: 0, lh: 28, sc: [1, 0, 0], sw: 2 } }],
            },
            p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [],
          },
          ip: 0, op: 30, st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(multiFontAndHollowSource);
    const roundTripped = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });

    expect(roundTripped.animation.fonts?.list?.map(font => font.fName).sort()).toEqual(['F1', 'F2']);

    const hollowIRLayer = imported.scene.compositions[0].layers.find(l => l.name === 'hollow-stroke');

    expect(hollowIRLayer?.type).toBe('text');
    if (hollowIRLayer?.type === 'text') {
      expect(hollowIRLayer.content.color).toEqual([0, 0, 0, 0]);
    }

    const pureExport = convertIRToLottie(imported.scene);
    const pureHollow = pureExport.animation.layers.find(l => l.nm === 'hollow-stroke') as unknown as Record<string, unknown>;
    const pureHollowDoc = (((pureHollow['t'] as Record<string, Record<string, unknown>>)['d']['k'] as
      Array<Record<string, Record<string, unknown>>>)[0]['s']);

    expect(pureHollowDoc['fc']).toBeUndefined();
    expect(pureHollowDoc['sc']).toEqual([1, 0, 0]);
    expect(pureHollowDoc['sw']).toBe(2);

    // Adding a per-range fill override onto hollow stroked text must not hide the non-overridden stroke with `o: 0`.
    const rangeScene = buildTextScene(
      [
        {
          id: 'stroked-range',
          name: 'stroked-range',
          type: 'text',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: {
            text: 'AB',
            fontAssetId: 'font-1',
            fontSize: 24,
            lineHeight: 28,
            letterSpacing: 0,
            textAlign: 'left',
            color: [0, 0, 0, 0],
            stroke: { color: [1, 0, 0, 1], width: 2, paintOrder: 'stroke-first' },
            styleRanges: [{ start: 0, end: 1, color: [0, 1, 0, 1] }],
          },
        },
      ],
      [{ id: 'font-1', type: 'font', family: 'Inter', style: 'normal', weight: 400, source: { kind: 'system' } }],
    );
    const rangeExport = convertIRToLottie(rangeScene);
    const rangeLayer = rangeExport.animation.layers[0] as unknown as Record<string, Record<string, unknown>>;
    const rangeDoc = ((rangeLayer['t']['d'] as Record<string, unknown>)['k'] as
      Array<Record<string, Record<string, unknown>>>)[0]['s'];
    const animators = rangeLayer['t']['a'] as Array<{ nm?: string; a: Record<string, unknown> }>;

    expect(rangeDoc['fc']).toBeUndefined();
    expect(animators.some(anim => anim.nm?.startsWith('base-alpha-'))).toBe(false);
    expect(rangeExport.diagnostics.some(d => d.code === 'IR_TO_LOTTIE_TEXT_ALPHA_APPROXIMATED')).toBe(true);
  });
});
