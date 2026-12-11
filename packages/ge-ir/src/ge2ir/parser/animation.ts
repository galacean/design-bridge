import type {
  IRAnimatedProperty,
  IRBezierHandle,
  IRKeyframe,
  IRRotation,
  IRSpatialTangent,
  IRTransform,
  IRVec3,
} from '@galacean/animation-ir';
import { ValueType } from '@galacean/effects-specification';
import { convert3dTo2dPoint, negateIRScalarProperty, normalizeZero } from '../../common/coordinate-mapping';
import { clampUnit } from '../../common/math';
import {
  parseBezierKeyframes,
  parseHermiteKeyframes,
  parseLinearKeyframes,
  parsePositionTimingKeyframes,
} from './keyframe';
import { resolveSharedSchedule } from './parse-property-track-curves';
import type { GESceneContext } from '../types';

const POSITION_EPSILON = 1e-6;

type PositionTimingKeyframe = {
  frame: number;
  outTangent?: IRBezierHandle;
  inTangent?: IRBezierHandle;
};

export function parseTransformAnimation(
  asset: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
  ctx: GESceneContext,
  baseWorldPosition: readonly [number, number, number] = [0, 0, 0],
): Partial<IRTransform> {
  const channels: Partial<IRTransform> = {};

  const positionOverLifetime = asset['positionOverLifetime'] as Record<string, unknown> | undefined;

  if (positionOverLifetime != null) {
    const positionAnimation = parsePositionAnimation(
      positionOverLifetime,
      startFrame,
      endFrame,
      ctx,
      baseWorldPosition,
    );

    if (positionAnimation != null) {
      channels.position = positionAnimation;
    }
  }

  const rotationOverLifetime = asset['rotationOverLifetime'] as Record<string, unknown> | undefined;

  if (rotationOverLifetime != null) {
    const rotation = parseRotationAnimation(rotationOverLifetime, startFrame, endFrame);

    if (rotation != null) {
      channels.rotation = rotation;
    }
  }

  const sizeOverLifetime = asset['sizeOverLifetime'] as Record<string, unknown> | undefined;

  if (sizeOverLifetime != null) {
    const scaleAnimation = parseScaleAnimation(sizeOverLifetime, startFrame, endFrame);

    if (scaleAnimation != null) {
      channels.scale = scaleAnimation;
    }
  }

  return channels;
}

export function parseOpacityAnimation(
  asset: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
): IRAnimatedProperty<number> | undefined {
  const colorOverLifetime = asset['colorOverLifetime'] as Record<string, unknown> | undefined;

  if (colorOverLifetime == null) {
    return undefined;
  }

  const opacity = colorOverLifetime['opacity'] as unknown[] | undefined;
  const parsed = parseScalarChannel(opacity, startFrame, endFrame);

  return parsed == null ? undefined : clampUnitScalarProperty(parsed);
}

function clampUnitScalarProperty(property: IRAnimatedProperty<number>): IRAnimatedProperty<number> {
  if (property.type === 'static') {
    return { type: 'static', value: clampUnit(property.value) };
  }

  return {
    type: 'keyframed',
    keyframes: property.keyframes.map(keyframe => ({
      ...keyframe,
      value: clampUnit(keyframe.value),
      ...(keyframe.endValue != null && { endValue: clampUnit(keyframe.endValue) }),
    })),
  };
}

