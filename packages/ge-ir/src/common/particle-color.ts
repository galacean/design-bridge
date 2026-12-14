import type {
  IRColor, IRGradientColorStop, IRParticleColorExpression,
} from '@galacean/animation-ir';
import { IRParticleColorExpressionType } from '@galacean/animation-ir';
import { ValueType } from '@galacean/effects-specification';
import { normalizeJSONValue } from './json-normalization';
import { clampUnit, roundNumber } from './math';
import { isFiniteNumberTuple } from './particle-math';

const RANDOM_COLOR_PALETTE_SAMPLES = 8;

function tupleUsesByteScale(tuple: readonly number[]): boolean {
  return tuple[0] > 1 + 1e-5 || tuple[1] > 1 + 1e-5 || tuple[2] > 1 + 1e-5 ||
    (tuple.length >= 4 && tuple[3] > 1 + 1e-5);
}

function normalizeStartColorTuple(tuple: readonly number[], forceByteScale?: boolean): IRColor {
  const needsByteScale = forceByteScale ?? tupleUsesByteScale(tuple);
  const scale = needsByteScale ? 1 / 255 : 1;
  const rawAlpha = tuple.length >= 4 ? tuple[3] : (needsByteScale ? 255 : 1);

  return [
    clampUnit(tuple[0] * scale),
    clampUnit(tuple[1] * scale),
    clampUnit(tuple[2] * scale),
    clampUnit(rawAlpha * scale),
  ];
}

function normalizeGradientStops(
  rawStops: readonly unknown[],
  forceByteScale: boolean,
): IRGradientColorStop[] | undefined {
  const validTuples: number[][] = [];

  for (const stop of rawStops) {
    if (!isFiniteNumberTuple(stop, 5)) {
      return undefined;
    }
    validTuples.push(stop);
  }
  if (validTuples.length === 0) {
    return undefined;
  }

  const useByteScale = forceByteScale || validTuples.some(
    stop => stop[1] > 1 + 1e-5 || stop[2] > 1 + 1e-5 || stop[3] > 1 + 1e-5 || stop[4] > 1 + 1e-5,
  );
  const scale = useByteScale ? 1 / 255 : 1;
  const stops: IRGradientColorStop[] = validTuples.map(tuple => [
    clampUnit(tuple[0]),
    clampUnit(tuple[1] * scale),
    clampUnit(tuple[2] * scale),
    clampUnit(tuple[3] * scale),
    clampUnit(tuple[4] * scale),
  ]);

  stops.sort((left, right) => left[0] - right[0]);
  if (stops.length === 1) {
    const [, r, g, b, a] = stops[0];

    return [
      [0, r, g, b, a],
      [1, r, g, b, a],
    ];
  }

  return stops;
}

export function isDefaultOpaqueWhiteStartColor(expression: IRParticleColorExpression | undefined): boolean {
  if (expression == null) {
    return true;
  }
  if (expression.type !== IRParticleColorExpressionType.Constant) {
    return false;
  }

  return expression.color.every(channel => Math.abs(channel - 1) <= 1e-4);
}

export function scaleIRParticleStartColorOpacity(
  expression: IRParticleColorExpression,
  opacity: number,
): IRParticleColorExpression {
  const scaleColor = (color: IRColor): IRColor => [
    color[0],
    color[1],
    color[2],
    clampUnit(color[3] * opacity),
  ];

  switch (expression.type) {
    case IRParticleColorExpressionType.Constant:
      return { type: expression.type, color: scaleColor(expression.color) };
    case IRParticleColorExpressionType.RandomBetweenColors:
      return { type: expression.type, min: scaleColor(expression.min), max: scaleColor(expression.max) };
    case IRParticleColorExpressionType.RandomFromPalette:
      return { type: expression.type, colors: expression.colors.map(scaleColor) };
    case IRParticleColorExpressionType.Gradient:
      return {
        type: expression.type,
        stops: expression.stops.map(stop => [stop[0], stop[1], stop[2], stop[3], clampUnit(stop[4] * opacity)]),
      };
  }
}

