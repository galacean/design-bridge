# 用 KiwiBeat 生成动效

[KiwiBeat](https://galacean.github.io/kiwi-beat) 是一个 AI 动效 Agent，能根据文字、图片或独立图层生成可编辑的 DSL。它调用 Design Bridge 校验 DSL，并通过
Animation IR 导出 Lottie JSON 和 Galacean Effects（GE）场景。

## 制作四秒礼盒弹窗

礼盒落地时轻轻回弹，彩纸从背后飘落，星光在前方闪烁，最后按钮弹入。按 [KiwiBeat 仓库](https://github.com/galacean/kiwi-beat) 的说明安装工具，运行
[粒子示例](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md)中的 `celebration-gift`。

示例中，`prepare` 读取四张图层素材，`make_raw.py` 代替模型生成初稿，无需模型密钥。`check` 校验后写出 `final.json`。若改用 `generate`，得到的 `dsl.json` 也可以交给
`convert`。

## 减轻落地时的挤压

复制校验后的 DSL，在 `gift` 图层的 `scale.animation` 中找到 0.53 秒处相接的两段。将前一段的 `end` 和后一段的 `start` 一起从 `[1.08, 0.92, 1]` 改为
`[1.04, 0.96, 1]`。沿用原来的上下文重新校验和导出，观察礼盒落地时的形变。

## 比较两种导出结果

打开 `preview/index.html` 并切换播放器。`lottie.json` 和 `ge.json` 都包含礼盒与按钮，只有 GE 显示彩纸和星光粒子。若未生成 GE 文件，检查 `skipped.ge` 和
`particles.unbound`，确认所有粒子图层都已绑定来源。

在自己的应用中，用 [validateDSL](../../api/dsl-ir/current/validateDSL/) 检查结构，再用
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) 得到 IR。普通图层可用
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) 或
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/) 导出。GE 粒子还需要来源场景和图层映射，详见 [DSL 编辑指南](../dsl-editing/)。

生成或预览问题请反馈给 [KiwiBeat](https://github.com/galacean/kiwi-beat/issues)。若能通过公开 API 复现转换问题，请向
[Design Bridge](https://github.com/galacean/design-bridge/issues) 提供最小 DSL、包版本和诊断信息。
