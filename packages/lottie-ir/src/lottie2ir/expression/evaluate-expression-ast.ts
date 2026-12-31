import { solveCubicBezierY } from '../../common/bezier-math';
import type {
  ExpressionNode, ExpressionProgram, ExpressionStatement,
} from './parse-expression-ast';

export interface ExprCallable {
  readonly kind: 'callable';
  readonly call: (args: ExprValue[], thisArg?: ExprValue) => ExprValue;
  readonly getProperty?: (key: string) => ExprValue;
  readonly ownProps?: Record<string, ExprValue>;
}

export interface ExprPropertyHandle {
  readonly kind: 'property-handle';
  readonly rawValue: ExprValue;
  readonly getProperty?: (key: string) => ExprValue;
}

export type ExprValue =
  | number
  | string
  | boolean
  | null
  | undefined
  | ExprValue[]
  | { [key: string]: ExprValue }
  | ExprCallable
  | ExprPropertyHandle;

export class ExpressionBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionBudgetError';
  }
}

export class ExpressionUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionUnsupportedError';
  }
}

export function isExprCallable(value: ExprValue): value is ExprCallable {
  return value != null && typeof value === 'object' && !Array.isArray(value) && value['kind'] === 'callable';
}

export function isExprPropertyHandle(value: ExprValue): value is ExprPropertyHandle {
  return value != null && typeof value === 'object' && !Array.isArray(value) && value['kind'] === 'property-handle';
}

export function unwrapExprValue(value: ExprValue): ExprValue {
  let current = value;

  while (isExprPropertyHandle(current)) {
    current = current.rawValue;
  }

  return current;
}

export function makeExprCallable(
  call: (args: ExprValue[], thisArg?: ExprValue) => ExprValue,
  options?: {
    getProperty?: (key: string) => ExprValue;
    ownProps?: Record<string, ExprValue>;
  },
): ExprCallable {
  return {
    kind: 'callable',
    call,
    ...(options?.getProperty != null && { getProperty: options.getProperty }),
    ...(options?.ownProps != null && { ownProps: options.ownProps }),
  };
}

export function makeExprPropertyHandle(
  rawValue: ExprValue,
  getProperty?: (key: string) => ExprValue,
): ExprPropertyHandle {
  return {
    kind: 'property-handle',
    rawValue,
    ...(getProperty != null && { getProperty }),
  };
}

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const MAX_STEPS_DEFAULT = 25_000;
const MAX_CALL_DEPTH_DEFAULT = 48;
const MAX_ARRAY_LENGTH = 4096;
const DEG_TO_RAD = Math.PI / 180;

class Scope {
  private readonly bindings = new Map<string, ExprValue>();
  public readonly parent: Scope | undefined;
  public readonly isFunctionScope: boolean;

  constructor(parent: Scope | undefined, isFunctionScope: boolean) {
    this.parent = parent;
    this.isFunctionScope = isFunctionScope;
  }

  public declareLocal(name: string, value: ExprValue): void {
    this.bindings.set(name, value);
  }

  public declareVar(name: string, value: ExprValue): void {
    if (!this.isFunctionScope && this.parent != null) {
      this.parent.declareVar(name, value);

      return;
    }
    if (!this.bindings.has(name) || value !== undefined) {
      this.bindings.set(name, value);
    }
  }

  public hasOwn(name: string): boolean {
    return this.bindings.has(name);
  }

  public has(name: string): boolean {
    if (this.bindings.has(name)) {
      return true;
    }

    return this.parent != null ? this.parent.has(name) : false;
  }

  public get(name: string): ExprValue {
    if (this.bindings.has(name)) {
      return this.bindings.get(name);
    }

    return this.parent != null ? this.parent.get(name) : undefined;
  }

  public set(name: string, value: ExprValue): void {
    if (this.bindings.has(name)) {
      this.bindings.set(name, value);

      return;
    }
    if (this.parent != null && this.parent.has(name)) {
      this.parent.set(name, value);

      return;
    }
    this.declareVar(name, value);
  }
}

type ControlSignal =
  | { kind: 'normal'; value: ExprValue }
  | { kind: 'return'; value: ExprValue }
  | { kind: 'break' }
  | { kind: 'continue' };

function isPlainExprObject(value: ExprValue): value is { [key: string]: ExprValue } {
  return (
    value != null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !isExprCallable(value) &&
    !isExprPropertyHandle(value)
  );
}

function isNumericArray(value: ExprValue): value is number[] {
  return Array.isArray(value);
}

function isScalarNumerable(value: ExprValue): boolean {
  return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string';
}

function toExprNumber(value: ExprValue): number {
  const unwrapped = unwrapExprValue(value);

  if (typeof unwrapped === 'number') {
    return unwrapped;
  }
  if (typeof unwrapped === 'boolean') {
    return unwrapped ? 1 : 0;
  }
  if (typeof unwrapped === 'string') {
    return Number(unwrapped);
  }
  if (unwrapped === null) {
    return 0;
  }
  if (Array.isArray(unwrapped) && unwrapped.length === 1) {
    return toExprNumber(unwrapped[0]);
  }

  return Number.NaN;
}

function toExprString(value: ExprValue): string {
  const unwrapped = unwrapExprValue(value);

  if (typeof unwrapped === 'string') {
    return unwrapped;
  }
  if (typeof unwrapped === 'number' || typeof unwrapped === 'boolean') {
    return String(unwrapped);
  }
  if (unwrapped === null) {
    return 'null';
  }
  if (unwrapped === undefined) {
    return 'undefined';
  }
  if (Array.isArray(unwrapped)) {
    return unwrapped.map(item => toExprString(item)).join(',');
  }

  return '[object Object]';
}

function toExprBoolean(value: ExprValue): boolean {
  const unwrapped = unwrapExprValue(value);

  if (typeof unwrapped === 'boolean') {
    return unwrapped;
  }
  if (typeof unwrapped === 'number') {
    return unwrapped !== 0 && !Number.isNaN(unwrapped);
  }
  if (typeof unwrapped === 'string') {
    return unwrapped.length > 0;
  }

  return unwrapped != null;
}

function exprLooseEquals(left: ExprValue, right: ExprValue): boolean {
  const a = unwrapExprValue(left);
  const b = unwrapExprValue(right);

  if (a === b) {
    return true;
  }
  if (a == null && b == null) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'string') {
    return a === Number(b);
  }
  if (typeof a === 'string' && typeof b === 'number') {
    return Number(a) === b;
  }
  if (typeof a === 'boolean') {
    return exprLooseEquals(a ? 1 : 0, b);
  }
  if (typeof b === 'boolean') {
    return exprLooseEquals(a, b ? 1 : 0);
  }

  return false;
}

