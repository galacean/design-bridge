import { isRecord } from '../../common/json-normalization';
import { toFiniteNumber } from '../parser/parse-lottie-property';
import {
  DeterministicPrng,
  ExpressionUnsupportedError,
  createExpressionMathBuiltins,
  evaluateExpressionAST,
  makeExprCallable,
  makeExprPropertyHandle,
  unwrapExprValue,
  type ExprCallable,
  type ExprPropertyHandle,
  type ExprValue,
} from './evaluate-expression-ast';
import {
  LottieRawPropertyEvaluator,
  type LottiePropertyKind,
} from './lottie-property-evaluator';
import { parseExpressionAST, type ExpressionProgram } from './parse-expression-ast';

export interface ExpressionCompositionSource {
  name?: string;
  width: number;
  height: number;
  frameRate: number;
  inPoint: number;
  outPoint: number;
  layers: readonly Record<string, unknown>[];
}

function asOptionalNumber(value: ExprValue): number | undefined {
  const unwrapped = unwrapExprValue(value);

  return typeof unwrapped === 'number' && Number.isFinite(unwrapped) ? unwrapped : undefined;
}

function asOptionalString(value: ExprValue): string | undefined {
  const unwrapped = unwrapExprValue(value);

  return typeof unwrapped === 'string' ? unwrapped : undefined;
}

function hashStringSeed(input: string): number {
  let h = 2166136261;

  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return h >>> 0;
}

function inferEffectParamKind(effectType: unknown): LottiePropertyKind {
  // ty: 2 (color), 3 (point) are vectors; 0 (slider), 1 (angle), 7 (checkbox), 10 (layer) are scalars.
  if (effectType === 2 || effectType === 3) {
    return 'vector';
  }

  return 'scalar';
}

function unsupportedApiCallable(apiName: string): ExprCallable {
  return makeExprCallable(() => {
    throw new ExpressionUnsupportedError(`Unsupported Lottie expression API '${apiName}'.`);
  });
}

const DYNAMIC_EXPRESSION_IDENT_PATTERN =
  /\b(time|random|gaussRandom|wiggle|loopOut|loop_out|loopOutDuration|loopIn|loop_in|loopInDuration|smooth|posterizeTime|velocity|velocityAtTime|speed|speedAtTime|valueAtTime|thisComp|thisLayer|comp|parent|transform|\$bm_transform|effect|anchorPoint|position|scale|rotation|opacity|active)\b/;

function isTimeInvariantExpression(rawEval: LottieRawPropertyEvaluator, exprSource: string): boolean {
  return !rawEval.isAnimated && !DYNAMIC_EXPRESSION_IDENT_PATTERN.test(exprSource);
}

/**
 * Sandboxed Lottie expression runtime scoped to a Composition (with optional cross-composition lookup).
 *
 * Parses expression ASTs once, caches raw property evaluators, and guards against self-referential or
 * cyclic property expression evaluation (matching lottie-web's `this.lock` fallback to raw `pv`).
 */
export class LottieExpressionRuntime {
  private readonly comp: ExpressionCompositionSource;
  private readonly compositionsByName: ReadonlyMap<string, ExpressionCompositionSource>;
  private readonly astCache = new Map<string, ExpressionProgram>();
  private readonly rawEvaluatorCache = new WeakMap<Record<string, unknown>, LottieRawPropertyEvaluator>();
  private readonly staticExprResultCache = new WeakMap<Record<string, unknown>, number | number[]>();
  private readonly evaluatingProps = new Set<Record<string, unknown>>();
  private readonly siblingRuntimes = new Map<ExpressionCompositionSource, LottieExpressionRuntime>();
  private readonly prng = new DeterministicPrng(1);
  private readonly sharedBuiltins: Record<string, ExprValue>;

