import type { IRBezierHandle, IRKeyframe } from '@galacean/animation-ir';
import { BezierKeyframeType } from '@galacean/effects-specification';
import { isRecord } from '../../common/json-normalization';
import { clampUnit } from '../../common/math';

type BezierSegment = [number, number, number, number, number, number, number, number];

interface ExtractedBezierSegment {
  segment: BezierSegment;
  isHold?: boolean;
}

interface ParsedRawBezierEntry {
  t: number;
  v: number;
  inControl?: [number, number];
  outControl?: [number, number];
  leftEase: boolean;
  rightEase: boolean;
  holdOut: boolean;
  holdIn: boolean;
}

const TIME_EPSILON = 1e-10;
const VALUE_EPSILON = 1e-6;

function inverseLerp(a: number, b: number, value: number): number {
  const range = b - a;

  if (Math.abs(range) < 1e-10) {
    return 0;
  }

  return (value - a) / range;
}

function hasFinitePrefix(data: unknown[], count: number): data is number[] {
  if (data.length < count) {
    return false;
  }
  for (let i = 0; i < count; i++) {
    const val = data[i];

    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return false;
    }
  }

  return true;
}

function parseRawBezierEntry(entry: unknown): ParsedRawBezierEntry | undefined {
  if (!Array.isArray(entry) || !Array.isArray(entry[1])) {
    return undefined;
  }

  const type: unknown = entry[0];
  const data: unknown[] = entry[1];
  const markType: unknown = entry[2];

  switch (type) {
    case BezierKeyframeType.AUTO:
    case BezierKeyframeType.EASE:
      if (!hasFinitePrefix(data, 6)) {
        return undefined;
      }

      return {
        t: data[2],
        v: data[3],
        inControl: [data[0], data[1]],
        outControl: [data[4], data[5]],
        leftEase: true,
        rightEase: true,
        holdOut: false,
        holdIn: false,
      };
    case BezierKeyframeType.EASE_IN:
      if (!hasFinitePrefix(data, 4)) {
        return undefined;
      }

      return {
        t: data[2],
        v: data[3],
        inControl: [data[0], data[1]],
        leftEase: true,
        rightEase: false,
        holdOut: false,
        holdIn: false,
      };
    case BezierKeyframeType.EASE_OUT:
      if (!hasFinitePrefix(data, 4)) {
        return undefined;
      }

      return {
        t: data[0],
        v: data[1],
        outControl: [data[2], data[3]],
        leftEase: false,
        rightEase: true,
        holdOut: false,
        holdIn: false,
      };
    case BezierKeyframeType.LINE:
    case BezierKeyframeType.LINE_OUT:
      if (!hasFinitePrefix(data, 2)) {
        return undefined;
      }

      return {
        t: data[0],
        v: data[1],
        leftEase: false,
        rightEase: false,
        holdOut: false,
        holdIn: false,
      };
    case BezierKeyframeType.HOLD:
      if (markType === BezierKeyframeType.EASE_IN) {
        if (!hasFinitePrefix(data, 4)) {
          return undefined;
        }

        return {
          t: data[2],
          v: data[3],
          inControl: [data[0], data[1]],
          leftEase: true,
          rightEase: false,
          holdOut: true,
          holdIn: false,
        };
      }
      if (markType === BezierKeyframeType.EASE_OUT) {
        if (!hasFinitePrefix(data, 4)) {
          return undefined;
        }

        return {
          t: data[0],
          v: data[1],
          outControl: [data[2], data[3]],
          leftEase: false,
          rightEase: false,
          holdOut: true,
          holdIn: true,
        };
      }
      if (
        markType === undefined ||
        markType === BezierKeyframeType.LINE ||
        markType === BezierKeyframeType.LINE_OUT ||
        markType === BezierKeyframeType.HOLD
      ) {
        if (!hasFinitePrefix(data, 2)) {
          return undefined;
        }

        return {
          t: data[0],
          v: data[1],
          leftEase: false,
          rightEase: false,
          holdOut: true,
          holdIn: markType === BezierKeyframeType.LINE_OUT || markType === BezierKeyframeType.HOLD,
        };
      }

      return undefined;
    default:
      return undefined;
  }
}

interface ParseBezierKeyframesOptions {
  /** Recover IR `hold` / `endValue` discontinuities from zero-duration jump segments. */
  allowDiscontinuousSteps?: boolean;
}

interface NormalizedScalarSegment {
  segment: BezierSegment;
  isHold?: boolean;
  nextValueAfterJump?: number;
}

