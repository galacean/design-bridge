import type {
  IRAnimatedProperty, IRBezierHandle, IRBezierPath, IRColor,
  IRGradientColorStop, IRKeyframe, IRPropertyValue, IRVec2,
} from '@galacean/animation-ir';
import type { Shape } from '@lottie-animation-community/lottie-types';
import { clampUnit } from '../../common/bezier-math';
import {
  parseLottieAxisBezierHandle,
  parseMultiAxisLottieKeyframes,
} from './parse-lottie-multi-axis-keyframes';
import { asRecord, isFiniteNumber, isKeyframedProperty } from './parse-lottie-property';

export interface ParsedLottieGroupTransform {
  px: IRAnimatedProperty<number>;
  py: IRAnimatedProperty<number>;
  ax: IRAnimatedProperty<number>;
  ay: IRAnimatedProperty<number>;
  sx: IRAnimatedProperty<number>;
  sy: IRAnimatedProperty<number>;
  rotationDeg: IRAnimatedProperty<number>;
  skewDeg: IRAnimatedProperty<number>;
  skewAxisDeg: IRAnimatedProperty<number>;
  opacity: IRAnimatedProperty<number>;
}

function isLottieKeyframeList(value: unknown): value is Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  const first = asRecord(value[0]);

  return first != null && isFiniteNumber(first['t']) && ('s' in first || 'e' in first || first['h'] === 1);
}

function parseBezierHandle(rawHandle: unknown, axisIndex = 0): IRBezierHandle | undefined {
  return parseLottieAxisBezierHandle(rawHandle, axisIndex);
}

function readAxisValue(raw: unknown, axisIndex: number): number | undefined {
  if (isFiniteNumber(raw)) {
    return axisIndex === 0 ? raw : undefined;
  }
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const list = raw as unknown[];
  const candidate = list[axisIndex] ?? (axisIndex === 0 ? list[0] : undefined);

  return isFiniteNumber(candidate) ? candidate : undefined;
}

function deduplicateKeyframesByFrame<T extends IRPropertyValue>(keyframes: IRKeyframe<T>[]): IRKeyframe<T>[] {
  if (keyframes.length <= 1) {
    return keyframes;
  }
  const sorted = [...keyframes].sort((left, right) => left.frame - right.frame);
  const result: IRKeyframe<T>[] = [];

  for (const kf of sorted) {
    if (result.length > 0 && Math.abs(kf.frame - result[result.length - 1].frame) <= 1e-6) {
      result[result.length - 1] = {
        ...kf,
        ...(result[result.length - 1].inTangent != null && { inTangent: result[result.length - 1].inTangent }),
      };
    } else {
      result.push(kf);
    }
  }

  return result;
}

function readLottieKeyframeList<T extends IRPropertyValue>(
  rawKeyframes: Record<string, unknown>[],
  reader: (raw: unknown) => T | undefined,
  axisIndex = 0,
): IRKeyframe<T>[] {
  const keyframes: IRKeyframe<T>[] = [];
  let previousEndValue: T | undefined;
  let pendingInTangent: IRBezierHandle | undefined;

  for (const rawEntry of rawKeyframes) {
    const record = asRecord(rawEntry);
    const t = record?.['t'];

    if (!isFiniteNumber(t)) {
      continue;
    }
    const startVal = record != null && 's' in record
      ? reader(record['s'])
      : previousEndValue;

    if (startVal === undefined) {
      pendingInTangent = undefined;
      continue;
    }
    const hold = record?.['h'] === 1;
    const explicitEnd = !hold && record != null && 'e' in record ? reader(record['e']) : undefined;
    const outTangent = !hold ? parseBezierHandle(record?.['o'], axisIndex) : undefined;
    const currentInTangent = pendingInTangent;

    keyframes.push({
      frame: t,
      value: startVal,
      ...(explicitEnd !== undefined && { endValue: explicitEnd }),
      ...(hold && { hold: true }),
      ...(currentInTangent != null && { inTangent: currentInTangent }),
      ...(outTangent != null && { outTangent }),
    });

    previousEndValue = explicitEnd ?? startVal;
    pendingInTangent = !hold ? parseBezierHandle(record?.['i'], axisIndex) : undefined;
  }

  const deduped = deduplicateKeyframesByFrame(keyframes);

  if (deduped.length > 0) {
    const last = deduped[deduped.length - 1];

    delete last.endValue;
    delete last.outTangent;
    delete last.hold;
  }

  return deduped;
}