  constructor(
    comp: ExpressionCompositionSource,
    compositionsByName?: ReadonlyMap<string, ExpressionCompositionSource>,
    sharedSiblings?: Map<ExpressionCompositionSource, LottieExpressionRuntime>,
  ) {
    this.comp = comp;
    this.compositionsByName = compositionsByName ?? new Map<string, ExpressionCompositionSource>();
    this.siblingRuntimes = sharedSiblings ?? new Map<ExpressionCompositionSource, LottieExpressionRuntime>();
    this.siblingRuntimes.set(comp, this);
    this.sharedBuiltins = createExpressionMathBuiltins(this.prng);
  }

  public getRawEvaluator(
    rawProperty: Record<string, unknown>,
    hintKind?: LottiePropertyKind,
  ): LottieRawPropertyEvaluator {
    let evaluator = this.rawEvaluatorCache.get(rawProperty);

    if (evaluator == null) {
      evaluator = new LottieRawPropertyEvaluator(rawProperty, this.comp.frameRate, hintKind);
      this.rawEvaluatorCache.set(rawProperty, evaluator);
    }

    return evaluator;
  }

  private getParsedProgram(source: string): ExpressionProgram {
    let program = this.astCache.get(source);

    if (program == null) {
      program = parseExpressionAST(source);
      this.astCache.set(source, program);
    }

    return program;
  }

