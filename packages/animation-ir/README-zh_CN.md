# @galacean/animation-ir

[English](./README.md) | 简体中文

来源无关的二维动画 Schema、Adapter 契约与运行时校验。

导入器把源文件转换为 `IRScene`，编辑器按帧修改图层，导出器再将场景写入目标格式。三者共用同一套合成、图层和资源类型。

## 目录

- [安装](#安装)
- [创建场景](#创建场景)
- [场景与图层](#场景与图层)
- [时间与动画](#时间与动画)
- [粒子](#粒子)
- [资源](#资源)
- [运行时校验](#运行时校验)
- [Adapter 契约](#adapter-契约)
- [贡献](#贡献)
- [许可证](#许可证)

## 安装

```bash
pnpm add @galacean/animation-ir
```

本包使用原生 ESM。在 Node.js 中运行需要 24 或更高版本。

| 导入路径 | 用途 |
| --- | --- |
| `@galacean/animation-ir` | 场景类型与运行时常量，如 `IRScene`、`IRLayerType` |
| `@galacean/animation-ir/adapter` | 创建场景、求解透视投影、解析资源地址、换算粒子参数 |
| `@galacean/animation-ir/validator` | 校验未知输入，返回诊断或抛出异常 |

## 创建场景

下面的蓝色方块以 30 fps 播放。第 0 帧透明，第 30 帧完全可见，第 60 帧开始下一轮循环。

```ts
import { createIRScene } from '@galacean/animation-ir/adapter';
import { assertIRScene } from '@galacean/animation-ir/validator';

const scene = createIRScene({
  id: 'main',
  width: 320,
  height: 180,
  frameRate: 30,
  inPoint: 0,
  outPoint: 60,
  endBehavior: 'loop',
  layers: [{
    id: 'square',
    type: 'solid',
    visible: true,
    time: { inFrame: 0, outFrame: 60 },
    localBounds: { x: 0, y: 0, width: 80, height: 80 },
    content: { color: [0, 0.4, 1, 1] },
    transform: {
      opacity: {
        type: 'keyframed',
        keyframes: [{ frame: 0, value: 0 }, { frame: 30, value: 1 }, { frame: 60, value: 0 }],
      },
    },
  }],
});

assertIRScene(scene);
```

`createIRScene` 把 `main` 设为入口，并填写 `format` 和 `schemaVersion`。有共享资源时，将资源数组作为第二个参数传入。

## 场景与图层

- `scene.entryCompositionId` 指定播放入口。读取已有场景时，用 `getIRSceneEntryComposition(scene)` 按 ID 取得该合成。
- `scene.compositions` 保存各自拥有画布、帧率和图层的合成。`scene.assets` 保存所有合成共享的图片和字体。
- 合成 ID、资源 ID 分别在各自列表内唯一。图层 ID 只需在所属合成内唯一。引用按 ID 精确匹配。

### 图层类型

| `type` | 内容 | `localBounds` |
| --- | --- | --- |
| `solid` | `content.color` 指定 RGBA，各通道取 `0..1` | 必填，定义矩形范围 |
| `image` | `content.assetId` 引用图片资源，可选 `sourceRect` 图集裁剪与 `spriteSheet` 序列帧 | 必填，定义显示尺寸 |
| `text` | 文本、字体、样式及文本块布局 | 固定宽高或自动高度模式必需；其他模式可选 |
| `shape` | `content.shapes` 保存矢量图形、填充和描边 | 可选 |
| `particle` | `content` 保存自包含的 2D/3D 出生、发射、几何形状、渲染、生命周期、序列帧与拖尾参数 | 必填，定义编辑区域 |
| `precomp` | `content.compositionId` 引用源合成，`clipToBounds` 控制画布裁剪，`preserve3D` 控制向最近二维压平祖先穿透三维变换（要求 `normal` 混合且不含 `clipToBounds`、`masks`、`matte`） | 可选 |
| `null` | 可作为一组图层的变换父节点 | 可选 |

`layers[0]` 位于最底层，最后一项位于最顶层。`parentId` 让子图层继承同一合成中父图层的变换。子图层的绘制顺序、可见性和活动区间各自独立。

### 矢量形状与遮罩

- **形状**支持矩形、椭圆、多边形、星形和自定义贝塞尔路径。每个形状先绘制全部填充，再绘制全部描边。
- **填充与描边**支持纯色、线性渐变、径向渐变、角向渐变和图片纹理。纹理通过 `assetId` 引用共享图片。
- **路径蒙版** `masks` 按数组顺序叠加静态闭合路径。每项指定 `add`、`subtract` 或 `intersect`，并可设置 `inverted`。
- **轨道遮罩** `matte` 通过 `sourceLayerId` 取同一合成内另一图层的几何覆盖、Alpha 或亮度。来源图层仍按自身顺序和可见性绘制。

同一图层可同时使用两种遮罩。最终透明度等于内容 Alpha、路径蒙版覆盖率、轨道遮罩覆盖率和图层 `opacity` 的乘积。

### 富文本

`IRTextContent` 与 `IRTextStyleRange` 共用字符级样式 `IRTextStyle`：`fontAssetId`、`fontSize`、`color`、`letterSpacing`、
`lineHeight`，以及可选的 `decoration`（默认 `none`，支持 `underline`、`line-through`）、`stroke`（`color`、非负局部像素
`width`，以及绘制顺序 `paintOrder`：默认 `stroke-first` 先画描边再画填充使填充盖住内侧描边，`fill-first` 先画填充再画描边使描边盖住填充）
和 `baselineShift`（局部像素基线偏移，默认 `0`，正值上移）。

`IRTextStyleRange` 使用 `start`、`end` 表示非空的左闭右开范围 `[start, end)`，单位是 UTF-16 code unit，
与 JavaScript 字符串索引一致。片段必须有序、不重叠、不超出 `text.length`，且边界不能拆开代理对。
省略的样式和未覆盖的文字继承 Text Content 的默认样式，不继承相邻片段；省略 `styleRanges` 或使用空数组时，全文采用默认样式。

```ts
import type { IRTextContent } from '@galacean/animation-ir';

const content: IRTextContent = {
  text: '¥99.00\n限时特惠', fontAssetId: 'font:body', fontSize: 16,
  color: [0, 0, 0, 1], letterSpacing: 0, lineHeight: 22, textAlign: 'left',
  styleRanges: [
    { start: 1, end: 3, fontAssetId: 'font:emphasis', fontSize: 32, lineHeight: 38, color: [1, 0, 0, 1] },
    { start: 3, end: 6, fontSize: 14, baselineShift: 6, decoration: 'underline' },
  ],
};
```

所有字体 ID 都必须引用 Font Asset，字族、字重和斜体信息由该资源提供。显式分段保存在 `text` 的 `\n` 中；
每一行的实际行高取该行内所有生效片段 `lineHeight` 的最大值（空行取默认 `lineHeight`），显式 `\n` 换行后额外增加可选非负
`paragraphSpacing`（默认 `0`）。文字和片段样式保持静态；逐字动画器、沿路径排版和来源专属 markup 不属于此契约。

### 文本布局

布局作用于整个 `IRTextContent`，不因是否包含 `styleRanges` 而改变。省略字段时采用以下 IR 默认值，
消费方不能改用自身 Runtime 的默认值。

| 字段 | 可选值 | 默认值 |
| --- | --- | --- |
| `textAlign` | `left`、`center`、`right`、`justify`（必填） | — |
| `paragraphSpacing` | 显式 `\n` 后的非负局部像素段间距 | `0` |
| `sizeMode` | `fixed`、`auto-width`、`auto-height` | `auto-width` |
| `wrap` | `true` 按约束宽度自动折行；`false` 仅按显式 `\n` 换行 | `false` |
| `overflow` | `visible`、`clip`、`shrink`、`ellipsis` | `visible` |
| `verticalAlign` | `top`、`center`、`bottom` | `top` |

`localBounds.x/y` 是排版框在图层局部像素坐标中的基准框；省略边界时 `x`、`y`、`width`、`height` 均为 `0`。
它表示排版框，不是可见字形轮廓的包围盒。宽高分别按尺寸模式解释：

| 尺寸模式 | `localBounds` 提供的约束 | 由文字排版计算的尺寸 |
| --- | --- | --- |
| `fixed` | 必须提供边界，`width`、`height` 均大于零 | 无；溢出不会改变框的尺寸 |
| `auto-height` | 必须提供边界，`width` 大于零 | 分行后的高度 |
| `auto-width` | 不约束宽高，边界可省略 | 按显式换行排版后的宽高 |

自动尺寸轴上保存的宽高仅作为测量提示，消费方必须根据文字重新计算，不能用这些值限制换行、对齐、裁切、缩小适配或省略号。
只要提供 `localBounds`，四个成员仍须齐全，宽高须为有限非负数；自动尺寸轴可用 `0` 表示尚未测量。重算自动尺寸轴时，保持该轴按
对齐方式确定的参考边/中心不变（水平：`left`/`justify` 固定 `x`，`center` 固定 `x + width / 2`，`right` 固定 `x + width`；
垂直：`top` 固定 `y`，`center` 固定 `y + height / 2`，`bottom` 固定 `y + height`），同时保持 Transform 的局部像素 `anchor`
不变，使自动尺寸文本框与无框点文本在回退字体下仍保持对齐位置稳定。

`wrap: true`、`overflow: 'clip'` 和 `overflow: 'ellipsis'` 要求 `fixed` 或 `auto-height`；`overflow: 'shrink'` 要求 `fixed`。
先求解分行和自动尺寸。`visible` 允许内容显示在框外；`clip` 裁切到求解后的排版框；`ellipsis` 在溢出末尾截断并显示省略号；
`shrink` 将排版后的文本块等比缩小以适配固定框，字号、字间距、行高、段间距、描边宽度与基线偏移同步缩放，既不放大，也不在缩放后重新折行。
`justify` 拉伸自动折行行以填满框宽，每段末行保持左对齐。随后在排版框内应用水平 `textAlign` 和 `verticalAlign`，需要裁切时最后裁切。
文本布局和样式区间保持静态，可以通过图层 Transform 对整体结果制作动画。

```ts
import type { IRTextLayer } from '@galacean/animation-ir';

const label: IRTextLayer = {
  id: 'label', type: 'text', visible: true, time: { inFrame: 0, outFrame: 60 },
  localBounds: { x: 0, y: 0, width: 240, height: 80 },
  content: {
    text: '一段可以按文本框宽度换行的文字', fontAssetId: 'font:body', fontSize: 16,
    color: [0, 0, 0, 1], letterSpacing: 0, lineHeight: 20, textAlign: 'left',
    sizeMode: 'fixed', wrap: true, overflow: 'clip', verticalAlign: 'center',
  },
};
```

校验器检查字段、必需边界和约束尺寸，不写入默认值或测量文字。字体回退、字形度量、文字塑形及具体断行
位置由消费方实现；契约确定排版策略，不保证不同引擎渲染出完全相同的像素。
此前把测量边界直接作为固定文本框的适配器，需要显式填写 `sizeMode: 'fixed'` 以及换行、溢出、对齐策略。
现有 GE/SVG 导出器尚未适配这些布局字段。

### Shape

Shape 列表、Fill 列表和 Stroke 列表都使用从底到顶的顺序。一个 Shape 会先绘制全部 Fill，再绘制全部
Stroke。支持的图元包括 Custom、Rectangle、Ellipse、Polygon 和 Star；Paint 支持纯色、线性渐变、
径向渐变、角向渐变和 Image Texture。

以下字段统一使用 `IRAnimatedProperty<T>`；常量也写为 `{ type: 'static', value }`：

| 字段 | 值类型与约束 |
| --- | --- |
| 纯色 Paint 的 `color` | RGBA 元组，各通道位于 `0..1` |
| 所有 Paint 的可选 `opacity` | `0..1` 数值，默认 `1` |
| 渐变 `gradientStops` | 非空 `[position, r, g, b, a][]`，全部数值位于 `0..1`，按位置排序 |
| 渐变 `gradientStart`、`gradientEnd` | 二维端点 |
| Stroke 的 `width` | 非负局部像素 |
| Shape 的 `position` | 二维局部像素偏移 |
| Rectangle 的 `width`、`height`、可选 `cornerRadius` | 非负局部像素，圆角默认 `0` |
| Ellipse 的 `xRadius`、`yRadius`；Polygon 的 `radius`；Star 的 `innerRadius`、`outerRadius` | 非负局部像素 |
| Polygon 的 `roundness`；Star 的 `innerRoundness`、`outerRoundness` | 可选 `0..100` 百分比，默认 `0` |
| Custom 的 `customPaths` | 非空 `IRBezierPath[]`，由 `fillRule` 确定组合填充区域 |
| Shape 的 `trimPath`（`start`、`end`、`offset`） | 可选 `0..1` 起止比例与以圈为单位的相位 `offset` |

Paint opacity 与颜色、色标或纹理自身的 alpha 相乘，并与 Layer opacity 独立保存。
描边 cap/join、Paint 类型、纹理资源与缩放模式、图元类型、Polygon/Star 的 pointCount 保持静态。
Rectangle 的圆角在采样时不能大于短边的一半；校验器在相关字段均为静态时检查这个跨字段约束，
不会求值动画通道，也不保证插值过程始终满足数值范围。

Texture Paint 通过 `assetId` 引用 Image Asset。`scaleMode` 支持 `fill`、`fit`、`crop` 和 `tile`，分别表示
拉伸填满、等比完整显示、等比覆盖裁剪和按固有比例重复铺设。

渐变连续插值要求色标数量一致，位置和 RGBA 按数组索引逐分量插值。允许色标位置重复，重叠边缘的
具体渲染由消费方定义。路径连续插值要求路径数量、各路径顶点数量和 `closed` 标记一致；路径与顶点
按索引对应，顶点和相对贝塞尔控制柄逐分量插值，不隐式重采样。
结构一致性比较的是 `current.value` 与 `current.endValue ?? next.value`；`hold` 允许切换色标数量或
路径拓扑，显式 `endValue` 也允许在下一关键帧发生跳变。
Shape 不表示 repeater 或任意 Fill/Stroke 交错；转换器应通过诊断说明无法进入核心模型的部分。

#### 路径裁剪

`Shape.trimPath` 按归一化弧长对同一 Shape 的填充与描边同步裁剪（`start` 默认 `0`，`end` 默认 `1`，
`offset` 默认 `0`，以圈为单位，`1` 表示偏移一整周弧长）。若采样时 `start > end`，先交换起止端点再叠加折算后的相位偏移。
`mode` 默认为 `simultaneous`（各子路径各自按 `[0, 1]` 并行裁剪），设为 `sequential` 时按子路径顺序在总弧长上依次裁剪。
对于原生参数化图元（`rectangle`、`ellipse`、`polygon`、`star`），裁剪零点起点与绕向依目标运行时约定；
跨格式需要严格对齐起点与方向时，转换器应将带裁剪的参数图元降级为 `custom` 贝塞尔路径。

#### 填充规则

`Shape.fillRule` 支持 `nonzero`（默认）和 `evenodd`，分别按有符号绕数和穿越次数奇偶确定内部覆盖区域。
Shape 的所有子路径共同参与判定。开放子路径仅在填充时隐式闭合，描边仍保持开放。

#### 渐变几何

`gradientTransform` 是可选的静态仿射变换，写作 `{ type: 'static', value: [a, b, c, d, tx, ty] }`。
省略时使用单位矩阵 `[1, 0, 0, 1, 0, 0]`。六个分量和非零行列式均须为有限数。

渐变起止点使用渐变空间的像素坐标。矩阵按 `x' = a*x + c*y + tx`、`y' = b*x + d*y + ty`
映射到 Shape 局部坐标，然后应用 Shape position 和图层变换。单位矩阵下渐变坐标就是局部像素；
来源的包围盒相对单位由导入器求解。非等比缩放和斜切可以表达椭圆渐变，同时保持 Shape 几何不变。
起止点和色标可以在这个固定坐标映射内执行动画。

线性渐变沿起止点连线从参数 `0` 变化到 `1`。径向渐变的起点是圆心，变换前半径是 `|end - start|`，
参数为到圆心的距离除以半径。角向渐变以起点为中心，起止点方向为零角，顺时针一周对应一个参数单位。
起止点重合时使用最后一个色标的颜色。渐变参数限制在 `0..1`，范围外延续端点颜色。

#### 转换适配

类型与校验器支持上述字段。导入器、导出器完成相应映射后，才能保留这些视觉行为；当前转换实现尚未适配。

## 时间与动画

### 帧与播放区间

| 字段 | 解释 |
| --- | --- |
| `composition.inPoint`、`outPoint` | 合成的起止帧，时长为 `(outPoint - inPoint) / frameRate` 秒 |
| `layer.time.inFrame`、`outFrame` | 图层的基础活动区间 `[inFrame, outFrame)` |
| `keyframe.frame` | 所属合成的绝对帧号，允许小数 |
| `precomp.time.sourceStartFrame` | 实例激活时采样的源帧，默认取源合成的 `inPoint` |
| `precomp.time.stretch` | 正数播放时长倍率，默认 `1`，`2` 表示半速 |

例如，父合成 30 fps，源合成 24 fps。实例从源帧 10 开始半速播放，父合成经过 30 帧（1 秒）后，源帧为 `10 + 24 / 2 = 22`。

合成必须指定 `endBehavior`，图层默认取 `destroy`。预合成实例可用 `content.endBehavior` 覆盖源合成的结束行为。

- `destroy` 停止参与合成，`loop` 回到起始帧重播。
- `freeze` 保持结束前的状态，`continue` 继续推进本地时间。

### 坐标与关键帧

场景采用右手等比例像素三维空间：原点在左上角，X 向右、Y 向下、Z 指向屏幕深处（远离观众），三轴均以像素为单位。
局部齐次列向量按 `local = T(position) * Rx(rotation.x) * Ry(rotation.y) * Rz(rotation.z) * S(scale) * T(-anchor)` 合成。
合成可通过 `perspective`（`distance`、`vanishingPoint`、`near`、`orthographic`）配置投影；省略时默认以画布中心为灭点、
按 60° 水平视场角取像素焦距 `distance`、近裁剪面 `near = distance / 80`（可通过 `@galacean/animation-ir/adapter` 的
`resolveIRPerspective` 与 `projectIRPoint` 求解），对 `z >= -distance + near` 按 `distance / (distance + z)` 透视缩放，穿越近平面的多边形在投影前执行 Sutherland–Hodgman 裁剪。

| 变换属性 | 单位 | 默认值 |
| --- | --- | --- |
| `position`、`anchor` | 像素（`[x, y, z]`） | `[0, 0, 0]` |
| `scale` | 倍率 | `[1, 1, 1]` |
| `rotation.x/y/z` | 度（`Rx * Ry * Rz`），遵循右手定则，正 Z 旋转在屏幕上呈顺时针 | 各轴 `0` |
| `opacity` | `0..1` | `1` |

`anchor` 取静态值。其余变换支持 `static` 和 `keyframed`，关键帧按 `frame` 严格递增；首尾关键帧之外恒取边界值，
连续段覆盖左闭右开 `[A.frame, B.frame)`（`freeze` 采样区间末端的左极限）。

- **线性插值**是默认行为。起始关键帧设置 `hold: true` 时，在该片段保持起始值。
- **贝塞尔缓动**使用起点的 `outTangent` 和终点的 `inTangent`（单侧省略时补 `{ x: 0, y: 0 }` 或 `{ x: 1, y: 1 }`）。
- **位置路径**使用 `spatialOut` 和 `spatialIn`（相对端点的像素偏移），按归一化弧长重参数化采样，时间超调时沿端点单位切线线性外推。

## 粒子

粒子图层与普通图层共享同一右手等比例像素三维空间：空间量（`startSize`、发射器 `shape` 尺寸与 `offset`、爆发 `offset`、`startSpeed`、`linear`、`orbital.center`/`radial`、`gravity`、拖尾最小间距与宽度）统一使用像素（`px`、`px/s`、`px/s²`），`rateOverDistance` 使用 `particles/px`，时长量（`duration`、`startLifetime`、`startDelay`、`trails.lifetime`）统一使用所属合成的帧数。

```ts
import type { IRParticleContent } from '@galacean/animation-ir';

const particles: IRParticleContent = {
  maxParticles: 100,
  duration: 60,
  looping: true,
  startLifetime: { type: 'randomBetweenConstants', min: 7.5, max: 15 },
  startSpeed: { type: 'constant', value: 180 },
  startSize: { type: 'constant', value: 16 },
  startRotation: { type: 'randomBetweenConstants', min: 0, max: 360 },
  startColor: { type: 'randomBetweenColors', min: [1, 0.8, 0.2, 1], max: [1, 0.3, 0.1, 1] },
  randomSeed: 42,
  emission: {
    rateOverTime: { type: 'constant', value: 12 },
    bursts: [{ frameOffset: 5, count: 8, cycleCount: 2, repeatIntervalFrames: 15, probability: 1, offset: [0, -8, 0] }],
  },
  shape: { type: 'cone', angle: 25, radius: 32, arc: 360, alignToDirection: true, spread: 10 },
  renderer: { assetId: 'spark', renderMode: 'billboard', blendMode: 'add' },
  velocityOverLifetime: {
    gravity: [0, 600, 0],
    gravityModifier: { type: 'curve', keyframes: [{ progress: 0, value: 0 }, { progress: 1, value: 1 }] },
  },
};
```

| 模块 / 字段 | 规范契约 |
| --- | --- |
| 系统与出生选项 | `maxParticles`、`duration`、`looping`、`startDelay`、`startLifetime`、`startSpeed`、`startSize`（标量或 `{ x, y, z? }`）、`startRotation`（标量 Z 简写或 `{ x?, y?, z? }`）、`startColor`、`randomSeed` |
| `emission` | `rateOverTime`（每秒粒子数）、可选 `rateOverDistance`（每像素位移粒子数）与 `bursts`（支持 `probability` 与像素三维 `offset`） |
| `shape` | `point`、`line`、`circle`、`rectangle`、`sphere`、`hemisphere`、`cone`、`torus`、`points`（共享 `offset`、`rotation`、`arcMode`、`alignToDirection`、`upDirection`、`spread`，有界几何统一用 `0..1` `thickness` 控制体/壳分布；`0..360` `arc` 在局部 XY 平面从 `+X` 向 `-Y` 逆时针扫掠） |
| `renderer` | 可选 `assetId`（省略时渲染为纯白 `[1, 1, 1, 1]` 方形面片）、`sourceRect`、`renderMode`、`blendMode`、`pivot`、`side` |
| 生命周期与拖尾 | `velocityOverLifetime`（`linear`、`orbital` + `radial`、`speedModifier`、`gravity` + `gravityModifier`）、`sizeOverLifetime`、`rotationOverLifetime`（`deg/s` 角速度）、`colorOverLifetime`、`textureSheetAnimation`、`trails` |

出生阶段曲线以发射器周期归一化 `progress`（`0..1`）为横轴；`*OverLifetime` 曲线以粒子个体归一化寿命（`0..1`）为横轴。

**迁移按秒保存的粒子寿命**

- 有源 GE 或 DSL 时，重新导入即可。如有配对的 DSL 保真数据，一并重新生成。
- 直接迁移 IR 时，按所属合成帧率调用 `mapIRParticleScalarValues(lifetime, seconds => seconds * frameRate)`。它换算常量、区间端点、曲线关键帧和控制点的值，保留 `progress`。

## 资源

图片图层、形状纹理以及粒子的渲染器、拖尾和 `points` 发射形状通过 `assetId` 共享图片，文字图层通过 `fontAssetId` 选择字体。

| `source.kind` | 数据 | 适用资源 |
| --- | --- | --- |
| `url` | 绝对 URL | 图片、字体 |
| `embedded` | `mimeType` 和标准 Base64 `data`，数据不含 Data URL 前缀 | 图片、字体 |
| `system` | 由消费环境按字体的 `family`、`style`、`weight` 查找 | 字体 |

导入器用源文档的 URL 解析相对路径。`createIRResourceSource` 也能把 Data URL 转为 `embedded`，导出时用 `getIRResourceSourceUrl` 还原为 URL 或 Data URL。

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const url = resolveIRResourceUrl('./icon.png', 'https://example.com/scenes/intro.json');
const source = createIRResourceSource(url);
// { kind: 'url', url: 'https://example.com/scenes/icon.png' }
```

## 运行时校验

- 编辑器或批量导入工具用 `validateIRScene(input)` 收集问题。返回值是 `{ valid, errors, warnings }`，`errors` 为空时场景有效。
- 从 JSON 读取场景时，用 `assertIRScene(input)` 将 `unknown` 收窄为 `IRScene`。断言失败时，`IRValidationError.issues` 包含所有阻断错误。

例如，将前面示例的入口改为一个不存在的合成 ID，诊断会指出具体字段。

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene({ ...scene, entryCompositionId: 'intro' });
// result.valid          → false
// result.errors[0].code → 'IR_SCENE_ENTRY_COMPOSITION_MISSING'
// result.errors[0].path → 'entryCompositionId'
```

校验覆盖字段取值、ID 唯一性、资源引用，以及父图层、轨道遮罩和预合成的循环引用。不可达合成和系统字体依赖会产生警告。资源加载和渲染由消费方负责。

## Adapter 契约

- **导入**时将源格式的时间、坐标和资源引用映射到 IR。导出时按目标格式换算单位。
- **保真回写**所需的格式专有数据与 `IRScene` 配对保存，由对应转换包读取。
- **转换诊断**使用 `ConversionDiagnostic`。`action` 取 `normalized`、`approximated`、`dropped` 或 `unsupported`，`path` 指向受影响的数据。

## 贡献

包测试命令是 `pnpm --filter @galacean/animation-ir test`。提交要求见[贡献指南](../../CONTRIBUTING.md)。

## 许可证

[MIT](./LICENSE) © 2019-present Ant Group Co., Ltd.
