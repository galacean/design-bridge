import type { IRParticleEmitterShape, IRParticleShapeBase, IRVec3 } from '@galacean/animation-ir';
import { IRParticleArcMode, IRParticleShapeType } from '@galacean/animation-ir';
import { ParticleEmitterShapeType, ShapeArcMode } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord } from '../../common/json-normalization';
import {
  decodeGETextureShapePoints, isPlanarXYGEShapeType, isPointLikeGEEdgeShape, parseShapeTurbulence,
} from '../../common/parse-particle-fields';
import { isNonZeroVec3, readFiniteNumber, readGEVec3 } from '../../common/particle-math';
import {
  pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from './particle-parse-context';

function resolvePositiveGEFallback(rawValue: unknown, fallback: number): number {
  const numeric = readFiniteNumber(rawValue);

  return numeric != null && numeric > 0 ? numeric : fallback;
}

function mapGEArcModeToIR(value: unknown): IRParticleArcMode | undefined {
  switch (value) {
    case ShapeArcMode.UNIDIRECTIONAL_CYCLE:
      return IRParticleArcMode.Loop;
    case ShapeArcMode.BIDIRECTIONAL_CYCLE:
      return IRParticleArcMode.PingPong;
    case ShapeArcMode.UNIFORM_BURST:
      return IRParticleArcMode.BurstSpread;
    case ShapeArcMode.RANDOM:
    default:
      return undefined;
  }
}

function normalizeShapeArc(
  rawArc: unknown,
  parseCtx: ParticleModuleParseContext,
): number | undefined {
  const arc = readFiniteNumber(rawArc);

  if (arc == null) {
    return undefined;
  }
  const clamped = Math.min(360, Math.max(0, arc));

  if (Math.abs(clamped - arc) > 1e-5) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_SHAPE_ARC_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'shape.arc',
      feature: 'particle-shape',
      message: `GE emitter shape arc (${arc}) was clamped to the IR [0, 360] range.`,
    });
  }

  return Math.abs(clamped - 360) <= 1e-6 ? undefined : normalizeZero(clamped);
}

