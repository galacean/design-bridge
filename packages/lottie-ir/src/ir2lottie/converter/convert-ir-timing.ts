import {
  IREndBehavior,
  IRPaintType,
  IRShapePrimitiveType,
  type IRAnimatedProperty,
  type IRBezierHandle,
  type IRBezierPath,
  type IRColor,
  type IRComposition,
  type IRGradientColorStop,
  type IRKeyframe,
  type IRLayer,
  type IRPrecompLayer,
  type IRPropertyValue,
  type IRShape,
  type IRShapePaint,
  type IRTransform,
  type IRVec2,
  type IRVec3,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { clampUnit, solveCubicBezierParameterForX } from '../../common/bezier-math';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import type { LottieLayerPreservedData } from '../../preserved-data';
import { roundLottieNumber } from './convert-ir-keyframe';

export interface LottieLayerTiming {
  ip: number;
  op: number;
  st: number;
  sr: number;
  /** Composition frame at which animated properties must freeze when `endBehavior === 'freeze'` extends `op`. */
  freezeAtFrame?: number;
}

/** Maps an IR Layer's activation range and Precomp source-time parameters to Lottie `ip`, `op`, `st`, and `sr`. */
export function convertIRLayerTiming(options: {
  layer: IRLayer;
  parentComposition: IRComposition;
  targetPrecomp?: IRComposition;
  preservedLayerData?: LottieLayerPreservedData;
  layerPath: string;
  diagnostics: ConversionDiagnostic[];
}): LottieLayerTiming {
  const { layer, parentComposition, targetPrecomp, preservedLayerData, layerPath, diagnostics } = options;
  const ip = roundLottieNumber(preservedLayerData?.rawIp ?? layer.time.inFrame);
  let op = roundLottieNumber(preservedLayerData?.rawOp ?? layer.time.outFrame);
  let freezeAtFrame: number | undefined;

  const effectiveEndBehavior = layer.type === 'precomp'
    ? layer.content.endBehavior ?? targetPrecomp?.endBehavior
    : layer.endBehavior ?? IREndBehavior.Destroy;

  const canExtendNonPrecompOp =
    layer.type !== 'precomp' &&
    preservedLayerData?.rawOp == null &&
    layer.time.outFrame > layer.time.inFrame &&
    op < parentComposition.outPoint &&
    (effectiveEndBehavior === IREndBehavior.Freeze || effectiveEndBehavior === IREndBehavior.Continue);

  if (canExtendNonPrecompOp) {
    if (effectiveEndBehavior === IREndBehavior.Freeze) {
      freezeAtFrame = layer.time.outFrame;
    }
    op = roundLottieNumber(parentComposition.outPoint);
  } else if (
    layer.type !== 'null' &&
    effectiveEndBehavior != null &&
    effectiveEndBehavior !== IREndBehavior.Destroy &&
    op < parentComposition.outPoint &&
    !(layer.type === 'precomp' && preservedLayerData?.timeRemap != null)
  ) {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'end-behavior-approximated',
      path: `${layerPath}.endBehavior`,
      sourceId: layer.id,
      feature: `endBehavior:${effectiveEndBehavior}`,
      message:
        `Layer '${layer.name ?? layer.id}' specifies endBehavior '${effectiveEndBehavior}' before the composition ` +
        'outPoint; Lottie deactivates layers at `op` without time remapping.',
    }));
  }

  if (layer.type !== 'precomp') {
    return {
      ip,
      op,
      st: roundLottieNumber(preservedLayerData?.st ?? 0),
      sr: roundLottieNumber(preservedLayerData?.sr ?? 1),
      ...(freezeAtFrame != null && { freezeAtFrame }),
    };
  }

  return convertPrecompTiming(layer, parentComposition, targetPrecomp, preservedLayerData, ip, op);
}

