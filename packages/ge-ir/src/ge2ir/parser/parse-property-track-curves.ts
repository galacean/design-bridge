import type {
  IRAnimatedProperty, IRBezierHandle, IRColor, IRKeyframe, IRVec2,
} from '@galacean/animation-ir';
import { EndBehavior, ValueType } from '@galacean/effects-specification';
import { clampUnit, lerp, roundNumber } from '../../common/math';
import {
  areSegmentHandlesEquivalent,
  DEFAULT_IN_TANGENT,
  DEFAULT_OUT_TANGENT,
  hasKeyframeListVariation,
  isLinearHandle,
  splitNormalizedBezierEasing,
  toScalarAnimatedProperty,
} from '../../common/scalar-curve';
import { mapLayerTimingToIR } from '../mapping';
import type { GESceneContext } from '../types';
import { parseBezierKeyframes, parseHermiteKeyframes, parseLinearKeyframes } from './keyframe';
import { resolveTimelineClip } from './timeline';

const MAX_SHARED_FRAME_TOLERANCE = 0.02;
const COLOR_SCHEDULE_VALUE_TOLERANCE = 0.002;

export interface ResolvedPropertyClip {
  inFrame: number;
  outFrame: number;
  curveData: unknown;
}

export interface ParsedVector2Curves {
  xKeyframes: IRKeyframe<number>[];
  yKeyframes: IRKeyframe<number>[];
}

interface ParsedSolidColorTrackProperties {
  color: IRAnimatedProperty<IRColor>;
  opacity?: IRAnimatedProperty<number>;
}

interface SharedScheduleKeyframe {
  frame: number;
  hold?: true;
  inTangent?: IRBezierHandle;
  outTangent?: IRBezierHandle;
}

interface ResolvedSharedSchedule {
  schedule: SharedScheduleKeyframe[];
  alignedLists: IRKeyframe<number>[][];
}