  /** Evaluates a Lottie property (including its `x` expression if present) at `frame`. */
  public evaluatePropertyAtFrame(
    layer: Record<string, unknown>,
    rawProperty: Record<string, unknown>,
    frame: number,
    hintKind?: LottiePropertyKind,
    channelKey = '',
  ): number | number[] {
    const rawEval = this.getRawEvaluator(rawProperty, hintKind);
    const exprSource = typeof rawProperty['x'] === 'string' ? rawProperty['x'].trim() : '';

    if (exprSource === '' || this.evaluatingProps.has(rawProperty)) {
      return rawEval.evaluateAtFrame(frame);
    }

    const cachedStatic = this.staticExprResultCache.get(rawProperty);

    if (cachedStatic !== undefined) {
      return Array.isArray(cachedStatic) ? cachedStatic.slice() : cachedStatic;
    }

    this.evaluatingProps.add(rawProperty);
    try {
      const program = this.getParsedProgram(exprSource);
      const rawValue = rawEval.evaluateAtFrame(frame);
      const seedBase = hashStringSeed(`${String(layer['ind'] ?? 0)}:${String(layer['nm'] ?? '')}:${channelKey}`);

      this.prng.reseed(seedBase ^ Math.floor(frame * 1000));
      const frameRate = this.comp.frameRate > 0 ? this.comp.frameRate : 30;
      const layerIp = toFiniteNumber(layer['ip'], this.comp.inPoint);
      const layerOp = toFiniteNumber(layer['op'], this.comp.outPoint);
      const currentTime = frame / frameRate;
      const builtins = this.sharedBuiltins;

      const thisCompInterface = this.createCompInterface(frame);
      const propertyHandle = this.createPropertyHandle(layer, rawProperty, frame, rawValue, rawEval, channelKey);
      const parentLayer = this.findParentLayer(layer);

      const loopOutFn = makeExprCallable(args =>
        rawEval.loopOut(asOptionalString(args[0]), asOptionalNumber(args[1]), false, frame, layerIp),
      );
      const loopOutDurationFn = makeExprCallable(args =>
        rawEval.loopOut(asOptionalString(args[0]), asOptionalNumber(args[1]), true, frame, layerIp),
      );
      const loopInFn = makeExprCallable(args =>
        rawEval.loopIn(asOptionalString(args[0]), asOptionalNumber(args[1]), false, frame, layerOp),
      );
      const loopInDurationFn = makeExprCallable(args =>
        rawEval.loopIn(asOptionalString(args[0]), asOptionalNumber(args[1]), true, frame, layerOp),
      );
      const valueAtTimeFn = makeExprCallable(args => {
        const t = asOptionalNumber(args[0]);

        return rawEval.valueAtTime(t ?? currentTime);
      });
      const velocityAtTimeFn = makeExprCallable(args => {
        const t = asOptionalNumber(args[0]);

        return rawEval.velocityAtTime(t ?? currentTime);
      });
      const speedAtTimeFn = makeExprCallable(args => {
        const t = asOptionalNumber(args[0]);

        return rawEval.speedAtTime(t ?? currentTime);
      });
      const smoothFn = makeExprCallable(args =>
        rawEval.smooth(asOptionalNumber(args[0]), asOptionalNumber(args[1]), frame),
      );
      const wiggleFn = makeExprCallable(args => {
        const freq = asOptionalNumber(args[0]) ?? 1;
        const amp = asOptionalNumber(args[1]) ?? 0;
        const octaves = asOptionalNumber(args[2]) ?? 1;
        const ampMult = asOptionalNumber(args[3]) ?? 0.5;
        const t = asOptionalNumber(args[4]) ?? currentTime;

        return rawEval.wiggle(freq, amp, octaves, ampMult, t, seedBase);
      });
      const seedRandomFn = makeExprCallable(args => {
        const seed = asOptionalNumber(args[0]) ?? 0;
        const timeless = Boolean(unwrapExprValue(args[1]));

        this.prng.reseed(timeless ? seed : seed + currentTime * 1000);

        return undefined;
      });

      const globals: Record<string, ExprValue> = {
        ...builtins,
        time: currentTime,
        value: rawValue,
        numKeys: rawEval.numKeys,
        key: makeExprCallable(args => rawEval.key(asOptionalNumber(args[0]) ?? 0)),
        nearestKey: makeExprCallable(args => {
          const t = asOptionalNumber(args[0]) ?? currentTime;
          const res = rawEval.nearestKey(t);

          return { index: res.index, time: res.time };
        }),
        valueAtTime: valueAtTimeFn,
        velocityAtTime: velocityAtTimeFn,
        speedAtTime: speedAtTimeFn,
        loopOut: loopOutFn,
        loop_out: loopOutFn,
        loopOutDuration: loopOutDurationFn,
        loopIn: loopInFn,
        loop_in: loopInFn,
        loopInDuration: loopInDurationFn,
        smooth: smoothFn,
        wiggle: wiggleFn,
        seedRandom: seedRandomFn,
        framesToTime: makeExprCallable(args => {
          const fr = asOptionalNumber(args[0]) ?? 0;
          const fps = asOptionalNumber(args[1]) ?? frameRate;

          return fps > 0 ? fr / fps : 0;
        }),
        timeToFrames: makeExprCallable(args => {
          const t = asOptionalNumber(args[0]) ?? currentTime;
          const fps = asOptionalNumber(args[1]) ?? frameRate;

          return t * fps;
        }),
        thisProperty: propertyHandle,
        thisComp: thisCompInterface,
        comp: makeExprCallable(args => {
          const compName = asOptionalString(args[0]);

          if (compName != null) {
            const targetComp = this.compositionsByName.get(compName);

            if (targetComp != null) {
              let sibling = this.siblingRuntimes.get(targetComp);

              if (sibling == null) {
                sibling = new LottieExpressionRuntime(targetComp, this.compositionsByName, this.siblingRuntimes);
              }

              return sibling.createCompInterface(frame);
            }
          }
          throw new ExpressionUnsupportedError(`Referenced composition '${String(compName)}' was not found.`);
        }),
        index: toFiniteNumber(layer['ind'], 0),
        name: typeof layer['nm'] === 'string' ? layer['nm'] : '',
        inPoint: layerIp / frameRate,
        outPoint: layerOp / frameRate,
        startTime: toFiniteNumber(layer['st'], 0) / frameRate,
        width: this.resolveLayerWidth(layer),
        height: this.resolveLayerHeight(layer),
        active: layer['hd'] !== true && frame >= layerIp && frame < layerOp,
        hasParent: parentLayer != null,
        // Explicitly flag unsupported spatial/text/path expression APIs rather than silently mis-evaluating.
        toWorld: unsupportedApiCallable('toWorld'),
        fromWorld: unsupportedApiCallable('fromWorld'),
        toWorldVec: unsupportedApiCallable('toWorldVec'),
        fromWorldVec: unsupportedApiCallable('fromWorldVec'),
        toComp: unsupportedApiCallable('toComp'),
        fromComp: unsupportedApiCallable('fromComp'),
        fromCompToSurface: unsupportedApiCallable('fromCompToSurface'),
        sourceRectAtTime: unsupportedApiCallable('sourceRectAtTime'),
        sampleImage: unsupportedApiCallable('sampleImage'),
        createPath: unsupportedApiCallable('createPath'),
        content: unsupportedApiCallable('content'),
        mask: unsupportedApiCallable('mask'),
      };

      const resolveGlobal = (globalName: string): ExprValue | undefined => {
        switch (globalName) {
          case 'velocity':
            return rawEval.velocityAtTime(currentTime);
          case 'speed':
            return rawEval.speedAtTime(currentTime);
          case 'thisLayer':
            return this.createLayerInterface(layer, frame);
          case 'transform':
          case '$bm_transform':
            return this.createTransformInterface(layer, frame);
          case 'effect':
            return this.createEffectsInterface(layer, frame);
          case 'parent':
            return parentLayer != null ? this.createLayerInterface(parentLayer, frame) : undefined;
          case 'anchorPoint':
            return this.readTransformPropHandle(layer, 'a', frame, 'vector');
          case 'position':
            return this.readPositionHandle(layer, frame);
          case 'scale':
            return this.readTransformPropHandle(layer, 's', frame, 'vector');
          case 'rotation':
            return this.readTransformPropHandle(layer, 'r', frame, 'scalar');
          case 'opacity':
            return this.readTransformPropHandle(layer, 'o', frame, 'scalar');
          default:
            return undefined;
        }
      };

      const result = evaluateExpressionAST(program, globals, {
        resolveGlobal,
        configureScope: scope => {
          scope.set('posterizeTime', makeExprCallable(args => {
            const targetFps = asOptionalNumber(args[0]) ?? 0;
            const snappedTime = targetFps <= 0 ? 0 : Math.floor(currentTime * targetFps) / targetFps;

            scope.set('time', snappedTime);
            scope.set('value', rawEval.valueAtTime(snappedTime));

            return undefined;
          }));
        },
      });

      const coerced = this.coerceNumericResult(result, rawEval);

      if (isTimeInvariantExpression(rawEval, exprSource)) {
        this.staticExprResultCache.set(rawProperty, Array.isArray(coerced) ? coerced.slice() : coerced);
      }

      return coerced;
    } finally {
      this.evaluatingProps.delete(rawProperty);
    }
  }

