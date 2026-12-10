import type { IRParticleEmitterShape, IRParticleShapeBase, IRVec2, IRVec3 } from '@galacean/animation-ir';
import { IRParticleArcMode, IRParticleShapeType } from '@galacean/animation-ir';
import { ParticleEmitterShapeType, ShapeArcMode } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord } from '../../common/json-normalization';
import {
  parseShapeTurbulence, pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from '../../common/parse-particle-fields';
import { isNonZeroVec3, readFiniteNumber, readGEVec3 } from '../../common/particle-math';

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
  const upDirection: IRVec3 | undefined = rawUp != null && isNonZeroVec3(rawUp, 1e-9) &&
    !(Math.abs(rawUp[0]) <= 1e-6 && Math.abs(rawUp[1]) <= 1e-6 && Math.abs(rawUp[2] - 1) <= 1e-6)
    ? [normalizeZero(rawUp[0]), normalizeZero(-rawUp[1]), normalizeZero(-rawUp[2])]
    : undefined;
  const isPlanarXY =
    shapeType === ParticleEmitterShapeType.EDGE ||
    shapeType === ParticleEmitterShapeType.CIRCLE ||
    shapeType === ParticleEmitterShapeType.RECTANGLE_EDGE ||
    shapeType === ParticleEmitterShapeType.TEXTURE;
  const isPointLikeEdge =
    shapeType === ParticleEmitterShapeType.EDGE &&
    (readFiniteNumber(rawShape['width']) ?? 1) > 0 &&
    (readFiniteNumber(rawShape['width']) ?? 1) <= 1e-5;
  const { rotation, spread } = parseShapeTurbulence(rawShape, isPlanarXY, !isPointLikeEdge, parseCtx);
  const base: IRParticleShapeBase = {
    ...(rotation != null && { rotation }),
    ...(arcMode != null && { arcMode }),
    ...(alignToDirection != null && { alignToDirection }),
    ...(upDirection != null && { upDirection }),
    ...(spread != null && { spread }),
  };

  switch (shapeType) {
    case ParticleEmitterShapeType.EDGE: {
      const GEWidth = resolvePositiveGEFallback(rawShape['width'], 1);

      return {
        type: IRParticleShapeType.Line,
        ...base,
        length: normalizeZero(GEWidth / ratio),
      };
    }
    case ParticleEmitterShapeType.CIRCLE: {
      const GERadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: IRParticleShapeType.Circle,
        ...base,
        radius: normalizeZero(GERadius / ratio),
        thickness: 0,
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.RECTANGLE:
    case ParticleEmitterShapeType.RECTANGLE_EDGE: {
      const GEWidth = resolvePositiveGEFallback(rawShape['width'], 1);
      const GEHeight = resolvePositiveGEFallback(rawShape['height'], 1);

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
        width: normalizeZero(GEWidth / ratio),
        height: normalizeZero(GEHeight / ratio),
        ...(shapeType === ParticleEmitterShapeType.RECTANGLE_EDGE && { thickness: 0 }),
      };
    }
    case ParticleEmitterShapeType.SPHERE:
    case ParticleEmitterShapeType.HEMISPHERE: {
      const GERadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: shapeType === ParticleEmitterShapeType.SPHERE
          ? IRParticleShapeType.Sphere
          : IRParticleShapeType.Hemisphere,
        ...base,
        radius: normalizeZero(GERadius / ratio),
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
      const GERadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: IRParticleShapeType.Cone,
        ...base,
        angle: normalizeZero(clampedAngle),
        radius: normalizeZero(GERadius / ratio),
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.DONUT: {
      const GERadius = Math.max(0, readFiniteNumber(rawShape['radius']) ?? 1);
      const GEDonutRadius = Math.max(0, readFiniteNumber(rawShape['donutRadius']) ?? 0);
      const arc = normalizeShapeArc(rawShape['arc'], parseCtx);

      return {
        type: IRParticleShapeType.Torus,
        ...base,
        // GE Donut computes `center = this.radius - this.donutRadius`.
        radius: normalizeZero(Math.abs(GERadius - GEDonutRadius) / ratio),
        tubeRadius: normalizeZero(GEDonutRadius / ratio),
        thickness: 0,
        ...(arc != null && { arc }),
      };
    }
    case ParticleEmitterShapeType.TEXTURE: {
      const GEWidth = resolvePositiveGEFallback(rawShape['width'], 1);
      const GEHeight = resolvePositiveGEFallback(rawShape['height'], 1);
      const detail = isRecord(rawShape['detail']) ? rawShape['detail'] : undefined;
      const rawAnchors: readonly unknown[] = Array.isArray(detail?.['anchors']) ? detail['anchors'] : [0.5, 0.5];
      const rawBlock: readonly unknown[] = Array.isArray(detail?.['block']) ? detail['block'] : [0, 0];
      const randomJitter = Math.min(1, Math.max(0, readFiniteNumber(rawShape['random']) ?? 0));
      const blockX = readFiniteNumber(rawBlock[0]) ?? 0;
      const blockY = readFiniteNumber(rawBlock[1]) ?? 0;
      const points: IRVec2[] = [];

      for (let index = 0; index + 1 < rawAnchors.length; index += 2) {
        const ax = readFiniteNumber(rawAnchors[index]);
        const ay = readFiniteNumber(rawAnchors[index + 1]);

        if (ax == null || ay == null) {
          continue;
        }
        // Match JS `% 1` remainder used by GE `TextureShape.generate`: `(anchor % 1) - 0.5`.
        const pointX = (ax % 1) - 0.5;
        const pointY = (ay % 1) - 0.5;

        points.push([
          normalizeZero((pointX * GEWidth) / ratio),
          normalizeZero((-pointY * GEHeight) / ratio),
        ]);
      }
      if (points.length === 0) {
        points.push([0, 0]);
      }
      if (randomJitter > 1e-6 && (Math.abs(blockX) > 1e-6 || Math.abs(blockY) > 1e-6)) {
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
        points,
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
