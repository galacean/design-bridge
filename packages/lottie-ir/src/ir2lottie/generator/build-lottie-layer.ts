import type {
  IRImageLayer, IRLayer, IRNullLayer, IRPrecompLayer, IRShapeLayer,
  IRSolidLayer, IRTransform,
} from '@galacean/animation-ir';
import type { BlendMode, Helpers, Layer } from '@lottie-animation-community/lottie-types';
import { mapIRBlendModeToLottie } from '../../common/blend-mode';
import { formatIRColorToHex } from '../../common/color';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import { normalizeJSONValue } from '../../common/json-normalization';
import type { LottieLayerPreservedData } from '../../preserved-data';
import { roundLottieNumber } from '../converter/convert-ir-keyframe';
import { convertIRShapesToLottie } from '../converter/convert-ir-shapes';
import { buildSpriteSheetPrecompAsset } from '../converter/convert-ir-sprite-sheet';
import { convertIRLayerTiming } from '../converter/convert-ir-timing';
import { convertIRTransform } from '../converter/convert-ir-transform';
import { acquireLottieImageAssetRef } from './build-lottie-assets';
import type { CompositionExportContext } from '../types';

/** Lowers one IR Layer into a Lottie Layer, or returns `undefined` when an unsupported leaf layer is dropped. */
export function buildLottieLayer(
  layer: IRLayer,
  layerArrayIndex: number,
  assignedInd: number,
  ctx: CompositionExportContext,
): Layer.Value | undefined {
  const layerPath = `${ctx.compositionPath}.layers[${layerArrayIndex}]`;
  const preservedLayerData = ctx.compositionBinding?.layerDataById[layer.id];

  // Report masks and mattes when no retained Lottie payload covers them.
  if ((layer.masks?.length ?? 0) > 0 && preservedLayerData?.masksProperties == null) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-mask',
      path: `${layerPath}.masks`,
      sourceId: layer.id,
      feature: 'masks',
      message: `Layer '${layer.name ?? layer.id}' contains path masks; normalized Lottie export omits IR masks.`,
    }));
  }
  if (layer.matte != null && preservedLayerData?.matte == null) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-matte',
      path: `${layerPath}.matte`,
      sourceId: layer.id,
      feature: 'matte',
      message: `Layer '${layer.name ?? layer.id}' contains a track matte; normalized Lottie export omits IR mattes.`,
    }));
  }

  let builtLayer: Record<string, unknown> | undefined;

  switch (layer.type) {
    case 'null':
      builtLayer = buildNullLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'solid':
      builtLayer = buildSolidLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'image':
      builtLayer = buildImageLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'precomp':
      builtLayer = buildPrecompLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'shape':
      builtLayer = buildShapeLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'text':
    case 'particle':
      builtLayer = buildDeferredOrPreservedLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
  }

  if (builtLayer == null) {
    return undefined;
  }

  applyPreservedLayerDecorations(builtLayer, layer, preservedLayerData, ctx);

  return builtLayer as unknown as Layer.Value;
}

function buildCommonVisualFields(options: {
  layer: IRLayer;
  assignedInd: number;
  ty: number;
  ks: Helpers.Transform;
  is3D: boolean;
  timing: { ip: number; op: number; st: number; sr: number };
  preservedLayerData?: LottieLayerPreservedData;
  ctx: CompositionExportContext;
}): Record<string, unknown> {
  const { layer, assignedInd, ty, ks, is3D, timing, preservedLayerData, ctx } = options;

  if (is3D) {
    ctx.has3DLayers = true;
  }

  const blendMode: BlendMode.Value = preservedLayerData?.blendMode != null
    ? preservedLayerData.blendMode as BlendMode.Value
    : mapIRBlendModeToLottie(layer.blendMode);

  const parentInd = resolveParentLayerInd(layer, assignedInd, preservedLayerData, ctx);

  return {
    ...(preservedLayerData?.extraFields != null ? normalizeJSONValue(preservedLayerData.extraFields) : {}),
    ddd: is3D ? 1 : 0,
    ind: assignedInd,
    ty,
    ...(layer.name != null && { nm: layer.name }),
    ...(parentInd != null && { parent: parentInd }),
    sr: timing.sr,
    ks,
    ao: preservedLayerData?.ao ?? 0,
    ip: timing.ip,
    op: timing.op,
    st: timing.st,
    bm: blendMode,
    ...(!layer.visible && { hd: true }),
  };
}

