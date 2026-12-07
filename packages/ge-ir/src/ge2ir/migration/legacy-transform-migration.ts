import {
  BezierKeyframeType,
  DataType,
  ValueType,
  type BezierKeyframeValue,
} from '@galacean/effects-specification';
import { isRecord } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';

export interface LegacyItemTransformVectors {
  position: [number, number, number];
  scale: [number, number, number];
  eulerHint: [number, number, number];
}

interface ScalarKeyframeSegment {
  t0: number;
  v0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  t1: number;
  v1: number;
  hold: boolean;
}

interface ScalarCurveEvaluator {
  knots: number[];
  holdJumpTimes: number[];
  sample(time: number): number;
  integrate(endTime: number, duration: number): number;
}

interface Vec3PathEvaluator {
  knots: number[];
  sample(time: number): [number, number, number];
}

interface BezierPathSegment {
  timeStart: number;
  timeEnd: number;
  v0: number;
  v1: number;
  leftHold: boolean;
  rightHold: boolean;
  easingSegment: ScalarKeyframeSegment;
  leftKey: BezierKeyframeValue;
  rightKey: BezierKeyframeValue;
  startPoint: [number, number, number];
  endPoint: [number, number, number];
  cumulativeLengths: number[];
  sampledOffsets: [number, number, number][];
  totalLength: number;
}

const AXES = ['x', 'y', 'z'] as const;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const CURVE_SEGMENTS = 300;

/** Extract position, scale, and ZYX Euler degrees from a raw GE item transform record. */
export function readLegacyItemTransformVectors(itemTransform: unknown): LegacyItemTransformVectors {
  const record = isRecord(itemTransform) ? itemTransform : undefined;
  const posRecord = isRecord(record?.['position']) ? record['position'] : undefined;
  const scaleRecord = isRecord(record?.['scale']) ? record['scale'] : undefined;
  const eulerRecord = isRecord(record?.['eulerHint']) ? record['eulerHint'] : undefined;
  const quatRecord = isRecord(record?.['quat']) ? record['quat'] : undefined;

  const position: [number, number, number] = [
    readNumber(posRecord?.['x'], 0),
    readNumber(posRecord?.['y'], 0),
    readNumber(posRecord?.['z'], 0),
  ];
  const scale: [number, number, number] = [
    readNumber(scaleRecord?.['x'], 1),
    readNumber(scaleRecord?.['y'], 1),
    readNumber(scaleRecord?.['z'], 1),
  ];
  const eulerHint: [number, number, number] = eulerRecord != null
    ? [
        readNumber(eulerRecord['x'], 0),
        readNumber(eulerRecord['y'], 0),
        readNumber(eulerRecord['z'], 0),
      ]
    : quatRecord != null
      ? quatToEulerDegrees(
          readNumber(quatRecord['x'], 0),
          readNumber(quatRecord['y'], 0),
          readNumber(quatRecord['z'], 0),
          readNumber(quatRecord['w'], 1),
        )
      : [0, 0, 0];

  return { position, scale, eulerHint };
}

/** Migrate a legacy <= 3.8 TransformPlayableAsset record in place to absolute transform curves. */
export function migrateLegacyTransformPlayableAssetInPlace(
  asset: Record<string, unknown>,
  itemTransform: unknown,
  duration: number,
): void {
  if (asset['dataType'] !== DataType.TransformPlayableAsset) {
    return;
  }
  const { position, scale, eulerHint } = readLegacyItemTransformVectors(itemTransform);
  const rawSize = asset['sizeOverLifetime'];
  const rawRotation = asset['rotationOverLifetime'];
  const rawPosition = asset['positionOverLifetime'];

  if (isRecord(rawSize) && Object.keys(rawSize).length > 0) {
    asset['sizeOverLifetime'] = migrateLegacySizeOverLifetime(rawSize, scale);
  }
  if (isRecord(rawRotation) && Object.keys(rawRotation).length > 0) {
    asset['rotationOverLifetime'] = migrateLegacyRotationOverLifetime(rawRotation, eulerHint, duration);
  }
  if (isRecord(rawPosition) && Object.keys(rawPosition).length > 0) {
    const migratedPosition = migrateLegacyPositionOverLifetime(rawPosition, position, duration);

    if (migratedPosition != null) {
      asset['positionOverLifetime'] = migratedPosition;
    }
  }
}

