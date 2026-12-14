import { mapIRParticleScalarValues } from '@galacean/animation-ir/adapter';
import { normalizeZero } from './coordinate-mapping';
import { normalizeJSONValue } from './json-normalization';
import type {
  IRParticleCurveKeyframe, IRParticleCurvePoint, IRParticleScalarExpression,
} from '@galacean/animation-ir';
import {
  BezierKeyframeType, type BezierKeyframeValue, type NumberExpression, ValueType,
} from '@galacean/effects-specification';

function isFiniteTuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(
    entry => typeof entry === 'number' && Number.isFinite(entry),
  );
}

function createPoint(progress: number, value: number): IRParticleCurvePoint {
  return { progress, value };
}

interface ParsedBezierKeyframe {
  keyframe: IRParticleCurveKeyframe;
  holdIn: boolean;
  holdOut: boolean;
}

function createParsedKeyframe(keyframe: IRParticleCurveKeyframe): ParsedBezierKeyframe {
  return { keyframe, holdIn: false, holdOut: false };
}

function parseBezierKeyframe(value: unknown): ParsedBezierKeyframe | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const entry = value as unknown[];
  const type = entry[0];
  const data = entry[1];
  const mark = entry[2];

  switch (type) {
    case BezierKeyframeType.AUTO:
    case BezierKeyframeType.EASE:
      return isFiniteTuple(data, 6)
        ? createParsedKeyframe({
            inControl: createPoint(data[0], data[1]),
            progress: data[2],
            value: data[3],
            outControl: createPoint(data[4], data[5]),
          })
        : undefined;
    case BezierKeyframeType.EASE_IN:
      return isFiniteTuple(data, 4)
        ? createParsedKeyframe({
            inControl: createPoint(data[0], data[1]),
            progress: data[2],
            value: data[3],
          })
        : undefined;
    case BezierKeyframeType.EASE_OUT:
      return isFiniteTuple(data, 4)
        ? createParsedKeyframe({
            progress: data[0],
            value: data[1],
            outControl: createPoint(data[2], data[3]),
          })
        : undefined;
    case BezierKeyframeType.LINE:
    case BezierKeyframeType.LINE_OUT:
      return isFiniteTuple(data, 2)
        ? createParsedKeyframe({ progress: data[0], value: data[1] })
        : undefined;
    case BezierKeyframeType.HOLD:
      return parseHoldKeyframe(data, mark);
    default:
      return undefined;
  }
}

function parseHoldKeyframe(data: unknown, mark: unknown): ParsedBezierKeyframe | undefined {
  if (mark === BezierKeyframeType.EASE_IN && isFiniteTuple(data, 4)) {
    return {
      keyframe: {
        inControl: createPoint(data[0], data[1]),
        progress: data[2],
        value: data[3],
      },
      holdIn: false,
      holdOut: true,
    };
  }
  if (mark === BezierKeyframeType.EASE_OUT && isFiniteTuple(data, 4)) {
    return {
      keyframe: {
        progress: data[0],
        value: data[1],
        outControl: createPoint(data[2], data[3]),
      },
      holdIn: true,
      holdOut: false,
    };
  }
  if (!isFiniteTuple(data, 2)) {
    return undefined;
  }
  if (mark === BezierKeyframeType.LINE) {
    return {
      keyframe: { progress: data[0], value: data[1] },
      holdIn: false,
      holdOut: true,
    };
  }
  if (mark === BezierKeyframeType.LINE_OUT) {
    return {
      keyframe: { progress: data[0], value: data[1] },
      holdIn: true,
      holdOut: false,
    };
  }
  if (mark === BezierKeyframeType.HOLD) {
    return {
      keyframe: { progress: data[0], value: data[1] },
      holdIn: true,
      holdOut: true,
    };
  }

  return undefined;
}

function parseBezierCurve(value: unknown): IRParticleScalarExpression | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const parsedKeyframes = value.map(parseBezierKeyframe);

  if (!parsedKeyframes.every((keyframe): keyframe is ParsedBezierKeyframe => keyframe != null)) {
    return undefined;
  }

  const keyframes = parsedKeyframes.map(parsed => ({ ...parsed.keyframe }));

  for (const [index, keyframe] of keyframes.entries()) {
    const current = parsedKeyframes[index];
    const next = parsedKeyframes[index + 1];

    if (current.holdOut || next?.holdIn === true) {
      keyframe.hold = true;
    }
  }

  return { type: 'curve', keyframes };
}

function parseLineCurve(value: unknown): IRParticleScalarExpression | undefined {
  if (!Array.isArray(value) || value.length === 0 || !value.every(point => isFiniteTuple(point, 2))) {
    return undefined;
  }

  return {
    type: 'curve',
    keyframes: value.map(point => ({ progress: point[0], value: point[1] })),
  };
}

