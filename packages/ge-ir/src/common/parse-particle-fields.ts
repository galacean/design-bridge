import type {
  IRParticleRotationExpression, IRParticleScalarExpression, IRParticleShapeBase,
  IRParticleSizeExpression, IRParticleStartDelayExpression, IRParticleTextureSheetAnimation, IRVec3,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { normalizeZero } from './coordinate-mapping';
import { isRecord } from './json-normalization';
import {
  clampIRParticleScalarRange, isConstantParticleScalar, parseGEParticleScalarExpression,
  scaleIRParticleScalar,
} from './particle-expression';
import {
  convertGEParticleEulerToIR, estimateMeanPositiveScalar, isNonZeroVec3,
  parseGECumulativeAngleToIRAngularVelocity,
} from './particle-math';

export interface ParticleModuleParseContext {
  readonly frameRate: number;
  readonly ratio: number;
  readonly componentPath: string;
  readonly sourceId: string;
  readonly diagnostics?: ConversionDiagnostic[];
  readonly resolveTextureAssetId?: (textureRef: unknown) => string | undefined;
  readonly particleFollowParent?: boolean;
  readonly emitterWorldPosition?: readonly [number, number, number];
  readonly emitterPositionDynamic?: boolean;
}

export function pushParticleImportDiagnostic(
  parseCtx: ParticleModuleParseContext,
  options: {
    code: string;
    severity: 'info' | 'warning';
    action: ConversionDiagnostic['action'];
    subpath: string;
    feature: string;
    message: string;
  },
): void {
  if (parseCtx.diagnostics == null) {
    return;
  }
  parseCtx.diagnostics.push({
    code: options.code,
    severity: options.severity,
    action: options.action,
    path: `${parseCtx.componentPath}.${options.subpath}`,
    sourceId: parseCtx.sourceId,
    feature: options.feature,
    message: options.message,
  });
}

export function parseParticleStartDelay(
  rawDelay: unknown,
  frameRate: number,
  parseCtx: ParticleModuleParseContext,
): IRParticleStartDelayExpression | undefined {
  if (rawDelay == null) {
    return undefined;
  }
  const parsed = parseGEParticleScalarExpression(rawDelay);

  if (parsed == null) {
    return undefined;
  }
  if (parsed.type === 'curve') {
    const initialSeconds = Math.max(0, parsed.keyframes[0]?.value ?? 0);

    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_START_DELAY_CURVE_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startDelay',
      feature: 'particle-start-delay',
      message: 'GE curve-driven options.startDelay was approximated using its initial constant delay in IR.',
    });

    return initialSeconds > 0
      ? { type: 'constant', value: normalizeZero(initialSeconds * frameRate) }
      : undefined;
  }

  const clamped = clampIRParticleScalarRange(parsed, 0);

  if (clamped.clamped) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_START_DELAY_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startDelay',
      feature: 'particle-start-delay',
      message: 'Negative GE options.startDelay values were clamped to 0 frames in Animation IR.',
    });
  }
  const scaled = scaleIRParticleScalar(clamped.expression, frameRate);

  if (scaled.type === 'curve' || isConstantParticleScalar(scaled, 0)) {
    return undefined;
  }

  return scaled;
}

