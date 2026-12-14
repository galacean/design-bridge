import type { IRBlendMode, IRImageSourceRect } from './layer.js';
import type { IRGradientColorStop } from './shape.js';
import type { IRColor, IRVec2, IRVec3 } from './value-types.js';

/** Discriminants for particle scalars: fixed values, uniform random ranges and normalized progress curves. */
export const IRParticleExpressionType = {
  Constant: 'constant',
  RandomBetweenConstants: 'randomBetweenConstants',
  Curve: 'curve',
} as const;

/** Discriminant used to narrow `IRParticleScalarExpression`. */
export type IRParticleExpressionType = (typeof IRParticleExpressionType)[keyof typeof IRParticleExpressionType];

/** Source-neutral scalar used by particle parameters. */
export type IRParticleScalarExpression =
  | IRParticleConstantExpression
  | IRParticleRandomBetweenConstantsExpression
  | IRParticleCurveExpression;

/** Fixed particle parameter; units and valid ranges are defined by the field using the expression. */
export interface IRParticleConstantExpression {
  type: typeof IRParticleExpressionType.Constant;
  value: number;
}

/** A value sampled uniformly from the inclusive `min..max` range. */
export interface IRParticleRandomBetweenConstantsExpression {
  type: typeof IRParticleExpressionType.RandomBetweenConstants;
  min: number;
  max: number;
}

/** Emitter start delay expression sampled once per emission cycle (non-negative Composition frames). */
export type IRParticleStartDelayExpression =
  | IRParticleConstantExpression
  | IRParticleRandomBetweenConstantsExpression;

/** Absolute curve coordinate; Bezier controls may extend beyond the keyframe progress and value ranges. */
export interface IRParticleCurvePoint {
  /** Normalized 0..1 progress (emitter cycle for birth curves, particle age for lifetime modifiers). */
  progress: number;
  value: number;
}

/**
 * A keyframe on a normalized 0..1 parameter curve. Controls use absolute curve coordinates.
 * `hold` describes the outgoing segment; otherwise controls select Bezier interpolation and
 * a segment without controls is linear.
 * Segment A -> B uses A.outControl and B.inControl; solve the cubic's progress coordinate
 * before reading its value.
 */
export interface IRParticleCurveKeyframe extends IRParticleCurvePoint {
  hold?: boolean;
  inControl?: IRParticleCurvePoint;
  outControl?: IRParticleCurvePoint;
}

/** Non-empty curve with strictly increasing keyframe progress in [0, 1]. */
export interface IRParticleCurveExpression {
  type: typeof IRParticleExpressionType.Curve;
  keyframes: IRParticleCurveKeyframe[];
}

/** Discriminants for initial particle color expressions. */
export const IRParticleColorExpressionType = {
  Constant: 'constant',
  RandomBetweenColors: 'randomBetweenColors',
  RandomFromPalette: 'randomFromPalette',
  Gradient: 'gradient',
} as const;

/** Discriminant used to narrow `IRParticleColorExpression`. */
export type IRParticleColorExpressionType =
  (typeof IRParticleColorExpressionType)[keyof typeof IRParticleColorExpressionType];

/** Fixed straight-alpha sRGB particle color. */
export interface IRParticleConstantColorExpression {
  type: typeof IRParticleColorExpressionType.Constant;
  color: IRColor;
}

/** Uniformly interpolates between `min` and `max` component-wise in straight-alpha sRGB using one random draw. */
export interface IRParticleRandomBetweenColorsExpression {
  type: typeof IRParticleColorExpressionType.RandomBetweenColors;
  min: IRColor;
  max: IRColor;
}

/** Samples one color with equal probability from a non-empty straight-alpha sRGB palette. */
export interface IRParticleRandomFromPaletteExpression {
  type: typeof IRParticleColorExpressionType.RandomFromPalette;
  colors: IRColor[];
}

/** Evaluates a straight-alpha sRGB color ramp component-wise at normalized emitter cycle progress in [0, 1]. */
export interface IRParticleGradientColorExpression {
  type: typeof IRParticleColorExpressionType.Gradient;
  stops: IRGradientColorStop[];
}

/** Birth color expression for emitted particles. */
export type IRParticleColorExpression =
  | IRParticleConstantColorExpression
  | IRParticleRandomBetweenColorsExpression
  | IRParticleRandomFromPaletteExpression
  | IRParticleGradientColorExpression;