function parseHermiteCurve(value: unknown): IRParticleScalarExpression | undefined {
  if (!Array.isArray(value) || value.length === 0 || !value.every(point => isFiniteTuple(point, 4))) {
    return undefined;
  }

  const points = value;
  const keyframes: IRParticleCurveKeyframe[] = points.map(point => ({
    progress: point[0],
    value: point[1],
  }));

  for (let index = 0; index < points.length - 1; index++) {
    const point = points[index];
    const nextPoint = points[index + 1];
    const progressDelta = nextPoint[0] - point[0];

    keyframes[index].outControl = createPoint(
      point[0] + progressDelta / 3,
      point[1] + point[3] * progressDelta / 3,
    );
    keyframes[index + 1].inControl = createPoint(
      nextPoint[0] - progressDelta / 3,
      nextPoint[1] - nextPoint[2] * progressDelta / 3,
    );
  }

  return { type: 'curve', keyframes };
}

export function parseGEParticleScalarExpression(value: unknown): IRParticleScalarExpression | undefined {
  const expression = parseScalarExpression(value);

  return expression?.type === 'curve'
    ? { ...expression, keyframes: cropCurve(expression.keyframes) }
    : expression;
}

function parseScalarExpression(value: unknown): IRParticleScalarExpression | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { type: 'constant', value: normalizeZero(value) };
  }
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }

  switch (value[0]) {
    case ValueType.CONSTANT:
      return typeof value[1] === 'number' && Number.isFinite(value[1])
        ? { type: 'constant', value: normalizeZero(value[1]) }
        : undefined;
    case ValueType.RANDOM:
      return isFiniteTuple(value[1], 2)
        ? {
            type: 'randomBetweenConstants',
            min: normalizeZero(Math.min(...value[1])),
            max: normalizeZero(Math.max(...value[1])),
          }
        : undefined;
    case ValueType.LINE:
      return parseLineCurve(value[1]);
    case ValueType.CURVE:
      return parseHermiteCurve(value[1]);
    case ValueType.BEZIER_CURVE: {
      return parseBezierCurve(value[1]);
    }
    default:
      return undefined;
  }
}

function pointValues(point: IRParticleCurvePoint): [number, number] {
  return [point.progress, point.value];
}

function convertIRCurveKeyframeToGE(keyframe: IRParticleCurveKeyframe): BezierKeyframeValue {
  const point = pointValues(keyframe);
  const outgoingHold = keyframe.hold === true;

  if (outgoingHold) {
    if (keyframe.inControl != null) {
      return [
        BezierKeyframeType.HOLD,
        [...pointValues(keyframe.inControl), ...point],
        BezierKeyframeType.EASE_IN,
      ];
    }

    return [BezierKeyframeType.HOLD, point, BezierKeyframeType.LINE];
  }
  if (keyframe.inControl != null && keyframe.outControl != null) {
    return [
      BezierKeyframeType.EASE,
      [...pointValues(keyframe.inControl), ...point, ...pointValues(keyframe.outControl)],
      BezierKeyframeType.EASE,
    ];
  }
  if (keyframe.inControl != null) {
    return [
      BezierKeyframeType.EASE_IN,
      [...pointValues(keyframe.inControl), ...point],
      BezierKeyframeType.EASE_IN,
    ];
  }
  if (keyframe.outControl != null) {
    return [
      BezierKeyframeType.EASE_OUT,
      [...point, ...pointValues(keyframe.outControl)],
      BezierKeyframeType.EASE_OUT,
    ];
  }

  return [BezierKeyframeType.LINE, point, BezierKeyframeType.LINE];
}

export function convertIRParticleScalarExpressionToGE(
  expression: IRParticleScalarExpression,
): NumberExpression {
  switch (expression.type) {
    case 'constant':
      return [ValueType.CONSTANT, expression.value];
    case 'randomBetweenConstants':
      return [ValueType.RANDOM, [expression.min, expression.max]];
    case 'curve':
      return [ValueType.BEZIER_CURVE, expression.keyframes.map(convertIRCurveKeyframeToGE)];
  }
}

export function isValidIRParticleScalarExpression(expression: IRParticleScalarExpression): boolean {
  if (expression.type !== 'curve') {
    return true;
  }
  if (expression.keyframes.length === 0) {
    return false;
  }

  let previousProgress = -Infinity;

  for (const keyframe of expression.keyframes) {
    if (
      !Number.isFinite(keyframe.progress) ||
      keyframe.progress < 0 ||
      keyframe.progress > 1 ||
      keyframe.progress <= previousProgress
    ) {
      return false;
    }
    previousProgress = keyframe.progress;
  }

  return true;
}