/** Convert legacy <= 3.8 relative or linear/orbital positionOverLifetime to an absolute path. */
export function migrateLegacyPositionOverLifetime(
  raw: Record<string, unknown>,
  itemPosition: readonly [number, number, number],
  duration: number,
): Record<string, unknown> | undefined {
  const path = raw['path'];
  const hasLinearOrOrbitalFields =
    raw['linearX'] != null || raw['linearY'] != null || raw['linearZ'] != null ||
    raw['orbitalX'] != null || raw['orbitalY'] != null || raw['orbitalZ'] != null;
  const hasEffectiveLinearOrOrbital =
    !isZeroScalarExpression(raw['linearX']) ||
    !isZeroScalarExpression(raw['linearY']) ||
    !isZeroScalarExpression(raw['linearZ']) ||
    !isZeroScalarExpression(raw['orbitalX']) ||
    !isZeroScalarExpression(raw['orbitalY']) ||
    !isZeroScalarExpression(raw['orbitalZ']);

  // Preserve lossless path encoding when linear/orbital fields are absent or identically zero.
  if (!hasEffectiveLinearOrOrbital && Array.isArray(path) && path.length >= 2) {
    return { path: translateLegacyPath(path, itemPosition) };
  }
  if (hasLinearOrOrbitalFields) {
    return { path: bakeLegacyPositionPath(raw, itemPosition, duration) };
  }

  return undefined;
}

/** Convert legacy <= 3.8 multiplier sizeOverLifetime to per-axis absolute scale curves. */
export function migrateLegacySizeOverLifetime(
  raw: Record<string, unknown>,
  itemScale: readonly [number, number, number],
): Record<string, unknown> {
  const separate = raw['separateAxes'] === true;
  const xExpr = separate ? raw['x'] : raw['size'];
  const yExpr = separate ? raw['y'] : raw['size'];
  const zExpr = separate ? raw['z'] : raw['size'];

  return {
    separateAxes: true,
    x: mapLegacyScalarExpression(xExpr ?? [ValueType.CONSTANT, 1], itemScale[0], 0),
    y: mapLegacyScalarExpression(yExpr ?? [ValueType.CONSTANT, 1], itemScale[1], 0),
    // Animated Z historically uses the item's initial X scale.
    z: mapLegacyScalarExpression(zExpr ?? [ValueType.CONSTANT, 1], itemScale[0], 0),
  };
}

/** Convert legacy <= 3.8 relative or angular-velocity rotationOverLifetime to absolute Euler curves. */
export function migrateLegacyRotationOverLifetime(
  raw: Record<string, unknown>,
  eulerHint: readonly [number, number, number],
  duration = 0,
): Record<string, unknown> {
  const separate = raw['separateAxes'] === true;
  const asRotation = raw['asRotation'] === true;
  const result: Record<string, unknown> = {
    separateAxes: true,
    asRotation: true,
  };

  for (const [index, axis] of AXES.entries()) {
    const rawCurve = axis === 'z' || separate ? raw[axis] : undefined;
    const baseCurve = asRotation
      ? (rawCurve ?? 0)
      : bakeLegacyAngularVelocity(rawCurve ?? 0, duration);

    result[axis] = mapLegacyScalarExpression(baseCurve, 1, eulerHint[index]);
  }

  return result;
}

function isZeroScalarExpression(expr: unknown): boolean {
  if (expr == null) {
    return true;
  }
  if (typeof expr === 'number') {
    return Math.abs(expr) <= 1e-12;
  }
  if (!Array.isArray(expr) || expr.length < 2) {
    return false;
  }
  if (expr[0] === ValueType.CONSTANT && typeof expr[1] === 'number') {
    return Math.abs(expr[1]) <= 1e-12;
  }

  return false;
}

function mapLegacyScalarExpression(expr: unknown, scale: number, offset: number): unknown {
  if (typeof expr === 'number') {
    return [ValueType.CONSTANT, expr * scale + offset];
  }
  if (!Array.isArray(expr) || expr.length < 2) {
    return [ValueType.CONSTANT, scale + offset];
  }
  if (expr[0] === ValueType.CONSTANT && typeof expr[1] === 'number') {
    return [ValueType.CONSTANT, expr[1] * scale + offset];
  }
  if (expr[0] === ValueType.LINE && Array.isArray(expr[1])) {
    const rawKeys = expr[1] as unknown[];

    return [
      ValueType.LINE,
      rawKeys.map((key): unknown => Array.isArray(key) && key.length >= 2
        ? [Number(key[0]), Number(key[1]) * scale + offset]
        : key),
    ];
  }
  if (expr[0] === ValueType.BEZIER_CURVE && Array.isArray(expr[1])) {
    const rawKeys = expr[1] as unknown[];

    return [
      ValueType.BEZIER_CURVE,
      rawKeys.map((key): BezierKeyframeValue => {
        if (!Array.isArray(key) || key.length < 2 || !Array.isArray(key[1])) {
          return key as BezierKeyframeValue;
        }
        const keyType = key[0] as BezierKeyframeType;
        const coords = (key[1] as unknown[]).map(
          (coord, idx) => (idx % 2 === 1 ? Number(coord) * scale + offset : Number(coord)),
        );
        const rest = (key as unknown[]).slice(2);

        return [keyType, coords, ...rest] as BezierKeyframeValue;
      }),
    ];
  }

  return expr;
}