function buildKeyframesFromSegments(
  extractedSegments: ExtractedBezierSegment[],
  startFrame: number,
  endFrame: number,
  options?: ParseBezierKeyframesOptions,
): IRKeyframe<number>[] {
  const entries = normalizeScalarSegments(extractedSegments, options?.allowDiscontinuousSteps === true);

  if (entries == null || entries.length === 0) {
    return [];
  }

  const frames = endFrame - startFrame;
  const keyframes: IRKeyframe<number>[] = [];

  const firstEntry = entries[0];
  const firstSegment = firstEntry.segment;
  const firstTime = firstSegment[0];
  const firstValue = firstSegment[1];
  const secondSegment = entries[1]?.segment;

  const hasPrependedHold =
    secondSegment != null &&
    firstEntry.nextValueAfterJump == null &&
    Math.abs(firstValue - firstSegment[7]) < VALUE_EPSILON &&
    Math.abs(firstSegment[7] - secondSegment[1]) < VALUE_EPSILON &&
    Math.abs(firstTime) < TIME_EPSILON &&
    Math.abs(firstSegment[6] - secondSegment[0]) < VALUE_EPSILON;

  if (hasPrependedHold) {
    entries.shift();
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const segment = entry.segment;
    const t0 = segment[0];
    const v0 = segment[1];
    const outControlPointY = segment[3];
    const v1 = segment[7];

    const frameTime = t0 * frames + startFrame;

    const isHold =
      entry.isHold === true ||
      (Math.abs(v0 - v1) < 1e-6 && Math.abs(outControlPointY - v0) < 1e-6 && Math.abs(segment[5] - v0) < 1e-6);
    const hasEndJump =
      !isHold &&
      entry.nextValueAfterJump != null &&
      Math.abs(entry.nextValueAfterJump - v1) > VALUE_EPSILON;

    const outTangent = parseSegmentTangent(segment, 'out', 'value');

    if (i === 0) {
      keyframes.push({
        frame: frameTime,
        value: v0,
        ...(isHold ? { hold: true } : { outTangent }),
        ...(hasEndJump && { endValue: v1 }),
      });
    } else {
      const previousEntry = entries[i - 1];
      const inTangent = previousEntry.isHold === true
        ? undefined
        : parseSegmentTangent(previousEntry.segment, 'in', 'value');

      keyframes.push({
        frame: frameTime,
        value: v0,
        ...(inTangent != null && { inTangent }),
        ...(isHold ? { hold: true } : { outTangent }),
        ...(hasEndJump && { endValue: v1 }),
      });
    }
  }

  const lastEntry = entries[entries.length - 1];
  const lastSegment = lastEntry.segment;
  const lastTime = lastSegment[6];
  const lastValue = lastEntry.nextValueAfterJump ?? lastSegment[7];
  const lastFrameTime = lastTime * frames + startFrame;

  const lastInTangent = lastEntry.isHold === true
    ? undefined
    : parseSegmentTangent(lastSegment, 'in', 'value');

  keyframes.push({
    frame: lastFrameTime,
    value: lastValue,
    ...(lastInTangent != null && { inTangent: lastInTangent }),
  });

  return keyframes;
}

export function parseBezierKeyframes(
  curves: unknown[],
  startFrame: number,
  endFrame: number,
  options?: ParseBezierKeyframesOptions,
): IRKeyframe<number>[] {
  if (curves.length === 0 || !Number.isFinite(startFrame) || !Number.isFinite(endFrame) || endFrame <= startFrame) {
    return [];
  }

  if (curves.length === 1) {
    const single = parseRawBezierEntry(curves[0]);

    return single != null ? [{ frame: startFrame, value: single.v }] : [];
  }

  const extractedSegments = extractSegments(curves);

  return buildKeyframesFromSegments(extractedSegments, startFrame, endFrame, options);
}

/** Parses GE `ValueType.LINE` (`LineSegments` / `LinearValue`) tuples or `{ time, value }` records. */
export function parseLinearKeyframes(
  points: unknown[],
  startFrame: number,
  endFrame: number,
  options?: ParseBezierKeyframesOptions,
): IRKeyframe<number>[] {
  if (points.length === 0 || !Number.isFinite(startFrame) || !Number.isFinite(endFrame) || endFrame <= startFrame) {
    return [];
  }

  const parsed: Array<{ t: number; v: number }> = [];

  for (const entry of points) {
    if (Array.isArray(entry) && hasFinitePrefix(entry, 2)) {
      parsed.push({ t: entry[0], v: entry[1] });
    } else if (
      isRecord(entry) &&
      typeof entry['time'] === 'number' &&
      Number.isFinite(entry['time']) &&
      typeof entry['value'] === 'number' &&
      Number.isFinite(entry['value'])
    ) {
      parsed.push({ t: entry['time'], v: entry['value'] });
    } else {
      return [];
    }
  }

  parsed.sort((a, b) => a.t - b.t);
  if (parsed.length === 1) {
    return [{ frame: startFrame, value: parsed[0].v }];
  }

  const segments: ExtractedBezierSegment[] = [];

  for (let i = 0; i + 1 < parsed.length; i++) {
    const left = parsed[i];
    const right = parsed[i + 1];
    const dt = right.t - left.t;
    const dv = right.v - left.v;

    segments.push({
      segment: [
        left.t,
        left.v,
        left.t + dt / 3,
        left.v + dv / 3,
        left.t + (2 * dt) / 3,
        left.v + (2 * dv) / 3,
        right.t,
        right.v,
      ],
    });
  }

  return buildKeyframesFromSegments(segments, startFrame, endFrame, options);
}

