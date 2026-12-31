import { describe, expect, it } from 'vitest';
import type { IRAnimatedProperty, IRKeyframe, IRShapeLayer, IRVec3 } from '@galacean/animation-ir';
import { convertIRToLottie, convertLottieToIR, type LottieJSON } from '../../../src/index';
import { sampleIRScalarAtFrame, sampleIRPropertyAtFrame } from '../../../src/common/ir-property-sampling';

function createBaseLottie(layers: Record<string, unknown>[], overrides?: Record<string, unknown>): LottieJSON {
  return {
    v: '5.12.0',
    fr: 30,
    ip: 0,
    op: 60,
    w: 500,
    h: 500,
    nm: 'Main',
    ddd: 0,
    assets: [],
    layers,
    ...overrides,
  } as unknown as LottieJSON;
}

function createSolidLayer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ddd: 0,
    ind: 1,
    ty: 1,
    nm: 'Solid',
    sr: 1,
    ks: {
      o: { a: 0, k: 100 },
      r: { a: 0, k: 0 },
      p: { a: 0, k: [250, 250, 0] },
      a: { a: 0, k: [50, 50, 0] },
      s: { a: 0, k: [100, 100, 100] },
    },
    sc: '#ff0000',
    sw: 100,
    sh: 100,
    ip: 0,
    op: 60,
    st: 0,
    ...overrides,
  };
}

