import { roundNumber } from '../../common/math';

export interface SVGTextureFallbackSize {
  width?: number;
  height?: number;
}

export type NormalizeSVGTextureResult =
  | { url: string; status: 'unchanged' }
  | { url: string; status: 'normalized'; width: number; height: number }
  | { url: string; status: 'missing-dimensions' };

interface ParsedAttributeSpan {
  start: number;
  end: number;
  value: string;
}

interface ParsedSVGRootTag {
  insertPos: number;
  width?: ParsedAttributeSpan;
  height?: ParsedAttributeSpan;
  viewBox?: ParsedAttributeSpan;
}

interface ParsedAbsoluteLength {
  value: number;
  unit: string;
}

interface ParsedViewBox {
  width: number;
  height: number;
}

interface TextReplacement {
  start: number;
  end: number;
  text: string;
}

const SVG_DATA_URL_PREFIX = 'data:image/svg+xml';
const ABSOLUTE_LENGTH_PATTERN = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|cm|mm|in|q)?\s*$/i;

/**
 * Ensure inline `data:image/svg+xml` textures have positive absolute root `width` and `height`
 * attributes so WebGL `texImage2D` can upload them without failing on viewBox-only SVGs.
 */
export function normalizeInlineSVGTextureUrl(
  imageUrl: string,
  fallbackSize?: SVGTextureFallbackSize,
): NormalizeSVGTextureResult {
  if (!imageUrl.slice(0, SVG_DATA_URL_PREFIX.length).toLowerCase().startsWith(SVG_DATA_URL_PREFIX)) {
    return { url: imageUrl, status: 'unchanged' };
  }
  const commaIndex = imageUrl.indexOf(',');

  if (commaIndex < 0) {
    return { url: imageUrl, status: 'unchanged' };
  }
  const header = imageUrl.slice(0, commaIndex);
  const payload = imageUrl.slice(commaIndex + 1);
  const isBase64 = /;base64(?:$|;)/i.test(header);
  const svgText = isBase64 ? decodeBase64Utf8(payload) : decodeUriComponentSafe(payload);

  if (svgText == null) {
    return { url: imageUrl, status: 'unchanged' };
  }
  const rootTag = parseSVGRootTag(svgText);

  if (rootTag == null) {
    return { url: imageUrl, status: 'unchanged' };
  }
  const parsedWidth = rootTag.width == null ? undefined : parsePositiveAbsoluteLength(rootTag.width.value);
  const parsedHeight = rootTag.height == null ? undefined : parsePositiveAbsoluteLength(rootTag.height.value);

  if (parsedWidth != null && parsedHeight != null) {
    return { url: imageUrl, status: 'unchanged' };
  }

  const viewBox = rootTag.viewBox == null ? undefined : parseViewBoxDimensions(rootTag.viewBox.value);
  const fallbackWidth = readPositiveFinite(fallbackSize?.width);
  const fallbackHeight = readPositiveFinite(fallbackSize?.height);
  let resolvedWidth = parsedWidth?.value;
  let resolvedHeight = parsedHeight?.value;

  if (parsedWidth != null && parsedHeight == null) {
    const isPixelUnit = parsedWidth.unit === '' || parsedWidth.unit === 'px';

    resolvedHeight = isPixelUnit && viewBox != null
      ? parsedWidth.value * (viewBox.height / viewBox.width)
      : (fallbackHeight ?? viewBox?.height);
  } else if (parsedWidth == null && parsedHeight != null) {
    const isPixelUnit = parsedHeight.unit === '' || parsedHeight.unit === 'px';

    resolvedWidth = isPixelUnit && viewBox != null
      ? parsedHeight.value * (viewBox.width / viewBox.height)
      : (fallbackWidth ?? viewBox?.width);
  } else if (viewBox != null) {
    // Preserve the viewBox aspect ratio so SVG's default preserveAspectRatio ("meet")
    // does not introduce transparent letterboxing when layer bounds have a different ratio.
    const scale = fallbackWidth != null && fallbackHeight != null
      ? Math.max(fallbackWidth / viewBox.width, fallbackHeight / viewBox.height)
      : fallbackWidth != null
        ? fallbackWidth / viewBox.width
        : fallbackHeight != null
          ? fallbackHeight / viewBox.height
          : 1;

    resolvedWidth = viewBox.width * scale;
    resolvedHeight = viewBox.height * scale;
  } else {
    resolvedWidth = fallbackWidth;
    resolvedHeight = fallbackHeight;
  }

  if (resolvedWidth == null || resolvedHeight == null) {
    return { url: imageUrl, status: 'missing-dimensions' };
  }

  const normalizedWidth = roundNumber(resolvedWidth, 4);
  const normalizedHeight = roundNumber(resolvedHeight, 4);

  if (
    !Number.isFinite(normalizedWidth) ||
    !Number.isFinite(normalizedHeight) ||
    normalizedWidth <= 0 ||
    normalizedHeight <= 0
  ) {
    return { url: imageUrl, status: 'missing-dimensions' };
  }
  const replacements: TextReplacement[] = [];
  let insertions = '';

  if (parsedWidth == null) {
    if (rootTag.width != null) {
      replacements.push({ start: rootTag.width.start, end: rootTag.width.end, text: `width="${normalizedWidth}"` });
    } else {
      insertions += ` width="${normalizedWidth}"`;
    }
  }
  if (parsedHeight == null) {
    if (rootTag.height != null) {
      replacements.push({ start: rootTag.height.start, end: rootTag.height.end, text: `height="${normalizedHeight}"` });
    } else {
      insertions += ` height="${normalizedHeight}"`;
    }
  }
  if (insertions !== '') {
    replacements.push({ start: rootTag.insertPos, end: rootTag.insertPos, text: insertions });
  }

  replacements.sort((left, right) => right.start - left.start);
  let patchedSVG = svgText;

  for (const replacement of replacements) {
    patchedSVG = patchedSVG.slice(0, replacement.start) + replacement.text + patchedSVG.slice(replacement.end);
  }

  return {
    url: `data:image/svg+xml;base64,${encodeUtf8Base64(patchedSVG)}`,
    status: 'normalized',
    width: normalizedWidth,
    height: normalizedHeight,
  };
}

