export { convertLottieToIR } from './lottie2ir/convert';
export { extractLottieFromZip } from './extract-lottie-from-zip';
export { updateLottieToIRPreservedData } from './update-preserved-data';
export { LottieConverterError, LOTTIE_CONVERTER_ERROR_CODES } from './common/converter-error';

export type { LottieConverterErrorCode } from './common/converter-error';
export type {
  LottieJSON, LottieToIROptions, LottieToIRResult, LottieZipResources,
} from './conversion';
export type { LottieToIRPreservedData } from './preserved-data';
export type {
  LottieToIRPreservedDataChange, UpdateLottieToIRPreservedDataOptions,
} from './update-preserved-data';
