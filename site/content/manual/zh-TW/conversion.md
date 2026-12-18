# 轉換鏈路

Design Bridge 包含八個獨立套件，覆蓋動畫模型、設計檔案與 Shader 接入。按輸入和目標選擇鏈路，
不必把所有素材都先轉成 Animation IR。

## 能力總覽

| 包 | 轉換方向 | 主要用途 |
| --- | --- | --- |
| `@galacean/animation-ir` | 來源無關的二維動畫模型 | 型別、關鍵影格與模型驗證，是 IR 的唯一真源 |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | 匯入與匯出支援的 Lottie 圖層與動畫 |
| `@galacean/svg2ir` | SVG → IR / GE / 靜態分層 | 向量接入、場景輸出與圖文分層 |
| `@galacean/ge-ir` | GE ↔ IR | 解析與生成 Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | 可編輯表達、驗證與保真重組 |
| `@galacean/html2figma` | HTML / CSS → Figma | 生成 Figma Scene、剪貼簿和 `.fig` 檔案 |
| `@galacean/figma2ge` | Figma `.fig` → GE | 解碼設計檔案並生成 GE 場景；開發中 |
| `@galacean/shader2ge` | GLSL fragment shader → GE | 封裝全螢幕材質、紋理與時間軸 |

箭頭表示已提供的轉換方向，不承諾所有特性無損。診斷、保真資料和目標執行環境共同決定實際結果。

## 輸入到 IR

Lottie 使用 [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/)，SVG 使用 [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)，GE 使用 [convertGEToIR](../../api/ge-ir/current/convertGEToIR/)。各自結果中的診斷描述被歸一化、丟棄或不支援的語義。

## GE、IR 與 DSL 的雙向編輯

`GE ↔ IR ↔ DSL` 的每一段都有獨立 API：

- GE → IR：[convertGEToIR](../../api/ge-ir/current/convertGEToIR/)。
- IR → GE：[convertIRToGE](../../api/ge-ir/current/convertIRToGE/)。
- IR → DSL：[convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/)。
- DSL → IR：[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/)。

GE 與 DSL 轉換器互不依賴，由應用通過 IR 顯式組合。編輯時，DSL 與 `IRToDSLPreservedData`
成對保存；GE 專有語義由 `GEToIRPreservedData` 管理。雙向轉換不等同於任意編輯後都完全還原。

在新合成中放置既有粒子系統時，`convertDSLToIR` 接收 `particleSources` 並返回 `sourceInstances`；
將對應的原始 GE 導入結果與 ID 映射通過 `sources` 交給 `convertIRToGE`。
放置要求和完整範例見 [DSL 編輯指南](../dsl-editing/)。

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

GE 的輸出是 JSONScene，可交給相容的 Galacean Effects 播放器。完整編輯流程見[保真編輯](../fidelity-editing/)。

[KiwiBeat 禮盒範例](../kiwi-beat/)示範如何將同一份 DSL 匯出為 Lottie 和 GE。

## HTML / CSS 到 Figma

從網頁恢復設計資料時，使用 `@galacean/html2figma`，無需經過 Animation IR。
它提取渲染後的版面配置、文字、圖像和支援的樣式，輸出 Figma Scene、剪貼簿內容或 `.fig` 檔案。

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

檢查 `result.validation` 後再使用 `result.bytes`。根入口面向 Node.js，依賴 Playwright Chromium；
瀏覽器從 `@galacean/html2figma/browser` 提取，通過 `/browser/file` 或 `/browser/clipboard` 生成目標資料。
HTML 字串、Document 和帶資源的虛擬專案／ZIP 具有不同入口，詳見
[html2figma API](../../api/?package=html2figma)。

`.fig` 導出預設使用快照版面配置。瀏覽器導出支援編碼字形路徑，並預設要求可見文字的字形完整；
應提供字型位元組或 Local Font Access 權限。兩端預設值、字型配置和剪貼簿流程見[設計檔案與網頁接入](../design-to-ge/)。

這是頁面快照，不會把 JavaScript 交互、CSS 動畫時間軸或應用程式邏輯變成 Figma 行為。
文字可編輯，但字型、資源與 CSS 支援範圍會影響結果。輸入腳本、網絡與檔案訪問權限由呼叫方控制；
禁用腳本或離線網絡並不等於對本機檔案的完整隔離。

## Figma 設計檔案到 GE

將 `.fig` 接入動畫執行階段，使用獨立的 `@galacean/figma2ge`：

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` 是呼叫方提供的 `.fig` 檔案位元組。檢查 `result.issues`，再把 `result.scene` 交給相容播放器。
該套件仍在開發中，部分版面配置、效果、文字和組件會近似或省略，不包含 Figma URL / API 拉取。
它使用套件內的 Figma IR，不是 Animation IR。

`HTML / CSS → Figma → GE` 需要應用顯式串聯兩個套件；不是一鍵、無損的網站到執行階段轉換。
詳見 [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md)。

## GLSL Shader 到 GE

已有程序化視覺效果時，使用 `@galacean/shader2ge` 直接生成 GE JSONScene，無需先轉 IR。
它接受 GE 風格的 `main()` 和 `mainImage` 片段著色器，生成全螢幕 Quad、Shader、材質與時間軸。

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

使用 `result.scene` 前檢查 `result.diagnostics`。轉換不需要播放器；實際播放需要相容的 GE Runtime
與 WebGL 1.0。支援的圖片紋理與部分 uniform 可配置，未支援的值可能產生警告或回退。

該轉換面向固定全螢幕幾何上的單遍 fragment shader，不支援 GLSL ES 3.0、自訂頂點著色器、
回饋緩衝或多遍渲染編排，也不替代 GPU 編譯和執行階段驗證。
詳見 [shader2ge API](../../api/?package=shader2ge)。

## 組合與驗證

先選擇輸入和目標，再按需安裝對應包。保留轉換診斷與配對 sidecar，檢查目標平台的字型、資源與
執行環境；結構驗證通過不代表像素級一致。完整執行邊界見[執行環境與限制](../runtime-and-limits/)。
