import {
  type IRColor, type IRFontAsset, type IRLocalBounds, type IRTextContent, type IRTextStroke,
} from '@galacean/animation-ir';
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';
import type { LottieFont, LottieLayer } from '../../conversion';
import { createId } from '../../common/id';
import { isRecord } from '../../common/json-normalization';
import { toFiniteNumber } from '../parser/parse-lottie-property';
import { parseAllLottieTextDocuments, parseLottieTextDocument } from '../parser/parse-lottie-text-document';

const textWeightType: Readonly<Record<string, number>> = {
  thin: 100,
  hairline: 100,
  ultralight: 200,
  extralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};
const textWeightEntries = Object.entries(textWeightType).sort(([left], [right]) => right.length - left.length);

const textAlignMap = ['left', 'right', 'center', 'justify', 'justify', 'justify', 'justify'] as const;

interface LottieTextConversion {
  content: IRTextContent;
  localBounds: IRLocalBounds;
  hasUnsupportedAnimators: boolean;
}

interface LottieFontAssetRegistry {
  assets: IRFontAsset[];
  assetIdByFontName: ReadonlyMap<string, string>;
}

/** Builds Font Assets for the Text Layers that participate in conversion. */
export function buildLottieFontAssetRegistry(
  layers: LottieLayer[],
  fonts: LottieFont[],
  resolveResourceUrl: (url: string) => string = resolveIRResourceUrl,
): LottieFontAssetRegistry {
  const assets: IRFontAsset[] = [];
  const assetIdByFontName = new Map<string, string>();

  for (const layer of layers) {
    for (const textDocument of parseAllLottieTextDocuments(layer)) {
      if (typeof textDocument['t'] !== 'string') {
        continue;
      }
      const rawFontName = typeof textDocument['f'] === 'string' ? textDocument['f'] : '';
      const fontInfo = fonts.find(font => font.fName === rawFontName);
      const fontName = rawFontName !== ''
        ? rawFontName
        : (typeof fontInfo?.fName === 'string' && fontInfo.fName !== '' ? fontInfo.fName : 'sans-serif');

      if (assetIdByFontName.has(fontName)) {
        continue;
      }
      const family = typeof fontInfo?.fFamily === 'string' && fontInfo.fFamily !== ''
        ? fontInfo.fFamily
        : rawFontName !== '' ? rawFontName : 'sans-serif';
      const style = normalizeFontAssetStyle(fontInfo?.fStyle);
      const weight = normalizeFontAssetWeight(fontInfo);
      const rawPath = fontInfo?.fPath;
      const source = typeof rawPath === 'string' && rawPath !== ''
        ? createIRResourceSource(resolveResourceUrl(rawPath))
        : { kind: 'system' as const };
      const assetId = createId();

      assetIdByFontName.set(fontName, assetId);
      assets.push({ id: assetId, type: 'font', family, style, weight, source });
    }
  }

  return { assets, assetIdByFontName };
}

/**
 * Converts the first Lottie Text Document keyframe and returns its IR content and local display bounds.
 *
 * The referenced font is resolved from the Scene-level registry. Non-text Layers and Layers without usable Text
 * Document data return `undefined`.
 */
