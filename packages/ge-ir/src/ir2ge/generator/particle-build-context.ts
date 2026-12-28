import type { IRParticleScalarExpression, IRVec3 } from '@galacean/animation-ir';
import { getIRResourceSourceUrl, type ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { type DataPath, ValueType } from '@galacean/effects-specification';
import { normalizeZero } from '../../common/coordinate-mapping';
import { resolveDataPathId, toDataPath } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import { roundNumber } from '../../common/math';
import { evaluateBezierCurveSegmentAt } from '../../common/particle-math';
import type { LayerGenerationContext } from '../types';
import { registerGETexture } from './component-preservation';
import { normalizeInlineSVGTextureUrl } from './normalize-svg-texture';

export interface ParticleModuleBuildContext {
  readonly ctx: LayerGenerationContext;
  readonly layerId: string;
  readonly contentPath: string;
  readonly particleFollowParent: boolean;
  readonly mapEmitterLocalToGEWorld: (localPixels: IRVec3) => [number, number, number];
  readonly emitterPositionDynamic: boolean;
}

export function pushParticleExportDiagnostic(
  buildCtx: ParticleModuleBuildContext,
  options: {
    code: string;
    severity: 'info' | 'warning';
    action: ConversionDiagnostic['action'];
    subpath: string;
    feature: string;
    message: string;
  },
): void {
  buildCtx.ctx.diagnostics.push({
    code: options.code,
    severity: options.severity,
    action: options.action,
    path: `${buildCtx.contentPath}.${options.subpath}`,
    sourceId: buildCtx.layerId,
    feature: options.feature,
    message: options.message,
  });
}

const PRESERVED_TEXTURE_SAMPLER_KEYS = [
  'flipY', 'wrapS', 'wrapT', 'minFilter', 'magFilter', 'premultiplyAlpha',
] as const;

function hasExplicitUrlScheme(url: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) || url.startsWith('//');
}

function doesSourceUrlMatchResolvedUrl(rawSourceUrl: string, resolvedUrl: string): boolean {
  if (rawSourceUrl === resolvedUrl) {
    return true;
  }
  if (hasExplicitUrlScheme(rawSourceUrl)) {
    return false;
  }
  const normalizedRelative = rawSourceUrl.replace(/^(?:\.\.?\/)+/, '').replace(/^\/+/, '');

  return normalizedRelative.length > 0 &&
    (resolvedUrl === normalizedRelative || resolvedUrl.endsWith(`/${normalizedRelative}`));
}

function lookupPreservedTextureAndImage(
  preservedTexId: string | undefined,
  sourceScene: Record<string, unknown> | undefined,
): {
  sourceTex?: Record<string, unknown>;
  sourceImgId?: string;
  sourceImg?: Record<string, unknown>;
} {
  if (preservedTexId == null || sourceScene == null) {
    return {};
  }
  const sourceTextures = Array.isArray(sourceScene['textures'])
    ? sourceScene['textures'].filter(isRecord)
    : [];
  const sourceImages = Array.isArray(sourceScene['images'])
    ? sourceScene['images'].filter(isRecord)
    : [];
  const sourceTex = sourceTextures.find(tex => tex['id'] === preservedTexId);
  const sourceRef = sourceTex?.['source'];
  const sourceImgId = resolveDataPathId(sourceRef);
  const sourceImg = sourceImgId != null
    ? sourceImages.find(img => img['id'] === sourceImgId)
    : (typeof sourceRef === 'number' && Number.isInteger(sourceRef) && sourceRef >= 0
        ? sourceImages[sourceRef]
        : undefined);

  return { sourceTex, sourceImgId, sourceImg };
}