function parsePositionAnimation(
  positionOverLifetime: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
  ctx: GESceneContext,
  baseWorldPosition: readonly [number, number, number],
): IRAnimatedProperty<IRVec3> | undefined {
  const pathData = positionOverLifetime['path'] as unknown[] | undefined;

  if (pathData == null) {
    if (positionOverLifetime['asMovement'] === true) {
      return parseLinearMovementPositionAnimation(positionOverLifetime, startFrame, endFrame, ctx, baseWorldPosition);
    }

    return undefined;
  }
  if (!Array.isArray(pathData) || pathData.length < 2) {
    return undefined;
  }

  const valueType = pathData[0] as ValueType;

  if (valueType === ValueType.CONSTANT_VEC3) {
    const point = pathData[1];

    if (!Array.isArray(point) || point.length < 2 || typeof point[0] !== 'number' || typeof point[1] !== 'number') {
      return undefined;
    }

    return {
      type: 'static',
      value: convert3dTo2dPoint(
        baseWorldPosition[0] + point[0],
        baseWorldPosition[1] + point[1],
        baseWorldPosition[2] + (typeof point[2] === 'number' ? point[2] : 0),
        ctx.width,
        ctx.height,
        ctx.ratio,
        ctx.cameraOffset,
      ),
    };
  }

  if (valueType !== ValueType.BEZIER_CURVE_PATH && valueType !== ValueType.LINEAR_PATH) {
    return undefined;
  }

  const payload = pathData[1] as unknown[];

  if (!Array.isArray(payload) || payload.length < 2) {
    return undefined;
  }

  const easingData = payload[0];
  const pathPoints = payload[1] as [number, number, number][];
  const controlPointsRaw = payload[2] as [number, number, number][] | undefined;

  if (!Array.isArray(easingData) || !Array.isArray(pathPoints) || pathPoints.length < 2) {
    return undefined;
  }

  const timingKeyframes = parsePositionTimingKeyframes(easingData, startFrame, endFrame);

  if (timingKeyframes.length < 2) {
    return undefined;
  }

  const startIndex = isPrependedPositionBridge(timingKeyframes, pathPoints, controlPointsRaw, startFrame) ? 1 : 0;

  const keyframes: IRKeyframe<IRVec3>[] = [];
  const pendingSpatialIn = new Map<number, IRSpatialTangent>();

  for (let i = startIndex; i < timingKeyframes.length; i++) {
    const timing = timingKeyframes[i];
    const previousKeyframe = keyframes[keyframes.length - 1];

    if (previousKeyframe != null && timing.frame < previousKeyframe.frame - POSITION_EPSILON) {
      return undefined;
    }

    const pathPoint = pathPoints[Math.min(i, pathPoints.length - 1)];
    const position2d = convert3dTo2dPoint(
      baseWorldPosition[0] + pathPoint[0],
      baseWorldPosition[1] + pathPoint[1],
      baseWorldPosition[2] + (pathPoint[2] ?? 0),
      ctx.width,
      ctx.height,
      ctx.ratio,
      ctx.cameraOffset,
    );

    let outgoingSpatialTangent: IRSpatialTangent | undefined;
    let nextIncomingSpatialTangent: IRSpatialTangent | undefined;

    if (controlPointsRaw != null && i < timingKeyframes.length - 1) {
      const segmentIndex = i;
      const firstControlPointIndex = segmentIndex * 2;
      const secondControlPointIndex = segmentIndex * 2 + 1;

      if (firstControlPointIndex < controlPointsRaw.length && secondControlPointIndex < controlPointsRaw.length) {
        const firstControlPoint = controlPointsRaw[firstControlPointIndex];
        const secondControlPoint = controlPointsRaw[secondControlPointIndex];
        const startPathPoint = pathPoints[i];
        const endPathPoint = pathPoints[Math.min(i + 1, pathPoints.length - 1)];
        const startPathPoint2d = convert3dTo2dPoint(
          baseWorldPosition[0] + startPathPoint[0],
          baseWorldPosition[1] + startPathPoint[1],
          baseWorldPosition[2] + (startPathPoint[2] ?? 0),
          ctx.width,
          ctx.height,
          ctx.ratio,
          ctx.cameraOffset,
        );
        const endPathPoint2d = convert3dTo2dPoint(
          baseWorldPosition[0] + endPathPoint[0],
          baseWorldPosition[1] + endPathPoint[1],
          baseWorldPosition[2] + (endPathPoint[2] ?? 0),
          ctx.width,
          ctx.height,
          ctx.ratio,
          ctx.cameraOffset,
        );
        const firstControlPoint2d = convert3dTo2dPoint(
          baseWorldPosition[0] + firstControlPoint[0],
          baseWorldPosition[1] + firstControlPoint[1],
          baseWorldPosition[2] + (firstControlPoint[2] ?? 0),
          ctx.width,
          ctx.height,
          ctx.ratio,
          ctx.cameraOffset,
        );
        const secondControlPoint2d = convert3dTo2dPoint(
          baseWorldPosition[0] + secondControlPoint[0],
          baseWorldPosition[1] + secondControlPoint[1],
          baseWorldPosition[2] + (secondControlPoint[2] ?? 0),
          ctx.width,
          ctx.height,
          ctx.ratio,
          ctx.cameraOffset,
        );
        const outDx = normalizeZero(firstControlPoint2d[0] - startPathPoint2d[0]);
        const outDy = normalizeZero(firstControlPoint2d[1] - startPathPoint2d[1]);
        const outDz = normalizeZero(firstControlPoint2d[2] - startPathPoint2d[2]);
        const inDx = normalizeZero(secondControlPoint2d[0] - endPathPoint2d[0]);
        const inDy = normalizeZero(secondControlPoint2d[1] - endPathPoint2d[1]);
        const inDz = normalizeZero(secondControlPoint2d[2] - endPathPoint2d[2]);

        outgoingSpatialTangent = Math.abs(outDz) > POSITION_EPSILON ? [outDx, outDy, outDz] : [outDx, outDy];
        nextIncomingSpatialTangent = Math.abs(inDz) > POSITION_EPSILON ? [inDx, inDy, inDz] : [inDx, inDy];
      }
    }

    if (previousKeyframe != null && Math.abs(timing.frame - previousKeyframe.frame) <= POSITION_EPSILON) {
      const segmentStartKeyframe = keyframes[keyframes.length - 2];

      if (segmentStartKeyframe != null && !pointNearlyEquals(previousKeyframe.value, position2d)) {
        const isFlatHold =
          pointNearlyEquals(segmentStartKeyframe.value, previousKeyframe.value) &&
          isZeroSpatialTangent(segmentStartKeyframe.spatialOut) &&
          isZeroSpatialTangent(previousKeyframe.spatialIn);

        if (isFlatHold) {
          segmentStartKeyframe.hold = true;
          delete segmentStartKeyframe.outTangent;
          delete segmentStartKeyframe.endValue;
          delete segmentStartKeyframe.spatialOut;
          delete previousKeyframe.inTangent;
          delete previousKeyframe.spatialIn;
        } else {
          segmentStartKeyframe.endValue = previousKeyframe.value;
        }
      }

      previousKeyframe.value = position2d;
      if (i < timingKeyframes.length - 1 && timing.outTangent != null) {
        previousKeyframe.outTangent = timing.outTangent;
      } else {
        delete previousKeyframe.outTangent;
      }
      if (outgoingSpatialTangent != null) {
        previousKeyframe.spatialOut = outgoingSpatialTangent;
      } else {
        delete previousKeyframe.spatialOut;
      }
      if (nextIncomingSpatialTangent != null) {
        pendingSpatialIn.set(keyframes.length, nextIncomingSpatialTangent);
      } else {
        pendingSpatialIn.delete(keyframes.length);
      }

      continue;
    }

    const keyframe: IRKeyframe<IRVec3> = {
      frame: timing.frame,
      value: position2d,
    };

    if (i > startIndex && timing.inTangent != null) {
      keyframe.inTangent = timing.inTangent;
    }
    if (i < timingKeyframes.length - 1 && timing.outTangent != null) {
      keyframe.outTangent = timing.outTangent;
    }

    const keyframeIndex = keyframes.length;
    const pendingSpatialInTangent = pendingSpatialIn.get(keyframeIndex);

    if (pendingSpatialInTangent != null) {
      keyframe.spatialIn = pendingSpatialInTangent;
    }
    if (outgoingSpatialTangent != null) {
      keyframe.spatialOut = outgoingSpatialTangent;
    }
    if (nextIncomingSpatialTangent != null) {
      pendingSpatialIn.set(keyframeIndex + 1, nextIncomingSpatialTangent);
    }

    keyframes.push(keyframe);
  }

  if (keyframes.length < 2) {
    return undefined;
  }

  return { type: 'keyframed', keyframes };
}