/** Per-axis scalar expressions; at least one axis must be present when the container object is specified. */
export interface IRParticleAxisExpressions {
  x?: IRParticleScalarExpression;
  y?: IRParticleScalarExpression;
  z?: IRParticleScalarExpression;
}

/**
 * Uniform scalar size/multiplier (`>= 0`) applied across axes, or independent per-axis `{ x, y, z? }`
 * expressions (`>= 0`) without a redundant `separateAxes` flag.
 */
export type IRParticleSizeExpression =
  | IRParticleScalarExpression
  | {
    x: IRParticleScalarExpression;
    y: IRParticleScalarExpression;
    z?: IRParticleScalarExpression;
  };

/**
 * Single scalar Z-axis angle/spin in degrees (concise 2D shorthand), or 3D Euler `{ x?, y?, z? }`
 * expressions in `Rx * Ry * Rz` order.
 */
export type IRParticleRotationExpression =
  | IRParticleScalarExpression
  | IRParticleAxisExpressions;

/**
 * Cycle k fires at Layer inFrame + frameOffset + k * repeatIntervalFrames, starting at k = 0.
 * Finite cycles must all fire before outFrame; infinite cycles remain subject to emitter activity.
 * Frame offsets use the owning Composition's frame rate when converted to seconds.
 */
export interface IRParticleBurst {
  /** Trigger offset in frames relative to the Layer inFrame. */
  frameOffset: number;
  /** Non-negative integer particles per burst. */
  count: number;
  /** Total number of burst cycles, or an unbounded cycle sequence. */
  cycleCount: number | 'infinite';
  /** Positive frame interval for repeated bursts; a single cycle may use zero. */
  repeatIntervalFrames: number;
  /** Probability in `0..1` that each scheduled burst cycle fires; defaults to `1`. */
  probability?: number;
  /** Optional local pixel 3D offset `[dx, dy, dz]` added to positions born from this burst; defaults to `[0, 0, 0]`. */
  offset?: IRVec3;
}

/** Continuous time/distance emission and optional bursts over each active emitter cycle. */
export interface IRParticleEmission {
  /** Particles per second (`>= 0`), evaluated at normalized emitter cycle progress. */
  rateOverTime: IRParticleScalarExpression;
  /** Particles emitted per pixel of emitter travel (`>= 0`); defaults to `0`. */
  rateOverDistance?: IRParticleScalarExpression;
  /** Omitted and empty arrays both mean no bursts. */
  bursts?: IRParticleBurst[];
}

/** Angular distribution modes for arc-based emitter shapes. */
export const IRParticleArcMode = {
  Random: 'random',
  Loop: 'loop',
  PingPong: 'ping-pong',
  BurstSpread: 'burst-spread',
} as const;

/** Selects how birth angles advance around an emitter shape's arc; defaults to `'random'`. */
export type IRParticleArcMode = (typeof IRParticleArcMode)[keyof typeof IRParticleArcMode];

/** Spawn locus within a 3D cone emitter. */
export const IRParticleConeEmitFrom = {
  Base: 'base',
  Volume: 'volume',
} as const;

/** Selects base disc or full frustum volume for cone emission; defaults to `'base'`. */
export type IRParticleConeEmitFrom = (typeof IRParticleConeEmitFrom)[keyof typeof IRParticleConeEmitFrom];

/** Orthogonal 2D/3D emitter geometry discriminants in right-handed pixel 3D space. */
export const IRParticleShapeType = {
  Point: 'point',
  Line: 'line',
  Circle: 'circle',
  Rectangle: 'rectangle',
  Sphere: 'sphere',
  Hemisphere: 'hemisphere',
  Cone: 'cone',
  Torus: 'torus',
  Points: 'points',
} as const;

/** Discriminant used to narrow `IRParticleEmitterShape`. */
export type IRParticleShapeType = (typeof IRParticleShapeType)[keyof typeof IRParticleShapeType];

/** Shared local pose, orientation alignment and angular spread controls for particle emitter shapes. */
export interface IRParticleShapeBase {
  /** Local emitter center offset in pixels relative to the particle Layer origin; defaults to `[0, 0, 0]`. */
  offset?: IRVec3;
  /** Local emitter orientation in Euler degrees (`Rx * Ry * Rz`); defaults to `[0, 0, 0]`. */
  rotation?: IRVec3;
  arcMode?: IRParticleArcMode;
  /** Orients each particle's initial rotation along its birth velocity direction; defaults to `false`. */
  alignToDirection?: boolean;
  /** Non-zero reference up vector in local pixel 3D space. */
  upDirection?: IRVec3;
  /** Random cone half-spread angle in `0..180` degrees around the shape's base emission direction; defaults to `0`. */
  spread?: number;
}