function alignChannelToFrames(
  list: readonly IRKeyframe<number>[],
  targetFrames: readonly number[],
  frameTolerance: number,
): IRKeyframe<number>[] | undefined {
  if (list.length === 0 || targetFrames.length === 0) {
    return undefined;
  }

  const matchedIndices: number[] = [];
  let cursor = 0;

  for (const kf of list) {
    while (cursor < targetFrames.length && targetFrames[cursor] < kf.frame - frameTolerance) {
      cursor++;
    }
    if (cursor >= targetFrames.length || Math.abs(targetFrames[cursor] - kf.frame) > frameTolerance) {
      return undefined;
    }
    if (matchedIndices.length > 0 && cursor <= matchedIndices[matchedIndices.length - 1]) {
      return undefined;
    }
    matchedIndices.push(cursor);
    cursor++;
  }

  const result: IRKeyframe<number>[] = [];
  const firstMatch = matchedIndices[0];

  for (let idx = 0; idx < firstMatch; idx++) {
    result.push({ frame: targetFrames[idx], value: list[0].value, hold: true });
  }

  let pendingInTangent: IRBezierHandle | undefined;

  for (let k = 0; k + 1 < list.length; k++) {
    const startKf = list[k];
    const endKf = list[k + 1];
    const startIdx = matchedIndices[k];
    const endIdx = matchedIndices[k + 1];

    if (endIdx === startIdx + 1) {
      const { inTangent: _ignoredInTangent, ...rest } = startKf;

      result.push({
        ...rest,
        frame: targetFrames[startIdx],
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
      });
      pendingInTangent = startKf.hold === true ? undefined : endKf.inTangent;
      continue;
    }

    const t0 = targetFrames[startIdx];
    const t1 = targetFrames[endIdx];
    const v0 = startKf.value;
    const v1 = startKf.endValue ?? endKf.value;

    if (startKf.hold === true || Math.abs(v0 - v1) <= 1e-6) {
      result.push({
        frame: t0,
        value: v0,
        hold: true,
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
      });
      for (let j = startIdx + 1; j < endIdx; j++) {
        result.push({ frame: targetFrames[j], value: v0, hold: true });
      }
      pendingInTangent = undefined;
      continue;
    }

    if (isLinearHandle(startKf.outTangent) && isLinearHandle(endKf.inTangent)) {
      let prevIn = pendingInTangent;

      for (let j = startIdx; j < endIdx; j++) {
        const fCur = targetFrames[j];
        const tau = (fCur - t0) / (t1 - t0);
        const vCur = j === startIdx ? v0 : lerp(v0, v1, tau);
        const isLastSub = j === endIdx - 1;

        result.push({
          frame: fCur,
          value: vCur,
          ...(prevIn != null && { inTangent: prevIn }),
          outTangent: DEFAULT_OUT_TANGENT,
          ...(isLastSub && startKf.endValue != null && { endValue: startKf.endValue }),
        });
        prevIn = DEFAULT_IN_TANGENT;
      }
      pendingInTangent = DEFAULT_IN_TANGENT;
      continue;
    }

    let remT0 = t0;
    let remV0 = v0;
    let remOut = startKf.outTangent ?? DEFAULT_OUT_TANGENT;
    let remIn = endKf.inTangent ?? DEFAULT_IN_TANGENT;
    let prevIn = pendingInTangent;

    for (let j = startIdx + 1; j < endIdx; j++) {
      const fSplit = targetFrames[j];
      const tau = (fSplit - remT0) / (t1 - remT0);
      const split = splitNormalizedBezierEasing(remOut.x, remOut.y, remIn.x, remIn.y, tau);

      if (split == null) {
        return undefined;
      }
      const vMid = remV0 + (v1 - remV0) * split.midProgressY;

      result.push({
        frame: remT0,
        value: remV0,
        ...(prevIn != null && { inTangent: prevIn }),
        outTangent: split.leftOut,
      });
      prevIn = split.leftIn;
      remT0 = fSplit;
      remV0 = vMid;
      remOut = split.rightOut;
      remIn = split.rightIn;
    }
    result.push({
      frame: remT0,
      value: remV0,
      ...(prevIn != null && { inTangent: prevIn }),
      outTangent: remOut,
      ...(startKf.endValue != null && { endValue: startKf.endValue }),
    });
    pendingInTangent = remIn;
  }

  const lastKf = list[list.length - 1];
  const lastMatch = matchedIndices[matchedIndices.length - 1];
  const hasTrailing = lastMatch < targetFrames.length - 1;

  result.push({
    frame: targetFrames[lastMatch],
    value: lastKf.value,
    ...(pendingInTangent != null && { inTangent: pendingInTangent }),
    ...(hasTrailing && { hold: true as const }),
  });

  for (let idx = lastMatch + 1; idx < targetFrames.length; idx++) {
    result.push({
      frame: targetFrames[idx],
      value: lastKf.value,
      ...(idx + 1 < targetFrames.length && { hold: true as const }),
    });
  }

  return result;
}

/**
 * Verifies that all scalar keyframe lists share one keyframe schedule (padding constant leading/trailing spans
 * and losslessly splitting interior segments at sibling keyframe times) and resolves per-segment hold/easing
 * handles from the largest-amplitude animating channel so 4-decimal GE wire quantization stays minimal.
 */
