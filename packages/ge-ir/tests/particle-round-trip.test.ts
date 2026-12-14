import { describe, expect, it } from 'vitest';
import type { IRComposition, IRParticleLayer } from '@galacean/animation-ir';
import { IRBlendMode, IREndBehavior } from '@galacean/animation-ir';
import { createIRScene, getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { assertIRScene } from '@galacean/animation-ir/validator';
import {
  BezierKeyframeType, BlendingMode, DataType, EndBehavior, ItemType,
  ParticleEmitterShapeType, ValueType,
} from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE, get2dTo3dRatio, updateGEToIRPreservedData } from '../src';

function createParticleGEScene(): Record<string, unknown> {
  return {
    version: '3.6',
    type: 'ge',
    compositionId: 'composition',
    compositions: [{
      id: 'composition',
      name: 'Particle test',
      duration: 2,
      startTime: 0,
      endBehavior: 5,
      previewSize: [400, 300],
      components: [{ id: 'composition-component' }],
    }],
    items: [{
      id: 'particle-item',
      name: 'Particle',
      type: ItemType.particle,
      duration: 2,
      delay: 0,
      visible: true,
      endBehavior: 0,
      components: [{ id: 'particle-component' }],
      transform: { position: { x: 0, y: 0, z: 0 } },
    }],
    components: [
      {
        id: 'composition-component',
        dataType: DataType.CompositionComponent,
        item: { id: 'composition' },
        items: [{ id: 'particle-item' }],
        sceneBindings: [{ key: { id: 'particle-object-track' }, value: { id: 'particle-item' } }],
      },
      {
        id: 'particle-component',
        dataType: DataType.ParticleSystem,
        item: { id: 'particle-item' },
        options: {
          maxCount: 100,
          startLifetime: [ValueType.LINE, [[0, 1], [1, 2]]],
          startSize: [ValueType.CONSTANT, 0.5],
        },
        renderer: {
          renderMode: 1,
          texture: { id: 'particle-texture' },
        },
        shape: { type: 1, radius: 0.5, arc: 360 },
        emission: {
          rateOverTime: [
            ValueType.BEZIER_CURVE,
            [
              [BezierKeyframeType.EASE_OUT, [0, 10, 0.3, 15]],
              [BezierKeyframeType.EASE_IN, [0.7, 15, 1, 20]],
            ],
          ],
          bursts: [{ time: '0.5', count: '20', cycles: '2', interval: '0.2' }],
          burstOffsets: [{ index: 0, x: 1, y: 2, z: 3 }],
        },
        positionOverLifetime: { startSpeed: [ValueType.CONSTANT, 2] },
      },
    ],
    images: [{ id: 'particle-image', url: 'https://example.com/particle.png' }],
    textures: [{
      id: 'particle-texture',
      dataType: DataType.Texture,
      source: { id: 'particle-image' },
      flipY: true,
    }],
    fonts: [],
    plugins: [],
    geometries: [],
    materials: [],
    shaders: [],
    bins: [],
    animations: [],
    miscs: [
      {
        id: 'particle-object-track',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'particle-activation-track' }],
      },
      {
        id: 'particle-activation-track',
        dataType: DataType.ActivationTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.restart }],
      },
    ],
  };
}

function findParticleComponent(scene: Record<string, unknown>): Record<string, unknown> {
  const components = scene['components'] as Array<Record<string, unknown>>;
  const component = components.find(candidate => candidate['dataType'] === DataType.ParticleSystem);

  if (component == null) {
    throw new Error('Expected a generated ParticleSystem component.');
  }

  return component;
}