function isPrependedPositionBridge(
  timingKeyframes: PositionTimingKeyframe[],
  pathPoints: [number, number, number][],
  controlPoints: [number, number, number][] | undefined,
  startFrame: number,
): boolean {
  if (timingKeyframes.length <= 2 || pathPoints.length <= 2) {
    return false;
  }

  const firstTiming = timingKeyframes[0];
  const secondTiming = timingKeyframes[1];
  const firstPathPoint = pathPoints[0];
  const secondPathPoint = pathPoints[1];

  if (
    firstTiming == null ||
    secondTiming == null ||
    firstPathPoint == null ||
    secondPathPoint == null ||
    Math.abs(firstTiming.frame - startFrame) >= POSITION_EPSILON ||
    !pointNearlyEquals(firstPathPoint, secondPathPoint)
  ) {
    return false;
  }

  const bridgeDuration = secondTiming.frame - firstTiming.frame;
  const isZeroDurationNoOp = Math.abs(bridgeDuration) < POSITION_EPSILON;
  const isDelayedHoldBridge =
    bridgeDuration > POSITION_EPSILON &&
    bezierHandleNearlyEquals(firstTiming.outTangent, 0, 0) &&
    bezierHandleNearlyEquals(secondTiming.inTangent, 1, 1);

  if (!isZeroDurationNoOp && !isDelayedHoldBridge) {
    return false;
  }

  if (controlPoints == null) {
    return true;
  }

  return pointNearlyEquals(controlPoints[0], firstPathPoint) && pointNearlyEquals(controlPoints[1], secondPathPoint);
}