export function resolveSharedSchedule(
  lists: ReadonlyArray<readonly IRKeyframe<number>[]>,
  valueTolerance = 1.5e-4,
): ResolvedSharedSchedule | undefined {
  if (lists.length === 0 || lists.some(list => list.length === 0)) {
    return undefined;
  }

  let minChannelGap = Number.POSITIVE_INFINITY;

  for (const list of lists) {
    for (let i = 0; i + 1 < list.length; i++) {
      const gap = list[i + 1].frame - list[i].frame;

      if (gap > 0 && gap < minChannelGap) {
        minChannelGap = gap;
      }
    }
  }
  const frameTolerance = Number.isFinite(minChannelGap)
    ? Math.max(1e-4, Math.min(MAX_SHARED_FRAME_TOLERANCE, minChannelGap * 0.25))
    : 1e-4;

  const allFrames: number[] = [];

  for (const list of lists) {
    for (const kf of list) {
      allFrames.push(kf.frame);
    }
  }
  allFrames.sort((a, b) => a - b);

  const uniqueFrames: number[] = [];

  for (const frame of allFrames) {
    if (uniqueFrames.length === 0 || frame - uniqueFrames[uniqueFrames.length - 1] > frameTolerance) {
      uniqueFrames.push(frame);
    }
  }

  const alignedLists: IRKeyframe<number>[][] = [];

  for (const list of lists) {
    const aligned = alignChannelToFrames(list, uniqueFrames, frameTolerance);

    if (aligned == null || aligned.length !== uniqueFrames.length) {
      return undefined;
    }
    alignedLists.push(aligned);
  }

  const first = alignedLists[0];
  const count = first.length;
  const schedule: SharedScheduleKeyframe[] = first.map(kf => ({ frame: kf.frame }));

  for (let idx = 0; idx + 1 < count; idx++) {
    const animating: Array<{ list: readonly IRKeyframe<number>[]; amplitude: number }> = [];
    let hasStepHold = false;

    for (const list of alignedLists) {
      const kf = list[idx];
      const next = list[idx + 1];
      const v0 = kf.value;
      const v1 = kf.endValue ?? next.value;
      const isFlatContinuous =
        Math.abs(v0 - next.value) <= 1e-6 && (kf.hold === true || Math.abs(v0 - v1) <= 1e-6);

      if (isFlatContinuous) {
        continue;
      }
      if (kf.hold === true) {
        hasStepHold = true;
        continue;
      }
      animating.push({ list, amplitude: Math.abs(v1 - v0) });
    }

    if (hasStepHold && animating.length > 0) {
      return undefined;
    }
    if (animating.length === 0) {
      schedule[idx].hold = true;
      continue;
    }

    let ref = animating[0];

    for (let j = 1; j < animating.length; j++) {
      if (animating[j].amplitude > ref.amplitude) {
        ref = animating[j];
      }
    }
    const refOut = ref.list[idx].outTangent;
    const refIn = ref.list[idx + 1].inTangent;

    for (const entry of animating) {
      if (entry.list === ref.list) {
        continue;
      }
      const effectiveTolerance = Math.max(valueTolerance, 5e-4 * entry.amplitude);

      if (
        !areSegmentHandlesEquivalent(
          entry.list[idx].outTangent,
          entry.list[idx + 1].inTangent,
          refOut,
          refIn,
          1e-4,
          entry.amplitude,
          effectiveTolerance,
        )
      ) {
        return undefined;
      }
    }

    if (refOut != null) {
      schedule[idx].outTangent = refOut;
    }
    if (refIn != null) {
      schedule[idx + 1].inTangent = refIn;
    }
  }

  return { schedule, alignedLists };
}

/**
 * Resolves a single non-looping clip on a `PropertyTrack` using its authored `(start, duration)`.
 * Multi-clip tracks (whose non-`destroy` clips sum in GE `TrackMixerPlayable`), looping (`restart`) clips,
 * and `destroy` clips that end before the layer ends (whose post-clip value diverges from IR on direct seek)
 * return `undefined` so the caller retains them losslessly in `preservedData.componentTimeline`.
 */
export function resolveSingleTrackClip(
  track: Record<string, unknown>,
  ctx: GESceneContext,
  layerOutFrame?: number,
): ResolvedPropertyClip | undefined {
  const rawClips = track['clips'];

  if (!Array.isArray(rawClips) || rawClips.length !== 1) {
    return undefined;
  }
  const resolved = resolveTimelineClip(rawClips[0], ctx);

  if (resolved?.asset == null || resolved.asset['curveData'] == null || resolved.endBehavior === EndBehavior.restart) {
    return undefined;
  }
  const startSec = resolved.start != null && Number.isFinite(resolved.start) ? resolved.start : 0;
  const durationSec = resolved.duration != null && Number.isFinite(resolved.duration) ? resolved.duration : 0;

  if (durationSec <= 0) {
    return undefined;
  }
  const { inFrame, outFrame } = mapLayerTimingToIR(startSec, durationSec, ctx.frameRate, ctx.inPoint);

  if (outFrame <= inFrame) {
    return undefined;
  }
  if (
    resolved.endBehavior === EndBehavior.destroy &&
    layerOutFrame != null &&
    outFrame < layerOutFrame - 1e-4
  ) {
    return undefined;
  }

  return { inFrame, outFrame, curveData: resolved.asset['curveData'] };
}

