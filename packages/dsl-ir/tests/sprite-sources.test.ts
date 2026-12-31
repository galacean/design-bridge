import { describe, expect, it } from 'vitest';
import {
  IREndBehavior,
  type IRComposition,
  type IRImageLayer,
  type IRPrecompLayer,
  type IRScene,
} from '@galacean/animation-ir';
import { createIRScene, getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { convertDSLToIR, convertIRToDSL, type Composition, type Layer } from '../src';

function makeMultiPageSpriteSheetScene(): IRScene {
  const page0: IRImageLayer = {
    id: 'sprite-page-0',
    name: 'sprite_00',
    type: 'image',
    time: { inFrame: 0, outFrame: 24 },
    endBehavior: IREndBehavior.Destroy,
    visible: true,
    localBounds: { x: 0, y: 0, width: 400, height: 400 },
    transform: {
      position: { type: 'static', value: [200, 200, 0] },
      anchor: { type: 'static', value: [200, 200, 0] },
    },
    content: {
      assetId: 'sheet-img-0',
      spriteSheet: { rows: 5, columns: 5, totalFrames: 24, animate: true, loop: false },
    },
  };
  const page1: IRImageLayer = {
    id: 'sprite-page-1',
    name: 'sprite_01',
    type: 'image',
    time: { inFrame: 23.16, outFrame: 48 },
    endBehavior: IREndBehavior.Freeze,
    visible: true,
    localBounds: { x: 0, y: 0, width: 400, height: 400 },
    transform: {
      position: { type: 'static', value: [200, 200, 0] },
      anchor: { type: 'static', value: [200, 200, 0] },
      opacity: {
        type: 'keyframed',
        keyframes: [
          { frame: 23.16, value: 0 },
          { frame: 23.998, value: 0 },
          { frame: 24, value: 1 },
          { frame: 48, value: 1 },
        ],
      },
    },
    content: {
      assetId: 'sheet-img-1',
      spriteSheet: { rows: 5, columns: 5, totalFrames: 24, animate: true, loop: false },
    },
  };

  const composition: IRComposition = {
    id: 'sprite-root',
    name: 'mascot_wave',
    width: 400,
    height: 400,
    frameRate: 24,
    inPoint: 0,
    outPoint: 48,
    endBehavior: IREndBehavior.Loop,
    layers: [page0, page1],
  };

  return createIRScene(composition, [
    { id: 'sheet-img-0', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/sheet_0.png' } },
    { id: 'sheet-img-1', type: 'image', source: { kind: 'url', url: 'https://cdn.example.com/sheet_1.png' } },
  ]);
}

function makeHostDSL(heroLayerOverrides: Partial<Layer> = {}): Composition {
  const heroLayer: Layer = {
    id: 'hero-mascot',
    name: 'Mascot',
    type: 'layer',
    width: 200,
    height: 200,
    description: { self: 'Waving mascot', composite: 'Hero element in center' },
    time_range: [0.5, 4],
    position: {
      a: true,
      animation: [
        { t: [0.5, 1.5], start: [375, 900, 1], end: [375, 700, 1], easing: [0.42, 0, 0.58, 1] },
      ],
    },
    rotation: { a: false, value: [0, 0, 15] },
    scale: {
      a: true,
      animation: [
        { t: [0.5, 1.5], start: [0.8, 0.8, 1], end: [1.2, 1.0, 1], easing: [0.25, 0.1, 0.25, 1] },
      ],
    },
    anchor: { a: false, value: [100, 100, 0] },
    opacity: {
      a: true,
      animation: [
        { t: [0.5, 1.0], start: [0], end: [1], easing: [0, 0, 1, 1] },
      ],
    },
    asset: { source: 'user', url: 'https://cdn.example.com/mascot-poster.png', prompt: '' },
    ...heroLayerOverrides,
  } as Layer;

  return {
    meta: { name: 'Promo Banner', duration: 4, fps: 30, width: 750, height: 1624, loop: true },
    layers: [
      {
        id: 'bg',
        name: 'Background',
        type: 'layer',
        width: 750,
        height: 1624,
        description: { self: 'Background', composite: 'Full bleed background' },
        position: { a: false, value: [375, 812, 0] },
        anchor: { a: false, value: [375, 812, 0] },
        asset: { source: 'user', url: 'https://cdn.example.com/bg.png', prompt: '' },
      },
      heroLayer,
      {
        id: 'title',
        name: 'Title',
        type: 'text',
        width: 400,
        height: 60,
        description: { self: 'Promo title', composite: 'Top headline' },
        position: { a: false, value: [375, 220, 2] },
        text: { content: '双十一狂欢', size: 48, color: '#ffffff', align: 'center' },
      },
    ],
  };
}

describe('DSLSpriteSource embedded sprite-sheet placement & atomic editing', () => {
  it('replaces a matched image placeholder with a nested sprite-sheet Precomp preserving full animations and Z order', () => {
    const spriteScene = makeMultiPageSpriteSheetScene();
    const originalSnapshot = structuredClone(spriteScene);
    const dsl = makeHostDSL();

    const result = convertDSLToIR(dsl, {
      spriteSources: [
        {
          scene: spriteScene,
          assetUrl: 'https://cdn.example.com/mascot-poster.png',
        },
      ],
    });

    // Source scene must not be mutated.
    expect(spriteScene).toEqual(originalSnapshot);
    expect(result.spriteInstances).toHaveLength(1);
    expect(result.spriteInstances?.[0].dslLayerId).toBe('hero-mascot');

    const host = getIRSceneEntryComposition(result.scene);

    // Z stacking order preserved: bg (0) -> hero-mascot precomp (1) -> title (2).
    expect(host.layers.map(layer => [layer.name, layer.type])).toEqual([
      ['Background', 'image'],
      ['Mascot', 'precomp'],
      ['Title', 'text'],
    ]);

    const precompLayer = host.layers[1] as IRPrecompLayer;

    expect(precompLayer.time).toEqual({ inFrame: 15, outFrame: 120, sourceStartFrame: 0 });
    expect(precompLayer.localBounds).toEqual({ x: 0, y: 0, width: 400, height: 400 });
    expect(precompLayer.content.endBehavior).toBe(IREndBehavior.Loop);

    // target 200x200 / source 400x400 -> ratioX = 0.5, ratioY = 0.5.
    // Anchor [100, 100, 0] / 0.5 -> [200, 200, 0].
    expect(precompLayer.transform?.anchor).toEqual({ type: 'static', value: [200, 200, 0] });
    // Animated scale [0.8, 0.8, 1] -> [1.2, 1.0, 1] multiplied by [0.5, 0.5, 1] -> [0.4, 0.4, 1] -> [0.6, 0.5, 1].
    expect(precompLayer.transform?.scale).toMatchObject({
      type: 'keyframed',
      keyframes: [
        expect.objectContaining({ frame: 15, value: [0.4, 0.4, 1] }),
        expect.objectContaining({ frame: 45, value: [0.6, 0.5, 1] }),
      ],
    });
    expect(precompLayer.transform?.position?.type).toBe('keyframed');
    expect(precompLayer.transform?.opacity?.type).toBe('keyframed');
    expect(precompLayer.transform?.rotation?.z).toEqual({ type: 'static', value: 15 });

    // Unused placeholder poster asset pruned; both sprite-sheet PNGs retained.
    const assetUrls = result.scene.assets
      .filter(asset => asset.type === 'image' && asset.source.kind === 'url')
      .map(asset => asset.source.kind === 'url' ? asset.source.url : '');

    expect(assetUrls).not.toContain('https://cdn.example.com/mascot-poster.png');
    expect(assetUrls).toContain('https://cdn.example.com/bg.png');
    expect(assetUrls).toContain('https://cdn.example.com/sheet_0.png');
    expect(assetUrls).toContain('https://cdn.example.com/sheet_1.png');

    // Embedded child composition retains both relay sprite pages and pre-warm opacity curve.
    const embeddedComp = result.scene.compositions.find(comp => comp.id === precompLayer.content.compositionId)!;

    expect(embeddedComp.layers).toHaveLength(2);
    expect(embeddedComp.layers[0].type === 'image' && embeddedComp.layers[0].content.spriteSheet).toEqual({
      rows: 5, columns: 5, totalFrames: 24, animate: true, loop: false,
    });
    expect(embeddedComp.layers[1].transform?.opacity?.type).toBe('keyframed');
  });

  it('wraps parented image placeholders in a null container so child coordinates remain undistorted', () => {
    const spriteScene = makeMultiPageSpriteSheetScene();
    const dsl = makeHostDSL({
      children: [
        {
          id: 'badge',
          name: 'Badge',
          type: 'text',
          width: 80,
          height: 30,
          description: { self: 'Badge', composite: 'Child attached to mascot' },
          position: { a: false, value: [160, 20, 0] },
          text: { content: 'HOT', size: 20, color: '#ff0000' },
        },
      ],
    });

    const result = convertDSLToIR(dsl, {
      spriteSources: [{ scene: spriteScene, layerIds: ['hero-mascot'], endBehavior: IREndBehavior.Freeze }],
    });
    const host = getIRSceneEntryComposition(result.scene);
    const container = host.layers.find(layer => layer.name === 'Mascot')!;
    const precomp = host.layers.find(layer => layer.type === 'precomp') as IRPrecompLayer;
    const badge = host.layers.find(layer => layer.name === 'Badge')!;

    expect(container.type).toBe('null');
    expect(precomp.parentId).toBe(container.id);
    expect(precomp.transform?.scale).toEqual({ type: 'static', value: [0.5, 0.5, 1] });
    expect(precomp.content.endBehavior).toBe(IREndBehavior.Freeze);
    expect(badge.parentId).toBe(container.id);
    expect(badge.transform?.position).toEqual({ type: 'static', value: [160, 20, 0] });
  });

  it('keeps atomic sprite-sheet Precomp unexpanded in convertIRToDSL and preserves internal pages across DSL edits', () => {
    const combined = convertDSLToIR(makeHostDSL(), {
      spriteSources: [{ scene: makeMultiPageSpriteSheetScene(), layerIds: ['hero-mascot'] }],
    });

    const projected = convertIRToDSL(combined.scene);
    const mascotProxy = projected.dsl.layers.find(layer => layer.name === 'Mascot')!;

    // Must NOT expand internal sprite_00 / sprite_01 relay layers into editable DSL!
    expect(mascotProxy.type).toBe('null');
    expect(mascotProxy.children ?? []).toHaveLength(0);
    expect(mascotProxy.width).toBe(400);
    expect(mascotProxy.height).toBe(400);

    // Edit outer position of the embedded sprite element and title text.
    const editedDSL = structuredClone(projected.dsl);
    const editedMascot = editedDSL.layers.find(layer => layer.name === 'Mascot')!;
    const editedTitle = editedDSL.layers.find(layer => layer.name === 'Title')!;

    editedMascot.position = { a: false, value: [420, 820, 1] };
    if (editedTitle.type === 'text') {
      editedTitle.text.content = '年货节大促';
    }

    const updated = convertDSLToIR(editedDSL, { preservedData: projected.preservedData });
    const updatedHost = getIRSceneEntryComposition(updated.scene);
    const updatedPrecomp = updatedHost.layers.find(layer => layer.name === 'Mascot') as IRPrecompLayer;
    const updatedComp = updated.scene.compositions.find(comp => comp.id === updatedPrecomp.content.compositionId)!;
    const updatedTitle = updatedHost.layers.find(layer => layer.name === 'Title')!;

    expect(updatedPrecomp.type).toBe('precomp');
    expect(updatedPrecomp.transform?.position).toEqual({ type: 'static', value: [420, 820, 0] });
    expect(updatedComp.layers).toHaveLength(2);
    expect(updatedComp.layers[0].type === 'image' && updatedComp.layers[0].content.spriteSheet?.rows).toBe(5);
    expect(updatedComp.layers[1].transform?.opacity?.type).toBe('keyframed');
    expect(updatedTitle.type === 'text' && updatedTitle.content.text).toBe('年货节大促');
  });

  it('coexists cleanly with particleSources in the same host DSL', () => {
    const particleIR = createIRScene({
      id: 'p-comp',
      name: 'Particles',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Loop,
      layers: [
        {
          id: 'p-layer',
          name: 'Sparks',
          type: 'particle',
          time: { inFrame: 0, outFrame: 60 },
          visible: true,
          localBounds: { x: 0, y: 0, width: 400, height: 400 },
          content: {
            maxParticles: 50,
            startLifetime: { type: 'constant', value: 30 },
            emission: { rateOverTime: { type: 'constant', value: 10 } },
          },
        },
      ],
    });
    const particleDSL = convertIRToDSL(particleIR);
    const sourceParticleLayer = particleDSL.dsl.layers[0];
    const hostDSL = makeHostDSL();

    hostDSL.layers.push({
      id: 'sparks-target',
      name: 'Sparks',
      type: 'particle',
      width: 300,
      height: 300,
      description: { self: 'Sparks', composite: 'Sparks behind title' },
      position: { a: false, value: [375, 700, 1.5] },
      particle: sourceParticleLayer.type === 'particle'
        ? structuredClone(sourceParticleLayer.particle)
        : { options: { maxCount: 50, startLifetime: [0, 1] }, emission: { rateOverTime: [0, 10] } },
    });

    const combined = convertDSLToIR(hostDSL, {
      particleSources: [
        {
          preservedData: particleDSL.preservedData,
          layers: { 'sparks-target': sourceParticleLayer.id },
        },
      ],
      spriteSources: [
        {
          scene: makeMultiPageSpriteSheetScene(),
          assetUrl: 'https://cdn.example.com/mascot-poster.png',
        },
      ],
    });

    const host = getIRSceneEntryComposition(combined.scene);

    expect(combined.sourceInstances).toHaveLength(1);
    expect(combined.spriteInstances).toHaveLength(1);
    expect(host.layers.map(layer => [layer.name, layer.type])).toEqual([
      ['Background', 'image'],
      ['Mascot', 'precomp'],
      ['Sparks', 'precomp'],
      ['Title', 'text'],
    ]);
  });

  it('validates spriteSources boundaries and rejects invalid or conflicting bindings', () => {
    const spriteScene = makeMultiPageSpriteSheetScene();
    const dsl = makeHostDSL();

    expect(() => convertDSLToIR(dsl, {
      spriteSources: [{ scene: spriteScene }],
    })).toThrow(/non-empty layerIds or assetUrl/);

    expect(() => convertDSLToIR(dsl, {
      spriteSources: [{ scene: spriteScene, assetUrl: 'https://cdn.example.com/missing.png' }],
    })).toThrow(/did not match any target image layer/);

    expect(() => convertDSLToIR(dsl, {
      spriteSources: [{ scene: spriteScene, layerIds: ['title'] }],
    })).toThrow(/must reference an existing 'layer'/);

    expect(() => convertDSLToIR(dsl, {
      spriteSources: [
        { scene: spriteScene, layerIds: ['hero-mascot'] },
        { scene: spriteScene, assetUrl: 'https://cdn.example.com/mascot-poster.png' },
      ],
    })).toThrow(/cannot be claimed by multiple spriteSources/);

    expect(() => convertDSLToIR(dsl, {
      spriteSources: [{ scene: spriteScene, layerIds: ['hero-mascot'], contentBounds: [50, 50, 400, 300] }],
    })).toThrow(/must fit within source composition/);
  });

  it('aligns padded sprite-sheet contentBounds 1:1 onto the original tight placeholder box while allowing overflow', () => {
    const spriteScene = makeMultiPageSpriteSheetScene(); // 400x400 padded canvas
    // Original tight runner occupies [50, 40, 250, 320] inside the 400x400 padded sprite canvas.
    // Placeholder in poster is 500x640 (exact 2x scale) with center anchor [250, 320, 0] at [600, 700, 1].
    const dsl = makeHostDSL({
      width: 500,
      height: 640,
      position: { a: false, value: [600, 700, 1] },
      rotation: { a: false, value: [0, 0, 0] },
      scale: { a: false, value: [1, 1, 1] },
      anchor: { a: false, value: [250, 320, 0] },
    });

    const result = convertDSLToIR(dsl, {
      spriteSources: [
        {
          scene: spriteScene,
          layerIds: ['hero-mascot'],
          contentBounds: [50, 40, 250, 320],
        },
      ],
    });
    const host = getIRSceneEntryComposition(result.scene);
    const precomp = host.layers.find(layer => layer.type === 'precomp') as IRPrecompLayer;

    // ratioX = 500/250 = 2, ratioY = 640/320 = 2
    // anchor = [50 + 250/2, 40 + 320/2, 0] = [175, 200, 0]
    expect(precomp.transform?.scale).toEqual({ type: 'static', value: [2, 2, 1] });
    expect(precomp.transform?.anchor).toEqual({ type: 'static', value: [175, 200, 0] });
    expect(precomp.content.clipToBounds).toBe(false);

    // Verify source contentBounds corners map 1:1 to poster box [350..850, 380..1020]:
    // P(x_s, y_s) = pos + scale * (q_s - anchor)
    const mapPoint = (xs: number, ys: number) => [
      600 + 2 * (xs - 175),
      700 + 2 * (ys - 200),
    ];

    expect(mapPoint(50, 40)).toEqual([350, 380]); // tight top-left
    expect(mapPoint(300, 360)).toEqual([850, 1020]); // tight bottom-right
    expect(mapPoint(0, 0)).toEqual([250, 300]); // padded top-left naturally overflows by -100, -80
    expect(mapPoint(400, 400)).toEqual([1050, 1100]); // padded bottom-right naturally overflows
  });
});