export function parseParticleStartSize(
  options: Record<string, unknown>,
  ratio: number,
  parseCtx: ParticleModuleParseContext,
): IRParticleSizeExpression | undefined {
  if (options['start3DSize'] === true) {
    const rawX = parseGEParticleScalarExpression(options['startSizeX']) ?? { type: 'constant', value: 0 };
    const rawY = parseGEParticleScalarExpression(options['startSizeY']) ?? { type: 'constant', value: 0 };
    const clampedX = clampIRParticleScalarRange(rawX, 0);
    const clampedY = clampIRParticleScalarRange(rawY, 0);

    if (clampedX.clamped || clampedY.clamped) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_SIZE_CLAMPED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'options.startSizeX',
        feature: 'particle-size',
        message: 'Negative GE options.startSizeX/Y values were clamped to 0 pixels in Animation IR.',
      });
    }

    return {
      x: scaleIRParticleScalar(clampedX.expression, 1 / ratio),
      y: scaleIRParticleScalar(clampedY.expression, 1 / ratio),
    };
  }

  if (options['startSize'] == null) {
    // GE evaluates omitted `options.startSize` to 0 rather than IR's 10px default.
    return { type: 'constant', value: 0 };
  }

  const rawSize = parseGEParticleScalarExpression(options['startSize']);

  if (rawSize == null) {
    return undefined;
  }
  const clampedSize = clampIRParticleScalarRange(rawSize, 0);

  if (clampedSize.clamped) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_SIZE_CLAMPED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'options.startSize',
      feature: 'particle-size',
      message: 'Negative GE options.startSize values were clamped to 0 pixels in Animation IR.',
    });
  }

  const sizeX = scaleIRParticleScalar(clampedSize.expression, 1 / ratio);
  const rawAspect = parseGEParticleScalarExpression(options['sizeAspect']);

  if (rawAspect == null || isConstantParticleScalar(rawAspect, 1)) {
    return sizeX;
  }

  if (rawAspect.type === 'constant') {
    const aspect = rawAspect.value;

    if (aspect < 0) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_SIZE_CLAMPED',
        severity: 'warning',
        action: 'approximated',
        subpath: 'options.sizeAspect',
        feature: 'particle-size',
        message: 'Negative GE options.sizeAspect produced negative Y particle size and was clamped to 0 in IR.',
      });
    }
    const sizeY: IRParticleScalarExpression = aspect <= 0
      ? { type: 'constant', value: 0 }
      : scaleIRParticleScalar(sizeX, 1 / aspect);

    if (sizeX.type === 'randomBetweenConstants' && aspect > 0) {
      pushParticleImportDiagnostic(parseCtx, {
        code: 'GE_PARTICLE_SIZE_ASPECT_APPROXIMATED',
        severity: 'info',
        action: 'approximated',
        subpath: 'options.sizeAspect',
        feature: 'particle-size',
        message:
          'GE random startSize with non-unit sizeAspect locks per-particle X/Y aspect; ' +
          'IR per-axis random size samples X and Y independently.',
      });
    }

    return { x: sizeX, y: sizeY };
  }

  const meanAspect = estimateMeanPositiveScalar(rawAspect, 0).value;
  const sizeY: IRParticleScalarExpression = meanAspect <= 0
    ? { type: 'constant', value: 0 }
    : scaleIRParticleScalar(sizeX, 1 / meanAspect);

  pushParticleImportDiagnostic(parseCtx, {
    code: 'GE_PARTICLE_SIZE_ASPECT_APPROXIMATED',
    severity: 'warning',
    action: 'approximated',
    subpath: 'options.sizeAspect',
    feature: 'particle-size',
    message: 'GE random or curve-driven options.sizeAspect was approximated as per-axis { x, y } startSize in IR.',
  });

  return { x: sizeX, y: sizeY };
}

export function parseParticleStartRotation(
  options: Record<string, unknown>,
  parseCtx: ParticleModuleParseContext,
): IRParticleRotationExpression | undefined {
  const rx = parseGEParticleScalarExpression(options['startRotationX']);
  const ry = parseGEParticleScalarExpression(options['startRotationY']);
  const rz = parseGEParticleScalarExpression(options['startRotationZ']);
  const hasX = rx != null && !isConstantParticleScalar(rx, 0);
  const hasY = ry != null && !isConstantParticleScalar(ry, 0);
  const hasZ = rz != null && !isConstantParticleScalar(rz, 0);
  const activeAxes = (hasX ? 1 : 0) + (hasY ? 1 : 0) + (hasZ ? 1 : 0);

  if (activeAxes === 0) {
    return undefined;
  }
  if (!hasX && !hasY && rz != null) {
    return rz;
  }
  if (
    (rx == null || rx.type === 'constant') &&
    (ry == null || ry.type === 'constant') &&
    (rz == null || rz.type === 'constant')
  ) {
    const [irX, irY, irZ] = convertGEParticleEulerToIR(
      rx?.value ?? 0,
      ry?.value ?? 0,
      rz?.value ?? 0,
    );

    if (Math.abs(irX) <= 1e-6 && Math.abs(irY) <= 1e-6) {
      return Math.abs(irZ) <= 1e-6 ? undefined : { type: 'constant', value: irZ };
    }

    return {
      ...(Math.abs(irX) > 1e-6 && { x: { type: 'constant', value: irX } }),
      ...(Math.abs(irY) > 1e-6 && { y: { type: 'constant', value: irY } }),
      ...(Math.abs(irZ) > 1e-6 && { z: { type: 'constant', value: irZ } }),
    };
  }

  if (activeAxes >= 2) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'options.startRotationX',
      feature: 'particle-rotation',
      message:
        'GE dynamic multi-axis particle startRotation composes in Rz * Ry * Rx order ' +
        'whereas IR specifies Rx * Ry * Rz.',
    });
  }

  return {
    ...(hasX && rx != null && { x: scaleIRParticleScalar(rx, -1) }),
    ...(hasY && ry != null && { y: ry }),
    ...(hasZ && rz != null && { z: rz }),
  };
}

