import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { LottieLayer } from '../../conversion';
import { createLottieDiagnostic } from '../../common/conversion-diagnostic';
import { isRecord } from '../../common/json-normalization';
import { toFiniteNumber } from '../parser/parse-lottie-property';
import { bakeExpressionProperty } from './bake-expression-property';
import {
  LottieExpressionRuntime,
  type ExpressionCompositionSource,
} from './expression-runtime';
import type { LottiePropertyKind } from './lottie-property-evaluator';

export interface EvaluateCompositionExpressionsOptions {
  layers: readonly LottieLayer[];
  frameRate: number;
  width: number;
  height: number;
  inPoint: number;
  outPoint: number;
  name?: string;
  compositionsByName?: ReadonlyMap<string, ExpressionCompositionSource>;
}

export interface EvaluateCompositionExpressionsResult {
  layers: LottieLayer[];
  diagnostics: ConversionDiagnostic[];
}

interface BakeChannelSpec {
  key: string;
  kind: LottiePropertyKind;
  tolerance: number;
}

const KS_CHANNEL_SPECS: readonly BakeChannelSpec[] = [
  { key: 'a', kind: 'vector', tolerance: 0.25 },
  { key: 'p', kind: 'vector', tolerance: 0.25 },
  { key: 's', kind: 'vector', tolerance: 0.15 },
  { key: 'r', kind: 'scalar', tolerance: 0.15 },
  { key: 'rz', kind: 'scalar', tolerance: 0.15 },
  { key: 'rx', kind: 'scalar', tolerance: 0.15 },
  { key: 'ry', kind: 'scalar', tolerance: 0.15 },
  { key: 'o', kind: 'scalar', tolerance: 0.15 },
  { key: 'sk', kind: 'scalar', tolerance: 0.15 },
  { key: 'sa', kind: 'scalar', tolerance: 0.15 },
];

const SHAPE_PROPS_BY_TYPE: Record<string, readonly BakeChannelSpec[]> = {
  tr: [
    { key: 'a', kind: 'vector', tolerance: 0.25 },
    { key: 'p', kind: 'vector', tolerance: 0.25 },
    { key: 's', kind: 'vector', tolerance: 0.15 },
    { key: 'r', kind: 'scalar', tolerance: 0.15 },
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
    { key: 'sk', kind: 'scalar', tolerance: 0.15 },
    { key: 'sa', kind: 'scalar', tolerance: 0.15 },
  ],
  rc: [
    { key: 'p', kind: 'vector', tolerance: 0.25 },
    { key: 's', kind: 'vector', tolerance: 0.25 },
    { key: 'r', kind: 'scalar', tolerance: 0.25 },
  ],
  el: [
    { key: 'p', kind: 'vector', tolerance: 0.25 },
    { key: 's', kind: 'vector', tolerance: 0.25 },
  ],
  sr: [
    { key: 'p', kind: 'vector', tolerance: 0.25 },
    { key: 'pt', kind: 'scalar', tolerance: 0.1 },
    { key: 'r', kind: 'scalar', tolerance: 0.15 },
    { key: 'ir', kind: 'scalar', tolerance: 0.25 },
    { key: 'is', kind: 'scalar', tolerance: 0.15 },
    { key: 'or', kind: 'scalar', tolerance: 0.25 },
    { key: 'os', kind: 'scalar', tolerance: 0.15 },
  ],
  fl: [
    { key: 'c', kind: 'vector', tolerance: 0.004 },
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
  ],
  st: [
    { key: 'c', kind: 'vector', tolerance: 0.004 },
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
    { key: 'w', kind: 'scalar', tolerance: 0.1 },
  ],
  gf: [
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
    { key: 's', kind: 'vector', tolerance: 0.25 },
    { key: 'e', kind: 'vector', tolerance: 0.25 },
  ],
  gs: [
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
    { key: 's', kind: 'vector', tolerance: 0.25 },
    { key: 'e', kind: 'vector', tolerance: 0.25 },
    { key: 'w', kind: 'scalar', tolerance: 0.1 },
  ],
  tm: [
    { key: 's', kind: 'scalar', tolerance: 0.15 },
    { key: 'e', kind: 'scalar', tolerance: 0.15 },
    { key: 'o', kind: 'scalar', tolerance: 0.15 },
  ],
};