/** Point emitter at local `[0, 0, 0]` (base direction `[0, -1, 0]` before `rotation` and `spread`). */
export interface IRParticlePointShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Point;
}

/** Line-segment emitter along local X centered at `[0, 0, 0]` (`length >= 0` in pixels). */
export interface IRParticleLineShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Line;
  length: number;
}

/**
 * Planar XY circular emitter (`radius >= 0` in pixels, `arc` in `0..360` degrees, default `360`,
 * sweeping counter-clockwise from `+X` toward `-Y` in local space).
 * `thickness` in `0..1` controls radial fill (`1` default = filled disc, `0` = outer perimeter ring).
 */
export interface IRParticleCircleShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Circle;
  radius: number;
  thickness?: number;
  arc?: number;
}

/**
 * Planar XY rectangular emitter centered at `[0, 0, 0]` (`width >= 0`, `height >= 0` in pixels).
 * `thickness` in `0..1` controls interior fill (`1` default = filled area, `0` = perimeter frame).
 */
export interface IRParticleRectangleShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Rectangle;
  width: number;
  height: number;
  thickness?: number;
}

/**
 * 3D spherical emitter (`radius >= 0` in pixels, `arc` in `0..360` degrees, default `360`,
 * sweeping counter-clockwise from `+X` toward `-Y` in the local XY plane).
 * `thickness` in `0..1` controls radial fill (`1` default = solid sphere, `0` = spherical shell).
 */
export interface IRParticleSphereShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Sphere;
  radius: number;
  thickness?: number;
  arc?: number;
}

/**
 * 3D hemisphere emitter (`radius >= 0` in pixels, `arc` in `0..360` degrees, default `360`,
 * sweeping counter-clockwise from `+X` toward `-Y` in the local XY plane).
 * `thickness` in `0..1` controls radial fill (`1` default = solid hemisphere, `0` = hemispherical shell).
 */
export interface IRParticleHemisphereShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Hemisphere;
  radius: number;
  thickness?: number;
  arc?: number;
}

/**
 * 3D cone / frustum emitter (`angle` in `0..90` degrees, `radius >= 0` base radius in pixels;
 * `arc` in `0..360` sweeps counter-clockwise from `+X` toward `-Y` in the local XY base plane).
 * `emitFrom` defaults to `'base'`; `'volume'` distributes births along `length` (`>= 0` pixels, default `radius`).
 */
export interface IRParticleConeShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Cone;
  angle: number;
  radius: number;
  length?: number;
  emitFrom?: IRParticleConeEmitFrom;
  arc?: number;
}

/**
 * 3D torus emitter (`radius >= 0` major ring radius and `tubeRadius >= 0` cross-section tube radius in pixels;
 * `arc` in `0..360` sweeps counter-clockwise from `+X` toward `-Y` in the local XY plane).
 * `thickness` in `0..1` controls tube fill (`1` default = solid tube, `0` = tube surface).
 */
export interface IRParticleTorusShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Torus;
  radius: number;
  tubeRadius: number;
  thickness?: number;
  arc?: number;
}

/** Custom point-cloud emitter sampling non-empty local pixel positions (`[x, y]` with `z = 0`, or `[x, y, z]`). */
export interface IRParticlePointsShape extends IRParticleShapeBase {
  type: typeof IRParticleShapeType.Points;
  points: Array<IRVec2 | IRVec3>;
  /** Optional Image Asset ID used to tint particles born from sampled mask/point coordinates. */
  assetId?: string;
}

/** Pixel 3D emitter shape; omitting `shape` on `IRParticleContent` defaults to `{ type: 'point' }`. */
export type IRParticleEmitterShape =
  | IRParticlePointShape
  | IRParticleLineShape
  | IRParticleCircleShape
  | IRParticleRectangleShape
  | IRParticleSphereShape
  | IRParticleHemisphereShape
  | IRParticleConeShape
  | IRParticleTorusShape
  | IRParticlePointsShape;

/** Quad orientation modes for rendered particles. */
export const IRParticleRenderMode = {
  Billboard: 'billboard',
  HorizontalBillboard: 'horizontal-billboard',
  VerticalBillboard: 'vertical-billboard',
  Quad3D: 'quad-3d',
} as const;

