import type { IRImageSourceRect } from '@galacean/animation-ir';
import type { SplitParameter } from '@galacean/effects-specification';
import { roundNumber } from './math';
import type { EffectsSpriteSplit } from '../preserved-data';

export function cleanNormalizedCoordinate(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;

  return Math.abs(rounded - value) < 1e-9 ? rounded : value;
}

export function parseSpriteSplits(value: unknown): EffectsSpriteSplit[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const splits: EffectsSpriteSplit[] = [];

  for (const split of value) {
    if (!isSpriteSplit(split)) {
      return undefined;
    }
    splits.push([split[0], split[1], split[2], split[3], split[4]]);
  }

  return splits;
}

function isSpriteSplit(value: unknown): value is EffectsSpriteSplit {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.slice(0, 4).every(entry => typeof entry === 'number' && Number.isFinite(entry)) &&
    (value[4] === 0 || value[4] === 1)
  );
}

export function mapGESplitToSourceRect(split: EffectsSpriteSplit): IRImageSourceRect | undefined {
  const [sx, sy, sw, sh, flip] = split;
  const rotated = flip === 1;
  const width = cleanNormalizedCoordinate(rotated ? sh : sw);
  const height = cleanNormalizedCoordinate(rotated ? sw : sh);
  const u = cleanNormalizedCoordinate(sx);
  const rawV = 1 - sy - height;
  const v = cleanNormalizedCoordinate(Math.abs(rawV) < 1e-9 ? 0 : rawV);

  if (
    u < 0 || u >= 1 || v < 0 || v >= 1 ||
    width <= 0 || width > 1 || height <= 0 || height > 1 ||
    u + width > 1 + 1e-6 || v + height > 1 + 1e-6
  ) {
    return undefined;
  }
  if (!rotated && u === 0 && v === 0 && width === 1 && height === 1) {
    return undefined;
  }

  return {
    u,
    v,
    width,
    height,
    ...(rotated && { rotated: true }),
  };
}

export function mapSourceRectToGESplit(sourceRect: IRImageSourceRect): SplitParameter {
  const rotated = sourceRect.rotated === true;
  const sx = roundNumber(sourceRect.u, 6);
  const sy = roundNumber(Math.max(0, 1 - sourceRect.v - sourceRect.height), 6);
  const sw = roundNumber(rotated ? sourceRect.height : sourceRect.width, 6);
  const sh = roundNumber(rotated ? sourceRect.width : sourceRect.height, 6);

  return [sx, sy, sw, sh, rotated ? 1 : 0];
}