function maybePrependInitialHoldBeforeDelayedClip(
  keyframes: IRKeyframe<number>[],
  initialValue: number | undefined,
  layerInFrame: number,
  tolerance = 1e-4,
): IRKeyframe<number>[] {
  if (
    initialValue == null ||
    !Number.isFinite(initialValue) ||
    keyframes.length === 0 ||
    keyframes[0].frame <= layerInFrame + 1e-3 ||
    Math.abs(keyframes[0].value - initialValue) <= tolerance
  ) {
    return keyframes;
  }

  return [
    { frame: roundNumber(layerInFrame, 4), value: roundNumber(initialValue, 4), hold: true },
    ...keyframes,
  ];
}

function parseRawScalarCurveData(
  rawCurve: unknown,
  inFrame: number,
  outFrame: number,
): IRKeyframe<number>[] | undefined {
  if (typeof rawCurve === 'number' && Number.isFinite(rawCurve)) {
    return [{ frame: inFrame, value: rawCurve }];
  }
  if (!Array.isArray(rawCurve) || rawCurve.length < 2) {
    return undefined;
  }
  const valueType: unknown = rawCurve[0];
  const payload: unknown = rawCurve[1];

  if (valueType === ValueType.CONSTANT) {
    return typeof payload === 'number' && Number.isFinite(payload) ? [{ frame: inFrame, value: payload }] : undefined;
  }
  if (!Array.isArray(payload)) {
    return undefined;
  }
  if (valueType === ValueType.BEZIER_CURVE) {
    return parseBezierKeyframes(payload, inFrame, outFrame, { allowDiscontinuousSteps: true });
  }
  if (valueType === ValueType.LINE) {
    return parseLinearKeyframes(payload, inFrame, outFrame, { allowDiscontinuousSteps: true });
  }
  if (valueType === ValueType.CURVE) {
    return parseHermiteKeyframes(payload, inFrame, outFrame, { allowDiscontinuousSteps: true });
  }

  return undefined;
}

function parseSingleClipScalarChannel(
  rawCurve: unknown,
  clip: ResolvedPropertyClip,
  transformValue: (raw: number) => number,
  initialValue: number | undefined,
  layerInFrame: number | undefined,
  roundValues: boolean,
): IRKeyframe<number>[] | undefined {
  const parsed = parseRawScalarCurveData(rawCurve, clip.inFrame, clip.outFrame);

  if (parsed == null || parsed.length === 0) {
    return undefined;
  }
  const finalize = (value: number): number => (roundValues ? roundNumber(value, 4) : value);
  const mapped: IRKeyframe<number>[] = [];

  for (const kf of parsed) {
    const frame = roundNumber(kf.frame, 4);
    const value = finalize(transformValue(kf.value));
    const endValue = kf.endValue != null ? finalize(transformValue(kf.endValue)) : undefined;
    const prev = mapped[mapped.length - 1];

    if (prev != null && frame <= prev.frame) {
      if (frame < prev.frame - 1e-4) {
        return undefined;
      }
      if (Math.abs(value - prev.value) > 1e-6) {
        if (mapped.length < 2) {
          prev.value = value;
        } else {
          const segStart = mapped[mapped.length - 2];

          if (segStart.hold !== true) {
            segStart.endValue = prev.value;
          }
          prev.value = value;
        }
      }
      if (kf.hold === true) {
        prev.hold = true;
        delete prev.outTangent;
      } else {
        delete prev.hold;
        if (kf.outTangent != null) {
          prev.outTangent = kf.outTangent;
        } else {
          delete prev.outTangent;
        }
      }
      if (endValue != null) {
        prev.endValue = endValue;
      } else {
        delete prev.endValue;
      }
      continue;
    }

    mapped.push({
      ...kf,
      frame,
      value,
      ...(endValue != null && { endValue }),
    });
  }
  const tolerance = Math.max(1e-4, Math.abs(transformValue(1e-4) - transformValue(0)));

  return layerInFrame != null
    ? maybePrependInitialHoldBeforeDelayedClip(mapped, initialValue, layerInFrame, tolerance)
    : mapped;
}

