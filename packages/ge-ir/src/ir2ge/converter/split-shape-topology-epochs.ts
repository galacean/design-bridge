import {
  IRShapePrimitiveType,
  type IRBezierPath, type IRKeyframe, type IRShape,
} from '@galacean/animation-ir';

interface ShapeTopologyEpoch {
  shapeData: IRShape;
  inFrame: number;
  outFrame: number;
}

function haveSameCompoundTopology(left: readonly IRBezierPath[], right: readonly IRBezierPath[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (contour, idx) => contour.closed === right[idx]?.closed && contour.points.length === right[idx]?.points.length,
    )
  );
}

/**
 * Splits an `IRCustomShape` into non-overlapping frame intervals whenever a `hold` or discontinuous
 * segment changes contour count, vertex count, or `closed` flags so each GE `ShapeComponent` keeps a fixed topology.
 */
export function splitShapeIntoConstantTopologyEpochs(
  shapeData: IRShape,
  layerInFrame: number,
  layerOutFrame: number,
): ShapeTopologyEpoch[] {
  if (
    shapeData.primitiveType !== IRShapePrimitiveType.Custom ||
    shapeData.customPaths.type !== 'keyframed' ||
    shapeData.customPaths.keyframes.length < 2
  ) {
    return [{ shapeData, inFrame: layerInFrame, outFrame: layerOutFrame }];
  }

  const keyframes = shapeData.customPaths.keyframes;
  const ranges: Array<{ startIdx: number; endIdx: number }> = [{ startIdx: 0, endIdx: 0 }];

  for (let index = 1; index < keyframes.length; index++) {
    const currentRange = ranges[ranges.length - 1];
    const refPaths = keyframes[currentRange.startIdx].value;

    if (haveSameCompoundTopology(refPaths, keyframes[index].value)) {
      currentRange.endIdx = index;
    } else {
      ranges.push({ startIdx: index, endIdx: index });
    }
  }

  if (ranges.length === 1) {
    return [{ shapeData, inFrame: layerInFrame, outFrame: layerOutFrame }];
  }

  const epochs: ShapeTopologyEpoch[] = [];

  for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex++) {
    const { startIdx, endIdx } = ranges[rangeIndex];
    const rawStart = rangeIndex === 0 ? Number.NEGATIVE_INFINITY : keyframes[startIdx].frame;
    const rawEnd = rangeIndex + 1 < ranges.length
      ? keyframes[ranges[rangeIndex + 1].startIdx].frame
      : Number.POSITIVE_INFINITY;
    const inFrame = Math.max(layerInFrame, rawStart);
    const outFrame = Math.min(layerOutFrame, rawEnd);

    if (outFrame - inFrame <= 1e-6) {
      continue;
    }

    const epochKeyframes: IRKeyframe<IRBezierPath[]>[] = keyframes
      .slice(startIdx, endIdx + 1)
      .map((kf, localIdx) => {
        if (localIdx === 0 && startIdx > 0) {
          const { inTangent: _omitInTangent, ...rest } = kf;

          return { ...rest };
        }

        return { ...kf };
      });

    if (endIdx + 1 < keyframes.length) {
      const lastKf = epochKeyframes[epochKeyframes.length - 1];
      const nextKf = keyframes[endIdx + 1];

      if (lastKf.hold !== true) {
        const boundaryEndPaths = lastKf.endValue ?? nextKf.value;

        if (haveSameCompoundTopology(lastKf.value, boundaryEndPaths)) {
          const { endValue: _omitEndValue, ...restLast } = lastKf;

          epochKeyframes[epochKeyframes.length - 1] = restLast;
          epochKeyframes.push({
            frame: nextKf.frame,
            value: boundaryEndPaths,
            ...(nextKf.inTangent != null && { inTangent: nextKf.inTangent }),
          });
        }
      }
    }

    if (epochKeyframes.length > 1) {
      const terminal = epochKeyframes[epochKeyframes.length - 1];
      const {
        endValue: _omitEnd,
        hold: _omitHold,
        outTangent: _omitOut,
        ...cleanTerminal
      } = terminal;

      epochKeyframes[epochKeyframes.length - 1] = cleanTerminal;
    }

    epochs.push({
      inFrame,
      outFrame,
      shapeData: {
        ...shapeData,
        customPaths: epochKeyframes.length === 1
          ? { type: 'static', value: epochKeyframes[0].value }
          : { type: 'keyframed', keyframes: epochKeyframes },
      },
    });
  }

  return epochs.length > 0 ? epochs : [{ shapeData, inFrame: layerInFrame, outFrame: layerOutFrame }];
}