function convertPrecompTiming(
  layer: IRPrecompLayer,
  parentComposition: IRComposition,
  targetPrecomp: IRComposition | undefined,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ip: number,
  op: number,
): LottieLayerTiming {
  if (preservedLayerData?.st != null && preservedLayerData?.sr != null) {
    return {
      ip,
      op,
      st: roundLottieNumber(preservedLayerData.st),
      sr: roundLottieNumber(preservedLayerData.sr),
    };
  }

  const stretch = layer.time.stretch ?? 1;
  const sourceFps = targetPrecomp?.frameRate ?? parentComposition.frameRate;
  const fpsRatio = parentComposition.frameRate / sourceFps;
  const sr = roundLottieNumber(stretch * fpsRatio);
  const sourceStartFrame = layer.time.sourceStartFrame ?? targetPrecomp?.inPoint ?? 0;
  const st = roundLottieNumber(layer.time.inFrame - sourceStartFrame * sr);

  return { ip, op, st, sr };
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec2(a: IRVec2, b: IRVec2, t: number): IRVec2 {
  return [lerpScalar(a[0], b[0], t), lerpScalar(a[1], b[1], t)];
}

function lerpVec3(a: IRVec3, b: IRVec3, t: number): IRVec3 {
  return [lerpScalar(a[0], b[0], t), lerpScalar(a[1], b[1], t), lerpScalar(a[2], b[2], t)];
}

function lerpColor(a: IRColor, b: IRColor, t: number): IRColor {
  return [
    lerpScalar(a[0], b[0], t),
    lerpScalar(a[1], b[1], t),
    lerpScalar(a[2], b[2], t),
    lerpScalar(a[3], b[3], t),
  ];
}

function lerpGradientStops(a: IRGradientColorStop[], b: IRGradientColorStop[], t: number): IRGradientColorStop[] {
  if (a.length !== b.length) {
    return a.map(stop => [...stop] as IRGradientColorStop);
  }

  return a.map((stop, idx) => [
    lerpScalar(stop[0], b[idx][0], t),
    lerpScalar(stop[1], b[idx][1], t),
    lerpScalar(stop[2], b[idx][2], t),
    lerpScalar(stop[3], b[idx][3], t),
    lerpScalar(stop[4], b[idx][4], t),
  ]);
}

function lerpBezierPaths(a: IRBezierPath[], b: IRBezierPath[], t: number): IRBezierPath[] {
  if (a.length !== b.length) {
    return structuredClone(a);
  }

  return a.map((path, pathIdx) => {
    const target = b[pathIdx];

    if (target.points.length !== path.points.length) {
      return structuredClone(path);
    }

    return {
      closed: path.closed,
      points: path.points.map((pt, idx) => ({
        x: lerpScalar(pt.x, target.points[idx].x, t),
        y: lerpScalar(pt.y, target.points[idx].y, t),
      })),
      inTangents: path.inTangents.map((tan, idx) => ({
        x: lerpScalar(tan.x, target.inTangents[idx].x, t),
        y: lerpScalar(tan.y, target.inTangents[idx].y, t),
      })),
      outTangents: path.outTangents.map((tan, idx) => ({
        x: lerpScalar(tan.x, target.outTangents[idx].x, t),
        y: lerpScalar(tan.y, target.outTangents[idx].y, t),
      })),
    };
  });
}

function splitTemporalLeft(
  outTangent: IRBezierHandle | undefined,
  inTangent: IRBezierHandle | undefined,
  tau: number,
): { eased: number; leftOut?: IRBezierHandle; leftIn?: IRBezierHandle } {
  const ox = outTangent?.x ?? 0;
  const oy = outTangent?.y ?? 0;
  const ix = inTangent?.x ?? 1;
  const iy = inTangent?.y ?? 1;

  if (Math.abs(ox - oy) <= 1e-6 && Math.abs(ix - iy) <= 1e-6) {
    return { eased: tau };
  }
  const u = solveCubicBezierParameterForX(ox, ix, tau);
  const ax = u * ox;
  const ay = u * oy;
  const bx = lerpScalar(ox, ix, u);
  const by = lerpScalar(oy, iy, u);
  const cy = lerpScalar(iy, 1, u);
  const dx = lerpScalar(ax, bx, u);
  const dy = lerpScalar(ay, by, u);
  const ey = lerpScalar(by, cy, u);
  const eased = lerpScalar(dy, ey, u);

  if (Math.abs(eased) <= 1e-9) {
    return { eased };
  }

  return {
    eased,
    leftOut: { x: clampUnit(ax / tau), y: ay / eased },
    leftIn: { x: clampUnit(dx / tau), y: dy / eased },
  };
}

function freezeAnimatedPropertyAtFrame<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
  freezeFrame: number,
  interpolate: (start: T, end: T, eased: number) => T,
  cloneValue: (value: T) => T = value => value,
): IRAnimatedProperty<T> | undefined {
  if (property == null || property.type === 'static' || property.keyframes.length === 0) {
    return property;
  }
  const keyframes = property.keyframes;

  if (keyframes[keyframes.length - 1].frame <= freezeFrame + 1e-6) {
    return property;
  }
  if (freezeFrame <= keyframes[0].frame + 1e-6) {
    return { type: 'static', value: cloneValue(keyframes[0].value) };
  }

  let segIdx = 0;

  while (segIdx + 1 < keyframes.length && keyframes[segIdx + 1].frame <= freezeFrame + 1e-6) {
    segIdx++;
  }
  const cur = keyframes[segIdx];
  const next = keyframes[segIdx + 1];
  const prefix = keyframes.slice(0, segIdx);

  if (next == null || freezeFrame <= cur.frame + 1e-6 || cur.hold === true) {
    if (prefix.length === 0) {
      return { type: 'static', value: cloneValue(cur.value) };
    }

    return {
      type: 'keyframed',
      keyframes: [
        ...prefix,
        {
          frame: cur.frame,
          value: cloneValue(cur.value),
          ...(cur.inTangent != null && { inTangent: cur.inTangent }),
          ...(cur.spatialIn != null && { spatialIn: cur.spatialIn }),
        },
      ],
    };
  }

  const tau = (freezeFrame - cur.frame) / (next.frame - cur.frame);
  const { eased, leftOut, leftIn } = splitTemporalLeft(cur.outTangent, next.inTangent, tau);
  const endVal = cur.endValue ?? next.value;
  let midValue: T;
  let leftSpatialOut = cur.spatialOut;
  let leftSpatialIn: IRKeyframe<T>['spatialIn'];

  if (
    Array.isArray(cur.value) &&
    Array.isArray(endVal) &&
    cur.value.length === 3 &&
    endVal.length === 3 &&
    (cur.spatialOut != null || next.spatialIn != null)
  ) {
    const p0 = cur.value as IRVec3;
    const p3 = endVal as IRVec3;
    const so = cur.spatialOut ?? [0, 0, 0];
    const si = next.spatialIn ?? [0, 0, 0];
    const p1: IRVec3 = [p0[0] + so[0], p0[1] + so[1], p0[2] + (so[2] ?? 0)];
    const p2: IRVec3 = [p3[0] + si[0], p3[1] + si[1], p3[2] + (si[2] ?? 0)];
    const p01 = lerpVec3(p0, p1, eased);
    const p12 = lerpVec3(p1, p2, eased);
    const p23 = lerpVec3(p2, p3, eased);
    const p012 = lerpVec3(p01, p12, eased);
    const p123 = lerpVec3(p12, p23, eased);
    const pMid = lerpVec3(p012, p123, eased);

    midValue = pMid as unknown as T;
    leftSpatialOut = [p01[0] - p0[0], p01[1] - p0[1], p01[2] - p0[2]];
    leftSpatialIn = [p012[0] - pMid[0], p012[1] - pMid[1], p012[2] - pMid[2]];
  } else {
    midValue = interpolate(cur.value, endVal, eased);
  }

  const trimmedCur: IRKeyframe<T> = {
    frame: cur.frame,
    value: cloneValue(cur.value),
    ...(cur.inTangent != null && { inTangent: cur.inTangent }),
    ...(leftOut != null && { outTangent: leftOut }),
    ...(cur.spatialIn != null && { spatialIn: cur.spatialIn }),
    ...(leftSpatialOut != null && { spatialOut: leftSpatialOut }),
  };
  const terminal: IRKeyframe<T> = {
    frame: freezeFrame,
    value: midValue,
    ...(leftIn != null && { inTangent: leftIn }),
    ...(leftSpatialIn != null && { spatialIn: leftSpatialIn }),
  };

  return { type: 'keyframed', keyframes: [...prefix, trimmedCur, terminal] };
}