/** Parses a Lottie scalar `AnimatedProperty.Value` into an `IRAnimatedProperty<number>`. */
export function parseLottieAnimatedScalar(
  prop: unknown,
  defaultValue: number,
  scaleFactor = 1,
  clampFn?: (value: number) => number,
): IRAnimatedProperty<number> {
  return parseLottieAnimatedAxis(prop, 0, defaultValue, scaleFactor, clampFn);
}

/** Parses one axis (`0 = x`, `1 = y`) of a Lottie scalar or multi-dimensional property into `IRAnimatedProperty<number>`. */
export function parseLottieAnimatedAxis(
  prop: unknown,
  axisIndex: number,
  defaultValue: number,
  scaleFactor = 1,
  clampFn?: (value: number) => number,
): IRAnimatedProperty<number> {
  const applyTransform = (raw: number): number => {
    const scaled = raw * scaleFactor;

    return clampFn != null ? clampFn(scaled) : scaled;
  };
  const record = asRecord(prop);

  if (record == null) {
    return { type: 'static', value: applyTransform(defaultValue) };
  }
  const rawK = record['k'];

  if (isKeyframedProperty(record) || isLottieKeyframeList(rawK)) {
    if (!Array.isArray(rawK)) {
      return { type: 'static', value: applyTransform(defaultValue) };
    }
    const keyframes = readLottieKeyframeList<number>(
      rawK as Record<string, unknown>[],
      raw => {
        const val = readAxisValue(raw, axisIndex);

        return val != null ? applyTransform(val) : undefined;
      },
      axisIndex,
    );

    if (keyframes.length === 0) {
      return { type: 'static', value: applyTransform(defaultValue) };
    }
    if (
      keyframes.length === 1 ||
      keyframes.every(kf =>
        Math.abs(kf.value - keyframes[0].value) <= 1e-9 &&
        (kf.endValue == null || Math.abs(kf.endValue - keyframes[0].value) <= 1e-9))
    ) {
      return { type: 'static', value: keyframes[0].value };
    }

    return { type: 'keyframed', keyframes };
  }

  const staticVal = readAxisValue(rawK, axisIndex);

  return {
    type: 'static',
    value: staticVal != null ? applyTransform(staticVal) : applyTransform(defaultValue),
  };
}

/** Reads the initial scalar value of a static or keyframed Lottie property (e.g. `pt` point count). */
export function readInitialLottieScalar(prop: unknown, defaultValue: number): number {
  const parsed = parseLottieAnimatedScalar(prop, defaultValue);

  return parsed.type === 'static' ? parsed.value : (parsed.keyframes[0]?.value ?? defaultValue);
}