function resolveParentLayerInd(
  layer: IRLayer,
  assignedInd: number,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): number | undefined {
  let candidateInd: number | undefined;

  if (layer.parentId == null) {
    candidateInd = preservedLayerData?.sourceParentInd;
  } else if (ctx.elidedHelperIds.has(layer.parentId)) {
    candidateInd = preservedLayerData?.sourceParentInd;
  } else {
    candidateInd = ctx.layerIndByIRId.get(layer.parentId) ?? preservedLayerData?.sourceParentInd;
  }

  if (candidateInd == null || candidateInd === assignedInd || !ctx.validParentInds.has(candidateInd)) {
    return undefined;
  }

  return candidateInd;
}

function scaleTransformForQuantizedBounds(
  transform: IRTransform | undefined,
  actualWidth: number,
  actualHeight: number,
  quantizedWidth: number,
  quantizedHeight: number,
  originX: number,
  originY: number,
): { transform: IRTransform | undefined; boundsOriginOffset: [number, number] } {
  const fx = actualWidth / quantizedWidth;
  const fy = actualHeight / quantizedHeight;

  if (Math.abs(fx - 1) <= 1e-6 && Math.abs(fy - 1) <= 1e-6) {
    return { transform, boundsOriginOffset: [originX, originY] };
  }

  const rawAnchor = transform?.anchor?.value ?? [0, 0, 0];
  const adjustedAnchor: [number, number, number] = [
    (rawAnchor[0] - originX) / fx,
    (rawAnchor[1] - originY) / fy,
    rawAnchor[2],
  ];

  const baseScale = transform?.scale;
  const adjustedScale: IRTransform['scale'] = baseScale == null
    ? { type: 'static', value: [fx, fy, 1] }
    : baseScale.type === 'static'
      ? { type: 'static', value: [baseScale.value[0] * fx, baseScale.value[1] * fy, baseScale.value[2]] }
      : {
          type: 'keyframed',
          keyframes: baseScale.keyframes.map(kf => ({
            ...kf,
            value: [kf.value[0] * fx, kf.value[1] * fy, kf.value[2]],
            ...(kf.endValue != null && {
              endValue: [kf.endValue[0] * fx, kf.endValue[1] * fy, kf.endValue[2]] as [number, number, number],
            }),
          })),
        };

  return {
    transform: {
      ...transform,
      anchor: { type: 'static', value: adjustedAnchor },
      scale: adjustedScale,
    },
    boundsOriginOffset: [0, 0],
  };
}

function buildNullLottieLayer(
  layer: IRNullLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> {
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: layer.transform,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return buildCommonVisualFields({
    layer,
    assignedInd,
    ty: 3,
    ks,
    is3D,
    timing,
    preservedLayerData,
    ctx,
  });
}

function buildSolidLottieLayer(
  layer: IRSolidLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> {
  const sw = Math.max(1, Math.round(layer.localBounds.width));
  const sh = Math.max(1, Math.round(layer.localBounds.height));
  const colorAlpha = layer.content.color[3];

  if (colorAlpha < 1 - 1e-6) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'solid-alpha-normalized',
      path: `${layerPath}.content.color`,
      sourceId: layer.id,
      feature: 'solid-alpha',
      message: `Solid layer '${layer.name ?? layer.id}' color alpha (${roundLottieNumber(colorAlpha)}) was folded into layer opacity.`,
    }));
  }

  const quantized = scaleTransformForQuantizedBounds(
    layer.transform,
    layer.localBounds.width,
    layer.localBounds.height,
    sw,
    sh,
    layer.localBounds.x,
    layer.localBounds.y,
  );
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: quantized.transform,
    boundsOriginOffset: quantized.boundsOriginOffset,
    opacityMultiplier: colorAlpha,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    ...buildCommonVisualFields({
      layer,
      assignedInd,
      ty: 1,
      ks,
      is3D,
      timing,
      preservedLayerData,
      ctx,
    }),
    sc: formatIRColorToHex(layer.content.color),
    sw,
    sh,
  };
}