function sampleVec3(prop: IRAnimatedProperty<IRVec3> | undefined, frame: number): IRVec3 {
  return sampleIRPropertyAtFrame(
    prop,
    [0, 0, 0],
    frame,
    (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    v => [v[0], v[1], v[2]],
  );
}

describe('Lottie expression evaluation and baking', () => {
  it('bakes loopOut cycle, pingpong, offset, and continue modes accurately', () => {
    const makeLoopedLayer = (ind: number, nm: string, expr: string) =>
      createSolidLayer({
        ind,
        nm,
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0], o: { x: [0.333], y: [0.333] }, i: { x: [0.667], y: [0.667] } },
              { t: 10, s: [90] },
            ],
            x: expr,
          },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      });

    const lottie = createBaseLottie([
      makeLoopedLayer(1, 'cycle', "var $bm_rt;\n$bm_rt = loopOut('cycle', 0);"),
      makeLoopedLayer(2, 'pingpong', "var $bm_rt;\n$bm_rt = loopOut('pingpong');"),
      makeLoopedLayer(3, 'offset', "var $bm_rt;\n$bm_rt = loopOut('offset');"),
      makeLoopedLayer(4, 'continue', "var $bm_rt;\n$bm_rt = loopOut('continue');"),
    ], { op: 30 });

    const result = convertLottieToIR(lottie);

    expect(result.diagnostics.filter(d => d.code === 'LOTTIE_UNSUPPORTED_EXPRESSION')).toHaveLength(0);

    const layers = result.scene.compositions[0].layers;
    const byName = new Map(layers.map(layer => [layer.name, layer] as const));

    const cycleR = byName.get('cycle')?.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(cycleR, 0, 5)).toBeCloseTo(45, 0);
    expect(sampleIRScalarAtFrame(cycleR, 0, 15)).toBeCloseTo(45, 0);
    expect(sampleIRScalarAtFrame(cycleR, 0, 25)).toBeCloseTo(45, 0);
    // Discontinuous cycle wrap preserves jump via `endValue`.
    expect(cycleR?.type).toBe('keyframed');
    expect((cycleR as { keyframes: IRKeyframe<number>[] }).keyframes.some(kf => kf.endValue != null)).toBe(true);

    const pingpongR = byName.get('pingpong')?.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(pingpongR, 0, 10)).toBeCloseTo(90, 0);
    expect(sampleIRScalarAtFrame(pingpongR, 0, 15)).toBeCloseTo(45, 0);
    expect(sampleIRScalarAtFrame(pingpongR, 0, 20)).toBeCloseTo(0, 0);
    expect(sampleIRScalarAtFrame(pingpongR, 0, 25)).toBeCloseTo(45, 0);

    const offsetR = byName.get('offset')?.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(offsetR, 0, 15)).toBeCloseTo(135, 0);
    expect(sampleIRScalarAtFrame(offsetR, 0, 25)).toBeCloseTo(225, 0);

    const continueR = byName.get('continue')?.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(continueR, 0, 20)).toBeCloseTo(180, 0);
    expect(sampleIRScalarAtFrame(continueR, 0, 30)).toBeCloseTo(270, 0);
  });

  it('bakes loopIn and loopOutDuration with negative starting keyframe times', () => {
    const lottie = createBaseLottie([
      createSolidLayer({
        ind: 1,
        nm: 'loopInPingpong',
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 20, s: [0] },
              { t: 30, s: [100] },
            ],
            x: "loopIn('pingpong')",
          },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
      createSolidLayer({
        ind: 2,
        nm: 'negativeStartCycle',
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: -5, s: [0], o: { x: [0.333], y: [0] }, i: { x: [0.667], y: [1] } },
              { t: 5, s: [10], o: { x: [0.333], y: [0] }, i: { x: [0.667], y: [1] } },
              { t: 15, s: [0] },
            ],
            x: "var $bm_rt;\n$bm_rt = loopOut('cycle', 0);",
          },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
    ], { op: 40 });

    const result = convertLottieToIR(lottie);

    expect(result.diagnostics).toHaveLength(0);
    const byName = new Map(result.scene.compositions[0].layers.map(layer => [layer.name, layer] as const));

    const loopInR = byName.get('loopInPingpong')?.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(loopInR, 0, 15)).toBeCloseTo(50, 0);
    expect(sampleIRScalarAtFrame(loopInR, 0, 10)).toBeCloseTo(100, 0);
    expect(sampleIRScalarAtFrame(loopInR, 0, 5)).toBeCloseTo(50, 0);

    const negCycleR = byName.get('negativeStartCycle')?.transform?.rotation?.z;

    // Period is 20 frames ([-5, 15]): peak 10 repeats at frame 5 and frame 25.
    expect(sampleIRScalarAtFrame(negCycleR, 0, 5)).toBeCloseTo(10, 0);
    expect(sampleIRScalarAtFrame(negCycleR, 0, 15)).toBeCloseTo(0, 0);
    expect(sampleIRScalarAtFrame(negCycleR, 0, 25)).toBeCloseTo(10, 0);
    expect(sampleIRScalarAtFrame(negCycleR, 0, 35)).toBeCloseTo(0, 0);
  });

  it('evaluates Excite spring overshoot with clamped effect sliders and skips baking when disabled', () => {
    const exciteExpr = [
      'var $bm_rt;',
      'var enable, amp, freq, decay, n, t, v;',
      'try {',
      "  $bm_rt = enable = effect('Excite - Position')('Pseudo/Excite-0001');",
      '  if (enable == 0) {',
      '    $bm_rt = value;',
      '  } else {',
      "    amp = $bm_div(effect('Excite - Position')('Pseudo/Excite-0003'), 2.5);",
      "    freq = $bm_div(effect('Excite - Position')('Pseudo/Excite-0004'), 20);",
      "    decay = $bm_div(effect('Excite - Position')('Pseudo/Excite-0005'), 20);",
      '    n = 0, 0 < numKeys && (n = nearestKey(time).index, key(n).time > time && n--),',
      '    t = 0 === n ? 0 : $bm_sub(time, key(n).time),',
      '    $bm_rt = 0 < n ? (v = velocityAtTime($bm_sub(key(n).time, $bm_div(thisComp.frameDuration, 10))),',
      '      $bm_sum(value, $bm_div($bm_mul($bm_mul($bm_div(v, 100), amp),',
      '        Math.sin($bm_mul($bm_mul($bm_mul(freq, t), 2), Math.PI))), Math.exp($bm_mul(decay, t))))) : value;',
      '  }',
      '} catch (err) {',
      '  $bm_rt = value = value;',
      '}',
    ].join('\n');

    const makeExciteEffect = (enabled: number, ampSlider: number) => [{
      ty: 5,
      nm: 'Excite - Position',
      mn: 'Pseudo/Excite',
      ix: 1,
      en: 1,
      ef: [
        { ty: 7, nm: 'Enable', mn: 'Pseudo/Excite-0001', ix: 1, v: { a: 0, k: enabled } },
        { ty: 0, nm: 'Amp', mn: 'Pseudo/Excite-0003', ix: 3, v: { a: 0, k: ampSlider, x: 'var $bm_rt;\n$bm_rt = clamp(value, 0, 100);' } },
        { ty: 0, nm: 'Freq', mn: 'Pseudo/Excite-0004', ix: 4, v: { a: 0, k: 40, x: 'var $bm_rt;\n$bm_rt = clamp(value, 0, 100);' } },
        { ty: 0, nm: 'Decay', mn: 'Pseudo/Excite-0005', ix: 5, v: { a: 0, k: 50, x: 'var $bm_rt;\n$bm_rt = clamp(value, 0, 100);' } },
      ],
    }];

    const lottie = createBaseLottie([
      createSolidLayer({
        ind: 1,
        nm: 'ActiveExcite',
        ef: makeExciteEffect(1, 150), // Clamped to 100 by slider expression
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: {
            a: 1,
            k: [
              { t: 0, s: [0, 100, 0], o: { x: 0.333, y: 0 }, i: { x: 0.667, y: 1 } },
              { t: 10, s: [300, 100, 0] },
            ],
            x: exciteExpr,
          },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
      createSolidLayer({
        ind: 2,
        nm: 'DisabledExcite',
        ef: makeExciteEffect(0, 50),
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: {
            a: 1,
            k: [
              { t: 0, s: [0, 100, 0], o: { x: 0.333, y: 0 }, i: { x: 0.667, y: 1 } },
              { t: 10, s: [300, 100, 0] },
            ],
            x: exciteExpr,
          },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
    ], { fr: 24, op: 60 });

    const result = convertLottieToIR(lottie);

    expect(result.diagnostics).toHaveLength(0);
    const byName = new Map(result.scene.compositions[0].layers.map(layer => [layer.name, layer] as const));

    const activePos = byName.get('ActiveExcite')?.transform?.position;

    expect(activePos?.type).toBe('keyframed');
    const activeKfs = (activePos as { keyframes: IRKeyframe<IRVec3>[] }).keyframes;
    const peakX = Math.max(...activeKfs.map(kf => kf.value[0]));

    // Overshoots past 300 after frame 10 while clamped amp (150 -> 100) caps the peak below the unclamped ~321.
    expect(peakX).toBeGreaterThan(310);
    expect(peakX).toBeLessThan(318);
    expect(sampleVec3(activePos, 59)[0]).toBeCloseTo(300, 0);

    // Disabled Excite keeps original 2 keyframes untouched without redundant subdivision.
    const disabledPos = byName.get('DisabledExcite')?.transform?.position;

    expect(disabledPos?.type).toBe('keyframed');
    expect((disabledPos as { keyframes: IRKeyframe<IRVec3>[] }).keyframes).toHaveLength(2);
  });

  it('supports cross-layer, parent, self-reference cycle guard, cross-comp, and Layer Control expressions', () => {
    const lottie = createBaseLottie([
      createSolidLayer({
        ind: 1,
        nm: 'Controller',
        hd: true,
        ef: [
          {
            ty: 5,
            nm: 'Controls',
            ix: 1,
            ef: [
              {
                ty: 0,
                nm: 'Amount',
                ix: 1,
                v: {
                  a: 1,
                  k: [
                    { t: 0, s: [0] },
                    { t: 30, s: [100] },
                  ],
                },
              },
              {
                ty: 10,
                nm: 'TargetLayer',
                ix: 2,
                v: { a: 0, k: 2 },
              },
            ],
          },
        ],
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [100, 100, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
      createSolidLayer({
        ind: 2,
        nm: 'Leader',
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 45 },
          p: {
            a: 1,
            k: [
              { t: 0, s: [50, 100, 0] },
              { t: 30, s: [200, 100, 0] },
            ],
          },
          a: { a: 0, k: [50, 50, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [50, 50, 100] },
              { t: 30, s: [100, 100, 100] },
            ],
            // Self-referential expression must break cycle cleanly and preserve raw 2-keyframe animation.
            x: 'var $bm_rt;\n$bm_rt = transform.scale;',
          },
        },
      }),
      createSolidLayer({
        ind: 3,
        nm: 'Follower',
        parent: 2,
        ks: {
          o: {
            a: 0,
            k: 0,
            x: "thisComp.layer('Controller').effect('Controls')('Amount')",
          },
          r: {
            a: 0,
            k: 0,
            x: "thisComp.layer('Controller').effect('Controls')('TargetLayer').transform.rotation * 2",
          },
          p: {
            a: 0,
            k: [0, 0, 0],
            x: 'var base = parent.transform.position.valueAtTime(time - 0.1);\n[base[0] + 10, base[1], 0]',
          },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
    ], { op: 30 });

    const result = convertLottieToIR(lottie);

    expect(result.diagnostics).toHaveLength(0);
    const byName = new Map(result.scene.compositions[0].layers.map(layer => [layer.name, layer] as const));

    const leaderScale = byName.get('Leader')?.transform?.scale;

    expect(leaderScale?.type).toBe('keyframed');
    expect((leaderScale as { keyframes: IRKeyframe<IRVec3>[] }).keyframes).toHaveLength(2);

    const follower = byName.get('Follower')!;

    expect(sampleIRScalarAtFrame(follower.transform?.opacity, 0, 15)).toBeCloseTo(0.5, 2);
    expect(sampleIRScalarAtFrame(follower.transform?.opacity, 0, 30)).toBeCloseTo(1, 2);
    expect(follower.transform?.rotation?.z).toEqual({ type: 'static', value: 90 });

    // 0.1s delay at 30fps = 3 frames behind Leader's linear x from 50..200 over 0..30 (+5px/frame), plus 10px offset.
    // At frame 15 -> Leader at frame 12 is 50 + 12*5 = 110 -> Follower = 120.
    expect(sampleVec3(follower.transform?.position, 15)[0]).toBeCloseTo(120, 0);
  });

  it('supports separated position, shape properties, AE math helpers, posterizeTime, and deterministic wiggle', () => {
    const shapeLayer: Record<string, unknown> = {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'ExprShape',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0, x: 'posterizeTime(3); linear(time, 0, 1, 0, 90)' },
        p: {
          s: true,
          x: { a: 0, k: 100, x: 'value + Math.sin(time * Math.PI * 2) * 50' },
          y: { a: 0, k: 200, x: 'ease(time, 0, 1, 200, 300)' },
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100], x: 'wiggle(2, 10)' },
      },
      shapes: [
        {
          ty: 'gr',
          nm: 'Group',
          it: [
            {
              ty: 'rc',
              p: { a: 0, k: [0, 0] },
              s: { a: 0, k: [80, 40], x: '[80 + time * 40, 40]' },
              r: { a: 0, k: 0 },
            },
            {
              ty: 'fl',
              c: { a: 0, k: [1, 0, 0, 1] },
              o: { a: 0, k: 100, x: 'linear(time, 0, 1, 20, 100)' },
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
            },
          ],
        },
      ],
      ip: 0,
      op: 30,
      st: 0,
    };

    const lottie = createBaseLottie([shapeLayer], { op: 30 });
    const first = convertLottieToIR(lottie);
    const second = convertLottieToIR(lottie);

    expect(first.diagnostics.filter(d => d.code === 'LOTTIE_UNSUPPORTED_EXPRESSION')).toHaveLength(0);

    const layer = first.scene.compositions[0].layers[0] as IRShapeLayer;

    // Separated position: x = 100 + sin(2*pi*t)*50 -> at t=0.25s (frame 7.5): 150; y = ease(0.5) = 250.
    expect(sampleVec3(layer.transform?.position, 7.5)[0]).toBeCloseTo(150, 0);
    expect(sampleVec3(layer.transform?.position, 15)[1]).toBeCloseTo(250, 0);

    // posterizeTime(3) at 30fps holds each 10-frame step (0 deg on [0,10), 30 deg on [10,20), 60 deg on [20,30)).
    const rotZ = layer.transform?.rotation?.z;

    expect(sampleIRScalarAtFrame(rotZ, 0, 4)).toBeCloseTo(0, 1);
    expect(sampleIRScalarAtFrame(rotZ, 0, 14)).toBeCloseTo(30, 1);
    expect(sampleIRScalarAtFrame(rotZ, 0, 24)).toBeCloseTo(60, 1);

    // Deterministic wiggle produces identical curves across runs.
    const secondLayer = second.scene.compositions[0].layers[0] as IRShapeLayer;

    expect(layer.transform?.scale).toEqual(secondLayer.transform?.scale);

    // Shape rect size and fill opacity expressions were baked into IR shapes.
    const rectShape = layer.content.shapes[0];

    expect(rectShape.primitiveType).toBe('rectangle');
    expect(rectShape.primitiveType === 'rectangle' && rectShape.width.type).toBe('keyframed');
    expect(rectShape.fills[0]?.opacity?.type).toBe('keyframed');
  });

  it('enforces sandbox safety and emits LOTTIE_UNSUPPORTED_EXPRESSION on unsupported APIs or runaway loops', () => {
    const lottie = createBaseLottie([
      createSolidLayer({
        ind: 1,
        nm: 'InfiniteLoop',
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 15, x: 'while (true) {}' },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
      createSolidLayer({
        ind: 2,
        nm: 'ProtoEscape',
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 25, x: 'var x = ({}).constructor; x' },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
      createSolidLayer({
        ind: 3,
        nm: 'UnsupportedApi',
        ks: {
          o: { a: 0, k: 100 },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [100, 100, 0], x: 'try { toWorld([0, 0, 0]); } catch (e) { value; }' },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
    ], { op: 10 });

    const result = convertLottieToIR(lottie);
    const exprDiags = result.diagnostics.filter(d => d.code === 'LOTTIE_UNSUPPORTED_EXPRESSION');

    expect(exprDiags).toHaveLength(3);
    expect(exprDiags.map(d => d.sourceId).sort()).toEqual(['1', '2', '3']);

    // Every failed expression safely fell back to its raw pre-expression value.
    const byName = new Map(result.scene.compositions[0].layers.map(layer => [layer.name, layer] as const));

    expect(byName.get('InfiniteLoop')?.transform?.rotation?.z).toEqual({ type: 'static', value: 15 });
    expect(byName.get('ProtoEscape')?.transform?.rotation?.z).toEqual({ type: 'static', value: 25 });
    expect(byName.get('UnsupportedApi')?.transform?.position).toEqual({ type: 'static', value: [100, 100, 0] });
  });

  it('preserves original expressions on unedited same-source round-trip and invalidates on IR edits', () => {
    const originalExpr = "var $bm_rt;\n$bm_rt = loopOut('cycle', 0);";
    const lottie = createBaseLottie([
      createSolidLayer({
        ind: 1,
        nm: 'Looped',
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0] },
              { t: 15, s: [180] },
            ],
            x: originalExpr,
          },
          p: { a: 0, k: [250, 250, 0] },
          a: { a: 0, k: [50, 50, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
      }),
    ], { op: 45 });

    const imported = convertLottieToIR(lottie);
    const uneditedExport = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
    const uneditedLayer = uneditedExport.animation.layers[0] as unknown as { ks: Record<string, Record<string, unknown>> };

    expect(uneditedLayer.ks['r']['x']).toBe(originalExpr);

    const editedScene = structuredClone(imported.scene);

    editedScene.compositions[0].layers[0].transform = {
      ...editedScene.compositions[0].layers[0].transform,
      rotation: { z: { type: 'static', value: 42 } },
    };
    const editedExport = convertIRToLottie(editedScene, { preservedData: imported.preservedData });
    const editedLayer = editedExport.animation.layers[0] as unknown as { ks: Record<string, Record<string, unknown>> };

    expect(editedLayer.ks['r']['x']).toBeUndefined();
    expect(editedLayer.ks['r']['k']).toBe(42);
  });
});
