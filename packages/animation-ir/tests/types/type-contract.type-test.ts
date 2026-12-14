// Compile-only assertions for the public discriminated unions and assertion API.
import {
  ANIMATION_IR_SCHEMA_VERSION,
  type IRAnimatedProperty, type IRAsset, type IRComposition, type IRGradientPaint, type IRImageContent,
  type IRLayer, type IRParticleBurst, type IRParticleColorExpression, type IRParticleEmitterShape,
  type IRParticleRotationExpression, type IRParticleSizeExpression, type IRPerspective, type IRScene, type IRShape,
  type IRShapeStroke, type IRShapeTrimPath, type IRTextContent, type IRTextStroke, type IRTextStyle,
  type IRTransform,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const base = { id: 'layer', time: { inFrame: 0, outFrame: 60 }, visible: true };
const bounds = { x: 0, y: 0, width: 100, height: 50 };
const opacity: IRAnimatedProperty<number> = {
  type: 'keyframed', keyframes: [{ frame: 0.5, value: 0, endValue: 1 }, { frame: 30, value: 1 }],
};
const gradient: IRGradientPaint = {
  type: 'radial-gradient',
  gradientStops: { type: 'static', value: [[0, 1, 1, 1, 1], [1, 0, 0, 0, 1]] },
  gradientStart: { type: 'static', value: [0, 0] },
  gradientEnd: { type: 'keyframed', keyframes: [{ frame: 0, value: [10, 0] }] },
  gradientTransform: { type: 'static', value: [1, 0, 0, 2, 3, 4] },
  opacity,
};
const trimPath: IRShapeTrimPath = {
  start: { type: 'static', value: 0.1 },
  end: { type: 'keyframed', keyframes: [{ frame: 0, value: 0.2 }, { frame: 30, value: 1 }] },
  offset: { type: 'static', value: -0.5 },
  mode: 'sequential',
};
const shape: IRShape = {
  primitiveType: 'custom', fillRule: 'evenodd', trimPath,
  customPaths: { type: 'keyframed', keyframes: [{ frame: 0, value: [{
    points: [{ x: 0, y: 0 }], inTangents: [{ x: 0, y: 0 }], outTangents: [{ x: 0, y: 0 }], closed: true,
  }] }] },
  position: { type: 'static', value: [0, 0] },
  fills: [gradient],
  strokes: [{ paint: gradient, width: { type: 'static', value: 2 }, cap: 'round', join: 'bevel' }],
};
const textStroke: IRTextStroke = { color: [1, 1, 1, 1], width: 2, paintOrder: 'fill-first' };
const textStyle: IRTextStyle = {
  fontAssetId: 'font', fontSize: 12, color: [0, 0, 0, 1], letterSpacing: 0, lineHeight: 16,
  decoration: 'underline', stroke: textStroke, baselineShift: -2,
};
const text: IRTextContent = {
  ...textStyle, text: 'Hello', textAlign: 'justify', paragraphSpacing: 8,
  sizeMode: 'fixed', wrap: true, overflow: 'ellipsis', verticalAlign: 'center',
  styleRanges: [{ start: 1, end: 5, fontSize: 20, lineHeight: 24, color: [1, 0, 0, 1], baselineShift: 4 }],
};
const composition: IRComposition = {
  id: 'root', width: 100, height: 100, frameRate: 29.97, inPoint: 0, outPoint: 60, endBehavior: 'loop',
  layers: [
    {
      ...base, id: 'image', type: 'image', localBounds: bounds,
      content: {
        assetId: 'image',
        sourceRect: { u: 0.25, v: 0, width: 0.5, height: 0.5, rotated: true },
        spriteSheet: { rows: 4, columns: 4, totalFrames: 12, animate: true, loop: false, cycleFrames: 30 },
      },
    },
    { ...base, id: 'text', type: 'text', content: text, localBounds: bounds },
    { ...base, id: 'solid', type: 'solid', content: { color: [1, 0, 0, 1] }, localBounds: bounds },
    { ...base, id: 'shape', type: 'shape', content: { shapes: [shape] } },
    {
      ...base, id: 'particle', type: 'particle', localBounds: bounds,
      content: {
        maxParticles: 50, duration: 30, looping: true,
        startDelay: { type: 'constant', value: 5 },
        startLifetime: { type: 'randomBetweenConstants', min: 1, max: 2 },
        startSpeed: { type: 'constant', value: 120 },
        startSize: { x: { type: 'constant', value: 12 }, y: { type: 'constant', value: 16 } },
        startRotation: { type: 'randomBetweenConstants', min: 0, max: 360 },
        startColor: { type: 'randomBetweenColors', min: [1, 0, 0, 1], max: [1, 1, 0, 1] },
        randomSeed: 42,
        emission: {
          rateOverTime: { type: 'constant', value: 10 },
          rateOverDistance: { type: 'constant', value: 0.2 },
          bursts: [{
            frameOffset: 0, count: 10, cycleCount: 'infinite', repeatIntervalFrames: 15,
            probability: 0.8, offset: [0, -8, 0],
          }],
        },
        shape: {
          type: 'cone', angle: 25, radius: 40, length: 80, emitFrom: 'volume',
          arc: 360, arcMode: 'random', alignToDirection: true, spread: 15,
        },
        renderer: { assetId: 'image', renderMode: 'billboard', pivot: [0.5, 0.5], side: 'both' },
        velocityOverLifetime: {
          gravity: [0, 600, 0],
          gravityModifier: { type: 'curve', keyframes: [{ progress: 0, value: 0 }, { progress: 1, value: 1 }] },
        },
        sizeOverLifetime: { type: 'constant', value: 1 },
        rotationOverLifetime: { z: { type: 'constant', value: 90 } },
        colorOverLifetime: { opacity: { type: 'constant', value: 0.8 } },
        textureSheetAnimation: {
          rows: 2, columns: 4, totalFrames: 8, startFrame: { type: 'constant', value: 0 }, cycles: 1,
        },
        trails: {
          lifetime: { type: 'constant', value: 15 }, maxPoints: 16, minVertexDistance: 4,
          widthOverTrail: { type: 'constant', value: 6 },
          assetId: 'image', blendMode: 'add',
        },
      },
    },
    {
      ...base, id: 'precomp', type: 'precomp', time: { ...base.time, sourceStartFrame: 12, stretch: 2 },
      content: { compositionId: 'child', clipToBounds: false, preserve3D: true, endBehavior: 'freeze' },
    },
    {
      ...base, type: 'null',
      transform: {
        anchor: { type: 'static', value: [0, 0, 0] }, opacity,
        position: { type: 'keyframed', keyframes: [{ frame: 0, value: [0, 0, 0], spatialOut: [1, 0] }] },
      },
    },
  ],
};
const scene: IRScene = {
  format: 'animation-ir', schemaVersion: ANIMATION_IR_SCHEMA_VERSION, entryCompositionId: 'root',
  compositions: [composition, { ...composition, id: 'child', layers: [] }],
  assets: [
    { id: 'image', type: 'image', source: { kind: 'url', url: 'https://example.com/image.png' } },
    { id: 'embedded', type: 'image', source: { kind: 'embedded', mimeType: 'image/png', data: 'AQID' } },
    { id: 'font', type: 'font', family: 'sans-serif', style: 'normal', weight: 400, source: { kind: 'system' } },
  ],
};

const perspective: IRPerspective = { distance: 600, vanishingPoint: [50, 50], near: 2, orthographic: false };

composition.perspective = perspective;
validateIRScene(scene);
const input: unknown = scene;

assertIRScene(input);
void (input satisfies IRScene);

// @ts-expect-error The public root wraps compositions and their asset registry.
void (composition satisfies IRScene);
// @ts-expect-error System lookup is specific to font resources.
void ({ id: 'image', type: 'image', source: { kind: 'system' } } satisfies IRAsset);
// @ts-expect-error Image layers require content as well as display bounds.
void ({ ...base, type: 'image', localBounds: bounds } satisfies IRLayer);
// @ts-expect-error Image resources do not supply Layer display bounds.
void ({ ...base, type: 'image', content: { assetId: 'image' } } satisfies IRLayer);
// @ts-expect-error Each Layer discriminant selects its own content shape.
void ({ ...base, type: 'text', content: { assetId: 'image' } } satisfies IRLayer);
// @ts-expect-error Source-time stretch belongs only to Precomp instances.
void ({ ...base, type: 'null', time: { ...base.time, stretch: 2 } } satisfies IRLayer);
// @ts-expect-error Particle bursts require explicit repetition semantics.
void ({ frameOffset: 0, count: 10 } satisfies IRParticleBurst);

// @ts-expect-error Static properties require their value.
void ({ type: 'static' } satisfies IRAnimatedProperty<number>);
// @ts-expect-error Keyframed properties require their keyframe list.
void ({ type: 'keyframed' } satisfies IRAnimatedProperty<number>);
// @ts-expect-error Layer position requires three components.
void ({ type: 'static', value: [0, 0] } satisfies IRTransform['position']);
// @ts-expect-error Anchor remains a static property.
void ({ type: 'keyframed', keyframes: [] } satisfies IRTransform['anchor']);
// @ts-expect-error Gradient transforms remain static affine maps.
void ({ type: 'keyframed', keyframes: [] } satisfies IRGradientPaint['gradientTransform']);
// @ts-expect-error Affine matrices require all six components.
void ({ type: 'static', value: [1, 0, 0, 1] } satisfies IRGradientPaint['gradientTransform']);
// @ts-expect-error Rectangle geometry requires width and height.
void ({ primitiveType: 'rectangle', fills: [], strokes: [], position: shape.position } satisfies IRShape);
// @ts-expect-error Stroke geometry belongs to each stroke.
void ({ paint: gradient } satisfies IRShapeStroke);
// @ts-expect-error Trim path mode is constrained to supported multi-contour policies.
void ({ mode: 'individual' } satisfies IRShapeTrimPath);
// @ts-expect-error Sprite-sheet grid requires both rows and columns.
void ({ assetId: 'image', spriteSheet: { rows: 2 } } satisfies IRImageContent);
// @ts-expect-error Conversion diagnostics describe non-fatal observations.
void ('error' satisfies ConversionDiagnostic['severity']);
// @ts-expect-error Perspective vanishingPoint requires two canvas coordinates.
void ({ vanishingPoint: [50] } satisfies IRPerspective);
void ({ type: 'constant', value: 45 } satisfies IRParticleRotationExpression);
// @ts-expect-error Cone emitter shapes require both cone angle and base radius.
void ({ type: 'cone', radius: 20 } satisfies IRParticleEmitterShape);
// @ts-expect-error Torus emitter shapes require both major radius and tubeRadius.
void ({ type: 'torus', radius: 40 } satisfies IRParticleEmitterShape);
// @ts-expect-error Palette particle colors require a color array rather than a single tuple.
void ({ type: 'randomFromPalette', color: [1, 1, 1, 1] } satisfies IRParticleColorExpression);
// @ts-expect-error Per-axis particle size requires both x and y expressions.
void ({ x: { type: 'constant', value: 1 } } satisfies IRParticleSizeExpression);