function translateLegacyPath(
  path: readonly unknown[],
  offset: readonly [number, number, number],
): unknown[] {
  const shift = (point: unknown): [number, number, number] => {
    const coords = Array.isArray(point) ? point : [0, 0, 0];

    return [
      roundNumber(readNumber(coords[0], 0) + offset[0], 4),
      roundNumber(readNumber(coords[1], 0) + offset[1], 4),
      readNumber(coords[2], 0) + offset[2],
    ];
  };

  if (path[0] === ValueType.BEZIER_CURVE_PATH && Array.isArray(path[1]) && path[1].length >= 2) {
    const payload = path[1] as unknown[];
    const points = Array.isArray(payload[1]) ? payload[1].map(shift) : [];
    const controls = Array.isArray(payload[2]) ? payload[2].map(shift) : [];

    return [ValueType.BEZIER_CURVE_PATH, [payload[0], points, controls]];
  }
  if (path[0] === ValueType.LINEAR_PATH && Array.isArray(path[1]) && path[1].length >= 2) {
    const payload = path[1] as unknown[];
    const points = Array.isArray(payload[1]) ? payload[1].map(shift) : [];

    return [ValueType.LINEAR_PATH, [payload[0], points]];
  }
  if (path[0] === ValueType.CONSTANT_VEC3) {
    return [ValueType.CONSTANT_VEC3, shift(path[1])];
  }

  return [ValueType.CONSTANT_VEC3, [offset[0], offset[1], offset[2]]];
}

function bakeLegacyAngularVelocity(expr: unknown, duration: number): unknown {
  if (duration <= 0) {
    return [ValueType.CONSTANT, 0];
  }
  const evaluator = createScalarCurveEvaluator(expr);
  const sample = (life: number): number => evaluator.integrate(life, duration);

  if (
    typeof expr === 'number' ||
    (Array.isArray(expr) && expr[0] === ValueType.CONSTANT) ||
    (Array.isArray(expr) && expr[0] === ValueType.BEZIER_CURVE && Array.isArray(expr[1]) && expr[1].length <= 1)
  ) {
    return [ValueType.LINE, [[0, 0], [1, sample(1)]]];
  }
  const knotSet = new Set<number>([0, 1]);

  for (const knot of evaluator.knots) {
    if (knot > 0 && knot < 1) {
      knotSet.add(knot);
    }
  }
  const times = Array.from(knotSet).sort((left, right) => left - right);
  const keys: BezierKeyframeValue[] = [[BezierKeyframeType.LINE, [0, 0]]];
  const subdivide = (start: number, end: number, startValue: number, endValue: number, depth: number): void => {
    let error = 0;

    for (let step = 1; step < 8; step++) {
      const ratio = step / 8;

      error = Math.max(
        error,
        Math.abs(sample(start + (end - start) * ratio) - (startValue + (endValue - startValue) * ratio)),
      );
    }
    if (error > 0.0025 && depth < 20 && keys.length < 16384) {
      const middle = (start + end) / 2;
      const middleValue = sample(middle);

      subdivide(start, middle, startValue, middleValue, depth + 1);
      subdivide(middle, end, middleValue, endValue, depth + 1);
    } else {
      keys.push([BezierKeyframeType.LINE, [end, endValue]]);
    }
  };

  for (let index = 1; index < times.length; index++) {
    subdivide(times[index - 1], times[index], sample(times[index - 1]), sample(times[index]), 0);
  }

  return [ValueType.BEZIER_CURVE, keys];
}

