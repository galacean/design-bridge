import type { IRColor } from '@galacean/animation-ir';

/** Parses a `#rrggbb` Lottie solid color string into normalized RGBA with opaque alpha. */
export function parseHexColorToIR(hexValue: unknown): IRColor | undefined {
  if (typeof hexValue !== 'string' || hexValue === '') {
    return undefined;
  }

  const hex = hexValue.replace('#', '');

  if (hex.length < 6) {
    return undefined;
  }

  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;

  if (![r, g, b].every(channel => Number.isFinite(channel))) {
    return undefined;
  }

  return [r, g, b, 1];
}