function bezierHandleNearlyEquals(handle: IRBezierHandle | undefined, x: number, y: number): boolean {
  return handle != null && Math.abs(handle.x - x) < POSITION_EPSILON && Math.abs(handle.y - y) < POSITION_EPSILON;
}

function isZeroSpatialTangent(tangent: IRSpatialTangent | undefined): boolean {
  return tangent == null || tangent.every(axis => Math.abs(axis) < POSITION_EPSILON);
}

function pointNearlyEquals(
  left: [number, number, number] | undefined,
  right: [number, number, number] | undefined,
): boolean {
  return (
    left != null &&
    right != null &&
    Math.abs(left[0] - right[0]) < POSITION_EPSILON &&
    Math.abs(left[1] - right[1]) < POSITION_EPSILON &&
    Math.abs((left[2] ?? 0) - (right[2] ?? 0)) < POSITION_EPSILON
  );
}

function parseRotationAnimation(
  rotationOverLifetime: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
): IRRotation | undefined {
  const separateAxes = rotationOverLifetime['separateAxes'] === true;
  const xData = rotationOverLifetime['x'] as unknown[] | undefined;
  const yData = rotationOverLifetime['y'] as unknown[] | undefined;
  const zData = rotationOverLifetime['z'] as unknown[] | undefined;
  const x = separateAxes ? negateIRScalarProperty(parseScalarChannel(xData, startFrame, endFrame)) : undefined;
  const y = separateAxes ? parseScalarChannel(yData, startFrame, endFrame) : undefined;
  const z = parseScalarChannel(zData, startFrame, endFrame);

  if (x == null && y == null && z == null) {
    return undefined;
  }

  return {
    ...(x != null && { x }),
    ...(y != null && { y }),
    ...(z != null && { z }),
  };
}

