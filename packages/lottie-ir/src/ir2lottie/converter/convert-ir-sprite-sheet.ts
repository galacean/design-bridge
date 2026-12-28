import { IREndBehavior, type IRImageLayer } from '@galacean/animation-ir';
import type { AnimatedProperty, Layer } from '@lottie-animation-community/lottie-types';
import { createIRToLottieDiagnostic } from '../../common/conversion-diagnostic';
import { resolveImageAssetNaturalDimensions } from '../../common/image-dimensions';
import { roundLottieNumber } from './convert-ir-keyframe';
import { acquireLottieImageAssetRef, allocateUniqueAssetId } from '../generator/build-lottie-assets';
import type { CompositionExportContext, LottiePrecompAssetEntry } from '../types';

const MAX_SPRITE_SHEET_KEYFRAMES = 4096;

export interface SpriteSheetPrecompLowering {
  precompRefId: string;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * Lowers an `IRImageLayer` with `sourceRect` or `spriteSheet` into a viewport-clipped Lottie
 * `Asset.Precomposition` containing an inner `Image` layer stepped via `Hold` position keyframes.
 */
export function buildSpriteSheetPrecompAsset(
  layer: IRImageLayer,
  ctx: CompositionExportContext,
  effectiveOp: number = layer.time.outFrame,
): SpriteSheetPrecompLowering {
  const viewportWidth = Math.max(1, Math.round(layer.localBounds.width));
  const viewportHeight = Math.max(1, Math.round(layer.localBounds.height));

  const sourceRect = layer.content.sourceRect;
  const u = sourceRect?.u ?? 0;
  const v = sourceRect?.v ?? 0;
  const rectW = sourceRect?.width ?? 1;
  const rectH = sourceRect?.height ?? 1;
  const rotated = sourceRect?.rotated === true;

  const spriteSheet = layer.content.spriteSheet;
  const rows = spriteSheet?.rows ?? 1;
  const columns = spriteSheet?.columns ?? 1;
  const totalFrames = spriteSheet?.totalFrames ?? rows * columns;
  const animate = spriteSheet?.animate !== false;
  const loop = spriteSheet?.loop !== false;

  const uprightSheetWidth = columns * viewportWidth;
  const uprightSheetHeight = rows * viewportHeight;

  const virtualAssetWidth = rotated
    ? uprightSheetHeight / rectW
    : uprightSheetWidth / rectW;
  const virtualAssetHeight = rotated
    ? uprightSheetWidth / rectH
    : uprightSheetHeight / rectH;

  const irAsset = ctx.assetPool.imageAssetByIRId.get(layer.content.assetId);
  const naturalDimensions = irAsset != null
    ? resolveImageAssetNaturalDimensions(irAsset, ctx.imageDimensions, ctx.preservedData)
    : undefined;

  const imageAssetRef = acquireLottieImageAssetRef({
    irAssetId: layer.content.assetId,
    width: naturalDimensions?.width ?? virtualAssetWidth,
    height: naturalDimensions?.height ?? virtualAssetHeight,
    ...(naturalDimensions == null && { preserveAspectRatio: 'none' }),
    allowPreservedDimensions: false,
    assetPool: ctx.assetPool,
    preservedData: ctx.preservedData,
  });

  const scaleX = naturalDimensions != null
    ? roundLottieNumber((virtualAssetWidth / imageAssetRef.width) * 100)
    : 100;
  const scaleY = naturalDimensions != null
    ? roundLottieNumber((virtualAssetHeight / imageAssetRef.height) * 100)
    : 100;
  const effectiveAssetWidth = naturalDimensions != null
    ? imageAssetRef.width * (scaleX / 100)
    : imageAssetRef.width;
  const effectiveAssetHeight = naturalDimensions != null
    ? imageAssetRef.height * (scaleY / 100)
    : imageAssetRef.height;

  const visibleDuration = Math.max(1, effectiveOp - layer.time.inFrame);
  const localDuration = layer.endBehavior === IREndBehavior.Continue
    ? visibleDuration
    : Math.max(1, layer.time.outFrame - layer.time.inFrame);
  const innerOutPoint = Math.max(1, Math.ceil(visibleDuration) + 1);
  const cycleFrames = spriteSheet?.cycleFrames ?? Math.max(1, layer.time.outFrame - layer.time.inFrame);

  const computeCellPosition = (frameIndex: number): [number, number, number] => {
    const clampedIndex = Math.min(Math.max(0, frameIndex), totalFrames - 1);
    const rowIndex = Math.floor(clampedIndex / columns);
    const colIndex = clampedIndex % columns;

    if (rotated) {
      return [
        roundLottieNumber(-colIndex * viewportWidth),
        roundLottieNumber(-rowIndex * viewportHeight),
        0,
      ];
    }

    return [
      roundLottieNumber(-(u * effectiveAssetWidth + colIndex * viewportWidth)),
      roundLottieNumber(-(v * effectiveAssetHeight + rowIndex * viewportHeight)),
      0,
    ];
  };

  const anchor: AnimatedProperty.Position = rotated
    ? {
        a: 0,
        k: [
          roundLottieNumber((u + rectW) * imageAssetRef.width),
          roundLottieNumber(v * imageAssetRef.height),
          0,
        ],
      }
    : { a: 0, k: [0, 0, 0] };
  const rotationValue = rotated ? -90 : 0;

  const stepped = !animate || totalFrames <= 1 || cycleFrames <= 0
    ? { property: { a: 0, k: computeCellPosition(0) } as AnimatedProperty.Position, capped: false }
    : buildSteppedSheetPositionProperty(localDuration, cycleFrames, totalFrames, loop, computeCellPosition);
  const positionProperty = stepped.property;

  if (stepped.capped) {
    ctx.diagnostics.push(createIRToLottieDiagnostic({
      code: 'nonlinear-animation-approximated',
      path: `${ctx.compositionPath}.layers.spriteSheet`,
      sourceId: layer.id,
      feature: 'spriteSheet-keyframe-cap',
      message:
        `Sprite-sheet layer '${layer.name ?? layer.id}' exceeded ${MAX_SPRITE_SHEET_KEYFRAMES} stepped transitions ` +
        'and was capped.',
    }));
  }

  const innerImageLayer: Layer.Image = {
    ddd: 0,
    ind: 1,
    ty: 2,
    nm: `${layer.name ?? layer.id}:sheet`,
    refId: imageAssetRef.refId,
    sr: 1,
    ks: {
      o: { a: 0, k: 100 },
      r: { a: 0, k: rotationValue },
      p: positionProperty,
      a: anchor,
      s: { a: 0, k: [scaleX, scaleY, 100] },
    },
    ao: 0,
    ip: 0,
    op: innerOutPoint,
    st: 0,
    bm: 0,
  };

  const precompRefId = allocateUniqueAssetId(`sheet_${layer.id}`, ctx.assetPool.usedAssetIds);
  const precompAsset: LottiePrecompAssetEntry = {
    id: precompRefId,
    ...(layer.name != null && { nm: `${layer.name}_sheet` }),
    w: viewportWidth,
    h: viewportHeight,
    fr: roundLottieNumber(ctx.composition.frameRate),
    layers: [innerImageLayer],
  };

  ctx.assetPool.precompAssets.push(precompAsset);

  return {
    precompRefId,
    viewportWidth,
    viewportHeight,
  };
}

function buildSteppedSheetPositionProperty(
  localDuration: number,
  cycleFrames: number,
  totalFrames: number,
  loop: boolean,
  computeCellPosition: (frameIndex: number) => [number, number, number],
): { property: AnimatedProperty.Position; capped: boolean } {
  const transitions: Array<{ frame: number; frameIndex: number }> = [{ frame: 0, frameIndex: 0 }];
  const maxCycles = loop ? Math.max(1, Math.ceil(localDuration / cycleFrames)) : 1;
  let capped = false;

  outer:
  for (let cycleIndex = 0; cycleIndex < maxCycles; cycleIndex++) {
    const cycleStart = cycleIndex * cycleFrames;

    if (cycleStart >= localDuration) {
      break;
    }
    if (cycleIndex > 0) {
      if (transitions.length >= MAX_SPRITE_SHEET_KEYFRAMES) {
        capped = true;

        break;
      }
      appendTransition(transitions, cycleStart, 0);
    }

    for (let k = 1; k < totalFrames; k++) {
      const switchTime = cycleStart + ((k - 0.5) / (totalFrames - 1)) * cycleFrames;

      if (switchTime >= localDuration || switchTime >= cycleStart + cycleFrames) {
        break;
      }
      if (transitions.length >= MAX_SPRITE_SHEET_KEYFRAMES) {
        capped = true;

        break outer;
      }
      appendTransition(transitions, switchTime, k);
    }
  }

  if (transitions.length <= 1) {
    return {
      property: { a: 0, k: computeCellPosition(transitions[0]?.frameIndex ?? 0) },
      capped,
    };
  }

  const keyframes: AnimatedProperty.PositionKeyframe[] = transitions.map(entry => ({
    t: roundLottieNumber(entry.frame),
    s: computeCellPosition(entry.frameIndex),
    h: 1,
  }));
  const lastTransition = transitions[transitions.length - 1];
  const terminalTime = roundLottieNumber(Math.max(localDuration, lastTransition.frame + 1e-3));

  keyframes.push({
    t: terminalTime,
    s: computeCellPosition(lastTransition.frameIndex),
  });

  return {
    property: {
      a: 1,
      k: keyframes,
    },
    capped,
  };
}

function appendTransition(
  transitions: Array<{ frame: number; frameIndex: number }>,
  rawFrame: number,
  frameIndex: number,
): void {
  const frame = roundLottieNumber(rawFrame);
  const previous = transitions[transitions.length - 1];

  if (previous != null) {
    if (previous.frameIndex === frameIndex) {
      return;
    }
    if (frame <= previous.frame) {
      previous.frameIndex = frameIndex;

      return;
    }
  }

  transitions.push({ frame, frameIndex });
}
