import { describe, expect, it } from 'vitest';
import { IREndBehavior, type IRComposition } from '@galacean/animation-ir';
import { createIRScene } from '@galacean/animation-ir/adapter';
import { convertIRToLottie } from '@galacean/lottie-ir';
import { parseEmbeddedImageDimensions } from '../../../src/common/image-dimensions';
import { validateLottieSchema } from '../../helpers/lottie-schema';

function makeRootComposition(overrides: Partial<IRComposition> = {}): IRComposition {
  return {
    id: 'root',
    name: 'root-comp',
    width: 605,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
    ...overrides,
  };
}

function makePngHeaderBase64(width: number, height: number): string {
  const bytes = new Uint8Array(24);

  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;

  return Buffer.from(bytes).toString('base64');
}

function makeGifHeaderBase64(width: number, height: number): string {
  const bytes = new Uint8Array(10);

  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  bytes[6] = width & 0xff;
  bytes[7] = (width >>> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (height >>> 8) & 0xff;

  return Buffer.from(bytes).toString('base64');
}

function makeJpegHeaderBase64(width: number, height: number): string {
  // SOI + APP0 (empty) + SOF0 with height/width + EOI
  const bytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);

  return Buffer.from(bytes).toString('base64');
}

function makeWebpVp8xHeaderBase64(width: number, height: number): string {
  const bytes = new Uint8Array(30);

  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;

  bytes[24] = wMinus1 & 0xff;
  bytes[25] = (wMinus1 >>> 8) & 0xff;
  bytes[26] = (wMinus1 >>> 16) & 0xff;
  bytes[27] = hMinus1 & 0xff;
  bytes[28] = (hMinus1 >>> 8) & 0xff;
  bytes[29] = (hMinus1 >>> 16) & 0xff;

  return Buffer.from(bytes).toString('base64');
}

