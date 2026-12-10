import type {
  IRParticleCurveKeyframe, IRParticleScalarExpression, IRVec3,
} from '@galacean/animation-ir';
import { ValueType } from '@galacean/effects-specification';
import { normalizeZero } from './coordinate-mapping';
import { isRecord } from './json-normalization';
import { roundNumber } from './math';
import { isConstantParticleScalar, parseGEParticleScalarExpression } from './particle-expression';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function isFiniteNumberTuple(value: unknown, minLength: number): value is number[] {
  return Array.isArray(value) && value.length >= minLength &&
    value.slice(0, minLength).every(entry => typeof entry === 'number' && Number.isFinite(entry));
}

export function parseLegacyParticleNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseLegacyParticleBurstCount(value: unknown): number | undefined {
  const direct = parseLegacyParticleNumber(value);

  if (direct != null) {
    return direct;
  }
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value[0] === ValueType.CONSTANT
  ) {
    return parseLegacyParticleNumber(value[1]);
  }

  return undefined;
}

export function readGEVec3(value: unknown): [number, number, number] | undefined {
  if (
    Array.isArray(value) &&
    value.length >= 3 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) &&
    typeof value[2] === 'number' && Number.isFinite(value[2])
  ) {
    return [value[0], value[1], value[2]];
  }

  return undefined;
}

export function isNonZeroVec3(
  vec: readonly [number, number, number] | undefined,
  epsilon = 1e-6,
): vec is readonly [number, number, number] {
  return vec != null && (
    Math.abs(vec[0]) > epsilon ||
    Math.abs(vec[1]) > epsilon ||
    Math.abs(vec[2]) > epsilon
  );
}

export function convertGEVectorToIRPixels(vec: readonly [number, number, number], ratio: number): IRVec3 {
  return [
    normalizeZero(vec[0] / ratio),
    normalizeZero(-vec[1] / ratio),
    normalizeZero(-vec[2] / ratio),
  ];
}

export function convertIRVectorToGEWorld(
  vec: IRVec3,
  ratio: number,
  preservedVec?: unknown,
): [number, number, number] {
  if (
    Array.isArray(preservedVec) &&
    preservedVec.length >= 3 &&
    typeof preservedVec[0] === 'number' &&
    typeof preservedVec[1] === 'number' &&
    typeof preservedVec[2] === 'number' &&
    Math.abs(preservedVec[0] / ratio - vec[0]) <= 1e-9 * Math.max(1, Math.abs(vec[0])) &&
    Math.abs(-preservedVec[1] / ratio - vec[1]) <= 1e-9 * Math.max(1, Math.abs(vec[1])) &&
    Math.abs(-preservedVec[2] / ratio - vec[2]) <= 1e-9 * Math.max(1, Math.abs(vec[2]))
  ) {
    return [preservedVec[0], preservedVec[1], preservedVec[2]];
  }

  return [
    normalizeZero(roundNumber(vec[0] * ratio, 6)),
    normalizeZero(roundNumber(-vec[1] * ratio, 6)),
    normalizeZero(roundNumber(-vec[2] * ratio, 6)),
  ];
}

export function restoreScaledDimension(
  irPixels: number,
  ratio: number,
  preservedWorldValue: unknown,
  zeroFallback?: number,
): number {
  if (
    typeof preservedWorldValue === 'number' &&
    Number.isFinite(preservedWorldValue) &&
    Math.abs(preservedWorldValue / ratio - irPixels) <= 1e-9 * Math.max(1, Math.abs(irPixels))
  ) {
    return preservedWorldValue;
  }
  const scaled = roundNumber(irPixels * ratio, 6);

  return scaled === 0 && zeroFallback != null ? zeroFallback : normalizeZero(scaled);
}

export function restoreExactNumber(
  irValue: number,
  preservedValue: unknown,
  precision = 6,
): number {
  if (
    typeof preservedValue === 'number' &&
    Number.isFinite(preservedValue) &&
    Math.abs(preservedValue - irValue) <= 1e-9 * Math.max(1, Math.abs(irValue))
  ) {
    return preservedValue;
  }

  return normalizeZero(roundNumber(irValue, precision));
}