export function convertLottieText(
  layer: LottieLayer,
  fontAssetIdByName: ReadonlyMap<string, string>,
): LottieTextConversion | undefined {
  const tInfo = parseLottieTextDocument(layer);

  if (tInfo == null || typeof tInfo['t'] !== 'string') {
    return undefined;
  }

  const rawFontName = typeof tInfo['f'] === 'string' ? tInfo['f'] : '';
  const fontAssetId = fontAssetIdByName.get(rawFontName !== '' ? rawFontName : 'sans-serif') ??
    fontAssetIdByName.get(rawFontName);

  if (fontAssetId == null) {
    return undefined;
  }

  const rawFontSize = tInfo['s'];
  const fontSize = typeof rawFontSize === 'number' && Number.isFinite(rawFontSize) && rawFontSize > 0
    ? rawFontSize
    : 16;
  const textContent = tInfo['t'].replace(/\r\n/g, '\n').replaceAll('\r', '\n').replaceAll('\u0003', '\n');
  const fc = Array.isArray(tInfo['fc']) ? tInfo['fc'] : undefined;
  const hasFillColor = fc != null &&
    typeof fc[0] === 'number' && Number.isFinite(fc[0]) &&
    typeof fc[1] === 'number' && Number.isFinite(fc[1]) &&
    typeof fc[2] === 'number' && Number.isFinite(fc[2]);
  const baseColor: IRColor = hasFillColor
    ? [clampUnitChannel(fc[0]), clampUnitChannel(fc[1]), clampUnitChannel(fc[2]), 1]
    : [0, 0, 0, 0];
  const color = hasFillColor ? applyStaticTextAnimatorFillColor(layer, baseColor) : baseColor;
  const justify = typeof tInfo['j'] === 'number' ? tInfo['j'] : 0;
  const sz = Array.isArray(tInfo['sz']) ? tInfo['sz'] : undefined;
  const boxPosition = Array.isArray(tInfo['ps']) ? tInfo['ps'] : undefined;

  // Lottie `tr` is measured in 1/1000 em.
  const rawTracking = tInfo['tr'];
  const tracking = typeof rawTracking === 'number' && Number.isFinite(rawTracking) ? rawTracking : 0;
  const letterSpacing = (tracking / 1000) * fontSize;

  // Point text uses a 1.15 em estimate for bold and CJK glyphs.
  const explicitWidth = readPositiveNumber(sz?.[0]);
  const explicitHeight = readPositiveNumber(sz?.[1]);
  const lines = textContent.split('\n');
  const maxLineLength = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const estimatedWidth = explicitWidth != null
    ? explicitWidth
    : fontSize * 1.15 * maxLineLength + letterSpacing * Math.max(maxLineLength - 1, 0);
  const rawLineHeight = tInfo['lh'];
  const lineHeight = typeof rawLineHeight === 'number' && Number.isFinite(rawLineHeight) && rawLineHeight > 0
    ? rawLineHeight
    : fontSize;
  const pointBaselineOffsetY = fontSize + (lineHeight - fontSize) / 3;
  const lineCount = Math.max(1, lines.length);
  // Reserve room below the last baseline so glyph descenders are not clipped in fixed-box renderers.
  const pointDescenderPadding = fontSize * 0.35;
  const estimatedHeight = explicitHeight ??
    (pointBaselineOffsetY + (lineCount - 1) * lineHeight + pointDescenderPadding);
  const hasTextBox = explicitWidth != null && explicitHeight != null;
  const boundsWidth = Math.max(estimatedWidth, 1);
  const boundsHeight = Math.max(estimatedHeight, 1);
  const rawBaselineShift = tInfo['ls'];
  const baselineShift = typeof rawBaselineShift === 'number' && Number.isFinite(rawBaselineShift) &&
    Math.abs(rawBaselineShift) > 1e-6
    ? rawBaselineShift
    : undefined;
  const stroke = parseLottieTextStroke(tInfo);
  const hasUnsupportedAnimators = hasUnsupportedLottieTextAnimators(layer, hasFillColor);

  return {
    content: {
      color,
      text: textContent,
      fontAssetId,
      fontSize,
      letterSpacing,
      lineHeight,
      textAlign: justify >= 0 && justify < 7 ? textAlignMap[justify] : 'left',
      ...(baselineShift != null && { baselineShift }),
      ...(stroke != null && { stroke }),
      ...(hasTextBox && { sizeMode: 'fixed', wrap: true }),
    },
    localBounds: {
      // Paragraph text uses its box; point text aligns its first baseline with the layout origin.
      x: hasTextBox
        ? toFiniteNumber(boxPosition?.[0], 0)
        : getPointTextBoundsX(justify, boundsWidth),
      y: hasTextBox ? toFiniteNumber(boxPosition?.[1], 0) : -pointBaselineOffsetY,
      width: boundsWidth,
      height: boundsHeight,
    },
    hasUnsupportedAnimators,
  };
}

function getPointTextBoundsX(justify: number, width: number): number {
  if (justify === 1) {
    return -width;
  }
  if (justify === 2) {
    return -width / 2;
  }

  return 0;
}

function parseLottieTextStroke(tInfo: Record<string, unknown>): IRTextStroke | undefined {
  const sw = readPositiveNumber(tInfo['sw']);
  const sc = Array.isArray(tInfo['sc']) ? tInfo['sc'] : undefined;

  if (sw == null || sc == null) {
    return undefined;
  }
  const r = typeof sc[0] === 'number' && Number.isFinite(sc[0]) ? Math.min(1, Math.max(0, sc[0])) : 0;
  const g = typeof sc[1] === 'number' && Number.isFinite(sc[1]) ? Math.min(1, Math.max(0, sc[1])) : 0;
  const b = typeof sc[2] === 'number' && Number.isFinite(sc[2]) ? Math.min(1, Math.max(0, sc[2])) : 0;

  return {
    color: [r, g, b, 1],
    width: sw,
    ...(tInfo['of'] === true && { paintOrder: 'fill-first' }),
  };
}

function hasDynamicAnimatorBinding(prop: Record<string, unknown>): boolean {
  return (
    (typeof prop['x'] === 'string' && prop['x'].trim() !== '') ||
    (typeof prop['sid'] === 'string' && prop['sid'].trim() !== '')
  );
}

