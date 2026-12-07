import type { IRFontAsset } from '@galacean/animation-ir';
import { getIRResourceSourceUrl } from '@galacean/animation-ir/adapter';
import type { Text } from '@lottie-animation-community/lottie-types';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import type { LottieFontAssetPreservedData, LottieToIRPreservedData } from '../../preserved-data';
import type { LottieFontPool } from '../types';

const DEFAULT_LOTTIE_FONT_ASCENT = 75;

/** Initializes the scene-wide Lottie Font pool from IR Font Assets and optional preserved font bindings. */
export function createLottieFontPool(
  fontAssets: readonly IRFontAsset[],
  preservedData?: LottieToIRPreservedData,
): LottieFontPool {
  const fontByIRId = new Map<string, Text.Font>();
  const fontByFName = new Map<string, Text.Font>();
  const usedFontNames = new Set<string>();

  const registerFont = (assetId: string, entry: Text.Font): void => {
    usedFontNames.add(entry.fName);
    fontByIRId.set(assetId, entry);
    if (!fontByFName.has(entry.fName)) {
      fontByFName.set(entry.fName, entry);
    }
  };

  // First pass: register preserved font bindings so retained `fName` references never collide.
  for (const asset of fontAssets) {
    const binding = preservedData?.assetBindings[asset.id];

    if (binding?.assetType !== 'font') {
      continue;
    }
    const entry = buildPreservedFontEntry(binding);

    registerFont(asset.id, entry);
  }

  // Second pass: synthesize deterministic `Text.Font` descriptors for normalized IR Font Assets.
  for (const asset of fontAssets) {
    if (fontByIRId.has(asset.id)) {
      continue;
    }
    const fStyle = formatLottieFontStyle(asset.weight, asset.style);
    const compactStyle = fStyle.replace(/\s+/g, '');
    const baseName = `${asset.family}-${compactStyle}`;
    const fName = allocateUniqueFontName(baseName, usedFontNames);
    const entry = buildNormalizedFontEntry(asset, fName, fStyle);

    registerFont(asset.id, entry);
  }

  return {
    fontByIRId,
    fontByFName,
    emittedFontNames: new Set<string>(),
  };
}

/** Acquires the Lottie `Text.Font` entry for a referenced IR Font Asset and marks it for `fonts.list` emission. */
export function acquireLottieFontRef(fontAssetId: string, fontPool: LottieFontPool): Text.Font {
  const entry = fontPool.fontByIRId.get(fontAssetId);

  if (entry == null) {
    throw new TypeError(`[lottie-ir:ir2lottie] Missing IR Font Asset '${fontAssetId}' in scene.assets.`);
  }
  fontPool.emittedFontNames.add(entry.fName);

  return entry;
}

/** Marks any `f` font names referenced inside a preserved Lottie `t` payload for `fonts.list` emission. */
export function markPreservedTextDataFonts(textData: Record<string, unknown>, fontPool: LottieFontPool): void {
  const documentProp = isRecord(textData['d']) ? textData['d'] : undefined;
  const keyframes = Array.isArray(documentProp?.['k']) ? documentProp['k'] : undefined;

  if (keyframes == null) {
    return;
  }
  for (const keyframe of keyframes) {
    const doc = isRecord(keyframe) && isRecord(keyframe['s']) ? keyframe['s'] : undefined;
    const fontName = doc?.['f'];

    if (typeof fontName === 'string' && fontName !== '') {
      fontPool.emittedFontNames.add(fontName);
    }
  }
}

