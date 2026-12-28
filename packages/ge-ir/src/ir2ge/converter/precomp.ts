import type { IRAnimatedProperty, IRComposition, IRPrecompLayer, IRScene } from '@galacean/animation-ir';
import { getIRSceneEntryComposition, type ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { compositionHas3DContent } from '../../common/spatial-analysis';
import { createId } from '../../common/id';
import type { GECompositionSourceBinding } from '../../preserved-data';
import {
  expandMattedPrecompLayers,
  type InlinedLayerSourceInfo,
  type InlinedPrecompMetadata,
} from './inline-matted-precomps';
import {
  hasAnimatedOpacity, isDefaultOpacity, mapOpacityToReferencedComposition, multiplyOpacityProperties,
} from './opacity';

interface CompositionGenerationRequest {
  id: string;
  ir: IRComposition;
  inlined: InlinedPrecompMetadata;
  inheritedOpacity?: IRAnimatedProperty<number>;
  inheritedHidden?: boolean;
  precompOutputIdByLayerId: Map<string, string>;
}

interface CompositionGenerationPlan {
  compositionById: ReadonlyMap<string, IRComposition>;
  requests: CompositionGenerationRequest[];
}

/** Plan only Compositions and instance-specific variants reachable from the playback entry. */
export function buildCompositionGenerationPlan(
  irScene: IRScene,
  diagnostics: ConversionDiagnostic[],
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
): CompositionGenerationPlan {
  const compositionById = new Map(irScene.compositions.map(composition => [composition.id, composition] as const));
  const entry = getIRSceneEntryComposition(irScene);
  const expandedDiagnosedCompIds = new Set<string>([entry.id]);
  const entryExpanded = expandMattedPrecompLayers(entry, compositionById, compositionBindings, diagnostics);
  const requests: CompositionGenerationRequest[] = [{
    id: entry.id,
    ir: entryExpanded.ir,
    inlined: entryExpanded.inlined,
    precompOutputIdByLayerId: new Map(),
  }];
  const requestById = new Map(requests.map(request => [request.id, request] as const));

  for (let requestIndex = 0; requestIndex < requests.length; requestIndex++) {
    const request = requests[requestIndex];

    for (const layer of request.ir.layers) {
      if (layer.type !== 'precomp') {
        continue;
      }
      const referenced = compositionById.get(layer.content.compositionId);

      if (referenced == null) {
        continue;
      }
      const rawSourceStartFrame = layer.time.sourceStartFrame ?? referenced.inPoint;
      const effectiveSourceStartFrame = Math.max(rawSourceStartFrame, referenced.inPoint);
      const hasShiftedInPoint = Math.abs(effectiveSourceStartFrame - referenced.inPoint) > 1e-6;
      const instanceOpacity = multiplyOpacityProperties(
        request.inheritedOpacity,
        layer.transform?.opacity,
        layer.time.inFrame,
        layer.time.outFrame,
      );
      const referencedOpacity = mapOpacityToReferencedComposition(instanceOpacity, layer, request.ir, referenced);
      const inheritedHidden = request.inheritedHidden === true || !layer.visible;
      const requiresVariant = hasShiftedInPoint || inheritedHidden || !isDefaultOpacity(referencedOpacity);
      const outputId = requiresVariant ? createId() : referenced.id;

      if (requiresVariant) {
        request.precompOutputIdByLayerId.set(layer.id, outputId);
      }
      if (!requestById.has(outputId)) {
        const variantBaseIr = hasShiftedInPoint
          ? {
              ...referenced,
              inPoint: effectiveSourceStartFrame,
              outPoint: effectiveSourceStartFrame + (referenced.outPoint - referenced.inPoint),
            }
          : referenced;
        const collectVariantDiagnostics = !expandedDiagnosedCompIds.has(referenced.id);

        expandedDiagnosedCompIds.add(referenced.id);
        const expandedVariant = expandMattedPrecompLayers(
          variantBaseIr,
          compositionById,
          compositionBindings,
          collectVariantDiagnostics ? diagnostics : undefined,
        );
        const variant: CompositionGenerationRequest = {
          id: outputId,
          ir: expandedVariant.ir,
          inlined: expandedVariant.inlined,
          inheritedOpacity: referencedOpacity,
          ...(inheritedHidden && { inheritedHidden: true }),
          precompOutputIdByLayerId: new Map(),
        };

        requests.push(variant);
        requestById.set(outputId, variant);
      }
      collectOpacityApproximationDiagnostic(request, layer, referenced, referencedOpacity, diagnostics);
    }
  }

  return { compositionById, requests };
}

function collectOpacityApproximationDiagnostic(
  request: CompositionGenerationRequest,
  layer: IRPrecompLayer,
  referenced: IRComposition,
  referencedOpacity: IRAnimatedProperty<number> | undefined,
  diagnostics: ConversionDiagnostic[],
): void {
  const hasAnimatedChildOpacity = referenced.layers.some(child =>
    child.type !== 'null' && child.type !== 'precomp' && hasAnimatedOpacity(child.transform?.opacity),
  );

  if (!hasAnimatedOpacity(referencedOpacity) || !hasAnimatedChildOpacity) {
    return;
  }
  const sourceInfo = request.inlined.sourceLayerByExpandedId.get(layer.id);
  const diagCompositionId = sourceInfo?.compositionId ?? request.ir.id;
  const diagLayerId = sourceInfo?.layerId ?? layer.id;

  diagnostics.push({
    code: 'GE_PRECOMP_OPACITY_APPROXIMATED',
    severity: 'warning',
    action: 'approximated',
    path: `$.compositions[id=${JSON.stringify(diagCompositionId)}].layers[id=${JSON.stringify(diagLayerId)}].transform.opacity`,
    sourceId: diagLayerId,
    feature: 'precomp-opacity',
    message: 'Animated Precomp and child opacity curves were multiplied at their keyframe boundaries.',
  });
}

/** Report GE runtime limitations that apply to a source Precomp instance. */
export function collectPrecompExportDiagnostics(
  layer: IRPrecompLayer,
  compositionById: ReadonlyMap<string, IRComposition>,
  composition: IRComposition,
  diagnostics: ConversionDiagnostic[],
  compositionBindings?: Readonly<Record<string, GECompositionSourceBinding>>,
  inlined = false,
  sourceOverride?: InlinedLayerSourceInfo,
): void {
  const diagCompId = sourceOverride?.compositionId ?? composition.id;
  const diagLayerId = sourceOverride?.layerId ?? layer.id;
  const path = `$.compositions[id=${JSON.stringify(diagCompId)}].layers[id=${JSON.stringify(diagLayerId)}]`;
  const referenced = compositionById.get(layer.content.compositionId);

  if (
    layer.content.preserve3D !== true &&
    referenced != null &&
    compositionHas3DContent(referenced, compositionById, compositionBindings)
  ) {
    diagnostics.push({
      code: 'GE_PRECOMP_2D_FLATTEN_UNSUPPORTED',
      severity: 'warning',
      action: 'unsupported',
      path: `${path}.content.preserve3D`,
      sourceId: diagLayerId,
      feature: 'precomp-2d-flatten',
      message:
        'GE renders nested Compositions in shared 3D space without offscreen 2D flattening; 3D content inside a non-preserve3D Precomp cannot be flattened.',
    });
  }

  if (inlined) {
    return;
  }

  const expectedSourceStartFrame = referenced?.inPoint ?? 0;

  if (layer.time.sourceStartFrame != null && layer.time.sourceStartFrame < expectedSourceStartFrame) {
    diagnostics.push({
      code: 'GE_PRECOMP_SOURCE_START_UNSUPPORTED',
      severity: 'warning',
      action: 'approximated',
      path: `${path}.time.sourceStartFrame`,
      sourceId: diagLayerId,
      feature: 'precomp-source-start',
      message: 'GE 2.x cannot evaluate a nested Composition before its inPoint; the earliest source frame is used.',
    });
  }
  if (layer.time.stretch != null && layer.time.stretch !== 1) {
    diagnostics.push({
      code: 'GE_PRECOMP_STRETCH_UNSUPPORTED',
      severity: 'warning',
      action: 'approximated',
      path: `${path}.time.stretch`,
      sourceId: diagLayerId,
      feature: 'precomp-stretch',
      message: 'GE 2.x has no instance-local Precomp playback-rate field; stretch is emitted as 1.',
    });
  }
}
