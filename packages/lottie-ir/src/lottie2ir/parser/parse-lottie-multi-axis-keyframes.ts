import type { IRBezierHandle, IRKeyframe, IRSpatialTangent } from '@galacean/animation-ir';
import { clampUnit, roundLottieNumber, solveCubicBezierY } from '../../common/bezier-math';
import { asRecord, isFiniteNumber } from './parse-lottie-property';

export interface MultiAxisSegmentHandles {
  out: IRBezierHandle;
  in: IRBezierHandle;
}

const DEFAULT_OUT_HANDLE: IRBezierHandle = { x: 0, y: 0 };
const DEFAULT_IN_HANDLE: IRBezierHandle = { x: 1, y: 1 };
const MAX_SUBDIVISION_DEPTH = 6;

/** Reads the `axisIndex`-th 1D Bezier handle from a Lottie `o` or `i` object, falling back to index `0`. */
export function parseLottieAxisBezierHandle(rawHandle: unknown, axisIndex = 0): IRBezierHandle | undefined {
  const handle = asRecord(rawHandle);

  if (handle == null) {
    return undefined;
  }
  const rawX = handle['x'];
  const rawY = handle['y'];
  const x: unknown = Array.isArray(rawX)
    ? (isFiniteNumber(rawX[axisIndex]) ? rawX[axisIndex] : rawX[0])
    : rawX;
  const y: unknown = Array.isArray(rawY)
    ? (isFiniteNumber(rawY[axisIndex]) ? rawY[axisIndex] : rawY[0])
    : rawY;

  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return undefined;
  }

  return { x: clampUnit(x), y };
}

function isLinearSegmentPair(pair: MultiAxisSegmentHandles): boolean {
  return Math.abs(pair.out.x - pair.out.y) <= 1e-5 && Math.abs(pair.in.x - pair.in.y) <= 1e-5;
}

function areSegmentHandlePairsEquivalent(left: MultiAxisSegmentHandles, right: MultiAxisSegmentHandles): boolean {
  if (isLinearSegmentPair(left) && isLinearSegmentPair(right)) {
    return true;
  }

  return (
    Math.abs(left.out.x - right.out.x) <= 1e-5 &&
    Math.abs(left.out.y - right.out.y) <= 1e-5 &&
    Math.abs(left.in.x - right.in.x) <= 1e-5 &&
    Math.abs(left.in.y - right.in.y) <= 1e-5
  );
}

function isNonCollinearSpatialSegment(
  startValue: readonly number[],
  endValue: readonly number[],
  spatialOut: IRSpatialTangent | undefined,
  spatialIn: IRSpatialTangent | undefined,
): boolean {
  if (spatialOut == null && spatialIn == null) {
    return false;
  }
  const dx = (endValue[0] ?? 0) - (startValue[0] ?? 0);
  const dy = (endValue[1] ?? 0) - (startValue[1] ?? 0);
  const dz = (endValue[2] ?? 0) - (startValue[2] ?? 0);
  const segLen = Math.hypot(dx, dy, dz);

  const isOffLine = (tangent: IRSpatialTangent | undefined): boolean => {
    if (tangent == null) {
      return false;
    }
    const tx = tangent[0] ?? 0;
    const ty = tangent[1] ?? 0;
    const tz = tangent[2] ?? 0;
    const tanLen = Math.hypot(tx, ty, tz);

    if (tanLen <= 1e-6) {
      return false;
    }
    if (segLen <= 1e-6) {
      return true;
    }
    const cx = dy * tz - dz * ty;
    const cy = dz * tx - dx * tz;
    const cz = dx * ty - dy * tx;

    return Math.hypot(cx, cy, cz) > 1e-5 * segLen;
  };

  return isOffLine(spatialOut) || isOffLine(spatialIn);
}

interface ParsedMultiAxisNode<T extends number[]> {
  frame: number;
  value: T;
  endValue?: T;
  hold?: boolean;
  rawOut: unknown;
  rawIn: unknown;
  spatialOut?: IRSpatialTangent;
  spatialIn?: IRSpatialTangent;
}

