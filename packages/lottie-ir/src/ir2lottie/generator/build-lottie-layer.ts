import type {
  IRImageLayer, IRLayer, IRNullLayer, IRParticleLayer, IRPrecompLayer,
  IRShapeLayer, IRSolidLayer, IRTextLayer, IRTransform,
} from '@galacean/animation-ir';
import type { BlendMode, Helpers, Layer, Text } from '@lottie-animation-community/lottie-types';
import { mapIRBlendModeToLottie } from '../../common/blend-mode';
import { formatIRColorToHex } from '../../common/color';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import { normalizeJSONValue } from '../../common/json-normalization';
import {
  bakeLottieTextDataGlyphShapes,
  hasUnbakedLottieTextModifiers,
} from '../../common/lottie-glyph-outlines';
import type { LottieFontAssetPreservedData, LottieLayerPreservedData } from '../../preserved-data';
import { roundLottieNumber } from '../converter/convert-ir-keyframe';
import { convertIRMasksToLottie, type MaskCoordinateTransform } from '../converter/convert-ir-masks';
import { convertIRShapesToLottie } from '../converter/convert-ir-shapes';
import { buildSpriteSheetPrecompAsset } from '../converter/convert-ir-sprite-sheet';
import { convertIRTextLayerContent } from '../converter/convert-ir-text';
import {
  convertIRLayerTiming,
  freezeIRShapesAtFrame,
  freezeIRTransformAtFrame,
} from '../converter/convert-ir-timing';
import { convertIRTransform } from '../converter/convert-ir-transform';
import { acquireLottieImageAssetRef } from './build-lottie-assets';
import { markPreservedTextDataFonts } from './build-lottie-fonts';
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

  let builtResult: BuiltLayerWithMaskSpace | undefined;

  switch (layer.type) {
    case 'null':
      builtResult = { layer: buildNullLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx) };

      break;
    case 'solid':
      builtResult = buildSolidLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'image':
      builtResult = buildImageLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'precomp':
      builtResult = buildPrecompLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'shape':
      builtResult = { layer: buildShapeLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx) };

      break;
    case 'text':
      builtResult = buildTextLottieLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      break;
    case 'particle': {
      const fallback = buildParticleFallbackLayer(layer, assignedInd, layerPath, preservedLayerData, ctx);

      builtResult = fallback == null ? undefined : { layer: fallback };

      break;
    }
  }

  if (builtResult == null) {
    return undefined;
  }

  applyLayerDecorations(
    builtResult.layer,
    layer,
    builtResult.maskCoordinateTransform,
    preservedLayerData,
  );

  return builtResult.layer as unknown as Layer.Value;
}

interface BuiltLayerWithMaskSpace {
  layer: Record<string, unknown>;
  maskCoordinateTransform?: MaskCoordinateTransform;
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

  const blendMode: BlendMode.Value = (
    typeof preservedLayerData?.blendMode === 'number' &&
    Number.isFinite(preservedLayerData.blendMode)
  )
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
    const sourceParentInd = preservedLayerData?.sourceParentInd;
    const isUnmappedParent = sourceParentInd != null &&
      (ctx.compositionBinding?.unmappedLayers ?? []).some(entry => entry.rawLayer['ind'] === sourceParentInd);

    candidateInd = isUnmappedParent ? sourceParentInd : undefined;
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
): {
  transform: IRTransform | undefined;
  boundsOriginOffset: [number, number];
  maskCoordinateTransform: MaskCoordinateTransform;
} {
  const fx = actualWidth / quantizedWidth;
  const fy = actualHeight / quantizedHeight;

  if (Math.abs(fx - 1) <= 1e-6 && Math.abs(fy - 1) <= 1e-6) {
    return {
      transform,
      boundsOriginOffset: [originX, originY],
      maskCoordinateTransform: { originX, originY, scaleX: 1, scaleY: 1 },
    };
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
    maskCoordinateTransform: { originX, originY, scaleX: fx, scaleY: fy },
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
    transform: freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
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
): BuiltLayerWithMaskSpace {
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

  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const quantized = scaleTransformForQuantizedBounds(
    freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
    layer.localBounds.width,
    layer.localBounds.height,
    sw,
    sh,
    layer.localBounds.x,
    layer.localBounds.y,
  );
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
    layer: {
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
    },
    maskCoordinateTransform: quantized.maskCoordinateTransform,
  };
}