function bakeLegacyPositionPath(
  movement: Record<string, unknown>,
  basePosition: readonly [number, number, number],
  duration: number,
): unknown[] {
  if (duration <= 0) {
    return [ValueType.CONSTANT_VEC3, [basePosition[0], basePosition[1], basePosition[2]]];
  }
  const asMovement = movement['asMovement'] === true;
  const asOrbitalRotation = movement['asRotation'] === true;
  const hasLinear = movement['linearX'] != null || movement['linearY'] != null || movement['linearZ'] != null;
  const hasOrbital = movement['orbitalX'] != null || movement['orbitalY'] != null || movement['orbitalZ'] != null;
  const linear = {
    x: createScalarCurveEvaluator(movement['linearX'] ?? 0),
    y: createScalarCurveEvaluator(movement['linearY'] ?? 0),
    z: createScalarCurveEvaluator(movement['linearZ'] ?? 0),
  };
  const orbital = {
    x: createScalarCurveEvaluator(movement['orbitalX'] ?? 0),
    y: createScalarCurveEvaluator(movement['orbitalY'] ?? 0),
    z: createScalarCurveEvaluator(movement['orbitalZ'] ?? 0),
  };
  const rawOrbCenter = Array.isArray(movement['orbCenter']) ? movement['orbCenter'] : undefined;
  const orbCenter: [number, number, number] = [
    readNumber(rawOrbCenter?.[0], 0),
    readNumber(rawOrbCenter?.[1], 0),
    readNumber(rawOrbCenter?.[2], 0),
  ];
  const rawPath = Array.isArray(movement['path']) ? movement['path'] : undefined;
  const pathEvaluator = rawPath == null ? undefined : createLegacyVec3PathEvaluator(rawPath);
  const knotSet = new Set<number>([0, 1]);
  const addKnot = (time: number): void => {
    if (time > 0 && time < 1) {
      knotSet.add(time);
    }
  };

  for (const [group, isDirectValue] of [[linear, asMovement], [orbital, asOrbitalRotation]] as const) {
    for (const axis of AXES) {
      for (const knot of group[axis].knots) {
        addKnot(isDirectValue ? knot : knot / duration);
      }
      if (isDirectValue) {
        for (const jump of group[axis].holdJumpTimes) {
          addKnot(jump - Number.EPSILON);
        }
      }
    }
  }
  if (pathEvaluator != null) {
    for (const knot of pathEvaluator.knots) {
      addKnot(knot);
    }
  }

  const sampleOrbitalAngle = (axis: typeof AXES[number], life: number): number =>
    asOrbitalRotation ? orbital[axis].sample(life) : orbital[axis].integrate(life, duration);

  const sample = (life: number): [number, number, number] => {
    let x = basePosition[0];
    let y = basePosition[1];
    let z = basePosition[2];

    if (hasOrbital) {
      const rx = sampleOrbitalAngle('x', life) * DEG_TO_RAD;
      const ry = sampleOrbitalAngle('y', life) * DEG_TO_RAD;
      const rz = sampleOrbitalAngle('z', life) * DEG_TO_RAD;
      const rotated = rotatePointAroundCenter([x, y, z], orbCenter, [rx, ry, rz]);

      x = rotated[0];
      y = rotated[1];
      z = rotated[2];
    }
    if (hasLinear) {
      x += asMovement ? linear.x.sample(life) : linear.x.integrate(life, duration);
      y += asMovement ? linear.y.sample(life) : linear.y.integrate(life, duration);
      z += asMovement ? linear.z.sample(life) : linear.z.integrate(life, duration);
    }
    if (pathEvaluator != null) {
      const pathPoint = pathEvaluator.sample(life);

      x += pathPoint[0];
      y += pathPoint[1];
      z += pathPoint[2];
    }

    return [roundNumber(x, 4), roundNumber(y, 4), z];
  };

  const hasNonTrivialOrbit = hasOrbital && (
    basePosition[0] !== orbCenter[0] || basePosition[1] !== orbCenter[1] || basePosition[2] !== orbCenter[2]
  );
  const times = Array.from(knotSet).sort((left, right) => left - right);
  const keyTimes: number[] = [0];
  const points: [number, number, number][] = [sample(0)];
  const subdivide = (
    start: number,
    end: number,
    first: [number, number, number],
    last: [number, number, number],
    depth: number,
  ): void => {
    let error = 0;
    let turns = false;

    for (let step = 1; step <= 8; step++) {
      const ratio = step / 8;
      const life = start + (end - start) * ratio;
      const point = step === 8 ? last : sample(life);

      error = Math.max(
        error,
        Math.hypot(
          point[0] - (first[0] + (last[0] - first[0]) * ratio),
          point[1] - (first[1] + (last[1] - first[1]) * ratio),
          point[2] - (first[2] + (last[2] - first[2]) * ratio),
        ),
      );
      if (hasNonTrivialOrbit && !turns) {
        for (const axis of AXES) {
          if (Math.abs(sampleOrbitalAngle(axis, life) - sampleOrbitalAngle(axis, start)) > 45) {
            turns = true;

            break;
          }
        }
      }
    }
    if ((error > 0.001 || turns) && end - start > 1e-7 && depth < 20 && points.length < 16384) {
      const middle = (start + end) / 2;
      const middlePoint = sample(middle);

      subdivide(start, middle, first, middlePoint, depth + 1);
      subdivide(middle, end, middlePoint, last, depth + 1);
    } else {
      keyTimes.push(end);
      points.push(last);
    }
  };

  for (let index = 1; index < times.length; index++) {
    subdivide(times[index - 1], times[index], sample(times[index - 1]), sample(times[index]), 0);
  }
  if (points.every(point => point.every((value, axis) => Math.abs(value - points[0][axis]) <= 1e-8))) {
    return [ValueType.CONSTANT_VEC3, points[0]];
  }

  return [ValueType.LINEAR_PATH, [keyTimes.map(time => [time, time, 1, 1]), points]];
}

function createLegacyVec3PathEvaluator(path: readonly unknown[]): Vec3PathEvaluator {
  if (path[0] === ValueType.CONSTANT_VEC3 && Array.isArray(path[1])) {
    const constant = readVec3(path[1]);

    return { knots: [], sample: () => constant };
  }
  if (path[0] === ValueType.LINEAR_PATH && Array.isArray(path[1])) {
    return createLinearPathEvaluator(path[1] as unknown[]);
  }
  if (path[0] === ValueType.BEZIER_CURVE_PATH && Array.isArray(path[1])) {
    return createBezierCurvePathEvaluator(path[1] as unknown[]);
  }

  return { knots: [], sample: () => [0, 0, 0] };
}