function isFiniteColorTuple(value: unknown): value is number[] {
  return Array.isArray(value) &&
    (value.length === 3 || value.length === 4) &&
    value.every(entry => typeof entry === 'number' && Number.isFinite(entry));
}

export function parseGEParticleStartColor(value: unknown): IRParticleColorExpression | undefined {
  if (value == null) {
    return undefined;
  }
  if (isFiniteColorTuple(value)) {
    return {
      type: IRParticleColorExpressionType.Constant,
      color: normalizeStartColorTuple(value),
    };
  }
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }

  const kind: unknown = value[0];
  const payload: unknown = value[1];

  if (kind === ValueType.RGBA_COLOR && isFiniteColorTuple(payload)) {
    return {
      type: IRParticleColorExpressionType.Constant,
      color: normalizeStartColorTuple(payload),
    };
  }
  if (kind === ValueType.COLORS && Array.isArray(payload) && payload.length > 0) {
    const rawEntries: number[][] = [];

    for (const entry of payload) {
      if (!isFiniteColorTuple(entry)) {
        return undefined;
      }
      rawEntries.push(entry);
    }
    const paletteUsesBytes = rawEntries.some(tupleUsesByteScale);
    const colors: IRColor[] = rawEntries.map(entry => normalizeStartColorTuple(entry, paletteUsesBytes));

    return {
      type: IRParticleColorExpressionType.RandomFromPalette,
      colors,
    };
  }
  if (kind === ValueType.GRADIENT_COLOR && Array.isArray(payload)) {
    const stops = normalizeGradientStops(payload, false);

    return stops == null ? undefined : { type: IRParticleColorExpressionType.Gradient, stops };
  }

  return undefined;
}

/**
 * Parse GE `colorOverLifetime.color`, `trails.colorOverTrail`, or `trails.colorOverLifetime`
 * (`0..255` unsigned byte RGBA stops in `imageDataFromGradient`) into `0..1` `IRGradientColorStop[]`.
 */
export function parseGEParticleGradient255(
  value: unknown,
  allowConstantRGBA = true,
): IRGradientColorStop[] | undefined {
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }
  const kind: unknown = value[0];
  const payload: unknown = value[1];

  if (allowConstantRGBA && kind === ValueType.RGBA_COLOR && isFiniteColorTuple(payload)) {
    const r = clampUnit(payload[0] / 255);
    const g = clampUnit(payload[1] / 255);
    const b = clampUnit(payload[2] / 255);
    const a = clampUnit((payload.length >= 4 ? payload[3] : 255) / 255);

    return [
      [0, r, g, b, a],
      [1, r, g, b, a],
    ];
  }
  if (kind === ValueType.GRADIENT_COLOR && Array.isArray(payload)) {
    return normalizeGradientStops(payload, true);
  }

  return undefined;
}

function colorsMatch(left: IRColor, right: IRColor, tolerance: number): boolean {
  return left.every((channel, index) => Math.abs(channel - right[index]) <= tolerance);
}

function stopsMatch(
  left: readonly IRGradientColorStop[],
  right: readonly IRGradientColorStop[],
  tolerance: number,
): boolean {
  return left.length === right.length && left.every((stop, index) => {
    const candidate = right[index];

    return Math.abs(stop[0] - candidate[0]) <= 1e-5 &&
      Math.abs(stop[1] - candidate[1]) <= tolerance &&
      Math.abs(stop[2] - candidate[2]) <= tolerance &&
      Math.abs(stop[3] - candidate[3]) <= tolerance &&
      Math.abs(stop[4] - candidate[4]) <= tolerance;
  });
}

