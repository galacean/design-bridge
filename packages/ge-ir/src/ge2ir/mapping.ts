// Value-level mappings used by the GE-to-IR conversion pipeline.
import { IRBlendMode, IREndBehavior, type IRColor, type IRLayerTime } from '@galacean/animation-ir';
import { BlendingMode, EndBehavior } from '@galacean/effects-specification';
import { clampUnit } from '../common/math';

const IR_BLEND_MODE_BY_GE: Record<number, IRBlendMode> = {
  [BlendingMode.ADD]: IRBlendMode.Add,
  [BlendingMode.MULTIPLY]: IRBlendMode.Multiply,
  [BlendingMode.BRIGHTNESS]: IRBlendMode.Lighten,
  [BlendingMode.SUBTRACTION]: IRBlendMode.Difference,
  [BlendingMode.STRONG_LIGHT]: IRBlendMode.HardLight,
  [BlendingMode.SUPERPOSITION]: IRBlendMode.Overlay,
};

export function mapBlendModeToIR(GECode: number | undefined): IRBlendMode | undefined {
  if (GECode == null) {
    return undefined;
  }

  return IR_BLEND_MODE_BY_GE[GECode];
}

export function mapEndBehaviorToIR(GEBehavior: EndBehavior | undefined): IREndBehavior | undefined {
  if (GEBehavior == null) {
    return undefined;
  }

  switch (GEBehavior) {
    case EndBehavior.destroy:
      return IREndBehavior.Destroy;
    case EndBehavior.forward:
      return IREndBehavior.Continue;
    case EndBehavior.freeze:
      return IREndBehavior.Freeze;
    case EndBehavior.restart:
      return IREndBehavior.Loop;
    default:
      return undefined;
  }
}

export function parseClampedIRColor(raw: unknown): IRColor | undefined {
  if (
    !Array.isArray(raw) ||
    raw.length < 4 ||
    !raw.slice(0, 4).every(channel => typeof channel === 'number' && Number.isFinite(channel))
  ) {
    return undefined;
  }

  return [
    clampUnit(raw[0] as number),
    clampUnit(raw[1] as number),
    clampUnit(raw[2] as number),
    clampUnit(raw[3] as number),
  ];
}

export function mapLayerTimingToIR(
  delay: number,
  duration: number,
  frameRate: number,
  compositionInPoint = 0,
): IRLayerTime {
  const inFrame = Math.round((compositionInPoint + delay * frameRate) * 1000) / 1000;
  const outFrame = Math.round((compositionInPoint + (delay + duration) * frameRate) * 1000) / 1000;

  return { inFrame, outFrame };
}