export function resolveParticleTextureDataPath(
  assetId: string | undefined,
  preservedTextureRef: unknown,
  ctx: LayerGenerationContext,
): DataPath | undefined {
  const preservedTexId = resolveDataPathId(preservedTextureRef);
  const { sourceTex, sourceImgId, sourceImg } = lookupPreservedTextureAndImage(preservedTexId, ctx.sourceScene);

  if (assetId == null) {
    // Retain source textures whose underlying GE image has no URL (e.g. template/binary images)
    // because `ge2ir` leaves `assetId` undefined for non-URL textures.
    const rawSourceUrl = sourceImg?.['url'];
    const hasNonEmptyUrl = typeof rawSourceUrl === 'string' && rawSourceUrl.trim() !== '';

    if (preservedTexId != null && sourceTex != null && !hasNonEmptyUrl) {
      return toDataPath(preservedTexId);
    }

    return undefined;
  }
  const imageAsset = ctx.imageAssetById.get(assetId);
  const textureUrl = imageAsset == null ? undefined : getIRResourceSourceUrl(imageAsset.source);

  if (textureUrl == null || textureUrl === '' || textureUrl === 'mask://placeholder') {
    return undefined;
  }

  let preservedSourceTex = sourceTex;

  // Reuse a preserved texture when its `source` is already a GE 3.10 DataPath pointing to the exact same URL;
  // when upgrading legacy numeric `texture.source` indices or resolving relative URLs via `resourceBaseUrl`,
  // copy preserved sampler flags onto a dedicated texture referencing `textureUrl`.
  if (preservedTexId != null && preservedSourceTex != null) {
    const rawSourceUrl = sourceImg?.['url'];

    if (
      sourceImgId != null &&
      rawSourceUrl === textureUrl &&
      normalizeInlineSVGTextureUrl(textureUrl).status === 'unchanged'
    ) {
      return toDataPath(preservedTexId);
    }
    if (typeof rawSourceUrl !== 'string' || !doesSourceUrlMatchResolvedUrl(rawSourceUrl, textureUrl)) {
      preservedSourceTex = undefined;
    }
  }

  const hasCustomSamplerFlags = preservedSourceTex != null &&
    PRESERVED_TEXTURE_SAMPLER_KEYS.some(key => preservedSourceTex?.[key] !== undefined);

  const textureOptions = {
    diagnostics: ctx.diagnostics,
    diagnosticPath: `$.assets[id=${JSON.stringify(assetId)}]`,
    sourceId: assetId,
  };

  if (hasCustomSamplerFlags && preservedSourceTex != null) {
    const preservedSampler: Record<string, unknown> = {};

    for (const key of PRESERVED_TEXTURE_SAMPLER_KEYS) {
      if (preservedSourceTex[key] !== undefined) {
        preservedSampler[key] = preservedSourceTex[key];
      }
    }

    return registerGETexture(
      ctx.collector,
      textureUrl,
      ctx.textureCache,
      { image: {}, texture: preservedSampler },
      textureOptions,
    );
  }

  return registerGETexture(ctx.collector, textureUrl, ctx.textureCache, undefined, textureOptions);
}

export function restoreScaledDimension(
  irPixels: number,
  ratio: number,
  preservedWorldValue: unknown,
  zeroFallback?: number,
): number {
  if (
    typeof preservedWorldValue === 'number' &&
    Number.isFinite(preservedWorldValue) &&
    Math.abs(preservedWorldValue / ratio - irPixels) <= 1e-9 * Math.max(1, Math.abs(irPixels))
  ) {
    return preservedWorldValue;
  }
  const scaled = roundNumber(irPixels * ratio, 6);

  return scaled === 0 && zeroFallback != null ? zeroFallback : normalizeZero(scaled);
}

export function restoreExactNumber(
  irValue: number,
  preservedValue: unknown,
  precision = 6,
): number {
  if (
    typeof preservedValue === 'number' &&
    Number.isFinite(preservedValue) &&
    Math.abs(preservedValue - irValue) <= 1e-9 * Math.max(1, Math.abs(irValue))
  ) {
    return preservedValue;
  }

  return normalizeZero(roundNumber(irValue, precision));
}

/**
 * Integrate IR angular velocity (`deg/s`) over particle `lifetimeSeconds` into a GE 2.11.0
 * cumulative angle curve (`deg` over normalized particle age `0..1`).
 */