function startColorExpressionsMatch(
  left: IRParticleColorExpression,
  right: IRParticleColorExpression,
  tolerance = 1e-4,
): boolean {
  switch (left.type) {
    case IRParticleColorExpressionType.Constant:
      return right.type === IRParticleColorExpressionType.Constant && colorsMatch(left.color, right.color, tolerance);
    case IRParticleColorExpressionType.RandomBetweenColors:
      return right.type === IRParticleColorExpressionType.RandomBetweenColors &&
        colorsMatch(left.min, right.min, tolerance) &&
        colorsMatch(left.max, right.max, tolerance);
    case IRParticleColorExpressionType.RandomFromPalette:
      return right.type === IRParticleColorExpressionType.RandomFromPalette &&
        left.colors.length === right.colors.length &&
        left.colors.every((color, index) => colorsMatch(color, right.colors[index], tolerance));
    case IRParticleColorExpressionType.Gradient:
      return right.type === IRParticleColorExpressionType.Gradient && stopsMatch(left.stops, right.stops, tolerance);
  }
}

function formatUnitColor(color: IRColor): [number, number, number, number] {
  return [
    roundNumber(clampUnit(color[0]), 4),
    roundNumber(clampUnit(color[1]), 4),
    roundNumber(clampUnit(color[2]), 4),
    roundNumber(clampUnit(color[3]), 4),
  ];
}

export function restoreGEParticleStartColor(
  expression: IRParticleColorExpression,
  preservedSource: unknown,
): { value: unknown; approximatedRandomBetweenColors: boolean } {
  const parsedPreserved = parseGEParticleStartColor(preservedSource);

  if (parsedPreserved != null && startColorExpressionsMatch(parsedPreserved, expression)) {
    return { value: normalizeJSONValue(preservedSource), approximatedRandomBetweenColors: false };
  }

  switch (expression.type) {
    case IRParticleColorExpressionType.Constant:
      return {
        value: [ValueType.RGBA_COLOR, formatUnitColor(expression.color)],
        approximatedRandomBetweenColors: false,
      };
    case IRParticleColorExpressionType.RandomFromPalette:
      return {
        value: [ValueType.COLORS, expression.colors.map(formatUnitColor)],
        approximatedRandomBetweenColors: false,
      };
    case IRParticleColorExpressionType.Gradient:
      return {
        value: [
          ValueType.GRADIENT_COLOR,
          expression.stops.map(stop => [
            roundNumber(clampUnit(stop[0]), 6),
            roundNumber(clampUnit(stop[1]), 4),
            roundNumber(clampUnit(stop[2]), 4),
            roundNumber(clampUnit(stop[3]), 4),
            roundNumber(clampUnit(stop[4]), 4),
          ]),
        ],
        approximatedRandomBetweenColors: false,
      };
    case IRParticleColorExpressionType.RandomBetweenColors: {
      const palette: Array<[number, number, number, number]> = [];

      for (let index = 0; index < RANDOM_COLOR_PALETTE_SAMPLES; index++) {
        const t = index / (RANDOM_COLOR_PALETTE_SAMPLES - 1);

        palette.push(formatUnitColor([
          expression.min[0] + (expression.max[0] - expression.min[0]) * t,
          expression.min[1] + (expression.max[1] - expression.min[1]) * t,
          expression.min[2] + (expression.max[2] - expression.min[2]) * t,
          expression.min[3] + (expression.max[3] - expression.min[3]) * t,
        ]));
      }

      return {
        value: [ValueType.COLORS, palette],
        approximatedRandomBetweenColors: true,
      };
    }
  }
}

export function restoreGEParticleGradient255(
  stops: readonly IRGradientColorStop[],
  preservedSource: unknown,
): unknown {
  const parsedPreserved = parseGEParticleGradient255(preservedSource);

  // Allow 0.51 / 255 (~0.002) tolerance so byte-quantized GE stops round-trip verbatim.
  if (parsedPreserved != null && stopsMatch(parsedPreserved, stops, 0.51 / 255)) {
    return normalizeJSONValue(preservedSource);
  }

  return [
    ValueType.GRADIENT_COLOR,
    stops.map(stop => [
      roundNumber(clampUnit(stop[0]), 6),
      roundNumber(clampUnit(stop[1]) * 255, 4),
      roundNumber(clampUnit(stop[2]) * 255, 4),
      roundNumber(clampUnit(stop[3]) * 255, 4),
      roundNumber(clampUnit(stop[4]) * 255, 4),
    ]),
  ];
}