function createLinearPathEvaluator(payload: readonly unknown[]): Vec3PathEvaluator {
  const rawKeys = Array.isArray(payload[0]) ? payload[0] : [];
  const rawValues = Array.isArray(payload[1]) ? payload[1] : [];
  const keys = rawKeys
    .filter((entry): entry is unknown[] => Array.isArray(entry) && entry.length >= 2)
    .map((entry): [number, number, number, number] => [
      readNumber(entry[0], 0),
      readNumber(entry[1], 0),
      readNumber(entry[2], 0),
      readNumber(entry[3], 0),
    ]);
  const values = rawValues.map(readVec3);

  if (keys.length === 0 || values.length === 0) {
    return { knots: [], sample: () => [0, 0, 0] };
  }
  const count = Math.min(keys.length, values.length);

  return {
    knots: keys.slice(0, count).map(key => key[0]),
    sample: (time: number): [number, number, number] => {
      if (count === 1 || time <= keys[0][0]) {
        return [...values[0]];
      }
      for (let index = 0; index < count - 1; index++) {
        const k0 = keys[index];
        const k1 = keys[index + 1];

        if (k0[0] <= time && time <= k1[0]) {
          const spanT = k1[0] - k0[0];

          if (Math.abs(spanT) <= 1e-10) {
            return [...values[index]];
          }
          const dis = k1[1] - k0[1];
          const dt = Math.abs(dis) <= 1e-12
            ? (time - k0[0]) / spanT
            : (evaluateHermiteCurve(time, k0, k1) - k0[1]) / dis;
          const v0 = values[index];
          const v1 = values[index + 1];

          return [
            v0[0] * (1 - dt) + v1[0] * dt,
            v0[1] * (1 - dt) + v1[1] * dt,
            v0[2] * (1 - dt) + v1[2] * dt,
          ];
        }
      }

      return [...values[count - 1]];
    },
  };
}

function evaluateHermiteCurve(
  time: number,
  k0: readonly [number, number, number, number],
  k1: readonly [number, number, number, number],
): number {
  const dt = k1[0] - k0[0];
  const m0 = k0[3] * dt;
  const m1 = k1[2] * dt;
  const t = (time - k0[0]) / dt;
  const t2 = t * t;
  const t3 = t2 * t;
  const a = 2 * t3 - 3 * t2 + 1;
  const b = t3 - 2 * t2 + t;
  const c = t3 - t2;
  const d = -2 * t3 + 3 * t2;

  return a * k0[1] + b * m0 + c * m1 + d * k1[1];
}

function createBezierCurvePathEvaluator(payload: readonly unknown[]): Vec3PathEvaluator {
  const rawKeyframes = Array.isArray(payload[0]) ? payload[0] as BezierKeyframeValue[] : [];
  const rawPoints = Array.isArray(payload[1]) ? payload[1] : [];
  const rawControls = Array.isArray(payload[2]) ? payload[2] : [];
  const points = rawPoints.map(readVec3);

  if (rawKeyframes.length === 0 || points.length === 0) {
    return { knots: [], sample: () => [0, 0, 0] };
  }
  if (rawKeyframes.length === 1 || points.length === 1) {
    const single = points[0];

    return { knots: [], sample: () => [...single] };
  }
  if (rawControls.length === 0) {
    return { knots: [], sample: () => [0, 0, 0] };
  }
  const controls = rawControls.map(readVec3);
  const segmentCount = Math.min(rawKeyframes.length - 1, points.length - 1, Math.floor(controls.length / 2));

  if (segmentCount <= 0) {
    return { knots: [], sample: () => [...points[0]] };
  }
  const easingSegments = buildScalarBezierSegments(rawKeyframes.slice(0, segmentCount + 1));
  const segments: BezierPathSegment[] = [];

  for (let index = 0; index < segmentCount; index++) {
    const leftKey = rawKeyframes[index];
    const rightKey = rawKeyframes[index + 1];
    const easingSegment = easingSegments[index];
    const [t0, v0] = getKeyframePoint(leftKey);
    const [t1, v1] = getKeyframePoint(rightKey);
    const startPoint = points[index];
    const endPoint = points[index + 1];
    const cp1 = controls[2 * index];
    const cp2 = controls[2 * index + 1];
    const arcTable = buildCubicBezierArcLengthTable(startPoint, endPoint, cp1, cp2);

    segments.push({
      timeStart: t0,
      timeEnd: t1,
      v0,
      v1,
      leftHold: isHoldOut(leftKey),
      rightHold: isHoldIn(rightKey),
      easingSegment,
      leftKey,
      rightKey,
      startPoint,
      endPoint,
      cumulativeLengths: arcTable.cumulativeLengths,
      sampledOffsets: arcTable.sampledOffsets,
      totalLength: arcTable.totalLength,
    });
  }

  return {
    knots: rawKeyframes.slice(0, segmentCount + 1).map(key => getKeyframePoint(key)[0]),
    sample: (time: number): [number, number, number] => {
      const t = roundNumber(time, 5);
      const first = segments[0];
      const last = segments[segments.length - 1];

      if (t <= first.timeStart) {
        return sampleBezierPathSegmentAtPercent(first, 0);
      }
      if (t >= last.timeEnd) {
        return sampleBezierPathSegmentAtPercent(last, 1);
      }
      for (const segment of segments) {
        if (t >= segment.timeStart && t < segment.timeEnd) {
          const perc = evaluateBezierPathSegmentPercent(segment, t);

          return sampleBezierPathSegmentAtPercent(segment, perc);
        }
      }

      return sampleBezierPathSegmentAtPercent(last, 1);
    },
  };
}