  private coerceNumericResult(result: ExprValue, rawEval: LottieRawPropertyEvaluator): number | number[] {
    const unwrapped = unwrapExprValue(result);

    if (rawEval.kind === 'scalar') {
      if (typeof unwrapped === 'number' && Number.isFinite(unwrapped)) {
        return unwrapped;
      }
      if (Array.isArray(unwrapped) && unwrapped.length > 0) {
        const first = unwrapExprValue(unwrapped[0]);

        if (typeof first === 'number' && Number.isFinite(first)) {
          return first;
        }
      }
      throw new ExpressionUnsupportedError('Expression did not return a finite numeric scalar.');
    }

    if (Array.isArray(unwrapped) && unwrapped.length > 0) {
      const nums: number[] = [];

      for (const item of unwrapped) {
        const u = unwrapExprValue(item);

        if (typeof u !== 'number' || !Number.isFinite(u)) {
          throw new ExpressionUnsupportedError('Expression returned a non-numeric vector element.');
        }
        nums.push(u);
      }

      return nums;
    }

    throw new ExpressionUnsupportedError('Expression did not return a finite numeric vector.');
  }

  private createPropertyHandle(
    layer: Record<string, unknown>,
    rawProperty: Record<string, unknown>,
    frame: number,
    evaluatedValue: number | number[],
    rawEval: LottieRawPropertyEvaluator,
    channelKey: string,
  ): ExprPropertyHandle {
    const frameRate = this.comp.frameRate > 0 ? this.comp.frameRate : 30;
    const currentTime = frame / frameRate;

    return makeExprPropertyHandle(evaluatedValue, key => {
      switch (key) {
        case 'value':
          return evaluatedValue;
        case 'numKeys':
          return rawEval.numKeys;
        case '_name':
          return typeof layer['nm'] === 'string' ? layer['nm'] : '';
        case 'velocity':
          return rawEval.velocityAtTime(currentTime);
        case 'speed':
          return rawEval.speedAtTime(currentTime);
        case 'valueAtTime':
          return makeExprCallable(args => {
            const t = asOptionalNumber(args[0]) ?? currentTime;

            return this.evaluatePropertyAtFrame(layer, rawProperty, t * frameRate, rawEval.kind, channelKey);
          });
        case 'velocityAtTime':
          return makeExprCallable(args => {
            const t = asOptionalNumber(args[0]) ?? currentTime;

            return rawEval.velocityAtTime(t);
          });
        case 'speedAtTime':
          return makeExprCallable(args => {
            const t = asOptionalNumber(args[0]) ?? currentTime;

            return rawEval.speedAtTime(t);
          });
        case 'key':
          return makeExprCallable(args => rawEval.key(asOptionalNumber(args[0]) ?? 0));
        case 'nearestKey':
          return makeExprCallable(args => {
            const t = asOptionalNumber(args[0]) ?? currentTime;
            const res = rawEval.nearestKey(t);

            return { index: res.index, time: res.time };
          });
        default:
          return undefined;
      }
    });
  }