export function bmSum(rawA: ExprValue, rawB: ExprValue): ExprValue {
  const a = unwrapExprValue(rawA);
  const b = unwrapExprValue(rawB);

  if ((isScalarNumerable(a) && isScalarNumerable(b)) || typeof a === 'string' || typeof b === 'string') {
    if (typeof a === 'string' || typeof b === 'string') {
      return toExprString(a) + toExprString(b);
    }

    return toExprNumber(a) + toExprNumber(b);
  }
  if (isNumericArray(a) && isScalarNumerable(b)) {
    const out = a.slice();

    out[0] = toExprNumber(out[0]) + toExprNumber(b);

    return out;
  }
  if (isScalarNumerable(a) && isNumericArray(b)) {
    const out = b.slice();

    out[0] = toExprNumber(a) + toExprNumber(out[0]);

    return out;
  }
  if (isNumericArray(a) && isNumericArray(b)) {
    const len = Math.max(a.length, b.length);
    const out: ExprValue[] = [];

    for (let i = 0; i < len; i++) {
      const av = a[i];
      const bv = b[i];

      if (typeof av === 'number' && typeof bv === 'number') {
        out.push(av + bv);
      } else {
        out.push(bv === undefined ? av : av ?? bv);
      }
    }

    return out;
  }

  return 0;
}

export function bmSub(rawA: ExprValue, rawB: ExprValue): ExprValue {
  const a = unwrapExprValue(rawA);
  const b = unwrapExprValue(rawB);

  if (isScalarNumerable(a) && isScalarNumerable(b)) {
    const na = typeof a === 'string' ? parseInt(a, 10) : toExprNumber(a);
    const nb = typeof b === 'string' ? parseInt(b, 10) : toExprNumber(b);

    return na - nb;
  }
  if (isNumericArray(a) && isScalarNumerable(b)) {
    const out = a.slice();

    out[0] = toExprNumber(out[0]) - toExprNumber(b);

    return out;
  }
  if (isScalarNumerable(a) && isNumericArray(b)) {
    const out = b.slice();

    out[0] = toExprNumber(a) - toExprNumber(out[0]);

    return out;
  }
  if (isNumericArray(a) && isNumericArray(b)) {
    const len = Math.max(a.length, b.length);
    const out: ExprValue[] = [];

    for (let i = 0; i < len; i++) {
      const av = a[i];
      const bv = b[i];

      if (typeof av === 'number' && typeof bv === 'number') {
        out.push(av - bv);
      } else {
        out.push(bv === undefined ? av : av ?? bv);
      }
    }

    return out;
  }

  return 0;
}

export function bmMul(rawA: ExprValue, rawB: ExprValue): ExprValue {
  const a = unwrapExprValue(rawA);
  const b = unwrapExprValue(rawB);

  if (isScalarNumerable(a) && isScalarNumerable(b)) {
    return toExprNumber(a) * toExprNumber(b);
  }
  if (isNumericArray(a) && isScalarNumerable(b)) {
    const factor = toExprNumber(b);

    return a.map(item => toExprNumber(item) * factor);
  }
  if (isScalarNumerable(a) && isNumericArray(b)) {
    const factor = toExprNumber(a);

    return b.map(item => factor * toExprNumber(item));
  }

  return 0;
}

export function bmDiv(rawA: ExprValue, rawB: ExprValue): ExprValue {
  const a = unwrapExprValue(rawA);
  const b = unwrapExprValue(rawB);

  if (isScalarNumerable(a) && isScalarNumerable(b)) {
    return toExprNumber(a) / toExprNumber(b);
  }
  if (isNumericArray(a) && isScalarNumerable(b)) {
    const divisor = toExprNumber(b);

    return a.map(item => toExprNumber(item) / divisor);
  }
  if (isScalarNumerable(a) && isNumericArray(b)) {
    const dividend = toExprNumber(a);

    return b.map(item => dividend / toExprNumber(item));
  }

  return 0;
}

export function bmMod(rawA: ExprValue, rawB: ExprValue): number {
  const a = unwrapExprValue(rawA);
  const b = unwrapExprValue(rawB);
  const na = typeof a === 'string' ? parseInt(a, 10) : toExprNumber(a);
  const nb = typeof b === 'string' ? parseInt(b, 10) : toExprNumber(b);

  return na % nb;
}

export function bmNeg(rawA: ExprValue): ExprValue {
  const a = unwrapExprValue(rawA);

  if (typeof a === 'number' || typeof a === 'boolean') {
    return -toExprNumber(a);
  }
  if (Array.isArray(a)) {
    return a.map(item => -toExprNumber(item));
  }

  return -toExprNumber(a);
}

/** Mulberry32 deterministic PRNG so `random()` / `seedRandom()` bake reproducibly. */
export class DeterministicPrng {
  private state: number;

  constructor(seed = 1) {
    this.state = seed >>> 0;
  }

  public reseed(seed: number): void {
    this.state = (Math.floor(seed * 2654435761) ^ 0x9e3779b9) >>> 0;
  }

  public next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

function clampValue(rawVal: ExprValue, rawMin: ExprValue, rawMax: ExprValue): ExprValue {
  const val = unwrapExprValue(rawVal);
  const minVal = unwrapExprValue(rawMin);
  const maxVal = unwrapExprValue(rawMax);

  if (Array.isArray(val)) {
    return val.map((item, idx) => {
      const lo = Array.isArray(minVal) ? toExprNumber(minVal[idx] ?? minVal[0]) : toExprNumber(minVal);
      const hi = Array.isArray(maxVal) ? toExprNumber(maxVal[idx] ?? maxVal[0]) : toExprNumber(maxVal);
      const a = Math.min(lo, hi);
      const b = Math.max(lo, hi);

      return Math.min(Math.max(toExprNumber(item), a), b);
    });
  }
  let lo = toExprNumber(minVal);
  let hi = toExprNumber(maxVal);

  if (lo > hi) {
    const tmp = hi;

    hi = lo;
    lo = tmp;
  }

  return Math.min(Math.max(toExprNumber(val), lo), hi);
}

function interpolateWithEase(
  easeFn: (u: number) => number,
  args: ExprValue[],
): ExprValue {
  const rawT = toExprNumber(args[0]);
  let tMin: number;
  let tMax: number;
  let val1: ExprValue;
  let val2: ExprValue;

  if (args.length <= 3 || args[3] === undefined || args[4] === undefined) {
    tMin = 0;
    tMax = 1;
    val1 = unwrapExprValue(args[1]);
    val2 = unwrapExprValue(args[2]);
  } else {
    tMin = toExprNumber(args[1]);
    tMax = toExprNumber(args[2]);
    val1 = unwrapExprValue(args[3]);
    val2 = unwrapExprValue(args[4]);
  }

  if (tMax < tMin) {
    const tmp = tMax;

    tMax = tMin;
    tMin = tmp;
  }
  const progress = tMax === tMin ? 0 : Math.min(1, Math.max(0, (rawT - tMin) / (tMax - tMin)));
  const mult = easeFn(progress);

  if (Array.isArray(val1) && Array.isArray(val2)) {
    const len = Math.min(val1.length, val2.length);
    const out: number[] = [];

    for (let i = 0; i < len; i++) {
      const a = toExprNumber(val1[i]);
      const b = toExprNumber(val2[i]);

      out.push(a + (b - a) * mult);
    }

    return out;
  }

  const a = toExprNumber(val1);
  const b = toExprNumber(val2);

  return a + (b - a) * mult;
}

function exprLength(rawA: ExprValue, rawB?: ExprValue): number {
  const a = unwrapExprValue(rawA);
  const b = rawB !== undefined ? unwrapExprValue(rawB) : undefined;

  if (typeof a === 'number') {
    const nb = b !== undefined ? toExprNumber(b) : 0;

    return Math.abs(a - nb);
  }
  if (Array.isArray(a)) {
    const arrB = Array.isArray(b) ? b : undefined;
    const len = arrB != null ? Math.min(a.length, arrB.length) : a.length;
    let sumSq = 0;

    for (let i = 0; i < len; i++) {
      const d = (arrB != null ? toExprNumber(arrB[i]) : 0) - toExprNumber(a[i]);

      sumSq += d * d;
    }

    return Math.sqrt(sumSq);
  }

  return 0;
}

function rgbToHsl(rawVal: ExprValue): number[] {
  const val = unwrapExprValue(rawVal);

  if (!Array.isArray(val)) {
    return [0, 0, 0, 1];
  }
  const r = toExprNumber(val[0]);
  const g = toExprNumber(val[1]);
  const b = toExprNumber(val[2]);
  const a = val[3] !== undefined ? toExprNumber(val[3]) : 1;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;

    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) {
      h = (g - b) / d + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    h /= 6;
  }