describe('particle GE preservation', () => {
  it.each([
    [
      'deletion',
      (bursts: IRParticleLayer['content']['emission']['bursts']) => bursts?.slice(1),
      [{ index: 0, x: 4, y: 5, z: 6 }],
    ],
    [
      'insertion',
      (bursts: IRParticleLayer['content']['emission']['bursts']) => [
        ...(bursts ?? []),
        { frameOffset: 45, count: 5, cycleCount: 1, repeatIntervalFrames: 0 },
      ],
      [{ index: 0, x: 1, y: 2, z: 3 }, { index: 1, x: 4, y: 5, z: 6 }],
    ],
    [
      'reordering',
      (bursts: IRParticleLayer['content']['emission']['bursts']) => [...(bursts ?? [])].reverse(),
      [{ index: 0, x: 4, y: 5, z: 6 }, { index: 1, x: 1, y: 2, z: 3 }],
    ],
    [
      'offset clearing',
      (bursts: IRParticleLayer['content']['emission']['bursts']) =>
        bursts?.map(({ offset: _offset, ...rest }) => rest),
      undefined,
    ],
  ])('invalidates raw GE burstOffsets and re-indexes IR burst.offset after Burst %s', (
    _operation,
    editBursts,
    expectedBurstOffsets,
  ) => {
    const sourceScene = createParticleGEScene();
    const sourceComponent = findParticleComponent(sourceScene);
    const sourceEmission = sourceComponent['emission'] as Record<string, unknown>;

    sourceEmission['bursts'] = [
      { time: 0.25, count: 10, cycles: 1, interval: 0 },
      { time: 1, count: 20, cycles: 1, interval: 0 },
    ];
    sourceEmission['burstOffsets'] = [
      { index: 0, x: 1, y: 2, z: 3 },
      { index: 1, x: 4, y: 5, z: 6 },
    ];

    const imported = convertGEToIR(sourceScene, { frameRate: 30 });
    const updatedScene = structuredClone(imported.scene);
    const particle = getIRSceneEntryComposition(updatedScene).layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }
    particle.content.emission.bursts = editBursts(particle.content.emission.bursts);

    const invalidations: string[] = [];
    const updatedPreservedData = updateGEToIRPreservedData(
      imported.scene,
      updatedScene,
      imported.preservedData,
      { onChange: change => invalidations.push(change.field) },
    );
    const exported = convertIRToGE(updatedScene, { preservedData: updatedPreservedData });
    const emission = findParticleComponent(exported.scene as unknown as Record<string, unknown>)['emission'] as
      Record<string, unknown>;

    expect(emission['burstOffsets']).toEqual(expectedBurstOffsets);
    expect(invalidations).toContain('particleContent.emission.burstOffsets');
  });

  it('keeps GE burstOffsets when Burst values change at the same array indices with unchanged offset', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });
    const updatedScene = structuredClone(imported.scene);
    const particle = getIRSceneEntryComposition(updatedScene).layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }
    particle.content.emission.bursts = [{
      ...particle.content.emission.bursts?.[0],
      frameOffset: 30,
      count: 12,
      cycleCount: 1,
      repeatIntervalFrames: 0,
    }];

    const updatedPreservedData = updateGEToIRPreservedData(
      imported.scene,
      updatedScene,
      imported.preservedData,
    );
    const exported = convertIRToGE(updatedScene, { preservedData: updatedPreservedData });
    const emission = findParticleComponent(exported.scene as unknown as Record<string, unknown>)['emission'] as
      Record<string, unknown>;

    expect(emission['burstOffsets']).toEqual([{ index: 0, x: 1, y: 2, z: 3 }]);
  });

  it('does not export out-of-range GE burstOffsets when the preserved sidecar was not reconciled', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });
    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }
    delete particle.content.emission.bursts;

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData });
    const emission = findParticleComponent(exported.scene as unknown as Record<string, unknown>)['emission'] as
      Record<string, unknown>;

    expect(emission['bursts']).toBeUndefined();
    expect(emission['burstOffsets']).toBeUndefined();
  });

  it('normalizes editable fields, including legacy numeric burst strings, and preserves trusted payload', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });

    assertIRScene(imported.scene);
    expect(imported.preservedData.sourceScene).toBeDefined();

    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(particle).toMatchObject({
      id: 'particle-item',
      type: 'particle',
      endBehavior: 'destroy',
      localBounds: { x: 0, y: 0, width: 400, height: 300 },
      content: {
        maxParticles: 100,
        startLifetime: {
          type: 'curve',
          keyframes: [{ progress: 0, value: 30 }, { progress: 1, value: 60 }],
        },
        emission: {
          rateOverTime: { type: 'curve' },
          bursts: [{ frameOffset: 15, count: 20, cycleCount: 2, repeatIntervalFrames: 6 }],
        },
      },
    });

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }
    particle.content.maxParticles = 120;
    particle.content.emission.rateOverTime = { type: 'constant', value: 42 };
    particle.content.emission.bursts = [{
      ...particle.content.emission.bursts?.[0],
      frameOffset: 30,
      count: 12,
      cycleCount: 1,
      repeatIntervalFrames: 0,
    }];

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData })
      .scene as unknown as Record<string, unknown>;
    const component = findParticleComponent(exported);
    const options = component['options'] as Record<string, unknown>;
    const emission = component['emission'] as Record<string, unknown>;

    expect(component['shape']).toEqual({ type: 1, radius: 0.5, arc: 360 });
    expect(component['renderer']).toEqual({
      renderMode: 1,
      texture: { id: 'particle-texture' },
      anchor: [0, 0],
    });
    expect(component['positionOverLifetime']).toEqual({ startSpeed: [ValueType.CONSTANT, 2] });
    expect(options['startSize']).toEqual([ValueType.CONSTANT, 0.5]);
    expect(options['maxCount']).toBe(120);
    expect(options['startLifetime']).toEqual([ValueType.LINE, [[0, 1], [1, 2]]]);
    expect(emission['rateOverTime']).toEqual([ValueType.CONSTANT, 42]);
    expect(emission['bursts']).toEqual([{ time: 1, count: 12, cycles: 1, interval: 0 }]);
    expect(emission['burstOffsets']).toEqual([{ index: 0, x: 1, y: 2, z: 3 }]);
    expect(exported['images']).toContainEqual({
      id: 'particle-image',
      url: 'https://example.com/particle.png',
    });
    expect(exported['textures']).toContainEqual(expect.objectContaining({ id: 'particle-texture' }));
    expect((exported['items'] as Array<Record<string, unknown>>).find(item => item['id'] === 'particle-item'))
      .toMatchObject({ endBehavior: EndBehavior.destroy });
    const miscs = exported['miscs'] as Array<Record<string, unknown>>;
    const activationTrack = miscs.find(misc => misc['dataType'] === DataType.ActivationTrack);
    const spriteColorTracks = miscs.filter(misc => misc['dataType'] === DataType.SpriteColorTrack);
    const activationClipRef = (activationTrack?.['clips'] as Array<Record<string, unknown>> | undefined)?.[0];
    const activationAsset = miscs.find(misc => misc['id'] === activationClipRef?.['id']);

    expect(activationAsset).toMatchObject({ endBehavior: EndBehavior.restart });
    expect(spriteColorTracks).toEqual([]);
  });

  it('applies normalized blend mode, quad pivot, and static opacity to the preserved Particle renderer', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });
    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }

    particle.content.renderer = {
      ...particle.content.renderer,
      blendMode: IRBlendMode.Multiply,
      pivot: [0.75, 0.25],
    };
    particle.transform = {
      ...particle.transform,
      opacity: { type: 'static', value: 0.25 },
    };

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData });
    const component = findParticleComponent(exported.scene as unknown as Record<string, unknown>);
    const options = component['options'] as Record<string, unknown>;
    const renderer = component['renderer'] as Record<string, unknown>;

    expect(exported.diagnostics).toEqual([]);
    expect(renderer['blending']).toBe(BlendingMode.MULTIPLY);
    expect(renderer['anchor']).toEqual([0.25, 0.25]);
    expect(options['startColor']).toEqual([ValueType.RGBA_COLOR, [1, 1, 1, 0.25]]);
    expect((exported.scene.miscs as unknown as Array<Record<string, unknown>>).filter(
      misc => misc['dataType'] === DataType.SpriteColorTrack,
    )).toEqual([]);
  });

  it('imports Particle renderer blend mode and quad pivot into IRParticleContent.renderer', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);

    component['renderer'] = {
      ...(component['renderer'] as Record<string, unknown>),
      blending: BlendingMode.MULTIPLY,
      anchor: [0.25, -0.25],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(particle).toMatchObject({
      type: 'particle',
      transform: { position: { type: 'static', value: [200, 150, 0] } },
      content: {
        renderer: {
          blendMode: IRBlendMode.Multiply,
          pivot: [0.75, 0.75],
        },
      },
    });
  });

  it('round-trips a Particle layer used as a Transform parent', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });
    const composition = getIRSceneEntryComposition(imported.scene);
    const particle = composition.layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }
    particle.transform = {
      ...particle.transform,
      rotation: { z: { type: 'static', value: 15 } },
    };
    composition.layers.push({
      id: 'particle-child',
      name: 'Particle child',
      type: 'null',
      time: { inFrame: 0, outFrame: 60 },
      visible: true,
      parentId: particle.id,
    });

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData });
    const roundTripped = convertGEToIR(exported.scene as unknown as Record<string, unknown>, { frameRate: 30 });
    const roundTrippedComposition = getIRSceneEntryComposition(roundTripped.scene);
    const roundTrippedParticle = roundTrippedComposition.layers.find(layer => layer.name === 'Particle');
    const roundTrippedChild = roundTrippedComposition.layers.find(layer => layer.name === 'Particle child');

    expect(roundTrippedComposition.layers).toHaveLength(2);
    expect(roundTrippedParticle).toMatchObject({
      type: 'particle',
      content: particle.content,
    });
    expect(roundTrippedChild?.parentId).toBe(roundTrippedParticle?.id);
  });

  it('reports animated Particle layer opacity instead of emitting an ineffective SpriteColorTrack', () => {
    const imported = convertGEToIR(createParticleGEScene(), { frameRate: 30 });
    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    if (particle.type !== 'particle') {
      throw new Error('Expected a particle IR layer.');
    }

    particle.transform = {
      ...particle.transform,
      opacity: {
        type: 'keyframed',
        keyframes: [{ frame: 0, value: 0 }, { frame: 60, value: 1 }],
      },
    };

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData });

    expect(exported.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_OPACITY_ANIMATION_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      sourceId: 'particle-item',
    }));
    expect((exported.scene.miscs as unknown as Array<Record<string, unknown>>).filter(
      misc => misc['dataType'] === DataType.SpriteColorTrack,
    )).toEqual([]);
  });

  it('does not import an ineffective Particle SpriteColorTrack as Layer opacity', () => {
    const scene = createParticleGEScene();
    const miscs = scene['miscs'] as Array<Record<string, unknown>>;
    const objectTrack = miscs.find(misc => misc['dataType'] === DataType.ObjectBindingTrack);

    if (objectTrack == null) {
      throw new Error('Expected a Particle ObjectBindingTrack.');
    }

    objectTrack['children'] = [
      ...(objectTrack['children'] as Array<Record<string, unknown>>),
      { id: 'particle-color-track' },
    ];
    miscs.push(
      {
        id: 'particle-color-track',
        dataType: DataType.SpriteColorTrack,
        clips: [{
          start: 0,
          duration: 2,
          endBehavior: EndBehavior.restart,
          asset: { id: 'particle-color-asset' },
        }],
      },
      {
        id: 'particle-color-asset',
        dataType: DataType.SpriteColorPlayableAsset,
        colorOverLifetime: { opacity: [ValueType.CONSTANT, 0.25] },
      },
    );

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const particle = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(particle.type === 'particle' ? particle.transform?.opacity : undefined).toBeUndefined();
  });

  it('normalizes omitted GE burst fields to their effective runtime semantics', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);
    const emission = component['emission'] as Record<string, unknown>;

    emission['bursts'] = [{ time: 0.5, count: 20 }];
    delete emission['burstOffsets'];

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const layer = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(layer.type === 'particle' ? layer.content.emission.bursts : undefined).toEqual([{
      frameOffset: 15,
      count: 20,
      cycleCount: 'infinite',
      repeatIntervalFrames: 30,
    }]);
    expect(imported.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_BURST_RUNTIME_DEFAULTS_NORMALIZED',
      severity: 'info',
      action: 'normalized',
      sourceId: 'particle-component',
    }));

    const exported = convertIRToGE(imported.scene, { preservedData: imported.preservedData })
      .scene as unknown as Record<string, unknown>;
    const exportedEmission = findParticleComponent(exported)['emission'] as Record<string, unknown>;

    expect(exportedEmission['bursts']).toEqual([{ time: 0.5, count: 20, cycles: 0, interval: 1 }]);
  });

  it('reports explicit zero GE burst fields that select runtime defaults', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);
    const emission = component['emission'] as Record<string, unknown>;

    emission['bursts'] = [{ time: 0.5, count: 20, cycles: 0, interval: 0 }];

    const imported = convertGEToIR(scene, { frameRate: 30 });

    expect(imported.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_BURST_RUNTIME_DEFAULTS_NORMALIZED',
      action: 'normalized',
    }));
  });

  it('preserves reversed random endpoints and out-of-domain curves until edited', () => {
    const source = createParticleGEScene();
    const component = findParticleComponent(source);
    const options = component['options'] as Record<string, unknown>;
    const emission = component['emission'] as Record<string, unknown>;

    options['startLifetime'] = [ValueType.RANDOM, [2.3, 0.7]];
    emission['rateOverTime'] = [ValueType.LINE, [[0, 10], [2, 20]]];
    const imported = convertGEToIR(source, { frameRate: 24 });
    const composition = getIRSceneEntryComposition(imported.scene);
    const particle = composition.layers[0];

    if (particle.type !== 'particle' || particle.content.startLifetime.type !== 'randomBetweenConstants') {
      throw new Error('Expected a particle with a random lifetime.');
    }
    const lifetime = particle.content.startLifetime;

    composition.frameRate = 60;
    lifetime.min = lifetime.min / 24 * 60;
    lifetime.max = lifetime.max / 24 * 60;
    const restored = findParticleComponent(convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>);

    expect(restored['options']).toMatchObject({ startLifetime: [ValueType.RANDOM, [2.3, 0.7]] });
    expect(restored['emission']).toMatchObject({ rateOverTime: [ValueType.LINE, [[0, 10], [2, 20]]] });
    particle.content.startLifetime = { type: 'constant', value: 15 };
    const edited = findParticleComponent(convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>);

    expect(edited['options']).toMatchObject({ startLifetime: [ValueType.CONSTANT, 0.25] });
  });

  it.each([
    {
      name: 'non-positive lifetime',
      mutate: (component: Record<string, unknown>) => {
        (component['options'] as Record<string, unknown>)['startLifetime'] = [ValueType.CONSTANT, -1];
      },
      error: /IR_PARTICLE_EXPRESSION_INVALID/,
    },
    {
      name: 'negative emission rate',
      mutate: (component: Record<string, unknown>) => {
        (component['emission'] as Record<string, unknown>)['rateOverTime'] = [ValueType.CONSTANT, -1];
      },
      error: /IR_PARTICLE_EXPRESSION_INVALID/,
    },
  ])('rejects GE particle values with $name', ({ mutate, error }) => {
    const scene = createParticleGEScene();

    mutate(findParticleComponent(scene));

    expect(() => convertGEToIR(scene, { frameRate: 30 })).toThrow(error);
  });

  it('trims GE bursts extending past the Layer duration and preserves malformed optional curves on round-trip', () => {
    const scene = createParticleGEScene();
    const comp = findParticleComponent(scene);

    // Layer duration is 2s (60 frames at 30fps):
    // - Burst 0 (time 0.5s, cycles 4, interval 1s) fires at 0.5s and 1.5s -> trimmed to 2 cycles.
    // - Burst 1 (time 2.5s) starts past the 2s duration -> filtered out.
    comp['emission'] = {
      rateOverTime: [ValueType.CONSTANT, 5],
      bursts: [
        { time: 0.5, count: 20, cycles: 4, interval: 1 },
        { time: 2.5, count: 10, cycles: 1, interval: 0 },
      ],
    };
    const malformedCurve = [ValueType.LINE, [[0.8, 1], [0.2, 0]]];

    comp['colorOverLifetime'] = { opacity: malformedCurve };
    comp['trails'] = {
      lifetime: [ValueType.CONSTANT, 0.5],
      widthOverTrail: [ValueType.CONSTANT, 0.2],
      opacityOverLifetime: malformedCurve,
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const layer = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(layer?.type).toBe('particle');
    if (layer?.type !== 'particle') {
      return;
    }
    expect(layer.content.emission.bursts).toEqual([{
      frameOffset: 15,
      count: 20,
      cycleCount: 2,
      repeatIntervalFrames: 30,
    }]);
    expect(imported.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'GE_PARTICLE_BURST_OUT_OF_RANGE_TRIMMED' }),
    );
    expect(layer.content.colorOverLifetime).toBeUndefined();
    expect(layer.content.trails?.opacityOverLifetime).toBeUndefined();

    // Unedited export must preserve the unparseable decreasing curves instead of stripping them.
    const roundTripped = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const roundTrippedComp = findParticleComponent(roundTripped);

    expect((roundTrippedComp['colorOverLifetime'] as Record<string, unknown>)['opacity']).toEqual(malformedCurve);
    expect((roundTrippedComp['trails'] as Record<string, unknown>)['opacityOverLifetime']).toEqual(malformedCurve);
  });

  it('synthesizes a playable GE ParticleSystem directly from pure IR without preservedData', () => {
    const layer: IRParticleLayer = {
      id: 'particle',
      type: 'particle',
      time: { inFrame: 0, outFrame: 60 },
      visible: true,
      localBounds: { x: 0, y: 0, width: 400, height: 300 },
      content: {
        maxParticles: 100,
        startLifetime: { type: 'constant', value: 60 },
        emission: { rateOverTime: { type: 'constant', value: 10 } },
      },
    };
    const composition: IRComposition = {
      id: 'composition',
      width: 400,
      height: 300,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: 'loop',
      layers: [layer],
    };

    const exported = convertIRToGE(createIRScene(composition));
    const component = findParticleComponent(exported.scene as unknown as Record<string, unknown>);
    const options = component['options'] as Record<string, unknown>;
    const emission = component['emission'] as Record<string, unknown>;
    const renderer = component['renderer'] as Record<string, unknown>;

    expect(exported.diagnostics).toEqual([]);
    expect(options).toMatchObject({
      maxCount: 100,
      looping: true,
      startLifetime: [ValueType.CONSTANT, 2],
      startColor: [ValueType.RGBA_COLOR, [1, 1, 1, 1]],
    });
    expect((options['startSize'] as [number, number])[1]).toBeGreaterThan(0);
    expect(emission['rateOverTime']).toEqual([ValueType.CONSTANT, 10]);
    expect(renderer).toMatchObject({
      renderMode: 0,
      anchor: [0, 0],
    });
  });

  it('preserves explicit zero particle shape upDirection across round-trip and clears it when edited', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);

    component['shape'] = {
      type: 2,
      shape: 'Cone',
      radius: 0.7,
      angle: 60,
      arc: 360,
      arcMode: 0,
      alignSpeedDirection: true,
      upDirection: [0, 0, 0],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const entry = getIRSceneEntryComposition(imported.scene);
    const layer = entry.layers[0];

    if (layer?.type !== 'particle') {
      throw new Error('expected particle layer');
    }
    expect(layer.content.shape?.alignToDirection).toBe(true);
    expect(layer.content.shape?.upDirection).toBeUndefined();

    const untouchedExport = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const untouchedShape = findParticleComponent(untouchedExport)['shape'] as Record<string, unknown>;

    expect(untouchedShape['alignSpeedDirection']).toBe(true);
    expect(untouchedShape['upDirection']).toEqual([0, 0, 0]);

    const editedScene = structuredClone(imported.scene);
    const editedLayer = getIRSceneEntryComposition(editedScene).layers[0];

    if (editedLayer?.type !== 'particle' || editedLayer.content.shape == null) {
      throw new Error('expected editable particle shape');
    }
    editedLayer.content.shape.alignToDirection = false;
    const updatedPreserved = updateGEToIRPreservedData(imported.scene, editedScene, imported.preservedData);
    const editedExport = convertIRToGE(editedScene, {
      preservedData: updatedPreserved,
    }).scene as unknown as Record<string, unknown>;
    const editedShape = findParticleComponent(editedExport)['shape'] as Record<string, unknown>;

    expect(editedShape['upDirection']).toBeUndefined();
  });

  it('preserves parented particle orbital center across translated parents and animated emitter positions', () => {
    const scene = createParticleGEScene();
    const items = scene['items'] as Array<Record<string, unknown>>;
    const components = scene['components'] as Array<Record<string, unknown>>;
    const compositionComponent = components.find(
      candidate => candidate['dataType'] === DataType.CompositionComponent,
    )!;
    const particleItem = items[0];
    const particleComponent = findParticleComponent(scene);

    items.unshift({
      id: 'parent-null',
      name: 'Parent Null',
      type: ItemType.null,
      duration: 2,
      delay: 0,
      visible: true,
      endBehavior: EndBehavior.freeze,
      components: [],
      transform: { position: { x: 1.25, y: -0.5, z: 0.4 } },
    });
    particleItem['parentId'] = 'parent-null';
    particleItem['transform'] = { position: { x: 0.25, y: -0.9622, z: -0.1 } };
    compositionComponent['items'] = [{ id: 'parent-null' }, { id: 'particle-item' }];
    particleComponent['positionOverLifetime'] = {
      orbitalX: [ValueType.RANDOM, [0, 10]],
      orbitalY: [ValueType.RANDOM, [0, 10]],
      orbitalZ: [ValueType.RANDOM, [0, 10]],
      orbCenter: [0.75, 1.12, 1.99],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const ratio = get2dTo3dRatio(400, 300);
    const importedParticle = getIRSceneEntryComposition(imported.scene).layers.find(l => l.type === 'particle');

    if (importedParticle?.type !== 'particle') {
      throw new Error('Expected imported particle layer.');
    }
    // World emitter = (1.5, -1.4622, 0.3); local offset = (0.75 - 1.5, 1.12 + 1.4622, 1.99 - 0.3).
    const localCenter = importedParticle.content.velocityOverLifetime?.orbital?.center;

    expect(localCenter?.[0]).toBeCloseTo(-0.75 / ratio, 3);
    expect(localCenter?.[1]).toBeCloseTo(-2.5822 / ratio, 3);
    expect(localCenter?.[2]).toBeCloseTo(-1.69 / ratio, 3);

    const withPreserved = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const withPreservedMotion = findParticleComponent(withPreserved)[
      'positionOverLifetime'
    ] as Record<string, unknown>;

    expect(withPreservedMotion['orbCenter']).toEqual([0.75, 1.12, 1.99]);

    const withoutPreserved = convertIRToGE(imported.scene).scene as unknown as Record<string, unknown>;
    const withoutPreservedMotion = findParticleComponent(withoutPreserved)[
      'positionOverLifetime'
    ] as Record<string, unknown>;
    const orbCenter = withoutPreservedMotion['orbCenter'] as [number, number, number];

    expect(orbCenter[0]).toBeCloseTo(0.75, 4);
    expect(orbCenter[1]).toBeCloseTo(1.12, 4);
    expect(orbCenter[2]).toBeCloseTo(1.99, 4);

    // Multi-keyframe emitter position uses initial birth frame rather than `[0, 0, 0]` placeholder.
    const animatedScene = structuredClone(imported.scene);
    const animatedParticle = getIRSceneEntryComposition(animatedScene).layers.find(l => l.type === 'particle')!;

    const initialPos: [number, number, number] = animatedParticle.transform?.position?.type === 'static'
      ? animatedParticle.transform.position.value
      : [0, 0, 0];

    animatedParticle.transform = {
      ...animatedParticle.transform,
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: initialPos },
          { frame: 60, value: [380, 260, 0] },
        ],
      },
    };
    const animatedExport = convertIRToGE(animatedScene);
    const animatedMotion = findParticleComponent(
      animatedExport.scene as unknown as Record<string, unknown>,
    )['positionOverLifetime'] as Record<string, unknown>;
    const animatedOrbCenter = animatedMotion['orbCenter'] as [number, number, number];

    expect(animatedOrbCenter[0]).toBeCloseTo(0.75, 4);
    expect(animatedOrbCenter[1]).toBeCloseTo(1.12, 4);
    expect(animatedOrbCenter[2]).toBeCloseTo(1.99, 4);
    expect(animatedExport.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_ORBITAL_WORLD_CENTER_APPROXIMATED',
    }));
  });

  it('preserves unmapped particle fields across round-trip and reconciles partial edits cleanly', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);

    // Legacy numeric texture source with custom sampler flags.
    scene['textures'] = [{ id: 'particle-texture', source: 0, wrapS: 33071, minFilter: 9728 }];
    (component['options'] as Record<string, unknown>)['startColor'] = [ValueType.RGBA_COLOR, [255, 0, 0, 255]];
    (component['emission'] as Record<string, unknown>)['bursts'] = [
      { time: 0.2, count: 5, cycles: 3, interval: 0.5 },
      { time: 0.4, count: 4, cycles: 2, interval: 0.5 },
    ];
    (component['emission'] as Record<string, unknown>)['burstOffsets'] = [
      { index: 0, x: 0.5, y: 0, z: 0 },
      { index: 1, x: 0, y: 0, z: 0 },
      { index: 1, x: 0.8, y: 0, z: 0 },
    ];
    component['shape'] = {
      type: ParticleEmitterShapeType.DONUT,
      radius: 0.2,
      donutRadius: 0.5,
      arc: 360,
    };
    component['positionOverLifetime'] = {
      asMovement: false,
      linearX: [ValueType.CONSTANT, 1],
      linearY: [ValueType.CONSTANT, 2],
      asRotation: false,
      orbitalX: [ValueType.CONSTANT, 10],
      orbitalY: [ValueType.CONSTANT, 20],
    };
    component['rotationOverLifetime'] = {
      asRotation: true,
      z: [
        ValueType.BEZIER_CURVE,
        [
          [BezierKeyframeType.HOLD, [0, 0], BezierKeyframeType.LINE],
          [BezierKeyframeType.LINE, [0.5, 90], BezierKeyframeType.LINE],
          [BezierKeyframeType.LINE, [1, 180], BezierKeyframeType.LINE],
        ],
      ],
    };
    component['colorOverLifetime'] = {
      color: ['unsupported-gradient'],
      opacity: [
        ValueType.BEZIER_CURVE,
        [
          [BezierKeyframeType.EASE_OUT, [-0.5, 0, -0.25, 0.2], BezierKeyframeType.EASE_OUT],
          [BezierKeyframeType.EASE_IN, [1.25, 0.8, 1.5, 1], BezierKeyframeType.EASE_IN],
        ],
      ],
    };
    component['trails'] = {
      lifetime: [ValueType.CONSTANT, 0.5],
      widthOverTrail: [ValueType.CONSTANT, 0.2],
      minimumVertexDistance: 0.05,
      blending: BlendingMode.WEAK_LIGHT,
      colorOverTrail: ['unsupported-trail-color'],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const pLayer = getIRSceneEntryComposition(imported.scene).layers[0];

    if (pLayer?.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    // Cropped out-of-domain curve strips dangling outer handles at 0 and 1, and hold step has no derivative spike.
    const croppedOpacity = pLayer.content.colorOverLifetime?.opacity;

    expect(croppedOpacity?.type).toBe('curve');
    if (croppedOpacity?.type === 'curve') {
      expect(croppedOpacity.keyframes[0].inControl).toBeUndefined();
      expect(croppedOpacity.keyframes[croppedOpacity.keyframes.length - 1].outControl).toBeUndefined();
    }
    const rotVel = pLayer.content.rotationOverLifetime;

    if (rotVel != null && 'type' in rotVel && rotVel.type === 'curve') {
      expect(Math.max(...rotVel.keyframes.map(kf => Math.abs(kf.value)))).toBeLessThan(500);
    }

    // Unedited export preserves partial burstOffsets, spindle Donut, unsupported colors, WEAK_LIGHT, & sampler flags.
    const untouched = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const untouchedComp = findParticleComponent(untouched);

    expect((untouchedComp['emission'] as Record<string, unknown>)['burstOffsets']).toEqual([
      { index: 0, x: 0.5, y: 0, z: 0 },
      { index: 1, x: 0, y: 0, z: 0 },
      { index: 1, x: 0.8, y: 0, z: 0 },
    ]);
    expect(untouchedComp['shape']).toMatchObject({ radius: 0.2, donutRadius: 0.5 });
    expect(untouchedComp['colorOverLifetime']).toMatchObject({ color: ['unsupported-gradient'] });
    expect(untouchedComp['trails']).toMatchObject({
      blending: BlendingMode.WEAK_LIGHT,
      colorOverTrail: ['unsupported-trail-color'],
    });
    expect((untouched['textures'] as Array<Record<string, unknown>>)[0]).toMatchObject({
      wrapS: 33071,
      minFilter: 9728,
      source: { id: expect.any(String) },
    });

    // Editing linear.x / orbital.x with explicit `asMovement: false` / `asRotation: false` keeps Y,
    // deleting trails clears preserved trails, editing blendMode clears preserved blending, and byte startColor
    // scales cleanly in 0..1 under static opacity.
    const edited = structuredClone(imported.scene);
    const editedLayer = getIRSceneEntryComposition(edited).layers[0];

    if (editedLayer?.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    editedLayer.blendMode = IRBlendMode.Add;
    editedLayer.transform = { ...editedLayer.transform, opacity: { type: 'static', value: 0.5 } };
    delete editedLayer.content.trails;
    if (editedLayer.content.velocityOverLifetime?.linear != null) {
      editedLayer.content.velocityOverLifetime.linear.x = { type: 'constant', value: 50 };
    }
    if (editedLayer.content.velocityOverLifetime?.orbital != null) {
      editedLayer.content.velocityOverLifetime.orbital.x = { type: 'constant', value: 45 };
    }

    const reconciled = updateGEToIRPreservedData(imported.scene, edited, imported.preservedData);
    const reexported = convertIRToGE(edited, { preservedData: reconciled }).scene as unknown as Record<string, unknown>;
    const reexportedComp = findParticleComponent(reexported);
    const reexportedMotion = reexportedComp['positionOverLifetime'] as Record<string, unknown>;

    expect(reexportedComp['trails']).toBeUndefined();
    expect((reexportedComp['renderer'] as Record<string, unknown>)['blending']).toBe(BlendingMode.ADD);
    expect(reexportedMotion['linearY']).toEqual([ValueType.CONSTANT, 2]);
    expect(reexportedMotion['orbitalY']).toEqual([ValueType.CONSTANT, 20]);
    expect((reexportedComp['options'] as Record<string, unknown>)['startColor']).toEqual([
      ValueType.RGBA_COLOR,
      [1, 0, 0, 0.5],
    ]);

    // Omitted TextureShape.detail round-trips untouched, and unsupported preserved startColor + static opacity warns.
    const texShapeScene = createParticleGEScene();
    const texShapeComp = findParticleComponent(texShapeScene);

    texShapeComp['shape'] = { type: ParticleEmitterShapeType.TEXTURE, width: 1.4, height: 0.8 };
    (texShapeComp['options'] as Record<string, unknown>)['startColor'] = ['custom-color-expr', 123];
    const texImported = convertGEToIR(texShapeScene, { frameRate: 30 });
    const texLayer = getIRSceneEntryComposition(texImported.scene).layers[0];

    texLayer.transform = { ...texLayer.transform, opacity: { type: 'static', value: 0.4 } };
    const texExported = convertIRToGE(texImported.scene, { preservedData: texImported.preservedData });
    const texOutComp = findParticleComponent(texExported.scene as unknown as Record<string, unknown>);

    expect(texOutComp['shape']).toMatchObject({ width: 1.4, height: 0.8 });
    expect((texOutComp['shape'] as Record<string, unknown>)['detail']).toBeUndefined();
    expect(texExported.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_START_COLOR_OPACITY_UNSUPPORTED',
    }));
  });

  it('does not double-count static position/scale or drop cameraOffset on animated parented orbCenter', () => {
    const scene = createParticleGEScene();
    const compositions = scene['compositions'] as Array<Record<string, unknown>>;
    const items = scene['items'] as Array<Record<string, unknown>>;
    const components = scene['components'] as Array<Record<string, unknown>>;
    const compositionComponent = components.find(
      candidate => candidate['dataType'] === DataType.CompositionComponent,
    )!;
    const particleItem = items[0];
    const particleComponent = findParticleComponent(scene);

    // Offset camera so ctx.cameraOffset is non-zero ([0.5, -0.3]).
    compositions[0]['camera'] = { position: [0.5, -0.3, 8], fov: 60, near: 0.1, far: 40, clipMode: 0 };

    items.unshift(
      {
        id: 'root-parent',
        name: 'Root Parent',
        type: ItemType.null,
        duration: 2,
        delay: 0,
        visible: true,
        endBehavior: EndBehavior.freeze,
        components: [],
        transform: { position: { x: 0.4, y: 0.1, z: 0 } },
      },
      {
        id: 'animated-parent',
        name: 'Animated Parent',
        parentId: 'root-parent',
        type: ItemType.null,
        duration: 2,
        delay: 0,
        visible: true,
        endBehavior: EndBehavior.freeze,
        components: [],
        transform: {
          position: { x: 1.2, y: 0.4, z: 0 },
          scale: { x: 2, y: 2, z: 1 },
        },
      },
    );
    particleItem['parentId'] = 'animated-parent';
    particleItem['transform'] = { position: { x: 0.25, y: -0.5, z: 0 } };
    compositionComponent['items'] = [{ id: 'root-parent' }, { id: 'animated-parent' }, { id: 'particle-item' }];
    (compositionComponent['sceneBindings'] as Array<Record<string, unknown>>).push({
      key: { id: 'parent-obj-track' },
      value: { id: 'animated-parent' },
    });
    particleComponent['positionOverLifetime'] = {
      orbitalZ: [ValueType.CONSTANT, 30],
      orbCenter: [2.2, 0.9, 0],
    };

    // GE 3.6 relative position/size tracks on a parented ancestor (migrated to absolute GE 3.10 before parsing).
    const miscs = scene['miscs'] as Array<Record<string, unknown>>;

    miscs.push(
      {
        id: 'parent-obj-track',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'parent-transform-track' }],
      },
      {
        id: 'parent-transform-track',
        dataType: DataType.TransformTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.freeze, asset: { id: 'parent-anim-asset' } }],
      },
      {
        id: 'parent-anim-asset',
        dataType: DataType.TransformPlayableAsset,
        positionOverLifetime: {
          path: [ValueType.CONSTANT_VEC3, [0.8, 0.2, 0]],
        },
        sizeOverLifetime: {
          size: [ValueType.CONSTANT, 1.5],
        },
      },
    );

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const withPreserved = convertIRToGE(imported.scene, {
      preservedData: imported.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const preservedMotion = findParticleComponent(withPreserved)['positionOverLifetime'] as Record<string, unknown>;

    expect(preservedMotion['orbCenter']).toEqual([2.2, 0.9, 0]);

    // Without preservedData, camera re-centers to [0, 0, 8], shifting world orbCenter by -cameraOffset [-0.5, +0.3].
    const withoutPreserved = convertIRToGE(imported.scene).scene as unknown as Record<string, unknown>;
    const motion = findParticleComponent(withoutPreserved)['positionOverLifetime'] as Record<string, unknown>;
    const orbCenter = motion['orbCenter'] as [number, number, number];

    expect(orbCenter[0]).toBeCloseTo(1.7, 3);
    expect(orbCenter[1]).toBeCloseTo(1.2, 3);
    expect(orbCenter[2]).toBeCloseTo(0, 3);
  });

  it('preserves unedited sibling multi-cycle burstOffsets when editing another burst count and reconciles per-axis rotation', () => {
    const scene = createParticleGEScene();
    const component = findParticleComponent(scene);

    component['emission'] = {
      rateOverTime: [ValueType.CONSTANT, 0],
      bursts: [
        { time: 0, count: 5, cycles: 3, interval: 0.2 },
        { time: 0.5, count: 4, cycles: 2, interval: 0.2 },
      ],
      burstOffsets: [
        { index: 0, x: 0.5, y: 0, z: 0 },
        { index: 1, x: 0, y: 0, z: 0 },
        { index: 1, x: 0.8, y: 0, z: 0 },
      ],
    };
    component['rotationOverLifetime'] = {
      separateAxes: true,
      x: [ValueType.CONSTANT, 15],
      y: [ValueType.CONSTANT, 25],
      z: [ValueType.CONSTANT, 35],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const edited = structuredClone(imported.scene);
    const layer = getIRSceneEntryComposition(edited).layers[0];

    if (layer?.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    layer.content.emission.bursts![0].count = 9;
    layer.content.rotationOverLifetime = {
      x: { type: 'constant', value: 45 },
      y: { type: 'constant', value: 25 },
      z: { type: 'constant', value: 35 },
    };

    const changedFields: string[] = [];
    const reconciled = updateGEToIRPreservedData(imported.scene, edited, imported.preservedData, {
      onChange: change => changedFields.push(change.field),
    });

    expect(changedFields).toContain('particleContent.rotationOverLifetime');

    const exported = convertIRToGE(edited, { preservedData: reconciled }).scene as unknown as Record<string, unknown>;
    const exportedComp = findParticleComponent(exported);

    expect((exportedComp['emission'] as Record<string, unknown>)['burstOffsets']).toEqual([
      { index: 0, x: 0.5, y: 0, z: 0 },
      { index: 1, x: 0, y: 0, z: 0 },
      { index: 1, x: 0.8, y: 0, z: 0 },
    ]);
  });

  it('preserves turbulence when switching filled rectangle to outline, scales trail opacity, and warns on normal blend override', () => {
    // 1. Filled RECTANGLE with turbulenceZ -> thickness: 0 (RECTANGLE_EDGE) must still export turbulenceZ.
    const rectScene = createParticleGEScene();
    const rectComp = findParticleComponent(rectScene);

    rectComp['shape'] = {
      type: ParticleEmitterShapeType.RECTANGLE,
      width: 2,
      height: 1,
      turbulenceX: [ValueType.RANDOM, [-15, 15]],
      turbulenceY: [ValueType.RANDOM, [-15, 15]],
      turbulenceZ: [ValueType.RANDOM, [-15, 15]],
    };
    const importedRect = convertGEToIR(rectScene, { frameRate: 30 });
    const editedRect = structuredClone(importedRect.scene);
    const rectLayer = getIRSceneEntryComposition(editedRect).layers[0];

    if (rectLayer?.type !== 'particle' || rectLayer.content.shape?.type !== 'rectangle') {
      throw new Error('Expected rectangle particle layer.');
    }
    rectLayer.content.shape.thickness = 0;

    // Even with unreconciled preservedData (still RECTANGLE), switching targetType to RECTANGLE_EDGE must emit turbulenceZ.
    const exportedRect = convertIRToGE(editedRect, { preservedData: importedRect.preservedData });
    const exportedShape = findParticleComponent(exportedRect.scene as unknown as Record<string, unknown>)['shape'] as
      Record<string, unknown>;

    expect(exportedShape['type']).toBe(ParticleEmitterShapeType.RECTANGLE_EDGE);
    expect(exportedShape['turbulenceZ']).toEqual([ValueType.RANDOM, [-15, 15]]);
    expect(exportedShape['turbulenceX']).toBeUndefined();

    // 2. Static opacity scales trails.opacityOverLifetime when inheritParticleColor !== true,
    //    and explicit renderer.blendMode = 'normal' overriding layer.blendMode = 'add' emits diagnostic.
    const trailLayer: IRParticleLayer = {
      id: 'trail-opacity',
      type: 'particle',
      visible: true,
      time: { inFrame: 0, outFrame: 60 },
      localBounds: { x: 0, y: 0, width: 400, height: 300 },
      blendMode: IRBlendMode.Add,
      transform: {
        anchor: { type: 'static', value: [40, 20, 0] },
        position: { type: 'static', value: [200, 150, 0] },
        // Single-keyframe non-unit scale must still trigger pivot container for non-zero XY anchor.
        scale: { type: 'keyframed', keyframes: [{ frame: 0, value: [2, 2, 1] }] },
        opacity: { type: 'static', value: 0.4 },
      },
      content: {
        maxParticles: 30,
        startLifetime: { type: 'constant', value: 30 },
        emission: { rateOverTime: { type: 'constant', value: 5 } },
        renderer: { blendMode: IRBlendMode.Normal },
        trails: {
          lifetime: { type: 'constant', value: 15 },
          widthOverTrail: { type: 'constant', value: 6 },
          opacityOverLifetime: { type: 'constant', value: 0.5 },
        },
      },
    };
    const trailComp: IRComposition = {
      id: 'trail-comp',
      width: 400,
      height: 300,
      frameRate: 30,
      inPoint: 0,
      outPoint: 60,
      endBehavior: IREndBehavior.Freeze,
      layers: [trailLayer],
    };
    const exportedTrail = convertIRToGE(createIRScene(trailComp));
    const exportedTrailComp = findParticleComponent(exportedTrail.scene as unknown as Record<string, unknown>);
    const exportedTrails = exportedTrailComp['trails'] as Record<string, unknown>;

    expect(exportedTrails['opacityOverLifetime']).toEqual([ValueType.CONSTANT, 0.2]);
    expect(exportedTrail.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'GE_PARTICLE_LAYER_BLEND_MODE_APPROXIMATED' }),
    );
    // Single-keyframe non-unit scale + non-zero anchor splits into Null pivot + Particle child.
    expect(exportedTrail.scene.items).toHaveLength(2);
    expect(exportedTrail.scene.items.some(item => item.type === ItemType.null)).toBe(true);

    // When inheritParticleColor === true, trails inherit startColor alpha and do NOT double-scale opacityOverLifetime.
    trailLayer.content.trails!.inheritParticleColor = true;
    const inheritedTrailExport = convertIRToGE(createIRScene(trailComp));
    const inheritedTrails = findParticleComponent(
      inheritedTrailExport.scene as unknown as Record<string, unknown>,
    )['trails'] as Record<string, unknown>;

    expect(inheritedTrails['opacityOverLifetime']).toEqual([ValueType.CONSTANT, 0.5]);
  });

  it('handles omitted rateOverTime/burst.time, dynamic burst.count, invalid alpha, bare-zero GE defaults, and non-URL/baseUrl textures', () => {
    // 1. Omitted rateOverTime & burst.time, dynamic burst.count, NaN alpha color, bare 0 defaults, negative size, non-URL texture.
    const scene = createParticleGEScene();
    const item = (scene['items'] as Array<Record<string, unknown>>)[0];

    item['transform'] = {
      position: { x: 0, y: 0, z: 0 },
      size: { x: -2, y: -2 },
    };
    // Template/binary image without URL:
    scene['images'] = [{ id: 'particle-image', template: { width: 32, height: 32 } }];
    scene['textures'] = [{ id: 'particle-texture', source: { id: 'particle-image' }, flipY: true, wrapS: 33071 }];

    const comp = findParticleComponent(scene);

    comp['options'] = {
      maxCount: 40,
      startLifetime: [ValueType.CONSTANT, 1],
      startSize: [ValueType.CONSTANT, 1],
      sizeAspect: 0,
      startColor: [ValueType.RGBA_COLOR, [1, 0, 0, 'bad']],
    };
    comp['emission'] = {
      bursts: [{ count: [ValueType.RANDOM, [4, 8]], cycles: 1, interval: 0 }],
    };
    comp['sizeOverLifetime'] = { size: 0 };
    comp['textureSheetAnimation'] = { row: 2, col: 2, animate: true, cycles: 0 };
    comp['trails'] = {
      lifetime: [ValueType.CONSTANT, 0.5],
      widthOverTrail: [ValueType.CONSTANT, 0.2],
      colorOverTrail: [ValueType.RGBA_COLOR, [255, 0, 0, 255]],
    };

    const imported = convertGEToIR(scene, { frameRate: 30 });
    const layer = getIRSceneEntryComposition(imported.scene).layers[0];

    expect(layer?.type).toBe('particle');
    if (layer?.type !== 'particle') {
      return;
    }
    expect(layer.content.emission.rateOverTime).toEqual({ type: 'constant', value: 0 });
    expect(layer.content.emission.bursts).toEqual([{
      frameOffset: 0,
      count: 6,
      cycleCount: 1,
      repeatIntervalFrames: 0,
    }]);
    expect(imported.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'GE_PARTICLE_BURST_COUNT_APPROXIMATED' }),
    );
    // NaN alpha rejected cleanly; trails RGBA_COLOR rejected cleanly; bare 0 defaults evaluated as 1; negative size ignored.
    expect(layer.content.startColor).toBeUndefined();
    expect(layer.content.trails?.colorOverTrail).toBeUndefined();
    expect(layer.content.sizeOverLifetime).toBeUndefined();
    expect(layer.content.textureSheetAnimation?.cycles).toBeUndefined();
    expect(layer.content.startSize).toEqual({ type: 'constant', value: expect.any(Number) });
    expect(layer.transform?.scale).toBeUndefined();

    // Non-URL preserved texture survives round-trip without being stripped.
    const roundTripped = convertIRToGE(imported.scene, { preservedData: imported.preservedData });
    const roundTrippedComp = findParticleComponent(roundTripped.scene as unknown as Record<string, unknown>);

    expect((roundTrippedComp['renderer'] as Record<string, unknown>)['texture']).toEqual({ id: 'particle-texture' });

    // 2. Relative URL imported with resourceBaseUrl keeps preserved sampler flags on export.
    const relScene = createParticleGEScene();

    relScene['images'] = [{ id: 'particle-image', url: 'fx/spark.png' }];
    relScene['textures'] = [{
      id: 'particle-texture',
      source: { id: 'particle-image' },
      flipY: true,
      wrapS: 33071,
      minFilter: 9728,
    }];
    const importedWithBase = convertGEToIR(relScene, {
      frameRate: 30,
      resourceBaseUrl: 'https://cdn.example.com/assets/',
    });
    const exportedWithBase = convertIRToGE(importedWithBase.scene, {
      preservedData: importedWithBase.preservedData,
    }).scene as unknown as Record<string, unknown>;
    const exportedTextures = exportedWithBase['textures'] as Array<Record<string, unknown>>;
    const exportedImages = exportedWithBase['images'] as Array<Record<string, unknown>>;

    expect(exportedImages).toContainEqual(expect.objectContaining({
      url: 'https://cdn.example.com/assets/fx/spark.png',
    }));
    expect(exportedTextures[0]).toMatchObject({
      flipY: true,
      wrapS: 33071,
      minFilter: 9728,
    });
  });
});
