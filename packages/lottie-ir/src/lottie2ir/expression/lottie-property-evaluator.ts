import type { IRBezierHandle } from '@galacean/animation-ir';
import { solveCubicBezierY } from '../../common/bezier-math';
import {
  asRecord, isFiniteNumber, isKeyframedProperty, toFiniteNumberArray, toFirstNumber,
} from '../parser/parse-lottie-property';
import { parseLottieAxisBezierHandle } from '../parser/parse-lottie-multi-axis-keyframes';
import type { ExprValue } from './evaluate-expression-ast';

export type LottiePropertyKind = 'scalar' | 'vector';

interface SpatialLut {
  points: number[][];
  cumLengths: number[];
  totalLength: number;
}

interface ParsedRawKeyframe {
  t: number;
  start: number[];
  end?: number[];
  hold: boolean;
  outHandles: Array<IRBezierHandle | undefined>;
  inHandles: Array<IRBezierHandle | undefined>;
  to?: number[];
  ti?: number[];
  isNonCollinearSpatial?: boolean;
  spatialLut?: SpatialLut | null;
}

const SPATIAL_SUBDIVISIONS = 150;
const VELOCITY_DELTA_SEC = -0.001;
const SPEED_DELTA_SEC = -0.01;

function cloneNumericValue(value: number | number[]): number | number[] {
  return Array.isArray(value) ? value.slice() : value;
}

function readRawVector(value: unknown): number[] | undefined {
  if (isFiniteNumber(value)) {
    return [value];
  }

  return toFiniteNumberArray(value);
}