function countNonZeroAxes(x: number, y: number, z: number, epsilon = 1e-7): number {
  return (Math.abs(x) > epsilon ? 1 : 0) +
    (Math.abs(y) > epsilon ? 1 : 0) +
    (Math.abs(z) > epsilon ? 1 : 0);
}

/**
 * Convert GE particle internal Euler angles `(gx, gy, gz)` (evaluated in GE as `Rz(-gz) * Ry(-gy) * Rx(-gx)`,
 * which conjugates into IR basis `C = diag(1, -1, -1)` as `Rz(+gz) * Ry(+gy) * Rx(-gx)`) into exact IR
 * `Rx(rx) * Ry(ry) * Rz(rz)` Euler degrees.
 */
export function convertGEParticleEulerToIR(gx: number, gy: number, gz: number): IRVec3 {
  if (countNonZeroAxes(gx, gy, gz) <= 1) {
    return [normalizeZero(-gx), normalizeZero(gy), normalizeZero(gz)];
  }

  const ax = -gx * DEG_TO_RAD;
  const ay = gy * DEG_TO_RAD;
  const az = gz * DEG_TO_RAD;
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cz = Math.cos(az);
  const sz = Math.sin(az);

  // M = Rz(az) * Ry(ay) * Rx(ax)
  const m00 = cz * cy;
  const m01 = cz * sy * sx - sz * cx;
  const m02 = cz * sy * cx + sz * sx;
  const m11 = sz * sy * sx + cz * cx;
  const m12 = sz * sy * cx - cz * sx;
  const m21 = cy * sx;
  const m22 = cy * cx;

  // Decompose M = Rx(rx) * Ry(ry) * Rz(rz)
  const clampedSinY = Math.max(-1, Math.min(1, m02));
  const ry = Math.asin(clampedSinY) * RAD_TO_DEG;
  let rx: number;
  let rz: number;

  if (Math.abs(m02) < 1 - 1e-7) {
    rx = Math.atan2(-m12, m22) * RAD_TO_DEG;
    rz = Math.atan2(-m01, m00) * RAD_TO_DEG;
  } else {
    rx = Math.atan2(m21, m11) * RAD_TO_DEG;
    rz = 0;
  }

  return [
    normalizeZero(roundNumber(rx, 6)),
    normalizeZero(roundNumber(ry, 6)),
    normalizeZero(roundNumber(rz, 6)),
  ];
}

/**
 * Convert IR `Rx(rx) * Ry(ry) * Rz(rz)` Euler degrees into exact GE particle internal Euler angles
 * `(gx, gy, gz)` where `C * Rz(-gz) * Ry(-gy) * Rx(-gx) * C === Rx(rx) * Ry(ry) * Rz(rz)`.
 */
export function convertIRParticleEulerToGE(rx: number, ry: number, rz: number): [number, number, number] {
  if (countNonZeroAxes(rx, ry, rz) <= 1) {
    return [normalizeZero(-rx), normalizeZero(ry), normalizeZero(rz)];
  }

  const ax = rx * DEG_TO_RAD;
  const ay = ry * DEG_TO_RAD;
  const az = rz * DEG_TO_RAD;
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cz = Math.cos(az);
  const sz = Math.sin(az);

  // M = Rx(ax) * Ry(ay) * Rz(az)
  const m00 = cy * cz;
  const m01 = -cy * sz;
  const m10 = cx * sz + sx * sy * cz;
  const m11 = cx * cz - sx * sy * sz;
  const m20 = sx * sz - cx * sy * cz;
  const m21 = sx * cz + cx * sy * sz;
  const m22 = cx * cy;

  // Decompose M = Rz(gz) * Ry(gy) * Rx(-gx)
  const clampedSinY = Math.max(-1, Math.min(1, -m20));
  const gy = Math.asin(clampedSinY) * RAD_TO_DEG;
  let gx: number;
  let gz: number;

  if (Math.abs(m20) < 1 - 1e-7) {
    gx = -Math.atan2(m21, m22) * RAD_TO_DEG;
    gz = Math.atan2(m10, m00) * RAD_TO_DEG;
  } else {
    gx = 0;
    gz = Math.atan2(-m01, m11) * RAD_TO_DEG;
  }

  return [
    normalizeZero(roundNumber(gx, 6)),
    normalizeZero(roundNumber(gy, 6)),
    normalizeZero(roundNumber(gz, 6)),
  ];
}