export function parseValidGEParticleScalarExpression(value: unknown): IRParticleScalarExpression | undefined {
  const parsed = parseGEParticleScalarExpression(value);

  return parsed != null && isValidIRParticleScalarExpression(parsed) ? parsed : undefined;
}

function deduplicateNonDecreasingKeyframes(source: IRParticleCurveKeyframe[]): IRParticleCurveKeyframe[] {
  const result: IRParticleCurveKeyframe[] = [];

  for (let index = 0; index < source.length; index++) {
    const first = source[index];
    let last = first;

    while (index + 1 < source.length && source[index + 1].progress === first.progress) {
      index++;
      last = source[index];
    }

    if (first === last) {
      result.push(normalizeJSONValue(first));
    } else {
      const previous = result[result.length - 1];

      if (
        previous != null &&
        previous.outControl == null &&
        first.inControl == null &&
        Math.abs(previous.value - first.value) <= 1e-6 &&
        Math.abs(first.value - last.value) > 1e-6
      ) {
        previous.hold = true;
      }

      const collapsed = normalizeJSONValue(last);

      if (Math.abs(first.value - last.value) > 1e-6) {
        delete collapsed.inControl;
      }
      result.push(collapsed);
    }
  }

  return result;
}

function cropCurve(source: IRParticleCurveKeyframe[]): IRParticleCurveKeyframe[] {
  if (
    source.length === 0 ||
    source.some((keyframe, index) => index > 0 && keyframe.progress < source[index - 1].progress)
  ) {
    return source;
  }
  const hasDuplicateProgress = source.some(
    (keyframe, index) => index > 0 && keyframe.progress === source[index - 1].progress,
  );
  const keyframes = hasDuplicateProgress ? deduplicateNonDecreasingKeyframes(source) : normalizeJSONValue(source);
  const wasCroppedLeft = keyframes[0].progress < 0;
  const wasCroppedRight = keyframes[keyframes.length - 1].progress > 1;

  for (const boundary of [0, 1]) {
    const index = keyframes.findIndex((keyframe, i) =>
      keyframe.progress < boundary && (keyframes[i + 1]?.progress ?? -Infinity) > boundary,
    );

    if (index < 0) {
      continue;
    }
    const left = keyframes[index];
    const right = keyframes[index + 1];
    let middle: IRParticleCurveKeyframe;

    if (left.hold === true) {
      middle = { progress: boundary, value: left.value, hold: true };
    } else if (left.outControl == null && right.inControl == null) {
      middle = interpolatePoint(left, right, (boundary - left.progress) / (right.progress - left.progress));
      middle.progress = boundary;
    } else {
      const span = right.progress - left.progress;
      const control1 = left.outControl ?? { progress: left.progress + span / 3, value: left.value };
      const control2 = right.inControl ?? { progress: right.progress - span / 3, value: right.value };
      let low = 0;
      let high = 1;

      for (let iteration = 0; iteration < 50; iteration++) {
        const t = (low + high) / 2;
        const a = interpolatePoint(left, control1, t);
        const b = interpolatePoint(control1, control2, t);
        const c = interpolatePoint(control2, right, t);
        const point = interpolatePoint(interpolatePoint(a, b, t), interpolatePoint(b, c, t), t);

        if (point.progress < boundary) {
          low = t;
        } else {
          high = t;
        }
      }
      const t = (low + high) / 2;
      const a = interpolatePoint(left, control1, t);
      const b = interpolatePoint(control1, control2, t);
      const c = interpolatePoint(control2, right, t);
      const d = interpolatePoint(a, b, t);
      const e = interpolatePoint(b, c, t);

      middle = { ...interpolatePoint(d, e, t), progress: boundary, inControl: d, outControl: e };
      left.outControl = a;
      right.inControl = c;
    }
    keyframes.splice(index + 1, 0, middle);
  }
  const cropped = keyframes.filter(keyframe => keyframe.progress >= 0 && keyframe.progress <= 1);

  if (cropped.length > 0) {
    if (wasCroppedLeft) {
      delete cropped[0].inControl;
    }
    if (wasCroppedRight) {
      delete cropped[cropped.length - 1].outControl;
    }

    return cropped;
  }
  const nearest = keyframes[0].progress > 1 ? keyframes[0] : keyframes[keyframes.length - 1];

  return [{ progress: Math.max(0, Math.min(1, nearest.progress)), value: nearest.value }];
}

function interpolatePoint(a: IRParticleCurvePoint, b: IRParticleCurvePoint, t: number): IRParticleCurvePoint {
  return { progress: a.progress + (b.progress - a.progress) * t, value: a.value + (b.value - a.value) * t };
}

