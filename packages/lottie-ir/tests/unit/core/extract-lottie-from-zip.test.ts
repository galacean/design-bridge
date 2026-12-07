import JSZip from '@progress/jszip-esm';
import { describe, expect, it } from 'vitest';
import { convertLottieToIR, extractLottieFromZip, LOTTIE_CONVERTER_ERROR_CODES } from '@galacean/lottie-ir';

describe('extractLottieFromZip', () => {
  it('returns JSON, its directory, and embeddable resources', async () => {
    if (typeof globalThis.btoa === 'undefined') {
      globalThis.btoa = (input: string): string => Buffer.from(input, 'binary').toString('base64');
    }

    const zip = new JSZip();

    zip.file('pack/data.json', JSON.stringify({ v: '5.7.0' }));
    zip.file('pack/images/a.png', new Uint8Array([1, 2, 3]));
    zip.file('pack/fonts/a.woff2', new Uint8Array([4, 5, 6]));
    zip.file('_MACOSX/pack/images/ignored.png', new Uint8Array([9]));

    const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    const result = await extractLottieFromZip(zipBuffer);

    expect(result.dirPath).toBe('pack');
    expect(result.json).toContain('5.7.0');
    expect(Object.keys(result.resources).sort()).toEqual(['pack/fonts/a.woff2', 'pack/images/a.png']);
    expect(result.resources['pack/images/a.png'].startsWith('data:image/png;base64,')).toBe(true);
    expect(result.resources['pack/fonts/a.woff2'].startsWith('data:font/woff2;base64,')).toBe(true);
  });

  it('throws when the archive contains no JSON file', async () => {
    const zip = new JSZip();

    zip.file('pack/images/a.png', new Uint8Array([1, 2, 3]));
    const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });

    await expect(extractLottieFromZip(zipBuffer)).rejects.toMatchObject({
      code: LOTTIE_CONVERTER_ERROR_CODES.ZIP_JSON_NOT_FOUND,
    });
  });

  it('skips dotLottie manifest.json, keeps ./ archive paths, and normalizes relative asset lookups', async () => {
    const zip = new JSZip();

    zip.file('manifest.json', JSON.stringify({ animations: [{ id: 'main' }] }));
    zip.file('./animations/main.json', JSON.stringify({
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      assets: [{ id: 'img_0', w: 64, h: 64, u: '../images/', p: './hero.webp', e: 0 }],
      layers: [{
        ddd: 0, ind: 1, ty: 2, nm: 'hero', refId: 'img_0',
        ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
        ip: 0, op: 30, st: 0,
      }],
    }));
    zip.file('images/hero.webp', new Uint8Array([82, 73, 70, 70]));

    const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    const extracted = await extractLottieFromZip(zipBuffer);
    const imported = convertLottieToIR(extracted.json, { zipResources: extracted });

    expect(imported.scene.assets[0]).toMatchObject({
      id: 'img_0',
      type: 'image',
      source: { kind: 'embedded', mimeType: 'image/webp' },
    });
  });
});