function hasNonEmptyExpression(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value['x'] === 'string' && value['x'].trim() !== '';
}

function containsAnyExpression(node: unknown, skipEf = true): boolean {
  if (Array.isArray(node)) {
    return node.some(item => containsAnyExpression(item, skipEf));
  }
  if (!isRecord(node)) {
    return false;
  }
  if (hasNonEmptyExpression(node)) {
    return true;
  }
  for (const [key, val] of Object.entries(node)) {
    if (key === 'x' || (skipEf && key === 'ef')) {
      continue;
    }
    if (containsAnyExpression(val, skipEf)) {
      return true;
    }
  }

  return false;
}

function collectResidualExpressionChannels(node: unknown, prefix: string, out: string[]): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      collectResidualExpressionChannels(node[i], `${prefix}[${i}]`, out);
    }

    return;
  }
  if (!isRecord(node)) {
    return;
  }
  if (hasNonEmptyExpression(node)) {
    out.push(prefix);
  }
  for (const [key, val] of Object.entries(node)) {
    if (key === 'x') {
      continue;
    }
    collectResidualExpressionChannels(val, `${prefix}.${key}`, out);
  }
}

function collectParentIndSet(layers: readonly Record<string, unknown>[]): Set<number> {
  const referenced = new Set<number>();

  for (const layer of layers) {
    if (typeof layer['parent'] === 'number') {
      referenced.add(layer['parent']);
    }
  }

  // Propagate transitively up ancestor chains.
  let changed = true;

  while (changed) {
    changed = false;
    for (const layer of layers) {
      const ind = layer['ind'];
      const parent = layer['parent'];

      if (typeof ind === 'number' && referenced.has(ind) && typeof parent === 'number' && !referenced.has(parent)) {
        referenced.add(parent);
        changed = true;
      }
    }
  }

  return referenced;
}

/**
 * Evaluates and bakes supported Lottie expressions across a Composition into standard keyframes.
 *
 * Original layers are never mutated so `LottieToIRPreservedData` retains source expressions verbatim.
 * Expressions that fail evaluation or target unsupported non-numeric domains fall back to raw values
 * with `LOTTIE_UNSUPPORTED_EXPRESSION` diagnostics.
 */