  private findLayer(nameOrInd: ExprValue): Record<string, unknown> | undefined {
    const target = unwrapExprValue(nameOrInd);

    if (typeof target === 'string') {
      return this.comp.layers.find(l => l['nm'] === target);
    }
    if (typeof target === 'number') {
      const byInd = this.comp.layers.find(l => l['ind'] === target);

      if (byInd != null) {
        return byInd;
      }
      const idx = Math.floor(target) - 1;

      return idx >= 0 && idx < this.comp.layers.length ? this.comp.layers[idx] : undefined;
    }

    return undefined;
  }

  private findParentLayer(layer: Record<string, unknown>): Record<string, unknown> | undefined {
    const parentInd = layer['parent'];

    if (typeof parentInd !== 'number') {
      return undefined;
    }

    return this.comp.layers.find(candidate => candidate['ind'] === parentInd);
  }

  private resolveLayerWidth(layer: Record<string, unknown>): number {
    if (typeof layer['sw'] === 'number' && layer['sw'] > 0) {
      return layer['sw'];
    }
    if (typeof layer['w'] === 'number' && layer['w'] > 0) {
      return layer['w'];
    }

    return this.comp.width;
  }

  private resolveLayerHeight(layer: Record<string, unknown>): number {
    if (typeof layer['sh'] === 'number' && layer['sh'] > 0) {
      return layer['sh'];
    }
    if (typeof layer['h'] === 'number' && layer['h'] > 0) {
      return layer['h'];
    }

    return this.comp.height;
  }

  private createCompInterface(frame: number): ExprCallable {
    const frameRate = this.comp.frameRate > 0 ? this.comp.frameRate : 30;
    const lookupLayer = (args: ExprValue[]): ExprValue => {
      const found = this.findLayer(args[0]);

      if (found == null) {
        throw new Error(`Layer '${String(unwrapExprValue(args[0]))}' not found in composition.`);
      }

      return this.createLayerInterface(found, frame);
    };

    return makeExprCallable(lookupLayer, {
      ownProps: {
        layer: makeExprCallable(lookupLayer),
        width: this.comp.width,
        height: this.comp.height,
        pixelAspect: 1,
        frameDuration: 1 / frameRate,
        duration: (this.comp.outPoint - this.comp.inPoint) / frameRate,
        displayStartTime: 0,
        numLayers: this.comp.layers.length,
        name: this.comp.name ?? '',
        _name: this.comp.name ?? '',
      },
    });
  }

