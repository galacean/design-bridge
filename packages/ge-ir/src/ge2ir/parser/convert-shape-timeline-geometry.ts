import type { IRAnimatedProperty, IRBezierPath, IRKeyframe } from '@galacean/animation-ir';
import { clampNonNegative, roundNumber } from '../../common/math';
import {
  buildSortedSpanKnots,
  collectUniqueKeyframeFrames,
  composeScalarSpanKeyframes,
  findInteriorZeroCrossings,
  hasKeyframeListVariation,
  isScalarPropertyConstantOnSpan,
  sampleScalarPropertyOnSpan,
  sampleScalarPropertyRightLimit,
  subdivideScalarCubicPieces,
  toScalarAnimatedProperty,
  type FittedScalarCubicPiece,
} from '../../common/scalar-curve';
import { parseGEContourAffine2D, projectGEVertexToIR } from './component';
import { resolveSharedSchedule, type ParsedVector2Curves } from './parse-property-track-curves';

const MAX_CORNER_SUBDIVISION_DEPTH = 7;

/** Raw GE world-space `{ x, y }` vertex/handle curves before `CustomShape.transform` or `ratio` scaling. */
export interface RawGEVertexTrackSet {
  points: Map<number, ParsedVector2Curves>;
  easingIns: Map<number, ParsedVector2Curves>;
  easingOuts: Map<number, ParsedVector2Curves>;
}

/**
 * Reconstructs `IRCustomShape.customPaths` when all varying GE vertex/tangent tracks share one keyframe schedule.
 * Returns `undefined` when tracks have mismatched schedules so raw GE tracks and geometry stay lossless in `preservedData`.
 */