function evaluateBezierPathSegmentPercent(segment: BezierPathSegment, time: number): number {
  if (segment.leftHold) {
    return 0;
  }
  if (segment.rightHold) {
    return 1;
  }
  const valueInterval = segment.v1 - segment.v0;

  if (Math.abs(valueInterval) <= 1e-8 || Math.abs(segment.timeEnd - segment.timeStart) <= 1e-10) {
    return 0;
  }
  const value = sampleBezierSegments([segment.easingSegment], [segment.leftKey, segment.rightKey], time);

  return Math.max(0, Math.min(1, (value - segment.v0) / valueInterval));
}

function buildCubicBezierArcLengthTable(
  p1: readonly [number, number, number],
  p2: readonly [number, number, number],
  cp1: readonly [number, number, number],
  cp2: readonly [number, number, number],
): {
  sampledOffsets: [number, number, number][];
  cumulativeLengths: number[];
  totalLength: number;
} {
  const sampledOffsets: [number, number, number][] = [];
  const cumulativeLengths: number[] = [];
  let totalLength = 0;

  for (let index = 0; index < CURVE_SEGMENTS; index++) {
    const u = index / (CURVE_SEGMENTS - 1);
    const inv = 1 - u;
    const b1 = 3 * inv * inv * u;
    const b2 = 3 * inv * u * u;
    const b3 = u * u * u;
    const offset: [number, number, number] = [
      b1 * (cp1[0] - p1[0]) + b2 * (cp2[0] - p1[0]) + b3 * (p2[0] - p1[0]),
      b1 * (cp1[1] - p1[1]) + b2 * (cp2[1] - p1[1]) + b3 * (p2[1] - p1[1]),
      b1 * (cp1[2] - p1[2]) + b2 * (cp2[2] - p1[2]) + b3 * (p2[2] - p1[2]),
    ];

    if (index > 0) {
      const prev = sampledOffsets[index - 1];

      totalLength += Math.hypot(offset[0] - prev[0], offset[1] - prev[1], offset[2] - prev[2]);
    }
    sampledOffsets.push(offset);
    cumulativeLengths.push(totalLength);
  }

  return { sampledOffsets, cumulativeLengths, totalLength };
}