  private createLayerInterface(layer: Record<string, unknown>, frame: number): ExprCallable {
    const frameRate = this.comp.frameRate > 0 ? this.comp.frameRate : 30;
    const layerIp = toFiniteNumber(layer['ip'], this.comp.inPoint);
    const layerOp = toFiniteNumber(layer['op'], this.comp.outPoint);
    const transformInterface = this.createTransformInterface(layer, frame);
    const effectInterface = this.createEffectsInterface(layer, frame);
    const parentLayer = this.findParentLayer(layer);

    return makeExprCallable(
      args => {
        const selector = unwrapExprValue(args[0]);

        if (
          selector === 1 ||
          selector === 6 ||
          selector === 'Transform' ||
          selector === 'transform' ||
          selector === 'ADBE Transform Group'
        ) {
          return transformInterface;
        }
        if (
          selector === 4 ||
          selector === 'ADBE Effect Parade' ||
          selector === 'effects' ||
          selector === 'Effects'
        ) {
          return effectInterface;
        }
        throw new ExpressionUnsupportedError(`Unsupported layer property group '${String(selector)}'.`);
      },
      {
        getProperty: key => {
          switch (key) {
            case 'transform':
              return transformInterface;
            case 'effect':
              return effectInterface;
            case 'position':
              return this.readPositionHandle(layer, frame);
            case 'scale':
              return this.readTransformPropHandle(layer, 's', frame, 'vector');
            case 'rotation':
            case 'zRotation':
              return this.readTransformPropHandle(layer, 'r', frame, 'scalar');
            case 'xRotation':
              return this.readTransformPropHandle(layer, 'rx', frame, 'scalar');
            case 'yRotation':
              return this.readTransformPropHandle(layer, 'ry', frame, 'scalar');
            case 'opacity':
              return this.readTransformPropHandle(layer, 'o', frame, 'scalar');
            case 'anchorPoint':
            case 'anchor_point':
              return this.readTransformPropHandle(layer, 'a', frame, 'vector');
            case 'hasParent':
              return parentLayer != null;
            case 'parent':
              return parentLayer != null ? this.createLayerInterface(parentLayer, frame) : undefined;
            case 'index':
              return toFiniteNumber(layer['ind'], 0);
            case 'name':
            case '_name':
              return typeof layer['nm'] === 'string' ? layer['nm'] : '';
            case 'inPoint':
              return layerIp / frameRate;
            case 'outPoint':
              return layerOp / frameRate;
            case 'startTime':
              return toFiniteNumber(layer['st'], 0) / frameRate;
            case 'width':
              return this.resolveLayerWidth(layer);
            case 'height':
              return this.resolveLayerHeight(layer);
            case 'active':
              return layer['hd'] !== true && frame >= layerIp && frame < layerOp;
            case 'toWorld':
            case 'fromWorld':
            case 'toWorldVec':
            case 'fromWorldVec':
            case 'toComp':
            case 'fromComp':
            case 'sourceRectAtTime':
            case 'sampleImage':
            case 'mask':
              return unsupportedApiCallable(key);
            default:
              return undefined;
          }
        },
      },
    );
  }

  private readTransformPropHandle(
    layer: Record<string, unknown>,
    propKey: string,
    frame: number,
    hintKind: LottiePropertyKind,
  ): ExprPropertyHandle {
    const ks = isRecord(layer['ks']) ? layer['ks'] : undefined;
    const rawProp =
      propKey === 'r'
        ? (isRecord(ks?.['r']) ? ks['r'] : isRecord(ks?.['rz']) ? ks['rz'] : undefined)
        : (isRecord(ks?.[propKey]) ? ks[propKey] : undefined);

    if (rawProp == null || !('k' in rawProp)) {
      const defaultVal = propKey === 's' ? [100, 100, 100] : propKey === 'o' ? 100 : hintKind === 'scalar' ? 0 : [0, 0, 0];

      return makeExprPropertyHandle(defaultVal);
    }
    const rawEval = this.getRawEvaluator(rawProp, hintKind);
    const val = this.evaluatePropertyAtFrame(layer, rawProp, frame, hintKind, `ks.${propKey}`);

    return this.createPropertyHandle(layer, rawProp, frame, val, rawEval, `ks.${propKey}`);
  }

