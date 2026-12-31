import { IRMatteMode, type IRComposition, type IRLayerMatte } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { DataType, type TrackMatteReferenceData } from '@galacean/effects-specification';
import { resolveDataPathId, toDataPath } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import type { InlinedLayerSourceInfo } from '../converter/inline-matted-precomps';
import type { ECSCollector, GeneratedComponentData, GeneratedItemBinding } from '../types';

/** Lower Layer-reference mattes (plus inherited mattes from inlined matted Precomps) to GE trackMatte. */
export function applyLayerMattes(
  ir: IRComposition,
  collector: ECSCollector,
  layerToComponentId: Readonly<Record<string, string>>,
  diagnostics: ConversionDiagnostic[],
  itemBindings: readonly GeneratedItemBinding[],
  extraMattesByLayerId?: ReadonlyMap<string, readonly IRLayerMatte[]>,
  sourceLayerByExpandedId?: ReadonlyMap<string, InlinedLayerSourceInfo>,
): void {
  const componentById = new Map(collector.components.map(component => [component.id, component] as const));
  const componentsByLayerId = collectRenderComponentsByLayerId(collector, itemBindings, componentById);

  for (const layer of ir.layers) {
    const inheritedMattes = extraMattesByLayerId?.get(layer.id) ?? [];
    const mattes: IRLayerMatte[] = [
      ...(layer.matte != null ? [layer.matte] : []),
      ...inheritedMattes,
    ];

    if (mattes.length === 0) {
      continue;
    }
    const targetComponents = resolveLayerComponents(layer.id, componentsByLayerId, layerToComponentId, componentById);
    const diagLayerId = sourceLayerByExpandedId?.get(layer.id)?.layerId ?? layer.id;

    for (const matte of mattes) {
      // Non-renderable targets (empty Shape layers, or Null layers inheriting a matted precomp)
      // draw no pixels regardless of matte state; skip binding without false missing-component warnings.
      if (
        targetComponents.length === 0 &&
        ((layer.type === 'shape' && layer.content.shapes.length === 0) ||
          (layer.type === 'null' && matte !== layer.matte))
      ) {
        continue;
      }
      const emitted = bindMatteToTargetComponents({
        layerId: diagLayerId,
        matte,
        targetComponents,
        componentsByLayerId,
        layerToComponentId,
        componentById,
        diagnostics,
      });

      // Avoid emitting duplicate missing-component diagnostics per inherited matte (e.g. outer matte + clip-bounds).
      if (!emitted && targetComponents.length === 0) {
        break;
      }
    }
  }
}

function bindMatteToTargetComponents(options: {
  layerId: string;
  matte: NonNullable<IRComposition['layers'][number]['matte']>;
  targetComponents: readonly GeneratedComponentData[];
  componentsByLayerId: ReadonlyMap<string, GeneratedComponentData[]>;
  layerToComponentId: Readonly<Record<string, string>>;
  componentById: ReadonlyMap<string, GeneratedComponentData>;
  diagnostics: ConversionDiagnostic[];
}): boolean {
  const {
    layerId, matte, targetComponents, componentsByLayerId,
    layerToComponentId, componentById, diagnostics,
  } = options;

  if (matte.mode === IRMatteMode.Luminance) {
    diagnostics.push(createMatteDiagnostic(
      layerId,
      'GE_MATTE_MODE_UNSUPPORTED',
      'luminance-matte',
      'GE does not expose a luminance matte mode; the Layer matte was not generated.',
    ));

    return false;
  }
  const sourceComponents = resolveLayerComponents(
    matte.sourceLayerId,
    componentsByLayerId,
    layerToComponentId,
    componentById,
  );
  const sourceComponent = resolveLayerComponent(matte.sourceLayerId, layerToComponentId, componentById);

  if (targetComponents.length === 0 || sourceComponent == null) {
    diagnostics.push(createMatteDiagnostic(
      layerId,
      'GE_MATTE_COMPONENT_UNSUPPORTED',
      'missing-render-component',
      'The Layer matte source and target must both lower to one GE render component.',
    ));

    return false;
  }
  if (sourceComponents.length > 1) {
    diagnostics.push({
      code: 'GE_MATTE_SOURCE_MULTI_COMPONENT',
      severity: 'warning',
      action: 'approximated',
      path: `$.layers[id=${JSON.stringify(layerId)}].matte`,
      sourceId: layerId,
      feature: 'multi-component-matte-source',
      message:
        'The matte source layer lowers to multiple GE render components (such as split shape epochs or styles); ' +
        'GE track matte references only the primary component.',
    });
  }
  if (targetComponents.some(target => isTrackMatteSource(target['trackMatte']))) {
    diagnostics.push(createMatteDiagnostic(
      layerId,
      'GE_MASK_MATTE_CONFLICT',
      'target-mask-source-conflict',
      'The target component is already a GE track matte source, so the Layer matte was skipped.',
    ));

    return false;
  }
  const alphaMaskEnabled = matte.mode === IRMatteMode.Alpha;
  const sourceMatte = sourceComponent['trackMatte'];

  if (!canClaimMatteSource(sourceMatte, alphaMaskEnabled)) {
    diagnostics.push(createMatteDiagnostic(
      layerId,
      'GE_MATTE_SOURCE_CONFLICT',
      'source-mask-slot-conflict',
      'The matte source component already owns an incompatible GE track matte role.',
    ));

    return false;
  }

  const sourceVisible = isRecord(sourceMatte)
    ? sourceMatte['sourceVisible'] === true
    : sourceComponent['enabled'] !== false;

  delete sourceComponent['enabled'];
  sourceComponent['trackMatte'] = {
    isTrackMatte: true,
    ...(sourceVisible && { sourceVisible: true }),
    ...(alphaMaskEnabled && { alphaMaskEnabled: true }),
  };
  for (const targetComponent of targetComponents) {
    appendTrackMatteReference(targetComponent, sourceComponent.id, matte.inverted === true);
  }

  return true;
}

