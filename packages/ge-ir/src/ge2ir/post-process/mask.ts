import { IRMaskMode, IRMatteMode, type IRMask } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { resolveDataPathId } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import { buildRuntimeMaskGeometry, compareMaskContainment } from '../../common/mask-geometry';
import type { RawLayerDescriptor } from '../post-process';
import type { GESceneContext } from '../types';

interface DescriptorTrackMatteEntry {
  descriptor: RawLayerDescriptor;
  ctx: GESceneContext;
  references: ParsedTrackMatteReference[];
}

interface TrackMatteTarget {
  entry: DescriptorTrackMatteEntry;
  descriptor: RawLayerDescriptor;
  ctx: GESceneContext;
  inverted: boolean;
}

interface LayerOwner {
  descriptor: RawLayerDescriptor;
  ctx: GESceneContext;
}

interface ParsedTrackMatteReference {
  componentId: string;
  inverted: boolean;
}

export interface GEMaskNormalizationComposition {
  sourceCompositionId: string;
  ctx: GESceneContext;
  descriptors: RawLayerDescriptor[];
}

/**
 * Normalize latest GE `trackMatte` relationships into `IRLayer.matte` and collapse
 * automatic Precomp bounds `MaskComponent` quads into `precomp.content.clipToBounds`.
 */
export function normalizeGEMasks(
  compositions: GEMaskNormalizationComposition[],
  diagnostics: ConversionDiagnostic[],
): void {
  const ownerBySourceItemId = indexLayerOwnersBySourceItemId(compositions);
  const compositionByIRId = new Map(compositions.map(composition => [composition.ctx.irCompositionId, composition]));
  const targetsBySourceComponentId = new Map<string, TrackMatteTarget[]>();
  const singleReferenceEntries: DescriptorTrackMatteEntry[] = [];

  for (const composition of compositions) {
    for (const descriptor of composition.descriptors) {
      const rawMatte = descriptor.preservedData.mask;

      if (rawMatte == null || rawMatte['isTrackMatte'] === true) {
        continue;
      }
      const rawReferences = rawMatte['references'];
      const references = parseStrictTrackMatteReferences(rawMatte);
      const targetItemId = resolveTargetItemId(descriptor, composition.ctx);

      if (
        references == null ||
        references.length === 0 ||
        targetItemId == null ||
        rawMatte['alphaMaskEnabled'] === true
      ) {
        if (Array.isArray(rawReferences) && rawReferences.length > 1) {
          diagnostics.push(createUnsupportedMaskDiagnostic(
            descriptor,
            'GE_MULTIPLE_MASK_REFERENCES_UNSUPPORTED',
            'multiple-mask-references',
            'Multiple GE mask references were retained in GE preserved data but not normalized into V1 IR.',
            'references',
          ));
        } else {
          diagnostics.push(createUnsupportedMaskDiagnostic(
            descriptor,
            'GE_MASK_UNSUPPORTED',
            'single-mask-reference',
            'The GE mask was retained in GE preserved data because its reference options cannot enter V1 IR.',
          ));
        }
        continue;
      }

      if (references.length > 1) {
        diagnostics.push(createUnsupportedMaskDiagnostic(
          descriptor,
          'GE_MULTIPLE_MASK_REFERENCES_UNSUPPORTED',
          'multiple-mask-references',
          'Multiple GE mask references were retained in GE preserved data but not normalized into V1 IR.',
          'references',
        ));
        continue;
      }

      const entry: DescriptorTrackMatteEntry = { descriptor, ctx: composition.ctx, references };
      const [reference] = references;
      const targets = targetsBySourceComponentId.get(reference.componentId) ?? [];

      singleReferenceEntries.push(entry);
      targets.push({
        entry,
        descriptor,
        ctx: composition.ctx,
        inverted: reference.inverted,
      });
      targetsBySourceComponentId.set(reference.componentId, targets);
    }
  }

  const normalizedEntries = new Set<DescriptorTrackMatteEntry>();

  for (const [sourceComponentId, targets] of targetsBySourceComponentId) {
    const targetContext = targets[0]?.ctx;
    const sourceComponent = targetContext?.componentById.get(sourceComponentId);
    const sourceItemId = resolveDataPathId(sourceComponent?.['item']);
    const sourceLayerOwner = sourceItemId == null ? undefined : ownerBySourceItemId.get(sourceItemId);

    if (normalizeLayerMatteSource(sourceComponent, sourceLayerOwner, targets)) {
      for (const target of targets) {
        normalizedEntries.add(target.entry);
      }
    }
  }

  for (const entry of singleReferenceEntries) {
    if (normalizedEntries.has(entry)) {
      continue;
    }
    diagnostics.push(createUnsupportedMaskDiagnostic(
      entry.descriptor,
      'GE_MASK_UNSUPPORTED',
      'mask-source-geometry',
      'The GE mask source was retained because it is not a supported Layer matte.',
    ));
  }

  normalizePrecompBoundsMasks(compositions, compositionByIRId);
}

