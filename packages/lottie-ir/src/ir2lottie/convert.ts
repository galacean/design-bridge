import type { IRScene } from '@galacean/animation-ir';
import { assertIRScene } from '@galacean/animation-ir/validator';
import { LOTTIE_CONVERTER_ERROR_CODES, normalizeToConverterError } from '../common/converter-error';
import { validateImageDimensionsOption } from '../common/image-dimensions';
import { isJSONValueEqual, isRecord } from '../common/json-normalization';
import type { IRToLottieOptions, IRToLottieResult } from '../conversion';
import { assertLottieToIRPreservedDataMatchesScene, type LottieToIRPreservedData } from '../preserved-data';
import { updateLottieToIRPreservedData } from '../update-preserved-data';
import { assembleLottieAnimation } from './assemble';

/**
 * Converts a normalized Animation IR Scene into a Lottie JSON object.
 *
 * `options.preservedData` restores compatible Lottie-owned fields on same-source round-trips while automatically
 * reconciling any fields edited on `irScene`. When omitted, conversion lowers directly from normalized IR contracts
 * and reports fidelity boundaries in `result.diagnostics`.
 *
 * @throws `TypeError` when `options` or `options.preservedData` is invalid or belongs to an unrelated Scene.
 * @throws `LottieConverterError` when `irScene` fails Animation IR validation or conversion fails.
 */
export function convertIRToLottie(irScene: IRScene, options: IRToLottieOptions = {}): IRToLottieResult {
  if (options == null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('[lottie-ir:ir2lottie] options must be an object.');
  }
  if (options.imageDimensions != null) {
    validateImageDimensionsOption(options.imageDimensions);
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

  let effectivePreservedData: LottieToIRPreservedData | undefined = options.preservedData;

  if (options.preservedData != null) {
    if (!isRecord(options.preservedData)) {
      throw new TypeError('[lottie-ir:preserved-data] preservedData must be an object.');
    }
    if (!isRecord(options.preservedData.baselineScene)) {
      throw new TypeError('[lottie-ir:preserved-data] preservedData.baselineScene must be an IRScene object.');
    }
    const baselineScene = options.preservedData.baselineScene;

    assertLottieToIRPreservedDataMatchesScene(baselineScene, options.preservedData);

    if (isJSONValueEqual(baselineScene, irScene)) {
      assertLottieToIRPreservedDataMatchesScene(irScene, options.preservedData);
    } else {
      const hasSharedComposition = irScene.compositions.some(
        comp => options.preservedData?.compositionBindings[comp.id] != null,
      );

      if (!hasSharedComposition) {
        throw new TypeError('[lottie-ir:preserved-data] preservedData belongs to an unrelated IR Scene.');
      }
      effectivePreservedData = updateLottieToIRPreservedData(baselineScene, irScene, options.preservedData);
    }
  }

  try {
    return assembleLottieAnimation(irScene, effectivePreservedData, options.imageDimensions);
  } catch (error) {
    throw normalizeToConverterError(
      error,
      LOTTIE_CONVERTER_ERROR_CODES.CONVERT_PIPELINE_FAILED,
      'Failed to convert Animation IR to Lottie.',
      { stage: 'convert' },
    );
  }
}
