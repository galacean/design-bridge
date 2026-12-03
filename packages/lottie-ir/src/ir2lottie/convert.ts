import type { IRScene } from '@galacean/animation-ir';
import { assertIRScene } from '@galacean/animation-ir/validator';
import { LOTTIE_CONVERTER_ERROR_CODES, normalizeToConverterError } from '../common/converter-error';
import type { IRToLottieOptions, IRToLottieResult } from '../conversion';
import { assertLottieToIRPreservedDataMatchesScene } from '../preserved-data';
import { assembleLottieAnimation } from './assemble';

/**
 * Converts a normalized Animation IR Scene into a Lottie JSON object.
 *
 * `options.preservedData` restores compatible Lottie-owned fields on same-source round-trips; reconcile it with
 * `updateLottieToIRPreservedData` after editing an imported IR Scene. When omitted, conversion lowers directly from
 * normalized IR contracts and reports fidelity boundaries in `result.diagnostics`.
 *
 * @throws `TypeError` when `options` or `options.preservedData` is invalid or mismatches `irScene`.
 * @throws `LottieConverterError` when `irScene` fails Animation IR validation or conversion fails.
 */
export function convertIRToLottie(irScene: IRScene, options: IRToLottieOptions = {}): IRToLottieResult {
  if (options == null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('[lottie-ir:ir2lottie] options must be an object.');
  }

  try {
    assertIRScene(irScene);
  } catch (error) {
    throw normalizeToConverterError(
      error,
      LOTTIE_CONVERTER_ERROR_CODES.IR_VALIDATION_FAILED,
      'Animation IR validation failed.',
      { stage: 'validate' },
    );
  }

  if (options.preservedData != null) {
    assertLottieToIRPreservedDataMatchesScene(irScene, options.preservedData);
  }

  try {
    return assembleLottieAnimation(irScene, options.preservedData);
  } catch (error) {
    throw normalizeToConverterError(
      error,
      LOTTIE_CONVERTER_ERROR_CODES.CONVERT_PIPELINE_FAILED,
      'Failed to convert Animation IR to Lottie.',
      { stage: 'convert' },
    );
  }
}