/** Parses GE `ValueType.CURVE` Hermite `[t, v, inSlope, outSlope]` keyframe lists. */
export function parseHermiteKeyframes(
  curves: unknown[],
  startFrame: number,
  endFrame: number,
  options?: ParseBezierKeyframesOptions,
): IRKeyframe<number>[] {
  if (curves.length === 0 || !Number.isFinite(startFrame) || !Number.isFinite(endFrame) || endFrame <= startFrame) {
    return [];
  }
  if (curves.length === 1) {
    const entry = curves[0];

    return Array.isArray(entry) && hasFinitePrefix(entry, 4) ? [{ frame: startFrame, value: entry[1] }] : [];
  }

  const segments = extractHermiteTimingSegments(curves);

  if (segments.length === 0) {
    return [];
  }

  return buildKeyframesFromSegments(
    segments.map(segment => ({ segment })),
    startFrame,
    endFrame,
    options,
  );
}

function extractSegments(curves: unknown[]): ExtractedBezierSegment[] {
  if (curves.length < 2) {
    return [];
  }

  const parsedEntries: ParsedRawBezierEntry[] = [];

  for (const entry of curves) {
    const parsed = parseRawBezierEntry(entry);

    if (parsed == null) {
      return [];
    }
    parsedEntries.push(parsed);
  }

  const segments: ExtractedBezierSegment[] = [];

  for (let i = 0; i + 1 < parsedEntries.length; i++) {
    const left = parsedEntries[i];
    const right = parsedEntries[i + 1];

    // GE backward-hold (`HOLD` with `EASE_OUT`/`LINE_OUT`/`HOLD` mark on the right keyframe) shifts the
    // left keyframe's value in `getControlPoints`; leave distinct-value cases in preservedData.
    if (right.holdIn && !left.holdOut && Math.abs(left.v - right.v) > VALUE_EPSILON) {
      return [];
    }

    if (left.holdOut) {
      segments.push({
        segment: [left.t, left.v, left.t, left.v, right.t, left.v, right.t, right.v],
        isHold: true,
      });
    } else if (left.rightEase && right.leftEase && left.outControl != null && right.inControl != null) {
      segments.push({
        segment: [
          left.t,
          left.v,
          left.outControl[0],
          left.outControl[1],
          right.inControl[0],
          right.inControl[1],
          right.t,
          right.v,
        ],
      });
    } else if (left.rightEase && !right.leftEase && left.outControl != null) {
      // Matches GE `getControlPoints`: EASE -> LINE places the missing incoming handle 1/10th left of right point.
      segments.push({
        segment: [
          left.t,
          left.v,
          left.outControl[0],
          left.outControl[1],
          right.t - (right.t - left.t) / 10,
          right.v,
          right.t,
          right.v,
        ],
      });
    } else if (!left.rightEase && right.leftEase && right.inControl != null) {
      // Matches GE `getControlPoints`: LINE -> EASE places the missing outgoing handle 1/10th right of left point.
      segments.push({
        segment: [
          left.t,
          left.v,
          left.t + (right.t - left.t) / 10,
          left.v,
          right.inControl[0],
          right.inControl[1],
          right.t,
          right.v,
        ],
      });
    } else {
      const dt = right.t - left.t;
      const dv = right.v - left.v;

      segments.push({
        segment: [
          left.t,
          left.v,
          left.t + dt / 3,
          left.v + dv / 3,
          left.t + (2 * dt) / 3,
          left.v + (2 * dv) / 3,
          right.t,
          right.v,
        ],
      });
    }
  }

  return segments;
}

/**
 * Remove zero-duration segments with equal endpoints. Instantaneous jumps are rejected by default
 * (remaining in raw passthrough data), or attached to the preceding segment when `allowDiscontinuousSteps` is enabled.
 */
