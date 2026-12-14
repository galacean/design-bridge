import { describe, expect, it } from 'vitest';
import { ANIMATION_IR_SCHEMA_VERSION, IREndBehavior, type IRScene } from '@galacean/animation-ir';
import { DataType, ParticleEmitterShapeType, RenderMode, ValueType } from '@galacean/effects-specification';
import { convertGEToIR, convertIRToGE, type GEToIRPreservedData, updateGEToIRPreservedData } from '../src';
import { compositionHas3DContent } from '../src/common/spatial-analysis';
import { GE_PRESERVED_DATA_VERSION } from '../src/preserved-data';

function createScene(): IRScene {
  return {
    format: 'animation-ir',
    schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
    entryCompositionId: 'root',
    compositions: [{
      id: 'root',
      width: 100,
      height: 100,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Freeze,
      layers: [{
        id: 'image-layer',
        type: 'image',
        time: { inFrame: 0, outFrame: 30 },
        visible: true,
        localBounds: { x: 0, y: 0, width: 10, height: 10 },
        transform: {
          rotation: { z: { type: 'static', value: 0 } },
          opacity: { type: 'static', value: 1 },
        },
        content: { assetId: 'image-asset' },
      }, {
        id: 'deleted-layer',
        type: 'null',
        time: { inFrame: 0, outFrame: 30 },
        visible: true,
      }],
    }],
    assets: [{
      id: 'image-asset',
      type: 'image',
      source: { kind: 'url', url: 'https://example.com/image.png' },
    }],
  };
}

function createPreservedData(): GEToIRPreservedData {
  return {
    version: GE_PRESERVED_DATA_VERSION,
    sourceScene: { version: '3.0' },
    particleSourceData: { particleEffectGroups: [], layers: [] },
    compositionBindings: {
      root: {
        sourceCompositionId: 'source-root',
        sourceItemOrder: ['source-image', 'source-null'],
        layerDataById: {
          'image-layer': {
            rotationOverLifetime: { z: [] },
            colorOverLifetime: { opacity: [] },
            spriteSplits: [[0, 0, 1, 1, 0]],
            textureSheetAnimation: { row: 1, col: 1, animate: false },
            sourceHierarchy: 'single-item',
            sourceItemIds: ['source-image'],
          },
          'deleted-layer': { sourceItemIds: ['source-null'] },
        },
      },
    },
  };
}

function addParticleSourceData(scene: IRScene, preservedData: GEToIRPreservedData): void {
  scene.compositions[0].layers.push({
    id: 'particle-layer',
    type: 'particle',
    time: { inFrame: 0, outFrame: 30 },
    visible: true,
    localBounds: { x: 0, y: 0, width: 100, height: 100 },
    content: {
      maxParticles: 10,
      startLifetime: { type: 'constant', value: 30 },
      emission: { rateOverTime: { type: 'constant', value: 5 } },
    },
  });
  preservedData.compositionBindings['root'].sourceItemOrder.push('source-particle');
  preservedData.compositionBindings['root'].layerDataById['particle-layer'] = {
    sourceItemIds: ['source-particle'],
    sourceComponentId: 'source-particle-component',
    particleContent: { shape: { type: 0 } },
  };
  preservedData.particleSourceData = {
    particleEffectGroups: [{
      id: 'source-root',
      irCompositionId: 'root',
      sourcePreviewSize: [100, 100],
      authoringBounds: [0, 0, 100, 100],
    }],
    layers: [{
      effectGroupId: 'source-root',
      irCompositionId: 'root',
      irLayerId: 'particle-layer',
      sourceOrder: 2,
    }],
  };
}

