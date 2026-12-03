# 接入 Lottie 與 SVG

本章按“輸入 → IR → 驗證 → 輸出”的順序，演示最常用的兩類動畫輸入。讀完後你可以把 Lottie 或 SVG 轉成
Galacean Effects（GE）場景，並知道如何讀取診斷。

## Lottie → IR → GE

`@galacean/lottie-ir` 接受 Lottie JSON 物件或序列化字串。轉換是同步的，失敗時拋出 `LottieConverterError`。

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` 必須是絕對地址，用於解析 Lottie 中的相對圖片和字型路徑；轉換時不會下載外部資源。
- `diagnostics` 中每一項包含 `action`（`normalized`、`approximated`、`dropped`、`unsupported`）和 JSON 路徑，
  用來定位被近似或丟棄的特性。
- `convertIRToGE` 返回 `scene`（GE JSONScene）、`diagnostics` 和 `itemLayerIds`（GE 元素與 IR 圖層的映射）。

### 帶資源的 ZIP

素材通常以 ZIP 交付。先提取 JSON 和資源，再交給轉換器；ZIP 內資源會被轉為 Data URL。

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

帶內嵌 `chars` 的靜態填充點文字可轉成向量 Shape 圖層，保留字形輪廓，但失去文字可編輯性。
缺失或不支援的字形會回退為字型文字，並報告 `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`。
作者遮罩支援有序、閉合、靜態、全不透明的 add/subtract/intersect 路徑子集；不支援的條目會使整組遮罩丟棄，
並報告 `LOTTIE_UNSUPPORTED_MASK`。IR 可以保留 GE 無法導出的亮度遮罩，應同時讀取導入與 GE 導出的診斷。

## SVG → GE

`@galacean/svg2ir` 的 [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) 將 SVG 字串轉換為 GE 場景。

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` 是 GE JSONScene，`warnings` 列出被丟棄或降級的 SVG 特性。靜態 SVG 使用 `durationSeconds` 決定展示時長；
帶 SMIL 動畫的 SVG 以其激活區間為準。傳入 `splitSVG` 上下文可保留 SVG 專屬資料，並復用已解析的 IR，避免再次解析源檔案。

### 只要 IR

需要繼續用 IR 編輯時，呼叫 [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)，結果為
`{ ir, warnings }`。隨後可以用 `convertIRToGE` 或 `convertIRToDSL` 繼續。

### 靜態分層導出

設計與圖文拆分場景使用 `convertSVGToLayers`，返回 Promise：

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` 是畫布寬高，`data` 是圖片層與文字層列表。`loadImage` 返回原始位元組和 MIME 型別（不是 Base64），適合需要鑒權的圖片；省略時使用 `fetch`；內嵌 Data URL 無需讀取。
具體回調簽名見 [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/)。

- 按 `data` 陣列順序創建圖層，以保留 painter order。原生 SVG 文字保持可編輯，不識別圖片中的文字；圖層邊界使用畫布像素。
- 瀏覽器可把自包含靜態圖形烘焙成透明 PNG，覆蓋受支援的漸變、濾鏡、pattern、裁剪與遮罩。
  組級效果可能合併子圖形，原生文字與圖片仍獨立保留。
- 烘焙需要 SVG、Canvas 與圖片支援；Node 導出會報告無法烘焙的圖形。含原生文字/圖片的混合組、外部繪制資源等不一定能烘焙。
- `rasterScale` 預設為 `2`，只改變柵格解析度，不改變顯示尺寸；工作柵格上限為 1600 萬像素。
  烘焙後的向量幾何不可編輯，非 normal 混合模式會降級並警告。
- 靜態導出移除 SMIL 動畫元素，不採樣動畫影格；`strict: true` 拒絕不支援的特性與樣式降級，成功烘焙只給提示。

以上烘焙能力屬於靜態分層輸出，不代表 SVG → IR → GE 新增了濾鏡或 pattern 支援。

## 如何閱讀診斷

| 欄位 | 含義 | 建議 |
| --- | --- | --- |
| `info` + `normalized` | 來源語義被標準化 | 通常無需處理 |
| `warning` + `approximated` | 效果近似 | 在目標播放器中目測確認 |
| `warning` + `dropped` | 特性被丟棄 | 評估對視覺的影響，必要時改素材 |
| `warning` + `unsupported` | 來源特性不支援 | 在設計端改寫，或改走其他鏈路 |

診斷是格式差異的第一手證據。保存或上線前把診斷寫入日誌，並抽檢代表性影格。
繼續閱讀[轉換鏈路](../conversion/)瞭解其餘六個包，或閱讀[最佳實踐](../best-practices/)。