describe('convertIRToLottie sprite-sheet natural dimensions and ks.s scaling', () => {
  it('preserves natural image asset dimensions and uses ks.s instead of pr:none when imageDimensions is provided', () => {
    const sheetUrl = 'https://cdn.example.com/sprite-2048.png';
    const scene = createIRScene(makeRootComposition({
      layers: [
        {
          id: 'sprite-1',
          name: 'sprite-1',
          type: 'image',
          visible: true,
          time: { inFrame: 0, outFrame: 48 },
          localBounds: { x: 0, y: 0, width: 605, height: 400 },
          content: {
            assetId: 'img-sheet',
            spriteSheet: { rows: 8, columns: 6, totalFrames: 48, animate: true, loop: false, cycleFrames: 48 },
          },
        },
      ],
    }), [
      { id: 'img-sheet', type: 'image', source: { kind: 'url', url: sheetUrl } },
    ]);

    const result = convertIRToLottie(scene, {
      imageDimensions: {
        'img-sheet': { width: 2048, height: 2048 },
      },
    });
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const assets = (result.animation.assets ?? []) as unknown as Array<Record<string, unknown>>;
    const imageAsset = assets.find(asset => asset['p'] === sheetUrl)!;
    const precompAsset = assets.find(asset => Array.isArray(asset['layers']))!;
    const innerLayer = (precompAsset['layers'] as Array<Record<string, unknown>>)[0];
    const innerKs = innerLayer['ks'] as Record<string, { a: number; k: unknown }>;

    expect(imageAsset['w']).toBe(2048);
    expect(imageAsset['h']).toBe(2048);
    expect(imageAsset['pr']).toBeUndefined();

    // scaleX = (6 * 605 / 2048) * 100 = 177.24609375 -> 177.246094; scaleY = (8 * 400 / 2048) * 100 = 156.25
    expect(innerKs['s']).toEqual({ a: 0, k: [177.246094, 156.25, 100] });

    const posKeyframes = innerKs['p']['k'] as Array<{ t: number; s: number[]; h?: number }>;

    expect(posKeyframes[0].s).toEqual([0, 0, 0]);
    expect(posKeyframes[1].s).toEqual([-605, 0, 0]);
    expect(posKeyframes[6].s).toEqual([0, -400, 0]);

    // Also supports keying imageDimensions by image URL.
    const byUrlResult = convertIRToLottie(scene, {
      imageDimensions: {
        [sheetUrl]: { width: 2048, height: 2048 },
      },
    });
    const byUrlImageAsset = ((byUrlResult.animation.assets ?? []) as unknown as Array<Record<string, unknown>>)
      .find(asset => asset['p'] === sheetUrl)!;

    expect(byUrlImageAsset['w']).toBe(2048);
    expect(byUrlImageAsset['h']).toBe(2048);
    expect(byUrlImageAsset['pr']).toBeUndefined();
  });

  it('auto-detects natural dimensions from embedded PNG headers without pr:none and handles rotated sourceRect', () => {
    const pngBase64 = makePngHeaderBase64(1024, 512);
    const scene = createIRScene(makeRootComposition({
      width: 200,
      height: 200,
      layers: [
        {
          id: 'rotated-atlas',
          name: 'rotated-atlas',
          type: 'image',
          visible: true,
          time: { inFrame: 0, outFrame: 20 },
          localBounds: { x: 0, y: 0, width: 64, height: 48 },
          content: {
            assetId: 'atlas-png',
            sourceRect: { u: 0.25, v: 0.5, width: 0.5, height: 0.5, rotated: true },
            spriteSheet: { rows: 2, columns: 2, totalFrames: 4, animate: true, loop: false, cycleFrames: 20 },
          },
        },
      ],
    }), [
      { id: 'atlas-png', type: 'image', source: { kind: 'embedded', mimeType: 'image/png', data: pngBase64 } },
    ]);

    const result = convertIRToLottie(scene);
    const schemaReport = validateLottieSchema(result.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);

    const assets = (result.animation.assets ?? []) as unknown as Array<Record<string, unknown>>;
    const imageAsset = assets.find(asset => typeof asset['p'] === 'string')!;
    const precompAsset = assets.find(asset => Array.isArray(asset['layers']))!;
    const innerLayer = (precompAsset['layers'] as Array<Record<string, unknown>>)[0];
    const innerKs = innerLayer['ks'] as Record<string, { a: number; k: unknown }>;

    expect(imageAsset['w']).toBe(1024);
    expect(imageAsset['h']).toBe(512);
    expect(imageAsset['pr']).toBeUndefined();

    // Verify exact 2D Lottie transform P = p + R(-90deg) * (S * (q - a)) maps cell (0, 0) to [0..64, 0..48].
    const [ax, ay] = innerKs['a']['k'] as number[];
    const [sxPct, syPct] = innerKs['s']['k'] as number[];
    const [px, py] = (innerKs['p']['k'] as Array<{ s: number[] }>)[0].s;
    const sx = sxPct / 100;
    const sy = syPct / 100;
    const transformRotated = (qx: number, qy: number): [number, number] => {
      const dx = (qx - ax) * sx;
      const dy = (qy - ay) * sy;

      // R(-90deg) in screen coords (+x right, +y down): (dx, dy) -> (dy, -dx)
      return [px + dy, py - dx];
    };

    // Sub-region local top-right corner (u+rectW, v) = (768, 256) -> viewport (0, 0).
    const [tlX, tlY] = transformRotated(768, 256);
    // Cell (0, 0) opposite corner: local x moves -rectW*W/rows = -256, y moves +rectH*H/cols = +128 -> (512, 384) -> (64, 48).
    const [brX, brY] = transformRotated(512, 384);

    expect(tlX).toBeCloseTo(0, 3);
    expect(tlY).toBeCloseTo(0, 3);
    expect(brX).toBeCloseTo(64, 3);
    expect(brY).toBeCloseTo(48, 3);
  });

  it('falls back to virtual dimensions and pr:none when natural image dimensions are unknown', () => {
    const scene = createIRScene(makeRootComposition({
      layers: [
        {
          id: 'sprite-unknown',
          name: 'sprite-unknown',
          type: 'image',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 100, height: 80 },
          content: {
            assetId: 'img-remote',
            spriteSheet: { rows: 2, columns: 3, totalFrames: 6, animate: true, loop: false, cycleFrames: 30 },
          },
        },
      ],
    }), [
      { id: 'img-remote', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/unknown.png' } },
    ]);

    const result = convertIRToLottie(scene);
    const assets = (result.animation.assets ?? []) as unknown as Array<Record<string, unknown>>;
    const imageAsset = assets.find(asset => typeof asset['p'] === 'string')!;
    const precompAsset = assets.find(asset => Array.isArray(asset['layers']))!;
    const innerLayer = (precompAsset['layers'] as Array<Record<string, unknown>>)[0];
    const innerKs = innerLayer['ks'] as Record<string, { a: number; k: unknown }>;

    expect(imageAsset['w']).toBe(300);
    expect(imageAsset['h']).toBe(160);
    expect(imageAsset['pr']).toBe('none');
    expect(innerKs['s']).toEqual({ a: 0, k: [100, 100, 100] });
  });

  it('parses PNG, GIF, JPEG, and WebP headers and rejects invalid imageDimensions option', () => {
    expect(parseEmbeddedImageDimensions(makePngHeaderBase64(2048, 1024))).toEqual({ width: 2048, height: 1024 });
    expect(parseEmbeddedImageDimensions(makeGifHeaderBase64(320, 240))).toEqual({ width: 320, height: 240 });
    expect(parseEmbeddedImageDimensions(makeJpegHeaderBase64(800, 600))).toEqual({ width: 800, height: 600 });
    expect(parseEmbeddedImageDimensions(makeWebpVp8xHeaderBase64(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(parseEmbeddedImageDimensions('AQIDBA==')).toBeUndefined();

    const validScene = createIRScene(makeRootComposition());

    expect(() => convertIRToLottie(validScene, {
      imageDimensions: { a: { width: 0, height: 100 } },
    })).toThrowError(TypeError);
    expect(() => convertIRToLottie(validScene, {
      imageDimensions: [] as unknown as Record<string, { width: number; height: number }>,
    })).toThrowError(TypeError);
  });
});
