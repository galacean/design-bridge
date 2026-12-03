import { describe, expect, it } from 'vitest';
import {
  convertLottieToIR,
  updateLottieToIRPreservedData,
  type LottieJSON,
  type LottieToIRPreservedDataChange,
} from '@galacean/lottie-ir';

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

describe('LottieToIRPreservedData extraction and reconciliation', () => {
  it('captures document metadata, unmapped layers, expressions, separated position, and synthetic parent markers', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const rootComp = imported.scene.compositions[0];
    const binding = imported.preservedData.compositionBindings[rootComp.id];

    expect(rootComp.layers.length).toBe(4);
    expect(imported.preservedData.sourceDocument?.v).toBe('5.7.6');
    expect(imported.preservedData.sourceDocument?.meta).toEqual({ g: 'custom-exporter' });
    expect(imported.preservedData.sourceDocument?.markers).toEqual([{ cm: 'intro', tm: 0, dr: 15 }]);
    expect(imported.preservedData.sourceDocument?.unmappedAssets).toHaveLength(1);
    expect(binding?.unmappedLayers).toHaveLength(1);

    const headlineLayer = rootComp.layers.find(layer => layer.name === 'headline');
    const headlineData = headlineLayer == null ? undefined : binding?.layerDataById[headlineLayer.id];

    expect(headlineData?.transform?.position?.['s']).toBe(true);
    expect(headlineData?.transform?.opacity?.['x']).toBe('var $bm_rt = 90;');
    expect(headlineData?.textData).toBeDefined();

    const syntheticEntries = Object.values(binding?.layerDataById ?? {}).filter(
      data => data.syntheticParentForLayerId != null,
    );

    expect(syntheticEntries).toHaveLength(1);
  });

  it('invalidates only edited fields during updateLottieToIRPreservedData and keeps unrelated preserved fields', () => {
    const imported = convertLottieToIR(makeRichSourceLottie());
    const edited = structuredClone(imported.scene);
    const changes: LottieToIRPreservedDataChange[] = [];
    const rootCompId = edited.compositions[0].id;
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
      compositionId: rootCompId,
      layerId: headlineLayer.id,
      field: 'transform.position',
    });

    const reconciledHeadline = reconciled.compositionBindings[rootCompId]?.layerDataById[headlineLayer.id];

    expect(reconciledHeadline?.transform?.position).toBeUndefined();
    expect(reconciledHeadline?.transform?.opacity?.['x']).toBe('var $bm_rt = 90;');
    expect(reconciledHeadline?.textData).toBeDefined();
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

    expect(() => updateLottieToIRPreservedData(imported.scene, imported.scene, tampered)).toThrowError(TypeError);
  });

  it('supports precomposition assets whose id is "root" without colliding with the root animation binding', () => {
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
    const bindings = Object.values(imported.preservedData.compositionBindings);

    expect(bindings.filter(item => item.sourceKind === 'root')).toHaveLength(1);
    expect(bindings.find(item => item.sourceKind === 'precomp')).toMatchObject({
      sourceKind: 'precomp',
      sourceAssetId: 'root',
    });
    expect(() => updateLottieToIRPreservedData(imported.scene, imported.scene, imported.preservedData)).not.toThrow();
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
    const textDoc = ((reconciled.compositionBindings[rootCompId]?.layerDataById[textLayer.id]?.textData?.['d'] as
      Record<string, unknown>)['k'] as Array<Record<string, Record<string, unknown>>>)[0]['s'];

    expect(textDoc['ps']).toEqual([25, 20]);
    expect(textDoc['sz']).toEqual([320, 80]);
    expect(changes).toEqual([
      { compositionId: rootCompId, layerId: textLayer.id, field: 'textData.d.k.s.ps' },
      { compositionId: rootCompId, layerId: textLayer.id, field: 'textData.d.k.s.sz' },
    ]);

    // Point-text localBounds edit invalidates textData cleanly and notifies onChange.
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
    const keyframes = (reconciled.compositionBindings[rootCompId]?.layerDataById[textLayer.id]?.textData?.['d'] as
      Record<string, unknown>)['k'] as Array<Record<string, Record<string, unknown>>>;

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
    const existingTopDownIds = rootComp.layers.map(layer => layer.id).toReversed();

    rootComp.layers.push({
      id: 'unmapped:0',
      name: 'new-top-layer',
      type: 'null',
      time: { inFrame: 0, outFrame: 60 },
      visible: true,
    });

    const reconciled = updateLottieToIRPreservedData(imported.scene, edited, imported.preservedData);
    const order = reconciled.compositionBindings[rootComp.id]?.sourceLayerOrder;

    expect(order).toEqual([
      { kind: 'unmapped', slotKey: 'unmapped:0' },
      { kind: 'layer', layerId: 'unmapped:0' },
      ...existingTopDownIds.map(layerId => ({ kind: 'layer' as const, layerId })),
    ]);
  });
});