export function scaleIRParticleScalar(
  expression: IRParticleScalarExpression,
  factor: number,
): IRParticleScalarExpression {
  if (factor === 1) {
    return expression;
  }
  if (expression.type === 'randomBetweenConstants') {
    const first = normalizeZero(expression.min * factor);
    const second = normalizeZero(expression.max * factor);

    return {
      type: 'randomBetweenConstants',
      min: Math.min(first, second),
      max: Math.max(first, second),
    };
  }

  return mapIRParticleScalarValues(expression, value => normalizeZero(value * factor));
}

export function clampIRParticleScalarRange(
  expression: IRParticleScalarExpression,
  min?: number,
  max?: number,
): { expression: IRParticleScalarExpression; clamped: boolean } {
  let clamped = false;
  const clampVal = (raw: number): number => {
    let next = raw;

    if (min !== undefined && next < min) {
      if (min - next > 1e-5) {
        clamped = true;
      }
      next = min;
    }
    if (max !== undefined && next > max) {
      if (next - max > 1e-5) {
        clamped = true;
      }
      next = max;
    }

    return normalizeZero(next);
  };

  if (expression.type === 'constant') {
    return {
      expression: { type: 'constant', value: clampVal(expression.value) },
      clamped,
    };
  }
  if (expression.type === 'randomBetweenConstants') {
    const low = clampVal(expression.min);
    const high = clampVal(expression.max);

    return {
      expression: { type: 'randomBetweenConstants', min: Math.min(low, high), max: Math.max(low, high) },
      clamped,
    };
  }

  return {
    expression: {
      type: 'curve',
      keyframes: expression.keyframes.map(kf => ({
        ...kf,
        value: clampVal(kf.value),
      })),
    },
    clamped,
  };
}

export function isConstantParticleScalar(
  expression: IRParticleScalarExpression | undefined,
  expectedValue: number,
  tolerance = 1e-6,
): boolean {
  return expression?.type === 'constant' && Math.abs(expression.value - expectedValue) <= tolerance;
}

export function hasPositiveParticleScalarValues(expression: IRParticleScalarExpression): boolean {
  if (expression.type === 'constant') {
    return expression.value > 0;
  }
  if (expression.type === 'randomBetweenConstants') {
    return expression.min > 0 && expression.max > 0;
  }

  return expression.keyframes.every(kf => kf.value > 0);
}

function matchesParticleExpression(
  sourceInGE: IRParticleScalarExpression,
  currentInIR: IRParticleScalarExpression,
  scaleToIR = 1,
): boolean {
  const scaledSource = scaleIRParticleScalar(sourceInGE, scaleToIR);
  const matchesValue = (expected: number, actual: number): boolean => {
    if (expected === actual) {
      return true;
    }
    const tolerance = scaleToIR === 1
      ? 0
      : 1e-9 * Math.max(1, Math.abs(actual));

    return Math.abs(actual - expected) <= Math.max(tolerance, 4 * Number.EPSILON * Math.abs(actual));
  };
  const matchesPoint = (a?: IRParticleCurvePoint, b?: IRParticleCurvePoint): boolean =>
    a == null || b == null ? a === b : a.progress === b.progress && matchesValue(a.value, b.value);

  switch (scaledSource.type) {
    case 'constant':
      return currentInIR.type === 'constant' && matchesValue(scaledSource.value, currentInIR.value);
    case 'randomBetweenConstants':
      return currentInIR.type === 'randomBetweenConstants' &&
        matchesValue(scaledSource.min, currentInIR.min) && matchesValue(scaledSource.max, currentInIR.max);
    case 'curve':
      return currentInIR.type === 'curve' && scaledSource.keyframes.length === currentInIR.keyframes.length &&
        scaledSource.keyframes.every((a, i) => {
          const b = currentInIR.keyframes[i];

          return matchesPoint(a, b) && (a.hold === true) === (b.hold === true) &&
            matchesPoint(a.inControl, b.inControl) && (a.hold === true || matchesPoint(a.outControl, b.outControl));
        });
  }
}

/**
 * Preserve GE evaluation and seeded random ordering until the normalized parameter changes.
 * `scaleToIR` maps GE scalar units to IR units (`IR = GE * scaleToIR`, e.g. `frameRate` or `1 / ratio`).
 */
export function restoreGEParticleScalarExpression(
  expression: IRParticleScalarExpression,
  source: unknown,
  scaleToIR = 1,
): unknown {
  const parsed = parseGEParticleScalarExpression(source);

  if (parsed != null && matchesParticleExpression(parsed, expression, scaleToIR)) {
    return normalizeJSONValue(source);
  }
  const converted = scaleToIR === 1
    ? expression
    : scaleIRParticleScalar(expression, 1 / scaleToIR);

  return convertIRParticleScalarExpressionToGE(converted);
}
