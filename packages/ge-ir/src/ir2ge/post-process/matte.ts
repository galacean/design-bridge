import { IRMatteMode, type IRComposition } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { TrackMatteReferenceData } from '@galacean/effects-specification';
import { resolveDataPathId, toDataPath } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import type { ECSCollector, GeneratedComponentData } from '../types';

/** Lower Layer-reference mattes to GE 3.10's component trackMatte relationship. */
export function applyLayerMattes(
  ir: IRComposition,
  collector: ECSCollector,
  layerToComponentId: Readonly<Record<string, string>>,
  diagnostics: ConversionDiagnostic[],
): void {
  const componentById = new Map(collector.components.map(component => [component.id, component] as const));

  for (const layer of ir.layers) {
    const matte = layer.matte;

    if (matte == null) {
      continue;
    }
    if (matte.mode === IRMatteMode.Luminance) {
      diagnostics.push(createMatteDiagnostic(
        layer.id,
        'GE_MATTE_MODE_UNSUPPORTED',
        'luminance-matte',
        'GE does not expose a luminance matte mode; the Layer matte was not generated.',
      ));
      continue;
    }
    const targetComponent = resolveLayerComponent(layer.id, layerToComponentId, componentById);
    const sourceComponent = resolveLayerComponent(matte.sourceLayerId, layerToComponentId, componentById);

    if (targetComponent == null || sourceComponent == null) {
      diagnostics.push(createMatteDiagnostic(
        layer.id,
        'GE_MATTE_COMPONENT_UNSUPPORTED',
        'missing-render-component',
        'The Layer matte source and target must both lower to one GE render component.',
      ));
      continue;
    }
    if (isTrackMatteSource(targetComponent['trackMatte'])) {
      diagnostics.push(createMatteDiagnostic(
        layer.id,
        'GE_MASK_MATTE_CONFLICT',
        'target-mask-source-conflict',
        'The target component is already a GE track matte source, so the Layer matte was skipped.',
      ));
      continue;
    }
    const alphaMaskEnabled = matte.mode === IRMatteMode.Alpha;
    const sourceMatte = sourceComponent['trackMatte'];

    if (!canClaimMatteSource(sourceMatte, alphaMaskEnabled)) {
      diagnostics.push(createMatteDiagnostic(
        layer.id,
        'GE_MATTE_SOURCE_CONFLICT',
        'source-mask-slot-conflict',
        'The matte source component already owns an incompatible GE track matte role.',
      ));
      continue;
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
    appendTrackMatteReference(targetComponent, sourceComponent.id, matte.inverted === true);
  }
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