function buildImageLottieLayer(
  layer: IRImageLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> {
  const hasSubRegionOrSheet = layer.content.sourceRect != null || layer.content.spriteSheet != null;

  if (hasSubRegionOrSheet) {
    const loweredSheet = buildSpriteSheetPrecompAsset(layer, ctx);
    const quantized = scaleTransformForQuantizedBounds(
      layer.transform,
      layer.localBounds.width,
      layer.localBounds.height,
      loweredSheet.viewportWidth,
      loweredSheet.viewportHeight,
      layer.localBounds.x,
      layer.localBounds.y,
    );
    const baseTiming = convertIRLayerTiming({
      layer,
      parentComposition: ctx.composition,
      preservedLayerData,
      layerPath,
      diagnostics: ctx.diagnostics,
    });
    const { ks, is3D } = convertIRTransform({
      transform: quantized.transform,
      boundsOriginOffset: quantized.boundsOriginOffset,
      preservedLayerData,
      layerPath,
      layerId: layer.id,
      diagnostics: ctx.diagnostics,
    });

    return {
      ...buildCommonVisualFields({
        layer,
        assignedInd,
        ty: 0,
        ks,
        is3D,
        timing: {
          ip: baseTiming.ip,
          op: baseTiming.op,
          st: roundLottieNumber(layer.time.inFrame),
          sr: 1,
        },
        preservedLayerData,
        ctx,
      }),
      refId: loweredSheet.precompRefId,
      w: loweredSheet.viewportWidth,
      h: loweredSheet.viewportHeight,
    };
  }

  const imageAssetRef = acquireLottieImageAssetRef({
    irAssetId: layer.content.assetId,
    width: layer.localBounds.width,
    height: layer.localBounds.height,
    allowPreservedDimensions:
      preservedLayerData != null &&
      Math.abs(layer.localBounds.x) <= 1e-6 &&
      Math.abs(layer.localBounds.y) <= 1e-6,
    assetPool: ctx.assetPool,
    preservedData: ctx.preservedData,
  });

  const quantized = scaleTransformForQuantizedBounds(
    layer.transform,
    layer.localBounds.width,
    layer.localBounds.height,
    imageAssetRef.width,
    imageAssetRef.height,
    layer.localBounds.x,
    layer.localBounds.y,
  );
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: quantized.transform,
    boundsOriginOffset: quantized.boundsOriginOffset,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    ...buildCommonVisualFields({
      layer,
      assignedInd,
      ty: 2,
      ks,
      is3D,
      timing,
      preservedLayerData,
      ctx,
    }),
    refId: imageAssetRef.refId,
  };
}

function buildPrecompLottieLayer(
  layer: IRPrecompLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> {
  const targetComp = ctx.compositionById.get(layer.content.compositionId);
  const refId = ctx.precompRefIdByCompositionId.get(layer.content.compositionId);

  if (targetComp == null || refId == null) {
    throw new TypeError(
      `[lottie-ir:ir2lottie] Precomp layer '${layer.id}' references missing composition '${layer.content.compositionId}'.`,
    );
  }

  if (!layer.content.clipToBounds) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'precomp-clip-forced',
      path: `${layerPath}.content.clipToBounds`,
      sourceId: layer.id,
      feature: 'clipToBounds',
      message:
        `Precomp layer '${layer.name ?? layer.id}' has clipToBounds=false; ` +
        'Lottie precompositions always clip to their canvas bounds.',
    }));
  }

  const compWidth = Math.max(1, Math.round(layer.localBounds?.width ?? targetComp.width));
  const compHeight = Math.max(1, Math.round(layer.localBounds?.height ?? targetComp.height));
  const quantized = scaleTransformForQuantizedBounds(
    layer.transform,
    layer.localBounds?.width ?? compWidth,
    layer.localBounds?.height ?? compHeight,
    compWidth,
    compHeight,
    layer.localBounds?.x ?? 0,
    layer.localBounds?.y ?? 0,
  );
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    targetPrecomp: targetComp,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: quantized.transform,
    boundsOriginOffset: quantized.boundsOriginOffset,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    ...buildCommonVisualFields({
      layer,
      assignedInd,
      ty: 0,
      ks,
      is3D,
      timing,
      preservedLayerData,
      ctx,
    }),
    refId,
    w: compWidth,
    h: compHeight,
  };
}

