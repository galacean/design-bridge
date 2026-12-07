import { resolveDataPathId, toDataPath } from '../../common/data-path';
import { isRecord } from '../../common/json-normalization';
import type { ECSCollector } from '../types';

/**
 * Remap preserved track-matte targets from source component IDs to regenerated IDs.
 * Source mattes have no reference; unresolved target mattes are removed.
 */
export function applyGEMaskRemap(collector: ECSCollector, GEComponentIdToNewId: Record<string, string>): void {
  const currentComponentIds = new Set(collector.components.map(component => component.id));

  for (const component of collector.components) {
    const rawMatte = component['trackMatte'];

    if (!isRecord(rawMatte)) {
      continue;
    }

    if (!Array.isArray(rawMatte['references'])) {
      if (rawMatte['isTrackMatte'] !== true) {
        delete component['trackMatte'];
      } else {
        const nextSourceMatte: Record<string, unknown> = {
          ...rawMatte,
          isTrackMatte: true,
        };

        if (nextSourceMatte['sourceVisible'] === false) {
          delete nextSourceMatte['sourceVisible'];
        }
        if (nextSourceMatte['alphaMaskEnabled'] === false) {
          delete nextSourceMatte['alphaMaskEnabled'];
        }
        component['trackMatte'] = nextSourceMatte;
      }

      continue;
    }

    const remappedReferences: Array<Record<string, unknown>> = [];

    for (const reference of rawMatte['references']) {
      if (!isRecord(reference)) {
        continue;
      }
      const oldId = resolveDataPathId(reference['source']);
      const newId = resolveCurrentComponentId(oldId, currentComponentIds, GEComponentIdToNewId);

      if (newId != null) {
        const nextReference: Record<string, unknown> = {
          ...reference,
          source: toDataPath(newId),
        };

        if (reference['inverted'] === true) {
          nextReference['inverted'] = true;
        } else {
          delete nextReference['inverted'];
        }
        remappedReferences.push(nextReference);
      }
    }

    if (remappedReferences.length === 0) {
      delete component['trackMatte'];

      continue;
    }

    const nextMatte: Record<string, unknown> = {
      ...rawMatte,
      references: remappedReferences,
    };

    if (nextMatte['isTrackMatte'] === false) {
      delete nextMatte['isTrackMatte'];
    }
    if (nextMatte['alphaMaskEnabled'] === false) {
      delete nextMatte['alphaMaskEnabled'];
    }
    component['trackMatte'] = nextMatte;
  }
}

function resolveCurrentComponentId(
  oldId: string | undefined,
  currentComponentIds: ReadonlySet<string>,
  GEComponentIdToNewId: Readonly<Record<string, string>>,
): string | undefined {
  return oldId == null ? undefined : currentComponentIds.has(oldId) ? oldId : GEComponentIdToNewId[oldId];
}