function parseConstantOrRandomTurbulenceAxis(
  rawValue: unknown,
  parsed: IRParticleScalarExpression | undefined,
): { center: number; halfSpan: number } | undefined {
  if (rawValue == null) {
    return { center: 0, halfSpan: 0 };
  }
  if (parsed == null) {
    return undefined;
  }
  if (parsed.type === 'constant') {
    return { center: parsed.value, halfSpan: 0 };
  }
  if (parsed.type === 'randomBetweenConstants') {
    return {
      center: (parsed.min + parsed.max) / 2,
      halfSpan: Math.abs(parsed.max - parsed.min) / 2,
    };
  }

  return undefined;
}

function estimateExpressionMaxSpan(expression: IRParticleScalarExpression | undefined): number {
  if (expression == null) {
    return 0;
  }
  if (expression.type === 'constant') {
    return Math.abs(expression.value);
  }
  if (expression.type === 'randomBetweenConstants') {
    return Math.max(Math.abs(expression.min), Math.abs(expression.max));
  }

  let maxAbs = 0;

  for (const kf of expression.keyframes) {
    maxAbs = Math.max(maxAbs, Math.abs(kf.value));
  }

  return maxAbs;
}

export function parseShapeTurbulence(
  rawShape: Record<string, unknown>,
  isPlanarXYDirection: boolean,
  hasNonPointGeometry: boolean,
  parseCtx: ParticleModuleParseContext,
): Pick<IRParticleShapeBase, 'rotation' | 'spread'> {
  const rawX = rawShape['turbulenceX'];
  const rawY = rawShape['turbulenceY'];
  const rawZ = rawShape['turbulenceZ'];
  const turbX = parseGEParticleScalarExpression(rawX);
  const turbY = parseGEParticleScalarExpression(rawY);
  const turbZ = parseGEParticleScalarExpression(rawZ);
  const hasRawTurb =
    (rawX != null && !isConstantParticleScalar(turbX, 0)) ||
    (rawY != null && !isConstantParticleScalar(turbY, 0)) ||
    (rawZ != null && !isConstantParticleScalar(turbZ, 0));

  if (!hasRawTurb) {
    return {};
  }

  const ax = parseConstantOrRandomTurbulenceAxis(rawX, turbX);
  const ay = parseConstantOrRandomTurbulenceAxis(rawY, turbY);
  const az = parseConstantOrRandomTurbulenceAxis(rawZ, turbZ);

  if (ax != null && ay != null && az != null) {
    const matchesPlanarSpread = isPlanarXYDirection && ax.halfSpan <= 1e-4 && ay.halfSpan <= 1e-4;
    const matchesIsotropic3DSpread =
      Math.abs(ax.halfSpan - ay.halfSpan) <= 1e-4 &&
      Math.abs(ax.halfSpan - az.halfSpan) <= 1e-4;

    if (matchesPlanarSpread || matchesIsotropic3DSpread) {
      const eulerIR = convertGEParticleEulerToIR(ax.center, ay.center, az.center);
      const rotation: IRVec3 | undefined = isNonZeroVec3(eulerIR, 1e-9) ? eulerIR : undefined;
      const clampedSpread = normalizeZero(Math.min(180, az.halfSpan));
      const spread = clampedSpread > 1e-6 ? clampedSpread : undefined;

      if (az.halfSpan > 180 + 1e-4) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
          severity: 'warning',
          action: 'approximated',
          subpath: 'shape.turbulenceZ',
          feature: 'particle-shape-turbulence',
          message: `GE shape turbulence half-spread (${az.halfSpan}) exceeded 180 deg and was clamped to 180.`,
        });
      } else if (rotation != null && hasNonPointGeometry) {
        pushParticleImportDiagnostic(parseCtx, {
          code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
          severity: 'info',
          action: 'approximated',
          subpath: 'shape',
          feature: 'particle-shape-turbulence',
          message:
            'GE shape turbulence rotates emission directions without rotating spawn geometry; ' +
            'mapped to IR shape.rotation while retaining raw turbulence in preservedData.',
        });
      }

      return {
        ...(rotation != null && { rotation }),
        ...(spread != null && { spread }),
      };
    }
  }

  const approximatedSpread = Math.min(
    180,
    Math.max(
      estimateExpressionMaxSpan(turbX),
      estimateExpressionMaxSpan(turbY),
      estimateExpressionMaxSpan(turbZ),
    ),
  );

  pushParticleImportDiagnostic(parseCtx, {
    code: 'GE_PARTICLE_SHAPE_TURBULENCE_APPROXIMATED',
    severity: 'warning',
    action: 'approximated',
    subpath: 'shape',
    feature: 'particle-shape-turbulence',
    message:
      'GE per-axis, unparseable, or curve-driven shape turbulence was approximated with IR uniform angular spread; ' +
      'raw turbulence expressions remain in preservedData.',
  });

  return approximatedSpread > 0 ? { spread: normalizeZero(approximatedSpread) } : {};
}

