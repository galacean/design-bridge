import type { IRParticleRenderer, IRVec2 } from '@galacean/animation-ir';
import { IRParticleRenderMode, IRParticleSideMode } from '@galacean/animation-ir';
import { ParticleOrigin, RenderMode, SideMode } from '@galacean/effects-specification';
import { isRecord } from '../../common/json-normalization';
import { cleanNormalizedCoordinate } from '../../common/math';
import { readFiniteNumber } from '../../common/particle-math';
import { mapGESplitToSourceRect, parseSpriteSplits } from '../../common/sprite-split';
import { mapBlendModeToIR } from '../mapping';
import {
  pushParticleImportDiagnostic, type ParticleModuleParseContext,
} from './particle-parse-context';

const PARTICLE_ORIGIN_ANCHOR_MAP: Readonly<Record<number, readonly [number, number]>> = {
  [ParticleOrigin.PARTICLE_ORIGIN_CENTER]: [0, 0],
  [ParticleOrigin.PARTICLE_ORIGIN_LEFT_TOP]: [-0.5, 0.5],
  [ParticleOrigin.PARTICLE_ORIGIN_LEFT_CENTER]: [-0.5, 0],
  [ParticleOrigin.PARTICLE_ORIGIN_LEFT_BOTTOM]: [-0.5, -0.5],
  [ParticleOrigin.PARTICLE_ORIGIN_CENTER_TOP]: [0, 0.5],
  [ParticleOrigin.PARTICLE_ORIGIN_CENTER_BOTTOM]: [0, -0.5],
  [ParticleOrigin.PARTICLE_ORIGIN_RIGHT_TOP]: [0.5, 0.5],
  [ParticleOrigin.PARTICLE_ORIGIN_RIGHT_CENTER]: [0.5, 0],
  [ParticleOrigin.PARTICLE_ORIGIN_RIGHT_BOTTOM]: [0.5, -0.5],
};

function parseQuadPivot(rawRenderer: Record<string, unknown> | undefined): IRVec2 | undefined {
  if (rawRenderer == null) {
    return undefined;
  }
  const rawAnchor = rawRenderer['anchor'];
  let gx = 0;
  let gy = 0;

  if (Array.isArray(rawAnchor) && rawAnchor.length >= 2) {
    const ax = readFiniteNumber(rawAnchor[0]);
    const ay = readFiniteNumber(rawAnchor[1]);

    if (ax != null && ay != null) {
      gx = ax;
      gy = ay;
    }
  } else if (typeof rawRenderer['particleOrigin'] === 'number') {
    const originOffset = PARTICLE_ORIGIN_ANCHOR_MAP[rawRenderer['particleOrigin']];

    if (originOffset != null) {
      gx = originOffset[0];
      gy = originOffset[1];
    }
  }

  const px = cleanNormalizedCoordinate(gx + 0.5);
  const py = cleanNormalizedCoordinate(0.5 - gy);

  return Math.abs(px - 0.5) <= 1e-6 && Math.abs(py - 0.5) <= 1e-6 ? undefined : [px, py];
}

function mapGERenderModeToIR(value: unknown): IRParticleRenderMode | undefined {
  switch (value) {
    case RenderMode.MESH:
      return IRParticleRenderMode.Quad3D;
    case RenderMode.VERTICAL_BILLBOARD:
      return IRParticleRenderMode.VerticalBillboard;
    case RenderMode.HORIZONTAL_BILLBOARD:
      return IRParticleRenderMode.HorizontalBillboard;
    case RenderMode.BILLBOARD:
    default:
      return undefined;
  }
}

function mapGESideModeToIR(value: unknown): IRParticleSideMode | undefined {
  switch (value) {
    case SideMode.FRONT:
      return IRParticleSideMode.Front;
    case SideMode.BACK:
      return IRParticleSideMode.Back;
    case SideMode.DOUBLE:
    default:
      return undefined;
  }
}

export function parseGEParticleRenderer(
  component: Record<string, unknown>,
  parseCtx: ParticleModuleParseContext,
): IRParticleRenderer | undefined {
  const rawRenderer = isRecord(component['renderer']) ? component['renderer'] : undefined;
  const assetId = parseCtx.resolveTextureAssetId(rawRenderer?.['texture']);
  const splits = parseSpriteSplits(component['splits']);

  if (splits != null && splits.length > 1) {
    pushParticleImportDiagnostic(parseCtx, {
      code: 'GE_PARTICLE_MULTI_SPLITS_APPROXIMATED',
      severity: 'warning',
      action: 'approximated',
      subpath: 'splits',
      feature: 'particle-renderer',
      message: 'GE ParticleSystem defines multiple split entries; IR sourceRect imported the primary split.',
    });
  }
  const sourceRect = splits != null && splits.length > 0 ? mapGESplitToSourceRect(splits[0]) : undefined;
  const renderMode = mapGERenderModeToIR(rawRenderer?.['renderMode']);
  const blendMode = typeof rawRenderer?.['blending'] === 'number' && Number.isFinite(rawRenderer['blending'])
    ? mapBlendModeToIR(rawRenderer['blending'])
    : undefined;
  const pivot = parseQuadPivot(rawRenderer);
  const side = mapGESideModeToIR(rawRenderer?.['side']);

  if (
    assetId == null &&
    sourceRect == null &&
    renderMode == null &&
    blendMode == null &&
    pivot == null &&
    side == null
  ) {
    return undefined;
  }

  return {
    ...(assetId != null && { assetId }),
    ...(sourceRect != null && { sourceRect }),
    ...(renderMode != null && { renderMode }),
    ...(blendMode != null && { blendMode }),
    ...(pivot != null && { pivot }),
    ...(side != null && { side }),
  };
}
