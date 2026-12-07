import { describe, expect, it } from 'vitest';
import { DataType, EndBehavior, ItemType } from '@galacean/effects-specification';
import {
  convertGEInputToLottie,
  createDemoGESceneJson,
} from '../src/pages/ge2lottie/convert-ge-to-lottie';

function createRelativeImageGEScene(imageUrl: string) {
  return {
    version: '3.6',
    type: 'ge',
    compositionId: 'root',
    compositions: [
      {
        id: 'root',
        name: 'Relative Asset Scene',
        duration: 1.5,
        startTime: 0,
        endBehavior: EndBehavior.restart,
        previewSize: [320, 240],
        camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
        components: [{ id: 'comp-component' }],
        items: [{ id: 'sprite-1' }],
      },
    ],
    items: [
      {
        id: 'sprite-1',
        name: 'Sprite',
        type: ItemType.sprite,
        duration: 1.5,
        delay: 0,
        visible: true,
        endBehavior: EndBehavior.restart,
        components: [{ id: 'sprite-component' }],
        transform: { position: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1 } },
      },
    ],
    components: [
      {
        id: 'comp-component',
        dataType: DataType.CompositionComponent,
        item: { id: 'root' },
        items: [{ id: 'sprite-1' }],
        sceneBindings: [],
      },
      {
        id: 'sprite-component',
        dataType: DataType.SpriteComponent,
        item: { id: 'sprite-1' },
        renderer: { texture: { id: 'tex-1' } },
      },
    ],
    images: [{ id: 'img-1', url: imageUrl }],
    textures: [{ id: 'tex-1', dataType: DataType.Texture, source: { id: 'img-1' } }],
    fonts: [],
    plugins: [],
    miscs: [],
  };
}

describe('GE → Lottie workbench workflow', () => {
  it('converts the built-in demo GE scene with transform animations and sprite-sheet precomp', () => {
    const demoJson = createDemoGESceneJson();
    const result = convertGEInputToLottie(demoJson, {
      frameRate: 30,
    });

    expect(result.error).toBeNull();
    expect(result.lottieAnimation).not.toBeNull();
    expect(result.stats).not.toBeNull();
    expect(result.stats?.width).toBe(480);
    expect(result.stats?.height).toBe(360);
    expect(result.stats?.frameRate).toBe(30);
    expect(result.stats?.inPoint).toBe(0);
    expect(result.stats?.outPoint).toBe(60);
    expect(result.stats?.sourceItemCount).toBe(3);
    expect(result.stats?.lottieLayerCount).toBe(3);
    // 1 sprite-sheet image asset + 1 clipping precomp asset
    expect(result.stats?.lottieAssetCount).toBe(2);
    expect(result.lottieJsonText.length).toBeGreaterThan(100);

    const layers = (result.lottieAnimation?.layers ?? []) as unknown as Array<Record<string, unknown>>;
    const pivotLayer = layers.find(layer => layer['nm'] === 'orbit-pivot');
    const cardLayer = layers.find(layer => layer['nm'] === 'orbit-card');
    const pivotKs = pivotLayer?.['ks'] as Record<string, Record<string, unknown>> | undefined;
    const cardKs = cardLayer?.['ks'] as Record<string, Record<string, unknown>> | undefined;

    expect(pivotKs?.['p']?.['a']).toBe(1);
    expect(pivotKs?.['r']?.['a']).toBe(1);
    expect(cardKs?.['s']?.['a']).toBe(1);
    expect(cardKs?.['o']?.['a']).toBe(1);
  });

  it('resolves relative image URLs for both GE preview and exported Lottie assets', () => {
    const rawScene = createRelativeImageGEScene('./images/hero.png');
    const result = convertGEInputToLottie(JSON.stringify(rawScene), {
      frameRate: 24,
      resourceBaseUrl: 'https://cdn.example.com/bundles/demo/scene.json',
    });

    expect(result.error).toBeNull();
    const previewImages = result.previewSource['images'] as Array<Record<string, unknown>>;

    expect(previewImages[0]?.['url']).toBe('https://cdn.example.com/bundles/demo/images/hero.png');

    const assets = (result.lottieAnimation?.assets ?? []) as unknown as Array<Record<string, unknown>>;

    expect(assets).toContainEqual(
      expect.objectContaining({
        p: 'https://cdn.example.com/bundles/demo/images/hero.png',
        e: 0,
      }),
    );
  });

  it('rejects invalid input JSON and non-positive frame rates', () => {
    expect(() => convertGEInputToLottie('{}', { frameRate: 30 })).toThrowError(TypeError);
    expect(() => convertGEInputToLottie(createDemoGESceneJson(), { frameRate: 0 })).toThrowError(TypeError);
  });
});