function readStaticAnimatorScalar(prop: unknown): number | undefined {
  if (typeof prop === 'number' && Number.isFinite(prop)) {
    return prop;
  }
  if (!isRecord(prop) || prop['a'] === 1 || hasDynamicAnimatorBinding(prop)) {
    return undefined;
  }
  const k = prop['k'];

  if (typeof k === 'number' && Number.isFinite(k)) {
    return k;
  }
  if (Array.isArray(k) && typeof k[0] === 'number' && Number.isFinite(k[0])) {
    return k[0];
  }

  return undefined;
}

function readStaticAnimatorRgb(prop: unknown): [number, number, number] | undefined {
  if (!isRecord(prop) || prop['a'] === 1 || hasDynamicAnimatorBinding(prop) || !Array.isArray(prop['k'])) {
    return undefined;
  }
  const k = prop['k'];

  if (
    typeof k[0] === 'number' && Number.isFinite(k[0]) &&
    typeof k[1] === 'number' && Number.isFinite(k[1]) &&
    typeof k[2] === 'number' && Number.isFinite(k[2])
  ) {
    return [clampUnitChannel(k[0]), clampUnitChannel(k[1]), clampUnitChannel(k[2])];
  }

  return undefined;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const s = max === 0 ? 0 : delta / max;
  let h = 0;

  if (delta > 0) {
    if (max === r) {
      h = (g - b + delta * (g < b ? 6 : 0)) / (6 * delta);
    } else if (max === g) {
      h = (b - r + delta * 2) / (6 * delta);
    } else {
      h = (r - g + delta * 4) / (6 * delta);
    }
  }

  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);

  switch (((i % 6) + 6) % 6) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

function isStaticFullRangeSelector(selector: unknown): boolean {
  if (!isRecord(selector) || hasDynamicAnimatorBinding(selector)) {
    return false;
  }
  // Reject expression selectors (`t === 1`), non-Add modes (`m !== 1`), and non-square falloff shapes (`sh !== 1`).
  if (selector['t'] === 1) {
    return false;
  }
  const mode = selector['m'];

  if (mode != null && mode !== 1) {
    return false;
  }
  const shape = selector['sh'];

  if (shape != null && shape !== 1) {
    return false;
  }
  const units = selector['r'];

  if (units != null && units !== 1) {
    return false;
  }
  if (selector['rn'] === 1) {
    return false;
  }
  const start = selector['s'] == null ? 0 : readStaticAnimatorScalar(selector['s']);
  const end = selector['e'] == null ? 100 : readStaticAnimatorScalar(selector['e']);
  const offset = selector['o'] == null ? 0 : readStaticAnimatorScalar(selector['o']);
  const amount = selector['a'] == null ? 100 : readStaticAnimatorScalar(selector['a']);

  return (
    start != null && Math.abs(start) <= 1e-6 &&
    end != null && Math.abs(end - 100) <= 1e-6 &&
    offset != null && Math.abs(offset) <= 1e-6 &&
    amount != null && Math.abs(amount - 100) <= 1e-6
  );
}

function hasFillColorAnimatorProps(props: Record<string, unknown>): boolean {
  return props['fc'] != null || props['fh'] != null || props['fs'] != null || props['fb'] != null;
}

function isStaticIdentityVector(prop: unknown, expected: number): boolean {
  if (!isRecord(prop) || prop['a'] === 1 || hasDynamicAnimatorBinding(prop) || !Array.isArray(prop['k'])) {
    return false;
  }

  return prop['k'].length > 0 && prop['k'].every(
    entry => typeof entry === 'number' && Number.isFinite(entry) && Math.abs(entry - expected) <= 1e-6,
  );
}

function isIdentityTextAnimatorProp(key: string, value: unknown): boolean {
  switch (key) {
    case 'a':
    case 'p':
      return isStaticIdentityVector(value, 0);
    case 's':
      return isStaticIdentityVector(value, 100);
    case 'o': {
      const opacity = readStaticAnimatorScalar(value);

      return opacity != null && Math.abs(opacity - 100) <= 1e-6;
    }
    case 'r':
    case 'rx':
    case 'ry':
    case 'sk':
    case 'sa':
    case 'sw':
    case 't': {
      const scalar = readStaticAnimatorScalar(value);

      return scalar != null && Math.abs(scalar) <= 1e-6;
    }
    default:
      return false;
  }
}

function isStaticHandledColorProp(key: string, value: unknown, hasFillColor: boolean): boolean {
  if (!hasFillColor) {
    return false;
  }
  if (key === 'fc') {
    return readStaticAnimatorRgb(value) != null;
  }
  if (key === 'fh' || key === 'fs' || key === 'fb') {
    return readStaticAnimatorScalar(value) != null;
  }

  return false;
}