function sampleBezierPathSegmentAtPercent(segment: BezierPathSegment, percent: number): [number, number, number] {
  const { startPoint, endPoint, sampledOffsets, cumulativeLengths, totalLength } = segment;

  if (percent <= 0 || totalLength <= 1e-8) {
    return [...startPoint];
  }
  if (percent >= 1 - 1e-8) {
    return [...endPoint];
  }
  const targetLength = totalLength * percent;
  let low = 0;
  let high = cumulativeLengths.length - 1;

  while (low + 1 < high) {
    const mid = (low + high) >> 1;

    if (cumulativeLengths[mid] <= targetLength) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const len0 = cumulativeLengths[low];
  const len1 = cumulativeLengths[high];
  const span = len1 - len0;
  const frac = span <= 1e-10 ? 0 : (targetLength - len0) / span;
  const o0 = sampledOffsets[low];
  const o1 = sampledOffsets[high];

  return [
    startPoint[0] + o0[0] + (o1[0] - o0[0]) * frac,
    startPoint[1] + o0[1] + (o1[1] - o0[1]) * frac,
    startPoint[2] + o0[2] + (o1[2] - o0[2]) * frac,
  ];
}

function readVec3(value: unknown): [number, number, number] {
  if (!Array.isArray(value)) {
    return [0, 0, 0];
  }

  return [readNumber(value[0], 0), readNumber(value[1], 0), readNumber(value[2], 0)];
}

function createScalarCurveEvaluator(expr: unknown): ScalarCurveEvaluator {
  if (typeof expr === 'number') {
    return {
      knots: [],
      holdJumpTimes: [],
      sample: () => expr,
      integrate: (life, duration) => expr * life * duration,
    };
  }
  if (!Array.isArray(expr) || expr.length < 2) {
    return {
      knots: [],
      holdJumpTimes: [],
      sample: () => 0,
      integrate: () => 0,
    };
  }
  if (expr[0] === ValueType.CONSTANT && typeof expr[1] === 'number') {
    const constant = expr[1];

    return {
      knots: [],
      holdJumpTimes: [],
      sample: () => constant,
      integrate: (life, duration) => constant * life * duration,
    };
  }
  if (expr[0] === ValueType.LINE && Array.isArray(expr[1])) {
    const pairs = (expr[1] as unknown[])
      .filter((entry): entry is [number, number] => Array.isArray(entry) && entry.length >= 2)
      .map((entry): [number, number] => [Number(entry[0]), Number(entry[1])]);

    const sample = (time: number): number => samplePiecewiseLinear(pairs, time);

    return {
      knots: pairs.map(pair => pair[0]),
      holdJumpTimes: [],
      sample,
      integrate: (life, duration) => numericIntegrate(sample, life) * duration,
    };
  }
  if (expr[0] === ValueType.BEZIER_CURVE && Array.isArray(expr[1])) {
    const rawKeys = expr[1] as BezierKeyframeValue[];
    const segments = buildScalarBezierSegments(rawKeys);
    const knots = rawKeys.map(key => getKeyframePoint(key)[0]);
    const holdJumpTimes: number[] = [];

    for (let index = 1; index < rawKeys.length; index++) {
      if (rawKeys[index - 1]?.[0] === BezierKeyframeType.HOLD) {
        holdJumpTimes.push(getKeyframePoint(rawKeys[index])[0]);
      }
    }
    const sample = (time: number): number => sampleBezierSegments(segments, rawKeys, time);

    return {
      knots,
      holdJumpTimes,
      sample,
      integrate: (life, duration) => numericIntegrate(sample, life) * duration,
    };
  }

  return {
    knots: [],
    holdJumpTimes: [],
    sample: () => 0,
    integrate: () => 0,
  };
}

function buildScalarBezierSegments(keys: readonly BezierKeyframeValue[]): ScalarKeyframeSegment[] {
  const segments: ScalarKeyframeSegment[] = [];

  for (let index = 0; index + 1 < keys.length; index++) {
    const left = keys[index];
    const right = keys[index + 1];
    const [t0, v0] = getKeyframePoint(left);
    const [t1, v1] = getKeyframePoint(right);
    const leftHold = isHoldOut(left);
    const rightHold = isHoldIn(right);

    if (leftHold || rightHold) {
      const holdValue = leftHold ? v0 : v1;

      segments.push({
        t0, v0: holdValue, cx1: t0, cy1: holdValue, cx2: t1, cy2: holdValue, t1, v1: holdValue, hold: true,
      });
      continue;
    }
    const leftEase = isRightEase(left);
    const rightEase = isLeftEase(right);
    const leftData = left[1];
    const rightData = right[1];

    if (leftEase && rightEase) {
      segments.push({
        t0,
        v0,
        cx1: leftData[leftData.length - 2],
        cy1: leftData[leftData.length - 1],
        cx2: rightData[0],
        cy2: rightData[1],
        t1,
        v1,
        hold: false,
      });
    } else if (leftEase) {
      segments.push({
        t0,
        v0,
        cx1: leftData[leftData.length - 2],
        cy1: leftData[leftData.length - 1],
        cx2: t1 - (t1 - t0) / 10,
        cy2: v1,
        t1,
        v1,
        hold: false,
      });
    } else if (rightEase) {
      segments.push({
        t0,
        v0,
        cx1: t0 + (t1 - t0) / 10,
        cy1: v0,
        cx2: rightData[0],
        cy2: rightData[1],
        t1,
        v1,
        hold: false,
      });
    } else {
      segments.push({
        t0,
        v0,
        cx1: t0 + (t1 - t0) / 3,
        cy1: v0 + (v1 - v0) / 3,
        cx2: t0 + ((t1 - t0) * 2) / 3,
        cy2: v0 + ((v1 - v0) * 2) / 3,
        t1,
        v1,
        hold: false,
      });
    }
  }

  return segments;
}

function sampleBezierSegments(
  segments: readonly ScalarKeyframeSegment[],
  keys: readonly BezierKeyframeValue[],
  time: number,
): number {
  if (keys.length === 0) {
    return 0;
  }
  const first = getKeyframePoint(keys[0]);

  if (keys.length === 1 || time <= first[0]) {
    return first[1];
  }
  const last = getKeyframePoint(keys[keys.length - 1]);

  if (time >= last[0]) {
    return last[1];
  }
  for (const segment of segments) {
    if (time >= segment.t0 && time < segment.t1) {
      if (segment.hold || Math.abs(segment.t1 - segment.t0) <= 1e-10) {
        return segment.v0;
      }
      const x = (time - segment.t0) / (segment.t1 - segment.t0);
      const x1 = (segment.cx1 - segment.t0) / (segment.t1 - segment.t0);
      const x2 = (segment.cx2 - segment.t0) / (segment.t1 - segment.t0);
      const u = solveCubicParamForX(x, x1, x2);
      const inv = 1 - u;

      return (
        inv * inv * inv * segment.v0 +
        3 * inv * inv * u * segment.cy1 +
        3 * inv * u * u * segment.cy2 +
        u * u * u * segment.v1
      );
    }
  }

  return last[1];
}

function solveCubicParamForX(targetX: number, x1: number, x2: number): number {
  let low = 0;
  let high = 1;
  let u = targetX;

  for (let iteration = 0; iteration < 24; iteration++) {
    const inv = 1 - u;
    const currentX = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
    const diff = currentX - targetX;

    if (Math.abs(diff) <= 1e-9) {
      return u;
    }
    if (diff < 0) {
      low = u;
    } else {
      high = u;
    }
    const derivative = 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);

    if (Math.abs(derivative) > 1e-7) {
      const next = u - diff / derivative;

      u = next > low && next < high ? next : (low + high) / 2;
    } else {
      u = (low + high) / 2;
    }
  }

  return u;
}

