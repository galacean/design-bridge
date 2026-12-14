import { describe, expect, it } from 'vitest';
import { BezierCurvePath, math } from '@galacean/effects';
import {
  CameraClipMode, DataType, ItemType, ParticleEmitterShapeType, ValueType,
  type JSONScene, type TransformPlayableAssetData,
} from '@galacean/effects-specification';
import { ANIMATION_IR_SCHEMA_VERSION, IREndBehavior, type IRLayer, type IRScene } from '@galacean/animation-ir';
import { getIRSceneEntryComposition } from '@galacean/animation-ir/adapter';
import { convertGEToIR, convertIRToGE, get2dTo3dRatio, updateGEToIRPreservedData } from '../src';
import { compositionHas3DContent } from '../src/common/spatial-analysis';
import { estimateMaxCompositionPositiveDepthPx } from '../src/ir2ge/converter/estimate-composition-depth';
import { parseTransformAnimation } from '../src/ge2ir/parser/animation';
import type { GESceneContext } from '../src/ge2ir/types';
import { GE_PRESERVED_DATA_VERSION } from '../src/preserved-data';

const { Euler, Matrix4, Quaternion, Vector3 } = math;

type Mat4Tuple = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

function multiplyMat4(left: Mat4Tuple, right: Mat4Tuple): Mat4Tuple {
  const out = new Array<number>(16).fill(0);

  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;

      for (let k = 0; k < 4; k++) {
        sum += left[k * 4 + row] * right[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }

  return out as Mat4Tuple;
}

function composeIRSpecLocalMatrix(params: {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  anchor: [number, number, number];
}): Mat4Tuple {
  const [px, py, pz] = params.position;
  const [ax, ay, az] = params.anchor;
  const [sx, sy, sz] = params.scale;
  const rx = (params.rotation[0] * Math.PI) / 180;
  const ry = (params.rotation[1] * Math.PI) / 180;
  const rz = (params.rotation[2] * Math.PI) / 180;
  const cx = Math.cos(rx);
  const sinX = Math.sin(rx);
  const cy = Math.cos(ry);
  const sinY = Math.sin(ry);
  const cz = Math.cos(rz);
  const sinZ = Math.sin(rz);
  // Column-major T(position) * Rx * Ry * Rz * S(scale) * T(-anchor).
  const tPos: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, px, py, pz, 1];
  const mRx: Mat4Tuple = [1, 0, 0, 0, 0, cx, sinX, 0, 0, -sinX, cx, 0, 0, 0, 0, 1];
  const mRy: Mat4Tuple = [cy, 0, -sinY, 0, 0, 1, 0, 0, sinY, 0, cy, 0, 0, 0, 0, 1];
  const mRz: Mat4Tuple = [cz, sinZ, 0, 0, -sinZ, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mScale: Mat4Tuple = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
  const tNegAnchor: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -ax, -ay, -az, 1];

  return multiplyMat4(
    multiplyMat4(multiplyMat4(multiplyMat4(multiplyMat4(tPos, mRx), mRy), mRz), mScale),
    tNegAnchor,
  );
}

function transformPoint3D(mat: Mat4Tuple, point: [number, number, number]): [number, number, number] {
  const [x, y, z] = point;

  return [
    mat[0] * x + mat[4] * y + mat[8] * z + mat[12],
    mat[1] * x + mat[5] * y + mat[9] * z + mat[13],
    mat[2] * x + mat[6] * y + mat[10] * z + mat[14],
  ];
}

function readStaticLayerMatrix(layer: IRLayer): Mat4Tuple {
  const position: [number, number, number] = layer.transform?.position?.type === 'static'
    ? [...layer.transform.position.value]
    : [0, 0, 0];
  const anchor: [number, number, number] = layer.transform?.anchor != null
    ? [...layer.transform.anchor.value]
    : [0, 0, 0];
  const scale: [number, number, number] = layer.transform?.scale?.type === 'static'
    ? [...layer.transform.scale.value]
    : [1, 1, 1];
  const rotation: [number, number, number] = [
    layer.transform?.rotation?.x?.type === 'static' ? layer.transform.rotation.x.value : 0,
    layer.transform?.rotation?.y?.type === 'static' ? layer.transform.rotation.y.value : 0,
    layer.transform?.rotation?.z?.type === 'static' ? layer.transform.rotation.z.value : 0,
  ];

  return composeIRSpecLocalMatrix({ position, rotation, scale, anchor });
}

function importGEScene(source: JSONScene) {
  return convertGEToIR({ ...source }, { frameRate: 30 });
}

function isTransformAssetWithPath(
  value: JSONScene['miscs'][number],
): value is TransformPlayableAssetData {
  return value.dataType === DataType.TransformPlayableAsset &&
    (value as TransformPlayableAssetData).positionOverLifetime?.path != null;
}