function buildImageLottieLayer(
  layer: IRImageLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): BuiltLayerWithMaskSpace {
  const hasSubRegionOrSheet = layer.content.sourceRect != null || layer.content.spriteSheet != null;

  if (hasSubRegionOrSheet) {
    const baseTiming = convertIRLayerTiming({
      layer,
      parentComposition: ctx.composition,
      preservedLayerData,
      layerPath,
      diagnostics: ctx.diagnostics,
    });
    const loweredSheet = buildSpriteSheetPrecompAsset(layer, ctx, baseTiming.op);
    const quantized = scaleTransformForQuantizedBounds(
      freezeIRTransformAtFrame(layer.transform, baseTiming.freezeAtFrame),
      layer.localBounds.width,
      layer.localBounds.height,
      loweredSheet.viewportWidth,
      loweredSheet.viewportHeight,
      layer.localBounds.x,
      layer.localBounds.y,
    );
    const { ks, is3D } = convertIRTransform({
      transform: quantized.transform,
      boundsOriginOffset: quantized.boundsOriginOffset,
      preservedLayerData,
      layerPath,
      layerId: layer.id,
      diagnostics: ctx.diagnostics,
    });

    return {
      layer: {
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
      },
      maskCoordinateTransform: quantized.maskCoordinateTransform,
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

  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const quantized = scaleTransformForQuantizedBounds(
    freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
    layer.localBounds.width,
    layer.localBounds.height,
    imageAssetRef.width,
    imageAssetRef.height,
    layer.localBounds.x,
    layer.localBounds.y,
  );
  const { ks, is3D } = convertIRTransform({
    transform: quantized.transform,
    boundsOriginOffset: quantized.boundsOriginOffset,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    layer: {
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
    },
    maskCoordinateTransform: quantized.maskCoordinateTransform,
  };
}

function buildPrecompLottieLayer(
  layer: IRPrecompLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): BuiltLayerWithMaskSpace {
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
    layer: {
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
    },
    maskCoordinateTransform: quantized.maskCoordinateTransform,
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
    transform: freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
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
  // When global `chars` must be omitted for live-font text layers, keep the baked `ty: 4` glyph outlines instead.
  const dependsOnDocumentChars = ctx.preservedData?.sourceDocument?.chars != null;

  if (
    preservedLayerData?.sourceLayerType === 5 &&
    preservedLayerData.textData != null &&
    (!dependsOnDocumentChars || ctx.allowPreservedChars)
  ) {
    ctx.hasPreservedTextLayers = true;
    markPreservedTextDataFonts(preservedLayerData.textData, ctx.fontPool);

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

  if (
    preservedLayerData?.sourceLayerType === 5 &&
    preservedLayerData.textData != null &&
    hasUnbakedLottieTextModifiers(preservedLayerData.textData)
  ) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-text-feature',
      path: layerPath,
      sourceId: layer.id,
      feature: 'embedded-glyph-text-animation',
      message:
        `Embedded-glyph text layer '${layer.name ?? layer.id}' had Lottie text animators, path bindings, or ` +
        'expressions flattened to glyph shapes because global `chars` was omitted for live-font text layers.',
    }));
  }

  const shapes = convertIRShapesToLottie({
    shapes: freezeIRShapesAtFrame(layer.content.shapes, timing.freezeAtFrame),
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

function buildTextLottieLayer(
  layer: IRTextLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): BuiltLayerWithMaskSpace {
  const timing = convertIRLayerTiming({
    layer,
    parentComposition: ctx.composition,
    preservedLayerData,
    layerPath,
    diagnostics: ctx.diagnostics,
  });

  if (preservedLayerData?.sourceLayerType === 5 && preservedLayerData.textData != null) {
    const rawChars = ctx.preservedData?.sourceDocument?.chars;
    const dependsOnDocumentChars = rawChars != null;
    const { ks, is3D } = convertIRTransform({
      transform: freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
      preservedLayerData,
      layerPath,
      layerId: layer.id,
      diagnostics: ctx.diagnostics,
    });

    if (!dependsOnDocumentChars || ctx.allowPreservedChars) {
      ctx.hasPreservedTextLayers = true;
      markPreservedTextDataFonts(preservedLayerData.textData, ctx.fontPool);

      return {
        layer: {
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
        },
      };
    }

    const preservedFonts = Object.values(ctx.preservedData?.assetBindings ?? {})
      .filter((entry): entry is LottieFontAssetPreservedData => entry.assetType === 'font');
    const bakedGlyphShapes = bakeLottieTextDataGlyphShapes(
      preservedLayerData.textData,
      preservedFonts,
      rawChars as unknown as Text.CharacterData[],
    );

    if (bakedGlyphShapes != null) {
      if (hasUnbakedLottieTextModifiers(preservedLayerData.textData)) {
        ctx.diagnostics.push(createIRToLottieDiagnostic({
          code: 'unsupported-text-feature',
          path: layerPath,
          sourceId: layer.id,
          feature: 'embedded-glyph-text-animation',
          message:
            `Embedded-glyph text layer '${layer.name ?? layer.id}' had Lottie text animators, path bindings, or ` +
            'expressions flattened to glyph shapes because global `chars` was omitted for live-font text layers.',
        }));
      }
      const shapes = convertIRShapesToLottie({
        shapes: bakedGlyphShapes,
        layerPath,
        layerId: layer.id,
        diagnostics: ctx.diagnostics,
      });

      return {
        layer: {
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
        },
      };
    }

    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'unsupported-text-feature',
      path: layerPath,
      sourceId: layer.id,
      feature: 'embedded-glyph-chars-omitted',
      message:
        `Text layer '${layer.name ?? layer.id}' originated from a document with embedded \`chars\` that could ` +
        'not be baked to shapes and had to be omitted alongside live-font text layers.',
    }));
    ctx.hasPreservedTextLayers = true;
    markPreservedTextDataFonts(preservedLayerData.textData, ctx.fontPool);

    return {
      layer: {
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
      },
    };
  }

  ctx.hasNormalizedTextLayers = true;
  const convertedText = convertIRTextLayerContent({
    layer,
    fontPool: ctx.fontPool,
    layerPath,
    diagnostics: ctx.diagnostics,
  });
  const { ks, is3D } = convertIRTransform({
    transform: freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
    boundsOriginOffset: convertedText.boundsOriginOffset,
    opacityMultiplier: convertedText.opacityMultiplier,
    preservedLayerData,
    layerPath,
    layerId: layer.id,
    diagnostics: ctx.diagnostics,
  });

  return {
    layer: {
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
      t: convertedText.textData,
    },
    maskCoordinateTransform: {
      originX: convertedText.boundsOriginOffset[0],
      originY: convertedText.boundsOriginOffset[1],
      scaleX: 1,
      scaleY: 1,
    },
  };
}

