# @galacean/lottie-ir

English | [简体中文](./README-zh_CN.md)

Bidirectional Lottie and Animation IR converter.

## Contents

- [Install](#install)
- [Usage](#usage)
- [Input capabilities (`lottie2ir`)](#input-capabilities-lottie2ir)
- [Export capabilities (`ir2lottie`)](#export-capabilities-ir2lottie)
- [API](#api)
- [Project structure](#project-structure)
- [License](#license)

## Install

Node.js 24 or later is required.

```bash
pnpm add @galacean/lottie-ir
```

## Usage

### Convert Lottie JSON or ZIP to Animation IR

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const result = convertLottieToIR(lottieJSON, {
  resourceBaseUrl: 'https://cdn.example.com/animations/data.json',
});

console.info(result.scene.format); // animation-ir

const extracted = await extractLottieFromZip(zipArrayBuffer);
const zipResult = convertLottieToIR(extracted.json, { zipResources: extracted });
```

### Convert Animation IR (for example from GE) to Lottie

```ts
import { convertGEToIR } from '@galacean/ge-ir';
import { convertIRToLottie } from '@galacean/lottie-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const exported = convertIRToLottie(imported.scene);

console.info(exported.animation.fr); // 30
```

### Same-source Lottie round-trip with preserved data

```ts
import {
  convertIRToLottie,
  convertLottieToIR,
  updateLottieToIRPreservedData,
} from '@galacean/lottie-ir';

const imported = convertLottieToIR(sourceLottie);
const editedScene = structuredClone(imported.scene);
// ...edit editedScene...
const preservedData = updateLottieToIRPreservedData(imported.scene, editedScene, imported.preservedData);
const roundTrip = convertIRToLottie(editedScene, { preservedData });
```

## Input capabilities (`lottie2ir`)

| Capability | Status | Behavior |
| --- | --- | --- |
| JSON object / string | Supported | Requires valid frame rate, canvas size, and in/out points. |
| ZIP input | Supported | Extracts JSON and supported image/font files; ZIP entries become Data URLs. |
| Layers and hierarchy | Supported | Precomp, solid, image, null, shape, and text layers; parent references. |
| Precomp timing | Partial | Start and stretch are mapped; invalid stretch uses `1` with a warning. |
| Transform keyframes | Partial | Position, rotation, scale, and opacity; animated anchors use the first value. |
| Separated position | Partial | Incompatible axis timelines are sampled at combined keyframe times, with a warning. |
| Shape geometry and paint | Partial | Nested groups, multi-subpath scope merging across shared fills/strokes, group transforms, static/keyframed paths, rectangles, ellipses, stars, polygons, fills, and strokes (group rotation/skew on standalone axis-aligned primitives emit diagnostics). |
| Animated gradients | Partial | Only the first keyframe is retained; a warning is returned. |
| Shape modifiers | Partial | Static and keyframed trim paths (`tm`, simultaneous and sequential, lowering trimmed parametric contours to preserve start vertex/direction and pre-trimming in local space when non-conformal or unequal sub-group scales would alter arc-length ratios) are mapped; stacked active trim paths keep the innermost operator with a warning; repeater, merge, and other operators are omitted with warnings. |
| Authored masks | Partial | Ordered closed static paths, full opacity, add/subtract/intersect, and inversion. |
| Track mattes | Partial | Alpha/luminance and inversion enter IR; GE export cannot lower luminance mattes. |
| Text | Partial | Embedded-glyph point and wrapped box text (including discrete `t.d.k` keyframes) become vector shapes; live-font `IRTextLayer` converts the first Text Document while registering fonts across all keyframes. |
| Resource loading | Partial | Resolves URLs or ZIP data; conversion does not fetch external images or fonts. |
| Expressions | Partial | Sandboxed AST evaluator (no `eval`/`Function`) bakes transform, shape, and mask numeric expressions (`loopOut`/`loopIn`, `valueAtTime`/`velocityAtTime`, `key`/`nearestKey`, `effect()`, `thisComp`/`thisLayer`/`parent`/`transform`, `smooth`, deterministic `wiggle`, `posterizeTime`, `$bm_*` and AE math helpers) into IR keyframes while keeping original `x` strings in `LottieToIRPreservedData`; unsupported APIs/domains (`toWorld`, `sourceRectAtTime`, `createPath`, text/path/time-remap expressions) fall back to raw values with `LOTTIE_UNSUPPORTED_EXPRESSION`. |
| Effects, 3D, metadata | Partial | Retained in `LottieToIRPreservedData` for same-source round-trips; visual effects and layer styles are not lowered to IR. |

## Export capabilities (`ir2lottie`)

| Capability | Status | Behavior |
| --- | --- | --- |
| Compositions and precomps | Supported | Entry composition maps to root `Animation`; reachable child compositions become `Asset.Precomposition` entries with `st`/`sr` timing. |
| Null, solid, image layers | Supported | Parenting (`ind`/`parent`), blend modes (`0..16`), visibility, and URL or embedded Data URL image assets. |
| 2D & 3D transform animation | Supported | Static and keyframed `position` (temporal and spatial Bézier tangents, `hold`, discontinuous `endValue`), `scale`, `opacity`, 2D `r`, and 3D `rx`/`ry`/`rz` (`ddd: 1`). |
| Frame sequences & sprite sheets | Supported | Multi-layer image sequences export as timed image layers; `IRImageContent.sourceRect` and `spriteSheet` lower synchronously to viewport-clipped precompositions with stepped `Hold` position keyframes. |
| Vector shapes (`ty: 4`) | Supported | Static and keyframed `rectangle`, `ellipse`, `polygon`, `star`, compound `custom` Bézier paths, and `trimPath` (`tm`); solid, linear-gradient, and radial-gradient fills/strokes with `fillRule`, `cap`/`join`, and `gradientTransform` mapping (`angular-gradient` and `texture` paints emit `IR_TO_LOTTIE_UNSUPPORTED_PAINT`). |
| Text & fonts (`ty: 5`, `fonts`) | Supported | System, URL, and embedded Data URL `IRFontAsset` entries; point text and wrapped box text (`sz`/`ps`) with baseline/alignment anchor preservation, tracking (`tr`), line height (`lh`), baseline shift (`ls`), stroke (`sc`/`sw`/`of`), and character-range `styleRanges` animators (`decoration` and non-reflowing layout overrides emit diagnostics). |
| Same-source preserved data | Supported | Unedited Lottie expressions, separated axes, shapes, text, masks, mattes, effects, and metadata are restored via `options.preservedData`. |
| Layer path masks (`masksProperties`) | Supported | Ordered `IRMask` stacks export with `add`/`subtract`/`intersect` modes, inversion (`inv`), and quantized-bounds coordinate alignment. |
| Layer track mattes (`tt`/`tp`/`td`) | Supported | Pure-IR `alpha`/`geometry` (Alpha Matte `1`/`2`) and `luminance` (Luma Matte `3`/`4`) mattes export with inversion, explicit `tp` references, and source visibility handling (`td: 1` for hidden sources). |
| Particles | Unsupported | Emits `IR_TO_LOTTIE_UNSUPPORTED_LAYER_TYPE`; unsupported layers referenced by `parentId` fall back to Null transform carriers. |

## API

### `convertLottieToIR(input, options?)`

- `input`: a Lottie JSON object or serialized JSON string.
- `options.resourceBaseUrl`: absolute base URL for relative image and font paths.
- `options.zipResources`: ZIP resource directory and Data URL map returned by `extractLottieFromZip`.
- Returns `{ scene: IRScene; preservedData: LottieToIRPreservedData; diagnostics: ConversionDiagnostic[] }`.

### `convertIRToLottie(irScene, options?)`

- `irScene`: validated `IRScene`.
- `options.preservedData`: optional `LottieToIRPreservedData` paired with the imported scene; edited `IRScene` fields are reconciled automatically on export.
- `options.imageDimensions`: optional map of natural pixel `{ width, height }` keyed by `IRImageAsset.id` or image URL; when available for `sourceRect` / `spriteSheet` assets (or detected from embedded image headers), exported Lottie image assets keep their natural dimensions without `pr: "none"` and scale via inner layer `ks.s`.
- Returns `{ animation: LottieJSON; layerIndicesByIRId; diagnostics: ConversionDiagnostic[] }`.

### `extractLottieFromZip(zipData)`

Accepts a ZIP `ArrayBuffer` and returns the serialized JSON, resource Data URL map, and JSON directory.

### Errors

`LottieConverterError` and `LOTTIE_CONVERTER_ERROR_CODES` are exported from the package root for JSON, ZIP, conversion pipeline, and IR validation failures.

## Project structure

```text
src/
├── lottie2ir/                          # Lottie -> Animation IR pipeline & preservation
├── ir2lottie/                          # Animation IR -> Lottie pipeline & sprite-sheet lowering
├── common/                             # Error model, diagnostics, blend modes, color & JSON helpers
├── conversion.ts                       # Bidirectional option and result contracts
├── preserved-data.ts                   # LottieToIRPreservedData schema & scene consistency check
├── layer-preserved-data.ts             # Field-level invalidation rules
├── update-preserved-data.ts            # Pure sidecar reconciliation for IR edits
├── extract-lottie-from-zip.ts          # ZIP input extraction
└── index.ts                            # Stable public entry
```

## License

[MIT](./LICENSE) © 2019-present Ant Group Co., Ltd.