function cubicBezier1D(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const inv = 1 - u;

  return inv * inv * inv * p0 + 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u * p3;
}

function evaluateBezierCurveSegmentAt(
  k0: IRParticleCurveKeyframe,
  k1: IRParticleCurveKeyframe,
  progress: number,
): number {
  const span = k1.progress - k0.progress;

  if (span <= 1e-9 || k0.hold === true) {
    return k0.value;
  }
  if (progress <= k0.progress) {
    return k0.value;
  }
  if (progress >= k1.progress) {
    return k1.value;
  }
  if (k0.outControl == null && k1.inControl == null) {
    const t = (progress - k0.progress) / span;

    return k0.value + (k1.value - k0.value) * t;
  }

  const c1x = k0.outControl?.progress ?? (k0.progress + span / 3);
  const c1y = k0.outControl?.value ?? k0.value;
  const c2x = k1.inControl?.progress ?? (k1.progress - span / 3);
  const c2y = k1.inControl?.value ?? k1.value;
  let lo = 0;
  let hi = 1;

  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) * 0.5;

    if (cubicBezier1D(k0.progress, c1x, c2x, k1.progress, mid) < progress) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return cubicBezier1D(k0.value, c1y, c2y, k1.value, (lo + hi) * 0.5);
}

function evaluateIRParticleCurveAt(
  keyframes: readonly IRParticleCurveKeyframe[],
  progress: number,
): number {
  if (keyframes.length === 0) {
    return 0;
  }
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];

  if (progress <= first.progress) {
    return first.value;
  }
  if (progress >= last.progress) {
    return last.value;
  }

  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];

    if (progress < k0.progress || progress >= k1.progress) {
      continue;
    }

    return evaluateBezierCurveSegmentAt(k0, k1, progress);
  }

  return last.value;
}

export function estimateMeanPositiveScalar(
  expression: IRParticleScalarExpression | undefined,
  fallback = 1,
): { value: number; isConstant: boolean } {
  if (expression == null) {
    return { value: fallback, isConstant: true };
  }
  if (expression.type === 'constant') {
    return {
      value: expression.value > 0 ? expression.value : fallback,
      isConstant: true,
    };
  }
  if (expression.type === 'randomBetweenConstants') {
    const mean = (expression.min + expression.max) * 0.5;

    return {
      value: mean > 0 ? mean : fallback,
      isConstant: Math.abs(expression.max - expression.min) <= 1e-6,
    };
  }

  const keyframes = expression.keyframes;

  if (keyframes.length === 0) {
    return { value: fallback, isConstant: true };
  }
  const firstVal = keyframes[0].value;
  const isConstant = keyframes.every(
    kf => Math.abs(kf.value - firstVal) <= 1e-6 &&
      (kf.outControl == null || Math.abs(kf.outControl.value - firstVal) <= 1e-6) &&
      (kf.inControl == null || Math.abs(kf.inControl.value - firstVal) <= 1e-6),
  );

  if (isConstant) {
    return { value: firstVal > 0 ? firstVal : fallback, isConstant: true };
  }

  const samples = 16;
  let area = 0;
  let prevY = evaluateIRParticleCurveAt(keyframes, 0);

  for (let step = 1; step <= samples; step++) {
    const nextY = evaluateIRParticleCurveAt(keyframes, step / samples);

    area += 0.5 * (prevY + nextY) / samples;
    prevY = nextY;
  }

  return {
    value: area > 0 ? area : fallback,
    isConstant: false,
  };
}

