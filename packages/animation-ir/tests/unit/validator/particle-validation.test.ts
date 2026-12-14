import { describe, expect, it } from 'vitest';
import type {
  IRParticleColorExpression, IRParticleEmitterShape, IRParticleLayer, IRParticleScalarExpression,
  IRParticleStartDelayExpression,
} from '@galacean/animation-ir';
import { createIRScene, mapIRParticleScalarValues } from '@galacean/animation-ir/adapter';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { errorCodes, errorPaths, issueKeys, makeComposition } from './test-scene';

function makeParticleLayer(): IRParticleLayer {
  return {
    id: 'particle',
    type: 'particle',
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    localBounds: { x: 0, y: 0, width: 400, height: 300 },
    content: {
      maxParticles: 100,
      startLifetime: { type: 'constant', value: 2 },
      emission: {
        rateOverTime: { type: 'randomBetweenConstants', min: 10, max: 20 },
        bursts: [{ frameOffset: 15, count: 30, cycleCount: 2, repeatIntervalFrames: 5, offset: [0, -10, 4] }],
      },
    },
  };
}

describe('particle layer validation', () => {
  it('accepts every source-neutral particle scalar expression form', () => {
    const expressions: IRParticleScalarExpression[] = [
      { type: 'constant', value: 1 },
      { type: 'randomBetweenConstants', min: 1, max: 2 },
      {
        type: 'curve',
        keyframes: [
          {
            progress: 0,
            value: 1,
            outControl: { progress: 0.3, value: 1.3 },
          },
          {
            progress: 1,
            value: 2,
            inControl: { progress: 0.7, value: 1.7 },
          },
        ],
      },
    ];

    for (const expression of expressions) {
      const layer = makeParticleLayer();

      layer.content.startLifetime = expression;
      expect(errorCodes(makeComposition({ layers: [layer] }))).toEqual([]);
    }
  });

  it('allows finite Bezier handles outside the parameter value range', () => {
    const layer = makeParticleLayer();

    layer.content.emission.rateOverTime = { type: 'curve', keyframes: [
      { progress: 0, value: 1, outControl: { progress: 0.3, value: -0.1 } },
      { progress: 1, value: 0, inControl: { progress: 0.7, value: 1 } },
    ] };
    expect(errorCodes(makeComposition({ layers: [layer] }))).toEqual([]);
    layer.content.emission.rateOverTime.keyframes[0].outControl!.value = Infinity;
    expect(errorCodes(makeComposition({ layers: [layer] }))).toContain('IR_PARTICLE_EXPRESSION_INVALID');
  });

  it('requires authoring bounds and validates particle-owned ranges', () => {
    const layer = makeParticleLayer() as unknown as Record<string, unknown>;
    const content = layer['content'] as Record<string, unknown>;
    const emission = content['emission'] as Record<string, unknown>;

    delete layer['localBounds'];
    content['maxParticles'] = 0;
    content['startLifetime'] = { type: 'randomBetweenConstants', min: 2, max: 1 };
    emission['rateOverTime'] = { type: 'constant', value: -1 };
    emission['bursts'] = [{ frameOffset: 60, count: -1, cycleCount: 2, repeatIntervalFrames: 0 }];

    const composition = makeComposition({ layers: [layer as unknown as IRParticleLayer] });

    expect(issueKeys(composition)).toEqual(expect.arrayContaining([
      'IR_LAYER_LOCAL_BOUNDS_INVALID:layers[0].localBounds',
      'IR_PARTICLE_CONTENT_INVALID:layers[0].content.maxParticles',
      'IR_PARTICLE_EXPRESSION_INVALID:layers[0].content.startLifetime',
      'IR_PARTICLE_EXPRESSION_INVALID:layers[0].content.emission.rateOverTime.value',
      'IR_PARTICLE_BURST_INVALID:layers[0].content.emission.bursts[0].frameOffset',
    ]));
  });

  it('requires explicit cycle semantics and bounds finite repeated bursts', () => {
    const layer = makeParticleLayer() as unknown as Record<string, unknown>;
    const content = layer['content'] as Record<string, unknown>;
    const emission = content['emission'] as Record<string, unknown>;

    emission['bursts'] = [
      { frameOffset: 10, count: 1 },
      { frameOffset: 10, count: 1, cycleCount: 'infinite', repeatIntervalFrames: 0 },
      { frameOffset: 50, count: 1, cycleCount: 2, repeatIntervalFrames: 10 },
      { frameOffset: 10, count: 1, cycleCount: 1, repeatIntervalFrames: 0, offset: [1, 2] },
    ];

    const paths = errorPaths(
      makeComposition({ layers: [layer as unknown as IRParticleLayer] }),
      'IR_PARTICLE_BURST_INVALID',
    );

    expect(paths).toEqual(expect.arrayContaining([
      'layers[0].content.emission.bursts[0].cycleCount',
      'layers[0].content.emission.bursts[0].repeatIntervalFrames',
      'layers[0].content.emission.bursts[1].repeatIntervalFrames',
      'layers[0].content.emission.bursts[2]',
      'layers[0].content.emission.bursts[3].offset',
    ]));
  });

  it('accepts concise 2D/3D particle birth, orthogonal emitter shapes, renderer and lifetime modules', () => {
    const colorExpressions: IRParticleColorExpression[] = [
      { type: 'constant', color: [1, 0.5, 0.2, 1] },
      { type: 'randomBetweenColors', min: [1, 0, 0, 1], max: [0, 0, 1, 1] },
      { type: 'randomFromPalette', colors: [[1, 1, 1, 1], [1, 0.8, 0, 1]] },
      { type: 'gradient', stops: [[0, 1, 1, 1, 1], [1, 1, 0.2, 0, 0]] },
    ];
    const shapes: IRParticleEmitterShape[] = [
      { type: 'point', offset: [0, -10, 0], rotation: [0, 0, 15], upDirection: [0, -1, 0], spread: 20 },
      { type: 'line', length: 160, alignToDirection: true },
      { type: 'circle', radius: 50, thickness: 0, arc: 270, arcMode: 'burst-spread' },
      { type: 'rectangle', width: 200, height: 100, thickness: 0.25 },
      { type: 'sphere', radius: 60, thickness: 1, arc: 360, arcMode: 'random' },
      { type: 'hemisphere', radius: 40, thickness: 0, arc: 180, arcMode: 'loop' },
      { type: 'cone', angle: 30, radius: 25, length: 90, emitFrom: 'volume', arc: 360, arcMode: 'ping-pong' },
      { type: 'torus', radius: 80, tubeRadius: 12, thickness: 0.5, arc: 360 },
      { type: 'points', points: [[-30, 0], [30, 0, 12]], assetId: 'img:mask' },
    ];

    for (const [colorIndex, startColor] of colorExpressions.entries()) {
      for (const shape of shapes) {
        const layer = makeParticleLayer();
        const useScalarShorthands = colorIndex % 2 === 0;

        layer.content = {
          ...layer.content,
          duration: 30,
          looping: true,
          startDelay: { type: 'randomBetweenConstants', min: 0, max: 10 },
          startSpeed: { type: 'constant', value: 180 },
          startSize: useScalarShorthands
            ? { type: 'constant', value: 16 }
            : { x: { type: 'constant', value: 16 }, y: { type: 'constant', value: 24 }, z: { type: 'constant', value: 16 } },
          startRotation: useScalarShorthands
            ? { type: 'randomBetweenConstants', min: 0, max: 360 }
            : { x: { type: 'constant', value: -15 }, z: { type: 'constant', value: 45 } },
          startColor,
          randomSeed: 0xDEADBEEF,
          emission: {
            ...layer.content.emission,
            rateOverDistance: { type: 'constant', value: 0.25 },
            bursts: [{
              frameOffset: 15, count: 12, cycleCount: 2, repeatIntervalFrames: 5,
              probability: 0.75, offset: [0, -10, 4],
            }],
          },
          shape,
          renderer: {
            assetId: 'img:spark',
            sourceRect: { u: 0.1 + 0.2, v: 1 / 3, width: 0.7, height: 2 / 3, rotated: false },
            renderMode: 'quad-3d',
            blendMode: 'add',
            pivot: [0.5, 0.5],
            side: 'both',
          },
          velocityOverLifetime: {
            linear: { x: { type: 'constant', value: 20 } },
            orbital: { center: [0, 0, 50], z: { type: 'constant', value: 180 }, radial: { type: 'constant', value: -20 } },
            speedModifier: { type: 'curve', keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0.2 }] },
            gravity: [0, 600, 0],
            gravityModifier: { type: 'curve', keyframes: [{ progress: 0, value: 0 }, { progress: 1, value: 1 }] },
          },
          sizeOverLifetime: useScalarShorthands
            ? { type: 'curve', keyframes: [{ progress: 0, value: 0.5 }, { progress: 1, value: 1.5 }] }
            : {
                x: { type: 'constant', value: 1 },
                y: { type: 'curve', keyframes: [{ progress: 0, value: 0.5 }, { progress: 1, value: 1.5 }] },
              },
          rotationOverLifetime: useScalarShorthands
            ? { type: 'constant', value: 90 }
            : { y: { type: 'constant', value: 90 } },
          colorOverLifetime: {
            color: [[0, 1, 1, 1, 1], [1, 1, 0, 0, 0]],
            opacity: { type: 'curve', keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0 }] },
          },
          textureSheetAnimation: {
            rows: 2,
            columns: 4,
            totalFrames: 6,
            startFrame: { type: 'randomBetweenConstants', min: 0, max: 5 },
            frameOverLifetime: { type: 'curve', keyframes: [{ progress: 0, value: 0 }, { progress: 1, value: 1 }] },
            cycles: 2,
          },
          trails: {
            lifetime: { type: 'constant', value: 10 },
            widthOverTrail: { type: 'curve', keyframes: [{ progress: 0, value: 8 }, { progress: 1, value: 0 }] },
            maxPoints: 24,
            minVertexDistance: 4,
            dieWithParticles: true,
            inheritParticleColor: true,
            colorOverTrail: [[0, 1, 1, 1, 1], [1, 1, 1, 1, 0]],
            opacityOverLifetime: { type: 'constant', value: 0.9 },
            assetId: 'img:trail',
            blendMode: 'add',
          },
        };
        const scene = createIRScene(makeComposition({ layers: [layer] }), [
          { id: 'img:spark', type: 'image', source: { kind: 'url', url: 'https://example.com/spark.png' } },
          { id: 'img:mask', type: 'image', source: { kind: 'url', url: 'https://example.com/mask.png' } },
          { id: 'img:trail', type: 'image', source: { kind: 'url', url: 'https://example.com/trail.png' } },
        ]);

        expect(validateIRScene(scene).errors).toEqual([]);
      }
    }
  });

  it('rejects invalid birth parameters, emitter shapes, modifiers and particle texture asset bindings', () => {
    const layer = makeParticleLayer();
    const content = layer.content as unknown as Record<string, unknown>;
    const emission = content['emission'] as Record<string, unknown>;

    content['duration'] = 0;
    content['looping'] = 'yes';
    content['startDelay'] = { type: 'curve', keyframes: [{ progress: 0, value: 1 }] };
    content['startSize'] = { type: 'constant', value: 10, x: { type: 'constant', value: 5 } };
    content['startRotation'] = {};
    content['startColor'] = { type: 'randomFromPalette', colors: [] };
    content['randomSeed'] = 0x1_0000_0000;
    emission['rateOverDistance'] = { type: 'constant', value: -1 };
    emission['bursts'] = [{ frameOffset: 5, count: 4, cycleCount: 1, repeatIntervalFrames: 0, probability: 1.5 }];
    content['shape'] = {
      type: 'cone', angle: 120, radius: -5, upDirection: [0, 0, 0], spread: 240, emitFrom: 'shell',
    };
    content['renderer'] = {
      assetId: 'missing:spark',
      sourceRect: { u: 1, v: 0.9, width: 0.5, height: 0.5 },
      renderMode: 'mesh',
    };
    content['velocityOverLifetime'] = {
      linear: {},
      orbital: { center: [0, 0] },
    };
    content['sizeOverLifetime'] = { x: { type: 'constant', value: 1 } };
    content['rotationOverLifetime'] = {};
    content['colorOverLifetime'] = { opacity: { type: 'constant', value: 1.5 } };
    content['textureSheetAnimation'] = {
      rows: 2, columns: 2, totalFrames: 5, startFrame: { type: 'constant', value: 4 }, cycles: -1,
    };
    content['trails'] = {
      lifetime: { type: 'constant', value: 0 },
      widthOverTrail: { type: 'constant', value: -2 },
      maxPoints: 1,
      minVertexDistance: -1,
      assetId: 'font:body',
    };

    const composition = makeComposition({ layers: [layer] });
    const scene = createIRScene(composition, [
      { id: 'font:body', type: 'font', family: 'Inter', style: 'normal', weight: 400, source: { kind: 'system' } },
    ]);
    const keys = validateIRScene(scene).errors.map(issue => `${issue.code}:${issue.path}`);

    expect(keys).toEqual(expect.arrayContaining([
      'IR_PARTICLE_CONTENT_INVALID:compositions[0].layers[0].content.duration',
      'IR_PARTICLE_CONTENT_INVALID:compositions[0].layers[0].content.looping',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.startDelay.type',
      'IR_PARTICLE_SIZE_INVALID:compositions[0].layers[0].content.startSize',
      'IR_PARTICLE_ROTATION_INVALID:compositions[0].layers[0].content.startRotation',
      'IR_PARTICLE_COLOR_INVALID:compositions[0].layers[0].content.startColor.colors',
      'IR_PARTICLE_CONTENT_INVALID:compositions[0].layers[0].content.randomSeed',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.emission.rateOverDistance.value',
      'IR_PARTICLE_BURST_INVALID:compositions[0].layers[0].content.emission.bursts[0].probability',
      'IR_PARTICLE_SHAPE_INVALID:compositions[0].layers[0].content.shape.upDirection',
      'IR_PARTICLE_SHAPE_INVALID:compositions[0].layers[0].content.shape.spread',
      'IR_PARTICLE_SHAPE_INVALID:compositions[0].layers[0].content.shape.angle',
      'IR_PARTICLE_SHAPE_INVALID:compositions[0].layers[0].content.shape.radius',
      'IR_PARTICLE_SHAPE_INVALID:compositions[0].layers[0].content.shape.emitFrom',
      'IR_PARTICLE_RENDERER_INVALID:compositions[0].layers[0].content.renderer.sourceRect.u',
      'IR_PARTICLE_RENDERER_INVALID:compositions[0].layers[0].content.renderer.sourceRect.height',
      'IR_PARTICLE_RENDERER_INVALID:compositions[0].layers[0].content.renderer.renderMode',
      'IR_PARTICLE_VELOCITY_INVALID:compositions[0].layers[0].content.velocityOverLifetime.linear',
      'IR_PARTICLE_VELOCITY_INVALID:compositions[0].layers[0].content.velocityOverLifetime.orbital',
      'IR_PARTICLE_VELOCITY_INVALID:compositions[0].layers[0].content.velocityOverLifetime.orbital.center',
      'IR_PARTICLE_SIZE_INVALID:compositions[0].layers[0].content.sizeOverLifetime',
      'IR_PARTICLE_ROTATION_INVALID:compositions[0].layers[0].content.rotationOverLifetime',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.colorOverLifetime.opacity.value',
      'IR_PARTICLE_TEXTURE_SHEET_INVALID:compositions[0].layers[0].content.textureSheetAnimation.totalFrames',
      'IR_PARTICLE_TEXTURE_SHEET_INVALID:compositions[0].layers[0].content.textureSheetAnimation.cycles',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.trails.lifetime.value',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.trails.widthOverTrail.value',
      'IR_PARTICLE_TRAIL_INVALID:compositions[0].layers[0].content.trails.maxPoints',
      'IR_PARTICLE_TRAIL_INVALID:compositions[0].layers[0].content.trails.minVertexDistance',
      'IR_PARTICLE_TEXTURE_ASSET_MISSING:compositions[0].layers[0].content.renderer.assetId',
      'IR_PARTICLE_TEXTURE_ASSET_TYPE_INVALID:compositions[0].layers[0].content.trails.assetId',
    ]));

    // Valid totalFrames enforces startFrame <= activeFrames - 1, and out-of-range curve progress does not cascade
    const secondLayer = makeParticleLayer();
    const secondContent = secondLayer.content as unknown as Record<string, unknown>;

    secondLayer.id = 'particle:2';
    secondContent['startSpeed'] = {
      type: 'curve',
      keyframes: [
        { progress: 1.5, value: 10 },
        { progress: 0.8, value: 20 },
      ],
    };
    secondContent['textureSheetAnimation'] = {
      rows: 2,
      columns: 2,
      totalFrames: 3,
      startFrame: { type: 'constant', value: 3 },
    };
    const secondIssues = validateIRScene(
      createIRScene(makeComposition({ layers: [secondLayer] })),
    ).errors.map(issue => `${issue.code}:${issue.path}`);

    expect(secondIssues).toEqual([
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.startSpeed.keyframes[0].progress',
      'IR_PARTICLE_EXPRESSION_INVALID:compositions[0].layers[0].content.textureSheetAnimation.startFrame.value',
    ]);

    // Out-of-range gradient stop position does not poison previousPosition and trigger cascading sort errors.
    const thirdLayer = makeParticleLayer();

    thirdLayer.id = 'particle:3';
    (thirdLayer.content as unknown as Record<string, unknown>)['colorOverLifetime'] = {
      color: [
        [1.5, 1, 0, 0, 1],
        [0.5, 0, 1, 0, 1],
        [0.9, 0, 0, 1, 1],
      ],
    };
    const thirdIssues = validateIRScene(
      createIRScene(makeComposition({ layers: [thirdLayer] })),
    ).errors.map(issue => `${issue.code}:${issue.path}`);

    expect(thirdIssues).toEqual([
      'IR_PARTICLE_COLOR_INVALID:compositions[0].layers[0].content.colorOverLifetime.color[0]',
    ]);

    const startDelay: IRParticleStartDelayExpression = { type: 'randomBetweenConstants', min: 10, max: 20 };
    const scaledStartDelay: IRParticleStartDelayExpression = mapIRParticleScalarValues(startDelay, value => value * 2);

    expect(scaledStartDelay).toEqual({ type: 'randomBetweenConstants', min: 20, max: 40 });
  });
});