function buildParticleFallbackLayer(
  layer: IRParticleLayer,
  assignedInd: number,
  layerPath: string,
  preservedLayerData: LottieLayerPreservedData | undefined,
  ctx: CompositionExportContext,
): Record<string, unknown> | undefined {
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
      transform: freezeIRTransformAtFrame(layer.transform, timing.freezeAtFrame),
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

function applyLayerDecorations(
  builtLayer: Record<string, unknown>,
  layer: IRLayer,
  maskCoordinateTransform: MaskCoordinateTransform | undefined,
  preservedLayerData: LottieLayerPreservedData | undefined,
): void {
  if (preservedLayerData?.timeRemap != null) {
    builtLayer['tm'] = normalizeJSONValue(preservedLayerData.timeRemap);
  }
  if (preservedLayerData?.effects != null) {
    builtLayer['ef'] = normalizeJSONValue(preservedLayerData.effects);
  }
  if (preservedLayerData?.layerStyles != null) {
    builtLayer['sy'] = normalizeJSONValue(preservedLayerData.layerStyles);
  }
  if (preservedLayerData?.masksProperties != null) {
    builtLayer['hasMask'] = true;
    builtLayer['masksProperties'] = normalizeJSONValue(preservedLayerData.masksProperties);

    return;
  }
  if ((layer.masks?.length ?? 0) > 0) {
    const convertedMasks = convertIRMasksToLottie(layer.masks ?? [], maskCoordinateTransform);

    if (convertedMasks.length > 0) {
      builtLayer['hasMask'] = true;
      builtLayer['masksProperties'] = convertedMasks;
    }
  }
}
