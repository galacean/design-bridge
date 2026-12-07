/** Resolves `.` and `..` segments inside a POSIX archive path without pulling in ZIP runtime dependencies. */
export function normalizeArchivePath(rawPath: string): string {
  const segments = rawPath.replace(/[\\/]+/g, '/').split('/');
  const stack: string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      stack.pop();
    } else {
      stack.push(segment);
    }
  }

  return stack.join('/');
}

/** Filters OS metadata entries (`__MACOSX`, `_MACOSX`, `.DS_Store`, AppleDouble `._*`) while keeping `./` paths. */
export function isIgnoredArchiveMetadataPath(rawPath: string): boolean {
  const segments = rawPath.replace(/[\\/]+/g, '/').split('/');

  return segments.some(
    seg => seg === '__MACOSX' || seg === '_MACOSX' || seg === '.DS_Store' || seg.startsWith('._'),
  );
}