/** Parses a 2D Lottie vector/position property into `IRAnimatedProperty<IRVec2>`. */
export function parseLottieAnimatedVec2(
  prop: unknown,
  defaultValue: readonly [number, number],
  scaleX = 1,
  scaleY = 1,
): IRAnimatedProperty<IRVec2> {
  const mapPair = (raw: unknown): IRVec2 | undefined => {
    if (!Array.isArray(raw) || raw.length < 2 || !isFiniteNumber(raw[0]) || !isFiniteNumber(raw[1])) {
      return undefined;
    }

    return [raw[0] * scaleX, raw[1] * scaleY];
  };
  const record = asRecord(prop);

  if (record == null) {
    return { type: 'static', value: [defaultValue[0] * scaleX, defaultValue[1] * scaleY] };
  }
  const rawK = record['k'];

  if (isKeyframedProperty(record) || isLottieKeyframeList(rawK)) {
    if (!Array.isArray(rawK)) {
      return { type: 'static', value: [defaultValue[0] * scaleX, defaultValue[1] * scaleY] };
    }
    const keyframes = parseMultiAxisLottieKeyframes<IRVec2>({
      rawKeyframes: rawK,
      dimensions: 2,
      reader: mapPair,
    }) ?? [];

    if (keyframes.length === 0) {
      return { type: 'static', value: [defaultValue[0] * scaleX, defaultValue[1] * scaleY] };
    }
    if (
      keyframes.length === 1 ||
      keyframes.every(kf =>
        Math.abs(kf.value[0] - keyframes[0].value[0]) <= 1e-9 &&
        Math.abs(kf.value[1] - keyframes[0].value[1]) <= 1e-9 &&
        (
          kf.endValue == null ||
          (Math.abs(kf.endValue[0] - keyframes[0].value[0]) <= 1e-9 &&
            Math.abs(kf.endValue[1] - keyframes[0].value[1]) <= 1e-9)
        ))
    ) {
      return { type: 'static', value: keyframes[0].value };
    }

    return { type: 'keyframed', keyframes };
  }

  const pair = mapPair(rawK);

  return {
    type: 'static',
    value: pair ?? [defaultValue[0] * scaleX, defaultValue[1] * scaleY],
  };
}

/** Parses a Lottie `0..100` opacity property into normalized `[0, 1]` `IRAnimatedProperty<number>`. */
export function parseLottieAnimatedOpacity(prop: unknown, defaultPercent = 100): IRAnimatedProperty<number> {
  return parseLottieAnimatedScalar(prop, defaultPercent, 0.01, clampUnit);
}

function normalizeLottieColorArray(raw: unknown, alphaScale = 1): IRColor | undefined {
  if (!Array.isArray(raw) || raw.length < 3 || !isFiniteNumber(raw[0]) || !isFiniteNumber(raw[1]) || !isFiniteNumber(raw[2])) {
    return undefined;
  }
  const maxRgb = Math.max(raw[0], raw[1], raw[2]);
  const rgbDivisor = maxRgb > 1 ? 255 : 1;
  const rawAlpha = isFiniteNumber(raw[3]) ? (raw[3] > 1 ? raw[3] / 255 : raw[3]) : 1;

  return [
    clampUnit(raw[0] / rgbDivisor),
    clampUnit(raw[1] / rgbDivisor),
    clampUnit(raw[2] / rgbDivisor),
    clampUnit(rawAlpha * alphaScale),
  ];
}

/** Parses a Lottie `AnimatedProperty.Color` into `IRAnimatedProperty<IRColor>`. */
export function parseLottieAnimatedSolidColor(
  prop: unknown,
  staticOpacityScale = 1,
): IRAnimatedProperty<IRColor> {
  const defaultColor: IRColor = [0, 0, 0, clampUnit(staticOpacityScale)];
  const record = asRecord(prop);

  if (record == null) {
    return { type: 'static', value: defaultColor };
  }
  const rawK = record['k'];

  if (isKeyframedProperty(record) || isLottieKeyframeList(rawK)) {
    if (!Array.isArray(rawK)) {
      return { type: 'static', value: defaultColor };
    }
    const keyframes = readLottieKeyframeList<IRColor>(
      rawK as Record<string, unknown>[],
      raw => normalizeLottieColorArray(raw, staticOpacityScale),
      0,
    );

    if (keyframes.length === 0) {
      return { type: 'static', value: defaultColor };
    }
    if (
      keyframes.length === 1 ||
      keyframes.every(kf =>
        kf.value.every((ch, i) => Math.abs(ch - keyframes[0].value[i]) <= 1e-6) &&
        (kf.endValue == null || kf.endValue.every((ch, i) => Math.abs(ch - keyframes[0].value[i]) <= 1e-6)))
    ) {
      return { type: 'static', value: keyframes[0].value };
    }

    return { type: 'keyframed', keyframes };
  }

  return {
    type: 'static',
    value: normalizeLottieColorArray(rawK, staticOpacityScale) ?? defaultColor,
  };
}