describe('3D spatial, rotation, curve and camera conformance (GE <-> IR)', () => {
  it('satisfies C * R_GE(gx, gy, gz) * C === R_IR(-gx, gy, gz) for multi-axis 3D rotations', () => {
    const gx = 35;
    const gy = -25;
    const gz = 50;

    // Exact GE runtime rotation construction: Euler(ZYX).toQuaternion().conjugate().
    const geQuat = new Quaternion().setFromEuler(new Euler(gx, gy, gz)).conjugate();
    const geMat = Matrix4.fromQuaternion(geQuat);
    const irMat = composeIRSpecLocalMatrix({
      position: [0, 0, 0],
      rotation: [-gx, gy, gz],
      scale: [1, 1, 1],
      anchor: [0, 0, 0],
    });

    // Test an arbitrary 3D local vector v_IR = [17, -23, 31], corresponding to v_GE = C * v_IR = [17, 23, -31].
    const vIR: [number, number, number] = [17, -23, 31];
    const vGE = new Vector3(vIR[0], -vIR[1], -vIR[2]);
    const rotatedGE = geMat.transformPoint(vGE, new Vector3());
    const rotatedIRFromGE = [rotatedGE.x, -rotatedGE.y, -rotatedGE.z];
    const rotatedIR = transformPoint3D(irMat, vIR);

    expect(rotatedIR[0]).toBeCloseTo(rotatedIRFromGE[0], 6);
    expect(rotatedIR[1]).toBeCloseTo(rotatedIRFromGE[1], 6);
    expect(rotatedIR[2]).toBeCloseTo(rotatedIRFromGE[2], 6);

    // Verify end-to-end IR -> GE -> IR round-trip on multi-axis animated rotation.
    const irScene: IRScene = {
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
        outPoint: 30,
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'card',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [1, 1, 1, 1] },
          localBounds: { x: 0, y: 0, width: 80, height: 60 },
          transform: {
            anchor: { type: 'static', value: [40, 30, 0] },
            rotation: {
              x: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: -35 }] },
              y: { type: 'keyframed', keyframes: [{ frame: 0, value: 10 }, { frame: 30, value: -25 }] },
              z: { type: 'keyframed', keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: 50 }] },
            },
          },
        }],
      }],
    };

    const exported = convertIRToGE(irScene);
    const reimported = importGEScene(exported.scene);
    const cardRotation = getIRSceneEntryComposition(reimported.scene).layers[0].transform?.rotation;

    expect(cardRotation?.x).toMatchObject({
      type: 'keyframed',
      keyframes: [expect.objectContaining({ value: 0 }), expect.objectContaining({ value: -35 })],
    });
    expect(cardRotation?.y).toMatchObject({
      type: 'keyframed',
      keyframes: [expect.objectContaining({ value: 10 }), expect.objectContaining({ value: -25 })],
    });
    expect(cardRotation?.z).toMatchObject({
      type: 'keyframed',
      keyframes: [expect.objectContaining({ value: 0 }), expect.objectContaining({ value: 50 })],
    });
  });

  it('merges static item eulerHint with additive timeline rotationOverLifetime on GE import', () => {
    const geScene = {
      version: '3.7',
      compositionId: 'comp',
      compositions: [{
        id: 'comp',
        name: 'comp',
        duration: 1,
        endBehavior: 5,
        previewSize: [400, 400],
        camera: { fov: 60, far: 40, near: 0.1, clipMode: CameraClipMode.portrait, position: [0, 0, 8] },
        components: [{ id: 'comp-c' }],
        children: [{ id: 'item-1' }],
      }],
      items: [{
        id: 'item-1',
        dataType: DataType.VFXItemData,
        name: 'item-1',
        type: ItemType.null,
        duration: 1,
        delay: 0,
        visible: true,
        endBehavior: 5,
        components: [],
        transform: {
          position: { x: 0, y: 0, z: 0 },
          eulerHint: { x: 20, y: 15, z: 5 },
          scale: { x: 1, y: 1, z: 1 },
        },
      }],
      components: [{
        id: 'comp-c',
        dataType: DataType.CompositionComponent,
        item: { id: 'comp' },
        timelineAsset: { id: 'tl' },
        sceneBindings: [{ key: { id: 'binding' }, value: { id: 'item-1' } }],
      }],
      miscs: [
        { id: 'tl', dataType: DataType.TimelineAsset, tracks: [{ id: 'binding' }] },
        { id: 'binding', dataType: DataType.ObjectBindingTrack, children: [{ id: 'tr-track' }] },
        {
          id: 'tr-track',
          dataType: DataType.TransformTrack,
          clips: [{ start: 0, duration: 1, endBehavior: 5, asset: { id: 'tr-asset' } }],
        },
        {
          id: 'tr-asset',
          dataType: DataType.TransformPlayableAsset,
          rotationOverLifetime: {
            separateAxes: true,
            asRotation: true,
            x: [ValueType.CONSTANT, 10],
            z: [ValueType.CONSTANT, 25],
          },
        },
      ],
      images: [],
      textures: [],
      fonts: [],
    };

    const imported = convertGEToIR(geScene, { frameRate: 30 });
    const rot = getIRSceneEntryComposition(imported.scene).layers[0].transform?.rotation;

    // GE total x = 20 + 10 = 30 -> IR x = -30; y = 15 (preserved from eulerHint!); z = 5 + 25 = 30.
    expect(rot).toEqual({
      x: { type: 'static', value: -30 },
      y: { type: 'static', value: 15 },
      z: { type: 'static', value: 30 },
    });
  });

  it('normalizes non-default static GE cameras and exports sidecar-free IRPerspective with matching projection', () => {
    const customPerspectiveScene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [{
        id: 'root',
        width: 600,
        height: 800,
        frameRate: 30,
        inPoint: 0,
        outPoint: 30,
        perspective: { distance: 900, near: 9 },
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'box',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [0, 1, 0, 1] },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: {
            anchor: { type: 'static', value: [50, 50, 0] },
            position: { type: 'static', value: [450, 200, 300] },
          },
        }],
      }],
    };

    // Export WITHOUT preservedData and verify GE camera projection matches IR evaluator to < 1e-5 px.
    const exported = convertIRToGE(customPerspectiveScene);

    expect(exported.diagnostics).toEqual([]);
    const geComp = exported.scene.compositions[0];
    const geItem = exported.scene.items[0];
    const cameraZ = geComp.camera.position?.[2] ?? 8;
    const ratio = (2 * cameraZ * Math.tan((geComp.camera.fov / 2) * (Math.PI / 180))) / 600;
    const geScreenCenterX = 300 + (geItem.transform!.position.x / ratio) * (cameraZ / (cameraZ - geItem.transform!.position.z));
    const geScreenCenterY = 400 - (geItem.transform!.position.y / ratio) * (cameraZ / (cameraZ - geItem.transform!.position.z));
    // IR specification perspective formula: cx + (x - cx) * (d / (d + z)) with d = 900, cx = 300, cy = 400.
    const irScale = 900 / (900 + 300);
    const irScreenCenterX = 300 + (450 - 300) * irScale;
    const irScreenCenterY = 400 + (200 - 400) * irScale;

    expect(geScreenCenterX).toBeCloseTo(irScreenCenterX, 5);
    expect(geScreenCenterY).toBeCloseTo(irScreenCenterY, 5);

    // Re-import the generated GE scene and verify perspective + 3D position round-trip cleanly.
    const reimported = importGEScene(exported.scene);
    const reimportedComp = getIRSceneEntryComposition(reimported.scene);

    expect(reimportedComp.perspective?.distance).toBeCloseTo(900, 4);
    expect(reimportedComp.perspective?.near).toBeCloseTo(9, 4);
    expect(reimportedComp.layers[0].transform?.position).toEqual({
      type: 'static',
      value: [expect.closeTo(450, 4), expect.closeTo(200, 4), expect.closeTo(300, 4)],
    });
  });

  it('preserves 3D spatial tangents and parented 3D static/keyframed positions across GE round-trips', () => {
    const layers: IRLayer[] = [
      {
        id: 'parent',
        name: 'parent',
        type: 'null',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        transform: {
          anchor: { type: 'static', value: [40, 50, 10] },
          position: { type: 'static', value: [200, 300, 120] },
          rotation: {
            x: { type: 'static', value: -20 },
            y: { type: 'static', value: 30 },
          },
        },
      },
      {
        id: 'child-static',
        name: 'child-static',
        type: 'null',
        parentId: 'parent',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        transform: {
          position: { type: 'static', value: [95, 130, 45] },
        },
      },
      {
        id: 'child-path',
        name: 'child-path',
        type: 'null',
        parentId: 'parent',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        transform: {
          position: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: [60, 80, 30], spatialOut: [25, -15, 40] },
              { frame: 60, value: [160, 120, 150], spatialIn: [-20, 10, -35] },
            ],
          },
        },
      },
    ];
    const source: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [{
        id: 'root',
        width: 500,
        height: 500,
        frameRate: 30,
        inPoint: 0,
        outPoint: 60,
        endBehavior: IREndBehavior.Freeze,
        layers,
      }],
    };

    const exported = convertIRToGE(source);
    const ratio = get2dTo3dRatio(500, 500);
    const asset = exported.scene.miscs.find(isTransformAssetWithPath)!;
    const curve = new BezierCurvePath(asset.positionOverLifetime!.path![1]);

    // In GE 3.10 runtime, TransformPlayableAsset.positionOverLifetime.path is absolute in parent space.
    // At t = 0: IR child [60, 80, 30] - parentAnchor [40, 50, 10] = [20, 30, 20] px -> [20*r, -30*r, -20*r] in GE.
    const startGE = curve.getValue(0);

    expect(startGE.x).toBeCloseTo(20 * ratio, 3);
    expect(startGE.y).toBeCloseTo(-30 * ratio, 3);
    expect(startGE.z).toBeCloseTo(-20 * ratio, 4);

    // Parse the 3D Bezier path back into IR and verify 3D Z spatial tangents round-trip without loss.
    const parsedAnim = parseTransformAnimation(
      { positionOverLifetime: asset.positionOverLifetime },
      0,
      60,
      { width: 500, height: 500, ratio, cameraOffset: [0, 0] } as GESceneContext,
    );

    expect(parsedAnim.position?.type).toBe('keyframed');
    if (parsedAnim.position?.type !== 'keyframed') {
      throw new Error('Expected keyframed position');
    }
    expect(parsedAnim.position.keyframes[0].spatialOut?.[0]).toBeCloseTo(25, 2);
    expect(parsedAnim.position.keyframes[0].spatialOut?.[1]).toBeCloseTo(-15, 2);
    expect(parsedAnim.position.keyframes[0].spatialOut?.[2]).toBeCloseTo(40, 2);
    expect(parsedAnim.position.keyframes[1].spatialIn?.[0]).toBeCloseTo(-20, 2);
    expect(parsedAnim.position.keyframes[1].spatialIn?.[1]).toBeCloseTo(10, 2);
    expect(parsedAnim.position.keyframes[1].spatialIn?.[2]).toBeCloseTo(-35, 2);

    // Re-import the full scene and verify 3D world-space transform equivalence under the IR matrix specification.
    const reimported = importGEScene(exported.scene);
    const sourceChildWorld = multiplyMat4(
      readStaticLayerMatrix(layers[0]),
      readStaticLayerMatrix(layers[1]),
    );
    const reimportedLayers = getIRSceneEntryComposition(reimported.scene).layers;
    const reimportedParent = reimportedLayers.find(l => l.name === 'parent')!;
    const reimportedChild = reimportedLayers.find(l => l.name === 'child-static')!;
    const reimportedChildWorld = multiplyMat4(
      readStaticLayerMatrix(reimportedParent),
      readStaticLayerMatrix(reimportedChild),
    );

    for (let index = 0; index < 16; index++) {
      expect(reimportedChildWorld[index]).toBeCloseTo(sourceChildWorld[index], 4);
    }
  });

  it('scales X, Y and Z isotropically when exporting preserve3D Precomp instances', () => {
    const irScene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [
        {
          id: 'root',
          width: 800,
          height: 800,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'inst',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { compositionId: 'sub', clipToBounds: false, preserve3D: true },
          }],
        },
        {
          id: 'sub',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'child-3d',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 0, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [200, 200, 80] } },
          }],
        },
      ],
    };

    const exported = convertIRToGE(irScene);
    const precompItem = exported.scene.items.find(item => item.type === ItemType.composition)!;
    const expectedIntrinsicScale = get2dTo3dRatio(800, 800) / get2dTo3dRatio(400, 400);

    expect(precompItem.transform?.scale.x).toBeCloseTo(expectedIntrinsicScale, 6);
    expect(precompItem.transform?.scale.y).toBeCloseTo(expectedIntrinsicScale, 6);
    expect(precompItem.transform?.scale.z).toBeCloseTo(expectedIntrinsicScale, 6);

    const roundTripped = importGEScene(exported.scene);
    const roundTrippedInst = getIRSceneEntryComposition(roundTripped.scene).layers[0];

    expect(roundTrippedInst.type).toBe('precomp');
    if (roundTrippedInst.type === 'precomp') {
      expect(roundTrippedInst.content.preserve3D).toBe(true);
    }
    expect(roundTrippedInst.transform?.scale).toBeUndefined();

    const reExportedPlain = convertIRToGE(roundTripped.scene);
    const reExportedPreserved = convertIRToGE(roundTripped.scene, { preservedData: roundTripped.preservedData });
    const plainItem = reExportedPlain.scene.items.find(item => item.type === ItemType.composition)!;
    const preservedItem = reExportedPreserved.scene.items.find(item => item.type === ItemType.composition)!;

    expect(plainItem.transform?.scale.z).toBeCloseTo(expectedIntrinsicScale, 6);
    expect(preservedItem.transform?.scale.z).toBeCloseTo(expectedIntrinsicScale, 6);

    // A planar or empty child composition with preserve3D: true omits preserve3D on re-import AND leaves no residual scale.z.
    const flatHeterogeneous: IRScene = {
      ...irScene,
      compositions: [
        { ...irScene.compositions[0], width: 400, height: 400 },
        {
          ...irScene.compositions[1],
          width: 600,
          height: 600,
          layers: [{
            id: 'planar-2d',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [0, 1, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
          }],
        },
      ],
    };
    const importedFlat = importGEScene(convertIRToGE(flatHeterogeneous).scene);
    const flatInst = getIRSceneEntryComposition(importedFlat.scene).layers[0];

    expect(flatInst.type === 'precomp' && flatInst.content.preserve3D).toBeUndefined();
    expect(flatInst.transform?.scale).toBeUndefined();
    const reimportedFlat = importGEScene(convertIRToGE(importedFlat.scene).scene);

    expect(getIRSceneEntryComposition(reimportedFlat.scene).layers[0].transform?.scale).toBeUndefined();

    // Heterogeneous 800x800 -> 400x400 with animated 3D scale and 3D child content also preserves scale.z idempotently.
    const animatedHeterogeneous: IRScene = {
      ...irScene,
      compositions: [
        {
          ...irScene.compositions[0],
          layers: [{
            ...irScene.compositions[0].layers[0],
            transform: {
              scale: {
                type: 'keyframed',
                keyframes: [
                  { frame: 0, value: [1, 1, 2] },
                  { frame: 30, value: [2, 2, 3] },
                ],
              },
            },
          }],
        },
        {
          ...irScene.compositions[1],
          layers: [{
            id: 'child-3d',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 0, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [200, 200, 80] } },
          }],
        },
      ],
    };
    const exportedAnim1 = convertIRToGE(animatedHeterogeneous);
    const importedAnim1 = importGEScene(exportedAnim1.scene);
    const instAnim1 = getIRSceneEntryComposition(importedAnim1.scene).layers[0];

    expect(instAnim1.transform?.scale?.type).toBe('keyframed');
    if (instAnim1.transform?.scale?.type === 'keyframed') {
      expect(instAnim1.transform.scale.keyframes[0].value[2]).toBeCloseTo(2, 4);
      expect(instAnim1.transform.scale.keyframes[1].value[2]).toBeCloseTo(3, 4);
    }
    const exportedAnim2 = convertIRToGE(importedAnim1.scene, { preservedData: importedAnim1.preservedData });
    const importedAnim2 = importGEScene(exportedAnim2.scene);
    const instAnim2 = getIRSceneEntryComposition(importedAnim2.scene).layers[0];

    if (instAnim2.transform?.scale?.type === 'keyframed') {
      expect(instAnim2.transform.scale.keyframes[0].value[2]).toBeCloseTo(2, 4);
      expect(instAnim2.transform.scale.keyframes[1].value[2]).toBeCloseTo(3, 4);
    }
  });

  it('stops preserve3D propagation across intermediate 2D-flattening Precomps and detects donut/3D particle shapes', () => {
    const buildNestedScene = (innerClipToBounds: boolean): IRScene => ({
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
          layers: [{
            id: 'precomp-a',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: {
              compositionId: 'comp-a',
              clipToBounds: false,
              ...(!innerClipToBounds && { preserve3D: true }),
            },
          }],
        },
        {
          id: 'comp-a',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'precomp-b',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: {
              compositionId: 'comp-b',
              clipToBounds: innerClipToBounds,
              ...(!innerClipToBounds && { preserve3D: true }),
            },
          }],
        },
        {
          id: 'comp-b',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'deep-card',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 0, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [200, 200, 120] } },
          }],
        },
      ],
    });

    const exportedFlattenedInner = convertIRToGE(buildNestedScene(true));
    const importedFlattenedInner = importGEScene(exportedFlattenedInner.scene);
    const outerWhenBlocked = importedFlattenedInner.scene.compositions.find(c => c.id === 'root')!.layers[0];
    const innerWhenBlocked = importedFlattenedInner.scene.compositions.find(c => c.id === 'comp-a')!.layers[0];

    expect(innerWhenBlocked.type === 'precomp' && innerWhenBlocked.content.preserve3D).toBeUndefined();
    expect(outerWhenBlocked.type === 'precomp' && outerWhenBlocked.content.preserve3D).toBeUndefined();
    expect(importedFlattenedInner.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'GE_PRECOMP_3D_FLATTENED',
        action: 'approximated',
        path: `$.compositions[id="comp-a"].layers[id=${JSON.stringify(innerWhenBlocked.id)}].content`,
      }),
    );

    const exportedPassThrough = convertIRToGE(buildNestedScene(false));
    const importedPassThrough = importGEScene(exportedPassThrough.scene);
    const outerWhenOpen = importedPassThrough.scene.compositions.find(c => c.id === 'root')!.layers[0];
    const innerWhenOpen = importedPassThrough.scene.compositions.find(c => c.id === 'comp-a')!.layers[0];

    expect(innerWhenOpen.type === 'precomp' && innerWhenOpen.content.preserve3D).toBe(true);
    expect(outerWhenOpen.type === 'precomp' && outerWhenOpen.content.preserve3D).toBe(true);

    // 3D particle emitter/motion features (torus, 3D points, upDirection[2], filled rectangle + startSpeed,
    // horizontal-billboard, X/Y spin, linear.z, and curve control-point overshoot) are 3D.
    for (const partialContent of [
      { shape: { type: 'torus' as const, radius: 50, tubeRadius: 10 } },
      { shape: { type: 'points' as const, points: [[0, 0, 12] as [number, number, number]] } },
      { shape: { type: 'point' as const, upDirection: [0, 0, 1] as [number, number, number] } },
      { shape: { type: 'point' as const, upDirection: [1, 0, 0] as [number, number, number] } },
      { shape: { type: 'point' as const, upDirection: [0, 1, 0] as [number, number, number] } },
      {
        startSpeed: { type: 'constant' as const, value: 120 },
        shape: { type: 'rectangle' as const, width: 40, height: 40 },
      },
      { renderer: { renderMode: 'horizontal-billboard' as const } },
      { startRotation: { x: { type: 'constant' as const, value: 20 } } },
      { velocityOverLifetime: { linear: { z: { type: 'constant' as const, value: 25 } } } },
      {
        velocityOverLifetime: {
          linear: {
            z: {
              type: 'curve' as const,
              keyframes: [
                { progress: 0, value: 0, outControl: { progress: 0.3, value: 15 } },
                { progress: 1, value: 0 },
              ],
            },
          },
        },
      },
    ]) {
      const comp = {
        id: 'particle-comp',
        width: 400,
        height: 400,
        frameRate: 30,
        inPoint: 0,
        outPoint: 30,
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'p',
          type: 'particle' as const,
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          content: {
            maxParticles: 10,
            startLifetime: { type: 'constant' as const, value: 15 },
            emission: { rateOverTime: { type: 'constant' as const, value: 5 } },
            ...partialContent,
          },
        }],
      };

      expect(compositionHas3DContent(comp, new Map([[comp.id, comp]]))).toBe(true);
    }

    const planarParticleComp = {
      id: 'planar-particle-comp',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Freeze,
      layers: [{
        id: 'p-2d',
        type: 'particle' as const,
        visible: true,
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: {
          maxParticles: 10,
          startLifetime: { type: 'constant' as const, value: 15 },
          startSpeed: { type: 'constant' as const, value: 120 },
          startRotation: { type: 'constant' as const, value: 45 },
          rotationOverLifetime: { type: 'constant' as const, value: 90 },
          emission: { rateOverTime: { type: 'constant' as const, value: 5 } },
          shape: { type: 'circle' as const, radius: 40, spread: 15, upDirection: [0, 0, -1] as [number, number, number] },
        },
      }],
    };
    const default2DGEBindings = {
      'planar-particle-comp': {
        sourceCompositionId: 'planar-particle-comp',
        sourceItemOrder: ['item-p2d'],
        layerDataById: {
          'p-2d': {
            particleContent: {
              options: { maxCount: 10, startLifetime: [0, 0.5] },
              emission: { rateOverTime: [0, 5] },
              shape: { type: ParticleEmitterShapeType.CIRCLE, radius: 1, upDirection: [0, 0, 1] },
              renderer: {},
            },
          },
        },
      },
    };

    expect(
      compositionHas3DContent(
        planarParticleComp,
        new Map([[planarParticleComp.id, planarParticleComp]]),
        default2DGEBindings,
      ),
    ).toBe(false);
    expect(estimateMaxCompositionPositiveDepthPx(planarParticleComp)).toBe(0);

    // Preserved GE 3D ParticleSystem (e.g. SPHERE) is detected for preserve3D, and edited IR shape overrides it.
    const geParticleComp = {
      id: 'ge-particle-comp',
      width: 400,
      height: 400,
      frameRate: 30,
      inPoint: 0,
      outPoint: 30,
      endBehavior: IREndBehavior.Freeze,
      layers: [{
        id: 'p-ge',
        type: 'particle' as const,
        visible: true,
        time: { inFrame: 0, outFrame: 30 },
        localBounds: { x: 0, y: 0, width: 100, height: 100 },
        content: {
          maxParticles: 20,
          startLifetime: { type: 'constant' as const, value: 30 },
          emission: { rateOverTime: { type: 'constant' as const, value: 10 } },
        },
      }],
    };
    const bindings = {
      'ge-particle-comp': {
        sourceCompositionId: 'ge-particle-comp',
        sourceItemOrder: ['item-p'],
        layerDataById: {
          'p-ge': {
            particleContent: {
              options: { maxCount: 20, startLifetime: [0, 1] },
              emission: { rateOverTime: [0, 10] },
              shape: { type: ParticleEmitterShapeType.SPHERE, radius: 2, arc: 360 },
              renderer: {},
            },
          },
        },
      },
    };

    expect(
      compositionHas3DContent(geParticleComp, new Map([[geParticleComp.id, geParticleComp]]), bindings),
    ).toBe(true);

    const particleExportScene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'ge-particle-comp',
      assets: [],
      compositions: [{
        ...geParticleComp,
        layers: [{
          ...geParticleComp.layers[0],
          content: {
            ...geParticleComp.layers[0].content,
            shape: { type: 'sphere', radius: 60 },
          },
        }],
      }],
    };
    const particleExport = convertIRToGE(particleExportScene, {
      preservedData: {
        version: GE_PRESERVED_DATA_VERSION,
        compositionBindings: bindings,
        particleSourceData: { particleEffectGroups: [], layers: [] },
      },
    });
    const exportedParticle = (particleExport.scene.components as unknown as Array<Record<string, unknown>>).find(
      candidate => candidate['dataType'] === DataType.ParticleSystem,
    );
    const exportedShape = exportedParticle?.['shape'] as Record<string, unknown> | undefined;

    expect(exportedShape?.['type']).toBe(ParticleEmitterShapeType.SPHERE);
    expect(exportedShape?.['radius'] as number).toBeCloseTo(60 * get2dTo3dRatio(400, 400), 5);
    expect(particleExport.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'GE_PARTICLE_SHAPE_THICKNESS_APPROXIMATED',
        action: 'approximated',
      }),
    );
  });

  it('reports unsupported 2D flattening when preserve3D is false on a 3D sub-composition, and round-trips preserve3D', () => {
    const buildPrecompScene = (preserve3D: boolean): IRScene => ({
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
          layers: [{
            id: 'inst',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            transform: {
              position: { type: 'static', value: [200, 200, 0] },
              rotation: { y: { type: 'static', value: 30 } },
            },
            content: { compositionId: 'sub', clipToBounds: false, preserve3D },
          }],
        },
        {
          id: 'sub',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'deep-card',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 0, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [200, 200, 120] } },
          }],
        },
      ],
    });

    const flattenedAttempt = convertIRToGE(buildPrecompScene(false));

    expect(flattenedAttempt.diagnostics).toEqual([
      expect.objectContaining({
        code: 'GE_PRECOMP_2D_FLATTEN_UNSUPPORTED',
        action: 'unsupported',
        path: '$.compositions[id="root"].layers[id="inst"].content.preserve3D',
      }),
    ]);

    const passThrough = convertIRToGE(buildPrecompScene(true));

    expect(passThrough.diagnostics).toEqual([]);
    const reimported = importGEScene(passThrough.scene);
    const reimportedPrecomp = getIRSceneEntryComposition(reimported.scene).layers[0];

    expect(reimportedPrecomp.type).toBe('precomp');
    if (reimportedPrecomp.type === 'precomp') {
      expect(reimportedPrecomp.content.preserve3D).toBe(true);
    }
  });

  it('uses the referenced Composition camera ratio for Precomp clipToBounds masks', () => {
    const irScene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [
        {
          id: 'root',
          width: 800,
          height: 800,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'clipped-precomp',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { compositionId: 'sub', clipToBounds: true },
          }],
        },
        {
          id: 'sub',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          perspective: { distance: 1000 },
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'fill',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 1, 1, 1] },
            localBounds: { x: 0, y: 0, width: 400, height: 400 },
          }],
        },
      ],
    };

    const exported = convertIRToGE(irScene);
    const fillItem = exported.scene.items.find(item => item.name === 'fill')!;
    const maskComp = exported.scene.components.find(
      comp => comp.dataType === DataType.MaskComponent,
    ) as unknown as { masks: Array<{ path: { points: Array<{ x: number; y: number }> } }> };
    const maskPoints = maskComp.masks[0].path.points;
    const xs = maskPoints.map(pt => pt.x);
    const ys = maskPoints.map(pt => pt.y);

    // 400px at distance 1000 (ratio = 8 / 1000 = 0.008) is 3.2 world units for both content and clip mask.
    expect(fillItem.transform?.size?.x).toBeCloseTo(3.2, 4);
    expect(fillItem.transform?.size?.y).toBeCloseTo(3.2, 4);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3.2, 4);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(3.2, 4);
  });

  it('aligns IR default distance/80 near plane with GE 0.1, expands far for deep 3D layers, and reconciles edited perspective', () => {
    const defaultIRScene: IRScene = {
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
        outPoint: 30,
        endBehavior: IREndBehavior.Freeze,
        layers: [],
      }],
    };
    const defaultExport = convertIRToGE(defaultIRScene);
    const defaultDistance = 400 / (2 * Math.tan(Math.PI / 6));

    // Default IR near is distance / 80, which maps to 0.1 GE world units at Z = 8 and omits perspective on re-import.
    expect(defaultExport.scene.compositions[0].camera.near).toBeCloseTo(0.1, 6);
    expect(defaultExport.scene.compositions[0].camera.far).toBe(40);
    const reimportedDefault = importGEScene(defaultExport.scene);
    const baselineRoot = getIRSceneEntryComposition(reimportedDefault.scene);

    expect(baselineRoot.perspective).toBeUndefined();

    // Editing near to 10px updates export regardless of whether preservedData is stale or reconciled.
    const editedScene = structuredClone(reimportedDefault.scene);

    editedScene.compositions[0].perspective = { near: 10 };
    const updatedPreserved = updateGEToIRPreservedData(
      reimportedDefault.scene,
      editedScene,
      reimportedDefault.preservedData,
    );
    const plainExport = convertIRToGE(editedScene);
    const preservedExport = convertIRToGE(editedScene, { preservedData: updatedPreserved });
    const stalePreservedExport = convertIRToGE(editedScene, { preservedData: reimportedDefault.preservedData });

    expect(plainExport.scene.compositions[0].camera.near).toBeCloseTo((10 / defaultDistance) * 8, 6);
    expect(preservedExport.scene.compositions[0].camera.near).toBeCloseTo(
      plainExport.scene.compositions[0].camera.near,
      6,
    );
    expect(stalePreservedExport.scene.compositions[0].camera.near).toBeCloseTo(
      plainExport.scene.compositions[0].camera.near,
      6,
    );

    // Deep 3D layers beyond GE's default far = 40 automatically expand camera.far; explicit smaller preserved far warns.
    const deepScene: IRScene = {
      ...defaultIRScene,
      compositions: [{
        ...defaultIRScene.compositions[0],
        layers: [{
          id: 'far-card',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [1, 1, 1, 1] },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: { position: { type: 'static', value: [200, 200, 2000] } },
        }],
      }],
    };
    const deepExport = convertIRToGE(deepScene);

    expect(deepExport.scene.compositions[0].camera.far).toBeGreaterThan(40);
    const deepWithTightPreservedFar = convertIRToGE(deepScene, {
      preservedData: {
        version: GE_PRESERVED_DATA_VERSION,
        compositionBindings: {
          root: {
            sourceCompositionId: 'root',
            camera: { fov: 60, near: 0.1, far: 20, clipMode: CameraClipMode.portrait, position: [0, 0, 8] },
            sourceItemOrder: [],
            layerDataById: {},
          },
        },
        particleSourceData: { particleEffectGroups: [], layers: [] },
      },
    });

    expect(deepWithTightPreservedFar.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'GE_CAMERA_FAR_CLIPPING' }),
    );

    // Parented Z chains, preserve3D nested compositions, tilted large planes, and 3D particles also expand far.
    const parentChainDeepScene: IRScene = {
      ...defaultIRScene,
      compositions: [{
        ...defaultIRScene.compositions[0],
        layers: [
          {
            id: 'p-root',
            type: 'null',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            transform: { position: { type: 'static', value: [200, 200, 900] } },
          },
          {
            id: 'p-leaf',
            parentId: 'p-root',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [1, 0, 0, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [0, 0, 900] } },
          },
        ],
      }],
    };
    const nestedPreserve3DDeepScene: IRScene = {
      ...defaultIRScene,
      compositions: [
        {
          ...defaultIRScene.compositions[0],
          layers: [{
            id: 'deep-precomp',
            type: 'precomp',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { compositionId: 'deep-sub', clipToBounds: false, preserve3D: true },
          }],
        },
        {
          id: 'deep-sub',
          width: 400,
          height: 400,
          frameRate: 30,
          inPoint: 0,
          outPoint: 30,
          endBehavior: IREndBehavior.Freeze,
          layers: [{
            id: 'sub-card',
            type: 'solid',
            visible: true,
            time: { inFrame: 0, outFrame: 30 },
            content: { color: [0, 0, 1, 1] },
            localBounds: { x: 0, y: 0, width: 100, height: 100 },
            transform: { position: { type: 'static', value: [200, 200, 2000] } },
          }],
        },
      ],
    };
    const tiltedPlaneDeepScene: IRScene = {
      ...defaultIRScene,
      compositions: [{
        ...defaultIRScene.compositions[0],
        layers: [{
          id: 'tilted-floor',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [1, 1, 0, 1] },
          localBounds: { x: 0, y: 0, width: 400, height: 2400 },
          transform: {
            anchor: { type: 'static', value: [200, 0, 0] },
            position: { type: 'static', value: [200, 200, 0] },
            rotation: { x: { type: 'static', value: 80 } },
          },
        }],
      }],
    };

    expect(convertIRToGE(parentChainDeepScene).scene.compositions[0].camera.far).toBeGreaterThan(40);
    expect(convertIRToGE(nestedPreserve3DDeepScene).scene.compositions[0].camera.far).toBeGreaterThan(40);
    expect(convertIRToGE(tiltedPlaneDeepScene).scene.compositions[0].camera.far).toBeGreaterThan(40);

    expect(estimateMaxCompositionPositiveDepthPx({
      width: 400,
      height: 400,
      frameRate: 30,
      layers: [{
        id: 'deep-particles',
        type: 'particle',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 400, height: 400 },
        content: {
          maxParticles: 50,
          startLifetime: { type: 'constant', value: 60 },
          startSpeed: { type: 'constant', value: 900 },
          emission: { rateOverTime: { type: 'constant', value: 10 } },
          shape: { type: 'cone', angle: 20, radius: 50 },
          velocityOverLifetime: {
            gravity: [0, 0, 200],
          },
        },
      }],
    })).toBeGreaterThan(2000);

    // Filled rectangle + startSpeed and orbital X/Y swing also contribute to positive Z depth.
    expect(estimateMaxCompositionPositiveDepthPx({
      width: 400,
      height: 400,
      frameRate: 30,
      layers: [{
        id: 'filled-rect-particles',
        type: 'particle',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 400, height: 400 },
        content: {
          maxParticles: 20,
          startLifetime: { type: 'constant', value: 60 },
          startSpeed: { type: 'constant', value: 1200 },
          emission: { rateOverTime: { type: 'constant', value: 10 } },
          shape: { type: 'rectangle', width: 100, height: 100 },
        },
      }],
    })).toBeGreaterThanOrEqual(2400);
    expect(estimateMaxCompositionPositiveDepthPx({
      width: 400,
      height: 400,
      frameRate: 30,
      layers: [{
        id: 'orbital-y-particles',
        type: 'particle',
        visible: true,
        time: { inFrame: 0, outFrame: 60 },
        localBounds: { x: 0, y: 0, width: 400, height: 400 },
        content: {
          maxParticles: 20,
          startLifetime: { type: 'constant', value: 60 },
          emission: { rateOverTime: { type: 'constant', value: 10 } },
          shape: { type: 'circle', radius: 300 },
          velocityOverLifetime: {
            linear: { x: { type: 'constant', value: 1000 } },
            orbital: { y: { type: 'constant', value: 90 } },
          },
        },
      }],
    })).toBeGreaterThanOrEqual(2300);

    // Editing perspective.vanishingPoint invalidates preserved binding.camera instead of reusing stale GE camera data.
    const geCustomFov = structuredClone(defaultExport.scene);

    geCustomFov.compositions[0].camera.fov = 45;
    const importedCustomFov = importGEScene(geCustomFov);

    expect(importedCustomFov.preservedData.compositionBindings['root']?.camera).toBeDefined();
    const editedVanishing = structuredClone(importedCustomFov.scene);

    editedVanishing.compositions[0].perspective = {
      ...editedVanishing.compositions[0].perspective,
      vanishingPoint: [120, 160],
    };
    const reconciledVanishing = updateGEToIRPreservedData(
      importedCustomFov.scene,
      editedVanishing,
      importedCustomFov.preservedData,
    );

    expect(reconciledVanishing.compositionBindings['root']?.camera).toBeUndefined();
    const exportedVanishing = convertIRToGE(editedVanishing, { preservedData: importedCustomFov.preservedData });

    expect(exportedVanishing.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'GE_PERSPECTIVE_VANISHING_POINT_UNSUPPORTED' }),
    );
  });

  it('applies visual layer anchor.z under T(position) * R * S * T(-anchor) and round-trips 3D anchors', () => {
    const makeCardScene = (anchorZ: number): IRScene => ({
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
        outPoint: 30,
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'card',
          name: 'card',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [0.2, 0.6, 1, 1] },
          localBounds: { x: 0, y: 0, width: 100, height: 100 },
          transform: {
            anchor: { type: 'static', value: [50, 50, anchorZ] },
            position: { type: 'static', value: [200, 200, 0] },
            rotation: { y: { type: 'static', value: 90 } },
          },
        }],
      }],
    });

    const exportedZero = convertIRToGE(makeCardScene(0));
    const exportedDepth = convertIRToGE(makeCardScene(100));
    const ratio = get2dTo3dRatio(400, 400);

    // With anchor.z = 0, a single centered sprite stays at world X = 0, Z = 0.
    expect(exportedZero.scene.items).toHaveLength(1);
    expect(exportedZero.scene.items[0].transform?.position).toEqual({ x: 0, y: 0, z: 0 });

    // With anchor.z = 100 and Ry(+90°), local z_ge = +100 * ratio rotates to world X_ge = -100 * ratio, Z_ge = 0.
    expect(exportedDepth.scene.items).toHaveLength(2);
    const nullPivot = exportedDepth.scene.items.find(item => item.type === ItemType.null)!;
    const visualChild = exportedDepth.scene.items.find(item => item.type === ItemType.sprite)!;

    expect(nullPivot.transform?.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(visualChild.parentId).toBe(nullPivot.id);
    expect(visualChild.transform?.position.x).toBeCloseTo(0, 6);
    expect(visualChild.transform?.position.y).toBeCloseTo(0, 6);
    expect(visualChild.transform?.position.z).toBeCloseTo(100 * ratio, 6);

    // Re-importing merges the Null + Sprite pivot pair and recovers anchor.z = 100.
    const reimported = importGEScene(exportedDepth.scene);
    const reimportedCard = getIRSceneEntryComposition(reimported.scene).layers[0];

    expect(reimportedCard.transform?.anchor?.value[0]).toBeCloseTo(50, 4);
    expect(reimportedCard.transform?.anchor?.value[1]).toBeCloseTo(50, 4);
    expect(reimportedCard.transform?.anchor?.value[2]).toBeCloseTo(100, 4);

    // Off-center XY anchor with static 3D rotation.x (anchor.z = 0) also splits into a Null + Sprite pivot pair
    // so GE 3.10 SpriteComponent rotates around the authored top-edge anchor instead of quad center.
    const offCenterXY3DScene: IRScene = {
      format: 'animation-ir',
      schemaVersion: ANIMATION_IR_SCHEMA_VERSION,
      entryCompositionId: 'root',
      assets: [],
      compositions: [{
        id: 'root',
        name: 'Root',
        width: 400,
        height: 400,
        frameRate: 30,
        inPoint: 0,
        outPoint: 30,
        endBehavior: IREndBehavior.Freeze,
        layers: [{
          id: 'hinged-card',
          name: 'hinged-card',
          type: 'solid',
          visible: true,
          time: { inFrame: 0, outFrame: 30 },
          content: { color: [1, 0.8, 0.2, 1] },
          localBounds: { x: 0, y: 0, width: 400, height: 2400 },
          transform: {
            anchor: { type: 'static', value: [200, 0, 0] },
            position: { type: 'static', value: [200, 200, 0] },
            rotation: { x: { type: 'static', value: 80 } },
          },
        }],
      }],
    };
    const exportedXY3D = convertIRToGE(offCenterXY3DScene);

    expect(exportedXY3D.scene.items).toHaveLength(2);
    const xyNullPivot = exportedXY3D.scene.items.find(item => item.type === ItemType.null)!;
    const xyVisualChild = exportedXY3D.scene.items.find(item => item.type === ItemType.sprite)!;

    expect(xyNullPivot.transform?.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(xyVisualChild.parentId).toBe(xyNullPivot.id);
    expect(xyVisualChild.transform?.position.y).toBeCloseTo(-1200 * ratio, 5);
    const reimportedXY3D = getIRSceneEntryComposition(importGEScene(exportedXY3D.scene).scene).layers[0];

    expect(reimportedXY3D.transform?.anchor?.value[0]).toBeCloseTo(200, 2);
    expect(reimportedXY3D.transform?.anchor?.value[1]).toBeCloseTo(0, 2);

    // Continuous spatial Bezier `k1.spatialIn` Z bulge is accounted for in depth envelope estimation.
    expect(estimateMaxCompositionPositiveDepthPx({
      width: 400,
      height: 400,
      frameRate: 30,
      layers: [{
        id: 'bezier-bulge',
        type: 'null',
        visible: true,
        time: { inFrame: 0, outFrame: 30 },
        transform: {
          position: {
            type: 'keyframed',
            keyframes: [
              { frame: 0, value: [200, 200, 0] },
              { frame: 30, value: [200, 200, 0], spatialIn: [0, 0, 2500] },
            ],
          },
        },
      }],
    })).toBeGreaterThanOrEqual(2500);
  });
});