function parseScaleAnimation(
  sizeOverLifetime: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
): IRAnimatedProperty<IRVec3> | undefined {
  const uniform = sizeOverLifetime['separateAxes'] !== true ? sizeOverLifetime['size'] : undefined;
  const xData = (uniform ?? sizeOverLifetime['x']) as unknown[] | undefined;
  const yData = (uniform ?? sizeOverLifetime['y']) as unknown[] | undefined;
  const zData = (uniform ?? sizeOverLifetime['z']) as unknown[] | undefined;

  const x = parseScalarChannel(xData, startFrame, endFrame);
  const y = parseScalarChannel(yData, startFrame, endFrame);
  const z = parseScalarChannel(zData, startFrame, endFrame);

  if (x == null && y == null && z == null) {
    return undefined;
  }

  const axes = [toScaleAxis(x), toScaleAxis(y), toScaleAxis(z)] as const;
  const animatedAxes = axes
    .map(axis => axis.animation)
    .filter((animation): animation is ScalarKeyframedProperty => animation != null);

  if (animatedAxes.length === 0) {
    return {
      type: 'static',
      value: [axes[0].staticValue, axes[1].staticValue, axes[2].staticValue],
    };
  }

  if (!animatedAxes.every(animation => scalarAnimationIsContinuous(animation))) {
    return undefined;
  }
  const resolved = resolveSharedSchedule(
    animatedAxes.map(animation => animation.keyframes),
    0.002,
  );

  if (resolved == null) {
    return undefined;
  }

  let cursor = 0;
  const alignedAxes = axes.map(axis => (axis.animation != null ? resolved.alignedLists[cursor++] : undefined));
  const keyframes: IRKeyframe<IRVec3>[] = resolved.schedule.map((refKf, index) => ({
    frame: refKf.frame,
    value: [
      alignedAxes[0]?.[index].value ?? axes[0].staticValue,
      alignedAxes[1]?.[index].value ?? axes[1].staticValue,
      alignedAxes[2]?.[index].value ?? axes[2].staticValue,
    ],
    ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
    ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
  }));

  return { type: 'keyframed', keyframes };
}

type ScalarKeyframedProperty = Extract<IRAnimatedProperty<number>, { type: 'keyframed' }>;

interface ScaleAxis {
  staticValue: number;
  animation?: ScalarKeyframedProperty;
}

function parseLinearMovementPositionAnimation(
  positionOverLifetime: Record<string, unknown>,
  startFrame: number,
  endFrame: number,
  ctx: GESceneContext,
  baseWorldPosition: readonly [number, number, number],
): IRAnimatedProperty<IRVec3> | undefined {
  const x = parseScalarChannel(positionOverLifetime['linearX'] as unknown[] | undefined, startFrame, endFrame);
  const y = parseScalarChannel(positionOverLifetime['linearY'] as unknown[] | undefined, startFrame, endFrame);
  const z = parseScalarChannel(positionOverLifetime['linearZ'] as unknown[] | undefined, startFrame, endFrame);

  if (x == null && y == null && z == null) {
    return undefined;
  }

  const axes = [toScaleAxis(x, 0), toScaleAxis(y, 0), toScaleAxis(z, 0)] as const;
  const animatedAxes = axes
    .map(axis => axis.animation)
    .filter((animation): animation is ScalarKeyframedProperty => animation != null);

  if (animatedAxes.length === 0) {
    return {
      type: 'static',
      value: convert3dTo2dPoint(
        baseWorldPosition[0] + axes[0].staticValue,
        baseWorldPosition[1] + axes[1].staticValue,
        baseWorldPosition[2] + axes[2].staticValue,
        ctx.width,
        ctx.height,
        ctx.ratio,
        ctx.cameraOffset,
      ),
    };
  }

  if (!animatedAxes.every(animation => scalarAnimationIsContinuous(animation))) {
    return undefined;
  }
  const resolved = resolveSharedSchedule(
    animatedAxes.map(animation => animation.keyframes),
    Math.max(1.5e-4, 0.25 * ctx.ratio),
  );

  if (resolved == null) {
    return undefined;
  }

  let cursor = 0;
  const alignedAxes = axes.map(axis => (axis.animation != null ? resolved.alignedLists[cursor++] : undefined));
  const keyframes: IRKeyframe<IRVec3>[] = resolved.schedule.map((refKf, index) => ({
    frame: refKf.frame,
    value: convert3dTo2dPoint(
      baseWorldPosition[0] + (alignedAxes[0]?.[index].value ?? axes[0].staticValue),
      baseWorldPosition[1] + (alignedAxes[1]?.[index].value ?? axes[1].staticValue),
      baseWorldPosition[2] + (alignedAxes[2]?.[index].value ?? axes[2].staticValue),
      ctx.width,
      ctx.height,
      ctx.ratio,
      ctx.cameraOffset,
    ),
    ...(refKf.inTangent != null && { inTangent: refKf.inTangent }),
    ...(refKf.outTangent != null && { outTangent: refKf.outTangent }),
  }));

  return { type: 'keyframed', keyframes };
}