/** Selects how each particle quad aligns to the view plane or 3D space; defaults to `'billboard'`. */
export type IRParticleRenderMode = (typeof IRParticleRenderMode)[keyof typeof IRParticleRenderMode];

/** Face culling modes for `quad-3d` particle geometry. */
export const IRParticleSideMode = {
  Both: 'both',
  Front: 'front',
  Back: 'back',
} as const;

/** Face culling mode; defaults to `'both'`. */
export type IRParticleSideMode = (typeof IRParticleSideMode)[keyof typeof IRParticleSideMode];

/** Visual appearance, quad alignment and intra-emitter compositing contract for a particle system. */
export interface IRParticleRenderer {
  /** Image Asset ID; omitting `assetId` renders an untextured opaque white `[1, 1, 1, 1]` unit quad. */
  assetId?: string;
  /** Normalized crop region within the referenced Image Asset; defaults to the full image. */
  sourceRect?: IRImageSourceRect;
  renderMode?: IRParticleRenderMode;
  /** Intra-emitter particle blend mode; defaults to `'normal'`. */
  blendMode?: IRBlendMode;
  /** Quad local normalized pivot (`[0.5, 0.5]` center by default, `[0, 0]` top-left, `[1, 1]` bottom-right). */
  pivot?: IRVec2;
  side?: IRParticleSideMode;
}

/** Post-birth kinematic velocity and gravitational acceleration modifiers over normalized particle age `0..1`. */
export interface IRParticleVelocityOverLifetime {
  /** Additive linear velocity (`px/s`) in pixel 3D space. */
  linear?: IRParticleAxisExpressions;
  /**
   * Orbital angular velocity (`deg/s`) around local `center` (`px`, default `[0, 0, 0]`)
   * plus optional radial speed (`px/s`).
   */
  orbital?: IRParticleAxisExpressions & {
    center?: IRVec3;
    radial?: IRParticleScalarExpression;
  };
  /** Dimensionless multiplier applied to velocity over normalized particle age `0..1`; defaults to `1`. */
  speedModifier?: IRParticleScalarExpression;
  /** Base gravitational acceleration vector `[gx, gy, gz]` in `px/s^2` (e.g. downward gravity `[0, 600, 0]`). */
  gravity?: IRVec3;
  /** Dimensionless gravity multiplier over normalized particle age `0..1`; defaults to `1`. */
  gravityModifier?: IRParticleScalarExpression;
}

/**
 * Straight-alpha sRGB color ramp and/or `0..1` opacity multiplier evaluated over normalized particle age `0..1`.
 * When present, at least one of `color` or `opacity` must be specified (empty `{}` is invalid).
 */
export interface IRParticleColorOverLifetime {
  color?: IRGradientColorStop[];
  opacity?: IRParticleScalarExpression;
}

/** Uniform grid flipbook / sprite-sheet selection and progression over particle lifetime `0..1`. */
export interface IRParticleTextureSheetAnimation {
  /** Positive integer grid row count (`>= 1`). */
  rows: number;
  /** Positive integer grid column count (`>= 1`). */
  columns: number;
  /** Active frame count in row-major order (`1 .. rows * columns`); defaults to `rows * columns`. */
  totalFrames?: number;
  /**
   * Initial zero-based frame index (`0 .. activeFrames - 1`, where `activeFrames = totalFrames ?? rows * columns`)
   * sampled at birth (supports random static tile selection); defaults to `0`.
   */
  startFrame?: IRParticleScalarExpression;
  /** Normalized `0..1` frame progression curve over particle age `0..1`; defaults to linear `0 -> 1`. */
  frameOverLifetime?: IRParticleScalarExpression;
  /** Number of flipbook cycles over each particle's lifetime (`>= 0`; `0` holds `startFrame`, defaults to `1`). */
  cycles?: number;
}

