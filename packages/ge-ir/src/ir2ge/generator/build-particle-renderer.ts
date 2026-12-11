import type {
  IRBlendMode, IRImageSourceRect, IRParticleRenderer, IRParticleScalarExpression,
  IRParticleTextureSheetAnimation,
} from '@galacean/animation-ir';
import { IRParticleRenderMode, IRParticleSideMode } from '@galacean/animation-ir';
import { BlendingMode, RenderMode, SideMode, ValueType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { isRecord, normalizeJSONValue } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import {
  isConstantParticleScalar, parseGEParticleScalarExpression, restoreGEParticleScalarExpression,
  scaleIRParticleScalar,
} from '../../common/particle-expression';
import { parseGEParticleTextureSheetAnimation } from '../../common/parse-particle-fields';
import { areIRValuesClose, estimateMeanPositiveScalar } from '../../common/particle-math';
import {
  mapGESplitToSourceRect, mapSourceRectToGESplit, parseSpriteSplits,
} from '../../common/sprite-split';
import { isMappedGEBlendingMode, mapBlendModeToGE } from '../mapping';
import {
  pushParticleExportDiagnostic, resolveParticleTextureDataPath, type ParticleModuleBuildContext,
} from './particle-build-context';

function sourceRectsMatch(left: IRImageSourceRect | undefined, right: IRImageSourceRect | undefined): boolean {
  if (left == null || right == null) {
    return left === right;
  }

  return Math.abs(left.u - right.u) <= 1e-5 &&
    Math.abs(left.v - right.v) <= 1e-5 &&
    Math.abs(left.width - right.width) <= 1e-5 &&
    Math.abs(left.height - right.height) <= 1e-5 &&
    (left.rotated === true) === (right.rotated === true);
}

function mapIRRenderModeToGE(mode: IRParticleRenderer['renderMode']): RenderMode {
  switch (mode) {
    case IRParticleRenderMode.Quad3D:
      return RenderMode.MESH;
    case IRParticleRenderMode.VerticalBillboard:
      return RenderMode.VERTICAL_BILLBOARD;
    case IRParticleRenderMode.HorizontalBillboard:
      return RenderMode.HORIZONTAL_BILLBOARD;
    case IRParticleRenderMode.Billboard:
    default:
      return RenderMode.BILLBOARD;
  }
}

function mapIRSideModeToGE(mode: IRParticleRenderer['side']): SideMode {
  switch (mode) {
    case IRParticleSideMode.Front:
      return SideMode.FRONT;
    case IRParticleSideMode.Back:
      return SideMode.BACK;
    case IRParticleSideMode.Both:
    default:
      return SideMode.DOUBLE;
  }
}

export function buildGEParticleRendererAndSplits(
  renderer: IRParticleRenderer | undefined,
  layerBlendMode: IRBlendMode | undefined,
  rawPreservedRenderer: unknown,
  rawPreservedSplits: unknown,
  buildCtx: ParticleModuleBuildContext,
): {
  renderer: Record<string, unknown>;
  splits?: unknown;
} {
  const preservedRenderer = isRecord(rawPreservedRenderer) ? rawPreservedRenderer : undefined;
  const outRenderer: Record<string, unknown> = preservedRenderer != null
    ? normalizeJSONValue(preservedRenderer)
    : {};

  if (
    renderer?.blendMode != null &&
    layerBlendMode != null &&
    renderer.blendMode !== layerBlendMode &&
    renderer.blendMode !== 'normal' &&
    layerBlendMode !== 'normal'
  ) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_LAYER_BLEND_MODE_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'renderer.blendMode',
      feature: 'particle-renderer',
      message:
        'GE ParticleSystem has a single material blending mode; content.renderer.blendMode took precedence ' +
        'over Layer blendMode.',
    });
  }

  const effectiveBlendMode = renderer?.blendMode ?? layerBlendMode;
  const blending = mapBlendModeToGE(effectiveBlendMode);

  if (effectiveBlendMode != null && effectiveBlendMode !== 'normal' && blending == null) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_BLEND_MODE_UNSUPPORTED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'renderer.blendMode',
      feature: 'particle-renderer',
      message:
        `GE ParticleSystem does not support blend mode '${effectiveBlendMode}'; ` +
        'fell back to normal alpha blending.',
    });
  }

  if (blending == null) {
    if (
      effectiveBlendMode != null ||
      outRenderer['blending'] === BlendingMode.ALPHA ||
      isMappedGEBlendingMode(outRenderer['blending'])
    ) {
      delete outRenderer['blending'];
    }
  } else {
    outRenderer['blending'] = blending;
  }

  const renderMode = mapIRRenderModeToGE(renderer?.renderMode);

  if (renderMode !== RenderMode.BILLBOARD || outRenderer['renderMode'] !== undefined || preservedRenderer == null) {
    outRenderer['renderMode'] = renderMode;
  }

  if (renderer?.side != null && renderer.side !== IRParticleSideMode.Both) {
    outRenderer['side'] = mapIRSideModeToGE(renderer.side);
  } else if (preservedRenderer?.['side'] === SideMode.DOUBLE) {
    outRenderer['side'] = SideMode.DOUBLE;
  } else {
    delete outRenderer['side'];
  }

  const pivot = renderer?.pivot ?? [0.5, 0.5];

  outRenderer['anchor'] = [
    normalizeZero(roundNumber(pivot[0] - 0.5, 4)),
    normalizeZero(roundNumber(0.5 - pivot[1], 4)),
  ];
  delete outRenderer['particleOrigin'];

  const textureDataPath = resolveParticleTextureDataPath(
    renderer?.assetId,
    preservedRenderer?.['texture'],
    buildCtx.ctx,
  );

  if (textureDataPath != null) {
    outRenderer['texture'] = textureDataPath;
  } else {
    delete outRenderer['texture'];
  }

  const preservedSplits = parseSpriteSplits(rawPreservedSplits);
  let splits: unknown;

  if (renderer?.sourceRect != null) {
    if (
      preservedSplits != null &&
      preservedSplits.length > 0 &&
      sourceRectsMatch(mapGESplitToSourceRect(preservedSplits[0]), renderer.sourceRect)
    ) {
      splits = normalizeJSONValue(rawPreservedSplits);
    } else {
      splits = [mapSourceRectToGESplit(renderer.sourceRect)];
    }
  } else if (
    preservedSplits != null &&
    preservedSplits.length > 0 &&
    mapGESplitToSourceRect(preservedSplits[0]) == null
  ) {
    splits = normalizeJSONValue(rawPreservedSplits);
  }

  return {
    renderer: outRenderer,
    ...(splits !== undefined && { splits }),
  };
}