function isNonCollinearSpatial(
  start: readonly number[],
  end: readonly number[],
  to: readonly number[] | undefined,
  ti: readonly number[] | undefined,
): boolean {
  if (to == null && ti == null) {
    return false;
  }
  const dims = Math.max(start.length, end.length);
  const dx = (end[0] ?? 0) - (start[0] ?? 0);
  const dy = (end[1] ?? 0) - (start[1] ?? 0);
  const dz = dims >= 3 ? (end[2] ?? 0) - (start[2] ?? 0) : 0;
  const segLen = Math.hypot(dx, dy, dz);

  const checkTangent = (tan: readonly number[] | undefined): boolean => {
    if (tan == null) {
      return false;
    }
    const tx = tan[0] ?? 0;
    const ty = tan[1] ?? 0;
    const tz = dims >= 3 ? (tan[2] ?? 0) : 0;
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

  return checkTangent(to) || checkTangent(ti);
}

function buildSpatialLut(
  start: readonly number[],
  end: readonly number[],
  to: readonly number[] | undefined,
  ti: readonly number[] | undefined,
): SpatialLut {
  const dims = Math.max(start.length, end.length);
  const p0: number[] = [];
  const p1: number[] = [];
  const p2: number[] = [];
  const p3: number[] = [];

  for (let d = 0; d < dims; d++) {
    const s = start[d] ?? 0;
    const e = end[d] ?? 0;

    p0.push(s);
    p1.push(s + (to?.[d] ?? 0));
    p2.push(e + (ti?.[d] ?? 0));
    p3.push(e);
  }

  const points: number[][] = [];
  const cumLengths: number[] = [0];
  let totalLength = 0;

  for (let step = 0; step <= SPATIAL_SUBDIVISIONS; step++) {
    const u = step / SPATIAL_SUBDIVISIONS;
    const inv = 1 - u;
    const inv2 = inv * inv;
    const inv3 = inv2 * inv;
    const u2 = u * u;
    const u3 = u2 * u;
    const pt: number[] = [];

    for (let d = 0; d < dims; d++) {
      pt.push(inv3 * p0[d] + 3 * inv2 * u * p1[d] + 3 * inv * u2 * p2[d] + u3 * p3[d]);
    }
    if (step > 0) {
      const prev = points[step - 1];
      let distSq = 0;

      for (let d = 0; d < dims; d++) {
        const delta = pt[d] - prev[d];

        distSq += delta * delta;
      }
      totalLength += Math.sqrt(distSq);
      cumLengths.push(totalLength);
    }
    points.push(pt);
  }

  return { points, cumLengths, totalLength };
}

function sampleSpatialLut(lut: SpatialLut, progress: number): number[] {
  if (progress <= 0 || lut.totalLength <= 1e-9) {
    return lut.points[0].slice();
  }
  if (progress >= 1) {
    return lut.points[lut.points.length - 1].slice();
  }

  const targetDist = progress * lut.totalLength;
  let low = 0;
  let high = lut.cumLengths.length - 1;

  while (low + 1 < high) {
    const mid = (low + high) >>> 1;

    if (lut.cumLengths[mid] <= targetDist) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const d0 = lut.cumLengths[low];
  const d1 = lut.cumLengths[high];
  const span = d1 - d0;
  const frac = span > 1e-9 ? (targetDist - d0) / span : 0;
  const pt0 = lut.points[low];
  const pt1 = lut.points[high];

  return pt0.map((val, d) => val + (pt1[d] - val) * frac);
}

function hashWiggleNode(seed: number, axis: number, index: number): number {
  let h = (Math.imul(seed | 0, 374761393) + Math.imul(axis | 0, 668265263) + Math.imul(index | 0, 2147483647)) | 0;

  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);

  return ((h >>> 0) / 4294967296) * 2 - 1;
}

function smoothNoise1D(seed: number, axis: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const v0 = hashWiggleNode(seed, axis, i);
  const v1 = hashWiggleNode(seed, axis, i + 1);

  return v0 + (v1 - v0) * u;
}

/**
 * Evaluates raw (pre-expression) Lottie static or keyframed properties and implements
 * standard AE / lottie-web property methods (`valueAtTime`, `velocityAtTime`, `key`, `nearestKey`,
 * `loopOut`, `loopIn`, `smooth`, `wiggle`).
 */
export class LottieRawPropertyEvaluator {
  public readonly kind: LottiePropertyKind;
  public readonly dimensions: number;
  public readonly frameRate: number;
  public readonly isAnimated: boolean;
  private readonly staticValue: number | number[];
  private readonly keyframes: ParsedRawKeyframe[];

  constructor(
    rawProperty: Record<string, unknown>,
    frameRate: number,
    hintKind?: LottiePropertyKind,
  ) {
    this.frameRate = frameRate > 0 ? frameRate : 30;
    this.isAnimated = isKeyframedProperty(rawProperty);
    this.keyframes = [];

    if (this.isAnimated && Array.isArray(rawProperty['k'])) {
      let prevEnd: number[] | undefined;

      for (const entry of rawProperty['k']) {
        const rec = asRecord(entry);
        const t = rec?.['t'];

        if (!isFiniteNumber(t)) {
          continue;
        }
        let start = readRawVector(rec?.['s']);

        if (start == null) {
          if (prevEnd != null) {
            start = prevEnd.slice();
          } else {
            continue;
          }
        }
        const end = readRawVector(rec?.['e']);
        const rawOut = rec?.['o'];
        const rawIn = rec?.['i'];
        const dims = Math.max(start.length, end?.length ?? 0, 1);
        const outHandles: Array<IRBezierHandle | undefined> = [];
        const inHandles: Array<IRBezierHandle | undefined> = [];

        for (let d = 0; d < dims; d++) {
          outHandles.push(parseLottieAxisBezierHandle(rawOut, d));
          inHandles.push(parseLottieAxisBezierHandle(rawIn, d));
        }

        prevEnd = end ?? start;
        this.keyframes.push({
          t,
          start,
          ...(end != null && { end }),
          hold: rec?.['h'] === 1,
          outHandles,
          inHandles,
          ...(toFiniteNumberArray(rec?.['to']) != null && { to: toFiniteNumberArray(rec?.['to']) }),
          ...(toFiniteNumberArray(rec?.['ti']) != null && { ti: toFiniteNumberArray(rec?.['ti']) }),
        });
      }
    }

    const firstVec = this.keyframes[0]?.start;
    const rawK = rawProperty['k'];

    if (hintKind != null) {
      this.kind = hintKind;
    } else if (this.keyframes.length > 0) {
      this.kind = firstVec != null && firstVec.length <= 1 ? 'scalar' : 'vector';
    } else {
      this.kind = Array.isArray(rawK) && rawK.length > 1 ? 'vector' : 'scalar';
    }

    if (this.kind === 'scalar') {
      this.dimensions = 1;
      const fallback = this.keyframes[0]?.start[0] ?? toFirstNumber(rawK) ?? 0;

      this.staticValue = fallback;
    } else {
      const staticVec = firstVec ?? readRawVector(rawK) ?? [0, 0, 0];

      this.dimensions = staticVec.length;
      this.staticValue = staticVec.slice();
    }
  }

  public get numKeys(): number {
    return this.keyframes.length;
  }

  public getKeyframeFrames(): number[] {
    return this.keyframes.map(kf => kf.t);
  }

  public evaluateAtFrame(frame: number): number | number[] {
    if (this.keyframes.length === 0) {
      return cloneNumericValue(this.staticValue);
    }
    if (this.keyframes.length === 1 || frame <= this.keyframes[0].t) {
      return this.formatVector(this.keyframes[0].start);
    }
    const lastIdx = this.keyframes.length - 1;
    const lastKf = this.keyframes[lastIdx];

    if (frame >= lastKf.t) {
      return this.formatVector(lastKf.start);
    }

    let segIdx = 0;

    for (let i = 0; i < lastIdx; i++) {
      if (frame >= this.keyframes[i].t && frame < this.keyframes[i + 1].t) {
        segIdx = i;

        break;
      }
    }

    const cur = this.keyframes[segIdx];
    const next = this.keyframes[segIdx + 1];

    if (cur.hold) {
      return this.formatVector(cur.start);
    }

    const endVec = cur.end ?? next.start;
    const span = next.t - cur.t;

    if (span <= 1e-9) {
      return this.formatVector(cur.start);
    }

    const linearProgress = (frame - cur.t) / span;

    if (this.kind === 'vector') {
      if (cur.isNonCollinearSpatial === undefined) {
        cur.isNonCollinearSpatial = isNonCollinearSpatial(cur.start, endVec, cur.to, cur.ti);
      }
      if (cur.isNonCollinearSpatial) {
        if (cur.spatialLut === undefined) {
          cur.spatialLut = buildSpatialLut(cur.start, endVec, cur.to, cur.ti);
        }
        const outH = cur.outHandles[0];
        const inH = cur.inHandles[0];
        const eased = outH != null && inH != null
          ? solveCubicBezierY(outH.x, outH.y, inH.x, inH.y, linearProgress)
          : linearProgress;

        return sampleSpatialLut(cur.spatialLut!, eased);
      }
    }

    const dims = Math.max(cur.start.length, endVec.length);
    const out: number[] = [];

    for (let d = 0; d < dims; d++) {
      const outH = cur.outHandles[d] ?? cur.outHandles[0];
      const inH = cur.inHandles[d] ?? cur.inHandles[0];
      const eased = outH != null && inH != null
        ? solveCubicBezierY(outH.x, outH.y, inH.x, inH.y, linearProgress)
        : linearProgress;
      const s = cur.start[d] ?? 0;
      const e = endVec[d] ?? s;

      out.push(s + (e - s) * eased);
    }

    return this.formatVector(out);
  }

  public valueAtTime(timeSec: number): number | number[] {
    return this.evaluateAtFrame(timeSec * this.frameRate);
  }

  public velocityAtTime(timeSec: number): number | number[] {
    if (this.keyframes.length < 2) {
      return this.kind === 'scalar' ? 0 : new Array<number>(this.dimensions).fill(0);
    }
    const v1 = this.valueAtTime(timeSec);
    const v2 = this.valueAtTime(timeSec + VELOCITY_DELTA_SEC);

    if (typeof v1 === 'number' && typeof v2 === 'number') {
      return (v2 - v1) / VELOCITY_DELTA_SEC;
    }
    const arr1 = Array.isArray(v1) ? v1 : [v1];
    const arr2 = Array.isArray(v2) ? v2 : [v2];

    return arr1.map((val, idx) => ((arr2[idx] ?? 0) - val) / VELOCITY_DELTA_SEC);
  }

  public speedAtTime(timeSec: number): number {
    if (this.keyframes.length < 2) {
      return 0;
    }
    const v1 = this.valueAtTime(timeSec);
    const v2 = this.valueAtTime(timeSec + SPEED_DELTA_SEC);

    if (typeof v1 === 'number' && typeof v2 === 'number') {
      return Math.abs(v2 - v1) / Math.abs(SPEED_DELTA_SEC);
    }
    const arr1 = Array.isArray(v1) ? v1 : [v1];
    const arr2 = Array.isArray(v2) ? v2 : [v2];
    let distSq = 0;

    for (let i = 0; i < arr1.length; i++) {
      const diff = (arr2[i] ?? 0) - arr1[i];

      distSq += diff * diff;
    }

    return Math.sqrt(distSq) / Math.abs(SPEED_DELTA_SEC);
  }

  public nearestKey(timeSec: number): { index: number; time: number } {
    const len = this.keyframes.length;

    if (len === 0) {
      return { index: 0, time: 0 };
    }
    const frame = timeSec * this.frameRate;
    let index = -1;
    let keyFrame = 0;

    if (frame < this.keyframes[0].t) {
      index = 1;
      keyFrame = this.keyframes[0].t;
    } else {
      for (let i = 0; i < len - 1; i++) {
        if (frame === this.keyframes[i].t) {
          index = i + 1;
          keyFrame = this.keyframes[i].t;

          break;
        }
        if (frame > this.keyframes[i].t && frame < this.keyframes[i + 1].t) {
          if (frame - this.keyframes[i].t > this.keyframes[i + 1].t - frame) {
            index = i + 2;
            keyFrame = this.keyframes[i + 1].t;
          } else {
            index = i + 1;
            keyFrame = this.keyframes[i].t;
          }

          break;
        }
      }
      if (index === -1) {
        index = len;
        keyFrame = this.keyframes[len - 1].t;
      }
    }

    return { index, time: keyFrame / this.frameRate };
  }

  public key(oneBasedIndex: number): Record<string, ExprValue> {
    const idx = Math.floor(oneBasedIndex) - 1;

    if (this.keyframes.length === 0 || idx < 0 || idx >= this.keyframes.length) {
      throw new Error(`The property has no keyframe at index ${String(oneBasedIndex)}.`);
    }
    const kf = this.keyframes[idx];
    const formatted = this.formatVector(kf.start);
    const out: Record<string, ExprValue> = {
      index: idx + 1,
      time: kf.t / this.frameRate,
      value: formatted,
    };

    for (let i = 0; i < kf.start.length; i++) {
      out[String(i)] = kf.start[i];
    }

    return out;
  }

  public loopOut(
    rawType: string | undefined,
    rawDuration: number | undefined,
    isDuration: boolean,
    currentFrame: number,
    layerIp: number,
  ): number | number[] {
    if (this.keyframes.length < 2) {
      return this.evaluateAtFrame(currentFrame);
    }
    const type = (rawType ?? 'cycle').toLowerCase();
    const lastKeyFrame = this.keyframes[this.keyframes.length - 1].t;

    if (currentFrame <= lastKeyFrame) {
      return this.evaluateAtFrame(currentFrame);
    }

    let firstKeyFrame: number;
    let cycleDuration: number;

    if (!isDuration) {
      const count =
        rawDuration == null || rawDuration <= 0 || rawDuration > this.keyframes.length - 1
          ? this.keyframes.length - 1
          : Math.floor(rawDuration);

      firstKeyFrame = this.keyframes[this.keyframes.length - 1 - count].t;
      cycleDuration = lastKeyFrame - firstKeyFrame;
    } else {
      if (rawDuration == null || rawDuration === 0) {
        cycleDuration = Math.max(0, lastKeyFrame - layerIp);
      } else {
        cycleDuration = Math.abs(this.frameRate * rawDuration);
      }
      firstKeyFrame = lastKeyFrame - cycleDuration;
    }

    if (cycleDuration <= 1e-9) {
      return this.evaluateAtFrame(lastKeyFrame);
    }

    if (type === 'pingpong') {
      const elapsed = currentFrame - firstKeyFrame;
      const iterations = Math.floor(elapsed / cycleDuration);
      const rem = elapsed % cycleDuration;

      if (iterations % 2 !== 0) {
        return this.evaluateAtFrame(cycleDuration - rem + firstKeyFrame);
      }

      return this.evaluateAtFrame(rem + firstKeyFrame);
    }

    if (type === 'offset') {
      const initV = this.evaluateAtFrame(firstKeyFrame);
      const endV = this.evaluateAtFrame(lastKeyFrame);
      const elapsed = currentFrame - firstKeyFrame;
      const repeats = Math.floor(elapsed / cycleDuration);
      const current = this.evaluateAtFrame((elapsed % cycleDuration) + firstKeyFrame);

      if (typeof initV === 'number' && typeof endV === 'number' && typeof current === 'number') {
        return (endV - initV) * repeats + current;
      }
      const iArr = Array.isArray(initV) ? initV : [initV];
      const eArr = Array.isArray(endV) ? endV : [endV];
      const cArr = Array.isArray(current) ? current : [current];

      return cArr.map((val, i) => ((eArr[i] ?? 0) - (iArr[i] ?? 0)) * repeats + val);
    }

    if (type === 'continue') {
      const lastVal = this.evaluateAtFrame(lastKeyFrame);
      const epsFrame = 0.001;
      const prevVal = this.evaluateAtFrame(lastKeyFrame - epsFrame);
      const factor = (currentFrame - lastKeyFrame) / epsFrame;

      if (typeof lastVal === 'number' && typeof prevVal === 'number') {
        return lastVal + (lastVal - prevVal) * factor;
      }
      const lArr = Array.isArray(lastVal) ? lastVal : [lastVal];
      const pArr = Array.isArray(prevVal) ? prevVal : [prevVal];

      return lArr.map((val, i) => val + (val - (pArr[i] ?? 0)) * factor);
    }

    // Default: 'cycle'
    return this.evaluateAtFrame(((currentFrame - firstKeyFrame) % cycleDuration) + firstKeyFrame);
  }

  public loopIn(
    rawType: string | undefined,
    rawDuration: number | undefined,
    isDuration: boolean,
    currentFrame: number,
    layerOp: number,
  ): number | number[] {
    if (this.keyframes.length < 2) {
      return this.evaluateAtFrame(currentFrame);
    }
    const type = (rawType ?? 'cycle').toLowerCase();
    const firstKeyFrame = this.keyframes[0].t;

    if (currentFrame >= firstKeyFrame) {
      return this.evaluateAtFrame(currentFrame);
    }

    let lastKeyFrame: number;
    let cycleDuration: number;

    if (!isDuration) {
      const count =
        rawDuration == null || rawDuration <= 0 || rawDuration > this.keyframes.length - 1
          ? this.keyframes.length - 1
          : Math.floor(rawDuration);

      lastKeyFrame = this.keyframes[count].t;
      cycleDuration = lastKeyFrame - firstKeyFrame;
    } else {
      if (rawDuration == null || rawDuration === 0) {
        cycleDuration = Math.max(0, layerOp - firstKeyFrame);
      } else {
        cycleDuration = Math.abs(this.frameRate * rawDuration);
      }
      lastKeyFrame = firstKeyFrame + cycleDuration;
    }

    if (cycleDuration <= 1e-9) {
      return this.evaluateAtFrame(firstKeyFrame);
    }

    const delta = firstKeyFrame - currentFrame;

    if (type === 'pingpong') {
      const iterations = Math.floor(delta / cycleDuration);
      const rem = delta % cycleDuration;

      if (iterations % 2 === 0) {
        return this.evaluateAtFrame(rem + firstKeyFrame);
      }

      return this.evaluateAtFrame(cycleDuration - rem + firstKeyFrame);
    }

    if (type === 'offset') {
      const initV = this.evaluateAtFrame(firstKeyFrame);
      const endV = this.evaluateAtFrame(lastKeyFrame);
      const rem = delta % cycleDuration;
      const repeats = Math.floor(delta / cycleDuration) + 1;
      const current = this.evaluateAtFrame(cycleDuration - rem + firstKeyFrame);

      if (typeof initV === 'number' && typeof endV === 'number' && typeof current === 'number') {
        return current - (endV - initV) * repeats;
      }
      const iArr = Array.isArray(initV) ? initV : [initV];
      const eArr = Array.isArray(endV) ? endV : [endV];
      const cArr = Array.isArray(current) ? current : [current];

      return cArr.map((val, i) => val - ((eArr[i] ?? 0) - (iArr[i] ?? 0)) * repeats);
    }

    if (type === 'continue') {
      const firstVal = this.evaluateAtFrame(firstKeyFrame);
      const epsFrame = 0.001;
      const nextVal = this.evaluateAtFrame(firstKeyFrame + epsFrame);
      const factor = delta / epsFrame;

      if (typeof firstVal === 'number' && typeof nextVal === 'number') {
        return firstVal + (firstVal - nextVal) * factor;
      }
      const fArr = Array.isArray(firstVal) ? firstVal : [firstVal];
      const nArr = Array.isArray(nextVal) ? nextVal : [nextVal];

      return fArr.map((val, i) => val + (val - (nArr[i] ?? 0)) * factor);
    }

    // Default: 'cycle'
    const rem = delta % cycleDuration;

    return this.evaluateAtFrame(rem === 0 ? firstKeyFrame : cycleDuration - rem + firstKeyFrame);
  }

  public smooth(widthSec: number | undefined, sampleCount: number | undefined, currentFrame: number): number | number[] {
    if (this.keyframes.length < 2) {
      return this.evaluateAtFrame(currentFrame);
    }
    const halfWidth = ((widthSec ?? 0.4) > 0 ? (widthSec ?? 0.4) : 0.4) * 0.5;
    const samples = Math.min(64, Math.max(1, Math.floor(sampleCount ?? 5)));

    if (samples <= 1) {
      return this.evaluateAtFrame(currentFrame);
    }
    const centerTime = currentFrame / this.frameRate;
    const startTime = centerTime - halfWidth;
    const step = (2 * halfWidth) / (samples - 1);

    if (this.kind === 'scalar') {
      let acc = 0;

      for (let i = 0; i < samples; i++) {
        const v = this.valueAtTime(startTime + i * step);

        acc += typeof v === 'number' ? v : (v[0] ?? 0);
      }

      return acc / samples;
    }

    const acc = new Array<number>(this.dimensions).fill(0);

    for (let i = 0; i < samples; i++) {
      const v = this.valueAtTime(startTime + i * step);
      const arr = Array.isArray(v) ? v : [v];

      for (let d = 0; d < this.dimensions; d++) {
        acc[d] += arr[d] ?? 0;
      }
    }

    return acc.map(sum => sum / samples);
  }

  public wiggle(
    freq: number,
    amp: number,
    octaves: number,
    ampMult: number,
    timeSec: number,
    seedBase: number,
  ): number | number[] {
    const base = this.valueAtTime(timeSec);
    const clampedOctaves = Math.min(8, Math.max(1, Math.floor(octaves)));

    if (typeof base === 'number') {
      let offset = 0;
      let curAmp = amp;
      let curFreq = freq;

      for (let oct = 0; oct < clampedOctaves; oct++) {
        offset += smoothNoise1D(seedBase + oct * 97, 0, timeSec * curFreq) * curAmp;
        curAmp *= ampMult;
        curFreq *= 2;
      }

      return base + offset;
    }

    return base.map((val, axis) => {
      let offset = 0;
      let curAmp = amp;
      let curFreq = freq;

      for (let oct = 0; oct < clampedOctaves; oct++) {
        offset += smoothNoise1D(seedBase + oct * 97, axis + 1, timeSec * curFreq) * curAmp;
        curAmp *= ampMult;
        curFreq *= 2;
      }

      return val + offset;
    });
  }

  private formatVector(vec: readonly number[]): number | number[] {
    if (this.kind === 'scalar') {
      return vec[0] ?? 0;
    }

    return vec.slice();
  }
}
