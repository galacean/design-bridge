export { convertLottieToIR } from './lottie2ir/convert';
export { convertIRToLottie } from './ir2lottie/convert';
export { extractLottieFromZip } from './extract-lottie-from-zip';
export { LottieConverterError, LOTTIE_CONVERTER_ERROR_CODES } from './common/converter-error';

export type { LottieConverterErrorCode } from './common/converter-error';
export type {
  IRToLottieImageDimensions, IRToLottieOptions, IRToLottieResult, LottieJSON, LottieToIROptions, LottieToIRResult,
  LottieZipResources,
} from './conversion';
export type { LottieToIRPreservedData } from './preserved-data';