/** Ribbon trail geometry emitted behind moving particles in pixel 3D space. */
export interface IRParticleTrail {
  /** Positive trail vertex lifetime in owning Composition frames (`> 0`). */
  lifetime: IRParticleScalarExpression;
  /** Trail ribbon width in pixels (`>= 0`), or width multiplier when `sizeAffectsWidth` is `true`. */
  widthOverTrail: IRParticleScalarExpression;
  /** Maximum vertices retained per particle trail (`>= 2`); defaults to `32`. */
  maxPoints?: number;
  /** Minimum travel distance in pixels (`>= 0`) before appending a new trail vertex; defaults to `2`. */
  minVertexDistance?: number;
  dieWithParticles?: boolean;
  sizeAffectsWidth?: boolean;
  inheritParticleColor?: boolean;
  /** Color ramp along normalized trail length `0..1` from head to tail. */
  colorOverTrail?: IRGradientColorStop[];
  /** Color ramp over normalized trail lifetime `0..1`. */
  colorOverLifetime?: IRGradientColorStop[];
  /** Opacity multiplier (`0..1`) over normalized trail lifetime `0..1`. */
  opacityOverLifetime?: IRParticleScalarExpression;
  /** Optional Image Asset ID mapped along the trail; omitted renders an untextured solid ribbon. */
  assetId?: string;
  blendMode?: IRBlendMode;
}

/**
 * Self-contained 2D/3D particle system specification in right-handed isotropic pixel 3D space.
 * Birth curves (`startLifetime`, `startSpeed`, `startSize`, `startRotation`, `startColor` gradient, `emission.rate*`)
 * evaluate over normalized emitter cycle progress `((frame - inFrame - startDelay) / cycleDuration) mod 1` in `[0, 1]`,
 * where `cycleDuration` defaults to `outFrame - inFrame`.
 * Lifetime modifiers (`*OverLifetime`, `textureSheetAnimation.frameOverLifetime`) evaluate
 * over normalized particle age `0..1`.
 * Deterministic seek-invariant playback derives per-candidate random draws statelessly from
 * `(randomSeed ?? 0, candidateIndex, channel)`, discarding candidate births while live count equals
 * `maxParticles` without rewinding `candidateIndex`.
 */
export interface IRParticleContent {
  /** Maximum number of simultaneously living particles (positive integer). */
  maxParticles: number;
  /** Single emission cycle duration in owning Composition frames (`> 0`); defaults to `outFrame - inFrame`. */
  duration?: number;
  /** Repeats emission cycles while the Layer remains active; defaults to `true`. */
  looping?: boolean;
  /** Emission start delay relative to Layer `inFrame` in Composition frames (`>= 0`, default `0`). */
  startDelay?: IRParticleStartDelayExpression;
  /** Positive particle lifetime in owning Composition frames, sampled at birth. Fractional frames are supported. */
  startLifetime: IRParticleScalarExpression;
  /**
   * Initial speed along the emitter shape's birth direction in `px/s`;
   * defaults to `{ type: 'constant', value: 0 }`.
   */
  startSpeed?: IRParticleScalarExpression;
  /**
   * Initial quad size in pixels (`>= 0`, uniform scalar or `{ x, y, z? }`);
   * defaults to `{ type: 'constant', value: 10 }`.
   */
  startSize?: IRParticleSizeExpression;
  /**
   * Initial Z-axis angle (scalar shorthand) or 3D Euler rotation (`{ x?, y?, z? }` in `Rx * Ry * Rz` degrees);
   * defaults to `0`.
   */
  startRotation?: IRParticleRotationExpression;
  /** Initial straight-alpha sRGB color; defaults to `{ type: 'constant', color: [1, 1, 1, 1] }`. */
  startColor?: IRParticleColorExpression;
  /** Unsigned 32-bit integer PRNG seed (`0 .. 0xFFFFFFFF`); defaults to `0`. */
  randomSeed?: number;
  emission: IRParticleEmission;
  /** Emitter spawn volume/surface in pixel 3D space; defaults to `{ type: 'point' }`. */
  shape?: IRParticleEmitterShape;
  /** Quad appearance configuration; defaults to an untextured white billboard quad. */
  renderer?: IRParticleRenderer;
  velocityOverLifetime?: IRParticleVelocityOverLifetime;
  /** Uniform scalar or per-axis `{ x, y, z? }` size multiplier (`>= 0`) over normalized particle age `0..1`. */
  sizeOverLifetime?: IRParticleSizeExpression;
  /** Angular velocity (`deg/s`) over normalized particle age `0..1` (scalar `+Z` shorthand or `{ x?, y?, z? }`). */
  rotationOverLifetime?: IRParticleRotationExpression;
  colorOverLifetime?: IRParticleColorOverLifetime;
  textureSheetAnimation?: IRParticleTextureSheetAnimation;
  trails?: IRParticleTrail;
}