  private readPositionHandle(layer: Record<string, unknown>, frame: number): ExprPropertyHandle {
    const ks = isRecord(layer['ks']) ? layer['ks'] : undefined;
    const pProp = isRecord(ks?.['p']) ? ks['p'] : undefined;

    if (pProp == null) {
      return makeExprPropertyHandle([0, 0, 0]);
    }
    if (pProp['s'] === true) {
      const xProp = isRecord(pProp['x']) ? pProp['x'] : undefined;
      const yProp = isRecord(pProp['y']) ? pProp['y'] : undefined;
      const zProp = isRecord(pProp['z']) ? pProp['z'] : undefined;
      const x = xProp != null ? Number(this.evaluatePropertyAtFrame(layer, xProp, frame, 'scalar', 'ks.p.x')) : 0;
      const y = yProp != null ? Number(this.evaluatePropertyAtFrame(layer, yProp, frame, 'scalar', 'ks.p.y')) : 0;
      const z = zProp != null ? Number(this.evaluatePropertyAtFrame(layer, zProp, frame, 'scalar', 'ks.p.z')) : 0;

      return makeExprPropertyHandle([x, y, z]);
    }

    return this.readTransformPropHandle(layer, 'p', frame, 'vector');
  }

  private readSeparatedPositionAxisHandle(
    layer: Record<string, unknown>,
    axis: 'x' | 'y' | 'z',
    frame: number,
  ): ExprPropertyHandle {
    const ks = isRecord(layer['ks']) ? layer['ks'] : undefined;
    const pProp = isRecord(ks?.['p']) ? ks['p'] : undefined;
    const axisProp = pProp != null && pProp['s'] === true && isRecord(pProp[axis]) ? pProp[axis] : undefined;

    if (axisProp == null) {
      const pos = this.readPositionHandle(layer, frame).rawValue;
      const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;

      return makeExprPropertyHandle(Array.isArray(pos) ? Number(pos[idx] ?? 0) : 0);
    }
    const rawEval = this.getRawEvaluator(axisProp, 'scalar');
    const val = this.evaluatePropertyAtFrame(layer, axisProp, frame, 'scalar', `ks.p.${axis}`);

    return this.createPropertyHandle(layer, axisProp, frame, val, rawEval, `ks.p.${axis}`);
  }

  private createTransformInterface(layer: Record<string, unknown>, frame: number): ExprCallable {
    const getProp = (key: string | number): ExprValue => {
      switch (key) {
        case 'scale':
        case 'Scale':
        case 'ADBE Scale':
        case 6:
          return this.readTransformPropHandle(layer, 's', frame, 'vector');
        case 'rotation':
        case 'Rotation':
        case 'zRotation':
        case 'ADBE Rotation':
        case 'ADBE Rotate Z':
        case 10:
          return this.readTransformPropHandle(layer, 'r', frame, 'scalar');
        case 'xRotation':
        case 'ADBE Rotate X':
          return this.readTransformPropHandle(layer, 'rx', frame, 'scalar');
        case 'yRotation':
        case 'ADBE Rotate Y':
          return this.readTransformPropHandle(layer, 'ry', frame, 'scalar');
        case 'position':
        case 'Position':
        case 'ADBE Position':
        case 2:
          return this.readPositionHandle(layer, frame);
        case 'xPosition':
        case 'ADBE Position_0':
          return this.readSeparatedPositionAxisHandle(layer, 'x', frame);
        case 'yPosition':
        case 'ADBE Position_1':
          return this.readSeparatedPositionAxisHandle(layer, 'y', frame);
        case 'zPosition':
        case 'ADBE Position_2':
          return this.readSeparatedPositionAxisHandle(layer, 'z', frame);
        case 'anchorPoint':
        case 'AnchorPoint':
        case 'Anchor Point':
        case 'ADBE AnchorPoint':
        case 1:
          return this.readTransformPropHandle(layer, 'a', frame, 'vector');
        case 'opacity':
        case 'Opacity':
        case 11:
          return this.readTransformPropHandle(layer, 'o', frame, 'scalar');
        case 'skew':
          return this.readTransformPropHandle(layer, 'sk', frame, 'scalar');
        case 'skewAxis':
          return this.readTransformPropHandle(layer, 'sa', frame, 'scalar');
        default:
          return undefined;
      }
    };

    return makeExprCallable(
      args => {
        const selector = unwrapExprValue(args[0]);

        return typeof selector === 'string' || typeof selector === 'number' ? getProp(selector) : undefined;
      },
      { getProperty: key => getProp(key) },
    );
  }

