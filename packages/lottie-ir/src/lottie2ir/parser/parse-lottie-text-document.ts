import type { LottieLayer } from '../../conversion';
import { asRecord } from './parse-lottie-property';

/** Returns every Text Document keyframe (`t.d.k[*].s`) present on a Lottie Text Layer. */
export function parseAllLottieTextDocuments(layer: LottieLayer): Record<string, unknown>[] {
  if (layer.ty !== 5 || layer.t == null) {
    return [];
  }
  const textData = asRecord(layer.t);
  const documentData = asRecord(textData?.['d']);
  const keyframes = documentData?.['k'];

  if (!Array.isArray(keyframes)) {
    return [];
  }

  const documents: Record<string, unknown>[] = [];

  for (const entry of keyframes) {
    const doc = asRecord(asRecord(entry)?.['s']);

    if (doc != null) {
      documents.push(doc);
    }
  }

  return documents;
}

/** Returns the first Text Document keyframe used for static text conversion. */
export function parseLottieTextDocument(layer: LottieLayer): Record<string, unknown> | undefined {
  return parseAllLottieTextDocuments(layer)[0];
}
