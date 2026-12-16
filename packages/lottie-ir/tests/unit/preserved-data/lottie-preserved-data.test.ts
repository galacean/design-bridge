import { describe, expect, it } from 'vitest';
import {
  convertIRToLottie,
  convertLottieToIR,
  type LottieJSON,
} from '@galacean/lottie-ir';
import {
  updateLottieToIRPreservedData,
  type LottieToIRPreservedDataChange,
} from '../../../src/update-preserved-data';
import { validateLottieSchema } from '../../helpers/lottie-schema';

function makeRichSourceLottie(): LottieJSON {
  return {
    v: '5.7.6',
    fr: 30,
    ip: 0,
    op: 60,
    w: 400,
    h: 300,
    nm: 'rich-round-trip',
    meta: { g: 'custom-exporter' },
    markers: [{ cm: 'intro', tm: 0, dr: 15 }],
    fonts: {
      list: [{ fName: 'Roboto-Bold', fFamily: 'Roboto', fStyle: 'Bold', ascent: 75 }],
    },
    assets: [
      { id: 'unused-img', w: 64, h: 64, u: 'img/', p: 'unused.png', e: 0 },
    ],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 13,
        nm: 'camera-unmapped',
        pe: { a: 0, k: 800 },
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [200, 150, -800] },
          a: { a: 0, k: [200, 150, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ip: 0,
        op: 60,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 5,
        nm: 'headline',
        sr: 1,
        ks: {
          o: { a: 0, k: 100, x: 'var $bm_rt = 90;' },
          r: { a: 0, k: 0 },
          p: {
            s: true,
            x: { a: 0, k: 200 },
            y: { a: 0, k: 80 },
          },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ao: 0,
        t: {
          d: {
            k: [{
              t: 0,
              s: { s: 28, f: 'Roboto-Bold', t: 'Hello', j: 2, tr: 0, lh: 34, fc: [1, 1, 1] },
            }],
          },
          p: {},
          m: { g: 1, a: { a: 0, k: [0, 0] } },
          a: [],
        },
        ip: 0,
        op: 60,
        st: 0,
        bm: 0,
      },
      {
        ddd: 0,
        ind: 3,
        ty: 4,
        nm: 'trimmed-shape',
        parent: 4,
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [0, 0, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ao: 0,
        shapes: [
          {
            ty: 'gr',
            it: [
              { ty: 'rc', d: 1, s: { a: 0, k: [80, 80] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 8 } },
              { ty: 'tm', s: { a: 0, k: 0 }, e: { a: 0, k: 50 }, o: { a: 0, k: 0 }, m: 1 },
              { ty: 'st', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 4 }, lc: 2, lj: 2 },
              {
                ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
        bm: 0,
      },
      {
        ddd: 0,
        ind: 4,
        ty: 3,
        nm: 'short-lived-parent',
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [120, 150, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ao: 0,
        ip: 10,
        op: 30,
        st: 0,
        bm: 0,
      },
    ],
  } as unknown as LottieJSON;
}

describe('LottieToIRPreservedData round-trip and reconciliation', () => {
  it('preserves unmapped layers, expressions, separated position, text, shapes, and elides synthetic parent nulls', () => {
    const source = makeRichSourceLottie();
    const imported = convertLottieToIR(source);

    // Imported IR synthesized a private helper null because child [0,60) outlives parent [10,30).
    expect(imported.scene.compositions[0].layers.length).toBe(4);

    const exported = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const schemaReport = validateLottieSchema(exported.animation);

    expect(schemaReport.errorCount, JSON.stringify(schemaReport.issues)).toBe(0);
    // Synthetic helper null is elided; original 4 layers (including unmapped camera) are restored in exact order!
    expect(exported.animation.layers.map(layer => layer.nm)).toEqual([
      'camera-unmapped',
      'headline',
      'trimmed-shape',
      'short-lived-parent',
    ]);
    expect(exported.animation.v).toBe('5.7.6');
    expect(exported.animation.meta).toEqual({ g: 'custom-exporter' });
    expect(exported.animation.markers).toEqual([{ cm: 'intro', tm: 0, dr: 15 }]);
    expect(exported.animation.fonts?.list?.[0]?.fName).toBe('Roboto-Bold');
    expect(exported.animation.assets?.some(asset => asset.id === 'unused-img')).toBe(true);

    const headline = exported.animation.layers[1] as unknown as Record<string, unknown>;
    const trimmedShape = exported.animation.layers[2] as unknown as Record<string, unknown>;

    expect((headline['ks'] as Record<string, Record<string, unknown>>)['p']['s']).toBe(true);
    expect((headline['ks'] as Record<string, Record<string, unknown>>)['o']['x']).toBe('var $bm_rt = 90;');
    expect(trimmedShape['parent']).toBe(4);
  });

  it('invalidates only edited fields during updateLottieToIRPreservedData and keeps unrelated preserved fields', () => {
    const source = makeRichSourceLottie();
    const imported = convertLottieToIR(source);
    const edited = structuredClone(imported.scene);
    const changes: LottieToIRPreservedDataChange[] = [];

    const headlineLayer = edited.compositions[0].layers.find(layer => layer.name === 'headline');

    if (headlineLayer == null) {
      throw new Error('Expected headline layer');
    }
    headlineLayer.transform = {
      ...headlineLayer.transform,
      position: { type: 'static', value: [320, 180, 0] },
    };

    const reconciled = updateLottieToIRPreservedData(
      imported.scene,
      edited,
      imported.preservedData,
      { onChange: change => changes.push(change) },
    );

    expect(changes).toContainEqual({
      compositionId: edited.compositions[0].id,
      layerId: headlineLayer.id,
      field: 'transform.position',
    });

    const exported = convertIRToLottie(edited, { preservedData: reconciled });
    const headlineOut = exported.animation.layers.find(layer => layer.nm === 'headline') as unknown as Record<string, unknown>;
    const ks = headlineOut['ks'] as Record<string, Record<string, unknown>>;

    // Edited position now uses the new combined IR coordinate, while unedited opacity expression and text stay intact!
    expect(ks['p']).toEqual({ a: 0, k: [320, 180, 0] });
    expect(ks['o']['x']).toBe('var $bm_rt = 90;');
    expect(headlineOut['ty']).toBe(5);
  });

  it('rejects incompatible preservedData against mismatched scenes', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const tampered = structuredClone(imported.preservedData);

    tampered.compositionBindings['non-existent-comp'] = {
      sourceKind: 'precomp',
      sourceAssetId: 'ghost',
      sourceLayerOrder: [],
      layerDataById: {},
    };

    expect(() => convertIRToLottie(imported.scene, { preservedData: tampered })).toThrowError(TypeError);
  });

  it('supports precomposition assets whose id is "root" across full Lottie -> IR -> Lottie round-trip', () => {
    const lottieWithRootPrecomp = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 200,
      h: 200,
      nm: 'entry-doc',
      assets: [
        {
          id: 'root',
          w: 100,
          h: 100,
          layers: [
            {
              ddd: 0,
              ind: 1,
              ty: 1,
              nm: 'inner-solid',
              sw: 100,
              sh: 100,
              sc: '#ff0000',
              ks: {
                o: { a: 0, k: 100 },
                r: { a: 0, k: 0 },
                p: { a: 0, k: [50, 50, 0] },
                a: { a: 0, k: [50, 50, 0] },
                s: { a: 0, k: [100, 100, 100] },
              },
              ip: 0,
              op: 30,
              st: 0,
            },
          ],
        },
      ],
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 0,
          nm: 'precomp-instance',
          refId: 'root',
          w: 100,
          h: 100,
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [100, 100, 0] },
            a: { a: 0, k: [50, 50, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(lottieWithRootPrecomp);
    const exported = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });

    expect(exported.animation.assets?.some(asset => asset.id === 'root')).toBe(true);
    expect((exported.animation.layers[0] as unknown as Record<string, unknown>)['refId']).toBe('root');
  });

  it('reconciles paragraph text ps/sz and point-text textData when localBounds changes', () => {
    const paragraphLottie = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 400,
      h: 300,
      fonts: {
        list: [{ fName: 'Roboto-Regular', fFamily: 'Roboto', fStyle: 'Regular' }],
      },
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 5,
          nm: 'box-text',
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [40, 60, 0] },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          t: {
            d: {
              k: [{
                t: 0,
                s: {
                  s: 20,
                  f: 'Roboto-Regular',
                  t: 'Paragraph',
                  j: 0,
                  tr: 0,
                  lh: 24,
                  fc: [1, 1, 1],
                  ps: [10, 20],
                  sz: [200, 80],
                },
              }],
            },
            p: {},
            m: { g: 1, a: { a: 0, k: [0, 0] } },
            a: [],
          },
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(paragraphLottie);
    const edited = structuredClone(imported.scene);
    const rootCompId = edited.compositions[0].id;
    const textLayer = edited.compositions[0].layers[0];
    const changes: LottieToIRPreservedDataChange[] = [];

    textLayer.localBounds = { x: 25, y: 20, width: 320, height: 80 };

    const reconciled = updateLottieToIRPreservedData(
      imported.scene,
      edited,
      imported.preservedData,
      { onChange: change => changes.push(change) },
    );
    const exported = convertIRToLottie(edited, { preservedData: reconciled });
    const textDoc = (((exported.animation.layers[0] as unknown as Record<string, Record<string, unknown>>)['t']['d'] as
      Record<string, unknown>)['k'] as Array<Record<string, Record<string, unknown>>>)[0]['s'];

    expect(textDoc['ps']).toEqual([25, 20]);
    expect(textDoc['sz']).toEqual([320, 80]);
    expect(changes).toEqual([
      { compositionId: rootCompId, layerId: textLayer.id, field: 'textData.d.k.s.ps' },
      { compositionId: rootCompId, layerId: textLayer.id, field: 'textData.d.k.s.sz' },
    ]);

    const pointImported = convertLottieToIR(makeRichSourceLottie());
    const pointEdited = structuredClone(pointImported.scene);
    const pointCompId = pointEdited.compositions[0].id;
    const headline = pointEdited.compositions[0].layers.find(layer => layer.name === 'headline')!;
    const pointChanges: LottieToIRPreservedDataChange[] = [];

    headline.localBounds = { x: 0, y: 0, width: 260, height: 48 };
    const pointReconciled = updateLottieToIRPreservedData(
      pointImported.scene,
      pointEdited,
      pointImported.preservedData,
      { onChange: change => pointChanges.push(change) },
    );

    expect(pointReconciled.compositionBindings[pointCompId]?.layerDataById[headline.id]?.textData).toBeUndefined();
    expect(pointChanges).toContainEqual({
      compositionId: pointCompId,
      layerId: headline.id,
      field: 'textData',
    });
  });

  it('preserves multi-keyframe text box size and unedited axis defaults when only localBounds.x is edited', () => {
    const animatedBoxLottie = {
      v: '5.7.6',
      fr: 30,
      ip: 0,
      op: 30,
      w: 400,
      h: 300,
      fonts: {
        list: [{ fName: 'Roboto-Regular', fFamily: 'Roboto', fStyle: 'Regular' }],
      },
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 5,
          nm: 'animated-box-text',
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [40, 60, 0] },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          t: {
            d: {
              k: [
                {
                  t: 0,
                  s: {
                    s: 20,
                    f: 'Roboto-Regular',
                    t: 'Frame 0',
                    j: 0,
                    tr: 0,
                    lh: 24,
                    fc: [1, 1, 1],
                    ps: [10, 20],
                    sz: [200, 80],
                  },
                },
                {
                  t: 10,
                  s: {
                    s: 20,
                    f: 'Roboto-Regular',
                    t: 'Frame 10',
                    j: 0,
                    tr: 0,
                    lh: 24,
                    fc: [1, 1, 1],
                    ps: [10, 50],
                    sz: [300, 120],
                  },
                },
                {
                  t: 20,
                  s: {
                    s: 20,
                    f: 'Roboto-Regular',
                    t: 'Frame 20 omitted ps',
                    j: 0,
                    tr: 0,
                    lh: 24,
                    fc: [1, 1, 1],
                    sz: [240, 90],
                  },
                },
              ],
            },
            p: {},
            m: { g: 1, a: { a: 0, k: [0, 0] } },
            a: [],
          },
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(animatedBoxLottie);
    const edited = structuredClone(imported.scene);
    const rootCompId = edited.compositions[0].id;
    const textLayer = edited.compositions[0].layers[0];
    const changes: LottieToIRPreservedDataChange[] = [];

    textLayer.localBounds = { ...textLayer.localBounds!, x: 25 };

    const reconciled = updateLottieToIRPreservedData(
      imported.scene,
      edited,
      imported.preservedData,
      { onChange: change => changes.push(change) },
    );
    const exported = convertIRToLottie(edited, { preservedData: reconciled });
    const keyframes = (((exported.animation.layers[0] as unknown as Record<string, Record<string, unknown>>)['t']['d'] as
      Record<string, unknown>)['k'] as Array<Record<string, Record<string, unknown>>>);

    expect(keyframes[0]['s']['ps']).toEqual([25, 20]);
    expect(keyframes[1]['s']['ps']).toEqual([25, 50]);
    expect(keyframes[2]['s']['ps']).toEqual([25, 0]);
    expect(keyframes[0]['s']['sz']).toEqual([200, 80]);
    expect(keyframes[1]['s']['sz']).toEqual([300, 120]);
    expect(keyframes[2]['s']['sz']).toEqual([240, 90]);
    expect(changes).toEqual([
      { compositionId: rootCompId, layerId: textLayer.id, field: 'textData.d.k.s.ps' },
    ]);
  });

  it('keeps unmapped stack slots and existing layers intact when a newly added IR layer reuses a slotKey id', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const edited = structuredClone(imported.scene);
    const rootComp = edited.compositions[0];

    rootComp.layers.push({
      id: 'unmapped:0',
      name: 'new-top-solid',
      type: 'solid',
      time: { inFrame: 0, outFrame: 60 },
      visible: true,
      localBounds: { x: 0, y: 0, width: 50, height: 50 },
      content: { color: [1, 0, 0, 1] },
    });

    const exported = convertIRToLottie(edited, { preservedData: imported.preservedData });

    expect(exported.animation.layers.map(layer => layer.nm)).toEqual([
      'camera-unmapped',
      'new-top-solid',
      'headline',
      'trimmed-shape',
      'short-lived-parent',
    ]);
  });

  it('keeps synthetic ancestor helper instead of emitting a dangling parent ind when source parent layer is deleted', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const edited = structuredClone(imported.scene);
    const rootComp = edited.compositions[0];

    rootComp.layers = rootComp.layers.filter(layer => layer.name !== 'short-lived-parent');

    const exported = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const trimmedShape = exported.animation.layers.find(layer => layer.nm === 'trimmed-shape');
    const helperLayer = exported.animation.layers.find(layer => layer.ind === trimmedShape?.parent);

    expect(trimmedShape?.parent).toBeDefined();
    expect(helperLayer).toMatchObject({
      ty: 3,
      ip: 0,
      op: 60,
    });
    expect(exported.animation.layers.some(layer => layer.nm === 'short-lived-parent')).toBe(false);
  });

  it('rebinds track mattes by layer identity when reordered and clears stale td when matte is removed', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [50, 50, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const matteSource = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        { ddd: 0, ind: 1, ty: 1, nm: 'mask', sw: 100, sh: 100, sc: '#fff', td: 1, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 1, nm: 'target', sw: 100, sh: 100, sc: '#f00', tt: 1, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 3, ty: 1, nm: 'other', sw: 100, sh: 100, sc: '#0f0', ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(matteSource);
    const reordered = structuredClone(imported.scene);
    const byName = new Map(reordered.compositions[0].layers.map(l => [l.name, l] as const));

    expect(byName.get('mask')?.visible).toBe(false);
    // IR layers are back-to-front: `[target, other, mask]` exports top-to-bottom as `[mask, other, target]`.
    reordered.compositions[0].layers = [byName.get('target')!, byName.get('other')!, byName.get('mask')!];

    const exported = convertIRToLottie(reordered, { preservedData: imported.preservedData });

    expect(validateLottieSchema(exported.animation).errorCount).toBe(0);
    expect(exported.animation.layers.map(l => l.nm)).toEqual(['mask', 'other', 'target']);

    const maskOut = exported.animation.layers[0] as unknown as Record<string, unknown>;
    const otherOut = exported.animation.layers[1] as unknown as Record<string, unknown>;
    const targetOut = exported.animation.layers[2] as unknown as Record<string, unknown>;

    expect(maskOut['td']).toBe(1);
    expect(maskOut['hd']).toBeUndefined();
    expect(otherOut['td']).toBeUndefined();
    expect(targetOut['tt']).toBe(1);
    expect(targetOut['tp']).toBe(maskOut['ind']);

    const reimported = convertLottieToIR(exported.animation);
    const reimportedTarget = reimported.scene.compositions[0].layers.find(l => l.name === 'target')!;
    const reimportedMask = reimported.scene.compositions[0].layers.find(l => l.name === 'mask')!;

    expect(reimportedTarget.matte?.sourceLayerId).toBe(reimportedMask.id);

    // Clearing target.matte removes stale `td` from mask (mask stays hidden via `hd: true` until made visible).
    const unmasked = structuredClone(reordered);

    delete unmasked.compositions[0].layers.find(l => l.name === 'target')!.matte;
    const unmaskedExport = convertIRToLottie(unmasked, { preservedData: imported.preservedData });
    const unmaskedMaskOut = unmaskedExport.animation.layers.find(l => l.nm === 'mask') as unknown as Record<string, unknown>;

    expect(unmaskedMaskOut['td']).toBeUndefined();

    // Hiding a matte source that originally had `td: 0` (visible) must emit `td: 1` without `hd: true`.
    const visibleSourceMatte = structuredClone(matteSource);

    (visibleSourceMatte.layers[0] as unknown as Record<string, unknown>)['td'] = 0;
    const importedVisibleSource = convertLottieToIR(visibleSourceMatte);
    const hiddenInIR = structuredClone(importedVisibleSource.scene);
    const maskLayer = hiddenInIR.compositions[0].layers.find(l => l.name === 'mask')!;

    expect(maskLayer.visible).toBe(true);
    maskLayer.visible = false;
    const exportedHidden = convertIRToLottie(hiddenInIR, { preservedData: importedVisibleSource.preservedData });
    const hiddenMaskOut = exportedHidden.animation.layers.find(
      l => l.nm === 'mask',
    ) as unknown as Record<string, unknown>;

    expect(hiddenMaskOut['td']).toBe(1);
    expect(hiddenMaskOut['hd']).toBeUndefined();

    // Authored `hd: true` disabled matte source must stay `hd: true` on round-trip instead of resurrecting as `td: 1`.
    const disabledSourceMatte = structuredClone(matteSource);
    const disabledRawSource = disabledSourceMatte.layers[0] as unknown as Record<string, unknown>;

    delete disabledRawSource['td'];
    disabledRawSource['hd'] = true;
    const importedDisabledSource = convertLottieToIR(disabledSourceMatte);
    const roundTrippedDisabled = convertIRToLottie(importedDisabledSource.scene, {
      preservedData: importedDisabledSource.preservedData,
    });
    const disabledOut = roundTrippedDisabled.animation.layers.find(
      l => l.nm === 'mask',
    ) as unknown as Record<string, unknown>;

    expect(disabledOut['hd']).toBe(true);
    expect(disabledOut['td']).toBeUndefined();
  });

  it('invalidates preserved precomp st/sr when child composition frameRate changes', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [50, 50, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const precompLottie = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      assets: [
        {
          id: 'child_comp',
          w: 100,
          h: 100,
          layers: [
            { ddd: 0, ind: 1, ty: 1, nm: 'inner', sw: 100, sh: 100, sc: '#00f', ks, ip: 0, op: 30, st: 0 },
          ],
        },
      ],
      layers: [
        { ddd: 0, ind: 1, ty: 0, nm: 'child-ref', refId: 'child_comp', w: 100, h: 100, sr: 1, st: 0, ks, ip: 0, op: 30 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(precompLottie);
    const edited = structuredClone(imported.scene);
    const childComp = edited.compositions.find(comp => comp.id !== edited.entryCompositionId)!;

    childComp.frameRate = 15;

    const withPreserved = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const withoutPreserved = convertIRToLottie(edited);
    const preservedLayer = withPreserved.animation.layers[0] as unknown as Record<string, unknown>;
    const pureLayer = withoutPreserved.animation.layers[0] as unknown as Record<string, unknown>;

    expect(preservedLayer['sr']).toBe(2);
    expect(preservedLayer['sr']).toBe(pureLayer['sr']);
  });

  it('materializes edited synthetic parent helper without re-parenting onto original parent', () => {
    const ksIdentity = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const source = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 60,
      w: 200,
      h: 200,
      layers: [
        { ddd: 0, ind: 1, ty: 1, nm: 'child', parent: 2, sw: 20, sh: 20, sc: '#f00', ks: ksIdentity, ip: 0, op: 60, st: 0 },
        {
          ddd: 0, ind: 2, ty: 3, nm: 'orig-parent',
          ks: { ...ksIdentity, p: { a: 0, k: [10, 0, 0] } },
          ip: 10, op: 30, st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(source);
    const edited = structuredClone(imported.scene);
    const childIR = edited.compositions[0].layers.find(l => l.name === 'child')!;
    const helperIR = edited.compositions[0].layers.find(l => l.id === childIR.parentId)!;

    helperIR.transform = {
      ...helperIR.transform,
      position: { type: 'static', value: [20, 0, 0] },
    };

    const exported = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const childOut = exported.animation.layers.find(l => l.nm === 'child') as unknown as Record<string, unknown>;
    const helperOut = exported.animation.layers.find(l => l.ind === childOut['parent']) as unknown as Record<string, unknown>;

    expect(helperOut).toBeDefined();
    expect(helperOut['parent']).toBeUndefined();
    expect((helperOut['ks'] as Record<string, unknown>)['p']).toEqual({ a: 0, k: [20, 0, 0] });
    expect((childOut['ks'] as Record<string, unknown>)['p']).toEqual({ a: 0, k: [0, 0, 0] });
  });

  it('preserves embedded data-URL image assets with u prefix and breaks cyclic parent references cleanly', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const cyclicAndDataUrl = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      assets: [{ id: 'img_0', w: 32, h: 32, u: 'images/', p: dataUrl, e: 1 }],
      layers: [
        { ddd: 0, ind: 1, ty: 2, nm: 'img-a', refId: 'img_0', parent: 2, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 3, nm: 'null-b', parent: 1, ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(cyclicAndDataUrl);
    const imgAsset = imported.scene.assets.find(a => a.id === 'img_0');

    expect(imgAsset?.type === 'image' && imgAsset.source).toEqual({
      kind: 'embedded',
      mimeType: 'image/png',
      data: expect.any(String),
    });
    expect(imported.diagnostics.some(d => d.code === 'LOTTIE_CYCLIC_PARENT_BROKEN')).toBe(true);
  });

  it('preserves authored visibility of matte source layers that omit td when referenced via tp', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const visibleSourceDoc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        { ddd: 0, ind: 10, ty: 1, nm: 'visible-source', sw: 100, sh: 100, sc: '#ffffff', ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 20, ty: 1, nm: 'consumer', sw: 100, sh: 100, sc: '#ff0000', tt: 1, tp: 10, ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(visibleSourceDoc);
    const exported = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const visibleOut = exported.animation.layers.find(l => l.nm === 'visible-source') as unknown as Record<string, unknown>;
    const consumerOut = exported.animation.layers.find(l => l.nm === 'consumer') as unknown as Record<string, unknown>;

    expect(visibleOut['td']).toBeUndefined();
    expect(consumerOut['tt']).toBe(1);
    expect(consumerOut['tp']).toBe(visibleOut['ind']);
  });

  it('preserves matte consumer bindings to unmapped matte sources across round-trip and layer reordering', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const unmappedSourceDoc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        { ddd: 0, ind: 1, ty: 13, nm: 'unmapped-matte', td: 1, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 1, nm: 'masked-solid', sw: 100, sh: 100, sc: '#00ff00', tt: 1, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 3, ty: 1, nm: 'spacer', sw: 50, sh: 50, sc: '#0000ff', ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(unmappedSourceDoc);
    const uneditedRoundTrip = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const unmappedOut = uneditedRoundTrip.animation.layers.find(l => l.nm === 'unmapped-matte') as unknown as Record<string, unknown>;
    const maskedOut = uneditedRoundTrip.animation.layers.find(l => l.nm === 'masked-solid') as unknown as Record<string, unknown>;

    expect(unmappedOut['td']).toBe(1);
    expect(maskedOut['tt']).toBe(1);

    const reorderedScene = {
      ...imported.scene,
      compositions: imported.scene.compositions.map(comp => ({
        ...comp,
        layers: [...comp.layers].reverse(),
      })),
    };
    const reorderedRoundTrip = convertIRToLottie(reorderedScene, { preservedData: imported.preservedData });
    const unmappedReordered = reorderedRoundTrip.animation.layers.find(l => l.nm === 'unmapped-matte') as unknown as Record<string, unknown>;
    const maskedReordered = reorderedRoundTrip.animation.layers.find(l => l.nm === 'masked-solid') as unknown as Record<string, unknown>;

    expect(maskedReordered['tt']).toBe(1);
    expect(maskedReordered['tp']).toBe(unmappedReordered['ind']);
  });

  it('breaks cyclic precomposition references and reports unsupported precomp time remapping', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const doc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      assets: [
        {
          id: 'comp_a',
          layers: [{ ddd: 0, ind: 1, ty: 0, nm: 'to-b', refId: 'comp_b', w: 100, h: 100, ks, ip: 0, op: 30, st: 0 }],
        },
        {
          id: 'comp_b',
          layers: [{ ddd: 0, ind: 1, ty: 0, nm: 'to-a', refId: 'comp_a', w: 100, h: 100, ks, ip: 0, op: 30, st: 0 }],
        },
      ],
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 0,
          nm: 'root-precomp',
          refId: 'comp_a',
          w: 100,
          h: 100,
          tm: { a: 0, k: 0.5 },
          ks,
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(doc);

    expect(imported.diagnostics.some(d => d.code === 'LOTTIE_CYCLIC_PRECOMP_BROKEN')).toBe(true);
    expect(imported.diagnostics.some(d => d.code === 'LOTTIE_UNSUPPORTED_TIME_REMAP')).toBe(true);
  });

  it('deduplicates coincident keyframe timestamps by keeping the effective outgoing segment', () => {
    const doc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 3,
          nm: 'dup-kf-null',
          ks: {
            o: {
              a: 1,
              k: [
                { t: 0, s: [20], o: { x: [0.2], y: [0.2] }, i: { x: [0.8], y: [0.8] } },
                { t: 10, s: [50], o: { x: [0.2], y: [0.2] }, i: { x: [0.8], y: [0.8] } },
                { t: 10, s: [80], o: { x: [0.2], y: [0.2] }, i: { x: [0.8], y: [0.8] } },
                { t: 20, s: [100] },
              ],
            },
            r: { a: 0, k: 0 },
            p: { a: 0, k: [0, 0, 0] },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          ip: 0,
          op: 30,
          st: 0,
        },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(doc);
    const rootComp = imported.scene.compositions.find(c => c.id === imported.scene.entryCompositionId);
    const layer = rootComp?.layers[0];

    expect(layer?.transform?.opacity?.type).toBe('keyframed');
    if (layer?.transform?.opacity?.type === 'keyframed') {
      expect(layer.transform.opacity.keyframes.map(kf => kf.frame)).toEqual([0, 10, 20]);
      expect(layer.transform.opacity.keyframes[1]?.value).toBeCloseTo(0.8, 5);
    }
  });

  it('deduplicates unedited multi-size precomp variants on round-trip and splits independently edited variants', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const doc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 300,
      h: 300,
      assets: [
        {
          id: 'shared_comp',
          layers: [
            { ddd: 0, ind: 1, ty: 1, nm: 'inner-solid', sw: 200, sh: 100, sc: '#00aa00', ks, ip: 0, op: 30, st: 0 },
          ],
        },
      ],
      layers: [
        { ddd: 0, ind: 1, ty: 0, nm: 'inst-a', refId: 'shared_comp', w: 100, h: 80, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 0, nm: 'inst-b', refId: 'shared_comp', w: 200, h: 100, ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(doc);
    const unedited = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const uneditedPrecompAssets = (unedited.animation.assets ?? []).filter(a => 'layers' in a);
    const instA = unedited.animation.layers.find(l => l.nm === 'inst-a') as unknown as Record<string, unknown>;
    const instB = unedited.animation.layers.find(l => l.nm === 'inst-b') as unknown as Record<string, unknown>;

    expect(uneditedPrecompAssets).toHaveLength(1);
    expect(instA['refId']).toBe('shared_comp');
    expect(instB['refId']).toBe('shared_comp');
    expect(instA['w']).toBe(100);
    expect(instA['h']).toBe(80);
    expect(instB['w']).toBe(200);
    expect(instB['h']).toBe(100);

    // Edit only the second precomp variant's solid color -> exports two distinct precomp assets.
    const edited = structuredClone(imported.scene);
    const largeVariant = edited.compositions.find(c => c.id !== edited.entryCompositionId && c.width === 200)!;
    const innerLayer = largeVariant.layers[0];

    if (innerLayer.type === 'solid') {
      innerLayer.content.color = [0, 0, 1, 1];
    }
    const splitExport = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const splitPrecompAssets = (splitExport.animation.assets ?? []).filter(a => 'layers' in a);

    expect(splitPrecompAssets).toHaveLength(2);
  });

  it('automatically reconciles multi-field and layer-order edits when original preservedData is passed to convertIRToLottie', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const mutated = structuredClone(imported.scene);
    const rootComp = mutated.compositions.find(c => c.id === mutated.entryCompositionId)!;
    const headline = rootComp.layers.find(l => l.name === 'headline')!;
    const trimmedShape = rootComp.layers.find(l => l.name === 'trimmed-shape')!;

    headline.transform = {
      ...headline.transform,
      position: { type: 'static', value: [410, 260, 0] },
    };
    headline.time = { ...headline.time, inFrame: 5, outFrame: 45 };
    if (trimmedShape.type === 'shape') {
      trimmedShape.content.shapes = [];
    }
    rootComp.layers.reverse();

    const exported = convertIRToLottie(mutated, { preservedData: imported.preservedData });
    const headlineOut = exported.animation.layers.find(l => l.nm === 'headline') as unknown as Record<string, unknown>;
    const ks = headlineOut['ks'] as Record<string, Record<string, unknown>>;
    const visualNamesTopDown = exported.animation.layers
      .map(l => l.nm)
      .filter(nm => nm === 'headline' || nm === 'trimmed-shape' || nm === 'short-lived-parent');

    expect(ks['p']).toEqual({ a: 0, k: [410, 260, 0] });
    expect(ks['o']['x']).toBe('var $bm_rt = 90;');
    expect(headlineOut['ip']).toBe(5);
    expect(headlineOut['op']).toBe(45);
    expect(visualNamesTopDown).toEqual(['short-lived-parent', 'trimmed-shape', 'headline']);
  });

  it('clears preserved hd when a hidden non-matte layer is newly assigned as a track matte source', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const doc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        { ddd: 0, ind: 1, ty: 1, nm: 'hidden-layer', sw: 100, sh: 100, sc: '#ffffff', hd: true, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 1, nm: 'target-layer', sw: 100, sh: 100, sc: '#ff0000', ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(doc);
    const edited = structuredClone(imported.scene);
    const comp = edited.compositions[0];
    const hidden = comp.layers.find(l => l.name === 'hidden-layer')!;
    const target = comp.layers.find(l => l.name === 'target-layer')!;

    target.matte = { sourceLayerId: hidden.id, mode: 'alpha' };

    const exported = convertIRToLottie(edited, { preservedData: imported.preservedData });
    const hiddenOut = exported.animation.layers.find(l => l.nm === 'hidden-layer') as unknown as Record<string, unknown>;
    const targetOut = exported.animation.layers.find(l => l.nm === 'target-layer') as unknown as Record<string, unknown>;

    expect(hiddenOut['hd']).toBeUndefined();
    expect(hiddenOut['td']).toBe(1);
    expect(targetOut['tt']).toBe(1);
  });

  it('emits explicit tp and clears td:1 when toggling an adjacent preserved matte source to visible', () => {
    const ks = {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 },
      p: { a: 0, k: [0, 0, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
    };
    const doc = {
      v: '5.7.15',
      fr: 30,
      ip: 0,
      op: 30,
      w: 100,
      h: 100,
      layers: [
        { ddd: 0, ind: 1, ty: 1, nm: 'mask-source', sw: 100, sh: 100, sc: '#ffffff', td: 1, ks, ip: 0, op: 30, st: 0 },
        { ddd: 0, ind: 2, ty: 1, nm: 'masked-target', sw: 100, sh: 100, sc: '#ff0000', tt: 1, ks, ip: 0, op: 30, st: 0 },
      ],
    } as unknown as LottieJSON;

    const imported = convertLottieToIR(doc);
    const edited = structuredClone(imported.scene);
    const mask = edited.compositions[0].layers.find(l => l.name === 'mask-source')!;

    mask.visible = true;

    const changes: Array<{ layerId?: string; field: string }> = [];
    const updatedPreserved = updateLottieToIRPreservedData(imported.scene, edited, imported.preservedData, {
      onChange: change => changes.push({ layerId: change.layerId, field: change.field }),
    });
    const exported = convertIRToLottie(edited, { preservedData: updatedPreserved });
    const maskOut = exported.animation.layers.find(l => l.nm === 'mask-source') as unknown as Record<string, unknown>;
    const targetOut = exported.animation.layers.find(l => l.nm === 'masked-target') as unknown as Record<string, unknown>;

    expect(changes.some(c => c.layerId === mask.id && c.field === 'td')).toBe(true);
    expect(maskOut['td']).toBeUndefined();
    expect(targetOut['tt']).toBe(1);
    expect(targetOut['tp']).toBe(maskOut['ind']);
  });
});
