import { IRAssetSourceKind, type IRImageAsset } from '@galacean/animation-ir';
import type { IRToLottieImageDimensions } from '../conversion';
import type { LottieToIRPreservedData } from '../preserved-data';
import { isRecord } from './json-normalization';

/** Validates `options.imageDimensions` when provided by callers of `convertIRToLottie`. */
export function validateImageDimensionsOption(
  imageDimensions: unknown,
): asserts imageDimensions is Readonly<Record<string, IRToLottieImageDimensions>> {
  if (!isRecord(imageDimensions)) {
    throw new TypeError('[lottie-ir:ir2lottie] options.imageDimensions must be a record of { width, height }.');
  }

  for (const [key, entry] of Object.entries(imageDimensions)) {
    if (
      !isRecord(entry) ||
      typeof entry['width'] !== 'number' ||
      typeof entry['height'] !== 'number' ||
      !Number.isFinite(entry['width']) ||
      !Number.isFinite(entry['height']) ||
      entry['width'] <= 0 ||
      entry['height'] <= 0
    ) {
      throw new TypeError(
        `[lottie-ir:ir2lottie] options.imageDimensions['${key}'] must have positive finite width and height.`,
      );
    }
  }
}

/**
 * Resolves the natural pixel dimensions of an `IRImageAsset` when available from:
 * 1. Explicit caller-provided `imageDimensions` (by asset ID or URL),
 * 2. Embedded raster image headers (PNG, GIF, JPEG, WebP), or
 * 3. Preserved Lottie asset dimensions (excluding virtual `pr: "none"` entries).
 */
export function resolveImageAssetNaturalDimensions(
  asset: IRImageAsset,
  imageDimensions?: Readonly<Record<string, IRToLottieImageDimensions>>,
  preservedData?: LottieToIRPreservedData,
): IRToLottieImageDimensions | undefined {
  const byId = imageDimensions?.[asset.id];

  if (isValidDimensions(byId)) {
    return byId;
  }

  if (asset.source.kind === IRAssetSourceKind.Url) {
    const byUrl = imageDimensions?.[asset.source.url];

    if (isValidDimensions(byUrl)) {
      return byUrl;
    }
  } else if (asset.source.kind === IRAssetSourceKind.Embedded) {
    const embedded = parseEmbeddedImageDimensions(asset.source.data);

    if (embedded != null) {
      return embedded;
    }
  }

  const preserved = preservedData?.assetBindings[asset.id];

  if (
    preserved?.assetType === 'image' &&
    preserved.pr !== 'none' &&
    preserved.w != null &&
    preserved.h != null &&
    Number.isFinite(preserved.w) &&
    Number.isFinite(preserved.h) &&
    preserved.w > 0 &&
    preserved.h > 0
  ) {
    return { width: preserved.w, height: preserved.h };
  }

  return undefined;
}

/** Synchronously extracts natural pixel dimensions from Base64-encoded PNG, GIF, JPEG, or WebP bytes. */
export function parseEmbeddedImageDimensions(base64Data: string): IRToLottieImageDimensions | undefined {
  const bytes = decodeBase64Bytes(base64Data);

  if (bytes == null || bytes.length < 10) {
    return undefined;
  }

  return (
    parsePngDimensions(bytes) ??
    parseGifDimensions(bytes) ??
    parseWebpDimensions(bytes) ??
    parseJpegDimensions(bytes)
  );
}

function isValidDimensions(value: IRToLottieImageDimensions | undefined): value is IRToLottieImageDimensions {
  return (
    value != null &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    value.width > 0 &&
    value.height > 0
  );
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Bytes(base64Data: string): Uint8Array | undefined {
  try {
    if (typeof atob === 'function') {
      const binary = atob(base64Data);
      const out = new Uint8Array(binary.length);

      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
      }

      return out;
    }

    const cleaned = base64Data.replace(/[\r\n\s]/g, '');

    if (cleaned.length === 0 || cleaned.length % 4 !== 0) {
      return undefined;
    }
    const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
    const out = new Uint8Array((cleaned.length / 4) * 3 - padding);
    let outIdx = 0;

    for (let i = 0; i < cleaned.length; i += 4) {
      const c0 = BASE64_ALPHABET.indexOf(cleaned[i]);
      const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1]);
      const c2 = cleaned[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(cleaned[i + 2]);
      const c3 = cleaned[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(cleaned[i + 3]);

      if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
        return undefined;
      }
      const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

      out[outIdx++] = (triple >>> 16) & 0xff;
      if (cleaned[i + 2] !== '=') {
        out[outIdx++] = (triple >>> 8) & 0xff;
      }
      if (cleaned[i + 3] !== '=') {
        out[outIdx++] = triple & 0xff;
      }
    }

    return out;
  } catch {
    return undefined;
  }
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function parsePngDimensions(bytes: Uint8Array): IRToLottieImageDimensions | undefined {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a ||
    bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52
  ) {
    return undefined;
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  return width > 0 && height > 0 ? { width, height } : undefined;
}

function parseGifDimensions(bytes: Uint8Array): IRToLottieImageDimensions | undefined {
  if (
    bytes.length < 10 ||
    bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x38 ||
    (bytes[4] !== 0x37 && bytes[4] !== 0x39) || bytes[5] !== 0x61
  ) {
    return undefined;
  }

  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);

  return width > 0 && height > 0 ? { width, height } : undefined;
}

function parseWebpDimensions(bytes: Uint8Array): IRToLottieImageDimensions | undefined {
  if (
    bytes.length < 30 ||
    bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50
  ) {
    return undefined;
  }

  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);

  if (chunk === 'VP8X') {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (chunk === 'VP8L' && bytes[20] === 0x2f) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    const width = readUint16LE(bytes, 26) & 0x3fff;
    const height = readUint16LE(bytes, 28) & 0x3fff;

    return width > 0 && height > 0 ? { width, height } : undefined;
  }

  return undefined;
}

function parseJpegDimensions(bytes: Uint8Array): IRToLottieImageDimensions | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return undefined;
  }

  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return undefined;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) {
      return undefined;
    }
    const marker = bytes[offset];

    offset++;
    // Standalone markers without length payload (SOI, EOI, RST0..7, TEM).
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      return undefined;
    }
    const segmentLength = readUint16BE(bytes, offset);

    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      return undefined;
    }
    const isSofMarker =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSofMarker && segmentLength >= 7) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);

      return width > 0 && height > 0 ? { width, height } : undefined;
    }

    offset += segmentLength;
  }

  return undefined;
}
