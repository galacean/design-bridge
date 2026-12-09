import { IRMatteMode, type IRComposition, type IRLayerMatte } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { Layer } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import type { LottieCompositionSourceBinding } from '../../preserved-data';

function mapIRMatteToLottieType(matte: IRLayerMatte): 1 | 2 | 3 | 4 {
  const inverted = matte.inverted === true;

  if (matte.mode === IRMatteMode.Luminance) {
    return inverted ? 4 : 3;
  }

  return inverted ? 2 : 1;
}

/**
 * Lowers pure-IR `layer.matte` relationships (those not already restored via Lottie preserved data)
 * onto exported Lottie layers using `tt`, `tp`, and source `td` flags.
 */
export function applyNormalizedTrackMattes(
  composition: IRComposition,
  compositionPath: string,
  orderedLayers: Layer.Value[],
  builtLayerByIRId: ReadonlyMap<string, Layer.Value>,
  layerIndByIRId: ReadonlyMap<string, number>,
  binding: LottieCompositionSourceBinding | undefined,
  diagnostics: ConversionDiagnostic[],
): void {
  const layerById = new Map(composition.layers.map(layer => [layer.id, layer] as const));
  const consumerCountBySourceId = new Map<string, number>();

  for (const layer of composition.layers) {
    if (layer.matte == null || binding?.layerDataById[layer.id]?.matte != null) {
      continue;
    }
    const sourceId = layer.matte.sourceLayerId;

    consumerCountBySourceId.set(sourceId, (consumerCountBySourceId.get(sourceId) ?? 0) + 1);
  }

  for (let layerIndex = 0; layerIndex < composition.layers.length; layerIndex++) {
    const layer = composition.layers[layerIndex];

    if (layer.matte == null || binding?.layerDataById[layer.id]?.matte != null) {
      continue;
    }
    const builtTarget = builtLayerByIRId.get(layer.id);

    if (builtTarget == null) {
      continue;
    }

    const sourceId = layer.matte.sourceLayerId;
    const builtSource = builtLayerByIRId.get(sourceId);
    const sourceInd = layerIndByIRId.get(sourceId);

    if (builtSource == null || sourceInd == null) {
      diagnostics.push(createIRToLottieDiagnostic({
        code: 'unsupported-matte',
        path: `${compositionPath}.layers[${layerIndex}].matte`,
        sourceId: layer.id,
        feature: 'matte',
        message:
          `Layer '${layer.name ?? layer.id}' references matte source '${sourceId}' ` +
          'which was not exported to Lottie; the track matte was omitted.',
      }));
      continue;
    }

    const targetRecord = builtTarget as unknown as Record<string, unknown>;
    const sourceRecord = builtSource as unknown as Record<string, unknown>;
    const sourceLayer = layerById.get(sourceId);
    const targetIndex = orderedLayers.indexOf(builtTarget);
    const targetInd = layerIndByIRId.get(layer.id);

    targetRecord['tt'] = mapIRMatteToLottieType(layer.matte);

    // Hidden matte sources use `td: 1` without `hd: true` so Lottie players hide direct rendering
    // while still evaluating the layer as a matte mask in both SVG and Canvas renderers.
    if (sourceLayer?.visible === false) {
      sourceRecord['td'] = 1;
      delete sourceRecord['hd'];
    }

    const needsExplicitTp =
      targetIndex <= 0 ||
      orderedLayers[targetIndex - 1] !== builtSource ||
      targetInd == null ||
      sourceInd !== targetInd - 1 ||
      sourceLayer?.visible !== false ||
      (consumerCountBySourceId.get(sourceId) ?? 0) > 1;

    if (needsExplicitTp) {
      targetRecord['tp'] = sourceInd;
    }
  }
}