function readRawBezierObject(raw: unknown): IRBezierPath | undefined {
  const candidate = Array.isArray(raw) ? asRecord(raw[0]) : asRecord(raw);

  if (candidate == null || !Array.isArray(candidate['v']) || candidate['v'].length === 0) {
    return undefined;
  }
  const vertices = candidate['v'] as unknown[];
  const rawIn = Array.isArray(candidate['i']) ? candidate['i'] : [];
  const rawOut = Array.isArray(candidate['o']) ? candidate['o'] : [];
  const closed = candidate['c'] === true;

  const points: Array<{ x: number; y: number }> = [];
  const inTangents: Array<{ x: number; y: number }> = [];
  const outTangents: Array<{ x: number; y: number }> = [];

  for (let idx = 0; idx < vertices.length; idx++) {
    const v = vertices[idx];

    if (!Array.isArray(v) || !isFiniteNumber(v[0]) || !isFiniteNumber(v[1])) {
      return undefined;
    }
    points.push({ x: v[0], y: v[1] });

    const inPt = Array.isArray(rawIn[idx]) ? (rawIn[idx] as unknown[]) : undefined;
    const outPt = Array.isArray(rawOut[idx]) ? (rawOut[idx] as unknown[]) : undefined;
    const inX = inPt?.[0];
    const inY = inPt?.[1];
    const outX = outPt?.[0];
    const outY = outPt?.[1];

    inTangents.push({
      x: isFiniteNumber(inX) ? inX : 0,
      y: isFiniteNumber(inY) ? inY : 0,
    });
    outTangents.push({
      x: isFiniteNumber(outX) ? outX : 0,
      y: isFiniteNumber(outY) ? outY : 0,
    });
  }

  return { points, inTangents, outTangents, closed };
}

function haveSameBezierTopology(left: IRBezierPath, right: IRBezierPath): boolean {
  return left.closed === right.closed && left.points.length === right.points.length;
}

function areBezierPathsEqual(left: IRBezierPath, right: IRBezierPath): boolean {
  if (!haveSameBezierTopology(left, right)) {
    return false;
  }
  for (let i = 0; i < left.points.length; i++) {
    if (
      Math.abs(left.points[i].x - right.points[i].x) > 1e-6 ||
      Math.abs(left.points[i].y - right.points[i].y) > 1e-6 ||
      Math.abs(left.inTangents[i].x - right.inTangents[i].x) > 1e-6 ||
      Math.abs(left.inTangents[i].y - right.inTangents[i].y) > 1e-6 ||
      Math.abs(left.outTangents[i].x - right.outTangents[i].x) > 1e-6 ||
      Math.abs(left.outTangents[i].y - right.outTangents[i].y) > 1e-6
    ) {
      return false;
    }
  }

  return true;
}

