import { convertGEToIR } from '@galacean/ge-ir';
import { convertIRToLottie } from '@galacean/lottie-ir';
import { readGESceneMetadata } from '../../ge-preview/read-scene-metadata';
import { EffectsRenderer } from '../runtime/effects-renderer';
import { LottieRenderer } from '../runtime/lottie-renderer';
import { compareDataUrls } from './image-comparator';
import { FRAME_SAMPLE_COUNT, getSampleTimePoints } from './frame-comparison-config';
import type { GEFrameResult } from './types';

export interface RunGELottieComparisonOptions {
  frameRate?: number;
  sampleCount?: number;
  resourceBaseUrl?: string;
  signal?: AbortSignal;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Frame comparison aborted');
  }
}

export async function runGELottieComparison(
  originScene: Record<string, unknown>,
  options: RunGELottieComparisonOptions = {},
): Promise<GEFrameResult[]> {
  throwIfAborted(options.signal);

  const frameRate = options.frameRate ?? 30;
  const sampleCount = options.sampleCount ?? FRAME_SAMPLE_COUNT;

  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    throw new RangeError('Frame rate must be a finite positive number');
  }
  if (!Number.isInteger(sampleCount) || sampleCount <= 0) {
    throw new RangeError('Sample count must be a positive integer');
  }

  const source = structuredClone(originScene);
  const { width, height } = readGESceneMetadata(source).previewSize ?? { width: 512, height: 512 };
  const imported = convertGEToIR(structuredClone(source), {
    frameRate,
    resourceBaseUrl: options.resourceBaseUrl,
  });
  const { animation } = convertIRToLottie(imported.scene);

  throwIfAborted(options.signal);

  const effectsRenderer = new EffectsRenderer(width, height);
  let lottieRenderer: LottieRenderer | null = null;

  try {
    lottieRenderer = new LottieRenderer(width, height);
    await effectsRenderer.load(source);
    throwIfAborted(options.signal);
    await lottieRenderer.load(animation as unknown as Record<string, unknown>);
    throwIfAborted(options.signal);

    // Sample the source timeline so a shortened export cannot hide missing frames.
    const duration = effectsRenderer.getDuration();

    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('GE scene must have a finite positive duration');
    }
    const timePoints = getSampleTimePoints(duration, sampleCount);
    const frames: GEFrameResult[] = [];

    for (const time of timePoints) {
      throwIfAborted(options.signal);
      effectsRenderer.gotoTime(time);
      lottieRenderer.gotoTime(time);

      const sourceDataUrl = effectsRenderer.toDataUrl();
      const targetDataUrl = await lottieRenderer.toDataUrl();

      throwIfAborted(options.signal);
      const result = await compareDataUrls(sourceDataUrl, targetDataUrl, width, height);

      throwIfAborted(options.signal);
      frames.push({
        format: 'ge',
        time,
        fullSsim: result.fullSsim,
        coreRoiSsim: result.coreRoiSsim,
        blurredSsim: result.blurredSsim,
        edgeIoU: result.edgeIoU,
        pixelDiffRatio: result.pixelDiffRatio,
        // The shared gallery stores source and target frames in these legacy fields.
        lottieDataUrl: sourceDataUrl,
        effectsDataUrl: targetDataUrl,
        diffDataUrl: result.diffDataUrl,
      });
    }

    return frames;
  } finally {
    effectsRenderer.dispose();
    lottieRenderer?.dispose();
  }
}
