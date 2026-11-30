# Shader 到 GE 指南

`@galacean/shader2ge` 把 GLSL 片段著色器封裝成可播放的 GE 場景：固定全螢幕 Quad、單遍渲染、帶時間軸。
本章覆蓋兩種輸入格式、uniform 與紋理、診斷處理和播放。

## 兩種輸入格式

### GE 原生：`main()`

固定的頂點著色器會輸出 `vUV`（0..1 的 UV）和 `vTime`（時間）。要使用它們，需宣告對應的 `varying`：

```glsl
precision highp float;
varying vec2 vUV;
varying float vTime;
uniform vec4 uResolution;

void main() {
  vec2 uv = vUV;
  uv.x *= uResolution.x / uResolution.y;
  gl_FragColor = vec4(uv, abs(sin(vTime)), 1.0);
}
```

`uResolution` 僅在宣告時才會賦值，值來自 `previewSize`，形如 `{ x: width, y: height, z: 1, w: 0 }`。
宣告的 `uniform float uTime` 會改寫為 `vTime` varying。通過 `previewSize` 設定尺寸；
解析度的外部賦值會被替換，並報告 `UNIFORM_OVERRIDE_IGNORED`。

### `mainImage`：ShaderToy 風格

`mainImage` 輸入自動獲得 `iTime`、`iResolution` 和實際用到的 `iChannel0`–`iChannel3`，轉換器會生成 `main()`：

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

兩種格式都必須使用 **WebGL 1.0 / GLSL ES 1.0** 寫法：`varying`、`gl_FragColor`、`texture2D()`；
`#version 300 es`、ES 3.0 片段輸入/輸出宣告和 `texture()` 不被支援；
`mainImage` 的 `in`/`out` 函數參數屬於合法的 ES 1.0 語法。

## 轉換選項

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(fragmentSource, {
  sceneName: 'Aurora',
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5, uTint: { r: 0.2, g: 0.6, b: 1, a: 1 } },
  channelTextures: { iChannel0: { url: 'https://cdn.example.com/noise.png' } },
});
```

| 選項 | 說明 | 預設 |
| --- | --- | --- |
| `sceneName` | 場景名稱 | `ShaderScene` |
| `duration` | 時長（秒） | 5 |
| `endBehavior` | 結束行為 | restart |
| `previewSize` | 預覽尺寸 `[width, height]` | `[512, 512]` |
| `uniformOverrides` | 外部賦值 | 無 |
| `channelTextures` | `iChannel*` 的圖片紋理 | 無 |

結果包含 `scene`（GE JSONScene）、`uniforms`（識別到的宣告，可用來生成參數面板）和 `diagnostics`。

## Uniform 映射

| GLSL 型別 | 外部值 | 說明 |
| --- | --- | --- |
| `float` | `number` | 寫入 `materials[].floats` |
| `int` | 有限整數 | 寫入 `ints` |
| `vec4` | `{x,y,z,w}` 或 `{r,g,b,a}` | 前者寫入向量，後者寫入顏色 |
| `sampler2D` | `{ url, ... }` | 生成圖片、紋理與材質引用 |
| `vec2` / `vec3` | — | 只識別宣告，會報 `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

需要傳入二、三維向量時，使用 `vec4` 並在著色器中用 `.xy` / `.xyz` 讀取。
同一通道同時設定了 `uniformOverrides` 和 `channelTextures` 時，以 `uniformOverrides` 為準。
紋理只接受圖片 URL；缺失或無效時回退為白色並報警告。

## 處理診斷

`ShaderDiagnostic` 含穩定的 `code`、`severity`（`warning` 或 `error`）、訊息和可選路徑。
轉換器會盡量返回場景而不是拋出異常，因此**播放前必須檢查 error**：

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

常見 code：`SHADER_MAIN_MISSING`、`SHADER_OUTPUT_MISSING`（入口缺失）、`SHADER_VERSION_UNSUPPORTED`（用了 ES 3.0）、
`UNIFORM_OVERRIDE_UNKNOWN`（賦值名對不上宣告）、`TEXTURE_FALLBACK_USED`（紋理回退）、`OPTION_*_INVALID`（選項被預設值替換）。

## 播放

轉換本身不需要播放器。播放使用 GE Player：

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// 離開頁面或替換場景時：player.dispose();
```

轉換器只檢查入口、uniform 和 JSONScene 引用，不做完整的 GLSL 編譯。語法錯誤和設備相關的 WebGL 限制只會在
真實執行階段暴露，所以要在目標設備上試播。

## 限制

- 單遍片段著色器，固定全螢幕幾何；不支援自訂頂點著色器、回饋緩衝或多遍渲染。
- 不支援影片、立方體或二進位紋理。
- uniform 陣列、矩陣不支援。

想在瀏覽器中調參並即時預覽，打開工作台的 `/shader2ge` 頁面，見[在本機工作台體驗](../playground/)。
