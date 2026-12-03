import { describe, expect, it } from 'vitest';
import {
  createDemoLottieJson,
  runLottieRoundTripComparison,
} from '../src/pages/lottie2ir/convert-lottie-round-trip';

describe('Lottie ↔ IR workbench comparison', () => {
  it('restores full structure in preserved-data mode and reports unsupported-layer differences in normalized mode', () => {
    const demoJson = createDemoLottieJson();

    const preserved = runLottieRoundTripComparison(demoJson, 'preserved-data');

    expect(preserved.isError).toBe(false);
    expect(preserved.shallowDiffs).toEqual([]);
    expect(preserved.roundTripData?.layers).toHaveLength(2);
    expect(preserved.preservationReport.hasSourceDocument).toBe(true);
    expect(preserved.preservationReport.restoredPools).toEqual({
      layers: 1,
      markers: 1,
    });

    const normalized = runLottieRoundTripComparison(demoJson, 'normalized');

    expect(normalized.isError).toBe(false);
    expect(normalized.roundTripData?.layers).toHaveLength(1);
    expect(normalized.shallowDiffs).toContain('layers: 数量不同 (2 → 1)');
    expect(normalized.diagnostics).toContainEqual(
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