function freezeScalar(prop: IRAnimatedProperty<number> | undefined, frame: number): IRAnimatedProperty<number> | undefined {
  return freezeAnimatedPropertyAtFrame(prop, frame, lerpScalar);
}

function freezeVec2(prop: IRAnimatedProperty<IRVec2> | undefined, frame: number): IRAnimatedProperty<IRVec2> | undefined {
  return freezeAnimatedPropertyAtFrame(prop, frame, lerpVec2, v => [v[0], v[1]]);
}

function freezeVec3(prop: IRAnimatedProperty<IRVec3> | undefined, frame: number): IRAnimatedProperty<IRVec3> | undefined {
  return freezeAnimatedPropertyAtFrame(prop, frame, lerpVec3, v => [v[0], v[1], v[2]]);
}

function freezeColor(prop: IRAnimatedProperty<IRColor> | undefined, frame: number): IRAnimatedProperty<IRColor> | undefined {
  return freezeAnimatedPropertyAtFrame(prop, frame, lerpColor, v => [v[0], v[1], v[2], v[3]]);
}

/** Clamps all animated `IRTransform` channels at `freezeFrame` so extended Lottie `op` holds the pre-end state. */
export function freezeIRTransformAtFrame(
  transform: IRTransform | undefined,
  freezeFrame: number | undefined,
): IRTransform | undefined {
  if (transform == null || freezeFrame == null) {
    return transform;
  }

  const position = freezeVec3(transform.position, freezeFrame);
  const scale = freezeVec3(transform.scale, freezeFrame);
  const opacity = freezeScalar(transform.opacity, freezeFrame);
  const rot = transform.rotation;
  const rotation = rot == null
    ? undefined
    : {
        ...(rot.x != null && { x: freezeScalar(rot.x, freezeFrame) }),
        ...(rot.y != null && { y: freezeScalar(rot.y, freezeFrame) }),
        ...(rot.z != null && { z: freezeScalar(rot.z, freezeFrame) }),
      };

  if (
    position === transform.position &&
    scale === transform.scale &&
    opacity === transform.opacity &&
    (rot == null || (rotation?.x === rot.x && rotation?.y === rot.y && rotation?.z === rot.z))
  ) {
    return transform;
  }

  return {
    ...transform,
    ...(position != null && { position }),
    ...(scale != null && { scale }),
    ...(opacity != null && { opacity }),
    ...(rotation != null && { rotation }),
  };
}