/**
 * Integrate IR angular velocity (`deg/s`) over particle `lifetimeSeconds` into a GE 2.11.0
 * cumulative angle curve (`deg` over normalized particle age `0..1`).
 */
export function convertIRAngularVelocityToGECumulativeAngle(
  expression: IRParticleScalarExpression,
  lifetimeSeconds: number,
  axisSign = 1,
): { geValue: unknown; approximatedRandom: boolean } {
  if (expression.type === 'constant') {
    const totalDeg = roundNumber(expression.value * axisSign * lifetimeSeconds, 4);

    return {
      geValue: Math.abs(totalDeg) <= 1e-6
        ? [ValueType.CONSTANT, 0]
        : [ValueType.LINE, [[0, 0], [1, normalizeZero(totalDeg)]]],
      approximatedRandom: false,
    };
  }
  if (expression.type === 'randomBetweenConstants') {
    const meanVel = (expression.min + expression.max) * 0.5;
    const totalDeg = roundNumber(meanVel * axisSign * lifetimeSeconds, 4);

    return {
      geValue: Math.abs(totalDeg) <= 1e-6
        ? [ValueType.CONSTANT, 0]
        : [ValueType.LINE, [[0, 0], [1, normalizeZero(totalDeg)]]],
      approximatedRandom: Math.abs(expression.max - expression.min) > 1e-6,
    };
  }

  const keyframes = expression.keyframes;

  if (keyframes.length === 0) {
    return { geValue: [ValueType.CONSTANT, 0], approximatedRandom: false };
  }

  const points: Array<[number, number]> = [[0, 0]];
  let cumulative = 0;
  const pushPoint = (t: number, angle: number): void => {
    const roundedT = roundNumber(t, 4);
    const roundedAngle = normalizeZero(roundNumber(angle, 4));
    const lastPoint = points[points.length - 1];

    if (lastPoint != null && Math.abs(lastPoint[0] - roundedT) <= 1e-6) {
      lastPoint[1] = roundedAngle;
    } else {
      points.push([roundedT, roundedAngle]);
    }
  };

  const first = keyframes[0];
  const firstT = Math.max(0, Math.min(1, first.progress));

  if (firstT > 1e-7) {
    cumulative += first.value * axisSign * firstT * lifetimeSeconds;
    pushPoint(firstT, cumulative);
  }

  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];
    const t0 = Math.max(0, Math.min(1, k0.progress));
    const t1 = Math.max(0, Math.min(1, k1.progress));
    const span = t1 - t0;

    if (span <= 1e-7) {
      continue;
    }
    if (k0.hold === true) {
      cumulative += k0.value * axisSign * span * lifetimeSeconds;
      pushPoint(t1, cumulative);

      continue;
    }
    const isConstantSegment =
      k0.outControl == null &&
      k1.inControl == null &&
      Math.abs(k1.value - k0.value) <= 1e-4;

    if (isConstantSegment) {
      const omega0 = evaluateBezierCurveSegmentAt(k0, k1, t0) * axisSign;
      const omega1 = evaluateBezierCurveSegmentAt(k0, k1, t1) * axisSign;

      cumulative += 0.5 * (omega0 + omega1) * span * lifetimeSeconds;
      pushPoint(t1, cumulative);

      continue;
    }

    const subSteps = 8;
    let prevT = t0;
    let prevOmega = evaluateBezierCurveSegmentAt(k0, k1, t0) * axisSign;

    for (let sub = 1; sub <= subSteps; sub++) {
      const nextT = t0 + (span * sub) / subSteps;
      const nextOmega = evaluateBezierCurveSegmentAt(k0, k1, nextT) * axisSign;

      cumulative += 0.5 * (prevOmega + nextOmega) * (nextT - prevT) * lifetimeSeconds;
      pushPoint(nextT, cumulative);
      prevT = nextT;
      prevOmega = nextOmega;
    }
  }

  const last = keyframes[keyframes.length - 1];
  const lastT = Math.max(0, Math.min(1, last.progress));

  if (1 - lastT > 1e-7) {
    cumulative += last.value * axisSign * (1 - lastT) * lifetimeSeconds;
    pushPoint(1, cumulative);
  }

  return {
    geValue: points.length >= 2 ? [ValueType.LINE, points] : [ValueType.CONSTANT, 0],
    approximatedRandom: false,
  };
}