function deduplicateMultiAxisNodes<T extends number[]>(nodes: ParsedMultiAxisNode<T>[]): ParsedMultiAxisNode<T>[] {
  if (nodes.length <= 1) {
    return nodes;
  }
  const sorted = [...nodes].sort((left, right) => left.frame - right.frame);
  const deduped: ParsedMultiAxisNode<T>[] = [];

  for (const node of sorted) {
    if (deduped.length > 0 && Math.abs(node.frame - deduped[deduped.length - 1].frame) <= 1e-6) {
      const prev = deduped[deduped.length - 1];

      deduped[deduped.length - 1] = {
        ...node,
        spatialIn: prev.spatialIn,
      };
    } else {
      deduped.push(node);
    }
  }

  return deduped;
}

function readAxisPair(rawOut: unknown, rawIn: unknown, axisIndex: number): MultiAxisSegmentHandles {
  return {
    out: parseLottieAxisBezierHandle(rawOut, axisIndex) ?? DEFAULT_OUT_HANDLE,
    in: parseLottieAxisBezierHandle(rawIn, axisIndex) ?? DEFAULT_IN_HANDLE,
  };
}

function collectInteriorSampleFrames(
  t0: number,
  t1: number,
  evalVector: (frame: number) => number[],
  tolerances: readonly number[],
): number[] {
  const frames: number[] = [];

  const subdivide = (ta: number, va: readonly number[], tb: number, vb: readonly number[], depth: number): void => {
    if (depth >= MAX_SUBDIVISION_DEPTH || tb - ta <= 1e-4) {
      return;
    }
    let needsSplit = false;

    for (const ratio of [0.25, 0.5, 0.75]) {
      const sampleFrame = ta + (tb - ta) * ratio;
      const actual = evalVector(sampleFrame);

      for (let d = 0; d < tolerances.length; d++) {
        const linear = va[d] + (vb[d] - va[d]) * ratio;

        if (Math.abs(actual[d] - linear) > tolerances[d]) {
          needsSplit = true;

          break;
        }
      }
      if (needsSplit) {
        break;
      }
    }

    if (!needsSplit) {
      return;
    }
    const midFrame = 0.5 * (ta + tb);
    const midVal = evalVector(midFrame);

    subdivide(ta, va, midFrame, midVal, depth + 1);
    frames.push(roundLottieNumber(midFrame));
    subdivide(midFrame, midVal, tb, vb, depth + 1);
  };

  subdivide(t0, evalVector(t0), t1, evalVector(t1), 0);

  return frames;
}

/**
 * Checks whether a raw Lottie multidimensional property (`ks.p` or `ks.s`) contains at least one segment
 * where two changing axes use genuinely different temporal Bezier handles, requiring sidecar preservation
 * for lossless unedited round-trip export.
 */
export function hasDivergentLottieMultiAxisEasing(rawProp: unknown, dimensions = 3): boolean {
  const prop = asRecord(rawProp);

  if (prop == null || !Array.isArray(prop['k'])) {
    return false;
  }
  const rawList = prop['k'];
  let previousEnd: number[] | undefined;

  for (let i = 0; i + 1 < rawList.length; i++) {
    const cur = asRecord(rawList[i]);
    const next = asRecord(rawList[i + 1]);

    if (cur == null || next == null || cur['h'] === 1) {
      previousEnd = undefined;
      continue;
    }
    const startArr = Array.isArray(cur['s']) && cur['s'].every(isFiniteNumber) ? cur['s'] : previousEnd;
    const endArr = Array.isArray(cur['e']) && cur['e'].every(isFiniteNumber)
      ? cur['e']
      : Array.isArray(next['s']) && next['s'].every(isFiniteNumber)
        ? next['s']
        : undefined;

    previousEnd = Array.isArray(cur['e']) && cur['e'].every(isFiniteNumber) ? cur['e'] : startArr;
    if (startArr == null || endArr == null) {
      continue;
    }
    const movingPairs: MultiAxisSegmentHandles[] = [];

    for (let d = 0; d < dimensions; d++) {
      if (Math.abs((endArr[d] ?? 0) - (startArr[d] ?? 0)) > 1e-7) {
        movingPairs.push(readAxisPair(cur['o'], cur['i'], d));
      }
    }
    if (movingPairs.length >= 2 && movingPairs.some(pair => !areSegmentHandlePairsEquivalent(pair, movingPairs[0]))) {
      return true;
    }
  }

  return false;
}