function freezeShapePaintAtFrame(paint: IRShapePaint, frame: number): IRShapePaint {
  const opacity = freezeScalar(paint.opacity, frame);

  switch (paint.type) {
    case IRPaintType.Solid: {
      const color = freezeColor(paint.color, frame)!;

      return color === paint.color && opacity === paint.opacity ? paint : { ...paint, color, ...(opacity != null && { opacity }) };
    }
    case IRPaintType.LinearGradient:
    case IRPaintType.RadialGradient:
    case IRPaintType.AngularGradient: {
      const gradientStart = freezeVec2(paint.gradientStart, frame)!;
      const gradientEnd = freezeVec2(paint.gradientEnd, frame)!;
      const gradientStops = freezeAnimatedPropertyAtFrame(
        paint.gradientStops,
        frame,
        lerpGradientStops,
        stops => stops.map(stop => [...stop] as IRGradientColorStop),
      )!;

      if (
        gradientStart === paint.gradientStart &&
        gradientEnd === paint.gradientEnd &&
        gradientStops === paint.gradientStops &&
        opacity === paint.opacity
      ) {
        return paint;
      }

      return { ...paint, gradientStart, gradientEnd, gradientStops, ...(opacity != null && { opacity }) };
    }
    case IRPaintType.Texture:
      return opacity === paint.opacity ? paint : { ...paint, ...(opacity != null && { opacity }) };
  }
}

