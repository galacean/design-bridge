# 最佳實踐

本頁按場景給出推薦做法，範例為靜態程式碼，不在頁面中即時執行。想看即時結果，見[在本機工作台體驗](../playground/)。

## 場景一：Lottie 素材上線到 GE

1. 轉換後立即用 `validateIRScene` 驗證，再生成 GE。
2. 遍歷 `diagnostics`，把 `dropped`、`unsupported` 項記錄到構建日誌；`approximated` 項交給設計抽檢。
3. 相對資源路徑統一通過 `resourceBaseUrl`（絕對地址）解析；`extractLottieFromZip` 將受支援的套件內資源轉為 Data URL，
   ZIP 中缺少的外部資源仍需在執行階段可訪問。
4. 用工作台的影格對比頁面驗證代表性影格，再批量回歸。

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie-ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## 場景二：對已有 GE 做可控編輯（含 AI 編輯）

鏈路為 `GE → IR → DSL → 編輯 → IR → GE`。關鍵是保存兩份配對資料，並讓 DSL 變更保持最小。

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // 由使用者或模型修改

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData`（GE sidecar）與 `editable.preservedData`（DSL sidecar）必須和生成它們的場景一起儲存，
  不要跨場景復用。
- DSL 寫回得到新 IR 後，必須先 `updateGEToIRPreservedData` 協調 GE sidecar，再導出 GE。
- 模型輸出先 `validateDSL`，通過後再轉換；驗證失敗時把問題列表回傳給模型修正，而不是靜默回退。
- 只修改需要變化的欄位，未改動圖層交由 sidecar 還原，可以最大程度保留 GE 原有語義。
- `convertDSLToIR` 的 `onChange` / `onWarning` 回調可用於審計本次編輯實際落地了什麼。
- GE 與 DSL 兩個套件互不依賴，由應用程式層串聯；兩份 sidecar 分欄位保存，只交給各自所屬的適配器。

## 場景三：SVG 向量動畫與圖文分層

- 需要播放：`convertSVGToGE` 輸出 GE；檢查 `warnings` 後交給播放器。
- 需要繼續編輯：`convertSVGToIR`，再走 DSL 編輯鏈路。
- 需要拆圖層交付：`convertSVGToLayers`，圖片資源用 `loadImage` 統一讀取並處理鑒權、緩存。
- 瀏覽器靜態導出可把受支援圖形烘焙為 PNG；保留陣列順序，檢查烘焙警告，並用 `rasterScale` 選擇輸出解析度。
  Node 不提供這條瀏覽器柵格化鏈路。
- 動態 SVG 的時長來自 SMIL 激活區間；靜態 SVG 明確傳入 `durationSeconds`，不要依賴預設值。
- 字型在 GE 場景中需要由執行階段可用，通過 `fonts` 選項注入。

## 場景四：網頁還原為 Figma

- 固定 `viewport`，關閉不需要的腳本，把資源放入 ZIP 或虛擬專案；Node 提取還支援 `networkPolicy: 'offline'`，
  瀏覽器 API 沒有對應的離線開關。
- 瀏覽器導出時提供字型位元組，或獲取 Local Font Access 權限；瀏覽器 `.fig` 生成預設拒絕可見文字缺少字形。
  保留測量位置時使用快照版面配置，有意需要可重排版面配置時再啟用 Auto Layout。
- 生成檔案後檢查 `result.validation`，再寫入 `result.bytes`。
- 頁面中的交互與 CSS 動畫不會被還原；把它當作設計稿快照使用。
- 在 Node.js 使用根入口；瀏覽器使用 `@galacean/html2figma/browser`，不要在瀏覽器引入 Playwright 鏈路。

## 場景五：Figma 設計到 GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

該套件仍在開發中。每次升級後用同一批代表性 `.fig` 回歸，重點關注版面配置、文字和效果的近似項；
需要網頁到執行階段的完整鏈路時，由應用顯式串聯 `html2figma` 與 `figma2ge`，不要期待一步無損。

## 場景六：Shader 作為程序化背景

- 保持單遍 fragment shader，使用 WebGL 1.0 語法；先在目標 GE Runtime 中編譯確認。
- 用 `uniformOverrides` 暴露可調參數，用 `channelTextures` 綁定圖片紋理，`result.uniforms` 可用於生成參數面板。
- 明確 `duration`、`previewSize` 與 `endBehavior`，不要依賴預設的 5 秒和 512×512。

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## 通用工程習慣

| 習慣 | 原因 |
| --- | --- |
| 始終讀取診斷、警告或 issues | 轉換成功不代表語義無損 |
| 分開保存編輯基線 | GE/IR/DSL 適配器保留輸入，Node HTML 導出會更新傳入場景節點的字型來源 |
| 保存 sidecar 與對應產物 | 保真資料與場景一一對應 |
| 用小而穩定的範例做回歸 | 批量回歸才能發現升級帶來的差異 |
| 只從套件的公開入口導入 | 內部路徑不屬於穩定契約 |
| 在目標播放器中驗證像素 | 驗證通過不代表渲染一致 |

深入各場景：[DSL 編輯指南](../dsl-editing/)、[Shader 到 GE 指南](../shader-to-ge/)、[設計檔案與網頁接入](../design-to-ge/)。

接下來：[常見問題與排查](../troubleshooting/)，然後是[在本機工作台體驗](../playground/)。
