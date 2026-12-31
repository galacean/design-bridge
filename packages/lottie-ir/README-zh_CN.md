# @galacean/lottie-ir

[English](./README.md) | 简体中文

Lottie 与 Animation IR 双向转换器。

## 目录

- [安装](#安装)
- [使用](#使用)
- [导入能力（`lottie2ir`）](#导入能力lottie2ir)
- [导出能力（`ir2lottie`）](#导出能力ir2lottie)
- [API](#api)
- [源码结构](#源码结构)
- [许可证](#许可证)

## 安装

需要 Node.js 24 或更高版本。

```bash
pnpm add @galacean/lottie-ir
```

## 使用

### 将 Lottie JSON 或 ZIP 转换为 Animation IR

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const result = convertLottieToIR(lottieJSON, {
  resourceBaseUrl: 'https://cdn.example.com/animations/data.json',
});

console.info(result.scene.format); // animation-ir

const extracted = await extractLottieFromZip(zipArrayBuffer);
const zipResult = convertLottieToIR(extracted.json, { zipResources: extracted });
```

### 将 Animation IR（如 GE 导入结果）导出为 Lottie

```ts
import { convertGEToIR } from '@galacean/ge-ir';
import { convertIRToLottie } from '@galacean/lottie-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const exported = convertIRToLottie(imported.scene);

console.info(exported.animation.fr); // 30
```

### 同源 Lottie 保真往返

```ts
import {
  convertIRToLottie,
  convertLottieToIR,
  updateLottieToIRPreservedData,
} from '@galacean/lottie-ir';

const imported = convertLottieToIR(sourceLottie);
const editedScene = structuredClone(imported.scene);
// ...编辑 editedScene...
const preservedData = updateLottieToIRPreservedData(imported.scene, editedScene, imported.preservedData);
const roundTrip = convertIRToLottie(editedScene, { preservedData });
```

## 导入能力（`lottie2ir`）

| 能力 | 状态 | 行为 |
| --- | --- | --- |
| JSON 对象 / 字符串 | 支持 | 需要有效帧率、画布尺寸及入点 / 出点。 |
| ZIP 输入 | 支持 | 提取 JSON 和支持的图片 / 字体文件，将 ZIP 资源转换为 Data URL。 |
| 图层与层级 | 支持 | 预合成、纯色、图片、null、形状、文字层，以及父层引用。 |
| 预合成时间 | 部分支持 | 映射起始时间和 stretch；无效 stretch 使用 `1` 并告警。 |
| 变换关键帧 | 部分支持 | 位置、旋转、缩放和透明度；动画 anchor 使用首个值。 |
| 分离位置通道 | 部分支持 | 分轴时间不兼容时按合并后的关键帧时间采样并告警。 |
| 形状几何与 paint | 部分支持 | 嵌套组、共用填充/描边作用域下的多子形状归并、组变换、静态/关键帧路径、矩形、椭圆、星形、多边形、填充和描边（独立轴对齐图元上的组旋转/斜切会输出诊断）。 |
| 动画渐变 | 部分支持 | 只保留首个关键帧，并返回 warning。 |
| 形状修饰器 | 部分支持 | 支持静态与关键帧路径裁剪（`tm`，含并行与顺序模式；带裁剪的参数图形会转为源轮廓以保持起点与方向，非保角或非等比子组缩放时在局部空间先行裁剪以保持弧长比例；多层有效裁剪叠加时保留最内层并告警）；repeater、merge 等不支持的运算被丢弃并告警。 |
| 原生 mask | 部分支持 | 有序闭合静态路径栈、完全不透明、add / subtract / intersect 和反转。 |
| Track matte | 部分支持 | alpha / luminance 及反转可进入 IR；GE 导出不支持 luminance matte。 |
| 文字 | 部分支持 | 点文本与段落框（含离散 `t.d.k` 关键帧）的内嵌字形转为矢量形状；字体文字转换首个 Text Document，并注册全部关键帧引用的字体。 |
| 资源加载 | 部分支持 | 解析 URL 或 ZIP 数据；转换时不下载外部图片和字体。 |
| 表达式 | 部分支持 | 通过无 `eval`/`Function` 的沙箱 AST 求值器将变换、形状和蒙版数值表达式（`loopOut`/`loopIn`、`valueAtTime`/`velocityAtTime`、`key`/`nearestKey`、`effect()`、`thisComp`/`thisLayer`/`parent`/`transform`、`smooth`、确定性 `wiggle`、`posterizeTime`、`$bm_*` 与 AE 数学内置函数）自适应烘焙为 IR 关键帧，并在 `LottieToIRPreservedData` 中保留原始 `x` 供同源往返；不支持的 API/通道（`toWorld`、`sourceRectAtTime`、`createPath` 及文本/路径/时间重映射表达式）回退到原始值并输出 `LOTTIE_UNSUPPORTED_EXPRESSION`。 |
| 效果、超集元数据 | 部分支持 | 保存在 `LottieToIRPreservedData` 供同源往返还原，视觉效果与图层样式不在 IR 内下沉。 |

## 导出能力（`ir2lottie`）

| 能力 | 状态 | 行为 |
| --- | --- | --- |
| 合成与嵌套预合成 | 支持 | 入口合成映射为根 `Animation`，可达子合成映射为 `Asset.Precomposition` 并换算 `st`/`sr`。 |
| Null、纯色、图片图层 | 支持 | 支持父子层级（`ind`/`parent`）、混合模式（`0..16`）、可见性及 URL / 内嵌 Data URL 图片资产。 |
| 2D 与 3D 基础变换动画 | 支持 | 支持静态与关键帧 `position`（时间与空间贝塞尔切线、`hold`、阶跃 `endValue`）、`scale`、`opacity`、2D `r` 及 3D `rx`/`ry`/`rz`（`ddd: 1`）。 |
| 序列帧与雪碧图 | 支持 | 多图逐帧图层直接导出为分时图片层；`IRImageContent.sourceRect` 与 `spriteSheet` 纯同步导出为裁剪预合成与 `Hold` 阶梯位移动画。 |
| 矢量图形层（`ty: 4`） | 支持 | 支持静态与关键帧 `rectangle`、`ellipse`、`polygon`、`star`、复合 `custom` 贝塞尔路径及 `trimPath`（`tm`）；支持纯色、线性渐变、径向渐变填充与描边（含 `fillRule`、`cap`/`join` 与 `gradientTransform` 仿射映射，`angular-gradient` 与 `texture` 画笔输出 `IR_TO_LOTTIE_UNSUPPORTED_PAINT` 诊断）。 |
| 文本与字体导出（`ty: 5`、`fonts`） | 支持 | 支持系统、URL 与内嵌 Data URL `IRFontAsset` 导出至 `fonts.list`；支持点文本与自动换行固定文本框（`sz`/`ps`）、基线与对齐锚点保持、字距（`tr`）、行高（`lh`）、基线偏移（`ls`）、描边与绘制顺序（`sc`/`sw`/`of`）及 `styleRanges` 区间选择器映射（`decoration` 与无法重排的布局属性输出结构化诊断）。 |
| 同源保真恢复 | 支持 | 通过 `options.preservedData` 还原未编辑的 Lottie 表达式、分轴位置、形状、文字、蒙版、遮罩、滤镜及文档元数据。 |
| 图层路径蒙版（`masksProperties`） | 支持 | 有序 `IRMask` 路径栈导出为 `add`/`subtract`/`intersect` 模式、反转（`inv`）及边界量化坐标对齐。 |
| 图层轨道遮罩（`tt`/`tp`/`td`） | 支持 | 纯 IR 的 `alpha`/`geometry`（Alpha 遮罩 `1`/`2`）与 `luminance`（亮度遮罩 `3`/`4`）导出为标准轨道遮罩，支持反转、显式 `tp` 引用与隐藏来源（`td: 1`）处理。 |
| 粒子图层 | 不支持 | 输出 `IR_TO_LOTTIE_UNSUPPORTED_LAYER_TYPE` 诊断；若被其他图层通过 `parentId` 引用，自动降级为保留变换的 `Null` 节点。 |

## API

### `convertLottieToIR(input, options?)`

- `input`：Lottie JSON 对象或序列化 JSON 字符串。
- `options.resourceBaseUrl`：用于解析相对图片和字体路径的绝对基础 URL。
- `options.zipResources`：`extractLottieFromZip` 返回的 ZIP 资源目录和 Data URL 映射。
- 返回 `{ scene: IRScene; preservedData: LottieToIRPreservedData; diagnostics: ConversionDiagnostic[] }`。

### `convertIRToLottie(irScene, options?)`

- `irScene`：合法的 `IRScene` 对象。
- `options.preservedData`：可选同源 `LottieToIRPreservedData`；若传入的 `irScene` 发生过编辑，导出时会自动比对内置快照并清理冲突的保留字段。
- `options.imageDimensions`：可选的 `{ width, height }` 映射（按 `IRImageAsset.id` 或图片 URL 索引）；当 `sourceRect` / `spriteSheet` 图片具备真实像素尺寸（通过该参数传入、从内嵌图片文件头自动解析或来自 `preservedData`）时，导出资产保留真实宽高、不再写入 `pr: "none"`，改由内层 `ks.s` 缩放，保证 SVG / Canvas / Native 全端对齐一致。
- 返回 `{ animation: LottieJSON; layerIndicesByIRId; diagnostics: ConversionDiagnostic[] }`。

### `extractLottieFromZip(zipData)`

接收 ZIP `ArrayBuffer`，返回 JSON 字符串、资源 Data URL 映射和 JSON 所在目录。

### 错误

`LottieConverterError` 与 `LOTTIE_CONVERTER_ERROR_CODES` 从包根入口导出，用于处理 JSON、ZIP、转换流程和 IR 校验错误。

## 源码结构

```text
src/
├── lottie2ir/                          # Lottie -> Animation IR 转换与旁路提取
├── ir2lottie/                          # Animation IR -> Lottie 转换与雪碧图序列帧展开
├── common/                             # 错误模型、诊断、混合模式、色彩与 JSON 归一化
├── conversion.ts                       # 双向转换参数与返回类型契约
├── preserved-data.ts                   # LottieToIRPreservedData 定义与一致性校验
├── layer-preserved-data.ts             # 图层字段级保留失效规则
├── update-preserved-data.ts            # 编辑后保真数据协调器
├── extract-lottie-from-zip.ts          # 提取 ZIP 中的 Lottie 输入与资源
└── index.ts                            # 稳定公开入口
```

## 许可证

[MIT](./LICENSE) © 2019-present Ant Group Co., Ltd.
