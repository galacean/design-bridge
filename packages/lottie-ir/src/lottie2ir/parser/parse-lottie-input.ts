import type { LottieJSON } from '../../conversion';
import { LottieConverterError, LOTTIE_CONVERTER_ERROR_CODES } from '../../common/converter-error';

interface CompositionTimingInfo {
  frameRate: number;
  width: number;
  height: number;
  inPoint: number;
  outPoint: number;
}

function readCompositionTimingInfo(record: Record<string, unknown>): CompositionTimingInfo {
  const frameRate = Number(record['fr']);
  const width = Math.round(Number(record['w']));
  const height = Math.round(Number(record['h']));
  const inPoint = Number(record['ip']);
  const outPoint = Number(record['op']);

  return { frameRate, width, height, inPoint, outPoint };
}

/**
 * Parses serialized input and validates the required root composition fields.
 *
 * @throws `LottieConverterError` when the input is not an object with valid `fr`, `w`, `h`, `ip`, `op`, and `layers`.
 */
export function parseLottieInput(input: string | LottieJSON): LottieJSON {
  let parsedInput: unknown;

  if (typeof input === 'string') {
    try {
      parsedInput = JSON.parse(input) as unknown;
    } catch (error) {
      throw new LottieConverterError(
        LOTTIE_CONVERTER_ERROR_CODES.INVALID_LOTTIE_JSON,
        'The input is not a valid JSON string.',
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
  } else {
    parsedInput = input;
  }

  if (parsedInput == null || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) {
    throw new LottieConverterError(
      LOTTIE_CONVERTER_ERROR_CODES.INVALID_LOTTIE_JSON,
      'The input is not a Lottie JSON object.',
    );
  }
  const record = parsedInput as Record<string, unknown>;
  const timing = readCompositionTimingInfo(record);

  if (
    !Number.isFinite(timing.frameRate) ||
    timing.frameRate <= 0 ||
    !Number.isFinite(timing.width) ||
    timing.width <= 0 ||
    !Number.isFinite(timing.height) ||
    timing.height <= 0 ||
    !Number.isFinite(timing.inPoint) ||
    !Number.isFinite(timing.outPoint) ||
    timing.outPoint <= timing.inPoint ||
    !Array.isArray(record['layers']) ||
    (record['assets'] !== undefined && !Array.isArray(record['assets']))
  ) {
    throw new LottieConverterError(
      LOTTIE_CONVERTER_ERROR_CODES.INVALID_LOTTIE_JSON,
      'The required Lottie fields are invalid (fr, w, h, ip, op, or layers).',
      {
        frameRate: timing.frameRate,
        width: timing.width,
        height: timing.height,
        ip: timing.inPoint,
        op: timing.outPoint,
      },
    );
  }

  return parsedInput as LottieJSON;
}