function toScaleAxis(property: IRAnimatedProperty<number> | undefined, defaultValue = 1): ScaleAxis {
  if (property == null) {
    return { staticValue: defaultValue };
  }
  if (property.type === 'static') {
    return { staticValue: property.value };
  }

  const firstValue = property.keyframes[0]?.value ?? defaultValue;
  const constant = property.keyframes.every(
    keyframe =>
      scalarValuesEqual(keyframe.value, firstValue) &&
      (keyframe.endValue == null || scalarValuesEqual(keyframe.endValue, firstValue)),
  );

  return constant ? { staticValue: firstValue } : { staticValue: firstValue, animation: property };
}

function scalarAnimationIsContinuous(animation: ScalarKeyframedProperty): boolean {
  return animation.keyframes.slice(0, -1).every((keyframe, index) => {
    const next = animation.keyframes[index + 1];
    const endValue = keyframe.hold === true ? keyframe.value : (keyframe.endValue ?? next.value);

    return scalarValuesEqual(endValue, next.value);
  });
}

function scalarValuesEqual(left: number, right: number): boolean {
  return Math.abs(left - right) < 1e-6;
}

function parseScalarChannel(
  data: unknown[] | undefined,
  startFrame: number,
  endFrame: number,
): IRAnimatedProperty<number> | undefined {
  if (typeof data === 'number' && Number.isFinite(data)) {
    return { type: 'static', value: data };
  }
  if (data == null || !Array.isArray(data) || data.length < 2) {
    return undefined;
  }

  const valueType = data[0] as ValueType;

  if (valueType === ValueType.CONSTANT) {
    const value = data[1];

    return typeof value === 'number' && Number.isFinite(value) ? { type: 'static', value } : undefined;
  }

  const payload = data[1];

  if (!Array.isArray(payload)) {
    return undefined;
  }

  let keyframes: IRKeyframe<number>[] | undefined;

  if (valueType === ValueType.BEZIER_CURVE) {
    keyframes = parseBezierKeyframes(payload, startFrame, endFrame);
  } else if (valueType === ValueType.LINE) {
    keyframes = parseLinearKeyframes(payload, startFrame, endFrame);
  } else if (valueType === ValueType.CURVE) {
    keyframes = parseHermiteKeyframes(payload, startFrame, endFrame);
  }

  if (keyframes == null || keyframes.length === 0) {
    return undefined;
  }
  if (keyframes.length === 1) {
    return { type: 'static', value: keyframes[0].value };
  }

  return { type: 'keyframed', keyframes };
}
