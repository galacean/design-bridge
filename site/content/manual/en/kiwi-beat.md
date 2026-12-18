# Create animations with KiwiBeat

[KiwiBeat](https://galacean.github.io/kiwi-beat) is an AI motion graphics agent that turns prompts, images, or
individual layers into editable DSL. It uses Design Bridge to validate the DSL and export Lottie JSON and Galacean
Effects (GE) scenes through Animation IR.

## Make a four-second gift box animation

The box bounces as it lands. Confetti falls behind it, sparks flash in front, and a button pops into view. Follow the
setup instructions in the [KiwiBeat repository](https://github.com/galacean/kiwi-beat) and open the
[particle examples](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md). Run
`celebration-gift`.

The example uses `prepare` to read four image layers and `make_raw.py` to produce a draft without a model key. After
validation, `check` writes `final.json`. If you use `generate` instead, you can also pass its `dsl.json` to `convert`.

## Soften the landing

Copy the validated DSL. In the `gift` layer, find the two segments in `scale.animation` that meet at 0.53 seconds.
Change both the first segment’s `end` and the next segment’s `start` from `[1.08, 0.92, 1]` to `[1.04, 0.96, 1]`.
Validate and export again with the original context. Watch how much the box compresses on impact.

## Compare the exports

Open `preview/index.html` and switch players. Both `lottie.json` and `ge.json` show the box and button. Only GE
renders the confetti and spark particles. If the GE file is missing, check `skipped.ge` and `particles.unbound` for
particle layers without a source.

In your application, check the structure with [validateDSL](../../api/dsl-ir/current/validateDSL/) and build the IR
with [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/). Export ordinary layers with
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) or
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). GE particles also require source scenes and layer mappings.
See the [DSL editing guide](../dsl-editing/).

Report generation or preview issues to [KiwiBeat](https://github.com/galacean/kiwi-beat/issues). For conversion issues
reproducible with the public API, send [Design Bridge](https://github.com/galacean/design-bridge/issues) a minimal DSL
sample, package versions, and diagnostics.