export function parseGEParticleRotationOverLifetime(
  rawRotation: unknown,
  startLifetimeSecondsExpr: IRParticleScalarExpression,
  parseCtx: ParticleModuleParseContext,
): IRParticleRotationExpression | undefined {
  if (!isRecord(rawRotation)) {
    return undefined;
  }

  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);
  const separateAxes = rawRotation['separateAxes'] === true;
  const parsedX = separateAxes
    ? parseGECumulativeAngleToIRAngularVelocity(rawRotation['x'], lifetimeInfo.value, -1)
    : { expression: undefined, approximatedStepOrCurve: false, invalid: false };
  const parsedY = separateAxes
    ? parseGECumulativeAngleToIRAngularVelocity(rawRotation['y'], lifetimeInfo.value, 1)
    : { expression: undefined, approximatedStepOrCurve: false, invalid: false };
  const parsedZ = parseGECumulativeAngleToIRAngularVelocity(rawRotation['z'], lifetimeInfo.value, 1);

  if (parsedX.invalid || parsedY.invalid || parsedZ.invalid) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message: 'GE rotationOverLifetime contains an unsupported expression and was retained in preservedData.',
    });
  }

  const hasX = parsedX.expression != null && !isConstantParticleScalar(parsedX.expression, 0);
  const hasY = parsedY.expression != null && !isConstantParticleScalar(parsedY.expression, 0);
  const hasZ = parsedZ.expression != null && !isConstantParticleScalar(parsedZ.expression, 0);
  const hadStepOrApprox =
    parsedX.approximatedStepOrCurve || parsedY.approximatedStepOrCurve || parsedZ.approximatedStepOrCurve;
  const activeAxes = (hasX ? 1 : 0) + (hasY ? 1 : 0) + (hasZ ? 1 : 0);

  if (hadStepOrApprox || (activeAxes > 0 && !lifetimeInfo.isConstant)) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_ROTATION_OVER_LIFETIME_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE 2.11.0 evaluates rotationOverLifetime as cumulative angle over normalized particle age; ' +
        'converted to IR angular velocity (deg/s) while retaining raw expressions in preservedData.',
    });
  }
  if (activeAxes >= 2) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_3D_ROTATION_ORDER_APPROXIMATED',
      severity: 'info',
      action: 'approximated',
      subpath: 'rotationOverLifetime',
      feature: 'particle-rotation',
      message:
        'GE multi-axis particle rotationOverLifetime composes in Rz * Ry * Rx order whereas IR specifies Rx * Ry * Rz.',
    });
  }

  if (activeAxes === 0) {
    return undefined;
  }
  if (!hasX && !hasY && parsedZ.expression != null) {
    return parsedZ.expression;
  }

  return {
    ...(hasX && parsedX.expression != null && { x: parsedX.expression }),
    ...(hasY && parsedY.expression != null && { y: parsedY.expression }),
    ...(hasZ && parsedZ.expression != null && { z: parsedZ.expression }),
  };
}

