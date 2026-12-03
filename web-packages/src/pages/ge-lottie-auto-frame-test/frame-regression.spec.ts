import { listInputFiles, readInputText } from '../../features/local-inputs/input-api';
import { renderFrameGallery } from '../../features/frame-comparison/regression/render-frame-gallery';
import {
  FRAME_SAMPLE_COUNT, getFailedMetrics, isFramePass,
} from '../../features/frame-comparison/core/frame-comparison-config';
import { runGELottieComparison } from '../../features/frame-comparison/core/run-ge-lottie-comparison';

export async function registerGELottieFrameRegressionSuite(
  galleryRoot: HTMLElement,
  options: { signal?: AbortSignal } = {},
): Promise<number> {
  const { signal } = options;

  if (signal?.aborted) { return 0; }

  const params = new URLSearchParams(window.location.search);
  const frameRate = Number(params.get('fps') ?? 30);
  const max = params.has('max') ? Number(params.get('max')) : Infinity;

  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    throw new Error('fps 必须是大于 0 的有限数。');
  }
  if (params.has('max') && (!Number.isInteger(max) || max <= 0)) {
    throw new Error('max 必须是正整数。');
  }
  const exact = params.get('exact');
  const filters = (params.get('fixture') ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  const urls = await listInputFiles('ge-from-lottie', signal);
  const selected = urls.filter(url => exact != null
    ? url === exact
    : filters.length === 0 || filters.some(filter => url.toLowerCase().includes(filter))).slice(0, max);

  if (signal?.aborted) { return 0; }
  if (selected.length === 0) { return 0; }

  describe(`GE → Lottie 批量帧回归 (${selected.length} 个素材，${frameRate}fps)`, function () {
    for (const url of selected) {
      it(url, async function () {
        if (signal?.aborted) { this.skip(); }

        const content = await readInputText('ge-from-lottie', url, signal);
        const scene: unknown = JSON.parse(content);

        if (scene == null || typeof scene !== 'object' || Array.isArray(scene) ||
          !('compositions' in scene) || !Array.isArray(scene.compositions) || scene.compositions.length === 0) {
          throw new Error('输入必须是包含 compositions 的 GE 场景。');
        }
        const frames = await runGELottieComparison(scene, {
          frameRate, sampleCount: FRAME_SAMPLE_COUNT, resourceBaseUrl: url, signal,
        });

        if (signal?.aborted) { this.skip(); }
        chai.expect(frames).to.have.length(FRAME_SAMPLE_COUNT);
        renderFrameGallery(url, frames, galleryRoot, ['原始 GE', '导出 Lottie']);

        const failed = frames.filter(frame => !isFramePass(frame));

        if (failed.length > 0) {
          const details = failed.map(frame =>
            `t=${frame.time.toFixed(2)}s: ${getFailedMetrics(frame).join(', ')}`).join('\n  ');

          throw new Error(`${failed.length}/${FRAME_SAMPLE_COUNT} 帧未通过:\n  ${details}`);
        }
      });
    }
  });

  return selected.length;
}