describe('updateGEToIRPreservedData', () => {
  it('invalidates preserved mask references when an authored stack entry changes', () => {
    const baseline = createScene();

    baseline.compositions[0].layers[0].masks = [{
      mode: 'add',
      path: {
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
        inTangents: Array.from({ length: 3 }, () => ({ x: 0, y: 0 })),
        outTangents: Array.from({ length: 3 }, () => ({ x: 0, y: 0 })),
        closed: true,
      },
    }];
    const edited = structuredClone(baseline);
    const preserved = createPreservedData();
    const sourceData = preserved.compositionBindings['root'].layerDataById['image-layer'];

    sourceData.mask = { references: [{ mask: { id: 'mask-source' } }] };
    expect(updateGEToIRPreservedData(baseline, edited, preserved)
      .compositionBindings['root'].layerDataById['image-layer'].mask).toEqual(sourceData.mask);
    edited.compositions[0].layers[0].masks![0].inverted = true;
    const updated = updateGEToIRPreservedData(baseline, edited, preserved);

    expect(updated.compositionBindings['root'].layerDataById['image-layer'].mask).toBeUndefined();
    expect(sourceData.mask).toEqual({ references: [{ mask: { id: 'mask-source' } }] });
  });

  it('moves source item groups with edited IR order while retaining their internal order and unowned slots', () => {
    const baseline = createScene();
    const edited = structuredClone(baseline);
    const preserved = createPreservedData();
    const binding = preserved.compositionBindings['root'];

    binding.layerDataById['image-layer'].sourceItemIds = ['source-image', 'image-helper'];
    binding.sourceItemOrder = ['source-image', 'unowned', 'image-helper', 'source-null'];
    edited.compositions[0].layers.reverse();
    const result = updateGEToIRPreservedData(baseline, edited, preserved);

    expect(result.compositionBindings['root'].sourceItemOrder).toEqual([
      'source-null', 'unowned', 'source-image', 'image-helper',
    ]);
    expect(binding.sourceItemOrder).toEqual(['source-image', 'unowned', 'image-helper', 'source-null']);
  });

  it('invalidates GE-owned values that would shadow normalized IR edits', () => {
    const baselineScene = createScene();
    const updatedScene = structuredClone(baselineScene);
    const updatedLayer = updatedScene.compositions[0].layers[0];
    const invalidations: string[] = [];

    if (updatedLayer.type !== 'image') {
      throw new Error('expected image Layer');
    }

    updatedLayer.transform = {
      ...updatedLayer.transform,
      rotation: { z: { type: 'static', value: 45 } },
      opacity: { type: 'static', value: 0.5 },
    };
    updatedScene.assets[0] = {
      ...updatedScene.assets[0],
      source: { kind: 'url', url: 'https://example.com/edited.png' },
    };

    const originalPreservedData = createPreservedData();
    const updatedPreservedData = updateGEToIRPreservedData(baselineScene, updatedScene, originalPreservedData, {
      onChange: change => invalidations.push(change.field),
    });
    const updatedLayerData = updatedPreservedData.compositionBindings['root'].layerDataById['image-layer'];

    expect(updatedLayerData).toEqual({ sourceItemIds: ['source-image'] });
    expect(invalidations).toEqual([
      'rotationOverLifetime',
      'sourceHierarchy',
      'colorOverLifetime',
      'spriteSplits',
      'textureSheetAnimation',
    ]);
    expect(originalPreservedData.compositionBindings['root'].layerDataById['image-layer']).toHaveProperty(
      'rotationOverLifetime',
    );
  });

  it('removes bindings for deleted IR Layers and Compositions', () => {
    const baselineScene = createScene();

    baselineScene.compositions.push({
      id: 'deleted-composition',
      width: 10,
      height: 10,
      frameRate: 30,
      inPoint: 0,
      outPoint: 1,
      endBehavior: IREndBehavior.Freeze,
      layers: [],
    });
    const preservedData = createPreservedData();

    preservedData.compositionBindings['deleted-composition'] = {
      sourceCompositionId: 'source-deleted-composition',
      sourceItemOrder: [],
      layerDataById: {},
    };

    const updatedScene = structuredClone(baselineScene);

    updatedScene.compositions = [updatedScene.compositions[0]];
    updatedScene.compositions[0].layers = updatedScene.compositions[0].layers.filter(
      layer => layer.id !== 'deleted-layer',
    );

    const updatedPreservedData = updateGEToIRPreservedData(baselineScene, updatedScene, preservedData);

    expect(updatedPreservedData.compositionBindings['deleted-composition']).toBeUndefined();
    expect(updatedPreservedData.compositionBindings['root'].layerDataById['deleted-layer']).toBeUndefined();
    expect(preservedData.compositionBindings['deleted-composition']).toBeDefined();
  });

  it('removes particle projection source data when its IR Particle Layer is deleted', () => {
    const baselineScene = createScene();
    const preservedData = createPreservedData();

    addParticleSourceData(baselineScene, preservedData);
    const updatedScene = structuredClone(baselineScene);

    updatedScene.compositions[0].layers = updatedScene.compositions[0].layers.filter(
      layer => layer.id !== 'particle-layer',
    );

    const updatedPreservedData = updateGEToIRPreservedData(baselineScene, updatedScene, preservedData);

    expect(updatedPreservedData.particleSourceData).toEqual({ particleEffectGroups: [], layers: [] });
    expect(preservedData.particleSourceData.layers).toHaveLength(1);
  });

  it('invalidates world-space position/anchor and precomp scale caches when composition dimensions or perspective change', () => {
    const authored: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [
        {
          id: 'root',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [
            {
              id: 'moving-card',
              type: 'solid',
              time: { inFrame: 0, outFrame: 30 },
              visible: true,
              localBounds: { x: 0, y: 0, width: 80, height: 80 },
              content: { color: [1, 0, 0, 1] },
              transform: {
                anchor: { type: 'static', value: [40, 40, 0] },
                position: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: [100, 200, 0] },
                    { frame: 30, value: [300, 200, 40] },
                  ],
                },
              },
            },
            {
              id: 'nested-precomp',
              type: 'precomp',
              time: { inFrame: 0, outFrame: 30 },
              visible: true,
              content: { compositionId: 'child', clipToBounds: false },
              transform: {
                anchor: { type: 'static', value: [100, 100, 0] },
                position: { type: 'static', value: [200, 200, 0] },
                scale: {
                  type: 'keyframed',
                  keyframes: [
                    { frame: 0, value: [1, 1, 1] },
                    { frame: 30, value: [1.5, 1.5, 1] },
                  ],
                },
              },
            },
          ],
        },
        {
          id: 'child',
          width: 200,
          height: 200,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'child-solid',
            type: 'solid',
            time: { inFrame: 0, outFrame: 30 },
            visible: true,
            localBounds: { x: 0, y: 0, width: 60, height: 60 },
            content: { color: [0, 1, 0, 1] },
          }],
        },
      ],
    };

    const geExport = convertIRToGE(authored);
    const imported = convertGEToIR(geExport.scene as unknown as Record<string, unknown>, { frameRate: 30 });
    const rootLayerData = imported.preservedData.compositionBindings['root'].layerDataById;
    const movingId = imported.scene.compositions.find(c => c.id === 'root')!.layers[0].id;
    const precompId = imported.scene.compositions.find(c => c.id === 'root')!.layers[1].id;

    expect(rootLayerData[movingId]?.positionOverLifetime).toBeDefined();
    expect(rootLayerData[precompId]?.sizeOverLifetime).toBeDefined();

    // Case 1: Editing root perspective invalidates moving-card position/anchor and precomp scale/position/anchor.
    const editedRootPerspective = structuredClone(imported.scene);

    editedRootPerspective.compositions.find(c => c.id === 'root')!.perspective = { distance: 800 };
    const reconciledRoot = updateGEToIRPreservedData(imported.scene, editedRootPerspective, imported.preservedData);

    expect(reconciledRoot.compositionBindings['root'].camera).toBeUndefined();
    expect(reconciledRoot.compositionBindings['root'].layerDataById[movingId]?.positionOverLifetime).toBeUndefined();
    expect(reconciledRoot.compositionBindings['root'].layerDataById[movingId]?.transformBasePosition).toBeUndefined();
    expect(reconciledRoot.compositionBindings['root'].layerDataById[precompId]?.sizeOverLifetime).toBeUndefined();
    expect(reconciledRoot.compositionBindings['root'].layerDataById[precompId]?.transformBaseScale).toBeUndefined();

    const exportedWithReconciled = convertIRToGE(editedRootPerspective, { preservedData: reconciledRoot });
    const exportedPlain = convertIRToGE(editedRootPerspective);
    const readTransformCurves = (scene: typeof exportedPlain.scene) =>
      (scene.miscs ?? [])
        .filter(misc => misc.dataType === DataType.TransformPlayableAsset)
        .map(misc => {
          const record = misc as unknown as Record<string, unknown>;

          return {
            positionOverLifetime: record['positionOverLifetime'],
            sizeOverLifetime: record['sizeOverLifetime'],
          };
        });

    expect(exportedWithReconciled.scene.compositions[0].camera.fov).toBeCloseTo(
      exportedPlain.scene.compositions[0].camera.fov,
      6,
    );
    expect(readTransformCurves(exportedWithReconciled.scene)).toEqual(readTransformCurves(exportedPlain.scene));

    // Case 2: Editing referenced child composition width (even though root precedes child) invalidates precomp scale.
    const editedChildSize = structuredClone(imported.scene);

    editedChildSize.compositions.find(c => c.id === 'child')!.width = 400;
    const reconciledChild = updateGEToIRPreservedData(imported.scene, editedChildSize, imported.preservedData);

    expect(reconciledChild.compositionBindings['root'].layerDataById[precompId]?.sizeOverLifetime).toBeUndefined();
    expect(reconciledChild.compositionBindings['root'].layerDataById[precompId]?.transformBaseScale).toBeUndefined();
    expect(reconciledChild.compositionBindings['root'].layerDataById[precompId]?.itemAnchorById).toBeUndefined();
  });

  it('does not pass through an invalid-frustum preservedCamera when IR perspective is undefined', () => {
    const scene = createScene();
    const preserved = createPreservedData();

    preserved.compositionBindings['root'].camera = {
      fov: 0,
      near: 12,
      far: 40,
      clipMode: 1,
      position: [0, 0, 8],
    };

    const exportedDirect = convertIRToGE(scene, { preservedData: preserved });

    expect(exportedDirect.scene.compositions[0].camera.fov).toBe(60);
    expect(exportedDirect.scene.compositions[0].camera.near).toBe(0.1);

    const reconciled = updateGEToIRPreservedData(scene, structuredClone(scene), preserved);

    expect(reconciled.compositionBindings['root'].camera).toBeUndefined();
  });

  it('clears all residual 3D particle fields on 3D->2D edits and updates parent precomp scale across composition order', () => {
    const baseline: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [
        {
          id: 'root',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 60,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'precomp-layer',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 60 },
            transform: {
              scale: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [1, 1, 1] },
                  { frame: 60, value: [1.5, 1.5, 1] },
                ],
              },
            },
            content: { compositionId: 'child', clipToBounds: false, preserve3D: true },
          }],
        },
        {
          id: 'child',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 60,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'particle-3d',
            type: 'particle',
            visible: true,
            time: { inFrame: 0, outFrame: 60 },
            localBounds: { x: 0, y: 0, width: 200, height: 200 },
            transform: { position: { type: 'static', value: [200, 200, 0] } },
            content: {
              maxParticles: 20,
              startLifetime: { type: 'constant', value: 30 },
              startSpeed: { type: 'constant', value: 120 },
              startRotation: { x: { type: 'constant', value: 30 } },
              emission: { rateOverTime: { type: 'constant', value: 5 } },
              shape: { type: 'rectangle', width: 80, height: 60 },
              renderer: { renderMode: 'quad-3d' },
              velocityOverLifetime: {
                gravity: [0, 0, 200],
                orbital: { z: { type: 'constant', value: 45 } },
              },
            },
          }],
        },
      ],
    };

    const preserved: GEToIRPreservedData = {
      version: GE_PRESERVED_DATA_VERSION,
      particleSourceData: { particleEffectGroups: [], layers: [] },
      compositionBindings: {
        root: {
          sourceCompositionId: 'root',
          sourceItemOrder: ['item-precomp'],
          layerDataById: {
            'precomp-layer': {
              sourceHierarchy: 'single-item',
              sourceItemIds: ['item-precomp'],
              sizeOverLifetime: { size: [ValueType.CONSTANT, 1] },
            },
          },
        },
        child: {
          sourceCompositionId: 'child',
          sourceItemOrder: ['item-p'],
          layerDataById: {
            'particle-3d': {
              sourceHierarchy: 'single-item',
              sourceItemIds: ['item-p'],
              particleContent: {
                options: {
                  maxCount: 20,
                  startLifetime: [ValueType.CONSTANT, 1],
                  start3DRotation: true,
                  startRotationX: [ValueType.CONSTANT, -30],
                },
                emission: { rateOverTime: [ValueType.CONSTANT, 5] },
                shape: { type: ParticleEmitterShapeType.RECTANGLE, width: 2, height: 1.5 },
                renderer: { renderMode: RenderMode.MESH },
                positionOverLifetime: {
                  startSpeed: [ValueType.CONSTANT, 3],
                  gravity: [0, 0, -5],
                  orbitalZ: [ValueType.CONSTANT, 45],
                  orbCenter: [0, 0, 2],
                },
              },
            },
          },
        },
      },
    };

    const updated = structuredClone(baseline);
    const childParticle = updated.compositions[1].layers[0];

    if (childParticle.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    delete childParticle.content.startSpeed;
    delete childParticle.content.startRotation;
    childParticle.content.shape = { type: 'rectangle', width: 80, height: 60, thickness: 0 };
    childParticle.content.renderer = { renderMode: 'billboard' };
    delete childParticle.content.velocityOverLifetime;

    const reconciled = updateGEToIRPreservedData(baseline, updated, preserved);
    const updatedMap = new Map(updated.compositions.map(c => [c.id, c] as const));

    // Child particle preserved 3D fields are all cleared so child is now strictly 2D.
    expect(compositionHas3DContent(updated.compositions[1], updatedMap, reconciled.compositionBindings)).toBe(false);
    // Parent precomp (listed BEFORE child in compositions[]) saw the reconciled 2D child and invalidated its scale.
    expect(reconciled.compositionBindings['root'].layerDataById['precomp-layer']?.sizeOverLifetime).toBeUndefined();
  });

  it('reconciles combined orbital+transform edits, vanishingPoint orbCenter, unparseable colorOverLifetime, and zero-first burstOffsets', () => {
    const baseline: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [{
        id: 'root',
        width: 400,
        height: 400,
        frameRate: 30,
        inPoint: 0,
        outPoint: 60,
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'p',
          type: 'particle',
          visible: true,
          time: { inFrame: 0, outFrame: 60 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: { position: { type: 'static', value: [200, 200, 0] } },
          content: {
            maxParticles: 20,
            startLifetime: { type: 'constant', value: 30 },
            emission: {
              rateOverTime: { type: 'constant', value: 5 },
              bursts: [{ frameOffset: 0, count: 5, cycleCount: 2, repeatIntervalFrames: 10 }],
            },
            velocityOverLifetime: {
              orbital: { z: { type: 'constant', value: 30 } },
            },
            colorOverLifetime: {
              opacity: { type: 'constant', value: 0.5 },
            },
          },
        }],
      }],
    };
    const preserved: GEToIRPreservedData = {
      version: GE_PRESERVED_DATA_VERSION,
      particleSourceData: { particleEffectGroups: [], layers: [] },
      compositionBindings: {
        root: {
          sourceCompositionId: 'root',
          sourceItemOrder: ['item-p'],
          layerDataById: {
            p: {
              sourceHierarchy: 'single-item',
              sourceItemIds: ['item-p'],
              particleContent: {
                options: { maxCount: 20, startLifetime: [ValueType.CONSTANT, 1] },
                emission: {
                  rateOverTime: [ValueType.CONSTANT, 5],
                  bursts: [{ time: 0, count: 5, cycles: 2, interval: 1 / 3 }],
                  burstOffsets: [
                    { index: 0, x: 0, y: 0, z: 0 },
                    { index: 0, x: 1, y: 0, z: 0 },
                  ],
                },
                positionOverLifetime: {
                  orbitalZ: [ValueType.CONSTANT, 30],
                  orbCenter: [1.5, 0.5, 0],
                },
                colorOverLifetime: {
                  color: ['unsupported-gradient'],
                  opacity: [ValueType.CONSTANT, 0.5],
                },
              },
            },
          },
        },
      },
    };

    // 1. Combined orbital.z edit + position move clears orbCenter; clearing opacity keeps unparseable color;
    //    changing cycleCount when cycle 0 offset is [0,0,0] and cycle 1 is non-zero clears burstOffsets.
    const edited = structuredClone(baseline);
    const layer = edited.compositions[0].layers[0];

    if (layer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    layer.transform = { position: { type: 'static', value: [260, 200, 0] } };
    layer.content.velocityOverLifetime!.orbital!.z = { type: 'constant', value: 60 };
    delete layer.content.colorOverLifetime;
    layer.content.emission.bursts![0].cycleCount = 3;

    const reconciled = updateGEToIRPreservedData(baseline, edited, preserved);
    const pc = reconciled.compositionBindings['root'].layerDataById['p'].particleContent as Record<string, unknown>;

    expect((pc['positionOverLifetime'] as Record<string, unknown>)['orbCenter']).toBeUndefined();
    expect(pc['colorOverLifetime']).toEqual({ color: ['unsupported-gradient'] });
    expect((pc['emission'] as Record<string, unknown>)['burstOffsets']).toBeUndefined();

    // 2. Editing composition width or invalidating an offset preserved camera via vanishingPoint invalidates orbCenter.
    const resized = structuredClone(baseline);

    resized.compositions[0].width = 600;
    const resizedReconciled = updateGEToIRPreservedData(baseline, resized, preserved);
    const resizedPc = resizedReconciled.compositionBindings['root'].layerDataById['p'].particleContent as
      Record<string, unknown>;

    expect((resizedPc['positionOverLifetime'] as Record<string, unknown>)['orbCenter']).toBeUndefined();

    const preservedWithOffsetCamera = structuredClone(preserved);

    preservedWithOffsetCamera.compositionBindings['root'].camera = {
      fov: 60,
      near: 0.1,
      far: 40,
      clipMode: 1,
      position: [1, -0.5, 8],
    };
    const vpEdited = structuredClone(baseline);

    vpEdited.compositions[0].perspective = { vanishingPoint: [150, 180] };
    const vpReconciled = updateGEToIRPreservedData(baseline, vpEdited, preservedWithOffsetCamera);
    const vpPc = vpReconciled.compositionBindings['root'].layerDataById['p'].particleContent as Record<string, unknown>;

    expect((vpPc['positionOverLifetime'] as Record<string, unknown>)['orbCenter']).toBeUndefined();

    // 3. Per-index burstOffsets pruning: editing burst 0 preserves untouched burst 1's multi-cycle offsets.
    const multiBurstBaseline = structuredClone(baseline);
    const multiBurstPreserved = structuredClone(preserved);
    const multiBaseLayer = multiBurstBaseline.compositions[0].layers[0];

    if (multiBaseLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    multiBaseLayer.content.emission.bursts = [
      { frameOffset: 0, count: 5, cycleCount: 2, repeatIntervalFrames: 10, offset: [10, 0, 0] },
      { frameOffset: 15, count: 4, cycleCount: 2, repeatIntervalFrames: 10 },
    ];
    const multiPc = multiBurstPreserved.compositionBindings['root'].layerDataById['p'].particleContent as
      Record<string, unknown>;

    (multiPc['emission'] as Record<string, unknown>)['burstOffsets'] = [
      { index: 0, x: 0.5, y: 0, z: 0 },
      { index: 0, x: 0.8, y: 0, z: 0 },
      { index: 1, x: 0, y: 0, z: 0 },
      { index: 1, x: 1.2, y: 0, z: 0 },
    ];
    const multiEdited = structuredClone(multiBurstBaseline);
    const multiEditedLayer = multiEdited.compositions[0].layers[0];

    if (multiEditedLayer.type !== 'particle') {
      throw new Error('Expected particle layer.');
    }
    multiEditedLayer.content.emission.bursts![0].offset = [25, 0, 0];

    const multiReconciled = updateGEToIRPreservedData(multiBurstBaseline, multiEdited, multiBurstPreserved);
    const multiReconciledPc = multiReconciled.compositionBindings['root'].layerDataById['p'].particleContent as
      Record<string, unknown>;

    expect((multiReconciledPc['emission'] as Record<string, unknown>)['burstOffsets']).toEqual([
      { index: 1, x: 0, y: 0, z: 0 },
      { index: 1, x: 1.2, y: 0, z: 0 },
    ]);
  });
});
