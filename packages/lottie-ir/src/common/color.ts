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

function toHexByte(channel: number): string {
  const clamped = Math.min(255, Math.max(0, Math.round(channel * 255)));

  return clamped.toString(16).padStart(2, '0');
}

/** Formats normalized RGB channels of an `IRColor` as a `#rrggbb` Lottie solid color string. */
export function formatIRColorToHex(color: IRColor): string {
  return `#${toHexByte(color[0])}${toHexByte(color[1])}${toHexByte(color[2])}`;
}