export function parseFloatTrackKeyframes(
  clip: ResolvedPropertyClip,
  transformValue: (raw: number) => number,
  initialValue?: number,
  layerInFrame?: number,
): IRKeyframe<number>[] | undefined {
  return parseSingleClipScalarChannel(clip.curveData, clip, transformValue, initialValue, layerInFrame, true);
}

export function parseVector2TrackCurves(
  clip: ResolvedPropertyClip,
  transformX: (raw: number) => number,
  transformY: (raw: number) => number,
  initialValue?: readonly [number, number],
  layerInFrame?: number,
  roundValues = true,
): ParsedVector2Curves | undefined {
  const { curveData } = clip;

  if (!Array.isArray(curveData) || curveData.length < 2) {
    return undefined;
  }
  if (curveData[0] === ValueType.CONSTANT_VEC2 && Array.isArray(curveData[1]) && curveData[1].length >= 2) {
    const [rawX, rawY] = curveData[1] as [unknown, unknown];
    const xKeyframes = parseSingleClipScalarChannel(rawX, clip, transformX, initialValue?.[0], layerInFrame, roundValues);
    const yKeyframes = parseSingleClipScalarChannel(rawY, clip, transformY, initialValue?.[1], layerInFrame, roundValues);

    return xKeyframes != null && yKeyframes != null ? { xKeyframes, yKeyframes } : undefined;
  }
  if (curveData[0] !== ValueType.VECTOR2_CURVE || !Array.isArray(curveData[1]) || curveData[1].length < 2) {
    return undefined;
  }
  const [rawX, rawY] = curveData[1] as [unknown, unknown];
  const xKeyframes = parseSingleClipScalarChannel(rawX, clip, transformX, initialValue?.[0], layerInFrame, roundValues);
  const yKeyframes = parseSingleClipScalarChannel(rawY, clip, transformY, initialValue?.[1], layerInFrame, roundValues);

  if (xKeyframes == null || yKeyframes == null) {
    return undefined;
  }

  return { xKeyframes, yKeyframes };
}

function zipAlignedScalarChannels<T extends IRVec2 | IRColor>(
  channels: ReadonlyArray<readonly IRKeyframe<number>[]>,
  isVarying: readonly boolean[],
  resolved: ResolvedSharedSchedule,
): IRKeyframe<T>[] {
  let activeCursor = 0;
  const effectiveChannels = channels.map((list, c) => (isVarying[c] ? resolved.alignedLists[activeCursor++] : list));

  return resolved.schedule.map((refKf, idx) => {
    const hasEnd = effectiveChannels.some((list, c) => isVarying[c] && list[idx].endValue != null);

    return {
      frame: refKf.frame,
      value: effectiveChannels.map((list, c) => (isVarying[c] ? list[idx].value : list[0].value)) as T,
      ...(hasEnd && refKf.hold !== true && {
        endValue: effectiveChannels.map((list, c) =>
          (isVarying[c] ? (list[idx].endValue ?? list[idx + 1]?.value ?? list[idx].value) : list[0].value),
        ) as T,
      }),
      ...(refKf.hold === true && { hold: true }),
      ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
      ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
    };
  });
}

export function combineVector2AnimatedProperty(
  parsed: ParsedVector2Curves,
  valueTolerance = 1.5e-4,
): IRAnimatedProperty<IRVec2> | undefined {
  const { xKeyframes, yKeyframes } = parsed;
  const xVaries = hasKeyframeListVariation(xKeyframes);
  const yVaries = hasKeyframeListVariation(yKeyframes);

  if (!xVaries && !yVaries) {
    return { type: 'static', value: [xKeyframes[0].value, yKeyframes[0].value] };
  }

  const activeLists = [
    ...(xVaries ? [xKeyframes] : []),
    ...(yVaries ? [yKeyframes] : []),
  ];
  const schedule = resolveSharedSchedule(activeLists, valueTolerance);

  if (schedule == null) {
    return undefined;
  }

  return {
    type: 'keyframed',
    keyframes: zipAlignedScalarChannels<IRVec2>([xKeyframes, yKeyframes], [xVaries, yVaries], schedule),
  };
}