export function buildAnimatedCustomPathsFromTracks(
  component: Record<string, unknown>,
  ratio: number,
  inFrame: number,
  vertexTracks: RawGEVertexTrackSet,
): IRAnimatedProperty<IRBezierPath[]> | undefined {
  const rawPoints = component['points'] as Array<{ x: number; y: number }> | undefined;
  const rawEasingIns = component['easingIns'] as Array<{ x: number; y: number }> | undefined;
  const rawEasingOuts = component['easingOuts'] as Array<{ x: number; y: number }> | undefined;
  const shapes = component['shapes'] as
    | Array<{
        close: boolean;
        indexes: Array<{ point: number; easingIn: number; easingOut: number }>;
        transform?: unknown;
      }>
    | undefined;

  if (rawPoints == null || shapes == null || shapes.length === 0) {
    return undefined;
  }

  const allVaryingLists: IRKeyframe<number>[][] = [];
  const alignedIndexByTrack = new Map<ParsedVector2Curves, { x?: number; y?: number }>();

  for (const map of [vertexTracks.points, vertexTracks.easingIns, vertexTracks.easingOuts]) {
    for (const entry of map.values()) {
      const indices: { x?: number; y?: number } = {};

      if (hasKeyframeListVariation(entry.xKeyframes)) {
        indices.x = allVaryingLists.length;
        allVaryingLists.push(entry.xKeyframes);
      }
      if (hasKeyframeListVariation(entry.yKeyframes)) {
        indices.y = allVaryingLists.length;
        allVaryingLists.push(entry.yKeyframes);
      }
      alignedIndexByTrack.set(entry, indices);
    }
  }

  const worldValueTolerance = Math.max(1.5e-4, 0.25 * ratio);
  const resolved = allVaryingLists.length > 0 ? resolveSharedSchedule(allVaryingLists, worldValueTolerance) : undefined;

  if (allVaryingLists.length > 0 && resolved == null) {
    return undefined;
  }

  const contourAffines = shapes.map(shape => parseGEContourAffine2D(shape.transform));
  const projectContours = (
    sampleCoord: (track: ParsedVector2Curves | undefined, baseX: number, baseY: number) => [number, number],
  ): IRBezierPath[] =>
    shapes
      .map((geContour, contourIdx) => {
        const affine = contourAffines[contourIdx];
        const points: Array<{ x: number; y: number }> = [];
        const inTangents: Array<{ x: number; y: number }> = [];
        const outTangents: Array<{ x: number; y: number }> = [];

        for (const pathIndex of geContour.indexes) {
          const basePoint = rawPoints[pathIndex.point];

          if (basePoint == null) {
            continue;
          }
          const baseIn = rawEasingIns?.[pathIndex.easingIn];
          const baseOut = rawEasingOuts?.[pathIndex.easingOut];
          const [gx, gy] = sampleCoord(
            vertexTracks.points.get(pathIndex.point),
            basePoint.x ?? 0,
            basePoint.y ?? 0,
          );
          const [gInX, gInY] = sampleCoord(
            vertexTracks.easingIns.get(pathIndex.easingIn),
            baseIn?.x ?? 0,
            baseIn?.y ?? 0,
          );
          const [gOutX, gOutY] = sampleCoord(
            vertexTracks.easingOuts.get(pathIndex.easingOut),
            baseOut?.x ?? 0,
            baseOut?.y ?? 0,
          );
          const projected = projectGEVertexToIR(
            gx,
            gy,
            gInX,
            gInY,
            gOutX,
            gOutY,
            affine,
            ratio,
            value => roundNumber(value, 4),
          );

          points.push(projected.point);
          inTangents.push(projected.inTangent);
          outTangents.push(projected.outTangent);
        }

        return { points, inTangents, outTangents, closed: geContour.close === true };
      })
      .filter(path => path.points.length > 0);

  if (resolved == null) {
    const staticPaths = projectContours((track, baseX, baseY) =>
      track == null
        ? [baseX, baseY]
        : [
            sampleScalarPropertyRightLimit({ type: 'keyframed', keyframes: track.xKeyframes }, inFrame),
            sampleScalarPropertyRightLimit({ type: 'keyframed', keyframes: track.yKeyframes }, inFrame),
          ],
    );

    return staticPaths.length > 0 ? { type: 'static', value: staticPaths } : undefined;
  }

  const evalAlignedPathsAtIndex = (idx: number, useEndValue: boolean): IRBezierPath[] =>
    projectContours((track, baseX, baseY) => {
      if (track == null) {
        return [baseX, baseY];
      }
      const indices = alignedIndexByTrack.get(track);
      const readAxis = (alignedIdx: number | undefined, fallbackList: readonly IRKeyframe<number>[]): number => {
        if (alignedIdx == null) {
          return fallbackList[0].value;
        }
        const list = resolved.alignedLists[alignedIdx];
        const kf = list[idx];

        return useEndValue ? (kf.endValue ?? list[idx + 1]?.value ?? kf.value) : kf.value;
      };

      return [readAxis(indices?.x, track.xKeyframes), readAxis(indices?.y, track.yKeyframes)];
    });

  return {
    type: 'keyframed',
    keyframes: resolved.schedule.map((refKf, idx) => {
      const hasEnd = resolved.alignedLists.some(list => list[idx].endValue != null);
      const nextFrame = resolved.schedule[idx + 1]?.frame;

      return {
        frame: refKf.frame,
        value: evalAlignedPathsAtIndex(idx, false),
        ...(hasEnd && refKf.hold !== true && nextFrame != null && {
          endValue: evalAlignedPathsAtIndex(idx, true),
        }),
        ...(refKf.hold === true && { hold: true }),
        ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
        ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
      };
    }),
  };
}