  return [h, s, l, a];
}

function hueToRgb(p: number, q: number, rawT: number): number {
  let t = rawT;

  if (t < 0) {
    t += 1;
  }
  if (t > 1) {
    t -= 1;
  }
  if (t < 1 / 6) {
    return p + (q - p) * 6 * t;
  }
  if (t < 1 / 2) {
    return q;
  }
  if (t < 2 / 3) {
    return p + (q - p) * (2 / 3 - t) * 6;
  }

  return p;
}

function hslToRgb(rawVal: ExprValue): number[] {
  const val = unwrapExprValue(rawVal);

  if (!Array.isArray(val)) {
    return [0, 0, 0, 1];
  }
  const h = toExprNumber(val[0]);
  const s = toExprNumber(val[1]);
  const l = toExprNumber(val[2]);
  const a = val[3] !== undefined ? toExprNumber(val[3]) : 1;

  if (s === 0) {
    return [l, l, l, a];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  return [hueToRgb(p, q, h + 1 / 3), hueToRgb(p, q, h), hueToRgb(p, q, h - 1 / 3), a];
}

/** Creates the standard After Effects / Bodymovin global math and utility environment. */
export function createExpressionMathBuiltins(prng: DeterministicPrng): Record<string, ExprValue> {
  const mathObj: Record<string, ExprValue> = {
    E: Math.E,
    LN10: Math.LN10,
    LN2: Math.LN2,
    LOG10E: Math.LOG10E,
    LOG2E: Math.LOG2E,
    PI: Math.PI,
    SQRT1_2: Math.SQRT1_2,
    SQRT2: Math.SQRT2,
    abs: makeExprCallable(args => Math.abs(toExprNumber(args[0]))),
    acos: makeExprCallable(args => Math.acos(toExprNumber(args[0]))),
    acosh: makeExprCallable(args => Math.acosh(toExprNumber(args[0]))),
    asin: makeExprCallable(args => Math.asin(toExprNumber(args[0]))),
    asinh: makeExprCallable(args => Math.asinh(toExprNumber(args[0]))),
    atan: makeExprCallable(args => Math.atan(toExprNumber(args[0]))),
    atan2: makeExprCallable(args => Math.atan2(toExprNumber(args[0]), toExprNumber(args[1]))),
    atanh: makeExprCallable(args => Math.atanh(toExprNumber(args[0]))),
    cbrt: makeExprCallable(args => Math.cbrt(toExprNumber(args[0]))),
    ceil: makeExprCallable(args => Math.ceil(toExprNumber(args[0]))),
    cos: makeExprCallable(args => Math.cos(toExprNumber(args[0]))),
    cosh: makeExprCallable(args => Math.cosh(toExprNumber(args[0]))),
    exp: makeExprCallable(args => Math.exp(toExprNumber(args[0]))),
    floor: makeExprCallable(args => Math.floor(toExprNumber(args[0]))),
    hypot: makeExprCallable(args => Math.hypot(...args.map(toExprNumber))),
    log: makeExprCallable(args => Math.log(toExprNumber(args[0]))),
    log10: makeExprCallable(args => Math.log10(toExprNumber(args[0]))),
    log2: makeExprCallable(args => Math.log2(toExprNumber(args[0]))),
    max: makeExprCallable(args => Math.max(...args.map(toExprNumber))),
    min: makeExprCallable(args => Math.min(...args.map(toExprNumber))),
    pow: makeExprCallable(args => Math.pow(toExprNumber(args[0]), toExprNumber(args[1]))),
    random: makeExprCallable(() => prng.next()),
    round: makeExprCallable(args => Math.round(toExprNumber(args[0]))),
    sign: makeExprCallable(args => Math.sign(toExprNumber(args[0]))),
    sin: makeExprCallable(args => Math.sin(toExprNumber(args[0]))),
    sinh: makeExprCallable(args => Math.sinh(toExprNumber(args[0]))),
    sqrt: makeExprCallable(args => Math.sqrt(toExprNumber(args[0]))),
    tan: makeExprCallable(args => Math.tan(toExprNumber(args[0]))),
    tanh: makeExprCallable(args => Math.tanh(toExprNumber(args[0]))),
    trunc: makeExprCallable(args => Math.trunc(toExprNumber(args[0]))),
  };

  const sumFn = makeExprCallable(args => bmSum(args[0], args[1]));
  const subFn = makeExprCallable(args => bmSub(args[0], args[1]));
  const mulFn = makeExprCallable(args => bmMul(args[0], args[1]));
  const divFn = makeExprCallable(args => bmDiv(args[0], args[1]));
  const modFn = makeExprCallable(args => bmMod(args[0], args[1]));
  const negFn = makeExprCallable(args => bmNeg(args[0]));
  const degToRadFn = makeExprCallable(args => toExprNumber(args[0]) * DEG_TO_RAD);
  const radToDegFn = makeExprCallable(args => toExprNumber(args[0]) / DEG_TO_RAD);

  const randomSample = (args: ExprValue[], gaussian: boolean): ExprValue => {
    const draw = (): number => {
      if (!gaussian) {
        return prng.next();
      }

      // Irwin-Hall approximation of AE gaussRandom in [0, 1].
      return (prng.next() + prng.next() + prng.next() + prng.next()) * 0.25;
    };
    let minVal: ExprValue = 0;
    let maxVal: ExprValue = 1;

    if (args.length === 1 && args[0] !== undefined) {
      maxVal = unwrapExprValue(args[0]);
      minVal = Array.isArray(maxVal) ? maxVal.map(() => 0) : 0;
    } else if (args.length >= 2) {
      minVal = unwrapExprValue(args[0]);
      maxVal = unwrapExprValue(args[1]);
    }
    if (Array.isArray(maxVal)) {
      const minArr = Array.isArray(minVal) ? minVal : maxVal.map(() => toExprNumber(minVal));

      return maxVal.map((hi, idx) => {
        const lo = toExprNumber(minArr[idx] ?? 0);

        return lo + draw() * (toExprNumber(hi) - lo);
      });
    }
    const lo = toExprNumber(minVal);
    const hi = toExprNumber(maxVal);

    return lo + draw() * (hi - lo);
  };

  return {
    Math: mathObj,
    NaN: Number.NaN,
    Infinity: Number.POSITIVE_INFINITY,
    $bm_sum: sumFn,
    sum: sumFn,
    add: sumFn,
    $bm_sub: subFn,
    sub: subFn,
    $bm_mul: mulFn,
    mul: mulFn,
    $bm_div: divFn,
    div: divFn,
    $bm_mod: modFn,
    mod: modFn,
    $bm_neg: negFn,
    clamp: makeExprCallable(args => clampValue(args[0], args[1], args[2])),
    linear: makeExprCallable(args => interpolateWithEase(u => u, args)),
    ease: makeExprCallable(args => interpolateWithEase(u => solveCubicBezierY(0.33, 0, 0.667, 1, u), args)),
    easeIn: makeExprCallable(args => interpolateWithEase(u => solveCubicBezierY(0.333, 0, 0.833, 0.833, u), args)),
    easeOut: makeExprCallable(args => interpolateWithEase(u => solveCubicBezierY(0.167, 0.167, 0.667, 1, u), args)),
    degreesToRadians: degToRadFn,
    degrees_to_radians: degToRadFn,
    radiansToDegrees: radToDegFn,
    radians_to_degrees: radToDegFn,
    length: makeExprCallable(args => exprLength(args[0], args[1])),
    normalize: makeExprCallable(args => {
      const vec = unwrapExprValue(args[0]);
      const len = exprLength(vec);

      return len > 0 ? bmDiv(vec, len) : vec;
    }),
    dot: makeExprCallable(args => {
      const a = unwrapExprValue(args[0]);
      const b = unwrapExprValue(args[1]);

      if (!Array.isArray(a) || !Array.isArray(b)) {
        return 0;
      }
      const len = Math.min(a.length, b.length);
      let acc = 0;

      for (let i = 0; i < len; i++) {
        acc += toExprNumber(a[i]) * toExprNumber(b[i]);
      }

      return acc;
    }),
    cross: makeExprCallable(args => {
      const a = unwrapExprValue(args[0]);
      const b = unwrapExprValue(args[1]);

      if (!Array.isArray(a) || !Array.isArray(b)) {
        return [0, 0, 0];
      }
      const ax = toExprNumber(a[0]);
      const ay = toExprNumber(a[1]);
      const az = toExprNumber(a[2] ?? 0);
      const bx = toExprNumber(b[0]);
      const by = toExprNumber(b[1]);
      const bz = toExprNumber(b[2] ?? 0);

      return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    }),
    lookAt: makeExprCallable(args => {
      const a = unwrapExprValue(args[0]);
      const b = unwrapExprValue(args[1]);

      if (!Array.isArray(a) || !Array.isArray(b)) {
        return [0, 0, 0];
      }
      const dx = toExprNumber(b[0]) - toExprNumber(a[0]);
      const dy = toExprNumber(b[1]) - toExprNumber(a[1]);
      const dz = toExprNumber(b[2] ?? 0) - toExprNumber(a[2] ?? 0);
      const pitch = Math.atan2(dx, Math.sqrt(dy * dy + dz * dz)) / DEG_TO_RAD;
      const yaw = -Math.atan2(dy, dz) / DEG_TO_RAD;

      return [yaw, pitch, 0];
    }),
    rgbToHsl: makeExprCallable(args => rgbToHsl(args[0])),
    hslToRgb: makeExprCallable(args => hslToRgb(args[0])),
    random: makeExprCallable(args => randomSample(args, false)),
    gaussRandom: makeExprCallable(args => randomSample(args, true)),
    parseInt: makeExprCallable(args => {
      const radix = args[1] !== undefined ? toExprNumber(args[1]) : 10;

      return parseInt(toExprString(args[0]), radix);
    }),
    parseFloat: makeExprCallable(args => parseFloat(toExprString(args[0]))),
    isNaN: makeExprCallable(args => Number.isNaN(toExprNumber(args[0]))),
    isFinite: makeExprCallable(args => Number.isFinite(toExprNumber(args[0]))),
    Number: makeExprCallable(args => toExprNumber(args[0])),
    String: makeExprCallable(args => toExprString(args[0])),
    Boolean: makeExprCallable(args => toExprBoolean(args[0])),
    Array: makeExprCallable(args => {
      if (args.length === 1 && typeof unwrapExprValue(args[0]) === 'number') {
        const size = Math.max(0, Math.floor(toExprNumber(args[0])));

        if (size > MAX_ARRAY_LENGTH) {
          throw new ExpressionBudgetError('Array allocation exceeds sandbox limit.');
        }

        return new Array<ExprValue>(size).fill(undefined);
      }

      return args.map(unwrapExprValue);
    }, {
      ownProps: {
        isArray: makeExprCallable(args => Array.isArray(unwrapExprValue(args[0]))),
      },
    }),
    Error: makeExprCallable(args => ({ message: args[0] !== undefined ? toExprString(args[0]) : '' })),
  };
}

class AstEvaluator {
  private steps = 0;
  private callDepth = 0;
  private readonly maxSteps: number;
  private readonly maxCallDepth: number;
  private readonly resolveGlobal?: (name: string) => ExprValue | undefined;
  private rootScope?: Scope;

  constructor(
    maxSteps: number,
    maxCallDepth: number,
    resolveGlobal?: (name: string) => ExprValue | undefined,
  ) {
    this.maxSteps = maxSteps;
    this.maxCallDepth = maxCallDepth;
    this.resolveGlobal = resolveGlobal;
  }

  private tick(): void {
    this.steps++;
    if (this.steps > this.maxSteps) {
      throw new ExpressionBudgetError('Expression exceeded maximum evaluation step budget.');
    }
  }

  public executeProgram(
    program: ExpressionProgram,
    globals: Record<string, ExprValue>,
    configureScope?: (scope: ExpressionScopeAccess) => void,
  ): ExprValue {
    const rootScope = new Scope(undefined, true);

    this.rootScope = rootScope;
    for (const [key, val] of Object.entries(globals)) {
      rootScope.declareLocal(key, val);
    }
    if (configureScope != null) {
      configureScope({
        get: name => rootScope.get(name),
        set: (name, value) => {
          rootScope.declareLocal(name, value);
        },
      });
    }

    this.hoistDeclarations(program.body, rootScope);

    let lastValue: ExprValue = undefined;

    for (const stmt of program.body) {
      const signal = this.evalStatement(stmt, rootScope);

      if (signal.kind === 'return') {
        return unwrapExprValue(signal.value);
      }
      if (signal.kind === 'normal' && signal.value !== undefined) {
        lastValue = signal.value;
      }
    }

    if (program.declaresBmRt) {
      return unwrapExprValue(rootScope.get('$bm_rt'));
    }

    return unwrapExprValue(lastValue);
  }

  private hoistDeclarations(statements: readonly ExpressionStatement[], scope: Scope): void {
    for (const stmt of statements) {
      switch (stmt.type) {
        case 'VariableDeclaration':
          if (stmt.kind === 'var') {
            for (const decl of stmt.declarations) {
              if (!scope.hasOwn(decl.name)) {
                scope.declareLocal(decl.name, undefined);
              }
            }
          }

          break;
        case 'FunctionDeclaration':
          scope.declareLocal(stmt.name, this.createFunctionCallable(stmt.params, stmt.body, scope));

          break;
        case 'BlockStatement':
          this.hoistDeclarations(stmt.body, scope);

          break;
        case 'IfStatement':
          this.hoistDeclarations([stmt.consequent], scope);
          if (stmt.alternate != null) {
            this.hoistDeclarations([stmt.alternate], scope);
          }

          break;
        case 'WhileStatement':
        case 'DoWhileStatement':
          this.hoistDeclarations([stmt.body], scope);

          break;
        case 'ForStatement':
          if (stmt.init != null && 'type' in stmt.init && stmt.init.type === 'VariableDeclaration') {
            this.hoistDeclarations([stmt.init], scope);
          }
          this.hoistDeclarations([stmt.body], scope);

          break;
        case 'ForOfInStatement':
          if (stmt.declKind === 'var' && !scope.hasOwn(stmt.binding)) {
            scope.declareLocal(stmt.binding, undefined);
          }
          this.hoistDeclarations([stmt.body], scope);

          break;
        case 'TryStatement':
          this.hoistDeclarations(stmt.block, scope);
          if (stmt.handler != null) {
            this.hoistDeclarations(stmt.handler.body, scope);
          }
          if (stmt.finalizer != null) {
            this.hoistDeclarations(stmt.finalizer, scope);
          }

          break;
        case 'SwitchStatement':
          for (const caseNode of stmt.cases) {
            this.hoistDeclarations(caseNode.consequent, scope);
          }

          break;
        default:
          break;
      }
    }
  }

  private createFunctionCallable(
    params: readonly string[],
    body: readonly ExpressionStatement[] | ExpressionNode,
    closureScope: Scope,
  ): ExprCallable {
    return makeExprCallable(args => {
      this.callDepth++;
      if (this.callDepth > this.maxCallDepth) {
        throw new ExpressionBudgetError('Expression exceeded maximum call depth.');
      }
      try {
        const fnScope = new Scope(closureScope, true);

        for (let i = 0; i < params.length; i++) {
          fnScope.declareLocal(params[i], args[i]);
        }
        fnScope.declareLocal('arguments', args.slice());

        if (!Array.isArray(body)) {
          return this.evalExpression(body as ExpressionNode, fnScope);
        }

        const stmts = body as readonly ExpressionStatement[];

        this.hoistDeclarations(stmts, fnScope);
        for (const stmt of stmts) {
          const signal = this.evalStatement(stmt, fnScope);

          if (signal.kind === 'return') {
            return signal.value;
          }
        }

        return undefined;
      } finally {
        this.callDepth--;
      }
    });
  }

  private evalBlock(body: readonly ExpressionStatement[], parentScope: Scope): ControlSignal {
    const blockScope = new Scope(parentScope, false);
    let lastValue: ExprValue = undefined;

    for (const stmt of body) {
      const signal = this.evalStatement(stmt, blockScope);

      if (signal.kind !== 'normal') {
        return signal;
      }
      if (signal.value !== undefined) {
        lastValue = signal.value;
      }
    }

    return { kind: 'normal', value: lastValue };
  }

  private evalStatement(stmt: ExpressionStatement, scope: Scope): ControlSignal {
    this.tick();

    switch (stmt.type) {
      case 'EmptyStatement':
      case 'FunctionDeclaration':
        return { kind: 'normal', value: undefined };
      case 'BlockStatement':
        return this.evalBlock(stmt.body, scope);
      case 'VariableDeclaration':
        for (const decl of stmt.declarations) {
          const value = decl.init != null ? this.evalExpression(decl.init, scope) : undefined;

          if (stmt.kind === 'var') {
            scope.declareVar(decl.name, value);
          } else {
            scope.declareLocal(decl.name, value);
          }
        }

        return { kind: 'normal', value: undefined };
      case 'ExpressionStatement':
        return { kind: 'normal', value: this.evalExpression(stmt.expression, scope) };
      case 'IfStatement': {
        const test = toExprBoolean(this.evalExpression(stmt.test, scope));

        if (test) {
          return this.evalStatement(stmt.consequent, scope);
        }
        if (stmt.alternate != null) {
          return this.evalStatement(stmt.alternate, scope);
        }

        return { kind: 'normal', value: undefined };
      }
      case 'WhileStatement': {
        let lastValue: ExprValue = undefined;

        while (toExprBoolean(this.evalExpression(stmt.test, scope))) {
          this.tick();
          const signal = this.evalStatement(stmt.body, scope);

          if (signal.kind === 'break') {
            break;
          }
          if (signal.kind === 'return') {
            return signal;
          }
          if (signal.kind === 'normal' && signal.value !== undefined) {
            lastValue = signal.value;
          }
        }

        return { kind: 'normal', value: lastValue };
      }
      case 'DoWhileStatement': {
        let lastValue: ExprValue = undefined;

        do {
          this.tick();
          const signal = this.evalStatement(stmt.body, scope);

          if (signal.kind === 'break') {
            break;
          }
          if (signal.kind === 'return') {
            return signal;
          }
          if (signal.kind === 'normal' && signal.value !== undefined) {
            lastValue = signal.value;
          }
        } while (toExprBoolean(this.evalExpression(stmt.test, scope)));

        return { kind: 'normal', value: lastValue };
      }
      case 'ForStatement': {
        const loopScope = new Scope(scope, false);

        if (stmt.init != null) {
          if (stmt.init.type === 'VariableDeclaration') {
            this.evalStatement(stmt.init, loopScope);
          } else {
            this.evalExpression(stmt.init as ExpressionNode, loopScope);
          }
        }

        let lastValue: ExprValue = undefined;

        while (stmt.test == null || toExprBoolean(this.evalExpression(stmt.test, loopScope))) {
          this.tick();
          const signal = this.evalStatement(stmt.body, loopScope);

          if (signal.kind === 'break') {
            break;
          }
          if (signal.kind === 'return') {
            return signal;
          }
          if (signal.kind === 'normal' && signal.value !== undefined) {
            lastValue = signal.value;
          }
          if (stmt.update != null) {
            this.evalExpression(stmt.update, loopScope);
          }
        }

        return { kind: 'normal', value: lastValue };
      }
      case 'ForOfInStatement': {
        const right = unwrapExprValue(this.evalExpression(stmt.right, scope));
        const items: ExprValue[] = [];

        if (stmt.loopKind === 'of') {
          if (Array.isArray(right)) {
            items.push(...right);
          } else if (typeof right === 'string') {
            for (const ch of right) {
              items.push(ch);
            }
          }
        } else if (Array.isArray(right)) {
          for (let i = 0; i < right.length; i++) {
            items.push(String(i));
          }
        } else if (isPlainExprObject(right)) {
          items.push(...Object.keys(right));
        }

        let lastValue: ExprValue = undefined;

        for (const item of items) {
          this.tick();
          const iterScope = new Scope(scope, false);

          if (stmt.declKind === 'var') {
            scope.declareVar(stmt.binding, item);
          } else if (stmt.declKind != null) {
            iterScope.declareLocal(stmt.binding, item);
          } else {
            scope.set(stmt.binding, item);
          }
          const signal = this.evalStatement(stmt.body, iterScope);

          if (signal.kind === 'break') {
            break;
          }
          if (signal.kind === 'return') {
            return signal;
          }
          if (signal.kind === 'normal' && signal.value !== undefined) {
            lastValue = signal.value;
          }
        }

        return { kind: 'normal', value: lastValue };
      }
      case 'SwitchStatement': {
        const disc = unwrapExprValue(this.evalExpression(stmt.discriminant, scope));
        let matched = false;
        let defaultIndex = -1;

        for (let i = 0; i < stmt.cases.length; i++) {
          const caseNode = stmt.cases[i];

          if (caseNode.test == null) {
            defaultIndex = i;
            continue;
          }
          if (!matched && unwrapExprValue(this.evalExpression(caseNode.test, scope)) === disc) {
            matched = true;
          }
          if (matched) {
            for (const s of caseNode.consequent) {
              const signal = this.evalStatement(s, scope);

              if (signal.kind === 'break') {
                return { kind: 'normal', value: undefined };
              }
              if (signal.kind !== 'normal') {
                return signal;
              }
            }
          }
        }
        if (!matched && defaultIndex >= 0) {
          for (let i = defaultIndex; i < stmt.cases.length; i++) {
            for (const s of stmt.cases[i].consequent) {
              const signal = this.evalStatement(s, scope);

              if (signal.kind === 'break') {
                return { kind: 'normal', value: undefined };
              }
              if (signal.kind !== 'normal') {
                return signal;
              }
            }
          }
        }

        return { kind: 'normal', value: undefined };
      }
      case 'BreakStatement':
        return { kind: 'break' };
      case 'ContinueStatement':
        return { kind: 'continue' };
      case 'ReturnStatement':
        return {
          kind: 'return',
          value: stmt.argument != null ? this.evalExpression(stmt.argument, scope) : undefined,
        };
      case 'ThrowStatement': {
        const thrown = this.evalExpression(stmt.argument, scope);

        throw new Error(toExprString(thrown));
      }
      case 'TryStatement': {
        let result: ControlSignal = { kind: 'normal', value: undefined };

        try {
          result = this.evalBlock(stmt.block, scope);
        } catch (err) {
          if (err instanceof ExpressionBudgetError || err instanceof ExpressionUnsupportedError) {
            throw err;
          }
          if (stmt.handler != null) {
            const catchScope = new Scope(scope, false);

            if (stmt.handler.param != null) {
              const msg = err instanceof Error ? err.message : String(err);

              catchScope.declareLocal(stmt.handler.param, { message: msg });
            }
            result = this.evalBlock(stmt.handler.body, catchScope);
          } else {
            throw err;
          }
        } finally {
          if (stmt.finalizer != null) {
            this.evalBlock(stmt.finalizer, scope);
          }
        }

        return result;
      }
    }
  }

  private evalExpression(node: ExpressionNode, scope: Scope): ExprValue {
    this.tick();

    switch (node.type) {
      case 'Literal':
        return node.value;
      case 'Identifier': {
        if (scope.has(node.name)) {
          return scope.get(node.name);
        }
        if (this.resolveGlobal != null) {
          const resolved = this.resolveGlobal(node.name);

          if (resolved !== undefined) {
            this.rootScope?.declareLocal(node.name, resolved);

            return resolved;
          }
        }

        return undefined;
      }
      case 'ArrayExpression': {
        if (node.elements.length > MAX_ARRAY_LENGTH) {
          throw new ExpressionBudgetError('Array literal exceeds sandbox limit.');
        }

        return node.elements.map(elem => (elem != null ? unwrapExprValue(this.evalExpression(elem, scope)) : undefined));
      }
      case 'ObjectExpression': {
        const obj: Record<string, ExprValue> = {};

        for (const prop of node.properties) {
          if (FORBIDDEN_KEYS.has(prop.key)) {
            throw new ExpressionUnsupportedError(`Access to forbidden property '${prop.key}' is blocked.`);
          }
          obj[prop.key] = this.evalExpression(prop.value, scope);
        }

        return obj;
      }
      case 'FunctionExpression':
        return this.createFunctionCallable(node.params, node.body, scope);
      case 'ArrowFunctionExpression':
        return this.createFunctionCallable(node.params, node.body, scope);
      case 'SequenceExpression': {
        let value: ExprValue = undefined;

        for (const expr of node.expressions) {
          value = this.evalExpression(expr, scope);
        }

        return value;
      }
      case 'ConditionalExpression':
        return toExprBoolean(this.evalExpression(node.test, scope))
          ? this.evalExpression(node.consequent, scope)
          : this.evalExpression(node.alternate, scope);
      case 'LogicalExpression': {
        const left = this.evalExpression(node.left, scope);

        if (node.operator === '||') {
          return toExprBoolean(left) ? left : this.evalExpression(node.right, scope);
        }
        if (node.operator === '&&') {
          return toExprBoolean(left) ? this.evalExpression(node.right, scope) : left;
        }
        const unwrappedLeft = unwrapExprValue(left);

        return unwrappedLeft != null ? left : this.evalExpression(node.right, scope);
      }
      case 'UnaryExpression': {
        const arg = this.evalExpression(node.argument, scope);

        switch (node.operator) {
          case '!':
            return !toExprBoolean(arg);
          case '~':
            return ~toExprNumber(arg);
          case '+':
            return +toExprNumber(arg);
          case '-':
            return bmNeg(arg);
          case 'void':
            return undefined;
          case 'typeof': {
            const u = unwrapExprValue(arg);

            if (isExprCallable(u)) {
              return 'function';
            }

            return typeof u;
          }
          default:
            return undefined;
        }
      }
      case 'UpdateExpression': {
        const delta = node.operator === '++' ? 1 : -1;
        const current = toExprNumber(this.evalExpression(node.argument, scope));
        const next = current + delta;

        this.assignTarget(node.argument, next, scope);

        return node.prefix ? next : current;
      }
      case 'AssignmentExpression': {
        const rhs = this.evalExpression(node.right, scope);
        let finalVal: ExprValue;

        if (node.operator === '=') {
          finalVal = rhs;
        } else {
          const lhs = this.evalExpression(node.left, scope);

          switch (node.operator) {
            case '+=':
              finalVal = bmSum(lhs, rhs);

              break;
            case '-=':
              finalVal = bmSub(lhs, rhs);

              break;
            case '*=':
              finalVal = bmMul(lhs, rhs);

              break;
            case '/=':
              finalVal = bmDiv(lhs, rhs);

              break;
            case '%=':
              finalVal = bmMod(lhs, rhs);

              break;
          }
        }
        this.assignTarget(node.left, finalVal, scope);

        return finalVal;
      }
      case 'BinaryExpression': {
        const left = unwrapExprValue(this.evalExpression(node.left, scope));
        const right = unwrapExprValue(this.evalExpression(node.right, scope));

        switch (node.operator) {
          case '==':
            return exprLooseEquals(left, right);
          case '!=':
            return !exprLooseEquals(left, right);
          case '===':
            return left === right;
          case '!==':
            return left !== right;
          case '<':
            return typeof left === 'string' && typeof right === 'string'
              ? left < right
              : toExprNumber(left) < toExprNumber(right);
          case '<=':
            return typeof left === 'string' && typeof right === 'string'
              ? left <= right
              : toExprNumber(left) <= toExprNumber(right);
          case '>':
            return typeof left === 'string' && typeof right === 'string'
              ? left > right
              : toExprNumber(left) > toExprNumber(right);
          case '>=':
            return typeof left === 'string' && typeof right === 'string'
              ? left >= right
              : toExprNumber(left) >= toExprNumber(right);
          case '+':
            if (typeof left === 'string' || typeof right === 'string') {
              return toExprString(left) + toExprString(right);
            }

            return bmSum(left, right);
          case '-':
            return bmSub(left, right);
          case '*':
            return bmMul(left, right);
          case '/':
            return bmDiv(left, right);
          case '%':
            return bmMod(left, right);
          case '**':
            return Math.pow(toExprNumber(left), toExprNumber(right));
          case '|':
            return toExprNumber(left) | toExprNumber(right);
          case '^':
            return toExprNumber(left) ^ toExprNumber(right);
          case '&':
            return toExprNumber(left) & toExprNumber(right);
          case '<<':
            return toExprNumber(left) << toExprNumber(right);
          case '>>':
            return toExprNumber(left) >> toExprNumber(right);
          case '>>>':
            return toExprNumber(left) >>> toExprNumber(right);
          case 'in': {
            const key = toExprString(left);

            if (FORBIDDEN_KEYS.has(key)) {
              return false;
            }
            if (Array.isArray(right)) {
              const idx = Number(key);

              return Number.isInteger(idx) && idx >= 0 && idx < right.length;
            }

            return isPlainExprObject(right) && Object.prototype.hasOwnProperty.call(right, key);
          }
          default:
            return undefined;
        }
      }
      case 'MemberExpression': {
        const obj = this.evalExpression(node.object, scope);
        const key = node.computed
          ? toExprString(this.evalExpression(node.property, scope))
          : (node.property as Extract<ExpressionNode, { type: 'Identifier' }>).name;

        return this.readMember(obj, key);
      }
      case 'CallExpression': {
        let thisArg: ExprValue = undefined;
        let callee: ExprValue;

        if (node.callee.type === 'MemberExpression') {
          thisArg = this.evalExpression(node.callee.object, scope);
          const key = node.callee.computed
            ? toExprString(this.evalExpression(node.callee.property, scope))
            : (node.callee.property as Extract<ExpressionNode, { type: 'Identifier' }>).name;

          callee = this.readMember(thisArg, key);
        } else {
          callee = this.evalExpression(node.callee, scope);
        }

        if (!isExprCallable(callee)) {
          throw new Error('Attempted to call a non-callable value in expression.');
        }

        const args = node.args.map(arg => this.evalExpression(arg, scope));

        return callee.call(args, thisArg);
      }
      case 'NewExpression': {
        const callee = this.evalExpression(node.callee, scope);

        if (!isExprCallable(callee)) {
          throw new ExpressionUnsupportedError('Unsupported constructor call in expression.');
        }
        const args = node.args.map(arg => this.evalExpression(arg, scope));

        return callee.call(args);
      }
    }
  }

  private assignTarget(target: ExpressionNode, value: ExprValue, scope: Scope): void {
    if (target.type === 'Identifier') {
      scope.set(target.name, value);

      return;
    }
    if (target.type === 'MemberExpression') {
      const obj = unwrapExprValue(this.evalExpression(target.object, scope));
      const key = target.computed
        ? toExprString(this.evalExpression(target.property, scope))
        : (target.property as Extract<ExpressionNode, { type: 'Identifier' }>).name;

      if (FORBIDDEN_KEYS.has(key)) {
        throw new ExpressionUnsupportedError(`Assignment to forbidden property '${key}' is blocked.`);
      }
      if (Array.isArray(obj)) {
        const idx = Number(key);

        if (Number.isInteger(idx) && idx >= 0 && idx < MAX_ARRAY_LENGTH) {
          obj[idx] = unwrapExprValue(value);
        }

        return;
      }
      if (isPlainExprObject(obj)) {
        obj[key] = value;

        return;
      }
      throw new Error(`Cannot assign property '${key}' on non-object value.`);
    }
    throw new Error('Invalid assignment target.');
  }

  private readMember(rawObj: ExprValue, key: string): ExprValue {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new ExpressionUnsupportedError(`Access to forbidden property '${key}' is blocked.`);
    }
    if (rawObj == null) {
      throw new Error(`Cannot read property '${key}' of ${String(rawObj)}.`);
    }

    if (isExprPropertyHandle(rawObj)) {
      if (key === 'value') {
        return rawObj.rawValue;
      }
      if (rawObj.getProperty != null) {
        const custom = rawObj.getProperty(key);

        if (custom !== undefined) {
          return custom;
        }
      }
      const raw = rawObj.rawValue;

      if (typeof raw === 'number' && key === '0') {
        return raw;
      }

      return this.readMember(raw, key);
    }

    if (isExprCallable(rawObj)) {
      if (rawObj.ownProps != null && Object.prototype.hasOwnProperty.call(rawObj.ownProps, key)) {
        return rawObj.ownProps[key];
      }
      if (rawObj.getProperty != null) {
        return rawObj.getProperty(key);
      }

      return undefined;
    }

    if (Array.isArray(rawObj)) {
      if (key === 'length') {
        return rawObj.length;
      }
      const idx = Number(key);

      if (Number.isInteger(idx) && idx >= 0 && String(idx) === key) {
        return rawObj[idx];
      }

      return this.getArrayMethod(rawObj, key);
    }

    if (typeof rawObj === 'string') {
      if (key === 'length') {
        return rawObj.length;
      }
      const idx = Number(key);

      if (Number.isInteger(idx) && idx >= 0 && String(idx) === key) {
        return rawObj[idx];
      }

      return this.getStringMethod(rawObj, key);
    }

    if (typeof rawObj === 'number') {
      if (key === 'toFixed') {
        return makeExprCallable(args => {
          const digits = args[0] !== undefined ? Math.min(20, Math.max(0, Math.floor(toExprNumber(args[0])))) : 0;

          return rawObj.toFixed(digits);
        });
      }

      return undefined;
    }

    if (isPlainExprObject(rawObj)) {
      return Object.prototype.hasOwnProperty.call(rawObj, key) ? rawObj[key] : undefined;
    }

    return undefined;
  }

  private getArrayMethod(arr: ExprValue[], key: string): ExprValue {
    switch (key) {
      case 'slice':
        return makeExprCallable(args => {
          const start = args[0] !== undefined ? Math.trunc(toExprNumber(args[0])) : undefined;
          const end = args[1] !== undefined ? Math.trunc(toExprNumber(args[1])) : undefined;

          return arr.slice(start, end);
        });
      case 'concat':
        return makeExprCallable(args => {
          const out = arr.slice();

          for (const arg of args) {
            const u = unwrapExprValue(arg);

            if (Array.isArray(u)) {
              out.push(...u);
            } else {
              out.push(u);
            }
          }

          return out;
        });
      case 'push':
        return makeExprCallable(args => {
          if (arr.length + args.length > MAX_ARRAY_LENGTH) {
            throw new ExpressionBudgetError('Array exceeds sandbox limit.');
          }
          for (const arg of args) {
            arr.push(unwrapExprValue(arg));
          }

          return arr.length;
        });
      case 'pop':
        return makeExprCallable(() => arr.pop());
      case 'shift':
        return makeExprCallable(() => arr.shift());
      case 'unshift':
        return makeExprCallable(args => {
          if (arr.length + args.length > MAX_ARRAY_LENGTH) {
            throw new ExpressionBudgetError('Array exceeds sandbox limit.');
          }

          return arr.unshift(...args.map(unwrapExprValue));
        });
      case 'join':
        return makeExprCallable(args => arr.map(toExprString).join(args[0] !== undefined ? toExprString(args[0]) : ','));
      case 'indexOf':
        return makeExprCallable(args => arr.indexOf(unwrapExprValue(args[0])));
      case 'includes':
        return makeExprCallable(args => arr.includes(unwrapExprValue(args[0])));
      case 'reverse':
        return makeExprCallable(() => arr.reverse());
      case 'map':
        return makeExprCallable(args => {
          const cb = args[0];

          if (!isExprCallable(cb)) {
            throw new Error('Array.map requires a callback function.');
          }

          return arr.map((item, idx) => cb.call([item, idx, arr]));
        });
      case 'filter':
        return makeExprCallable(args => {
          const cb = args[0];

          if (!isExprCallable(cb)) {
            throw new Error('Array.filter requires a callback function.');
          }

          return arr.filter((item, idx) => toExprBoolean(cb.call([item, idx, arr])));
        });
      case 'reduce':
        return makeExprCallable(args => {
          const cb = args[0];

          if (!isExprCallable(cb)) {
            throw new Error('Array.reduce requires a callback function.');
          }
          if (arr.length === 0 && args.length < 2) {
            throw new Error('Reduce of empty array with no initial value.');
          }
          let acc = args.length >= 2 ? args[1] : arr[0];
          const startIdx = args.length >= 2 ? 0 : 1;

          for (let i = startIdx; i < arr.length; i++) {
            acc = cb.call([acc, arr[i], i, arr]);
          }

          return acc;
        });
      default:
        return undefined;
    }
  }

  private getStringMethod(str: string, key: string): ExprValue {
    switch (key) {
      case 'slice':
        return makeExprCallable(args => {
          const start = args[0] !== undefined ? Math.trunc(toExprNumber(args[0])) : undefined;
          const end = args[1] !== undefined ? Math.trunc(toExprNumber(args[1])) : undefined;

          return str.slice(start, end);
        });
      case 'substring':
        return makeExprCallable(args => {
          const start = Math.trunc(toExprNumber(args[0]));
          const end = args[1] !== undefined ? Math.trunc(toExprNumber(args[1])) : undefined;

          return str.substring(start, end);
        });
      case 'substr':
        return makeExprCallable(args => {
          const start = Math.trunc(toExprNumber(args[0]));
          const len = args[1] !== undefined ? Math.trunc(toExprNumber(args[1])) : undefined;
          const resolvedStart = start < 0 ? Math.max(0, str.length + start) : start;

          return len !== undefined ? str.slice(resolvedStart, resolvedStart + Math.max(0, len)) : str.slice(resolvedStart);
        });
      case 'indexOf':
        return makeExprCallable(args => str.indexOf(toExprString(args[0])));
      case 'lastIndexOf':
        return makeExprCallable(args => str.lastIndexOf(toExprString(args[0])));
      case 'includes':
        return makeExprCallable(args => str.includes(toExprString(args[0])));
      case 'startsWith':
        return makeExprCallable(args => str.startsWith(toExprString(args[0])));
      case 'endsWith':
        return makeExprCallable(args => str.endsWith(toExprString(args[0])));
      case 'toLowerCase':
        return makeExprCallable(() => str.toLowerCase());
      case 'toUpperCase':
        return makeExprCallable(() => str.toUpperCase());
      case 'trim':
        return makeExprCallable(() => str.trim());
      case 'split':
        return makeExprCallable(args => str.split(args[0] !== undefined ? toExprString(args[0]) : ''));
      case 'charAt':
        return makeExprCallable(args => str.charAt(Math.trunc(toExprNumber(args[0]))));
      case 'charCodeAt':
        return makeExprCallable(args => str.charCodeAt(Math.trunc(toExprNumber(args[0]))));
      case 'replace':
        return makeExprCallable(args => str.replace(toExprString(args[0]), toExprString(args[1])));
      default:
        return undefined;
    }
  }
}

export interface ExpressionScopeAccess {
  get: (name: string) => ExprValue;
  set: (name: string, value: ExprValue) => void;
}

export interface EvaluateExpressionOptions {
  maxSteps?: number;
  maxCallDepth?: number;
  configureScope?: (scope: ExpressionScopeAccess) => void;
  resolveGlobal?: (name: string) => ExprValue | undefined;
}

/** Evaluates a parsed expression AST inside a sandboxed environment with bounded steps and call depth. */
export function evaluateExpressionAST(
  program: ExpressionProgram,
  globals: Record<string, ExprValue>,
  options?: EvaluateExpressionOptions,
): ExprValue {
  const evaluator = new AstEvaluator(
    options?.maxSteps ?? MAX_STEPS_DEFAULT,
    options?.maxCallDepth ?? MAX_CALL_DEPTH_DEFAULT,
    options?.resolveGlobal,
  );

  return evaluator.executeProgram(program, globals, options?.configureScope);
}