function normalizeScalarSegments(
  segments: ExtractedBezierSegment[],
  allowDiscontinuousSteps: boolean,
): NormalizedScalarSegment[] | undefined {
  const normalized: NormalizedScalarSegment[] = [];

  for (const extracted of segments) {
    const { segment, isHold } = extracted;
    const duration = segment[6] - segment[0];

    if (duration < -TIME_EPSILON) {
      return undefined;
    }
    if (Math.abs(duration) <= TIME_EPSILON) {
      if (Math.abs(segment[7] - segment[1]) > VALUE_EPSILON) {
        if (!allowDiscontinuousSteps || normalized.length === 0) {
          return undefined;
        }
        normalized[normalized.length - 1].nextValueAfterJump = segment[7];
      }
      continue;
    }

    normalized.push({ segment, ...(isHold === true && { isHold: true }) });
  }

  return normalized;
}

export function parsePositionTimingKeyframes(
  curves: unknown[],
  startFrame: number,
  endFrame: number,
): Array<{ frame: number; outTangent?: IRBezierHandle; inTangent?: IRBezierHandle }> {
  const extractedSegments = extractSegments(curves);
  const resolvedSegments = extractedSegments.length > 0
    ? extractedSegments.map(entry => entry.segment)
    : extractHermiteTimingSegments(curves);

  if (resolvedSegments.length === 0) {
    return [];
  }

  const frames = endFrame - startFrame;
  const result: Array<{ frame: number; outTangent?: IRBezierHandle; inTangent?: IRBezierHandle }> = [];

  for (let i = 0; i < resolvedSegments.length; i++) {
    const segment = resolvedSegments[i];
    const t0 = segment[0];

    const frameTime = t0 * frames + startFrame;

    const outTangent = parseSegmentTangent(segment, 'out', 'time');

    if (i === 0) {
      result.push({ frame: frameTime, outTangent });
    } else {
      const previousSegment = resolvedSegments[i - 1];
      const inTangent = parseSegmentTangent(previousSegment, 'in', 'time');

      result.push({ frame: frameTime, outTangent, inTangent });
    }
  }

  const lastSegment = resolvedSegments[resolvedSegments.length - 1];
  const lastFrameTime = lastSegment[6] * frames + startFrame;

  const lastInTangent = parseSegmentTangent(lastSegment, 'in', 'time');

  result.push({ frame: lastFrameTime, inTangent: lastInTangent });

  return result;
}

function extractHermiteTimingSegments(curves: unknown[]): BezierSegment[] {
  if (
    curves.length < 2 ||
    !curves.every(
      (entry): entry is [number, number, number, number] =>
        Array.isArray(entry) &&
        entry.length >= 4 &&
        entry.slice(0, 4).every(value => typeof value === 'number' && Number.isFinite(value)),
    )
  ) {
    return [];
  }

  const segments: BezierSegment[] = [];

  for (let index = 0; index + 1 < curves.length; index++) {
    const [t0, v0, , outSlope] = curves[index];
    const [t1, v1, inSlope] = curves[index + 1];
    const dt = t1 - t0;

    if (dt < -TIME_EPSILON) {
      return [];
    }
    if (dt <= TIME_EPSILON) {
      continue;
    }
    segments.push([
      t0,
      v0,
      t0 + dt / 3,
      v0 + (outSlope * dt) / 3,
      t1 - dt / 3,
      v1 - (inSlope * dt) / 3,
      t1,
      v1,
    ]);
  }

  return segments;
}

function parseSegmentTangent(
  segment: BezierSegment,
  direction: 'in' | 'out',
  valueDomain: 'time' | 'value',
): IRBezierHandle {
  const controlPointIndex = direction === 'out' ? 2 : 4;
  const valueStart = valueDomain === 'time' ? segment[0] : segment[1];
  const valueEnd = valueDomain === 'time' ? segment[6] : segment[7];
  const rawY = inverseLerp(valueStart, valueEnd, segment[controlPointIndex + 1]);
  // GE `oldBezierKeyFramesToNew` computes zero weight when a scalar handle sits exactly on its endpoint time.
  const y =
    valueDomain === 'value' && direction === 'out' && Math.abs(segment[2] - segment[0]) <= TIME_EPSILON
      ? 0
      : valueDomain === 'value' && direction === 'in' && Math.abs(segment[4] - segment[6]) <= TIME_EPSILON
        ? 1
        : rawY;

  return {
    // GE `buildBezierEasing` and `buildEasingCurve` clamp horizontal easing coordinates to `[0, 1]`.
    x: clampUnit(inverseLerp(segment[0], segment[6], segment[controlPointIndex])),
    y,
  };
}