export function parseGEParticleShape(
  rawShape: unknown,
  parseCtx: ParticleModuleParseContext,
): IRParticleEmitterShape | undefined {
  if (!isRecord(rawShape)) {
    return undefined;
  }

  const ratio = parseCtx.ratio;
  const shapeType = rawShape['type'];

  // GE ShapeNone (`type: NONE` or omitted `type`) always spawns at `[0, 0, 0]` with `direction = [0, 0, 0]`.
  if (shapeType == null || shapeType === ParticleEmitterShapeType.NONE) {
    return undefined;
  }

  const arcMode = mapGEArcModeToIR(rawShape['arcMode']);
  const alignToDirection = rawShape['alignSpeedDirection'] === true ? true : undefined;
  const rawUp = readGEVec3(rawShape['upDirection']);

  if (rawUp != null && !isNonZeroVec3(rawUp, 1e-9)) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_ZERO_UP_DIRECTION_NORMALIZED',
      severity: 'info',
      action: 'normalized',
      subpath: 'shape.upDirection',
      feature: 'particle-shape',
      message: 'GE zero-length shape.upDirection [0, 0, 0] was omitted from IR (retained in preservedData).',
    });
  }
  const upDirection: IRVec3 | undefined = rawUp != null && isNonZeroVec3(rawUp, 1e-9) &&
    !(Math.abs(rawUp[0]) <= 1e-6 && Math.abs(rawUp[1]) <= 1e-6 && Math.abs(rawUp[2] - 1) <= 1e-6)
    ? [normalizeZero(rawUp[0]), normalizeZero(-rawUp[1]), normalizeZero(-rawUp[2])]
    : undefined;
  const isPlanarXY = isPlanarXYGEShapeType(shapeType);
  const isPointLikeEdge = isPointLikeGEEdgeShape(rawShape, shapeType);
  const { rotation, spread } = parseShapeTurbulence(
    rawShape,
    isPlanarXY,
    !isPointLikeEdge,
    parseCtx.reportDiagnostic,
  );
  const base: IRParticleShapeBase = {
    ...(rotation != null && { rotation }),
    ...(arcMode != null && { arcMode }),
    ...(alignToDirection != null && { alignToDirection }),
    ...(upDirection != null && { upDirection }),
    ...(spread != null && { spread }),
  };

  switch (shapeType) {
    case ParticleEmitterShapeType.EDGE: {
      const worldWidth = resolvePositiveGEFallback(rawShape['width'], 1);

      return {
        type: IRParticleShapeType.Line,
        ...base,
        length: normalizeZero(worldWidth / ratio),
      };
    }
    case ParticleEmitterShapeType.CIRCLE: {
      const worldRadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: IRParticleShapeType.Circle,
        ...base,
        radius: normalizeZero(worldRadius / ratio),
        thickness: 0,
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.RECTANGLE:
    case ParticleEmitterShapeType.RECTANGLE_EDGE: {
      const worldWidth = resolvePositiveGEFallback(rawShape['width'], 1);
      const worldHeight = resolvePositiveGEFallback(rawShape['height'], 1);

      if (shapeType === ParticleEmitterShapeType.RECTANGLE_EDGE) {
        const rectArc = readFiniteNumber(rawShape['arc']);

        if (rectArc != null && Math.abs(rectArc - 360) > 1e-4) {
          pushParticleImportDiagnostic(parseCtx, {
            code: 'GE_PARTICLE_RECTANGLE_ARC_APPROXIMATED',
            severity: 'warning',
            action: 'approximated',
            subpath: 'shape.arc',
            feature: 'particle-shape',
            message:
              `GE RectangleEdge partial arc (${rectArc}) is not supported on IR rectangle emitters ` +
              'and was approximated as the full perimeter.',
          });
        }
      }

      return {
        type: IRParticleShapeType.Rectangle,
        ...base,
        width: normalizeZero(worldWidth / ratio),
        height: normalizeZero(worldHeight / ratio),
        ...(shapeType === ParticleEmitterShapeType.RECTANGLE_EDGE && { thickness: 0 }),
      };
    }
    case ParticleEmitterShapeType.SPHERE:
    case ParticleEmitterShapeType.HEMISPHERE: {
      const worldRadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: shapeType === ParticleEmitterShapeType.SPHERE
          ? IRParticleShapeType.Sphere
          : IRParticleShapeType.Hemisphere,
        ...base,
        radius: normalizeZero(worldRadius / ratio),
        thickness: 0,
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.CONE: {
      const rawAngle = readFiniteNumber(rawShape['angle']) ?? 0;
      const clampedAngle = Math.min(90, Math.max(0, rawAngle));

      if (Math.abs(clampedAngle - rawAngle) > 1e-5) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_CONE_ANGLE_CLAMPED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.angle',
          feature: 'particle-shape',
          message: `GE cone emitter angle (${rawAngle}) was clamped to the IR [0, 90] range.`,
        });
      }
      const worldRadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: IRParticleShapeType.Cone,
        ...base,
        angle: normalizeZero(clampedAngle),
        radius: normalizeZero(worldRadius / ratio),
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.DONUT: {
      const worldRadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const worldDonutRadius = Math.max(0, readFiniteNumber(rawShape['donutRadius']) ?? 0);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      if (worldRadius < worldDonutRadius - 1e-6) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_DONUT_RADIUS_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.radius',
          feature: 'particle-shape',
          message:
            `GE Donut outer radius (${worldRadius}) is smaller than donutRadius (${worldDonutRadius}); ` +
            'imported major radius as |radius - donutRadius| while retaining raw Donut dimensions in preservedData.',
        });
      }

      return {
        type: IRParticleShapeType.Torus,
        ...base,
        // GE Donut computes `center = this.radius - this.donutRadius`.
        radius: normalizeZero(Math.abs(worldRadius - worldDonutRadius) / ratio),
        tubeRadius: normalizeZero(worldDonutRadius / ratio),
        thickness: 0,
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.TEXTURE: {
      const decoded = decodeGETextureShapePoints(rawShape, ratio);

      if (decoded.hasSubBlockJitter) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_TEXTURE_SHAPE_JITTER_APPROXIMATED',
          severity: 'info',
          action: 'approximated',
          subpath: 'shape.detail',
          feature: 'particle-shape',
          message:
            'GE TextureShape sub-block random jitter is not represented in IR points emitter; ' +
            'anchor sample centers were imported.',
        });
      }

      return {
        type: IRParticleShapeType.Points,
        ...base,
        points: decoded.points,
      };
    }
    default:
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_SHAPE_UNSUPPORTED',
        severity: 'warning',
        action: 'unsupported',
        subpath: 'shape.type',
        feature: 'particle-shape',
        message: `Unsupported GE particle emitter shape type '${String(shapeType)}' was omitted from IR.`,
      });

      return undefined;
  }
}
