import { describe, expect, it } from 'vitest';

import { createIRScene } from '@galacean/animation-ir/adapter';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { makeComposition, makeLayer } from './test-scene';

const IMAGE_ASSET = {
  id: 'atlas',
  type: 'image' as const,
  source: { kind: 'url' as const, url: 'https://example.com/atlas.png' },
};

describe('IRImageContent sourceRect and spriteSheet validation', () => {
  it('accepts valid atlas sourceRect and spriteSheet configurations', () => {
    const scene = createIRScene(makeComposition({
      layers: [
        makeLayer({
          id: 'sprite',
          type: 'image',
          localBounds: { x: 0, y: 0, width: 120, height: 80 },
          content: {
            assetId: 'atlas',
            sourceRect: { u: 0.25, v: 0.5, width: 0.75, height: 0.5, rotated: true },
            spriteSheet: { rows: 3, columns: 4, totalFrames: 10, animate: true, loop: false, cycleFrames: 24 },
          },
        }),
      ],
    }), [IMAGE_ASSET]);

    expect(validateIRScene(scene)).toEqual({ valid: true, errors: [], warnings: [] });
  });

  it.each([
    [{ u: -0.1, v: 0, width: 0.5, height: 0.5 }, 'compositions[0].layers[0].content.sourceRect.u'],
    [{ u: 1, v: 0, width: 0.5, height: 0.5 }, 'compositions[0].layers[0].content.sourceRect.u'],
    [{ u: 0, v: -0.01, width: 0.5, height: 0.5 }, 'compositions[0].layers[0].content.sourceRect.v'],
    [{ u: 0, v: 0, width: 0, height: 0.5 }, 'compositions[0].layers[0].content.sourceRect.width'],
    [{ u: 0.6, v: 0, width: 0.5, height: 0.5 }, 'compositions[0].layers[0].content.sourceRect.width'],
    [{ u: 0, v: 0.7, width: 0.5, height: 0.4 }, 'compositions[0].layers[0].content.sourceRect.height'],
    [
      { u: 0, v: 0, width: 1, height: 1, rotated: 'yes' as unknown as boolean },
      'compositions[0].layers[0].content.sourceRect.rotated',
    ],
  ])('rejects invalid sourceRect %j at %s', (sourceRect, expectedPath) => {
    const scene = createIRScene(makeComposition({
      layers: [
        makeLayer({
          id: 'sprite',
          type: 'image',
          localBounds: { x: 0, y: 0, width: 64, height: 64 },
          content: { assetId: 'atlas', sourceRect },
        }),
      ],
    }), [IMAGE_ASSET]);

    const result = validateIRScene(scene);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'IR_LAYER_IMAGE_CONTENT_INVALID', path: expectedPath }),
    ]));
  });

  it.each([
    [{ rows: 0, columns: 2 }, 'compositions[0].layers[0].content.spriteSheet.rows'],
    [{ rows: 2, columns: 1.5 }, 'compositions[0].layers[0].content.spriteSheet.columns'],
    [{ rows: 2, columns: 2, totalFrames: 5 }, 'compositions[0].layers[0].content.spriteSheet.totalFrames'],
    [{ rows: 2, columns: 2, totalFrames: 0 }, 'compositions[0].layers[0].content.spriteSheet.totalFrames'],
    [
      { rows: 2, columns: 2, animate: 1 as unknown as boolean },
      'compositions[0].layers[0].content.spriteSheet.animate',
    ],
    [{ rows: 2, columns: 2, loop: 'true' as unknown as boolean }, 'compositions[0].layers[0].content.spriteSheet.loop'],
    [{ rows: 2, columns: 2, cycleFrames: 0 }, 'compositions[0].layers[0].content.spriteSheet.cycleFrames'],
  ])('rejects invalid spriteSheet %j at %s', (spriteSheet, expectedPath) => {
    const scene = createIRScene(makeComposition({
      layers: [
        makeLayer({
          id: 'sprite',
          type: 'image',
          localBounds: { x: 0, y: 0, width: 64, height: 64 },
          content: { assetId: 'atlas', spriteSheet },
        }),
      ],
    }), [IMAGE_ASSET]);

    const result = validateIRScene(scene);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'IR_LAYER_IMAGE_CONTENT_INVALID', path: expectedPath }),
    ]));
  });
});
