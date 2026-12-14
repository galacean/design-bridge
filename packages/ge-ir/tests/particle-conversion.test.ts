import { describe, expect, it } from 'vitest';
import { createShape, createValueGetter, math } from '@galacean/effects';
import type {
  IRComposition, IRParticleContent, IRParticleEmitterShape, IRParticleLayer, IRScene,
} from '@galacean/animation-ir';
import {
  IRBlendMode, IRParticleArcMode, IRParticleConeEmitFrom, IRParticleRenderMode,
  IRParticleShapeType, IRParticleSideMode,
} from '@galacean/animation-ir';
import { createIRScene, getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { assertIRScene } from '@galacean/animation-ir/validator';
import {
  BlendingMode, DataType, ItemType, ParticleEmitterShapeType, ParticleInteractionBehavior,
  ParticleOrigin, RenderMode, ShapeArcMode, SideMode, ValueType,
} from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE, get2dTo3dRatio, updateGEToIRPreservedData } from '../src';
import { convertGEParticleEulerToIR, convertIRParticleEulerToGE } from '../src/common/particle-math';

function buildParticleIRScene(
  content: IRParticleContent,
  options?: {
    width?: number;
    height?: number;
    frameRate?: number;
    outFrame?: number;
    assets?: IRScene['assets'];
    blendMode?: IRBlendMode;
  },
): IRScene {
  const width = options?.width ?? 400;
  const height = options?.height ?? 300;
  const frameRate = options?.frameRate ?? 30;
  const outFrame = options?.outFrame ?? 90;
  const layer: IRParticleLayer = {
    id: 'particle-layer',
    name: 'Sparks',
    type: 'particle',
    time: { inFrame: 0, outFrame },
    visible: true,
    ...(options?.blendMode != null && { blendMode: options.blendMode }),
    localBounds: { x: 0, y: 0, width, height },
    transform: {
      position: { type: 'static', value: [width / 2, height / 2, 0] },
    },
    content,
  };
  const composition: IRComposition = {
    id: 'main-comp',
    width,
    height,
    frameRate,
    inPoint: 0,
    outPoint: outFrame,
    endBehavior: 'loop',
    layers: [layer],
  };

  return {
    ...createIRScene(composition),
    assets: options?.assets ?? [],
  };
}

function getParticleComponent(scene: Record<string, unknown>): Record<string, unknown> {
  const components = scene['components'] as Array<Record<string, unknown>>;
  const component = components.find(entry => entry['dataType'] === DataType.ParticleSystem);

  if (component == null) {
    throw new Error('Expected a ParticleSystem component.');
  }

  return component;
}

function getParticleItem(scene: Record<string, unknown>): Record<string, unknown> {
  const items = scene['items'] as Array<Record<string, unknown>>;
  const item = items.find(entry => entry['type'] === ItemType.particle);

  if (item == null) {
    throw new Error('Expected a particle VFXItemData entry.');
  }

  return item;
}

