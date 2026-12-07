import JSZip, { type JSZipObject } from '@progress/jszip-esm';
import type { LottieZipResources } from './conversion';
import { isIgnoredArchiveMetadataPath, normalizeArchivePath } from './common/archive-path';
import { LottieConverterError, LOTTIE_CONVERTER_ERROR_CODES } from './common/converter-error';

/**
 * Extracts Lottie JSON and supported image or font resources from a ZIP archive.
 *
 * Resource Data URLs are keyed by normalized archive path, and `dirPath` identifies the JSON file's parent directory.
 *
 * @throws `LottieConverterError` when the archive is invalid or contains no JSON file.
 */
export async function extractLottieFromZip(zipData: ArrayBuffer): Promise<LottieZipResources & { json: string }> {
  let zip: JSZip;

  try {
    zip = await new JSZip().loadAsync(zipData);
  } catch (error) {
    throw new LottieConverterError(LOTTIE_CONVERTER_ERROR_CODES.ZIP_PARSE_FAILED, 'Failed to parse the ZIP archive.', {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  const resourceEntries: Array<{ file: JSZipObject; normalizedPath: string; mimeType: string }> = [];
  const jsonCandidates: Array<{ file: JSZipObject; normalizedPath: string }> = [];

  for (const relativePath in zip.files) {
    const file = zip.files[relativePath];

    if (file.dir || isIgnoredArchiveMetadataPath(relativePath)) {
      continue;
    }
    const normalizedPath = normalizeArchivePath(relativePath);

    if (normalizedPath === '') {
      continue;
    }
    const mimeType = resolveZipResourceMimeType(normalizedPath);

    if (mimeType != null) {
      resourceEntries.push({ file, normalizedPath, mimeType });
    }
    if (/\.json$/i.test(normalizedPath)) {
      jsonCandidates.push({ file, normalizedPath });
    }
  }

  const nonManifestCandidates = jsonCandidates.filter(
    entry => entry.normalizedPath.split('/').pop()?.toLowerCase() !== 'manifest.json',
  );
  const jsonEntry = nonManifestCandidates[0] ?? jsonCandidates[0];

  if (jsonEntry == null) {
    throw new LottieConverterError(
      LOTTIE_CONVERTER_ERROR_CODES.ZIP_JSON_NOT_FOUND,
      'No JSON file was found in the ZIP archive.',
    );
  }

  const json = await jsonEntry.file.async('string');
  const dirPath = jsonEntry.normalizedPath.split('/').slice(0, -1).join('/');
  const resources: Record<string, string> = {};

  await Promise.all(
    resourceEntries.map(async ({ file, normalizedPath, mimeType }) => {
      const base64 = await file.async('base64');

      resources[normalizedPath] = `data:${mimeType};base64,${base64}`;
    }),
  );

  return { json, resources, dirPath };
}

function resolveZipResourceMimeType(path: string): string | undefined {
  const extension = path.split('.').pop()?.toLowerCase();

  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    default:
      return undefined;
  }
}
