import type { IRColor } from '@galacean/animation-ir';

/** Parses `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` Lottie solid hex colors into normalized RGBA. */
export function parseHexColorToIR(hexValue: unknown): IRColor | undefined {
  if (typeof hexValue !== 'string' || hexValue.trim() === '') {
    return undefined;
  }

  const raw = hexValue.trim().replace(/^#/, '');
  let rgbHex: string;
  let alpha = 1;

  if (raw.length === 3 || raw.length === 4) {
    rgbHex = `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`;
    if (raw.length === 4) {
      if (!/^[0-9a-fA-F]$/.test(raw[3])) {
        return undefined;
      }
      alpha = Number.parseInt(`${raw[3]}${raw[3]}`, 16) / 255;
    }
  } else if (raw.length === 6 || raw.length === 8) {
    rgbHex = raw.slice(0, 6);
    if (raw.length === 8) {
      const alphaHex = raw.slice(6, 8);

      if (!/^[0-9a-fA-F]{2}$/.test(alphaHex)) {
        return undefined;
      }
      alpha = Number.parseInt(alphaHex, 16) / 255;
    }
  } else {
    return undefined;
  }

  if (!/^[0-9a-fA-F]{6}$/.test(rgbHex)) {
    return undefined;
  }

  const r = Number.parseInt(rgbHex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(rgbHex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(rgbHex.slice(4, 6), 16) / 255;

  return [r, g, b, alpha];
}

function toHexByte(channel: number): string {
  const clamped = Math.min(255, Math.max(0, Math.round(channel * 255)));

  return clamped.toString(16).padStart(2, '0');
}

/** Formats normalized RGB channels of an `IRColor` as a `#rrggbb` Lottie solid color string. */
export function formatIRColorToHex(color: IRColor): string {
  return `#${toHexByte(color[0])}${toHexByte(color[1])}${toHexByte(color[2])}`;
}
