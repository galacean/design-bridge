import { describe, expect, it } from 'vitest';
import {
  createDemoLottieJson,
  runLottieRoundTripComparison,
} from '../src/pages/lottie2ir/convert-lottie-round-trip';

describe('Lottie ↔ IR workbench comparison', () => {
  it('restores full structure in preserved-data mode and exports normalized shapes cleanly', () => {
    const demoJson = createDemoLottieJson();

    const preserved = runLottieRoundTripComparison(demoJson, 'preserved-data');

    expect(preserved.isError).toBe(false);
    expect(preserved.shallowDiffs).toEqual([]);
    expect(preserved.roundTripData?.layers).toHaveLength(2);
    expect(preserved.preservationReport.hasSourceDocument).toBe(true);
    expect(preserved.preservationReport.restoredPools).toEqual({
      markers: 1,
    });

    const normalized = runLottieRoundTripComparison(demoJson, 'normalized');

    expect(normalized.isError).toBe(false);
    expect(normalized.roundTripData?.layers).toHaveLength(2);
    expect(normalized.shallowDiffs).toEqual(['markers: 数量不同 (1 → 0)']);

    const withTextLayer = JSON.parse(demoJson) as {
      layers: unknown[];
      fonts?: unknown;
    };

    withTextLayer.fonts = { list: [{ fName: 'Roboto-Regular', fFamily: 'Roboto', fStyle: 'Regular' }] };
    withTextLayer.layers.unshift({
      ddd: 0,
      ind: 99,
      ty: 5,
      nm: 'title-text',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [100, 80, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      t: {
        d: { k: [{ t: 0, s: { s: 24, f: 'Roboto-Regular', t: 'Hello', j: 0, tr: 0, lh: 28, fc: [1, 1, 1] } }] },
        p: {},
        m: { g: 1, a: { a: 0, k: [0, 0] } },
        a: [],
      },
      ip: 0,
      op: 60,
      st: 0,
      bm: 0,
    });

    const normalizedWithText = runLottieRoundTripComparison(JSON.stringify(withTextLayer), 'normalized');

    expect(normalizedWithText.roundTripData?.layers).toHaveLength(2);
    expect(normalizedWithText.shallowDiffs).toContain('layers: 数量不同 (3 → 2)');
    expect(normalizedWithText.diagnostics).toContainEqual(
      expect.objectContaining({
        stage: 'IR → Lottie',
        code: 'IR_TO_LOTTIE_UNSUPPORTED_LAYER_TYPE',
      }),
    );
  });

  it('resolves relative asset URLs and zipResources on preview copies without mutating roundTripData', () => {
    const imageLottie = JSON.stringify({
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 200,
      h: 200,
      nm: 'img-test',
      assets: [
        { id: 'img_0', w: 100, h: 100, u: 'images/', p: 'hero.png', e: 0 },
      ],
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 2,
          nm: 'hero-layer',
          refId: 'img_0',
          sr: 1,
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [100, 100, 0] },
            a: { a: 0, k: [50, 50, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          ao: 0,
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    });

    const remoteResult = runLottieRoundTripComparison(imageLottie, 'preserved-data', {
      resourceBaseUrl: 'https://cdn.example.com/lottie/sample/data.json',
    });
    const previewAssets = (remoteResult.previewRoundTripData?.assets ?? []) as unknown as Array<Record<string, unknown>>;
    const rawAssets = (remoteResult.roundTripData?.assets ?? []) as unknown as Array<Record<string, unknown>>;

    expect(previewAssets[0]?.['p']).toBe('https://cdn.example.com/lottie/sample/images/hero.png');
    expect(rawAssets[0]?.['u']).toBe('images/');
    expect(rawAssets[0]?.['p']).toBe('hero.png');

    const zipResult = runLottieRoundTripComparison(imageLottie, 'normalized', {
      zipResources: {
        resources: { 'images/hero.png': 'data:image/png;base64,iVBORw0KGgo=' },
        dirPath: '',
      },
    });
    const origZipAssets = (zipResult.previewOriginalData.assets ?? []) as unknown as Array<Record<string, unknown>>;

    expect(origZipAssets[0]?.['e']).toBe(1);
    expect(String(origZipAssets[0]?.['p'])).toMatch(/^data:image\/png;base64,/);
  });
});
