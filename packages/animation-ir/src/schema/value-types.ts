import type { IRBezierPath, IRGradientColorStop } from './shape.js';

/**
 * Behavior after the timeline's exclusive end: destroy deactivates, continue advances local time,
 * freeze holds the left-hand limit immediately preceding end, and loop wraps to the start.
 * Empty layer intervals never activate; for positive duration, loop samples start + ((frame - start) % (end - start)).
 */
export const IREndBehavior = {
  Destroy: 'destroy',
  Loop: 'loop',
  Continue: 'continue',
  Freeze: 'freeze',
} as const;

/** Timeline end policy; see the IREndBehavior constants for sampling semantics. */
export type IREndBehavior = (typeof IREndBehavior)[keyof typeof IREndBehavior];

/** Two-dimensional tuple whose coordinate meaning is defined by the owning field. */
export type IRVec2 = [number, number];

/** Three-dimensional tuple whose coordinate meaning is defined by the owning field. */
export type IRVec3 = [number, number, number];

/** Affine map: x' = a*x + c*y + tx, y' = b*x + d*y + ty; identity is [1, 0, 0, 1, 0, 0]. */
export type IRAffineTransform = [a: number, b: number, c: number, d: number, tx: number, ty: number];

/** Straight-alpha sRGB RGBA in 0..1; channels interpolate component-wise in straight-alpha sRGB and composite as premultiplied source-over. */
export type IRColor = [number, number, number, number];

/** Equal endpoints define an empty activation interval; a reversed interval is invalid. */
export interface IRLayerTime {
  /** Inclusive activation frame in the parent Composition frame domain. */
  inFrame: number;
  /** Exclusive deactivation frame in the parent Composition frame domain. */
  outFrame: number;
}

/**
 * Source-time mapping owned by a Precomp instance.
 * Source frame = sourceStartFrame + (parentFrame - inFrame) * sourceFps / (parentFps * stretch).
 * Apply the referenced Composition's end behavior after this mapping. The instance Transform
 * remains in parent frames; referenced Layers are sampled in source frames.
 */
export interface IRPrecompTime extends IRLayerTime {
  /** Referenced Composition frame shown at inFrame. Defaults to its inPoint. */
  sourceStartFrame?: number;
  /** Positive source-time stretch; 2 means half-speed playback. Defaults to 1. */
  stretch?: number;
}

/**
 * Right-handed isotropic pixel 3D space (+X right, +Y down, +Z into screen). For homogeneous column vectors:
 * local = T(position) * Rx(rotation.x) * Ry(rotation.y) * Rz(rotation.z) * S(scale) * T(-anchor);
 * world = parentWorld * local. Positive rotations follow the right-hand rule (+Z is clockwise on screen).
 * Bounds do not add another translation, and anchor is in local pixels, not normalized bounds units.
 */
export interface IRTransform {
  /** Parent-space [x, y, z] in pixels; defaults to [0, 0, 0]. */
  position?: IRAnimatedProperty<IRVec3>;
  /** Layer-local [x, y, z] in pixels; defaults to [0, 0, 0]. */
  anchor?: IRStaticProperty<IRVec3>;
  /** Unitless factors; defaults to [1, 1, 1]. */
  scale?: IRAnimatedProperty<IRVec3>;
  /** Euler degrees; missing axes default to 0. */
  rotation?: IRRotation;
  /** Normalized 0..1 value; defaults to 1. */
  opacity?: IRAnimatedProperty<number>;
}

/**
 * Independently animated Euler degrees in Rx(x) * Ry(y) * Rz(z) column-vector order, interpolated
 * numerically without shortest-angle wrapping. Layer compositing follows Composition painter order.
 */
export interface IRRotation {
  x?: IRAnimatedProperty<number>;
  y?: IRAnimatedProperty<number>;
  z?: IRAnimatedProperty<number>;
}

/**
 * Position-path control offset in pixels (2D handles default dz to 0; missing one-sided handles default to [0, 0, 0]).
 * Temporal progress maps to normalized cubic arc length, extrapolating linearly along unit endpoint tangents on overshoot.
 */
export type IRSpatialTangent = IRVec2 | IRVec3;
/** Property payload; the owning channel determines dimensions, units, topology and valid ranges. */
export type IRPropertyValue =
  | number | IRVec2 | IRVec3 | IRColor | IRAffineTransform
  | IRGradientColorStop[] | IRBezierPath[];

/** Segment-normalized time/value coordinates; x is in 0..1 and y may overshoot. */
export interface IRBezierHandle {
  x: number;
  y: number;
}

/**
 * Tangents belong to the keyframe where they are stored. A segment from `current` to `next` governs
 * `[current.frame, next.frame)` (`frame === next.frame` samples `next.value`); frames before the first
 * or after the last keyframe clamp to the boundary keyframe's `value`.
 * For A -> B, end = A.endValue ?? B.value. Unless A.hold is true, solve C(u).x =
 * (frame - A.frame) / (B.frame - A.frame), where C has controls [0,0], A.outTangent ?? [0,0],
 * B.inTangent ?? [1,1], [1,1]; interpolate each value component using C(u).y.
 * Position-path controls are A.value + (A.spatialOut ?? [0,0,0]) and end + (B.spatialIn ?? [0,0,0]),
 * sampled by normalized arc length. Spatial tangents apply only to transform.position.
 */
export interface IRKeyframe<T extends IRPropertyValue = IRPropertyValue> {
  /** Absolute Composition frame, including subframes; do not add Layer inFrame. */
  frame: number;
  value: T;
  /** Segment end value; may differ from the next keyframe's start value. */
  endValue?: T;
  hold?: boolean;
  inTangent?: IRBezierHandle;
  outTangent?: IRBezierHandle;
  /** Pixel offset from this outgoing segment's start position. */
  spatialOut?: IRSpatialTangent;
  /** Pixel offset from the preceding segment's end position. */
  spatialIn?: IRSpatialTangent;
}

/** Discriminants for constant properties and tracks sampled in Composition frames. */
export const IRPropertyType = {
  Static: 'static',
  Keyframed: 'keyframed',
} as const;

/** A value held constant across the timeline; units and bounds come from the owning channel. */
export interface IRStaticProperty<T extends IRPropertyValue = IRPropertyValue> {
  type: typeof IRPropertyType.Static;
  value: T;
}

/** Keyframes in the owning Composition's frame domain, independent of the Layer activation interval. */
export interface IRKeyframedProperty<T extends IRPropertyValue = IRPropertyValue> {
  type: typeof IRPropertyType.Keyframed;
  /** Non-empty, strictly increasing frames; may extend beyond the Layer interval. */
  keyframes: IRKeyframe<T>[];
}

/** A constant value or keyframed track, discriminated by type; units come from the owning field. */
export type IRAnimatedProperty<T extends IRPropertyValue = IRPropertyValue> =
  IRStaticProperty<T> | IRKeyframedProperty<T>;
