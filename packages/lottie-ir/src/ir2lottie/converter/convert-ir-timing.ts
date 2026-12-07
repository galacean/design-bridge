import { IREndBehavior, type IRComposition, type IRLayer, type IRPrecompLayer } from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import type { LottieLayerPreservedData } from '../../preserved-data';
import { roundLottieNumber } from './convert-ir-keyframe';

export interface LottieLayerTiming {
  ip: number;
  op: number;
  st: number;
  sr: number;
}

/** Maps an IR Layer's activation range and Precomp source-time parameters to Lottie `ip`, `op`, `st`, and `sr`. */
export function convertIRLayerTiming(options: {
  layer: IRLayer;
  parentComposition: IRComposition;
  targetPrecomp?: IRComposition;
  preservedLayerData?: LottieLayerPreservedData;
  layerPath: string;
  diagnostics: ConversionDiagnostic[];
}): LottieLayerTiming {
  const { layer, parentComposition, targetPrecomp, preservedLayerData, layerPath, diagnostics } = options;
  const ip = roundLottieNumber(preservedLayerData?.rawIp ?? layer.time.inFrame);
  const op = roundLottieNumber(preservedLayerData?.rawOp ?? layer.time.outFrame);

  const effectiveEndBehavior = layer.type === 'precomp'
    ? layer.content.endBehavior ?? targetPrecomp?.endBehavior
    : layer.endBehavior ?? IREndBehavior.Destroy;

  if (
    layer.type !== 'null' &&
    effectiveEndBehavior != null &&
    effectiveEndBehavior !== IREndBehavior.Destroy &&
    op < parentComposition.outPoint &&
    !(layer.type === 'precomp' && preservedLayerData?.timeRemap != null)
  ) {
    diagnostics.push(createIRToLottieDiagnostic({
      code: 'end-behavior-approximated',
      path: `${layerPath}.endBehavior`,
      sourceId: layer.id,
      feature: `endBehavior:${effectiveEndBehavior}`,
      message:
        `Layer '${layer.name ?? layer.id}' specifies endBehavior '${effectiveEndBehavior}' before the composition ` +
        'outPoint; Lottie deactivates layers at `op` without time remapping.',
    }));
  }

  if (layer.type !== 'precomp') {
    return {
      ip,
      op,
      st: roundLottieNumber(preservedLayerData?.st ?? 0),
      sr: roundLottieNumber(preservedLayerData?.sr ?? 1),
    };
  }

  return convertPrecompTiming(layer, parentComposition, targetPrecomp, preservedLayerData, ip, op);
}

function convertPrecompTiming(
  layer: IRPrecompLayer,
  parentComposition: IRComposition,
  targetPrecomp: IRComposition | undefined,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ip: number,
  op: number,
): LottieLayerTiming {
  if (preservedLayerData?.st != null && preservedLayerData?.sr != null) {
    return {
      ip,
      op,
      st: roundLottieNumber(preservedLayerData.st),
      sr: roundLottieNumber(preservedLayerData.sr),
    };
  }

  const stretch = layer.time.stretch ?? 1;
  const sourceFps = targetPrecomp?.frameRate ?? parentComposition.frameRate;
  const fpsRatio = parentComposition.frameRate / sourceFps;
  const sr = roundLottieNumber(stretch * fpsRatio);
  const sourceStartFrame = layer.time.sourceStartFrame ?? targetPrecomp?.inPoint ?? 0;
  const st = roundLottieNumber(layer.time.inFrame - sourceStartFrame * sr);

  return { ip, op, st, sr };
}