function normalizeLayerMatteSource(
  sourceComponent: Record<string, unknown> | undefined,
  sourceLayerOwner: LayerOwner | undefined,
  targets: TrackMatteTarget[],
): boolean {
  const sourceMatte = sourceComponent?.['trackMatte'];

  if (
    sourceComponent == null ||
    !isRecord(sourceMatte) ||
    sourceMatte['isTrackMatte'] !== true ||
    sourceLayerOwner == null ||
    (sourceMatte['alphaMaskEnabled'] !== undefined && typeof sourceMatte['alphaMaskEnabled'] !== 'boolean')
  ) {
    return false;
  }
  const sourceLayerId = sourceLayerOwner.descriptor.layer.id;

  if (targets.some(target =>
    target.ctx.irCompositionId !== sourceLayerOwner.ctx.irCompositionId ||
    target.descriptor.layer.id === sourceLayerId ||
    target.descriptor.layer.matte != null,
  )) {
    return false;
  }
  const mode = sourceMatte['alphaMaskEnabled'] === true ? IRMatteMode.Alpha : IRMatteMode.Geometry;

  for (const target of targets) {
    target.descriptor.layer.matte = {
      sourceLayerId,
      mode,
      ...(target.inverted && { inverted: true }),
    };
    delete target.descriptor.preservedData.mask;
  }
  delete sourceLayerOwner.descriptor.preservedData.mask;

  return true;
}

function normalizePrecompBoundsMasks(
  compositions: readonly GEMaskNormalizationComposition[],
  compositionByIRId: ReadonlyMap<string, GEMaskNormalizationComposition>,
): void {
  for (const composition of compositions) {
    for (const descriptor of composition.descriptors) {
      const layer = descriptor.layer;

      if (layer.type !== 'precomp') {
        continue;
      }
      const masks = layer.masks;

      if (masks == null || masks.length === 0) {
        continue;
      }
      const referenced = compositionByIRId.get(layer.content.compositionId);
      const bounds = layer.localBounds ?? (referenced == null
        ? undefined
        : { x: 0, y: 0, width: referenced.ctx.width, height: referenced.ctx.height });

      if (bounds == null || bounds.width <= 0 || bounds.height <= 0) {
        continue;
      }
      const ratio = referenced?.ctx.ratio ?? composition.ctx.ratio;
      const origin: [number, number] = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
      const boundsMask = buildBoundsMask(bounds);
      const boundsGeometry = buildRuntimeMaskGeometry(boundsMask, ratio, origin);
      const tangentTolerance = Math.max(1e-3, 1e-4 / Math.max(ratio, 1e-6));

      if (masks.length === 1) {
        const first = masks[0];

        if (
          first.mode === IRMaskMode.Add &&
          first.inverted !== true &&
          isZeroTangentQuad(first, tangentTolerance) &&
          compareMaskContainment(buildRuntimeMaskGeometry(first, ratio, origin), boundsGeometry) === 'equal'
        ) {
          layer.content.clipToBounds = true;
          delete layer.masks;
          continue;
        }
        if (first.mode !== IRMaskMode.Subtract && first.inverted !== true) {
          const containment = compareMaskContainment(buildRuntimeMaskGeometry(first, ratio, origin), boundsGeometry);

          if (containment === 'source-contains-existing' || containment === 'equal') {
            layer.content.clipToBounds = true;
          }
        }
        continue;
      }

      const last = masks[masks.length - 1];

      if (
        last.mode === IRMaskMode.Intersect &&
        last.inverted !== true &&
        isZeroTangentQuad(last, tangentTolerance) &&
        compareMaskContainment(
          buildRuntimeMaskGeometry({ ...last, mode: IRMaskMode.Add }, ratio, origin),
          boundsGeometry,
        ) === 'equal'
      ) {
        layer.content.clipToBounds = true;
        layer.masks = masks.slice(0, -1);
        continue;
      }

      const first = masks[0];
      const second = masks[1];

      if (
        first.mode === IRMaskMode.Add &&
        first.inverted !== true &&
        isZeroTangentQuad(first, tangentTolerance) &&
        compareMaskContainment(buildRuntimeMaskGeometry(first, ratio, origin), boundsGeometry) === 'equal'
      ) {
        if (second.mode === IRMaskMode.Intersect && second.inverted !== true) {
          layer.content.clipToBounds = true;
          layer.masks = [{ ...second, mode: IRMaskMode.Add }, ...masks.slice(2)];
        } else if (second.mode === IRMaskMode.Subtract && second.inverted !== true) {
          layer.content.clipToBounds = true;
          layer.masks = [{ ...second, mode: IRMaskMode.Add, inverted: true }, ...masks.slice(2)];
        }
      }
    }
  }
}