/** Parses a static or animated Lottie `sh.ks` property into an unscaled `IRAnimatedProperty<IRBezierPath[]>`. */
export function parseLottieAnimatedBezierPath(ksProp: unknown): IRAnimatedProperty<IRBezierPath[]> | undefined {
  const record = asRecord(ksProp);

  if (record == null || !('k' in record)) {
    return undefined;
  }
  const rawK = record['k'];

  if (isKeyframedProperty(record) || isLottieKeyframeList(rawK)) {
    if (!Array.isArray(rawK)) {
      return undefined;
    }
    const singleKeyframes = readLottieKeyframeList<IRBezierPath[]>(
      rawK as Record<string, unknown>[],
      raw => {
        const parsed = readRawBezierObject(raw);

        return parsed != null ? [parsed] : undefined;
      },
      0,
    );

    if (singleKeyframes.length === 0) {
      return undefined;
    }
    const firstPath = singleKeyframes[0].value[0];

    if (
      singleKeyframes.length === 1 ||
      singleKeyframes.every(kf =>
        areBezierPathsEqual(kf.value[0], firstPath) &&
        (kf.endValue == null || areBezierPathsEqual(kf.endValue[0], firstPath)))
    ) {
      return { type: 'static', value: [firstPath] };
    }

    const keyframes: IRKeyframe<IRBezierPath[]>[] = singleKeyframes.map((kf, index) => {
      const next = singleKeyframes[index + 1];
      const segTarget = kf.endValue?.[0] ?? next?.value[0];
      const forceHold = kf.hold === true || (segTarget != null && !haveSameBezierTopology(kf.value[0], segTarget));

      return {
        frame: kf.frame,
        value: kf.value,
        ...(kf.endValue != null && !forceHold && { endValue: kf.endValue }),
        ...(forceHold && { hold: true }),
        ...(kf.inTangent != null && { inTangent: kf.inTangent }),
        ...(kf.outTangent != null && { outTangent: kf.outTangent }),
      };
    });

    return { type: 'keyframed', keyframes };
  }

  const staticPath = readRawBezierObject(rawK);

  return staticPath != null ? { type: 'static', value: [staticPath] } : undefined;
}

/** Parses all transform channels of a Lottie `Shape.Transform` (`ty: 'tr'`) item. */
export function parseLottieGroupTransform(tr: Shape.Transform): ParsedLottieGroupTransform {
  const rawRot = 'r' in tr ? tr.r : ('rz' in tr ? tr.rz : undefined);

  return {
    px: parseLottieAnimatedAxis(tr.p, 0, 0, 1),
    py: parseLottieAnimatedAxis(tr.p, 1, 0, 1),
    ax: parseLottieAnimatedAxis(tr.a, 0, 0, 1),
    ay: parseLottieAnimatedAxis(tr.a, 1, 0, 1),
    sx: parseLottieAnimatedAxis(tr.s, 0, 100, 0.01),
    sy: parseLottieAnimatedAxis(tr.s, 1, 100, 0.01),
    rotationDeg: parseLottieAnimatedScalar(rawRot, 0, 1),
    skewDeg: parseLottieAnimatedScalar('sk' in tr ? tr.sk : undefined, 0, 1),
    skewAxisDeg: parseLottieAnimatedScalar('sa' in tr ? tr.sa : undefined, 0, 1),
    opacity: parseLottieAnimatedOpacity(tr.o, 100),
  };
}

interface ParsedColorStop {
  pos: number;
  r: number;
  g: number;
  b: number;
}

interface ParsedAlphaStop {
  pos: number;
  a: number;
}

function sampleColorAtPos(stops: readonly ParsedColorStop[], pos: number): [number, number, number] {
  if (stops.length === 0) {
    return [0, 0, 0];
  }
  if (stops.length === 1 || pos <= stops[0].pos) {
    return [stops[0].r, stops[0].g, stops[0].b];
  }
  const last = stops[stops.length - 1];

  if (pos >= last.pos) {
    return [last.r, last.g, last.b];
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const left = stops[i];
    const right = stops[i + 1];

    if (pos >= left.pos && pos <= right.pos) {
      const span = right.pos - left.pos;
      const t = span > 1e-9 ? (pos - left.pos) / span : 0;

      return [
        left.r + (right.r - left.r) * t,
        left.g + (right.g - left.g) * t,
        left.b + (right.b - left.b) * t,
      ];
    }
  }

  return [last.r, last.g, last.b];
}