/**
 * Parses a Lottie multidimensional keyframe array (`IRVec2` or `IRVec3`), preserving exact single-segment
 * Bezier handles when all changing axes share the same curve and adaptively subdividing segments whose
 * axes animate with distinct per-dimension Bezier curves.
 */
export function parseMultiAxisLottieKeyframes<T extends [number, number] | [number, number, number]>(options: {
  rawKeyframes: readonly unknown[];
  dimensions: 2 | 3;
  reader: (value: unknown) => T | undefined;
  readSpatialTangent?: (value: unknown) => IRSpatialTangent | undefined;
}): IRKeyframe<T>[] | undefined {
  const { rawKeyframes, dimensions, reader, readSpatialTangent } = options;
  const rawNodes: ParsedMultiAxisNode<T>[] = [];
  let previousEndValue: T | undefined;
  let pendingSpatialIn: IRSpatialTangent | undefined;

  for (const entry of rawKeyframes) {
    const record = asRecord(entry);
    const t = record?.['t'];

    if (!isFiniteNumber(t)) {
      continue;
    }
    let value = reader(record?.['s']);

    if (value == null) {
      if (previousEndValue != null) {
        value = [...previousEndValue] as T;
      } else {
        continue;
      }
    }
    const endValue = reader(record?.['e']);

    previousEndValue = endValue ?? value;
    const spatialOut = readSpatialTangent?.(record?.['to']);
    const recordSpatialIn = readSpatialTangent?.(record?.['ti']);

    rawNodes.push({
      frame: t,
      value,
      ...(endValue != null && { endValue }),
      ...(record?.['h'] === 1 && { hold: true }),
      rawOut: record?.['o'],
      rawIn: record?.['i'],
      ...(spatialOut != null && { spatialOut }),
      ...(pendingSpatialIn != null && { spatialIn: pendingSpatialIn }),
    });
    pendingSpatialIn = recordSpatialIn;
  }

  const nodes = deduplicateMultiAxisNodes(rawNodes);

  if (nodes.length === 0) {
    return undefined;
  }
  if (nodes.length === 1) {
    return [{
      frame: nodes[0].frame,
      value: nodes[0].value,
      ...(nodes[0].endValue != null && { endValue: nodes[0].endValue }),
      ...(nodes[0].hold === true && { hold: true }),
    }];
  }

  const output: IRKeyframe<T>[] = [];
  let pendingInTangent: IRBezierHandle | undefined;

  for (let idx = 0; idx < nodes.length; idx++) {
    const node = nodes[idx];
    const nextNode = nodes[idx + 1];

    if (nextNode == null) {
      output.push({
        frame: node.frame,
        value: node.value,
        ...(node.endValue != null && { endValue: node.endValue }),
        ...(node.hold === true && { hold: true }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(node.spatialOut != null && { spatialOut: node.spatialOut }),
        ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
      });

      break;
    }

    const v0 = node.value;
    const vEnd = node.endValue ?? nextNode.value;
    const span = nextNode.frame - node.frame;

    if (node.hold === true || span <= 1e-6) {
      output.push({
        frame: node.frame,
        value: v0,
        ...(node.endValue != null && { endValue: node.endValue }),
        ...(node.hold === true && { hold: true }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
      });
      pendingInTangent = undefined;
      continue;
    }

    // Spatial curved motion paths use scalar speed-along-path handles (`o.x[0]` / `i.x[0]`).
    if (isNonCollinearSpatialSegment(v0, vEnd, node.spatialOut, nextNode.spatialIn)) {
      const outTangent = parseLottieAxisBezierHandle(node.rawOut, 0);

      output.push({
        frame: node.frame,
        value: v0,
        ...(node.endValue != null && { endValue: node.endValue }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(outTangent != null && { outTangent }),
        ...(node.spatialOut != null && { spatialOut: node.spatialOut }),
        ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
      });
      pendingInTangent = parseLottieAxisBezierHandle(node.rawIn, 0);
      continue;
    }

    const movingDims: number[] = [];

    for (let d = 0; d < dimensions; d++) {
      if (Math.abs(vEnd[d] - v0[d]) > 1e-7) {
        movingDims.push(d);
      }
    }

    if (movingDims.length === 0) {
      const fallbackOut = parseLottieAxisBezierHandle(node.rawOut, 0);

      output.push({
        frame: node.frame,
        value: v0,
        ...(node.endValue != null && { endValue: node.endValue }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(fallbackOut != null && { outTangent: fallbackOut }),
        ...(node.spatialOut != null && { spatialOut: node.spatialOut }),
        ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
      });
      pendingInTangent = parseLottieAxisBezierHandle(node.rawIn, 0);
      continue;
    }

    const pairsByDim: MultiAxisSegmentHandles[] = [];

    for (let d = 0; d < dimensions; d++) {
      pairsByDim.push(readAxisPair(node.rawOut, node.rawIn, d));
    }

    const referenceDim = movingDims[0];
    const referencePair = pairsByDim[referenceDim];
    const allMovingAxesAgree = movingDims.every(d => areSegmentHandlePairsEquivalent(pairsByDim[d], referencePair));

    if (allMovingAxesAgree) {
      const hasExplicitHandles = node.rawOut != null || node.rawIn != null;
      const outTangent = hasExplicitHandles
        ? (parseLottieAxisBezierHandle(node.rawOut, referenceDim) ?? referencePair.out)
        : undefined;

      output.push({
        frame: node.frame,
        value: v0,
        ...(node.endValue != null && { endValue: node.endValue }),
        ...(pendingInTangent != null && { inTangent: pendingInTangent }),
        ...(outTangent != null && { outTangent }),
        ...(node.spatialOut != null && { spatialOut: node.spatialOut }),
        ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
      });
      pendingInTangent = hasExplicitHandles
        ? (parseLottieAxisBezierHandle(node.rawIn, referenceDim) ?? referencePair.in)
        : undefined;
      continue;
    }

    // Multiple axes change with divergent Bezier handles: sample each axis independently and subdivide adaptively.
    const evalAtFrame = (frame: number): T => {
      const progress = Math.min(1, Math.max(0, (frame - node.frame) / span));
      const coords: number[] = [];

      for (let d = 0; d < dimensions; d++) {
        const pair = pairsByDim[d];
        const eased = solveCubicBezierY(pair.out.x, pair.out.y, pair.in.x, pair.in.y, progress);

        coords.push(roundLottieNumber(v0[d] + (vEnd[d] - v0[d]) * eased));
      }

      return coords as T;
    };

    const tolerances: number[] = [];

    for (let d = 0; d < dimensions; d++) {
      tolerances.push(Math.max(1e-3 * Math.abs(vEnd[d] - v0[d]), 1e-4));
    }

    const interiorFrames = collectInteriorSampleFrames(node.frame, nextNode.frame, evalAtFrame, tolerances);
    const hasDiscontinuousEnd = node.endValue != null &&
      node.endValue.some((val, d) => Math.abs(val - nextNode.value[d]) > 1e-7);

    output.push({
      frame: node.frame,
      value: v0,
      ...(interiorFrames.length === 0 && hasDiscontinuousEnd && { endValue: node.endValue }),
      ...(pendingInTangent != null && { inTangent: pendingInTangent }),
      ...(node.spatialIn != null && { spatialIn: node.spatialIn }),
    });

    for (let sIdx = 0; sIdx < interiorFrames.length; sIdx++) {
      const sampleFrame = interiorFrames[sIdx];
      const isLastInterior = sIdx === interiorFrames.length - 1;

      output.push({
        frame: sampleFrame,
        value: evalAtFrame(sampleFrame),
        ...(isLastInterior && hasDiscontinuousEnd && { endValue: vEnd }),
      });
    }
    pendingInTangent = undefined;
  }

  return output;
}