export function parseGEParticleTextureSheetAnimation(
  rawSheet: unknown,
  startLifetimeSecondsExpr: IRParticleScalarExpression,
  parseCtx: ParticleModuleParseContext,
): IRParticleTextureSheetAnimation | undefined {
  if (!isRecord(rawSheet)) {
    return undefined;
  }

  const rows = rawSheet['row'];
  const columns = rawSheet['col'];

  if (
    typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 1 ||
    typeof columns !== 'number' || !Number.isSafeInteger(columns) || columns < 1
  ) {
    return undefined;
  }

  const maxFrames = rows * columns;
  const rawTotal = rawSheet['total'];
  const activeFrames = typeof rawTotal === 'number' && Number.isSafeInteger(rawTotal) && rawTotal >= 1
    ? Math.min(rawTotal, maxFrames)
    : maxFrames;
  const totalFrames = activeFrames !== maxFrames ? activeFrames : undefined;

  if (rawSheet['animate'] !== true) {
    return {
      rows,
      columns,
      ...(totalFrames != null && { totalFrames }),
      ...(activeFrames > 1 && {
        startFrame: { type: 'randomBetweenConstants', min: 0, max: activeFrames - 1 },
      }),
      cycles: 0,
    };
  }

  const rawCycles = parseGEParticleScalarExpression(rawSheet['cycles']);
  let cycles: number | undefined;
  let approximated = rawSheet['cycles'] != null && rawCycles == null;

  if (rawCycles != null) {
    if (rawCycles.type === 'constant') {
      cycles = Math.max(0, rawCycles.value);
      approximated ||= rawCycles.value < 0;
    } else {
      const meanCycles = estimateMeanPositiveScalar(rawCycles, 0);

      cycles = Math.max(0, meanCycles.value);
      approximated = true;
    }
  }

  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);
  const rawDelay = parseGEParticleScalarExpression(rawSheet['animationDelay']);
  const rawDuration = parseGEParticleScalarExpression(rawSheet['animationDuration']);
  // GE defaults omitted `animationDuration` to 1 second (`createValueGetter(tsa.animationDuration || 1)`).
  const durationSecondsInfo = rawDuration == null
    ? { value: 1, isConstant: true }
    : estimateMeanPositiveScalar(rawDuration, 1);
  const hasDelay =
    (rawSheet['animationDelay'] != null && rawDelay == null) ||
    (rawDelay != null && !isConstantParticleScalar(rawDelay, 0));
  const durationMatchesLifetime =
    rawSheet['animationDuration'] == null || rawDuration != null
      ? (lifetimeInfo.isConstant &&
          durationSecondsInfo.isConstant &&
          Math.abs(durationSecondsInfo.value - lifetimeInfo.value) <= 1e-3 * Math.max(1, lifetimeInfo.value))
      : false;

  if (hasDelay || !durationMatchesLifetime) {
    approximated = true;
  }

  if (approximated) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_TEXTURE_SHEET_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'textureSheetAnimation',
      feature: 'particle-texture-sheet',
      message:
        'GE particle textureSheetAnimation variable cycles or animationDelay/animationDuration (in seconds) ' +
        'differing from startLifetime were approximated in Animation IR.',
    });
  }

  return {
    rows,
    columns,
    ...(totalFrames != null && { totalFrames }),
    ...(cycles != null && Math.abs(cycles - 1) > 1e-6 && { cycles: normalizeZero(cycles) }),
  };
}