function sampleAlphaAtPos(stops: readonly ParsedAlphaStop[], pos: number): number {
  if (stops.length === 0) {
    return 1;
  }
  if (stops.length === 1 || pos <= stops[0].pos) {
    return stops[0].a;
  }
  const last = stops[stops.length - 1];

  if (pos >= last.pos) {
    return last.a;
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const left = stops[i];
    const right = stops[i + 1];

    if (pos >= left.pos && pos <= right.pos) {
      const span = right.pos - left.pos;
      const t = span > 1e-9 ? (pos - left.pos) / span : 0;

      return left.a + (right.a - left.a) * t;
    }
  }

  return last.a;
}

/**
 * Parses Lottie gradient `g` (`{ p, k }`), merging color and opacity stops by stop position
 * via linear interpolation rather than pairing arrays by index.
 */
export function convertLottieGradientStops(
  gradientColors: unknown,
  opacityScale = 1,
): { stops: IRGradientColorStop[]; isAnimated: boolean } {
  const gRecord = asRecord(gradientColors);

  if (gRecord == null) {
    return { stops: [], isAnimated: false };
  }
  const pCount = isFiniteNumber(gRecord['p']) ? Math.max(0, Math.floor(gRecord['p'])) : 0;
  const kWrapper = asRecord(gRecord['k']);
  const rawK = kWrapper != null ? kWrapper['k'] : gRecord['k'];
  const isAnimated = (kWrapper != null && isKeyframedProperty(kWrapper)) || isLottieKeyframeList(rawK);
  let flatArray: number[] | undefined;

  if (isAnimated && Array.isArray(rawK) && rawK.length > 0) {
    const firstKf = asRecord(rawK[0]);
    const sVal = firstKf?.['s'];

    if (Array.isArray(sVal) && sVal.every(isFiniteNumber)) {
      flatArray = sVal;
    }
  } else if (Array.isArray(rawK) && rawK.every(isFiniteNumber)) {
    flatArray = rawK;
  }

  if (flatArray == null || flatArray.length < 4) {
    return { stops: [], isAnimated };
  }

  const colorCount = pCount > 0
    ? Math.min(pCount, Math.floor(flatArray.length / 4))
    : Math.floor(flatArray.length / 4);
  const colorStops: ParsedColorStop[] = [];

  for (let i = 0; i < colorCount; i++) {
    const base = i * 4;

    colorStops.push({
      pos: clampUnit(flatArray[base]),
      r: clampUnit(flatArray[base + 1]),
      g: clampUnit(flatArray[base + 2]),
      b: clampUnit(flatArray[base + 3]),
    });
  }
  colorStops.sort((a, b) => a.pos - b.pos);

  const alphaStart = colorCount * 4;
  const alphaStops: ParsedAlphaStop[] = [];

  for (let idx = alphaStart; idx + 1 < flatArray.length; idx += 2) {
    alphaStops.push({
      pos: clampUnit(flatArray[idx]),
      a: clampUnit(flatArray[idx + 1]),
    });
  }
  alphaStops.sort((a, b) => a.pos - b.pos);

  if (alphaStops.length === 0) {
    return {
      stops: colorStops.map(stop => [stop.pos, stop.r, stop.g, stop.b, clampUnit(opacityScale)]),
      isAnimated,
    };
  }

  const candidatePositions = [
    ...colorStops.map(stop => stop.pos),
    ...alphaStops.map(stop => stop.pos),
  ].sort((a, b) => a - b);
  const mergedPositions: number[] = [];

  for (const pos of candidatePositions) {
    if (mergedPositions.length === 0 || pos - mergedPositions[mergedPositions.length - 1] > 1e-5) {
      mergedPositions.push(pos);
    }
  }

  return {
    stops: mergedPositions.map(pos => {
      const [r, g, b] = sampleColorAtPos(colorStops, pos);
      const a = sampleAlphaAtPos(alphaStops, pos);

      return [pos, clampUnit(r), clampUnit(g), clampUnit(b), clampUnit(a * opacityScale)];
    }),
    isAnimated,
  };
}
