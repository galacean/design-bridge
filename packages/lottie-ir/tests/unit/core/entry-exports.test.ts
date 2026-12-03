import { describe, expect, it } from 'vitest';
import * as api from '@galacean/lottie-ir';

describe('entry exports', () => {
  it('exposes the bidirectional Lottie and IR runtime contract from the root entry', () => {
    expect(Object.keys(api).sort()).toEqual([
      'LOTTIE_CONVERTER_ERROR_CODES', 'LottieConverterError',
      'convertIRToLottie', 'convertLottieToIR', 'extractLottieFromZip',
      'updateLottieToIRPreservedData',
    ]);
  });
});
