import type { IRParticleEmitterShape } from '@galacean/animation-ir';
import {
  IRParticleArcMode, IRParticleConeEmitFrom, IRParticleShapeType,
} from '@galacean/animation-ir';
import { ParticleEmitterShapeType, ShapeArcMode, ValueType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import {
  decodeGETextureShapePoints, isPlanarXYGEShapeType, isPointLikeGEEdgeShape, parseShapeTurbulence,
} from '../../common/parse-particle-fields';
import {
  areIRValuesClose, convertIRParticleEulerToGE, isNonZeroVec3, readFiniteNumber, readGEVec3,
} from '../../common/particle-math';
import {
  pushParticleExportDiagnostic, restoreExactNumber, restoreScaledDimension,
  type ParticleModuleBuildContext,
} from './particle-build-context';

function mapIRArcModeToGE(mode: IRParticleEmitterShape['arcMode']): ShapeArcMode {
  switch (mode) {
    case IRParticleArcMode.Loop:
      return ShapeArcMode.UNIDIRECTIONAL_CYCLE;
    case IRParticleArcMode.PingPong:
      return ShapeArcMode.BIDIRECTIONAL_CYCLE;
    case IRParticleArcMode.BurstSpread:
      return ShapeArcMode.UNIFORM_BURST;
    case IRParticleArcMode.Random:
    default:
      return ShapeArcMode.RANDOM;
  }
}

function expectedGEShapeType(
  shape: IRParticleEmitterShape | undefined,
  hasNonZeroStartSpeed: boolean,
): ParticleEmitterShapeType {
  if (shape == null || shape.type === IRParticleShapeType.Point) {
    return hasNonZeroStartSpeed ? ParticleEmitterShapeType.EDGE : ParticleEmitterShapeType.NONE;
  }
  switch (shape.type) {
    case IRParticleShapeType.Line:
      return ParticleEmitterShapeType.EDGE;
    case IRParticleShapeType.Circle:
      return ParticleEmitterShapeType.CIRCLE;
    case IRParticleShapeType.Rectangle:
      return Math.abs((shape.thickness ?? 1)) <= 1e-6
        ? ParticleEmitterShapeType.RECTANGLE_EDGE
        : ParticleEmitterShapeType.RECTANGLE;
    case IRParticleShapeType.Sphere:
      return ParticleEmitterShapeType.SPHERE;
    case IRParticleShapeType.Hemisphere:
      return ParticleEmitterShapeType.HEMISPHERE;
    case IRParticleShapeType.Cone:
      return ParticleEmitterShapeType.CONE;
    case IRParticleShapeType.Torus:
      return ParticleEmitterShapeType.DONUT;
    case IRParticleShapeType.Points:
      return ParticleEmitterShapeType.TEXTURE;
  }
}

function applyShapeTurbulenceToGE(
  outShape: Record<string, unknown>,
  shape: IRParticleEmitterShape | undefined,
  geType: ParticleEmitterShapeType,
  preservedShape: Record<string, unknown> | undefined,
  buildCtx: ParticleModuleBuildContext,
): void {
  if (geType === ParticleEmitterShapeType.NONE) {
    delete outShape['turbulenceX'];
    delete outShape['turbulenceY'];
    delete outShape['turbulenceZ'];

    return;
  }

  const rotation = shape?.rotation;
  const hasRotation = isNonZeroVec3(rotation);
  const spread = shape?.spread ?? 0;
  const hasSpread = spread > 1e-6;
  const isPlanarXY = isPlanarXYGEShapeType(geType);

  // Keep raw preserved turbulence when its shape type matches and its imported `{ rotation, spread }` still matches IR.
  if (
    preservedShape != null &&
    preservedShape['type'] === geType &&
    (preservedShape['turbulenceX'] != null ||
      preservedShape['turbulenceY'] != null ||
      preservedShape['turbulenceZ'] != null)
  ) {
    const isPointLikeEdge = isPointLikeGEEdgeShape(preservedShape, preservedShape['type']);
    const parsedPreserved = parseShapeTurbulence(preservedShape, isPlanarXY, !isPointLikeEdge);
    const normalizedRot = hasRotation ? rotation : undefined;
    const normalizedSpread = hasSpread ? spread : undefined;

    if (
      areIRValuesClose(parsedPreserved.rotation, normalizedRot) &&
      areIRValuesClose(parsedPreserved.spread, normalizedSpread)
    ) {
      return;
    }
  }

  if (hasRotation && shape != null && shape.type !== IRParticleShapeType.Point) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_SHAPE_ROTATION_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'shape.rotation',
      feature: 'particle-shape',
      message:
        'GE ParticleSystem shape has no local geometry rotation; shape.rotation was applied to emission velocity ' +
        'direction via shape turbulence.',
    });
  }

  if (!hasRotation && !hasSpread) {
    delete outShape['turbulenceX'];
    delete outShape['turbulenceY'];
    delete outShape['turbulenceZ'];

    return;
  }

  const [gx, gy, gz] = hasRotation && rotation != null
    ? convertIRParticleEulerToGE(rotation[0], rotation[1], rotation[2])
    : [0, 0, 0];

  const buildAxisExpr = (centerDeg: number, halfSpan: number): unknown => {
    if (halfSpan > 1e-6) {
      return [
        ValueType.RANDOM,
        [roundNumber(centerDeg - halfSpan, 4), roundNumber(centerDeg + halfSpan, 4)],
      ];
    }

    return Math.abs(centerDeg) > 1e-6 ? [ValueType.CONSTANT, roundNumber(centerDeg, 4)] : undefined;
  };

  const xExpr = buildAxisExpr(gx, isPlanarXY ? 0 : spread);
  const yExpr = buildAxisExpr(gy, isPlanarXY ? 0 : spread);
  const zExpr = buildAxisExpr(gz, spread);

  if (xExpr != null) {
    outShape['turbulenceX'] = xExpr;
  } else {
    delete outShape['turbulenceX'];
  }
  if (yExpr != null) {
    outShape['turbulenceY'] = yExpr;
  } else {
    delete outShape['turbulenceY'];
  }
  if (zExpr != null) {
    outShape['turbulenceZ'] = zExpr;
  } else {
    delete outShape['turbulenceZ'];
  }
}