/** Collects the ordered `fonts.list` array for exported Lottie Text layers. */
export function collectExportedLottieFonts(
  fontAssets: readonly IRFontAsset[],
  fontPool: LottieFontPool,
  includeAllPreservedFonts: boolean,
  preservedData?: LottieToIRPreservedData,
): Text.Font[] {
  const result: Text.Font[] = [];
  const emitted = new Set<string>();

  for (const asset of fontAssets) {
    const entry = fontPool.fontByIRId.get(asset.id);

    if (entry == null || emitted.has(entry.fName)) {
      continue;
    }
    const isPreserved = preservedData?.assetBindings[asset.id]?.assetType === 'font';

    if (fontPool.emittedFontNames.has(entry.fName) || (includeAllPreservedFonts && isPreserved)) {
      emitted.add(entry.fName);
      result.push(normalizeJSONValue(entry as unknown as Record<string, unknown>) as unknown as Text.Font);
    }
  }

  for (const fontName of fontPool.emittedFontNames) {
    if (emitted.has(fontName)) {
      continue;
    }
    const entry = fontPool.fontByFName.get(fontName);

    if (entry != null) {
      emitted.add(fontName);
      result.push(normalizeJSONValue(entry as unknown as Record<string, unknown>) as unknown as Text.Font);
    }
  }

  return result;
}

function buildPreservedFontEntry(binding: LottieFontAssetPreservedData): Text.Font {
  const font: Text.Font = {
    ...(binding.extraFields != null ? normalizeJSONValue(binding.extraFields) : {}),
    fName: binding.fName,
    fFamily: binding.fFamily,
    fStyle: binding.fStyle,
    origin: (binding.origin ?? (binding.fPath != null && binding.fPath !== '' ? 3 : 0)) as Text.Font['origin'],
    ascent: binding.ascent ?? DEFAULT_LOTTIE_FONT_ASCENT,
  };

  if (binding.fWeight != null) {
    font.fWeight = binding.fWeight;
  }
  if (binding.fPath != null) {
    font.fPath = binding.fPath;
  }
  if (binding.fClass != null) {
    font.fClass = binding.fClass;
  }

  return font;
}

function buildNormalizedFontEntry(asset: IRFontAsset, fName: string, fStyle: string): Text.Font {
  if (asset.source.kind === 'system') {
    return {
      fName,
      fFamily: asset.family,
      fStyle,
      fWeight: String(asset.weight),
      ascent: DEFAULT_LOTTIE_FONT_ASCENT,
      origin: 0,
    };
  }

  const fPath = getIRResourceSourceUrl(asset.source);
  const origin: Text.Font['origin'] = isStylesheetFontUrl(fPath) ? 1 : 3;

  return {
    fName,
    fFamily: asset.family,
    fStyle,
    fWeight: String(asset.weight),
    fPath,
    ascent: DEFAULT_LOTTIE_FONT_ASCENT,
    origin,
  };
}

function isStylesheetFontUrl(url: string): boolean {
  return /\.css(?:[?#]|$)/i.test(url) || /fonts\.googleapis\.com\/css/i.test(url);
}

function formatLottieFontStyle(weight: number, style: IRFontAsset['style']): string {
  const weightLabel = formatWeightLabel(weight);

  if (style === 'normal') {
    return weightLabel;
  }
  const postureLabel = style === 'italic' ? 'Italic' : 'Oblique';

  return weightLabel === 'Regular' ? postureLabel : `${weightLabel} ${postureLabel}`;
}

function formatWeightLabel(weight: number): string {
  if (weight <= 150) {
    return 'Thin';
  }
  if (weight <= 250) {
    return 'ExtraLight';
  }
  if (weight <= 350) {
    return 'Light';
  }
  if (weight <= 450) {
    return 'Regular';
  }
  if (weight <= 550) {
    return 'Medium';
  }
  if (weight <= 650) {
    return 'SemiBold';
  }
  if (weight <= 750) {
    return 'Bold';
  }
  if (weight <= 850) {
    return 'ExtraBold';
  }

  return 'Black';
}

function allocateUniqueFontName(preferredName: string, usedNames: Set<string>): string {
  const base = preferredName.trim() !== '' ? preferredName.trim() : 'sans-serif-Regular';

  if (!usedNames.has(base)) {
    usedNames.add(base);

    return base;
  }

  let suffix = 2;

  while (usedNames.has(`${base}-${suffix}`)) {
    suffix++;
  }
  const allocated = `${base}-${suffix}`;

  usedNames.add(allocated);

  return allocated;
}