function isDefaultLinearZeroToOne(expression: IRParticleScalarExpression | undefined): boolean {
  if (expression == null) {
    return true;
  }
  if (expression.type !== 'curve' || expression.keyframes.length !== 2) {
    return false;
  }
  const [first, second] = expression.keyframes;

  return Math.abs(first.progress) <= 1e-6 &&
    Math.abs(first.value) <= 1e-6 &&
    first.hold !== true &&
    first.outControl == null &&
    Math.abs(second.progress - 1) <= 1e-6 &&
    Math.abs(second.value - 1) <= 1e-6 &&
    second.inControl == null;
}

export function buildGEParticleTextureSheetAnimation(
  sheet: IRParticleTextureSheetAnimation | undefined,
  startLifetimeFramesExpr: IRParticleScalarExpression,
  rawPreservedSheet: unknown,
  rawPreservedStartLifetime: unknown,
  buildCtx: ParticleModuleBuildContext,
): Record<string, unknown> | undefined {
  if (sheet == null) {
    return undefined;
  }

  const preservedSheet = isRecord(rawPreservedSheet) ? rawPreservedSheet : undefined;
  const startLifetimeSecondsExpr = scaleIRParticleScalar(startLifetimeFramesExpr, 1 / buildCtx.ctx.frameRate);
  const preservedLifetimeSecondsExpr = rawPreservedStartLifetime != null
    ? parseGEParticleScalarExpression(rawPreservedStartLifetime)
    : undefined;
  const lifetimeUnchanged =
    preservedLifetimeSecondsExpr != null &&
    areIRValuesClose(preservedLifetimeSecondsExpr, startLifetimeSecondsExpr);

  if (preservedSheet != null && lifetimeUnchanged) {
    const parsedPreserved = parseGEParticleTextureSheetAnimation(
      preservedSheet,
      startLifetimeSecondsExpr,
    );

    if (areIRValuesClose(parsedPreserved, sheet)) {
      return normalizeJSONValue(preservedSheet);
    }
  }

  const maxFrames = sheet.rows * sheet.columns;
  const activeFrames = sheet.totalFrames ?? maxFrames;
  const cycles = sheet.cycles ?? 1;
  const isFullRandomStaticTile =
    cycles === 0 &&
    (activeFrames === 1
      ? (sheet.startFrame == null || isConstantParticleScalar(sheet.startFrame, 0))
      : (sheet.startFrame?.type === 'randomBetweenConstants' &&
          Math.abs(sheet.startFrame.min) <= 1e-6 &&
          Math.abs(sheet.startFrame.max - (activeFrames - 1)) <= 1e-6));
  const lifetimeInfo = estimateMeanPositiveScalar(startLifetimeSecondsExpr, 1);
  const needsCustomCurveApprox =
    !isFullRandomStaticTile &&
    ((sheet.startFrame != null && !isConstantParticleScalar(sheet.startFrame, 0)) ||
      !isDefaultLinearZeroToOne(sheet.frameOverLifetime));
  const needsVariableLifetimeApprox = !isFullRandomStaticTile && !lifetimeInfo.isConstant;

  if (needsCustomCurveApprox || needsVariableLifetimeApprox) {
    pushParticleExportDiagnostic(buildCtx, {
      code: 'GE_PARTICLE_TEXTURE_SHEET_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'textureSheetAnimation',
      feature: 'particle-texture-sheet',
      message:
        'GE ParticleSystem textureSheetAnimation evaluates animationDuration in seconds and does not support ' +
        'arbitrary startFrame offsets or custom frameOverLifetime curves.',
    });
  }

  const out: Record<string, unknown> = preservedSheet != null
    ? normalizeJSONValue(preservedSheet)
    : {};

  out['row'] = sheet.rows;
  out['col'] = sheet.columns;
  if (sheet.totalFrames != null) {
    out['total'] = sheet.totalFrames;
  } else if (preservedSheet?.['total'] === maxFrames) {
    out['total'] = maxFrames;
  } else {
    delete out['total'];
  }

  if (isFullRandomStaticTile) {
    out['animate'] = false;
    out['cycles'] = [ValueType.CONSTANT, 0];
    out['animationDuration'] = [ValueType.CONSTANT, roundNumber(lifetimeInfo.value, 6)];
    delete out['animationDelay'];

    return out;
  }

  out['animate'] = true;
  out['cycles'] = restoreGEParticleScalarExpression(
    { type: 'constant', value: cycles },
    preservedSheet?.['cycles'],
  );
  // In `effects-core@2.11.0`, `particleVert` divides elapsed particle time (seconds) by `animationDuration`.
  out['animationDuration'] = [ValueType.CONSTANT, roundNumber(lifetimeInfo.value, 6)];
  delete out['animationDelay'];

  return out;
}
