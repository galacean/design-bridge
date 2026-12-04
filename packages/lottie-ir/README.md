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
| Shape geometry and paint | Partial | Paths, rectangles, ellipses, stars, polygons, fills, and strokes. |
| Animated gradients | Partial | Only the first keyframe is retained; a warning is returned. |
| Shape modifiers | Unsupported | Trim, repeater, merge, and other unsupported operators are omitted with warnings. |
| Authored masks | Partial | Ordered closed static paths, full opacity, add/subtract/intersect, and inversion. |
| Track mattes | Partial | Alpha/luminance and inversion enter IR; GE export cannot lower luminance mattes. |
| Text | Partial | First Text Document only. Static filled point-text glyphs become vector shapes; font-based text may use estimated bounds and fallback fonts. |
| Resource loading | Partial | Resolves URLs or ZIP data; conversion does not fetch external images or fonts. |
| Expressions, effects, 3D | Partial | Retained in `LottieToIRPreservedData` for same-source round-trips; not evaluated in IR. |

## Export capabilities (`ir2lottie`)

| Capability | Status | Behavior |
| --- | --- | --- |
| Compositions and precomps | Supported | Entry composition maps to root `Animation`; reachable child compositions become `Asset.Precomposition` entries with `st`/`sr` timing. |
| Null, solid, image layers | Supported | Parenting (`ind`/`parent`), blend modes (`0..16`), visibility, and URL or embedded Data URL image assets. |
| 2D & 3D transform animation | Supported | Static and keyframed `position` (temporal and spatial Bézier tangents, `hold`, discontinuous `endValue`), `scale`, `opacity`, 2D `r`, and 3D `rx`/`ry`/`rz` (`ddd: 1`). |
| Frame sequences & sprite sheets | Supported | Multi-layer image sequences export as timed image layers; `IRImageContent.sourceRect` and `spriteSheet` lower synchronously to viewport-clipped precompositions with stepped `Hold` position keyframes. |
| Vector shapes (`ty: 4`) | Supported | Static and keyframed `rectangle`, `ellipse`, `polygon`, `star`, and compound `custom` Bézier paths; solid, linear-gradient, and radial-gradient fills/strokes with `fillRule`, `cap`/`join`, and `gradientTransform` mapping (`angular-gradient` and `texture` paints emit `IR_TO_LOTTIE_UNSUPPORTED_PAINT`). |
| Same-source preserved data | Supported | Unedited Lottie expressions, separated axes, shapes, text, masks, mattes, effects, and metadata are restored via `options.preservedData`. |
| Pure-IR text, masks, mattes, particles | Unsupported | Emits `IR_TO_LOTTIE_UNSUPPORTED_*` diagnostics; unsupported layers referenced by `parentId` fall back to Null transform carriers. |

## API

### `convertLottieToIR(input, options?)`

- `input`: a Lottie JSON object or serialized JSON string.
- `options.resourceBaseUrl`: absolute base URL for relative image and font paths.
- `options.zipResources`: ZIP resource directory and Data URL map returned by `extractLottieFromZip`.
- Returns `{ scene: IRScene; preservedData: LottieToIRPreservedData; diagnostics: ConversionDiagnostic[] }`.

### `convertIRToLottie(irScene, options?)`

- `irScene`: validated `IRScene`.
- `options.preservedData`: optional `LottieToIRPreservedData` reconciled with `updateLottieToIRPreservedData`.
- Returns `{ animation: LottieJSON; layerIndicesByIRId; diagnostics: ConversionDiagnostic[] }`.

### `updateLottieToIRPreservedData(baselineScene, updatedScene, preservedData, options?)`

Reconciles paired Lottie sidecar data against IR edits without mutating inputs, removing stale fields so IR edits take effect on export.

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