function buildBoundsMask(bounds: { x: number; y: number; width: number; height: number }): IRMask {
  const { x, y, width, height } = bounds;

  return {
    mode: IRMaskMode.Add,
    path: {
      points: [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height },
      ],
      inTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      outTangents: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      closed: true,
    },
  };
}

function isZeroTangentQuad(mask: IRMask, tolerance: number): boolean {
  const { points, inTangents, outTangents, closed } = mask.path;

  return (
    closed &&
    points.length === 4 &&
    inTangents.every(tangent => Math.abs(tangent.x) <= tolerance && Math.abs(tangent.y) <= tolerance) &&
    outTangents.every(tangent => Math.abs(tangent.x) <= tolerance && Math.abs(tangent.y) <= tolerance)
  );
}

function indexLayerOwnersBySourceItemId(
  compositions: readonly GEMaskNormalizationComposition[],
): Map<string, LayerOwner> {
  const ownerBySourceItemId = new Map<string, LayerOwner>();

  for (const composition of compositions) {
    for (const descriptor of composition.descriptors) {
      for (const sourceItemId of descriptor.preservedData.sourceItemIds ?? [descriptor.itemId]) {
        ownerBySourceItemId.set(sourceItemId, { descriptor, ctx: composition.ctx });
      }
    }
  }

  return ownerBySourceItemId;
}

function parseStrictTrackMatteReferences(matte: Record<string, unknown>): ParsedTrackMatteReference[] | undefined {
  if (!Array.isArray(matte['references'])) {
    return undefined;
  }
  const references: ParsedTrackMatteReference[] = [];
  const inversionByComponentId = new Map<string, boolean>();

  for (const reference of matte['references']) {
    if (!isRecord(reference)) {
      return undefined;
    }
    const referenceId = resolveDataPathId(reference['source']);
    const inverted = readBoolean(reference['inverted']);

    if (referenceId == null || inverted == null) {
      return undefined;
    }
    const previousInversion = inversionByComponentId.get(referenceId);

    if (previousInversion !== undefined) {
      if (previousInversion !== inverted) {
        return undefined;
      }
      continue;
    }
    inversionByComponentId.set(referenceId, inverted);
    references.push({ componentId: referenceId, inverted });
  }

  return references;
}

function readBoolean(value: unknown): boolean | undefined {
  return value === undefined || value === false ? false : value === true ? true : undefined;
}

function resolveTargetItemId(descriptor: RawLayerDescriptor, ctx: GESceneContext): string | undefined {
  const sourceComponentId = descriptor.preservedData.sourceComponentId;
  const sourceComponent = sourceComponentId == null ? undefined : ctx.componentById.get(sourceComponentId);

  return resolveDataPathId(sourceComponent?.['item']) ?? descriptor.itemId;
}

function createUnsupportedMaskDiagnostic(
  descriptor: RawLayerDescriptor,
  code: string,
  feature: string,
  message: string,
  field?: string,
): ConversionDiagnostic {
  const path = `$.components[item=${JSON.stringify(descriptor.itemId)}].trackMatte`;

  return {
    code,
    severity: 'warning',
    action: 'unsupported',
    path: field == null ? path : `${path}.${field}`,
    sourceId: descriptor.layer.id,
    feature,
    message,
  };
}