function parseSVGRootTag(svgText: string): ParsedSVGRootTag | undefined {
  let cursor = svgText.startsWith('\uFEFF') ? 1 : 0;

  while (cursor < svgText.length) {
    while (cursor < svgText.length && isAsciiWhitespace(svgText[cursor])) {
      cursor++;
    }
    if (svgText.startsWith('<!--', cursor)) {
      const endComment = svgText.indexOf('-->', cursor + 4);

      if (endComment < 0) {
        return undefined;
      }
      cursor = endComment + 3;
      continue;
    }
    if (svgText.startsWith('<?', cursor)) {
      const endProcessing = svgText.indexOf('?>', cursor + 2);

      if (endProcessing < 0) {
        return undefined;
      }
      cursor = endProcessing + 2;
      continue;
    }
    if (svgText.slice(cursor, cursor + 9).toUpperCase() === '<!DOCTYPE') {
      const endDoctype = skipDoctype(svgText, cursor + 9);

      if (endDoctype < 0) {
        return undefined;
      }
      cursor = endDoctype;
      continue;
    }

    break;
  }

  if (svgText.slice(cursor, cursor + 4).toLowerCase() !== '<svg') {
    return undefined;
  }
  cursor += 4;
  if (cursor < svgText.length && !isAsciiWhitespace(svgText[cursor]) && svgText[cursor] !== '>' &&
    svgText[cursor] !== '/') {
    return undefined;
  }

  const result: ParsedSVGRootTag = { insertPos: -1 };

  while (cursor < svgText.length) {
    while (cursor < svgText.length && isAsciiWhitespace(svgText[cursor])) {
      cursor++;
    }
    if (cursor >= svgText.length) {
      return undefined;
    }
    if (svgText[cursor] === '>') {
      result.insertPos = cursor;

      return result;
    }
    if (svgText[cursor] === '/' && svgText[cursor + 1] === '>') {
      result.insertPos = cursor;

      return result;
    }

    const attrStart = cursor;

    while (
      cursor < svgText.length &&
      !isAsciiWhitespace(svgText[cursor]) &&
      svgText[cursor] !== '=' &&
      svgText[cursor] !== '>' &&
      svgText[cursor] !== '/'
    ) {
      cursor++;
    }
    if (cursor === attrStart) {
      return undefined;
    }
    const attrName = svgText.slice(attrStart, cursor).toLowerCase();

    while (cursor < svgText.length && isAsciiWhitespace(svgText[cursor])) {
      cursor++;
    }
    let attrValue = '';

    if (svgText[cursor] === '=') {
      cursor++;
      while (cursor < svgText.length && isAsciiWhitespace(svgText[cursor])) {
        cursor++;
      }
      const quote = svgText[cursor];

      if (quote === '"' || quote === '\'') {
        cursor++;
        const valueStart = cursor;
        const quoteEnd = svgText.indexOf(quote, cursor);

        if (quoteEnd < 0) {
          return undefined;
        }
        attrValue = svgText.slice(valueStart, quoteEnd);
        cursor = quoteEnd + 1;
      } else {
        const valueStart = cursor;

        while (
          cursor < svgText.length &&
          !isAsciiWhitespace(svgText[cursor]) &&
          svgText[cursor] !== '>' &&
          svgText[cursor] !== '/'
        ) {
          cursor++;
        }
        attrValue = svgText.slice(valueStart, cursor);
      }
    }

    const span: ParsedAttributeSpan = { start: attrStart, end: cursor, value: attrValue };

    if (attrName === 'width' && result.width == null) {
      result.width = span;
    } else if (attrName === 'height' && result.height == null) {
      result.height = span;
    } else if (attrName === 'viewbox' && result.viewBox == null) {
      result.viewBox = span;
    }
  }

  return undefined;
}