function getKeyframePoint(keyframe: BezierKeyframeValue): [number, number] {
  const [type, data, markType] = keyframe;
  const index = type === BezierKeyframeType.EASE_IN || type === BezierKeyframeType.EASE ||
    (type === BezierKeyframeType.HOLD && markType === BezierKeyframeType.EASE_IN)
    ? 2
    : 0;

  return [readNumber(data[index], 0), readNumber(data[index + 1], 0)];
}

function isHoldOut(keyframe: BezierKeyframeValue): boolean {
  const [type, , subType] = keyframe;

  return type === BezierKeyframeType.HOLD && (
    subType === BezierKeyframeType.HOLD ||
    subType === BezierKeyframeType.LINE ||
    subType === BezierKeyframeType.EASE_IN
  );
}

function isHoldIn(keyframe: BezierKeyframeValue): boolean {
  const [type, , subType] = keyframe;

  return type === BezierKeyframeType.HOLD && (
    subType === BezierKeyframeType.HOLD ||
    subType === BezierKeyframeType.LINE_OUT ||
    subType === BezierKeyframeType.EASE_OUT
  );
}

function isLeftEase(keyframe: BezierKeyframeValue): boolean {
  const [type, , markType] = keyframe;
  const effective = type === BezierKeyframeType.HOLD ? markType : type;

  return effective != null &&
    [BezierKeyframeType.EASE_IN, BezierKeyframeType.EASE, BezierKeyframeType.AUTO].includes(effective);
}

function isRightEase(keyframe: BezierKeyframeValue): boolean {
  const [type, , markType] = keyframe;
  const effective = type === BezierKeyframeType.HOLD ? markType : type;

  return effective != null &&
    [BezierKeyframeType.EASE_OUT, BezierKeyframeType.EASE, BezierKeyframeType.AUTO].includes(effective);
}

function samplePiecewiseLinear(pairs: readonly [number, number][], time: number): number {
  if (pairs.length === 0) {
    return 0;
  }
  if (time <= pairs[0][0]) {
    return pairs[0][1];
  }
  const last = pairs[pairs.length - 1];

  if (time >= last[0]) {
    return last[1];
  }
  for (let index = 0; index + 1 < pairs.length; index++) {
    const [t0, v0] = pairs[index];
    const [t1, v1] = pairs[index + 1];

    if (time >= t0 && time <= t1) {
      const span = t1 - t0;

      return span <= 1e-10 ? v0 : v0 + ((time - t0) / span) * (v1 - v0);
    }
  }

  return last[1];
}

function numericIntegrate(sample: (time: number) => number, endTime: number): number {
  if (endTime <= 0) {
    return 0;
  }
  const steps = Math.max(16, Math.ceil(endTime * 64));
  const dt = endTime / steps;
  let sum = 0.5 * (sample(0) + sample(endTime));

  for (let index = 1; index < steps; index++) {
    sum += sample(index * dt);
  }

  return sum * dt;
}

function rotatePointAroundCenter(
  point: readonly [number, number, number],
  center: readonly [number, number, number],
  radians: readonly [number, number, number],
): [number, number, number] {
  // Left-handed clockwise rotation matching Galacean Effects Transform ZYX Euler convention.
  let x = point[0] - center[0];
  let y = point[1] - center[1];
  let z = point[2] - center[2];
  const [rx, ry, rz] = radians;

  if (rx !== 0) {
    const c = Math.cos(-rx);
    const s = Math.sin(-rx);
    const ny = y * c - z * s;

    z = y * s + z * c;
    y = ny;
  }
  if (ry !== 0) {
    const c = Math.cos(-ry);
    const s = Math.sin(-ry);
    const nx = x * c + z * s;

    z = -x * s + z * c;
    x = nx;
  }
  if (rz !== 0) {
    const c = Math.cos(-rz);
    const s = Math.sin(-rz);
    const nx = x * c - y * s;

    y = x * s + y * c;
    x = nx;
  }

  return [x + center[0], y + center[1], z + center[2]];
}

function quatToEulerDegrees(qx: number, qy: number, qz: number, qw: number): [number, number, number] {
  // Conjugate quaternion per Transform.getRotation in @galacean/effects.
  const x = -qx;
  const y = -qy;
  const z = -qz;
  const w = qw;
  const sinrCosp = 2 * (w * x + y * z);
  const cosrCosp = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinrCosp, cosrCosp);
  const sinp = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
  const pitch = Math.asin(sinp);
  const sinyCosp = 2 * (w * z + x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(sinyCosp, cosyCosp);

  return [roll * RAD_TO_DEG, pitch * RAD_TO_DEG, yaw * RAD_TO_DEG];
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
