import {
  IRTrimPathMode,
  type IRAnimatedProperty, type IRBezierPath, type IRShapeTrimPath, type IRVec2,
} from '@galacean/animation-ir';
import {
  evalCubicBezierPoint,
  splitCubicBezierSlice,
  type Point2D,
} from '../../common/bezier-math';
import {
  collectSortedKeyframeFrames,
  findInteriorSpanRoots,
  isPropertyHoldOnSubInterval,
  sampleIRScalarAtFrame,
  sampleIRScalarOnSubInterval,
} from '../../common/ir-property-sampling';
import {
  applyFullAffineToBezierPath,
  collectMatrixAnimatedProperties,
  evaluateGroupMatrixAtFrame,
  evaluateGroupMatrixOnSubInterval,
  sampleAdaptiveBezierPathTimeline,
  sampleSingleSubpathAtFrame,
  sampleSingleSubpathOnSubInterval,
  type GroupTransformMatrix,
} from './compose-lottie-shape-transform';

export interface SubpathWithGroupMatrix {
  rawPath: IRAnimatedProperty<IRBezierPath[]>;
  matrix: GroupTransformMatrix;
}

export const IDENTITY_TRIM_START: IRAnimatedProperty<number> = { type: 'static', value: 0 };
export const IDENTITY_TRIM_END: IRAnimatedProperty<number> = { type: 'static', value: 1 };
export const IDENTITY_TRIM_OFFSET: IRAnimatedProperty<number> = { type: 'static', value: 0 };

interface CubicSegmentMeasure {
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
  isStraight: boolean;
  length: number;
  cumulativeLengths: Float64Array;
}

interface ContourMeasure {
  source: IRBezierPath;
  segments: CubicSegmentMeasure[];
  totalLength: number;
}

interface EvaluatedPreTrimSnapshot {
  paths: IRBezierPath[];
  isEmpty: boolean;
  /** Encodes topology, active contours, wrap state, and active source-segment boundaries for transition detection. */
  stateSignature: string;
}

const ARC_LUT_STEPS = 64;
const MAX_TRIM_SUBSEGMENTS_PER_SPAN = 64;
const TRIM_DEVIATION_TOLERANCE_PX = 0.05;

function measureCubicSegment(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D): CubicSegmentMeasure {
  const isStraight =
    Math.hypot(p1.x - p0.x, p1.y - p0.y) <= 1e-6 &&
    Math.hypot(p2.x - p3.x, p2.y - p3.y) <= 1e-6;

  if (isStraight) {
    const length = Math.hypot(p3.x - p0.x, p3.y - p0.y);

    return { p0, p1, p2, p3, isStraight: true, length, cumulativeLengths: new Float64Array(0) };
  }

  const cumulativeLengths = new Float64Array(ARC_LUT_STEPS + 1);
  let prev = p0;
  let acc = 0;

  for (let step = 1; step <= ARC_LUT_STEPS; step++) {
    const cur = evalCubicBezierPoint(p0, p1, p2, p3, step / ARC_LUT_STEPS);

    acc += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    cumulativeLengths[step] = acc;
    prev = cur;
  }

  return { p0, p1, p2, p3, isStraight: false, length: acc, cumulativeLengths };
}

function sliceMeasuredSegmentByLength(
  seg: CubicSegmentMeasure,
  localStart: number,
  localEnd: number,
): [Point2D, Point2D, Point2D, Point2D] {
  if (seg.isStraight) {
    const f0 = seg.length > 1e-12 ? Math.min(1, Math.max(0, localStart / seg.length)) : 0;
    const f1 = seg.length > 1e-12 ? Math.min(1, Math.max(f0, localEnd / seg.length)) : 1;
    const q0 = { x: seg.p0.x + (seg.p3.x - seg.p0.x) * f0, y: seg.p0.y + (seg.p3.y - seg.p0.y) * f0 };
    const q3 = { x: seg.p0.x + (seg.p3.x - seg.p0.x) * f1, y: seg.p0.y + (seg.p3.y - seg.p0.y) * f1 };

    return [q0, q0, q3, q3];
  }
  const u0 = localStart <= 1e-9 ? 0 : arcLengthToParam(seg, localStart);
  const u1 = localEnd >= seg.length - 1e-9 ? 1 : arcLengthToParam(seg, localEnd);

  return splitCubicBezierSlice(seg.p0, seg.p1, seg.p2, seg.p3, u0, u1);
}