describe('bidirectional GE <-> IR particle conversion', () => {
  const ratio = get2dTo3dRatio(400, 300);

  it.each<{
    name: string;
    shape: IRParticleEmitterShape;
    startSpeed?: IRParticleContent['startSpeed'];
    verifyGE: (geShape: Record<string, unknown>) => void;
    expectedRoundTripShape?: IRParticleEmitterShape;
  }>([
    {
      name: 'point without speed',
      shape: { type: IRParticleShapeType.Point },
      verifyGE: geShape => {
        expect(geShape).toEqual({ type: ParticleEmitterShapeType.NONE });
      },
      expectedRoundTripShape: undefined,
    },
    {
      name: 'point with speed, 3D rotation, and planar spread',
      shape: {
        type: IRParticleShapeType.Point,
        rotation: [15, -20, 30],
        spread: 12,
      },
      startSpeed: { type: 'constant', value: 100 },
      verifyGE: geShape => {
        const [gx, gy, gz] = convertIRParticleEulerToGE(15, -20, 30);

        expect(geShape['type']).toBe(ParticleEmitterShapeType.EDGE);
        expect(geShape['width']).toBe(1e-6);
        expect(geShape['turbulenceX']).toEqual([ValueType.CONSTANT, Number(gx.toFixed(4))]);
        expect(geShape['turbulenceY']).toEqual([ValueType.CONSTANT, Number(gy.toFixed(4))]);
        expect(geShape['turbulenceZ']).toEqual([
          ValueType.RANDOM,
          [Number((gz - 12).toFixed(4)), Number((gz + 12).toFixed(4))],
        ]);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Line,
        length: expect.closeTo(1e-6 / ratio, 3) as unknown as number,
        rotation: [
          expect.closeTo(15, 2),
          expect.closeTo(-20, 2),
          expect.closeTo(30, 2),
        ],
        spread: expect.closeTo(12, 2) as unknown as number,
      },
    },
    {
      name: '3D sphere shell with 3D rotation and isotropic spread',
      shape: {
        type: IRParticleShapeType.Sphere,
        radius: 40,
        thickness: 0,
        rotation: [15, -20, 30],
        spread: 12,
      },
      verifyGE: geShape => {
        const [gx, gy, gz] = convertIRParticleEulerToGE(15, -20, 30);

        expect(geShape['type']).toBe(ParticleEmitterShapeType.SPHERE);
        expect(geShape['radius'] as number).toBeCloseTo(40 * ratio, 5);
        expect(geShape['turbulenceX']).toEqual([
          ValueType.RANDOM,
          [Number((gx - 12).toFixed(4)), Number((gx + 12).toFixed(4))],
        ]);
        expect(geShape['turbulenceY']).toEqual([
          ValueType.RANDOM,
          [Number((gy - 12).toFixed(4)), Number((gy + 12).toFixed(4))],
        ]);
        expect(geShape['turbulenceZ']).toEqual([
          ValueType.RANDOM,
          [Number((gz - 12).toFixed(4)), Number((gz + 12).toFixed(4))],
        ]);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Sphere,
        radius: expect.closeTo(40, 2) as unknown as number,
        thickness: 0,
        rotation: [
          expect.closeTo(15, 2),
          expect.closeTo(-20, 2),
          expect.closeTo(30, 2),
        ],
        spread: expect.closeTo(12, 2) as unknown as number,
      },
    },
    {
      name: 'line with loop arcMode',
      shape: {
        type: IRParticleShapeType.Line,
        length: 80,
        arcMode: IRParticleArcMode.Loop,
        alignToDirection: true,
      },
      verifyGE: geShape => {
        expect(geShape).toMatchObject({
          type: ParticleEmitterShapeType.EDGE,
          arcMode: ShapeArcMode.UNIDIRECTIONAL_CYCLE,
          alignSpeedDirection: true,
        });
        expect(geShape['width'] as number).toBeCloseTo(80 * ratio, 5);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Line,
        length: expect.closeTo(80, 2) as unknown as number,
        arcMode: IRParticleArcMode.Loop,
        alignToDirection: true,
      },
    },
    {
      name: 'circle perimeter with pingPong arc',
      shape: {
        type: IRParticleShapeType.Circle,
        radius: 50,
        thickness: 0,
        arc: 180,
        arcMode: IRParticleArcMode.PingPong,
      },
      verifyGE: geShape => {
        expect(geShape).toMatchObject({
          type: ParticleEmitterShapeType.CIRCLE,
          arc: 180,
          arcMode: ShapeArcMode.BIDIRECTIONAL_CYCLE,
        });
        expect(geShape['radius'] as number).toBeCloseTo(50 * ratio, 5);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Circle,
        radius: expect.closeTo(50, 2) as unknown as number,
        thickness: 0,
        arc: 180,
        arcMode: IRParticleArcMode.PingPong,
      },
    },
    {
      name: 'filled rectangle vs rectangle perimeter',
      shape: {
        type: IRParticleShapeType.Rectangle,
        width: 120,
        height: 60,
        thickness: 0,
      },
      verifyGE: geShape => {
        expect(geShape['type']).toBe(ParticleEmitterShapeType.RECTANGLE_EDGE);
        expect(geShape['width'] as number).toBeCloseTo(120 * ratio, 5);
        expect(geShape['height'] as number).toBeCloseTo(60 * ratio, 5);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Rectangle,
        width: expect.closeTo(120, 2) as unknown as number,
        height: expect.closeTo(60, 2) as unknown as number,
        thickness: 0,
      },
    },
    {
      name: '3D cone base emitter',
      shape: {
        type: IRParticleShapeType.Cone,
        angle: 25,
        radius: 35,
        arc: 270,
        arcMode: IRParticleArcMode.BurstSpread,
      },
      verifyGE: geShape => {
        expect(geShape).toMatchObject({
          type: ParticleEmitterShapeType.CONE,
          angle: 25,
          arc: 270,
          arcMode: ShapeArcMode.UNIFORM_BURST,
        });
        expect(geShape['radius'] as number).toBeCloseTo(35 * ratio, 5);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Cone,
        angle: 25,
        radius: expect.closeTo(35, 2) as unknown as number,
        arc: 270,
        arcMode: IRParticleArcMode.BurstSpread,
      },
    },
    {
      name: '3D torus / GE Donut outer-radius parameterization',
      shape: {
        type: IRParticleShapeType.Torus,
        radius: 60,
        tubeRadius: 15,
        thickness: 0,
        arc: 300,
      },
      verifyGE: geShape => {
        expect(geShape['type']).toBe(ParticleEmitterShapeType.DONUT);
        // GE Donut computes majorCenter = radius - donutRadius, so outer radius = 60 + 15 = 75px
        expect(geShape['radius'] as number).toBeCloseTo(75 * ratio, 5);
        expect(geShape['donutRadius'] as number).toBeCloseTo(15 * ratio, 5);
        expect(geShape['arc']).toBe(300);
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Torus,
        radius: expect.closeTo(60, 2) as unknown as number,
        tubeRadius: expect.closeTo(15, 2) as unknown as number,
        thickness: 0,
        arc: 300,
      },
    },
    {
      name: '2D custom points / GE TextureShape anchor cloud',
      shape: {
        type: IRParticleShapeType.Points,
        points: [[40, -20], [-60, 30]],
      },
      verifyGE: geShape => {
        expect(geShape['type']).toBe(ParticleEmitterShapeType.TEXTURE);
        const detail = geShape['detail'] as { anchors: number[] };

        expect(detail.anchors).toHaveLength(4);
        for (const anchor of detail.anchors) {
          expect(anchor).toBeGreaterThan(0);
          expect(anchor).toBeLessThan(1);
        }
      },
      expectedRoundTripShape: {
        type: IRParticleShapeType.Points,
        points: [
          [expect.closeTo(40, 1), expect.closeTo(-20, 1)],
          [expect.closeTo(-60, 1), expect.closeTo(30, 1)],
        ],
      },
    },
  ])('synthesizes and round-trips emitter shape: $name', ({
    shape,
    startSpeed,
    verifyGE,
    expectedRoundTripShape,
  }) => {
    const irScene = buildParticleIRScene({
      maxParticles: 50,
      startLifetime: { type: 'constant', value: 30 },
      ...(startSpeed != null && { startSpeed }),
      emission: { rateOverTime: { type: 'constant', value: 10 } },
      shape,
    });

    assertIRScene(irScene);

    const exported = convertIRToGE(irScene);
    const geComponent = getParticleComponent(exported.scene as unknown as Record<string, unknown>);

    verifyGE(geComponent['shape'] as Record<string, unknown>);

    const reimported = convertGEToIR({ ...exported.scene }, { frameRate: 30 });

    assertIRScene(reimported.scene);
    const layer = getIRSceneEntryComposition(reimported.scene).layers[0];

    if (layer.type !== 'particle') {
      throw new Error('Expected reimported particle layer.');
    }
    expect(layer.content.shape).toEqual(expectedRoundTripShape);
  });

  it('synthesizes full multi-module pure-IR particles and round-trips GE -> IR without preservedData', () => {
    const irScene = buildParticleIRScene(
      {
        duration: 30,
        looping: false,
        maxParticles: 80,
        startDelay: { type: 'randomBetweenConstants', min: 6, max: 15 },
        startLifetime: { type: 'constant', value: 45 },
        startSpeed: { type: 'randomBetweenConstants', min: -30, max: 90 },
        startSize: {
          x: { type: 'constant', value: 24 },
          y: { type: 'constant', value: 12 },
        },
        startRotation: {
          x: { type: 'constant', value: 30 },
          y: { type: 'constant', value: -15 },
          z: { type: 'randomBetweenConstants', min: -45, max: 45 },
        },
        startColor: {
          type: 'gradient',
          stops: [
            [0, 1, 0.5, 0, 1],
            [1, 0, 0.25, 1, 0.5],
          ],
        },
        emission: {
          rateOverTime: {
            type: 'curve',
            keyframes: [{ progress: 0, value: 10 }, { progress: 1, value: 30 }],
          },
          bursts: [{
            frameOffset: 6,
            count: 15,
            cycleCount: 2,
            repeatIntervalFrames: 12,
            probability: 0.75,
            offset: [20, -40, 60],
          }],
        },
        shape: {
          type: IRParticleShapeType.Hemisphere,
          radius: 50,
          thickness: 0,
        },
        renderer: {
          assetId: 'spark-img',
          sourceRect: { u: 0.25, v: 0.125, width: 0.5, height: 0.25, rotated: true },
          renderMode: IRParticleRenderMode.Quad3D,
          blendMode: IRBlendMode.Add,
          pivot: [0.25, 0.75],
          side: IRParticleSideMode.Front,
        },
        velocityOverLifetime: {
          linear: {
            x: { type: 'constant', value: 15 },
            y: { type: 'randomBetweenConstants', min: -20, max: 60 },
            z: { type: 'constant', value: -30 },
          },
          orbital: {
            x: { type: 'constant', value: 45 },
            y: { type: 'constant', value: -30 },
            z: { type: 'constant', value: 90 },
            center: [10, -20, 30],
          },
          speedModifier: {
            type: 'curve',
            keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0.2 }],
          },
          gravity: [0, 150, 0],
        },
        sizeOverLifetime: {
          x: { type: 'curve', keyframes: [{ progress: 0, value: 0.5 }, { progress: 1, value: 1.5 }] },
          y: { type: 'constant', value: 1 },
        },
        rotationOverLifetime: {
          x: { type: 'constant', value: 60 },
          y: { type: 'constant', value: -30 },
          z: { type: 'constant', value: 120 },
        },
        colorOverLifetime: {
          color: [
            [0, 1, 1, 1, 1],
            [1, 1, 0, 0, 0],
          ],
          opacity: {
            type: 'curve',
            keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0 }],
          },
        },
        textureSheetAnimation: {
          columns: 4,
          rows: 2,
          totalFrames: 6,
          cycles: 2,
        },
        trails: {
          lifetime: { type: 'constant', value: 15 },
          dieWithParticles: false,
          widthOverTrail: { type: 'constant', value: 8 },
          minVertexDistance: 4,
          maxPoints: 48,
          assetId: 'trail-img',
          blendMode: IRBlendMode.Lighten,
          sizeAffectsWidth: true,
          inheritParticleColor: true,
          opacityOverLifetime: {
            type: 'curve',
            keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0.25 }],
          },
          colorOverTrail: [
            [0, 1, 1, 0, 1],
            [1, 1, 0, 0, 0],
          ],
          colorOverLifetime: [
            [0, 1, 1, 1, 1],
            [1, 0, 0.5, 1, 0.5],
          ],
        },
      },
      {
        outFrame: 90,
        assets: [
          { id: 'spark-img', type: 'image', source: { kind: 'url', url: 'https://example.com/spark.png' } },
          { id: 'trail-img', type: 'image', source: { kind: 'url', url: 'https://example.com/trail.png' } },
        ],
      },
    );

    assertIRScene(irScene);
    const exported = convertIRToGE(irScene);

    // Only informational multi-axis Rz*Ry*Rx vs Rx*Ry*Rz order notices are emitted
    expect(exported.diagnostics.every(d => d.code === 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED')).toBe(true);
    const geScene = exported.scene as unknown as Record<string, unknown>;
    const geItem = getParticleItem(geScene);
    const geComp = getParticleComponent(geScene);
    const geOptions = geComp['options'] as Record<string, unknown>;
    const geEmission = geComp['emission'] as Record<string, unknown>;
    const geRenderer = geComp['renderer'] as Record<string, unknown>;
    const geMotion = geComp['positionOverLifetime'] as Record<string, unknown>;
    const geRotation = geComp['rotationOverLifetime'] as Record<string, unknown>;
    const geSheet = geComp['textureSheetAnimation'] as Record<string, unknown>;
    const geColor = geComp['colorOverLifetime'] as Record<string, unknown>;
    const geTrails = geComp['trails'] as Record<string, unknown>;

    // Centered IR particle (`[200, 150, 0]`) exports directly to GE world origin `(0, 0, 0)`
    expect((geItem['transform'] as Record<string, unknown>)['position']).toEqual({ x: 0, y: 0, z: 0 });
    // Cycle duration (30f @ 30fps = 1s) vs active layer window (90f = 3s); GE omitted `looping` defaults to `false`
    expect(geItem['duration']).toBe(1);
    expect(geOptions['looping']).toBeUndefined();
    expect(geOptions['startDelay']).toEqual([ValueType.RANDOM, [0.2, 0.5]]);
    expect(geOptions['start3DSize']).toBe(true);
    // rotationOverLifetime integrates angular velocity (deg/s) over 1.5s lifetime as cumulative angle (asRotation)
    expect(geRotation).toMatchObject({
      asRotation: true,
      separateAxes: true,
      x: [ValueType.LINE, [[0, 0], [1, -90]]],
      y: [ValueType.LINE, [[0, 0], [1, -45]]],
      z: [ValueType.LINE, [[0, 0], [1, 180]]],
    });
    // textureSheetAnimation.animationDuration matches 1.5s particle lifetime in seconds
    expect(geSheet['animationDuration']).toEqual([ValueType.CONSTANT, 1.5]);
    // options.startColor uses 0..1 float RGBA
    expect(geOptions['startColor']).toEqual([
      ValueType.GRADIENT_COLOR,
      [[0, 1, 0.5, 0, 1], [1, 0, 0.25, 1, 0.5]],
    ]);
    // Finite 2-cycle burst offset emits both cycle 0 and cycle 1 with Y/Z negated
    expect(geEmission['burstOffsets']).toHaveLength(2);
    // Sprite split converts top-left sourceRect (v=0.125, h=0.25) to bottom-left sy = 1 - 0.375 = 0.625, swapped w/h
    expect(geComp['splits']).toEqual([[0.25, 0.625, 0.25, 0.5, 1]]);
    expect(geRenderer).toMatchObject({
      renderMode: RenderMode.MESH,
      blending: BlendingMode.ADD,
      side: SideMode.FRONT,
      anchor: [-0.25, -0.25],
    });
    // Default IR gravityModifier = 1 must populate GE gravityOverLifetime = [CONSTANT, 1]
    expect(geMotion['gravityOverLifetime']).toEqual([ValueType.CONSTANT, 1]);
    expect((geMotion['gravity'] as number[])[1]).toBeCloseTo(-150 * ratio, 5);
    // colorOverLifetime & trail gradients use 0..255 byte RGBA in GE
    expect(geColor['color']).toEqual([
      ValueType.GRADIENT_COLOR,
      [[0, 255, 255, 255, 255], [1, 255, 0, 0, 0]],
    ]);
    expect(geTrails['colorOverTrail']).toEqual([
      ValueType.GRADIENT_COLOR,
      [[0, 255, 255, 0, 255], [1, 255, 0, 0, 0]],
    ]);

    // Full sidecar-free re-import into IR
    const reimported = convertGEToIR({ ...exported.scene }, { frameRate: 30 });

    assertIRScene(reimported.scene);
    expect(reimported.diagnostics.map(d => d.code).filter(
      code => code !== 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED' && code !== 'GE_PARTICLE_BOUNDS_DEFAULTED',
    )).toEqual([]);
    const layer = getIRSceneEntryComposition(reimported.scene).layers[0];

    if (layer.type !== 'particle') {
      throw new Error('Expected reimported particle layer.');
    }
    expect(layer.transform?.position).toEqual({ type: 'static', value: [200, 150, 0] });
    expect(layer.content.emission.bursts?.[0]?.probability).toBe(0.75);
    expect(layer.time).toEqual({ inFrame: 0, outFrame: 90 });
    expect(layer.content.duration).toBe(30);
    expect(layer.content.looping).toBe(false);
    expect(layer.content.startDelay).toEqual({ type: 'randomBetweenConstants', min: 6, max: 15 });
    expect(layer.content.startLifetime).toEqual({ type: 'constant', value: 45 });
    expect(layer.content.startRotation).toEqual({
      x: { type: 'constant', value: 30 },
      y: { type: 'constant', value: -15 },
      z: { type: 'randomBetweenConstants', min: -45, max: 45 },
    });
    expect(layer.content.startColor).toEqual({
      type: 'gradient',
      stops: [
        [0, 1, 0.5, 0, 1],
        [1, 0, 0.25, 1, 0.5],
      ],
    });
    expect(layer.content.renderer).toMatchObject({
      sourceRect: { u: 0.25, v: 0.125, width: 0.5, height: 0.25, rotated: true },
      renderMode: IRParticleRenderMode.Quad3D,
      blendMode: IRBlendMode.Add,
      pivot: [0.25, 0.75],
      side: IRParticleSideMode.Front,
    });
    expect(layer.content.velocityOverLifetime?.linear?.y).toEqual({
      type: 'randomBetweenConstants',
      min: expect.closeTo(-20, 2),
      max: expect.closeTo(60, 2),
    });
    expect(layer.content.velocityOverLifetime?.gravity?.[1]).toBeCloseTo(150, 2);
    expect(layer.content.rotationOverLifetime).toEqual({
      x: { type: 'constant', value: 60 },
      y: { type: 'constant', value: -30 },
      z: { type: 'constant', value: 120 },
    });
    expect(layer.content.colorOverLifetime?.color).toEqual([
      [0, 1, 1, 1, 1],
      [1, 1, 0, 0, 0],
    ]);
    expect(layer.content.textureSheetAnimation).toEqual({
      columns: 4,
      rows: 2,
      totalFrames: 6,
      cycles: 2,
    });
    expect(layer.content.trails).toMatchObject({
      lifetime: { type: 'constant', value: 15 },
      dieWithParticles: false,
      widthOverTrail: { type: 'constant', value: 8 },
      maxPoints: 48,
      blendMode: IRBlendMode.Lighten,
      sizeAffectsWidth: true,
      inheritParticleColor: true,
      opacityOverLifetime: {
        type: 'curve',
        keyframes: [{ progress: 0, value: 1 }, { progress: 1, value: 0.25 }],
      },
    });
    expect((layer.content.trails?.minVertexDistance ?? 0)).toBeCloseTo(4, 2);
  });

  it('quantizes randomBetweenColors startColor and round-trips static random flipbook tiles (cycles: 0)', () => {
    const irScene = buildParticleIRScene({
      maxParticles: 30,
      startLifetime: { type: 'constant', value: 30 },
      startColor: {
        type: 'randomBetweenColors',
        min: [1, 0, 0, 1],
        max: [0, 0, 1, 0.5],
      },
      emission: { rateOverTime: { type: 'constant', value: 12 } },
      textureSheetAnimation: {
        columns: 4,
        rows: 4,
        startFrame: { type: 'randomBetweenConstants', min: 0, max: 15 },
        cycles: 0,
      },
    });

    const exported = convertIRToGE(irScene);

    expect(exported.diagnostics).toContainEqual(expect.objectContaining({
      code: 'GE_PARTICLE_RANDOM_BETWEEN_COLORS_APPROXIMATED',
      action: 'approximated',
    }));
    const geComp = getParticleComponent(exported.scene as unknown as Record<string, unknown>);
    const startColor = (geComp['options'] as Record<string, unknown>)['startColor'] as [number, number[][]];
    const tsa = geComp['textureSheetAnimation'] as Record<string, unknown>;

    expect(startColor[0]).toBe(ValueType.COLORS);
    expect(startColor[1]).toHaveLength(8);
    expect(tsa).toMatchObject({ col: 4, row: 4, animate: false });

    const reimported = convertGEToIR({ ...exported.scene }, { frameRate: 30 });
    const layer = getIRSceneEntryComposition(reimported.scene).layers[0];

    if (layer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    expect(layer.content.startColor?.type).toBe('randomFromPalette');
    expect(layer.content.textureSheetAnimation).toEqual({
      columns: 4,
      rows: 4,
      startFrame: { type: 'randomBetweenConstants', min: 0, max: 15 },
      cycles: 0,
    });
  });

  it('reports GE-only features on import, preserves them via sidecar, and reconciles edits & canvas resize', () => {
    const geScene: Record<string, unknown> = {
      version: '3.6',
      type: 'ge',
      compositionId: 'comp',
      compositions: [{
        id: 'comp',
        name: 'GE Only Features',
        duration: 3,
        startTime: 0,
        endBehavior: 5,
        previewSize: [400, 300],
        components: [{ id: 'comp-c' }],
      }],
      items: [{
        id: 'p-item',
        name: 'Particle',
        type: ItemType.particle,
        duration: 1.5,
        delay: 0,
        visible: true,
        endBehavior: 5,
        components: [{ id: 'p-comp' }],
        transform: { position: { x: 0, y: 0, z: 0 } },
      }],
      components: [
        {
          id: 'comp-c',
          dataType: DataType.CompositionComponent,
          item: { id: 'comp' },
          items: [{ id: 'p-item' }],
          sceneBindings: [{ key: { id: 'p-track' }, value: { id: 'p-item' } }],
        },
        {
          id: 'p-comp',
          dataType: DataType.ParticleSystem,
          item: { id: 'p-item' },
          options: {
            maxCount: 60,
            looping: true,
            startLifetime: [ValueType.CONSTANT, 1.5],
            startSize: [ValueType.CONSTANT, 0.5],
            sizeAspect: [ValueType.CONSTANT, 2],
            particleFollowParent: true,
          },
          emission: {
            rateOverTime: [ValueType.CONSTANT, 20],
            bursts: [{ time: 0.2, count: 10, cycles: 2, interval: 0.5 }],
            burstOffsets: [
              { index: 0, x: 1, y: 0, z: 0 },
              { index: 0, x: 2, y: 0, z: 0 },
            ],
          },
          shape: {
            type: ParticleEmitterShapeType.SPHERE,
            radius: 1,
            arc: 360,
            turbulenceX: [ValueType.RANDOM, [-20, 20]],
          },
          renderer: {
            renderMode: RenderMode.BILLBOARD,
            texture: { id: 'tex-0' },
            particleOrigin: ParticleOrigin.PARTICLE_ORIGIN_CENTER_BOTTOM,
            occlusion: true,
          },
          splits: [[0, 0.5, 0.5, 0.5, 0]],
          positionOverLifetime: {
            startSpeed: [ValueType.CONSTANT, 1],
            asMovement: true,
            linearX: [ValueType.LINE, [[0, 0], [1, 2]]],
            asRotation: true,
            orbitalZ: [ValueType.LINE, [[0, 0], [1, 180]]],
            forceTarget: true,
            target: [1, 2, 3],
            forceCurve: [ValueType.LINE, [[0, 0], [1, 1]]],
          },
          rotationOverLifetime: {
            asRotation: true,
            z: [ValueType.LINE, [[0, 0], [1, 90]]],
          },
          interaction: {
            behavior: ParticleInteractionBehavior.removeParticle,
            radius: 0.8,
          },
        },
      ],
      images: [
        { url: 'https://example.com/numeric-ref.png' },
        { id: 'replacement-img', url: 'https://example.com/new.png' },
      ],
      textures: [{
        id: 'tex-0',
        dataType: DataType.Texture,
        source: 0,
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
          id: 'p-track',
          dataType: DataType.ObjectBindingTrack,
          children: [{ id: 'p-act' }],
        },
        {
          id: 'p-act',
          dataType: DataType.ActivationTrack,
          clips: [{ start: 0, duration: 3, endBehavior: 5 }],
        },
      ],
    };

    const imported = convertGEToIR(geScene, { frameRate: 30 });

    assertIRScene(imported.scene);
    const diagnosticCodes = imported.diagnostics.map(entry => entry.code);

    expect(diagnosticCodes).toEqual(expect.arrayContaining([
      'GE_PARTICLE_FOLLOW_PARENT_UNSUPPORTED',
      'GE_PARTICLE_BURST_CYCLE_OFFSETS_APPROXIMATED',
      'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
      'GE_PARTICLE_FORCE_TARGET_UNSUPPORTED',
      'GE_PARTICLE_LINEAR_MOVEMENT_UNSUPPORTED',
      'GE_PARTICLE_ORBITAL_ROTATION_UNSUPPORTED',
      'GE_PARTICLE_INTERACTION_UNSUPPORTED',
    ]));

    const importedLayer = getIRSceneEntryComposition(imported.scene).layers[0];

    if (importedLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    // Numeric texture.source = 0 resolved to image asset, particleOrigin CENTER_BOTTOM -> pivot [0.5, 1]
    expect(importedLayer.content.renderer?.assetId).toBe('image-index-0');
    expect(importedLayer.content.renderer?.pivot).toEqual([0.5, 1]);
    expect(importedLayer.content.duration).toBe(45);
    // Cumulative 90 deg over 1.5s lifetime imports as 60 deg/s angular velocity
    expect(importedLayer.content.rotationOverLifetime).toEqual({ type: 'constant', value: 60 });

    // Unedited export with preservedData keeps GE-only fields & single-axis turbulence intact,
    // while upgrading legacy numeric `texture.source: 0` to a valid GE 3.10 DataPath
    const uneditedExport = convertIRToGE(imported.scene, { preservedData: imported.preservedData });
    const uneditedGEScene = uneditedExport.scene as unknown as Record<string, unknown>;
    const uneditedComp = getParticleComponent(uneditedGEScene);
    const uneditedRenderer = uneditedComp['renderer'] as Record<string, unknown>;
    const uneditedTexId = (uneditedRenderer['texture'] as { id: string }).id;
    const uneditedTex = (uneditedGEScene['textures'] as Array<Record<string, unknown>>).find(
      tex => tex['id'] === uneditedTexId,
    );

    expect(typeof uneditedTex?.['source']).toBe('object');
    expect((uneditedComp['shape'] as Record<string, unknown>)['turbulenceX']).toEqual([ValueType.RANDOM, [-20, 20]]);
    expect((uneditedComp['shape'] as Record<string, unknown>)['turbulenceY']).toBeUndefined();
    expect((uneditedComp['shape'] as Record<string, unknown>)['turbulenceZ']).toBeUndefined();

    expect((uneditedComp['options'] as Record<string, unknown>)['particleFollowParent']).toBe(true);
    expect((uneditedComp['renderer'] as Record<string, unknown>)['occlusion']).toBe(true);
    expect((uneditedComp['positionOverLifetime'] as Record<string, unknown>)['forceTarget']).toBe(true);
    expect((uneditedComp['positionOverLifetime'] as Record<string, unknown>)['asMovement']).toBe(true);
    expect((uneditedComp['emission'] as Record<string, unknown>)['burstOffsets']).toEqual([
      { index: 0, x: 1, y: 0, z: 0 },
      { index: 0, x: 2, y: 0, z: 0 },
    ]);

    // Edit IR fields + resize canvas width from 400 -> 800 (ratio halves) and reconcile preservedData
    const editedScene = structuredClone(imported.scene);
    const editedComp = getIRSceneEntryComposition(editedScene);
    const editedLayer = editedComp.layers[0];

    if (editedLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    editedComp.width = 800;
    editedScene.assets.push({
      id: 'new-spark',
      type: 'image',
      source: { kind: 'url', url: 'https://example.com/replaced.png' },
    });
    editedLayer.content.duration = 60;
    editedLayer.content.startSize = { type: 'constant', value: 30 };
    editedLayer.content.renderer = {
      ...editedLayer.content.renderer,
      assetId: 'new-spark',
      sourceRect: undefined,
    };
    editedLayer.content.velocityOverLifetime = {
      ...editedLayer.content.velocityOverLifetime,
      linear: { x: { type: 'constant', value: 50 } },
    };
    editedLayer.content.rotationOverLifetime = { type: 'constant', value: 45 };

    const changedFields: string[] = [];
    const reconciled = updateGEToIRPreservedData(
      imported.scene,
      editedScene,
      imported.preservedData,
      { onChange: change => changedFields.push(change.field) },
    );

    expect(changedFields).toEqual(expect.arrayContaining([
      'itemTiming',
      'particleContent.options.sizeAspect',
      'particleContent.renderer.texture',
      'particleContent.splits',
      'particleContent.positionOverLifetime.asMovement',
      'particleContent.rotationOverLifetime',
    ]));

    const editedExport = convertIRToGE(editedScene, { preservedData: reconciled });
    const editedGEScene = editedExport.scene as unknown as Record<string, unknown>;
    const editedGEItem = getParticleItem(editedGEScene);
    const editedGEComp = getParticleComponent(editedGEScene);
    const editedOptions = editedGEComp['options'] as Record<string, unknown>;
    const editedMotion = editedGEComp['positionOverLifetime'] as Record<string, unknown>;
    const editedInteraction = editedGEComp['interaction'] as Record<string, unknown>;

    expect(editedGEItem['duration']).toBe(2);
    expect(editedOptions['sizeAspect']).toBeUndefined();
    expect(editedGEComp['splits']).toBeUndefined();
    expect(editedMotion['asMovement']).toBeUndefined();
    // Width doubled (400 -> 800), so ratio halved: preserved forceTarget target & interaction radius scaled by 0.5
    expect(editedMotion['target']).toEqual([0.5, 1, 1.5]);
    expect(editedInteraction['radius']).toBeCloseTo(0.4, 5);
  });

  it('emits structured export diagnostics for IR-only particle features not natively supported by GE', () => {
    const irScene = buildParticleIRScene(
      {
        maxParticles: 40,
        randomSeed: 12345,
        startLifetime: { type: 'constant', value: 30 },
        startSize: {
          x: { type: 'constant', value: 10 },
          y: { type: 'constant', value: 10 },
          z: { type: 'constant', value: 20 },
        },
        emission: {
          rateOverTime: { type: 'constant', value: 5 },
          rateOverDistance: { type: 'constant', value: 2 },
          bursts: [{
            frameOffset: 0,
            count: 10,
            cycleCount: 1,
            repeatIntervalFrames: 0,
            probability: 0.5,
          }],
        },
        shape: {
          type: IRParticleShapeType.Cone,
          angle: 20,
          radius: 30,
          length: 100,
          emitFrom: IRParticleConeEmitFrom.Volume,
          offset: [10, 20, 0],
        },
        velocityOverLifetime: {
          orbital: {
            z: { type: 'constant', value: 45 },
            radial: { type: 'constant', value: 25 },
          },
        },
        sizeOverLifetime: {
          x: { type: 'constant', value: 1 },
          y: { type: 'constant', value: 1 },
          z: { type: 'constant', value: 2 },
        },
        textureSheetAnimation: {
          columns: 2,
          rows: 2,
          frameOverLifetime: {
            type: 'curve',
            keyframes: [{ progress: 0, value: 0 }, { progress: 0.5, value: 1 }, { progress: 1, value: 0.25 }],
          },
        },
        trails: {
          lifetime: { type: 'constant', value: 15 },
          widthOverTrail: { type: 'constant', value: 4 },
          blendMode: IRBlendMode.Screen,
        },
      },
    );

    assertIRScene(irScene);
    const exported = convertIRToGE(irScene);
    const codes = exported.diagnostics.map(entry => entry.code);

    expect(codes).toEqual(expect.arrayContaining([
      'GE_PARTICLE_RANDOM_SEED_UNSUPPORTED',
      'GE_PARTICLE_RATE_OVER_DISTANCE_UNSUPPORTED',
      'GE_PARTICLE_3D_SIZE_Z_UNSUPPORTED',
      'GE_PARTICLE_SHAPE_OFFSET_UNSUPPORTED',
      'GE_PARTICLE_CONE_VOLUME_APPROXIMATED',
      'GE_PARTICLE_ORBITAL_RADIAL_UNSUPPORTED',
      'GE_PARTICLE_TEXTURE_SHEET_APPROXIMATED',
      'GE_PARTICLE_BLEND_MODE_UNSUPPORTED',
    ]));
  });

  it('verifies effects-core runtime compatibility and covers edge-case regressions', () => {
    // 1. Exact 3D particle Euler decomposition: C * R_GE_Particle(gx, gy, gz) * C === R_IR(rx, ry, rz)
    const { Euler, Matrix3, Matrix4, Vector3 } = math;
    const rx = 25;
    const ry = -35;
    const rz = 50;
    const [gx, gy, gz] = convertIRParticleEulerToGE(rx, ry, rz);
    const recoveredIR = convertGEParticleEulerToIR(gx, gy, gz);

    expect(recoveredIR[0]).toBeCloseTo(rx, 4);
    expect(recoveredIR[1]).toBeCloseTo(ry, 4);
    expect(recoveredIR[2]).toBeCloseTo(rz, 4);

    const d2r = Math.PI / 180;
    const geParticleMat3 = new Matrix3()
      .set(Math.cos(gz * d2r), -Math.sin(gz * d2r), 0, Math.sin(gz * d2r), Math.cos(gz * d2r), 0, 0, 0, 1)
      .multiply(new Matrix3().set(
        Math.cos(gy * d2r), 0, Math.sin(gy * d2r), 0, 1, 0, -Math.sin(gy * d2r), 0, Math.cos(gy * d2r),
      ))
      .multiply(new Matrix3().set(
        1, 0, 0, 0, Math.cos(gx * d2r), -Math.sin(gx * d2r), 0, Math.sin(gx * d2r), Math.cos(gx * d2r),
      ));
    const geTurbulenceMat4 = new Matrix4().setFromEuler(
      new Euler().setFromVector3(new Vector3(gx, gy, gz).negate()),
    );
    const vIR: [number, number, number] = [13, -19, 29];
    const vGE = new Vector3(vIR[0], -vIR[1], -vIR[2]);
    const rotByTurb = geTurbulenceMat4.transformPoint(vGE, new Vector3());
    const cx = Math.cos(rx * d2r);
    const sx = Math.sin(rx * d2r);
    const cy = Math.cos(ry * d2r);
    const sy = Math.sin(ry * d2r);
    const cz = Math.cos(rz * d2r);
    const sz = Math.sin(rz * d2r);
    // Expected R_IR(rx, ry, rz) * vIR
    const z1x = cz * vIR[0] - sz * vIR[1];
    const z1y = sz * vIR[0] + cz * vIR[1];
    const y1x = cy * z1x + sy * vIR[2];
    const y1z = -sy * z1x + cy * vIR[2];
    const irOut: [number, number, number] = [y1x, cx * z1y - sx * y1z, sx * z1y + cx * y1z];

    expect(geParticleMat3.elements[0]).toBeCloseTo(geTurbulenceMat4.elements[0], 5);
    expect(rotByTurb.x).toBeCloseTo(irOut[0], 4);
    expect(-rotByTurb.y).toBeCloseTo(irOut[1], 4);
    expect(-rotByTurb.z).toBeCloseTo(irOut[2], 4);

    // 2. FixedNumberExpression enforcement on speedModifier / gravityModifier + off-center orbital center
    const offCenterScene = buildParticleIRScene({
      maxParticles: 25,
      startLifetime: { type: 'constant', value: 30 },
      emission: { rateOverTime: { type: 'constant', value: 10 } },
      velocityOverLifetime: {
        orbital: { z: { type: 'constant', value: 90 } },
        speedModifier: { type: 'randomBetweenConstants', min: 0.5, max: 1.5 },
        gravity: [0, 100, 0],
        gravityModifier: { type: 'randomBetweenConstants', min: 1, max: 3 },
      },
    });
    const offCenterLayer = getIRSceneEntryComposition(offCenterScene).layers[0];

    offCenterLayer.transform = {
      position: { type: 'static', value: [100, 50, 0] },
    };
    const offCenterExport = convertIRToGE(offCenterScene);
    const offCenterGE = getParticleComponent(offCenterExport.scene as unknown as Record<string, unknown>);
    const offCenterMotion = offCenterGE['positionOverLifetime'] as Record<string, unknown>;

    // Random modifiers become FixedNumberExpression constants so `getIntegrateByTime` never throws
    expect(offCenterMotion['speedOverLifetime']).toEqual([ValueType.CONSTANT, 1]);
    expect(offCenterMotion['gravityOverLifetime']).toEqual([ValueType.CONSTANT, 2]);
    expect(() => createValueGetter(offCenterMotion['gravityOverLifetime']).getIntegrateByTime(0, 1)).not.toThrow();
    expect(() => createShape(offCenterGE['shape'] as Parameters<typeof createShape>[0])).not.toThrow();
    // Off-center emitter `(100, 50)` translates local orbital center `[0, 0, 0]` to emitter's GE world position
    const offCenterItemPos = (getParticleItem(offCenterExport.scene as unknown as Record<string, unknown>)[
      'transform'
    ] as Record<string, Record<string, number>>)['position'];

    expect((offCenterMotion['orbCenter'] as number[])[0]).toBeCloseTo(offCenterItemPos['x'], 5);
    expect((offCenterMotion['orbCenter'] as number[])[1]).toBeCloseTo(offCenterItemPos['y'], 5);

    // 3. Static scale on GE particle round-trips without position drift, omitted shape ignores startSpeed,
    //    separateAxes omitted Y defaults to 0, byte-scale [1, 0, 0, 255] normalizes to 1/255,
    //    and clearing startColor never deletes options.startColor.
    const edgeGEScene: Record<string, unknown> = {
      version: '3.10',
      type: 'ge',
      compositionId: 'c',
      compositions: [{
        id: 'c',
        name: 'Edge Cases',
        duration: 2,
        startTime: 0,
        endBehavior: 5,
        previewSize: [400, 300],
        children: [{ id: 'pi' }],
        components: [{ id: 'cc' }],
      }],
      items: [{
        id: 'pi',
        name: 'P',
        type: ItemType.particle,
        duration: 2,
        delay: 0,
        visible: true,
        endBehavior: 5,
        components: [{ id: 'pc' }],
        transform: {
          position: { x: 1.2, y: -0.8, z: 0 },
          scale: { x: 2, y: 3, z: 1 },
        },
      }],
      components: [
        {
          id: 'cc',
          dataType: DataType.CompositionComponent,
          item: { id: 'c' },
          items: [{ id: 'pi' }],
          sceneBindings: [],
        },
        {
          id: 'pc',
          dataType: DataType.ParticleSystem,
          item: { id: 'pi' },
          options: {
            maxCount: 20,
            startLifetime: [ValueType.CONSTANT, 2],
            startColor: [1, 0, 0, 255],
            startDelay: [ValueType.LINE, [[0, 0.2], [1, 0.8]]],
            startSize: [ValueType.CONSTANT, 0.5],
            sizeAspect: [ValueType.RANDOM, [1, 3]],
          },
          emission: {
            rateOverTime: [ValueType.CONSTANT, 5],
            bursts: [{ time: 0.2, count: [ValueType.CONSTANT, 8], cycles: 1, interval: 0, probability: 0.4 }],
            burstOffsets: [{ index: 0, x: 0.5, y: 0, z: 0 }],
          },
          positionOverLifetime: {
            startSpeed: [ValueType.CONSTANT, 4],
            linearX: [ValueType.RANDOM, [2, 1]],
            linearY: [ValueType.RANDOM, [3, 1]],
          },
          sizeOverLifetime: {
            separateAxes: true,
            x: [ValueType.CONSTANT, 2],
          },
          textureSheetAnimation: {
            row: 2,
            col: 2,
            animate: true,
            animationDuration: [ValueType.CONSTANT, 2],
          },
          renderer: {},
        },
      ],
      images: [],
      textures: [],
      fonts: [],
      plugins: [],
      geometries: [],
      materials: [],
      shaders: [],
      bins: [],
      animations: [],
      miscs: [],
    };

    const importedEdge = convertGEToIR(edgeGEScene, { frameRate: 30 });

    assertIRScene(importedEdge.scene);
    // animationDuration === 2s === startLifetime produces NO false textureSheetAnimation warning
    expect(importedEdge.diagnostics.some(d => d.code === 'GE_PARTICLE_TEXTURE_SHEET_APPROXIMATED')).toBe(false);
    const pLayer = getIRSceneEntryComposition(importedEdge.scene).layers[0];

    if (pLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    // Omitted shape => ShapeNone => startSpeed ignored on import
    expect(pLayer.content.startSpeed).toBeUndefined();
    // separateAxes omitted Y defaults to 0 in effects-core
    expect(pLayer.content.sizeOverLifetime).toEqual({
      x: { type: 'constant', value: 2 },
      y: { type: 'constant', value: 0 },
    });
    // [1, 0, 0, 255] recognized as byte RGBA [1/255, 0, 0, 1]
    expect(pLayer.content.startColor).toEqual({
      type: 'constant',
      color: [expect.closeTo(1 / 255, 5), 0, 0, 1],
    });
    expect(pLayer.content.emission.bursts?.[0]?.count).toBe(8);
    expect(pLayer.content.emission.bursts?.[0]?.probability).toBe(0.4);

    // Unedited export preserves curve startDelay, random sizeAspect, and exact scaled emitter position
    const roundTrippedEdge = convertIRToGE(importedEdge.scene, { preservedData: importedEdge.preservedData });
    const rtItem = getParticleItem(roundTrippedEdge.scene as unknown as Record<string, unknown>);
    const rtComp = getParticleComponent(roundTrippedEdge.scene as unknown as Record<string, unknown>);
    const rtOptions = rtComp['options'] as Record<string, unknown>;
    const rtPos = (rtItem['transform'] as Record<string, Record<string, number>>)['position'];

    expect(rtPos['x']).toBeCloseTo(1.2, 5);
    expect(rtPos['y']).toBeCloseTo(-0.8, 5);
    expect(rtOptions['startDelay']).toEqual([ValueType.LINE, [[0, 0.2], [1, 0.8]]]);
    expect(rtOptions['sizeAspect']).toEqual([ValueType.RANDOM, [1, 3]]);

    // Clearing startColor, adding startSpeed, editing single-axis linear.x, and expanding burst cycles 1 -> 3
    const mutatedEdge = structuredClone(importedEdge.scene);
    const mutatedLayer = getIRSceneEntryComposition(mutatedEdge).layers[0];

    if (mutatedLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    delete mutatedLayer.content.startColor;
    mutatedLayer.transform = { ...mutatedLayer.transform, opacity: { type: 'static', value: 0.5 } };
    mutatedLayer.content.startSpeed = { type: 'constant', value: 80 };
    if (mutatedLayer.content.velocityOverLifetime?.linear != null) {
      mutatedLayer.content.velocityOverLifetime.linear.x = { type: 'constant', value: 25 };
    }
    if (mutatedLayer.content.emission.bursts?.[0] != null) {
      mutatedLayer.content.emission.bursts[0].cycleCount = 3;
      mutatedLayer.content.emission.bursts[0].repeatIntervalFrames = 6;
    }

    const reconciledEdge = updateGEToIRPreservedData(importedEdge.scene, mutatedEdge, importedEdge.preservedData);
    const exportedMutated = convertIRToGE(mutatedEdge, { preservedData: reconciledEdge });
    const mutComp = getParticleComponent(exportedMutated.scene as unknown as Record<string, unknown>);
    const mutOptions = mutComp['options'] as Record<string, unknown>;
    const mutShape = mutComp['shape'] as Record<string, unknown>;
    const mutMotion = mutComp['positionOverLifetime'] as Record<string, unknown>;
    const mutEmission = mutComp['emission'] as Record<string, unknown>;

    // startColor is never deleted (white * 0.5 opacity = [1, 1, 1, 0.5]) and createValueGetter returns valid array
    expect(mutOptions['startColor']).toEqual([ValueType.RGBA_COLOR, [1, 1, 1, 0.5]]);
    expect(Array.isArray(createValueGetter(mutOptions['startColor']).getValue(0))).toBe(true);
    // Adding startSpeed upgrades preserved NONE/omitted shape to EDGE (width: 1e-6)
    expect(mutShape['type']).toBe(ParticleEmitterShapeType.EDGE);
    // Unedited linearY retains its reversed random endpoints [3, 1] while linearX was updated
    expect(mutMotion['linearY']).toEqual([ValueType.RANDOM, [3, 1]]);
    // Expanding cycleCount 1 -> 3 generates 3 burstOffsets entries
    expect(mutEmission['burstOffsets']).toHaveLength(3);
  });

  it('integrates hold rotation curves accurately and invalidates lifetime-coupled sheet/rotation state', () => {
    // 1. hold: true keyframe segment [0, 0.5) at 90 deg/s then 0 deg/s over 1s lifetime => exact 45 deg total
    const holdScene = buildParticleIRScene({
      maxParticles: 20,
      startLifetime: { type: 'constant', value: 30 },
      emission: { rateOverTime: { type: 'constant', value: 10 } },
      rotationOverLifetime: {
        type: 'curve',
        keyframes: [
          { progress: 0, value: 90, hold: true },
          { progress: 0.5, value: 0 },
          { progress: 1, value: 0 },
        ],
      },
    });
    const exportedHold = convertIRToGE(holdScene);
    const holdRot = getParticleComponent(
      exportedHold.scene as unknown as Record<string, unknown>,
    )['rotationOverLifetime'] as Record<string, unknown>;

    expect(holdRot['z']).toEqual([ValueType.LINE, [[0, 0], [0.5, 45], [1, 45]]]);

    // 2. Split-null-visual particle merge handles negative child item display sizes safely
    const pivotedIR = buildParticleIRScene({
      maxParticles: 20,
      startLifetime: { type: 'constant', value: 30 },
      emission: { rateOverTime: { type: 'constant', value: 10 } },
    });
    const pivotedLayer = getIRSceneEntryComposition(pivotedIR).layers[0];

    pivotedLayer.transform = {
      position: { type: 'static', value: [200, 150, 0] },
      anchor: { type: 'static', value: [40, -20, 0] },
      rotation: { z: { type: 'static', value: 30 } },
    };
    const pivotedGE = convertIRToGE(pivotedIR).scene as unknown as Record<string, unknown>;
    const pivotedChildItem = getParticleItem(pivotedGE);

    (pivotedChildItem['transform'] as Record<string, unknown>)['size'] = { x: -4, y: -3 };
    const reimportedPivoted = convertGEToIR(pivotedGE, { frameRate: 30 });

    assertIRScene(reimportedPivoted.scene);
    const mergedPivotedLayers = getIRSceneEntryComposition(reimportedPivoted.scene).layers;

    expect(mergedPivotedLayers).toHaveLength(1);
    expect(mergedPivotedLayers[0].type).toBe('particle');
    expect(mergedPivotedLayers[0].localBounds?.width).toBeGreaterThan(0);
    expect(mergedPivotedLayers[0].localBounds?.height).toBeGreaterThan(0);

    // 3. Non-Point shape with constant turbulenceX, multi-segment cumulative rotation starting at 0,
    //    and textureSheetAnimation coupled to startLifetime
    const geScene = {
      version: '3.10',
      type: 'mars',
      compositionId: 'comp-1',
      requires: [],
      plugins: [],
      images: [],
      textures: [],
      spines: [],
      fonts: [],
      shapes: [],
      bins: [],
      materials: [],
      shaders: [],
      geometries: [],
      animations: [],
      miscs: [],
      compositions: [{
        id: 'comp-1',
        name: 'Comp',
        duration: 3,
        endBehavior: 0,
        camera: { fov: 60, far: 40, near: 0.1, clipMode: 1, position: [0, 0, 8], rotation: [0, 0, 0] },
        items: [{ id: 'pi' }],
        children: [{ id: 'pi' }],
        previewSize: [400, 300],
      }],
      items: [{
        id: 'pi',
        name: 'Emitter',
        type: ItemType.particle,
        duration: 3,
        delay: 0,
        endBehavior: 0,
        content: {},
        components: [{ id: 'pc' }],
        transform: {
          position: { x: 0, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      }],
      components: [{
        id: 'pc',
        item: { id: 'pi' },
        dataType: DataType.ParticleSystem,
        options: {
          maxCount: 30,
          startLifetime: [ValueType.CONSTANT, 2],
          startSize: [ValueType.CONSTANT, 0.5],
          startColor: [ValueType.RGBA_COLOR, [1, 1, 1, 1]],
        },
        emission: { rateOverTime: [ValueType.CONSTANT, 10] },
        shape: {
          type: ParticleEmitterShapeType.SPHERE,
          radius: 1,
          arc: 360,
          turbulenceX: [ValueType.CONSTANT, 30],
        },
        rotationOverLifetime: {
          asRotation: true,
          z: [ValueType.LINE, [[0, 0], [0.5, 180], [1, 180]]],
        },
        textureSheetAnimation: {
          row: 2,
          col: 2,
          animate: true,
          cycles: [ValueType.CONSTANT, 1],
          animationDuration: [ValueType.CONSTANT, 2],
        },
      }],
    };

    const imported = convertGEToIR(geScene, { frameRate: 30 });

    assertIRScene(imported.scene);
    // Multi-segment cumulative rotation starting at 0 deg reports approximation diagnostic
    expect(imported.diagnostics.some(d => d.code === 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED')).toBe(true);

    // Unedited export with preservedData must NOT emit false GE_PARTICLE_SHAPE_ROTATION_APPROXIMATED
    const uneditedExport = convertIRToGE(imported.scene, { preservedData: imported.preservedData });

    expect(uneditedExport.diagnostics.some(d => d.code === 'GE_PARTICLE_SHAPE_ROTATION_APPROXIMATED')).toBe(false);

    // Editing startLifetime (60f / 2s -> 120f / 4s) updates textureSheetAnimation.animationDuration to 4s
    const mutated = structuredClone(imported.scene);
    const mutParticle = getIRSceneEntryComposition(mutated).layers[0];

    if (mutParticle.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    mutParticle.content.startLifetime = { type: 'constant', value: 120 };

    // Both direct export with old sidecar and reconciled sidecar export must emit 4s animationDuration
    const directExport = convertIRToGE(mutated, { preservedData: imported.preservedData });
    const directSheet = getParticleComponent(
      directExport.scene as unknown as Record<string, unknown>,
    )['textureSheetAnimation'] as Record<string, unknown>;

    expect(directSheet['animationDuration']).toEqual([ValueType.CONSTANT, 4]);

    const invalidatedFields: string[] = [];
    const reconciled = updateGEToIRPreservedData(imported.scene, mutated, imported.preservedData, {
      onChange: change => invalidatedFields.push(change.field),
    });

    expect(invalidatedFields).toContain('particleContent.textureSheetAnimation');
    expect(invalidatedFields).toContain('particleContent.rotationOverLifetime');

    const reconciledExport = convertIRToGE(mutated, { preservedData: reconciled });
    const reconciledSheet = getParticleComponent(
      reconciledExport.scene as unknown as Record<string, unknown>,
    )['textureSheetAnimation'] as Record<string, unknown>;

    expect(reconciledSheet['animationDuration']).toEqual([ValueType.CONSTANT, 4]);
  });
});