export function convertIRAngularVelocityToGECumulativeAngle(
  expression: IRParticleScalarExpression,
  lifetimeSeconds: number,
  axisSign = 1,
): { geValue: unknown; approximatedRandom: boolean } {
  if (expression.type === 'constant') {
    const totalDeg = roundNumber(expression.value * axisSign * lifetimeSeconds, 4);

    return {
      geValue: Math.abs(totalDeg) <= 1e-6
        ? [ValueType.CONSTANT, 0]
        : [ValueType.LINE, [[0, 0], [1, normalizeZero(totalDeg)]]],
      approximatedRandom: false,
    };
  }
  if (expression.type === 'randomBetweenConstants') {
    const meanVel = (expression.min + expression.max) * 0.5;
    const totalDeg = roundNumber(meanVel * axisSign * lifetimeSeconds, 4);

    return {
      geValue: Math.abs(totalDeg) <= 1e-6
        ? [ValueType.CONSTANT, 0]
        : [ValueType.LINE, [[0, 0], [1, normalizeZero(totalDeg)]]],
      approximatedRandom: Math.abs(expression.max - expression.min) > 1e-6,
    };
  }

  const keyframes = expression.keyframes;

  if (keyframes.length === 0) {
    return { geValue: [ValueType.CONSTANT, 0], approximatedRandom: false };
  }

  const points: Array<[number, number]> = [[0, 0]];
  let cumulative = 0;
  const pushPoint = (t: number, angle: number): void => {
    const roundedT = roundNumber(t, 4);
    const roundedAngle = normalizeZero(roundNumber(angle, 4));
    const lastPoint = points[points.length - 1];

    if (lastPoint != null && Math.abs(lastPoint[0] - roundedT) <= 1e-6) {
      lastPoint[1] = roundedAngle;
    } else {
      points.push([roundedT, roundedAngle]);
    }
  };

  const first = keyframes[0];
  const firstT = Math.max(0, Math.min(1, first.progress));

  if (firstT > 1e-7) {
    cumulative += first.value * axisSign * firstT * lifetimeSeconds;
    pushPoint(firstT, cumulative);
  }

  for (let idx = 0; idx < keyframes.length - 1; idx++) {
    const k0 = keyframes[idx];
    const k1 = keyframes[idx + 1];
    const t0 = Math.max(0, Math.min(1, k0.progress));
    const t1 = Math.max(0, Math.min(1, k1.progress));
    const span = t1 - t0;

    if (span <= 1e-7) {
      continue;
    }
    if (k0.hold === true) {
      cumulative += k0.value * axisSign * span * lifetimeSeconds;
      pushPoint(t1, cumulative);

      continue;
    }
    const isConstantSegment =
      k0.outControl == null &&
      k1.inControl == null &&
      Math.abs(k1.value - k0.value) <= 1e-4;

    if (isConstantSegment) {
      const omega0 = evaluateBezierCurveSegmentAt(k0, k1, t0) * axisSign;
      const omega1 = evaluateBezierCurveSegmentAt(k0, k1, t1) * axisSign;

      cumulative += 0.5 * (omega0 + omega1) * span * lifetimeSeconds;
      pushPoint(t1, cumulative);

      continue;
    }

    const subSteps = 8;
    let prevT = t0;
    let prevOmega = evaluateBezierCurveSegmentAt(k0, k1, t0) * axisSign;

    for (let sub = 1; sub <= subSteps; sub++) {
      const nextT = t0 + (span * sub) / subSteps;
      const nextOmega = evaluateBezierCurveSegmentAt(k0, k1, nextT) * axisSign;

      cumulative += 0.5 * (prevOmega + nextOmega) * (nextT - prevT) * lifetimeSeconds;
      pushPoint(nextT, cumulative);
      prevT = nextT;
      prevOmega = nextOmega;
    }
  }

  const last = keyframes[keyframes.length - 1];
  const lastT = Math.max(0, Math.min(1, last.progress));

  if (1 - lastT > 1e-7) {
    cumulative += last.value * axisSign * (1 - lastT) * lifetimeSeconds;
    pushPoint(1, cumulative);
  }

  return {
    geValue: points.length >= 2 ? [ValueType.LINE, points] : [ValueType.CONSTANT, 0],
    approximatedRandom: false,
  };
}