function arcLengthToParam(seg: CubicSegmentMeasure, targetLength: number): number {
  if (seg.length <= 1e-12 || targetLength <= 0) {
    return 0;
  }
  if (targetLength >= seg.length) {
    return 1;
  }
  const lut = seg.cumulativeLengths;
  let low = 0;
  let high = ARC_LUT_STEPS;

  while (low + 1 < high) {
    const mid = (low + high) >> 1;

    if (lut[mid] <= targetLength) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const segStart = lut[low];
  const segSpan = lut[high] - segStart;
  const frac = segSpan > 1e-12 ? (targetLength - segStart) / segSpan : 0;

  return (low + frac) / ARC_LUT_STEPS;
}

export function measureContour(path: IRBezierPath): ContourMeasure {
  const count = path.points.length;

  if (count < 2) {
    return { source: path, segments: [], totalLength: 0 };
  }
  const segCount = path.closed ? count : count - 1;
  const segments: CubicSegmentMeasure[] = [];
  let totalLength = 0;

  for (let index = 0; index < segCount; index++) {
    const nextIndex = (index + 1) % count;
    const p0 = path.points[index];
    const out = path.outTangents[index] ?? { x: 0, y: 0 };
    const inn = path.inTangents[nextIndex] ?? { x: 0, y: 0 };
    const p3 = path.points[nextIndex];
    const p1 = { x: p0.x + out.x, y: p0.y + out.y };
    const p2 = { x: p3.x + inn.x, y: p3.y + inn.y };
    const measured = measureCubicSegment(p0, p1, p2, p3);

    segments.push(measured);
    totalLength += measured.length;
  }

  return { source: path, segments, totalLength };
}

interface ExtractedSubArc {
  pieces: [Point2D, Point2D, Point2D, Point2D][];
  firstSegIndex: number;
  lastSegIndex: number;
}

function extractOpenSubArc(
  contour: ContourMeasure,
  startFraction: number,
  endFraction: number,
): ExtractedSubArc {
  if (contour.totalLength <= 1e-9 || endFraction - startFraction <= 1e-7) {
    return { pieces: [], firstSegIndex: -1, lastSegIndex: -1 };
  }
  const targetStart = startFraction * contour.totalLength;
  const targetEnd = endFraction * contour.totalLength;
  const pieces: [Point2D, Point2D, Point2D, Point2D][] = [];
  let firstSegIndex = -1;
  let lastSegIndex = -1;
  let added = 0;

  for (let segIdx = 0; segIdx < contour.segments.length; segIdx++) {
    const seg = contour.segments[segIdx];
    const segEnd = added + seg.length;

    if (segEnd <= targetStart + 1e-9) {
      added = segEnd;
      continue;
    }
    if (added >= targetEnd - 1e-9) {
      break;
    }
    const localStart = Math.max(0, targetStart - added);
    const localEnd = Math.min(seg.length, targetEnd - added);

    if (localEnd - localStart > 1e-9) {
      if (firstSegIndex === -1) {
        firstSegIndex = segIdx;
      }
      lastSegIndex = segIdx;
      pieces.push(sliceMeasuredSegmentByLength(seg, localStart, localEnd));
    }
    added = segEnd;
  }

  return { pieces, firstSegIndex, lastSegIndex };
}

function cubicChainToOpenBezierPath(
  chain: readonly [Point2D, Point2D, Point2D, Point2D][],
  leadingPadCount: number,
  targetVertexCount: number,
): IRBezierPath {
  const startPoint = chain[0][0];
  const points: Point2D[] = [];
  const inTangents: Point2D[] = [];
  const outTangents: Point2D[] = [];

  for (let pad = 0; pad < leadingPadCount; pad++) {
    points.push({ x: startPoint.x, y: startPoint.y });
    inTangents.push({ x: 0, y: 0 });
    outTangents.push({ x: 0, y: 0 });
  }

  points.push({ x: startPoint.x, y: startPoint.y });
  inTangents.push({ x: 0, y: 0 });
  outTangents.push({
    x: chain[0][1].x - startPoint.x,
    y: chain[0][1].y - startPoint.y,
  });

  for (let index = 0; index < chain.length; index++) {
    const seg = chain[index];
    const nextSeg = chain[index + 1];

    points.push({ x: seg[3].x, y: seg[3].y });
    inTangents.push({ x: seg[2].x - seg[3].x, y: seg[2].y - seg[3].y });
    outTangents.push(
      nextSeg != null
        ? { x: nextSeg[1].x - nextSeg[0].x, y: nextSeg[1].y - nextSeg[0].y }
        : { x: 0, y: 0 },
    );
  }

  const tailPoint = points[points.length - 1];

  while (points.length < targetVertexCount) {
    points.push({ x: tailPoint.x, y: tailPoint.y });
    inTangents.push({ x: 0, y: 0 });
    outTangents.push({ x: 0, y: 0 });
  }

  return { points, inTangents, outTangents, closed: false };
}

function calculateContourTrimEdges(
  s: number,
  e: number,
  shapeLength: number,
  addedLength: number,
  totalLength: number,
): Array<[number, number]> {
  if (shapeLength <= 1e-9 || totalLength <= 1e-9) {
    return [];
  }
  const rawIntervals: Array<[number, number]> = e <= 1
    ? [[s, e]]
    : s >= 1
      ? [[s - 1, e - 1]]
      : [[s, 1], [0, e - 1]];
  const result: Array<[number, number]> = [];

  for (const [segS, segE] of rawIntervals) {
    const absS = segS * totalLength;
    const absE = segE * totalLength;

    if (absE <= addedLength + 1e-7 || absS >= addedLength + shapeLength - 1e-7) {
      continue;
    }
    const localS = absS <= addedLength ? 0 : (absS - addedLength) / shapeLength;
    const localE = absE >= addedLength + shapeLength ? 1 : (absE - addedLength) / shapeLength;

    if (localE - localS > 1e-7) {
      result.push([localS, localE]);
    }
  }

  return result;
}

function createEmptyTrimStub(
  localContours: readonly IRBezierPath[],
  matrices: readonly [number, number, number, number, number, number][],
  primaryTargetIndex: number,
): IRBezierPath[] {
  const anchor = localContours[primaryTargetIndex]?.points[0] ?? localContours[0]?.points[0] ?? { x: 0, y: 0 };
  const anchorMat = matrices[primaryTargetIndex] ?? matrices[0];
  const stub: IRBezierPath = {
    points: [anchor],
    inTangents: [{ x: 0, y: 0 }],
    outTangents: [{ x: 0, y: 0 }],
    closed: false,
  };

  return [anchorMat != null ? applyFullAffineToBezierPath(anchorMat, stub) : stub];
}

function normalizeTrimWindow(rawStart: number, rawEnd: number, rawOffset: number): [number, number] {
  let wrappedOffset = rawOffset % 1;

  if (wrappedOffset < 0) {
    wrappedOffset += 1;
  }
  let s = Math.min(1, Math.max(0, rawStart)) + wrappedOffset;
  let e = Math.min(1, Math.max(0, rawEnd)) + wrappedOffset;

  if (s > e) {
    const swap = s;

    s = e;
    e = swap;
  }

  return [s, e];
}

function evaluatePreTrimmedSnapshot(
  localContours: readonly IRBezierPath[],
  matrices: readonly [number, number, number, number, number, number][],
  rawStart: number,
  rawEnd: number,
  rawOffset: number,
  sequential: boolean,
  isAnimated: boolean,
  targetIndexSet?: ReadonlySet<number>,
  primaryTargetIndex = 0,
  cachedMeasures?: ReadonlyArray<ContourMeasure | undefined>,
): EvaluatedPreTrimSnapshot {
  const [s, e] = normalizeTrimWindow(rawStart, rawEnd, rawOffset);

  if (Math.abs(e - s) <= 1e-7) {
    return {
      paths: createEmptyTrimStub(localContours, matrices, primaryTargetIndex),
      isEmpty: true,
      stateSignature: 'empty',
    };
  }

  if (Math.abs(s) <= 1e-7 && Math.abs(e - 1) <= 1e-7) {
    const fullOutput: IRBezierPath[] = [];

    for (let idx = 0; idx < localContours.length; idx++) {
      if (targetIndexSet == null || targetIndexSet.has(idx)) {
        fullOutput.push(applyFullAffineToBezierPath(matrices[idx], localContours[idx]));
      }
    }
    if (fullOutput.length > 0) {
      return { paths: fullOutput, isEmpty: false, stateSignature: 'full' };
    }
  }

  const measured = localContours.map((contour, idx) => cachedMeasures?.[idx] ?? measureContour(contour));
  const totalModifierLength = measured.reduce((acc, item) => acc + item.totalLength, 0);
  const output: IRBezierPath[] = [];
  const stateParts: string[] = [];
  let addedLength = 0;

  for (let idx = 0; idx < measured.length; idx++) {
    const contour = measured[idx];
    const mat = matrices[idx];
    const edges = sequential && measured.length > 1
      ? calculateContourTrimEdges(s, e, contour.totalLength, addedLength, totalModifierLength)
      : calculateContourTrimEdges(s, e, contour.totalLength, 0, contour.totalLength);

    addedLength += contour.totalLength;
    if ((targetIndexSet != null && !targetIndexSet.has(idx)) || edges.length === 0) {
      continue;
    }
    if (edges.length === 1 && edges[0][0] <= 1e-7 && edges[0][1] >= 1 - 1e-7) {
      output.push(applyFullAffineToBezierPath(mat, contour.source));
      stateParts.push(`${idx}:full`);
      continue;
    }

    // Closed contour padded consistently to `segments.length + 2` across wrapped and non-wrapped animated trims.
    const animatedVertexBudget = contour.source.closed ? contour.segments.length + 2 : contour.segments.length + 1;

    if (
      contour.source.closed &&
      edges.length === 2 &&
      Math.abs(edges[0][1] - 1) <= 1e-7 &&
      Math.abs(edges[1][0]) <= 1e-7
    ) {
      const arcA = extractOpenSubArc(contour, edges[0][0], 1);
      const arcB = extractOpenSubArc(contour, 0, edges[1][1]);
      const combined = [...arcA.pieces, ...arcB.pieces];

      if (combined.length > 0) {
        const targetCount = isAnimated ? animatedVertexBudget : combined.length + 1;

        output.push(applyFullAffineToBezierPath(mat, cubicChainToOpenBezierPath(combined, 0, targetCount)));
        stateParts.push(`${idx}:wrap:${arcA.firstSegIndex}:${arcB.lastSegIndex}`);
      }
      continue;
    }

    for (const [edgeS, edgeE] of edges) {
      const arc = extractOpenSubArc(contour, edgeS, edgeE);

      if (arc.pieces.length > 0) {
        // Keep each source segment in a fixed vertex slot during animation so crossing vertices never teleports indices.
        const leadingPad = isAnimated ? arc.firstSegIndex : 0;
        const targetCount = isAnimated ? animatedVertexBudget : arc.pieces.length + 1;

        output.push(applyFullAffineToBezierPath(mat, cubicChainToOpenBezierPath(arc.pieces, leadingPad, targetCount)));
        stateParts.push(`${idx}:open:${arc.firstSegIndex}:${arc.lastSegIndex}`);
      }
    }
  }

  if (output.length === 0) {
    return {
      paths: createEmptyTrimStub(localContours, matrices, primaryTargetIndex),
      isEmpty: true,
      stateSignature: 'empty',
    };
  }

  return { paths: output, isEmpty: false, stateSignature: stateParts.join('|') };
}

function collectExactTrimBoundaryTaus(
  evalTrimWindow: (tau: number) => [number, number],
  thresholds: readonly number[],
): number[] {
  const roots: number[] = [];

  for (const bound of thresholds) {
    roots.push(
      ...findInteriorSpanRoots(tau => evalTrimWindow(tau)[0] - bound),
      ...findInteriorSpanRoots(tau => evalTrimWindow(tau)[1] - bound),
      ...findInteriorSpanRoots(tau => evalTrimWindow(tau)[0] - (bound + 1)),
      ...findInteriorSpanRoots(tau => evalTrimWindow(tau)[1] - (bound + 1)),
    );
  }
  roots.push(
    ...findInteriorSpanRoots(tau => {
      const [s, e] = evalTrimWindow(tau);

      return e - s;
    }),
    ...findInteriorSpanRoots(tau => {
      const [s, e] = evalTrimWindow(tau);

      return e - s - 1;
    }),
  );

  return roots;
}

function collectTrimTransitionTaus(
  evalSnapshotAtTau: (tau: number) => EvaluatedPreTrimSnapshot,
  evalTrimWindow: (tau: number) => [number, number],
  staticThresholds: readonly number[],
): number[] {
  const COARSE_STEPS = 32;
  const signatures: string[] = [];

  for (let step = 0; step <= COARSE_STEPS; step++) {
    signatures.push(evalSnapshotAtTau(step / COARSE_STEPS).stateSignature);
  }

  const candidateTaus: number[] = collectExactTrimBoundaryTaus(evalTrimWindow, staticThresholds);

  for (let step = 0; step < COARSE_STEPS; step++) {
    if (signatures[step] === signatures[step + 1]) {
      continue;
    }
    let low = step / COARSE_STEPS;
    let high = (step + 1) / COARSE_STEPS;
    const lowSig = signatures[step];

    for (let iter = 0; iter < 16; iter++) {
      const mid = 0.5 * (low + high);

      if (evalSnapshotAtTau(mid).stateSignature === lowSig) {
        low = mid;
      } else {
        high = mid;
      }
    }
    if (high > 1e-4 && high < 1 - 1e-4) {
      candidateTaus.push(high);
    }
  }

  candidateTaus.sort((a, b) => a - b);
  const taus = [0];

  for (const tau of candidateTaus) {
    if (tau - taus[taus.length - 1] > 1e-4 && 1 - tau > 1e-4) {
      taus.push(tau);
    }
  }
  taus.push(1);

  return taus;
}

function collectContourArcThresholds(measured: readonly ContourMeasure[], sequential: boolean): number[] {
  const totalLen = measured.reduce((acc, item) => acc + item.totalLength, 0);
  const raw = [0, 1];

  if (sequential && measured.length > 1 && totalLen > 1e-9) {
    let added = 0;

    for (const contour of measured) {
      raw.push(added / totalLen);
      let segAcc = 0;

      for (const seg of contour.segments) {
        segAcc += seg.length;
        raw.push((added + segAcc) / totalLen);
      }
      added += contour.totalLength;
    }
  } else {
    for (const contour of measured) {
      if (contour.totalLength <= 1e-9) {
        continue;
      }
      let segAcc = 0;

      for (const seg of contour.segments) {
        segAcc += seg.length;
        raw.push(segAcc / contour.totalLength);
      }
    }
  }

  raw.sort((a, b) => a - b);
  const unique: number[] = [];

  for (const value of raw) {
    if (unique.length === 0 || value - unique[unique.length - 1] > 1e-5) {
      unique.push(value);
    }
  }

  return unique;
}

/**
 * Evaluates Lottie `TrimModifier` on each subpath in its local coordinate space BEFORE applying
 * `entries[i].matrix`, preserving exact pre-transform arc-length proportions across differently scaled subgroups
 * and optionally emitting only `targetEntryIndices` when a sequential `TrimModifier` spans multiple paint groups.
 */
export function buildPreTrimmedCompoundCustomPaths(
  entries: readonly SubpathWithGroupMatrix[],
  trimPath: IRShapeTrimPath,
  targetEntryIndices?: readonly number[],
): {
  customPaths: IRAnimatedProperty<IRBezierPath[]>;
  position: IRAnimatedProperty<IRVec2>;
  trimPath?: IRShapeTrimPath;
} {
  const startProp = trimPath.start ?? IDENTITY_TRIM_START;
  const endProp = trimPath.end ?? IDENTITY_TRIM_END;
  const offsetProp = trimPath.offset ?? IDENTITY_TRIM_OFFSET;
  const sequential = trimPath.mode === IRTrimPathMode.Sequential;
  const targetIndexSet = targetEntryIndices != null ? new Set(targetEntryIndices) : undefined;
  const primaryTargetIndex = targetEntryIndices?.[0] ?? 0;
  const allProps: IRAnimatedProperty[] = [
    startProp,
    endProp,
    offsetProp,
    ...entries.flatMap(entry => [entry.rawPath, ...collectMatrixAnimatedProperties(entry.matrix)]),
  ];
  const isAnimated = !allProps.every(prop => prop.type === 'static');

  if (!isAnimated) {
    const localContours = entries.map(entry => sampleSingleSubpathAtFrame(entry.rawPath, 0));
    const matrices = entries.map(entry => evaluateGroupMatrixAtFrame(entry.matrix, 0));
    const snapshot = evaluatePreTrimmedSnapshot(
      localContours,
      matrices,
      sampleIRScalarAtFrame(startProp, 0, 0),
      sampleIRScalarAtFrame(endProp, 1, 0),
      sampleIRScalarAtFrame(offsetProp, 0, 0),
      sequential,
      false,
      targetIndexSet,
      primaryTargetIndex,
    );

    if (snapshot.isEmpty) {
      // Hide statically trimmed-out shapes via declarative zero-length trim instead of a visible 1-vertex stub dot.
      const hiddenContours = entries
        .map((entry, idx) =>
          targetIndexSet == null || targetIndexSet.has(idx)
            ? applyFullAffineToBezierPath(matrices[idx], localContours[idx])
            : undefined,
        )
        .filter((path): path is IRBezierPath => path != null);

      return {
        customPaths: { type: 'static', value: hiddenContours.length > 0 ? hiddenContours : snapshot.paths },
        position: { type: 'static', value: [0, 0] },
        trimPath: {
          start: { type: 'static', value: 0 },
          end: { type: 'static', value: 0 },
          offset: { type: 'static', value: 0 },
          mode: trimPath.mode ?? IRTrimPathMode.Simultaneous,
        },
      };
    }

    return {
      customPaths: { type: 'static', value: snapshot.paths },
      position: { type: 'static', value: [0, 0] },
    };
  }

  const staticMeasures = entries.map(entry =>
    entry.rawPath.type === 'static' && entry.rawPath.value[0] != null
      ? measureContour(entry.rawPath.value[0])
      : undefined,
  );
  const allStaticMeasures = staticMeasures.every((m): m is ContourMeasure => m != null) ? staticMeasures : undefined;
  const staticThresholds = allStaticMeasures != null ? collectContourArcThresholds(allStaticMeasures, sequential) : [0, 1];
  const sortedFrames = collectSortedKeyframeFrames(allProps);
  const sampleEntryAtFrame = (entry: SubpathWithGroupMatrix, idx: number, frame: number): IRBezierPath =>
    staticMeasures[idx]?.source ?? sampleSingleSubpathAtFrame(entry.rawPath, frame);
  const sampleEntryOnSpan = (
    entry: SubpathWithGroupMatrix,
    idx: number,
    t0: number,
    t1: number,
    tau: number,
  ): IRBezierPath => staticMeasures[idx]?.source ?? sampleSingleSubpathOnSubInterval(entry.rawPath, t0, t1, tau);
  const evalRightAtFrame = (frame: number): IRBezierPath[] =>
    evaluatePreTrimmedSnapshot(
      entries.map((entry, idx) => sampleEntryAtFrame(entry, idx, frame)),
      entries.map(entry => evaluateGroupMatrixAtFrame(entry.matrix, frame)),
      sampleIRScalarAtFrame(startProp, 0, frame),
      sampleIRScalarAtFrame(endProp, 1, frame),
      sampleIRScalarAtFrame(offsetProp, 0, frame),
      sequential,
      true,
      targetIndexSet,
      primaryTargetIndex,
      staticMeasures,
    ).paths;
  const evalSnapshotOnSpan = (t0: number, t1: number, tau: number): EvaluatedPreTrimSnapshot =>
    evaluatePreTrimmedSnapshot(
      entries.map((entry, idx) => sampleEntryOnSpan(entry, idx, t0, t1, tau)),
      entries.map(entry => evaluateGroupMatrixOnSubInterval(entry.matrix, t0, t1, tau)),
      sampleIRScalarOnSubInterval(startProp, 0, t0, t1, tau),
      sampleIRScalarOnSubInterval(endProp, 1, t0, t1, tau),
      sampleIRScalarOnSubInterval(offsetProp, 0, t0, t1, tau),
      sequential,
      true,
      targetIndexSet,
      primaryTargetIndex,
      staticMeasures,
    );
  const customPaths = sampleAdaptiveBezierPathTimeline({
    sortedFrames,
    isHoldOnSpan: (t0, t1) => allProps.every(prop => isPropertyHoldOnSubInterval(prop, t0, t1)),
    evalOnSpan: (t0, t1, tau) => evalSnapshotOnSpan(t0, t1, tau).paths,
    evalRightAtFrame,
    getSubIntervalTaus: (t0, t1) =>
      collectTrimTransitionTaus(
        tau => evalSnapshotOnSpan(t0, t1, tau),
        tau =>
          normalizeTrimWindow(
            sampleIRScalarOnSubInterval(startProp, 0, t0, t1, tau),
            sampleIRScalarOnSubInterval(endProp, 1, t0, t1, tau),
            sampleIRScalarOnSubInterval(offsetProp, 0, t0, t1, tau),
          ),
        staticThresholds,
      ),
    maxSubsegmentsPerSpan: MAX_TRIM_SUBSEGMENTS_PER_SPAN,
    tolerancePx: TRIM_DEVIATION_TOLERANCE_PX,
  });

  return {
    customPaths,
    position: { type: 'static', value: [0, 0] },
  };
}
