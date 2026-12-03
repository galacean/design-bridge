import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  sourceTime: 0,
  targetTime: 0,
  duration: 2,
  sourceDispose: vi.fn(),
  targetDispose: vi.fn(),
  sourceLoad: vi.fn(async (_scene: unknown) => {}),
  targetLoad: vi.fn(async (_scene: unknown) => {}),
  targetCapture: vi.fn(async () => 'target'),
  importGE: vi.fn((scene: Record<string, unknown>, _options: unknown) => {
    scene.changed = true;

    return { scene: { id: 'ir' } };
  }),
  exportLottie: vi.fn(() => ({ animation: { id: 'lottie' } })),
  compare: vi.fn(async () => ({
    fullSsim: 0.9, coreRoiSsim: 0.8, blurredSsim: 0.95, edgeIoU: 0.7,
    pixelDiffRatio: 0.2, diffDataUrl: 'diff',
  })),
}));

vi.mock('@galacean/ge-ir', () => ({ convertGEToIR: state.importGE }));
vi.mock('@galacean/lottie-ir', () => ({ convertIRToLottie: state.exportLottie }));
vi.mock('./image-comparator', () => ({ compareDataUrls: state.compare }));
vi.mock('../runtime/effects-renderer', () => ({
  EffectsRenderer: class {
    load = state.sourceLoad;
    gotoTime(time: number) { state.sourceTime = time; }
    getDuration() { return state.duration; }
    toDataUrl() { return `source-${state.sourceTime}`; }
    dispose = state.sourceDispose;
  },
}));
vi.mock('../runtime/lottie-renderer', () => ({
  LottieRenderer: class {
    load = state.targetLoad;
    gotoTime(time: number) { state.targetTime = time; }
    getDuration() { return 1; }
    toDataUrl = state.targetCapture;
    dispose = state.targetDispose;
  },
}));

import { runGELottieComparison } from './run-ge-lottie-comparison';

const scene = { compositionId: 'main', compositions: [{ id: 'main', duration: 2, previewSize: [80, 60] }] };

beforeEach(() => {
  vi.clearAllMocks();
  state.duration = 2;
  state.targetCapture.mockImplementation(async () => `target-${state.targetTime}`);
});

describe('GE to Lottie frame comparison', () => {
  it('compares both renders on the source timeline without mutating its input', async () => {
    const frames = await runGELottieComparison(scene, {
      sampleCount: 3, frameRate: 24, resourceBaseUrl: 'https://example.com/scene.json',
    });

    expect(frames.map(frame => frame.time)).toEqual([0, 0.95, 1.9]);
    expect(state.importGE.mock.calls[0][1]).toEqual({ frameRate: 24, resourceBaseUrl: 'https://example.com/scene.json' });
    expect(state.sourceLoad).toHaveBeenCalledWith(scene);
    expect(scene).not.toHaveProperty('changed');
    expect(state.exportLottie).toHaveBeenCalledWith({ id: 'ir' });
    expect(state.targetLoad).toHaveBeenCalledWith({ id: 'lottie' });
    expect(state.compare.mock.calls).toEqual([
      ['source-0', 'target-0', 80, 60],
      ['source-0.95', 'target-0.95', 80, 60],
      ['source-1.9', 'target-1.9', 80, 60],
    ]);
    expect(frames[2]).toMatchObject({
      format: 'ge', lottieDataUrl: 'source-1.9', effectsDataUrl: 'target-1.9',
      diffDataUrl: 'diff', fullSsim: 0.9, edgeIoU: 0.7, pixelDiffRatio: 0.2,
    });
    expect(state.sourceDispose).toHaveBeenCalledOnce();
    expect(state.targetDispose).toHaveBeenCalledOnce();
  });

  it('releases both renderers when loading the exported animation fails', async () => {
    state.targetLoad.mockRejectedValueOnce(new Error('invalid animation'));
    await expect(runGELottieComparison(scene)).rejects.toThrow('invalid animation');
    expect(state.compare).not.toHaveBeenCalled();
    expect(state.sourceDispose).toHaveBeenCalledOnce();
    expect(state.targetDispose).toHaveBeenCalledOnce();
  });

  it('stops an interrupted capture before comparison and releases both renderers', async () => {
    const controller = new AbortController();

    state.targetCapture.mockImplementationOnce(async () => {
      controller.abort();

      return 'target';
    });
    await expect(runGELottieComparison(scene, { signal: controller.signal })).rejects.toThrow('aborted');
    expect(state.targetCapture).toHaveBeenCalledOnce();
    expect(state.compare).not.toHaveBeenCalled();
    expect(state.sourceDispose).toHaveBeenCalledOnce();
    expect(state.targetDispose).toHaveBeenCalledOnce();
  });

  it('rejects an invalid source duration instead of reporting an empty passing result', async () => {
    state.duration = NaN;
    await expect(runGELottieComparison(scene)).rejects.toThrow('duration');
    expect(state.compare).not.toHaveBeenCalled();
    expect(state.sourceDispose).toHaveBeenCalledOnce();
    expect(state.targetDispose).toHaveBeenCalledOnce();
  });
});