export function buildGEParticleShape(
  shape: IRParticleEmitterShape | undefined,
  hasNonZeroStartSpeed: boolean,
  rawPreservedShape: unknown,
  buildCtx: ParticleModuleBuildContext,
): Record<string, unknown> | undefined {
  const preservedShape = isRecord(rawPreservedShape) ? rawPreservedShape : undefined;

  if (isNonZeroVec3(shape?.offset)) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_SHAPE_OFFSET_UNSUPPORTED',
      severity: 'warning',
      action: 'dropped',
      subpath: 'shape.offset',
      feature: 'particle-shape',
      message: 'GE ParticleSystem shape has no local center offset separate from the emitter Item transform.',
    });
  }

  if (
    shape == null &&
    !hasNonZeroStartSpeed &&
    (preservedShape == null || preservedShape['type'] === undefined)
  ) {
    return preservedShape == null ? { type: ParticleEmitterShapeType.NONE } : undefined;
  }

  const targetType = expectedGEShapeType(shape, hasNonZeroStartSpeed);
  const samePreservedType = preservedShape?.['type'] === targetType;
  const out: Record<string, unknown> = samePreservedType && preservedShape != null
    ? normalizeJSONValue(preservedShape)
    : { type: targetType };

  out['type'] = targetType;

  if (targetType !== ParticleEmitterShapeType.NONE) {
    const arcMode = mapIRArcModeToGE(shape?.arcMode);

    if (arcMode !== ShapeArcMode.RANDOM || out['arcMode'] !== undefined || preservedShape == null) {
      out['arcMode'] = arcMode;
    }
    if (shape?.alignToDirection === true) {
      out['alignSpeedDirection'] = true;
    } else {
      delete out['alignSpeedDirection'];
    }
    if (shape?.upDirection != null) {
      out['upDirection'] = [
        normalizeZero(roundNumber(shape.upDirection[0], 6)),
        normalizeZero(roundNumber(-shape.upDirection[1], 6)),
        normalizeZero(roundNumber(-shape.upDirection[2], 6)),
      ];
    } else {
      const preservedUp = readGEVec3(out['upDirection']);

      // GE 3.x treats explicit `[0, 0, 0]` upDirection differently from omitted `[0, 0, 1]` when
      // `alignSpeedDirection` is true (zero cross product falls back to `dirX = (1, 0, 0)`).
      if (shape?.alignToDirection !== true || preservedUp == null || isNonZeroVec3(preservedUp, 1e-9)) {
        delete out['upDirection'];
      }
    }
  }

  const ratio = buildCtx.ctx.ratio;

  if (shape == null || shape.type === IRParticleShapeType.Point) {
    if (targetType === ParticleEmitterShapeType.EDGE) {
      // GE `Edge` evaluates `args.width || 1`, so `1e-6` preserves a point origin while keeping `+Y` direction.
      out['width'] = 1e-6;
    }
    applyShapeTurbulenceToGE(out, shape, targetType, preservedShape, buildCtx);

    return out;
  }

  const checkShellOnlyThickness = (thickness: number | undefined, shapeName: string): void => {
    if ((thickness ?? 1) > 1e-6) {
      pushParticleExportDiagnostic(buildCtx, {
        code: 'GE_PARTICLE_SHAPE_THICKNESS_APPROXIMATED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'shape.thickness',
        feature: 'particle-shape',
        message: `GE ${shapeName} emitter spawns only on its outer boundary (thickness = 0).`,
      });
    }
  };

  switch (shape.type) {
    case IRParticleShapeType.Line:
      out['width'] = restoreScaledDimension(shape.length, ratio, preservedShape?.['width'], 1e-6);

      break;
    case IRParticleShapeType.Circle:
      checkShellOnlyThickness(shape.thickness, 'Circle');
      out['radius'] = restoreScaledDimension(shape.radius, ratio, preservedShape?.['radius']);
      out['arc'] = restoreExactNumber(shape.arc ?? 360, preservedShape?.['arc']);

      break;
    case IRParticleShapeType.Rectangle: {
      const thickness = shape.thickness ?? 1;

      if (thickness > 1e-6 && thickness < 1 - 1e-6) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_SHAPE_THICKNESS_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.thickness',
          feature: 'particle-shape',
          message:
            `GE Rectangle emitter supports only filled area (1) or perimeter edge (0); ` +
            `thickness=${thickness} was snapped.`,
        });
      }
      out['width'] = restoreScaledDimension(shape.width, ratio, preservedShape?.['width'], 1e-6);
      out['height'] = restoreScaledDimension(shape.height, ratio, preservedShape?.['height'], 1e-6);

      break;
    }
    case IRParticleShapeType.Sphere:
      checkShellOnlyThickness(shape.thickness, 'Sphere');
      out['radius'] = restoreScaledDimension(shape.radius, ratio, preservedShape?.['radius']);
      out['arc'] = restoreExactNumber(shape.arc ?? 360, preservedShape?.['arc']);

      break;
    case IRParticleShapeType.Hemisphere:
      checkShellOnlyThickness(shape.thickness, 'Hemisphere');
      out['radius'] = restoreScaledDimension(shape.radius, ratio, preservedShape?.['radius']);
      out['arc'] = restoreExactNumber(shape.arc ?? 360, preservedShape?.['arc']);

      break;
    case IRParticleShapeType.Cone:
      if (shape.emitFrom === IRParticleConeEmitFrom.Volume || shape.length !== undefined) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_CONE_VOLUME_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.emitFrom',
          feature: 'particle-shape',
          message: 'GE Cone emitter spawns from the base disc only; volume emission and frustum length were omitted.',
        });
      }
      out['angle'] = restoreExactNumber(shape.angle, preservedShape?.['angle']);
      out['radius'] = restoreScaledDimension(shape.radius, ratio, preservedShape?.['radius']);
      out['arc'] = restoreExactNumber(shape.arc ?? 360, preservedShape?.['arc']);

      break;
    case IRParticleShapeType.Torus: {
      checkShellOnlyThickness(shape.thickness, 'Donut');
      const preservedOuter = readFiniteNumber(preservedShape?.['radius']);
      const preservedTube = readFiniteNumber(preservedShape?.['donutRadius']);
      const matchesSpindlePreserved =
        samePreservedType &&
        preservedOuter != null &&
        preservedTube != null &&
        preservedOuter < preservedTube &&
        Math.abs(Math.abs(preservedOuter - preservedTube) / ratio - shape.radius) <=
          1e-6 * Math.max(1, shape.radius) &&
        Math.abs(preservedTube / ratio - shape.tubeRadius) <=
          1e-6 * Math.max(1, shape.tubeRadius);

      if (matchesSpindlePreserved) {
        out['donutRadius'] = preservedTube;
        out['radius'] = preservedOuter;
      } else {
        out['donutRadius'] = restoreScaledDimension(shape.tubeRadius, ratio, preservedShape?.['donutRadius']);
        out['radius'] = restoreScaledDimension(
          shape.radius + shape.tubeRadius,
          ratio,
          preservedShape?.['radius'],
        );
      }
      out['arc'] = restoreExactNumber(shape.arc ?? 360, preservedShape?.['arc']);

      break;
    }
    case IRParticleShapeType.Points: {
      if (shape.points.some(pt => pt.length === 3 && Math.abs(pt[2]) > 1e-6)) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_POINTS_3D_FLATTENED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.points',
          feature: 'particle-shape',
          message: 'GE TextureShape samples planar XY anchors only; non-zero Z point coordinates were flattened to 0.',
        });
      }
      if (shape.assetId != null) {
        pushParticleExportDiagnostic(buildCtx, {
          code: 'GE_PARTICLE_POINTS_TINT_ASSET_UNSUPPORTED',
          severity: 'warning',
          action: 'dropped',
          subpath: 'shape.assetId',
          feature: 'particle-shape',
          message: 'GE TextureShape does not tint particles from an image asset; points.assetId was omitted.',
        });
      }

      if (!preservedPointsShapeMatches(shape.points, preservedShape, ratio)) {
        let maxAbsWorldX = 0;
        let maxAbsWorldY = 0;

        for (const pt of shape.points) {
          maxAbsWorldX = Math.max(maxAbsWorldX, Math.abs(pt[0] * ratio));
          maxAbsWorldY = Math.max(maxAbsWorldY, Math.abs(pt[1] * ratio));
        }
        // Keep normalized anchors strictly inside `(0, 1)` so GE's `% 1` wrap never aliases `1.0` to `0.0`.
        const boxWidth = roundNumber(Math.max(maxAbsWorldX * 2.5, 1e-3), 6);
        const boxHeight = roundNumber(Math.max(maxAbsWorldY * 2.5, 1e-3), 6);
        const anchors: number[] = [];

        for (const pt of shape.points) {
          const gx = pt[0] * ratio;
          const gy = -pt[1] * ratio;

          anchors.push(
            roundNumber(0.5 + gx / boxWidth, 6),
            roundNumber(0.5 + gy / boxHeight, 6),
          );
        }

        out['width'] = boxWidth;
        out['height'] = boxHeight;
        out['random'] = 0;
        out['detail'] = {
          width: Math.max(1, Math.round(boxWidth / ratio)),
          height: Math.max(1, Math.round(boxHeight / ratio)),
          block: [0, 0],
          anchors,
        };
      }

      break;
    }
  }

  applyShapeTurbulenceToGE(out, shape, targetType, preservedShape, buildCtx);

  return out;
}

function preservedPointsShapeMatches(
  irPoints: ReadonlyArray<readonly [number, number] | readonly [number, number, number]>,
  preservedShape: Record<string, unknown> | undefined,
  ratio: number,
): boolean {
  if (preservedShape?.['type'] !== ParticleEmitterShapeType.TEXTURE) {
    return false;
  }
  const decoded = decodeGETextureShapePoints(preservedShape, ratio);

  if (decoded.points.length !== irPoints.length) {
    return false;
  }

  return decoded.points.every((pt, index) =>
    Math.abs(pt[0] - irPoints[index][0]) <= 1e-4 &&
    Math.abs(pt[1] - irPoints[index][1]) <= 1e-4,
  );
}