/**
 * Differentiate a GE 2.11.0 cumulative rotation curve (`deg` over normalized particle age `0..1`,
 * evaluated in `effects-core@2.11.0` via `rotation += getValue(life)`) into IR angular velocity (`deg/s`).
 */
export function parseGECumulativeAngleToIRAngularVelocity(
  rawExpr: unknown,
  lifetimeSeconds: number,
  axisSign = 1,
): {
  expression?: IRParticleScalarExpression;
  approximatedStepOrCurve: boolean;
  invalid: boolean;
} {
  if (rawExpr == null) {
    return { expression: undefined, approximatedStepOrCurve: false, invalid: false };
  }
  const parsed = parseGEParticleScalarExpression(rawExpr);

  if (parsed == null) {
    return { expression: undefined, approximatedStepOrCurve: false, invalid: true };
  }
  if (isConstantParticleScalar(parsed, 0)) {
    return {
      expression: { type: 'constant', value: 0 },
      approximatedStepOrCurve: false,
      invalid: false,
    };
  }
  const safeLifetime = lifetimeSeconds > 1e-6 ? lifetimeSeconds : 1;

  // In effects-core@2.11.0, constant or RandomValue adds a static angle step at birth with 0 deg/s spin.
  if (parsed.type === 'constant' || parsed.type === 'randomBetweenConstants') {
    return {
      expression: { type: 'constant', value: 0 },
      approximatedStepOrCurve: true,
      invalid: false,
    };
  }

  const keyframes = parsed.keyframes;
  const startAngle = evaluateIRParticleCurveAt(keyframes, 0);
  const endAngle = evaluateIRParticleCurveAt(keyframes, 1);
  const totalDelta = endAngle - startAngle;
  const isSingleLinearRamp = keyframes.every(kf =>
    kf.hold !== true &&
    kf.outControl == null &&
    kf.inControl == null &&
    Math.abs((kf.value - startAngle) - totalDelta * kf.progress) <= 1e-3 * Math.max(1, Math.abs(totalDelta)),
  );

  if (isSingleLinearRamp) {
    return {
      expression: {
        type: 'constant',
        value: normalizeZero(roundNumber((totalDelta * axisSign) / safeLifetime, 6)),
      },
      approximatedStepOrCurve: Math.abs(startAngle) > 1e-3,
      invalid: false,
    };
  }

  const sampleCount = 8;
  const outKeyframes: IRParticleCurveKeyframe[] = [];

  for (let step = 0; step <= sampleCount; step++) {
    const t = step / sampleCount;
    const h = 1e-3;
    const t0 = Math.max(0, t - h);
    const t1 = Math.min(1, t + h);
    const dThetaDt = (evaluateIRParticleCurveAt(keyframes, t1) - evaluateIRParticleCurveAt(keyframes, t0)) / (t1 - t0);

    outKeyframes.push({
      progress: roundNumber(t, 4),
      value: normalizeZero(roundNumber((dThetaDt * axisSign) / safeLifetime, 4)),
    });
  }

  return {
    expression: { type: 'curve', keyframes: outKeyframes },
    approximatedStepOrCurve: true,
    invalid: false,
  };
}

export function areIRValuesClose(left: unknown, right: unknown, tolerance = 1e-5): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left === 'number' && typeof right === 'number') {
    return Math.abs(left - right) <= tolerance * Math.max(1, Math.abs(left), Math.abs(right));
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, idx) => areIRValuesClose(entry, right[idx], tolerance));
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }

  const leftKeys = Object.keys(left).filter(key => left[key] !== undefined).sort();
  const rightKeys = Object.keys(right).filter(key => right[key] !== undefined).sort();

  return leftKeys.length === rightKeys.length && leftKeys.every(
    (key, idx) => key === rightKeys[idx] && areIRValuesClose(left[key], right[key], tolerance),
  );
}