function appendTrackMatteReference(
  component: GeneratedComponentData,
  sourceComponentId: string,
  inverted: boolean,
): void {
  const existingMatte = isRecord(component['trackMatte']) ? component['trackMatte'] : undefined;
  const references: TrackMatteReferenceData[] = [];

  if (Array.isArray(existingMatte?.['references'])) {
    for (const value of existingMatte['references']) {
      if (!isRecord(value)) {
        continue;
      }
      const id = resolveDataPathId(value['source']);

      if (id != null && !references.some(reference => reference.source.id === id)) {
        references.push({
          source: toDataPath(id),
          ...(value['inverted'] === true && { inverted: true }),
        });
      }
    }
  }
  if (!references.some(reference => reference.source.id === sourceComponentId)) {
    references.push({
      source: toDataPath(sourceComponentId),
      ...(inverted && { inverted: true }),
    });
  }
  const normalizedExisting = { ...existingMatte };

  delete normalizedExisting['isTrackMatte'];
  component['trackMatte'] = {
    ...normalizedExisting,
    references,
  };
}

function collectRenderComponentsByLayerId(
  collector: ECSCollector,
  itemBindings: readonly GeneratedItemBinding[],
  componentById: ReadonlyMap<string, GeneratedComponentData>,
): Map<string, GeneratedComponentData[]> {
  const itemById = new Map(collector.items.map(item => [item.id, item] as const));
  const result = new Map<string, GeneratedComponentData[]>();

  for (const binding of itemBindings) {
    if (binding.layerId == null) {
      continue;
    }
    const item = itemById.get(binding.itemId);

    if (item == null || item.components.length === 0) {
      continue;
    }
    const list = result.get(binding.layerId) ?? [];

    for (const ref of item.components) {
      const compId = resolveDataPathId(ref);
      const comp = compId == null ? undefined : componentById.get(compId);

      if (
        comp != null &&
        comp.dataType !== DataType.MaskComponent &&
        comp.dataType !== DataType.CompositionComponent &&
        !list.includes(comp)
      ) {
        list.push(comp);
      }
    }
    if (list.length > 0) {
      result.set(binding.layerId, list);
    }
  }

  return result;
}

function resolveLayerComponents(
  layerId: string,
  componentsByLayerId: ReadonlyMap<string, GeneratedComponentData[]>,
  layerToComponentId: Readonly<Record<string, string>>,
  componentById: ReadonlyMap<string, GeneratedComponentData>,
): GeneratedComponentData[] {
  const bound = componentsByLayerId.get(layerId);

  if (bound != null && bound.length > 0) {
    return bound;
  }
  const single = resolveLayerComponent(layerId, layerToComponentId, componentById);

  return single != null ? [single] : [];
}

function resolveLayerComponent(
  layerId: string,
  layerToComponentId: Readonly<Record<string, string>>,
  componentById: ReadonlyMap<string, GeneratedComponentData>,
): GeneratedComponentData | undefined {
  const componentId = layerToComponentId[layerId];

  return componentId == null ? undefined : componentById.get(componentId);
}

function isTrackMatteSource(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value['isTrackMatte'] === true;
}

function canClaimMatteSource(value: unknown, alphaMaskEnabled: boolean): boolean {
  if (value == null) {
    return true;
  }

  return isTrackMatteSource(value) && (value['alphaMaskEnabled'] === true) === alphaMaskEnabled;
}

function createMatteDiagnostic(
  sourceId: string,
  code: string,
  feature: string,
  message: string,
): ConversionDiagnostic {
  return {
    code,
    severity: 'warning',
    action: 'unsupported',
    path: `$.layers[id=${JSON.stringify(sourceId)}].matte`,
    sourceId,
    feature,
    message,
  };
}