function skipDoctype(text: string, start: number): number {
  let cursor = start;
  let inBracket = false;

  while (cursor < text.length) {
    const ch = text[cursor];

    if (ch === '"' || ch === '\'') {
      const endQuote = text.indexOf(ch, cursor + 1);

      if (endQuote < 0) {
        return -1;
      }
      cursor = endQuote + 1;
      continue;
    }
    if (ch === '[') {
      inBracket = true;
    } else if (ch === ']') {
      inBracket = false;
    } else if (ch === '>' && !inBracket) {
      return cursor + 1;
    }
    cursor++;
  }

  return -1;
}

function parsePositiveAbsoluteLength(raw: string): ParsedAbsoluteLength | undefined {
  const match = ABSOLUTE_LENGTH_PATTERN.exec(raw);

  if (match == null) {
    return undefined;
  }
  const value = Number(match[1]);

  if (!Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  return { value, unit: (match[2] ?? '').toLowerCase() };
}

function parseViewBoxDimensions(raw: string): ParsedViewBox | undefined {
  const parts = raw.trim().split(/[\s,]+/).filter(part => part !== '');

  if (parts.length !== 4) {
    return undefined;
  }
  const numbers = parts.map(Number);

  if (numbers.some(entry => !Number.isFinite(entry)) || numbers[2] <= 0 || numbers[3] <= 0) {
    return undefined;
  }

  return { width: numbers[2], height: numbers[3] };
}

function readPositiveFinite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isAsciiWhitespace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function decodeBase64Utf8(payload: string): string | undefined {
  if (typeof atob !== 'function') {
    return undefined;
  }
  try {
    const binary = atob(payload.replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }

    return new TextDecoder().decode(bytes);
  } catch (ignoreDecodeError) {
    return undefined;
  }
}

function decodeUriComponentSafe(payload: string): string | undefined {
  try {
    return decodeURIComponent(payload);
  } catch (ignoreDecodeError) {
    return undefined;
  }
}

function encodeUtf8Base64(svgText: string): string {
  const bytes = new TextEncoder().encode(svgText);
  const chunks: string[] = [];
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    let binary = '';

    for (const byte of slice) {
      binary += String.fromCharCode(byte);
    }
    chunks.push(binary);
  }

  return btoa(chunks.join(''));
}