function buildShapeLottieLayer(
  layer: IRShapeLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> {
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: layer.transform,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  if (preservedLayerData?.sourceLayerType === 4 && preservedLayerData.shapes != null) {
    return {
      ...buildCommonVisualFields({
        layer,
        assignedInd,
        ty: 4,
        ks,
        is3D,
        timing,
        preservedLayerData,
        ctx,
      }),
      shapes: normalizeJSONValue(preservedLayerData.shapes),
    };
  }

  // Embedded-glyph Lottie text layers import as IR shape layers while retaining sourceLayerType 5.
  if (preservedLayerData?.sourceLayerType === 5 && preservedLayerData.textData != null) {
    return {
      ...buildCommonVisualFields({
        layer,
        assignedInd,
        ty: 5,
        ks,
        is3D,
        timing,
        preservedLayerData,
        ctx,
      }),
      t: normalizeJSONValue(preservedLayerData.textData),
    };
  }

  const shapes = convertIRShapesToLottie({
    shapes: layer.content.shapes,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    ...buildCommonVisualFields({
      layer,
      assignedInd,
      ty: 4,
      ks,
      is3D,
      timing,
      preservedLayerData,
      ctx,
    }),
    shapes,
  };
}

function buildDeferredOrPreservedLayer(
  layer: Extract<IRLayer, { type: 'text' | 'particle' }>,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> | undefined {
  // Same-source round-trip restores unedited Text payloads from LottieToIRPreservedData.
  if (preservedLayerData?.sourceLayerType === 5 && preservedLayerData.textData != null) {
    const timing = convertIRLayerTiming({
      layer,
      parentComposition: ctx.composition,
      preservedLayerData,
      layerPath,
      diagnostics: ctx.diagnostics,
    });
    const { ks, is3D } = convertIRTransform({
      transform: layer.transform,
      preservedLayerData,
      layerPath,
      layerId: layer.id,
      diagnostics: ctx.diagnostics,
    });

    return {
      ...buildCommonVisualFields({
        layer,
        assignedInd,
        ty: 5,
        ks,
        is3D,
        timing,
        preservedLayerData,
        ctx,
      }),
      t: normalizeJSONValue(preservedLayerData.textData),
    };
  }

  // If another layer inherits this unsupported layer's transform, keep a Null transform carrier.
  if (ctx.parentReferencedLayerIds.has(layer.id)) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-layer-as-parent-null',
      path: layerPath,
      sourceId: layer.id,
      feature: `layer:${layer.type}`,
      message:
        `Unsupported '${layer.type}' layer '${layer.name ?? layer.id}' is referenced as a parent; ` +
        'exported as a Null layer to preserve child transforms.',
    }));
    const timing = convertIRLayerTiming({
      layer,
      parentComposition: ctx.composition,
      preservedLayerData,
      layerPath,
      diagnostics: ctx.diagnostics,
    });
    const { ks, is3D } = convertIRTransform({
      transform: layer.transform,
      preservedLayerData,
      layerPath,
      layerId: layer.id,
      diagnostics: ctx.diagnostics,
    });

    return buildCommonVisualFields({
      layer,
      assignedInd,
      ty: 3,
      ks,
      is3D,
      timing,
      preservedLayerData,
      ctx,
    });
  }

  ctx.diagnostics.push(createIRToLottieDiagnostic({
    code: 'unsupported-layer-type',
    path: layerPath,
    sourceId: layer.id,
    feature: `layer:${layer.type}`,
    message: `Layer '${layer.name ?? layer.id}' of type '${layer.type}' is not supported in normalized Lottie export.`,
  }));

  return undefined;
}

function applyPreservedLayerDecorations(
  builtLayer: Record<string, unknown>,
  _layer: IRLayer,
  preservedLayerData: LottieLayerPreservedData | undefined,
  _ctx: CompositionExportContext,
): void {
  if (preservedLayerData == null) {
    return;
  }
  if (preservedLayerData.td != null) {
    builtLayer['td'] = preservedLayerData.td;
  }
  if (preservedLayerData.matte != null) {
    builtLayer['tt'] = preservedLayerData.matte.tt;
    if (preservedLayerData.matte.tp != null) {
      builtLayer['tp'] = preservedLayerData.matte.tp;
    }
  }
  if (preservedLayerData.timeRemap != null) {
    builtLayer['tm'] = normalizeJSONValue(preservedLayerData.timeRemap);
  }
  if (preservedLayerData.effects != null) {
    builtLayer['ef'] = normalizeJSONValue(preservedLayerData.effects);
  }
  if (preservedLayerData.layerStyles != null) {
    builtLayer['sy'] = normalizeJSONValue(preservedLayerData.layerStyles);
  }
  if (preservedLayerData.masksProperties != null) {
    builtLayer['hasMask'] = true;
    builtLayer['masksProperties'] = normalizeJSONValue(preservedLayerData.masksProperties);
  }
}