/** Reports whether a Lottie Text layer contains text range animators beyond static full-range fill color overrides. */
function hasUnsupportedLottieTextAnimators(layer: LottieLayer, hasFillColor: boolean): boolean {
  const layerRecord = layer as unknown as Record<string, unknown>;
  const textData = isRecord(layerRecord['t']) ? layerRecord['t'] : undefined;
  const animators = Array.isArray(textData?.['a']) ? textData['a'] : undefined;

  if (animators == null || animators.length === 0) {
    return false;
  }

  for (const animator of animators) {
    if (!isRecord(animator) || !isRecord(animator['a'])) {
      continue;
    }
    const entries = Object.entries(animator['a']).filter(([, value]) => value != null);

    if (entries.length === 0) {
      continue;
    }
    if (!isStaticFullRangeSelector(animator['s'])) {
      return true;
    }
    for (const [key, value] of entries) {
      if (isStaticHandledColorProp(key, value, hasFillColor) || isIdentityTextAnimatorProp(key, value)) {
        continue;
      }
      // Allow static `fc` with only a dynamic slot ID (`sid`) when no animation/expression is present.
      if (key === 'fc' && isRecord(value) && value['a'] !== 1 && typeof value['x'] !== 'string') {
        continue;
      }

      return true;
    }
  }

  return false;
}

/**
 * Applies static full-range Lottie text animator fill color properties (`fc`, `fh`, `fs`, `fb`)
 * matching lottie-web's RGB/HSV evaluation order.
 */
function applyStaticTextAnimatorFillColor(layer: LottieLayer, baseColor: IRColor): IRColor {
  const layerRecord = layer as unknown as Record<string, unknown>;
  const textData = isRecord(layerRecord['t']) ? layerRecord['t'] : undefined;
  const animators = Array.isArray(textData?.['a']) ? textData['a'] : undefined;

  if (animators == null || animators.length === 0) {
    return baseColor;
  }

  let rgb: [number, number, number] = [baseColor[0], baseColor[1], baseColor[2]];
  let rgbKnown = true;

  for (const animator of animators) {
    if (!isRecord(animator) || !isRecord(animator['a'])) {
      continue;
    }
    const props = animator['a'];

    if (!isStaticFullRangeSelector(animator['s'])) {
      if (hasFillColorAnimatorProps(props)) {
        rgbKnown = false;
      }
      continue;
    }

    if (props['fc'] != null) {
      const fc = readStaticAnimatorRgb(props['fc']);

      if (fc != null) {
        rgb = fc;
        rgbKnown = true;
      } else {
        rgbKnown = false;
      }
    }
    if (props['fh'] != null) {
      const fh = readStaticAnimatorScalar(props['fh']);

      if (fh == null) {
        rgbKnown = false;
      } else if (rgbKnown) {
        const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
        const nextH = (((h + fh / 360) % 1) + 1) % 1;

        rgb = hsvToRgb(nextH, s, v);
      }
    }
    if (props['fs'] != null) {
      const fs = readStaticAnimatorScalar(props['fs']);

      if (fs == null) {
        rgbKnown = false;
      } else if (rgbKnown) {
        const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);

        rgb = hsvToRgb(h, clampUnitChannel(s + fs / 100), v);
      }
    }
    if (props['fb'] != null) {
      const fb = readStaticAnimatorScalar(props['fb']);

      if (fb == null) {
        rgbKnown = false;
      } else if (rgbKnown) {
        const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);

        rgb = hsvToRgb(h, s, clampUnitChannel(v + fb / 100));
      }
    }
  }

  return [rgb[0], rgb[1], rgb[2], baseColor[3]];
}

function clampUnitChannel(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function readPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function normalizeFontAssetStyle(value: unknown): IRFontAsset['style'] {
  if (typeof value !== 'string') {
    return 'normal';
  }
  const normalized = value.toLowerCase();

  if (normalized.includes('italic')) {
    return 'italic';
  }
  if (normalized.includes('oblique')) {
    return 'oblique';
  }

  return 'normal';
}

function normalizeFontAssetWeight(fontInfo: LottieFont | undefined): number {
  const declaredWeight: unknown = fontInfo?.fWeight;
  const numericWeight = typeof declaredWeight === 'number'
    ? declaredWeight
    : typeof declaredWeight === 'string' && /^\d+$/.test(declaredWeight.trim())
      ? Number(declaredWeight)
      : undefined;

  if (
    numericWeight != null && Number.isInteger(numericWeight) && numericWeight >= 1 && numericWeight <= 1000
  ) {
    return numericWeight;
  }
  const namedWeight = readNamedFontWeight(declaredWeight);

  if (namedWeight != null) {
    return namedWeight;
  }

  return readNamedFontWeight(fontInfo?.fStyle) ?? 400;
}

function readNamedFontWeight(value: unknown): number | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const compactValue = value.toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const [name, weight] of textWeightEntries) {
    if (compactValue.includes(name)) {
      return weight;
    }
  }

  return undefined;
}