  private createEffectsInterface(layer: Record<string, unknown>, frame: number): ExprCallable {
    const effects = Array.isArray(layer['ef']) ? layer['ef'].filter(isRecord) : [];

    return makeExprCallable(
      args => {
        const selector = unwrapExprValue(args[0]);
        const matched = effects.find(
          eff => eff['nm'] === selector || eff['mn'] === selector || eff['ix'] === selector,
        );

        if (matched == null) {
          throw new Error(`Effect '${String(selector)}' not found on layer.`);
        }

        return this.createEffectGroupInterface(layer, matched, frame);
      },
      {
        ownProps: { numProperties: effects.length },
      },
    );
  }

  private createEffectGroupInterface(
    layer: Record<string, unknown>,
    effectGroup: Record<string, unknown>,
    frame: number,
  ): ExprCallable {
    const params = Array.isArray(effectGroup['ef']) ? effectGroup['ef'].filter(isRecord) : [];

    return makeExprCallable(
      args => {
        const selector = unwrapExprValue(args[0]);
        const param = params.find(
          item => item['nm'] === selector || item['mn'] === selector || item['ix'] === selector,
        );

        if (param == null) {
          throw new Error(`Effect parameter '${String(selector)}' not found.`);
        }
        if (param['ty'] === 5) {
          return this.createEffectGroupInterface(layer, param, frame);
        }
        const vProp = isRecord(param['v']) ? param['v'] : undefined;

        if (vProp == null) {
          return typeof param['v'] === 'number' ? makeExprPropertyHandle(param['v']) : makeExprPropertyHandle(0);
        }
        const kind = inferEffectParamKind(param['ty']);
        const val = this.evaluatePropertyAtFrame(
          layer,
          vProp,
          frame,
          kind,
          `ef.${String(effectGroup['nm'] ?? '')}.${String(param['mn'] ?? param['nm'] ?? '')}`,
        );

        // Layer Control (`ty: 10`) returns the referenced layer interface when matched.
        if (param['ty'] === 10 && typeof val === 'number') {
          const refLayer = this.findLayer(val);

          return refLayer != null ? this.createLayerInterface(refLayer, frame) : undefined;
        }
        const rawEval = this.getRawEvaluator(vProp, kind);

        return this.createPropertyHandle(layer, vProp, frame, val, rawEval, `ef.${String(param['mn'] ?? '')}`);
      },
      {
        ownProps: {
          numProperties: toFiniteNumber(effectGroup['np'], params.length),
          _name: typeof effectGroup['nm'] === 'string' ? effectGroup['nm'] : '',
          enabled: effectGroup['en'] !== 0,
          active: effectGroup['en'] !== 0,
        },
        getProperty: key => {
          if (key === 'color' && effectGroup['mn'] === 'ADBE Color Control' && params.length > 0) {
            const firstV = isRecord(params[0]['v']) ? params[0]['v'] : undefined;

            if (firstV != null) {
              const rawEval = this.getRawEvaluator(firstV, 'vector');
              const val = this.evaluatePropertyAtFrame(layer, firstV, frame, 'vector', 'ef.color');

              return this.createPropertyHandle(layer, firstV, frame, val, rawEval, 'ef.color');
            }
          }

          return undefined;
        },
      },
    );
  }
}