export function evaluateLottieCompositionExpressions(
  options: EvaluateCompositionExpressionsOptions,
): EvaluateCompositionExpressionsResult {
  const layerRecords = options.layers as unknown as readonly Record<string, unknown>[];

  if (!layerRecords.some(layer => containsAnyExpression(layer, true))) {
    return {
      layers: [...options.layers],
      diagnostics: [],
    };
  }

  const compSource: ExpressionCompositionSource = {
    ...(options.name != null && { name: options.name }),
    width: options.width,
    height: options.height,
    frameRate: options.frameRate,
    inPoint: options.inPoint,
    outPoint: options.outPoint,
    layers: layerRecords,
  };
  const runtime = new LottieExpressionRuntime(compSource, options.compositionsByName);
  const ancestorInds = collectParentIndSet(layerRecords);
  const diagnostics: ConversionDiagnostic[] = [];
  const evaluatedLayers: LottieLayer[] = [];

  for (let layerIdx = 0; layerIdx < layerRecords.length; layerIdx++) {
    const rawLayer = layerRecords[layerIdx];

    if (!containsAnyExpression(rawLayer, true)) {
      evaluatedLayers.push(options.layers[layerIdx]);
      continue;
    }

    const layerInd = typeof rawLayer['ind'] === 'number' ? rawLayer['ind'] : undefined;
    const isParentCarrier = layerInd != null && ancestorInds.has(layerInd);
    const rawIp = toFiniteNumber(rawLayer['ip'], options.inPoint);
    const rawOp = toFiniteNumber(rawLayer['op'], options.outPoint);
    const startFrame = isParentCarrier ? options.inPoint : Math.max(options.inPoint, rawIp);
    const endFrame = isParentCarrier ? options.outPoint : Math.min(options.outPoint, rawOp);
    const failedChannels: string[] = [];

    const bakeProp = (
      propRecord: Record<string, unknown>,
      kind: LottiePropertyKind,
      tolerance: number,
      channelLabel: string,
    ): Record<string, unknown> => {
      if (!hasNonEmptyExpression(propRecord)) {
        return propRecord;
      }
      try {
        const rawEvaluator = runtime.getRawEvaluator(propRecord, kind);

        return bakeExpressionProperty({
          rawProperty: propRecord,
          rawEvaluator,
          evalAtFrame: frame => runtime.evaluatePropertyAtFrame(rawLayer, propRecord, frame, kind, channelLabel),
          startFrame,
          endFrame,
          baseTolerance: tolerance,
        });
      } catch {
        failedChannels.push(channelLabel);

        return propRecord;
      }
    };

    let nextLayer: Record<string, unknown> = rawLayer;
    const ensureClonedLayer = (): Record<string, unknown> => {
      if (nextLayer === rawLayer) {
        nextLayer = { ...rawLayer };
      }

      return nextLayer;
    };

    // 1. Transform (`ks`)
    const rawKs = isRecord(rawLayer['ks']) ? rawLayer['ks'] : undefined;

    if (rawKs != null && containsAnyExpression(rawKs, false)) {
      const nextKs: Record<string, unknown> = { ...rawKs };
      let ksChanged = false;

      for (const spec of KS_CHANNEL_SPECS) {
        const prop = rawKs[spec.key];

        if (!isRecord(prop)) {
          continue;
        }
        if (spec.key === 'p' && prop['s'] === true) {
          const nextP: Record<string, unknown> = { ...prop };
          let pChanged = false;

          for (const axis of ['x', 'y', 'z'] as const) {
            const axisProp = prop[axis];

            if (hasNonEmptyExpression(axisProp)) {
              const baked = bakeProp(axisProp, 'scalar', spec.tolerance, `ks.p.${axis}`);

              if (baked !== axisProp) {
                nextP[axis] = baked;
                pChanged = true;
              }
            }
          }
          if (pChanged) {
            nextKs['p'] = nextP;
            ksChanged = true;
          }
          continue;
        }

        if (hasNonEmptyExpression(prop)) {
          const baked = bakeProp(prop, spec.kind, spec.tolerance, `ks.${spec.key}`);

          if (baked !== prop) {
            nextKs[spec.key] = baked;
            ksChanged = true;
          }
        }
      }

      if (ksChanged) {
        ensureClonedLayer()['ks'] = nextKs;
      }
    }

    // 2. Shapes (`shapes`)
    if (Array.isArray(rawLayer['shapes']) && containsAnyExpression(rawLayer['shapes'], false)) {
      const bakeShapeItems = (items: readonly unknown[], prefix: string): { items: unknown[]; changed: boolean } => {
        let anyChanged = false;
        const nextItems = items.map((item, idx) => {
          if (!isRecord(item) || !containsAnyExpression(item, false)) {
            return item;
          }
          const itemPrefix = `${prefix}[${idx}]`;
          const ty = typeof item['ty'] === 'string' ? item['ty'] : '';
          let nextItem: Record<string, unknown> = item;
          let itemChanged = false;

          if (ty === 'gr' && Array.isArray(item['it'])) {
            const nested = bakeShapeItems(item['it'], `${itemPrefix}.it`);

            if (nested.changed) {
              nextItem = { ...nextItem, it: nested.items };
              itemChanged = true;
            }
          }

          const specs = SHAPE_PROPS_BY_TYPE[ty] ?? [];
          const handledKeys = new Set<string>(['it']);

          for (const spec of specs) {
            handledKeys.add(spec.key);
            const prop = item[spec.key];

            if (hasNonEmptyExpression(prop)) {
              const baked = bakeProp(prop, spec.kind, spec.tolerance, `${itemPrefix}.${spec.key}`);

              if (baked !== prop) {
                nextItem = itemChanged ? nextItem : { ...nextItem };
                nextItem[spec.key] = baked;
                itemChanged = true;
              }
            }
          }

          // Any remaining expressions inside shape item (e.g. `sh.ks`, `gf.g`, `rp.*`) are unsupported.
          for (const [k, v] of Object.entries(item)) {
            if (k === 'x' || handledKeys.has(k)) {
              continue;
            }
            if (containsAnyExpression(v, false)) {
              collectResidualExpressionChannels(v, `${itemPrefix}.${k}`, failedChannels);
            }
          }

          if (itemChanged) {
            anyChanged = true;
          }

          return nextItem;
        });

        return { items: nextItems, changed: anyChanged };
      };

      const bakedShapes = bakeShapeItems(rawLayer['shapes'], 'shapes');

      if (bakedShapes.changed) {
        ensureClonedLayer()['shapes'] = bakedShapes.items;
      }
    }

    // 3. Masks (`masksProperties`)
    if (Array.isArray(rawLayer['masksProperties']) && containsAnyExpression(rawLayer['masksProperties'], false)) {
      let masksChanged = false;
      const maskEntries: readonly unknown[] = rawLayer['masksProperties'];
      const nextMasks = maskEntries.map((maskItem, idx): unknown => {
        if (!isRecord(maskItem) || !containsAnyExpression(maskItem, false)) {
          return maskItem;
        }
        let nextMask: Record<string, unknown> = maskItem;
        let changed = false;

        for (const spec of [
          { key: 'o', kind: 'scalar' as const, tolerance: 0.15 },
          { key: 'x', kind: 'scalar' as const, tolerance: 0.25 },
        ]) {
          const prop = maskItem[spec.key];

          if (hasNonEmptyExpression(prop)) {
            const baked = bakeProp(prop, spec.kind, spec.tolerance, `masksProperties[${idx}].${spec.key}`);

            if (baked !== prop) {
              nextMask = changed ? nextMask : { ...nextMask };
              nextMask[spec.key] = baked;
              changed = true;
            }
          }
        }
        if (isRecord(maskItem['pt']) && containsAnyExpression(maskItem['pt'], false)) {
          collectResidualExpressionChannels(maskItem['pt'], `masksProperties[${idx}].pt`, failedChannels);
        }
        if (changed) {
          masksChanged = true;
        }

        return nextMask;
      });

      if (masksChanged) {
        ensureClonedLayer()['masksProperties'] = nextMasks;
      }
    }

    // 4. Unsupported domains: text (`t`) and time remap (`tm`).
    if (isRecord(rawLayer['t']) && containsAnyExpression(rawLayer['t'], false)) {
      collectResidualExpressionChannels(rawLayer['t'], 't', failedChannels);
    }
    if (isRecord(rawLayer['tm']) && containsAnyExpression(rawLayer['tm'], false)) {
      collectResidualExpressionChannels(rawLayer['tm'], 'tm', failedChannels);
    }

    if (failedChannels.length > 0) {
      const uniqueChannels = Array.from(new Set(failedChannels));

      diagnostics.push(createLottieDiagnostic({
        code: 'unsupported-expression',
        message:
          `Layer '${String(rawLayer['nm'] ?? '')}' uses Lottie expressions that could not be baked on ` +
          `${uniqueChannels.join(', ')}; conversion fell back to raw keyframe/static values.`,
        layerInd,
        featureKinds: uniqueChannels,
      }));
    }

    evaluatedLayers.push(nextLayer as unknown as LottieLayer);
  }

  return {
    layers: evaluatedLayers,
    diagnostics,
  };
}