/** Clamps all animated `IRShape` channels at `freezeFrame` so extended Lottie `op` holds the pre-end state. */
export function freezeIRShapesAtFrame(shapes: IRShape[], freezeFrame: number | undefined): IRShape[] {
  if (freezeFrame == null) {
    return shapes;
  }

  let changed = false;
  const result = shapes.map(shape => {
    const position = freezeVec2(shape.position, freezeFrame)!;
    const fills = shape.fills.map(fill => freezeShapePaintAtFrame(fill, freezeFrame));
    const fillsChanged = fills.some((fill, idx) => fill !== shape.fills[idx]);
    const strokes = shape.strokes.map(stroke => {
      const paint = freezeShapePaintAtFrame(stroke.paint, freezeFrame);
      const width = freezeScalar(stroke.width, freezeFrame)!;

      return paint === stroke.paint && width === stroke.width ? stroke : { ...stroke, paint, width };
    });
    const strokesChanged = strokes.some((stroke, idx) => stroke !== shape.strokes[idx]);
    const trim = shape.trimPath;
    const trimPath = trim == null
      ? undefined
      : {
          ...trim,
          ...(trim.start != null && { start: freezeScalar(trim.start, freezeFrame) }),
          ...(trim.end != null && { end: freezeScalar(trim.end, freezeFrame) }),
          ...(trim.offset != null && { offset: freezeScalar(trim.offset, freezeFrame) }),
        };
    const trimChanged =
      trim != null &&
      (trimPath?.start !== trim.start || trimPath?.end !== trim.end || trimPath?.offset !== trim.offset);
    let nextShape: IRShape = shape;

    switch (shape.primitiveType) {
      case IRShapePrimitiveType.Custom: {
        const customPaths = freezeAnimatedPropertyAtFrame(
          shape.customPaths,
          freezeFrame,
          lerpBezierPaths,
          paths => structuredClone(paths),
        )!;

        if (customPaths !== shape.customPaths) {
          nextShape = { ...shape, customPaths };
        }

        break;
      }
      case IRShapePrimitiveType.Rectangle: {
        const width = freezeScalar(shape.width, freezeFrame)!;
        const height = freezeScalar(shape.height, freezeFrame)!;
        const cornerRadius = freezeScalar(shape.cornerRadius, freezeFrame);

        if (width !== shape.width || height !== shape.height || cornerRadius !== shape.cornerRadius) {
          nextShape = { ...shape, width, height, ...(cornerRadius != null && { cornerRadius }) };
        }

        break;
      }
      case IRShapePrimitiveType.Ellipse: {
        const xRadius = freezeScalar(shape.xRadius, freezeFrame)!;
        const yRadius = freezeScalar(shape.yRadius, freezeFrame)!;

        if (xRadius !== shape.xRadius || yRadius !== shape.yRadius) {
          nextShape = { ...shape, xRadius, yRadius };
        }

        break;
      }
      case IRShapePrimitiveType.Polygon: {
        const radius = freezeScalar(shape.radius, freezeFrame)!;
        const roundness = freezeScalar(shape.roundness, freezeFrame);

        if (radius !== shape.radius || roundness !== shape.roundness) {
          nextShape = { ...shape, radius, ...(roundness != null && { roundness }) };
        }

        break;
      }
      case IRShapePrimitiveType.Star: {
        const innerRadius = freezeScalar(shape.innerRadius, freezeFrame)!;
        const outerRadius = freezeScalar(shape.outerRadius, freezeFrame)!;
        const innerRoundness = freezeScalar(shape.innerRoundness, freezeFrame);
        const outerRoundness = freezeScalar(shape.outerRoundness, freezeFrame);

        if (
          innerRadius !== shape.innerRadius ||
          outerRadius !== shape.outerRadius ||
          innerRoundness !== shape.innerRoundness ||
          outerRoundness !== shape.outerRoundness
        ) {
          nextShape = {
            ...shape,
            innerRadius,
            outerRadius,
            ...(innerRoundness != null && { innerRoundness }),
            ...(outerRoundness != null && { outerRoundness }),
          };
        }

        break;
      }
    }

    if (nextShape !== shape || position !== shape.position || fillsChanged || strokesChanged || trimChanged) {
      changed = true;

      return {
        ...nextShape,
        position,
        fills: fillsChanged ? fills : nextShape.fills,
        strokes: strokesChanged ? strokes : nextShape.strokes,
        ...(trimPath != null && { trimPath: trimChanged ? trimPath : trim }),
      };
    }

    return shape;
  });

  return changed ? result : shapes;
}