export function parseColorTrackProperties(
  clip: ResolvedPropertyClip,
  initialColor?: IRColor,
  layerInFrame?: number,
): ParsedSolidColorTrackProperties | undefined {
  const { curveData } = clip;

  if (!Array.isArray(curveData) || curveData.length < 2) {
    return undefined;
  }
  let rawChannels: [unknown, unknown, unknown, unknown];

  if (curveData[0] === ValueType.RGBA_COLOR && Array.isArray(curveData[1]) && curveData[1].length >= 4) {
    const rgba = curveData[1] as unknown[];

    if (!rgba.slice(0, 4).every(v => typeof v === 'number' && Number.isFinite(v) && v >= -1e-4 && v <= 1 + 1e-4)) {
      return undefined;
    }
    rawChannels = [rgba[0], rgba[1], rgba[2], rgba[3]];
  } else if (curveData[0] === ValueType.COLOR_CURVE && Array.isArray(curveData[1]) && curveData[1].length >= 4) {
    rawChannels = curveData[1] as [unknown, unknown, unknown, unknown];
  } else {
    return undefined;
  }
  const parsedChannels = rawChannels.map((raw, ch) =>
    parseSingleClipScalarChannel(raw, clip, clampUnit, initialColor?.[ch], layerInFrame, true),
  );

  if (parsedChannels.some(ch => ch == null)) {
    return undefined;
  }
  const [rKfs, gKfs, bKfs, aKfs] = parsedChannels as [
    IRKeyframe<number>[],
    IRKeyframe<number>[],
    IRKeyframe<number>[],
    IRKeyframe<number>[],
  ];
  const rVaries = hasKeyframeListVariation(rKfs);
  const gVaries = hasKeyframeListVariation(gKfs);
  const bVaries = hasKeyframeListVariation(bKfs);
  const aVaries = hasKeyframeListVariation(aKfs);
  const varyingRgb = [
    ...(rVaries ? [rKfs] : []),
    ...(gVaries ? [gKfs] : []),
    ...(bVaries ? [bKfs] : []),
  ];

  if (varyingRgb.length === 0 && !aVaries) {
    return { color: { type: 'static', value: [rKfs[0].value, gKfs[0].value, bKfs[0].value, aKfs[0].value] } };
  }
  if (varyingRgb.length === 0 && aVaries) {
    return {
      color: { type: 'static', value: [rKfs[0].value, gKfs[0].value, bKfs[0].value, 1] },
      opacity: toScalarAnimatedProperty(aKfs),
    };
  }

  const allVarying = [...varyingRgb, ...(aVaries ? [aKfs] : [])];
  const allSchedule = resolveSharedSchedule(allVarying, COLOR_SCHEDULE_VALUE_TOLERANCE);

  if (allSchedule != null) {
    return {
      color: {
        type: 'keyframed',
        keyframes: zipAlignedScalarChannels<IRColor>(
          [rKfs, gKfs, bKfs, aKfs],
          [rVaries, gVaries, bVaries, aVaries],
          allSchedule,
        ),
      },
    };
  }

  // Separate RGB (`paint.color`) from Alpha (`paint.opacity`) so distinct RGB vs Alpha easings stay exact.
  const rgbSchedule = resolveSharedSchedule(varyingRgb, COLOR_SCHEDULE_VALUE_TOLERANCE);

  if (rgbSchedule != null) {
    const unitAlphaKfs: IRKeyframe<number>[] = [{ frame: 0, value: 1 }];

    return {
      color: {
        type: 'keyframed',
        keyframes: zipAlignedScalarChannels<IRColor>(
          [rKfs, gKfs, bKfs, aVaries ? unitAlphaKfs : aKfs],
          [rVaries, gVaries, bVaries, false],
          rgbSchedule,
        ),
      },
      ...(aVaries && { opacity: toScalarAnimatedProperty(aKfs) }),
    };
  }

  return undefined;
}