export function reconstructRectangleCornerRadiusProperty(
  widthProp: IRAnimatedProperty<number>,
  heightProp: IRAnimatedProperty<number>,
  roundnessPctProp: IRAnimatedProperty<number>,
): IRAnimatedProperty<number> | undefined {
  if (roundnessPctProp.type === 'static' && roundnessPctProp.value <= 1e-6) {
    return { type: 'static', value: 0 };
  }
  if (widthProp.type === 'static' && heightProp.type === 'static') {
    const maxRadius = Math.min(widthProp.value, heightProp.value) / 2;

    if (roundnessPctProp.type === 'static') {
      return { type: 'static', value: roundNumber((roundnessPctProp.value / 100) * maxRadius, 4) };
    }

    return toScalarAnimatedProperty(
      roundnessPctProp.keyframes.map(kf => ({
        ...kf,
        value: roundNumber((kf.value / 100) * maxRadius, 4),
        ...(kf.endValue != null && { endValue: roundNumber((kf.endValue / 100) * maxRadius, 4) }),
      })),
    );
  }

  const frames = collectUniqueKeyframeFrames([roundnessPctProp, widthProp, heightProp], 1e-4);

  if (frames.length < 2) {
    const maxRadius = 0.5 * Math.min(
      sampleScalarPropertyRightLimit(widthProp, 0),
      sampleScalarPropertyRightLimit(heightProp, 0),
    );

    return {
      type: 'static',
      value: roundNumber((sampleScalarPropertyRightLimit(roundnessPctProp, 0) / 100) * maxRadius, 4),
    };
  }

  const evalCornerOnSpan = (t0: number, t1: number, tau: number): number => {
    const maxRadius = 0.5 * Math.min(
      sampleScalarPropertyOnSpan(widthProp, t0, t1, tau),
      sampleScalarPropertyOnSpan(heightProp, t0, t1, tau),
    );

    return clampNonNegative((sampleScalarPropertyOnSpan(roundnessPctProp, t0, t1, tau) / 100) * maxRadius);
  };
  const evalCornerRightAt = (frame: number): number => {
    const maxRadius = 0.5 * Math.min(
      sampleScalarPropertyRightLimit(widthProp, frame),
      sampleScalarPropertyRightLimit(heightProp, frame),
    );

    return clampNonNegative((sampleScalarPropertyRightLimit(roundnessPctProp, frame) / 100) * maxRadius);
  };

  const composed = composeScalarSpanKeyframes({
    frames,
    isConstantSpan: (t0, t1) =>
      isScalarPropertyConstantOnSpan(widthProp, t0, t1) &&
      isScalarPropertyConstantOnSpan(heightProp, t0, t1) &&
      isScalarPropertyConstantOnSpan(roundnessPctProp, t0, t1),
    evalOnSpan: evalCornerOnSpan,
    evalRightAtTerminal: evalCornerRightAt,
    roundOutput: true,
    jumpTolerance: 1e-5,
    rejectOnFailure: true,
    fitSpanPieces: (t0, t1) => {
      const kinks = findInteriorZeroCrossings(
        tau => sampleScalarPropertyOnSpan(widthProp, t0, t1, tau) - sampleScalarPropertyOnSpan(heightProp, t0, t1, tau),
      );
      // Guard knot spacing in rounded 4-decimal frame space so short spans never collapse to duplicate IR frames.
      const minTauGap = Math.max(1e-4, 0.0002 / Math.max(1e-6, t1 - t0));
      const knots = buildSortedSpanKnots(kinks, minTauGap);
      const evalFn = (tau: number): number => evalCornerOnSpan(t0, t1, tau);
      const pieces: FittedScalarCubicPiece[] = [];
      const canSplit = (tauA: number, mid: number, tauB: number): boolean => {
        const frameA = roundNumber(t0 + (t1 - t0) * tauA, 4);
        const frameMid = roundNumber(t0 + (t1 - t0) * mid, 4);
        const frameB = roundNumber(t0 + (t1 - t0) * tauB, 4);

        return frameMid > frameA && frameB > frameMid;
      };

      for (let k = 0; k + 1 < knots.length; k++) {
        const fit = subdivideScalarCubicPieces({
          evalFn,
          tolerance: 0.05,
          tauA: knots[k],
          tauB: knots[k + 1],
          maxDepth: MAX_CORNER_SUBDIVISION_DEPTH,
          canSplit,
          valueBounds: { min: 0, max: Number.POSITIVE_INFINITY },
          rejectOnFailure: true,
        });

        if (!fit.ok) {
          return { ok: false, pieces: [] };
        }
        pieces.push(...fit.pieces);
      }

      return { ok: true, pieces };
    },
  });

  return composed.ok ? toScalarAnimatedProperty(composed.keyframes) : undefined;
}
