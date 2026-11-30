# 設計檔案與網頁接入

本章覆蓋兩個獨立於 Animation IR 的方向：HTML/CSS → Figma（`@galacean/html2figma`），以及 Figma `.fig` → GE（`@galacean/figma2ge`）。
兩者都需要你顯式串聯，不是一鍵無損鏈路。

## HTML / CSS → Figma

### 選擇入口

| 執行環境 | 導入路徑 | 說明 |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` 或 `/node` | 基於 Playwright Chromium，可讀本機檔案 |
| 瀏覽器 | `@galacean/html2figma/browser` | 基於 iframe 和 `Document`，不依賴 Node.js |
| 瀏覽器 ZIP | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| 瀏覽器輸出 | `@galacean/html2figma/browser/clipboard`、`/browser/file` | 剪貼簿、`.fig` 下載 |

### Node.js：HTML 檔案 → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

先在使用端專案中執行 `pnpm exec playwright install chromium`。`extractSceneDocument` 保留提取診斷，
`extractScene` 只返回場景根節點；兩者的第二個參數為 `true` 時接收 HTML 字串。
結構驗證失敗會使檔案生成拋出異常，成功後仍應檢查返回的警告。

### 瀏覽器：HTML 字串或 ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

這個純形狀範例不需要字型配置。通過檔案選擇器獲得的 ZIP `file` 可提供本機 CSS、圖片和字型：

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

缺失專案資源會在 `diagnostics` 中報告 `RESOURCE_NOT_FOUND`；繼續使用同一個 `createFigmaFileFromSceneDocuments`
導出 `projectDocument`。Node 根入口提供自己的 `extractSceneDocumentFromProject`。

### 版面配置、字型與剪貼簿

`.fig` 預設使用 `layoutMode: 'snapshot'`，保留測量的位置與尺寸；`layoutMode: 'auto-layout'` 會推斷可重排版面配置，
可能改變外觀。剪貼簿生成會推斷 Auto Layout。

瀏覽器支援編碼真實字形路徑。提供與頁面渲染 CSS 匹配的字型位元組，或在支援的 Chromium 瀏覽器中，
通過用戶授權和 HTTPS / localhost 使用 Local Font Access。`localFontAccess` 支援 `auto`（預設）、`disabled`、`required`。
已將字型讀取為 `fontBytes` 時：

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

文件應使用相同的字型家族、字重與樣式，並在提取前載入 CSS 字型。

| `.fig` 導出端 | 可見文字缺少字形時的預設行為 | 選項 |
| --- | --- | --- |
| Node.js | 警告，可能使用佔位字形 | `requireTextGlyphs: true` 拒絕缺字 |
| 瀏覽器 | 拒絕缺少必需字形 | `requireTextGlyphs: false` 允許可編輯文字回退 |

允許回退不保證在 Figma 中可見或版面配置一致。水平從左到右文字中的彩色 emoji 可捕獲為圖片；
提取時設定 `rasterizeSyntheticText: true` 也可將受支援的瀏覽器合成字型樣式捕獲為圖片，並報告 `TEXT_RASTERIZED`，
這些文字片段不再可編輯。

剪貼簿輸出先準備資料，再在按鈕點擊回調中寫入：

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` 是應用提供的按鈕，寫入仍受剪貼簿權限和安全上下文要求約束。
Node 的 `createCurrentFigmaClipboard` 非同步準備資料，實際剪貼簿寫入由宿主應用程式完成。

### 安全策略

HTML 提取會執行不可信或半可信內容：

| 策略 | 取值 | 含義 |
| --- | --- | --- |
| 瀏覽器 `scriptPolicy` | `disabled` / `sandboxed`（預設）/ `trusted` | 不執行 / 隔離 iframe 執行 / 以呼叫方權限執行 |
| Node `scriptPolicy` | `trusted`（預設）/ `disabled` | 是否執行輸入腳本 |
| Node `networkPolicy` | `allow`（預設）/ `offline` | 是否攔截 HTTP(S) 請求 |
| Node `maxInputBytes`、`timeoutMs` | 預設 10 MiB、30 秒 | 入口 HTML 大小與提取期限 |
| 瀏覽器 `timeoutMs`、`signal` | 預設 60 秒，可選 `AbortSignal` | 提取期限與取消；沒有 `maxInputBytes` 選項 |

Node 離線模式**不會**隔離本機檔案訪問，也不控制後續檔案/剪貼簿生成。
瀏覽器 `disabled` 只禁用腳本，不攔截圖片/字型請求，沙箱腳本也仍可能請求外部資源。
處理不可信頁面時，使用有操作系統級檔案/網絡限制與資源上限的隔離進程，不要把密鑰或內部服務地址放進頁面。

### 驗證與結果預期

- 生成時會驗證 ZIP 條目、節點引用、blob 索引、圖片哈希等；務必檢查 `validation`。
- 已有 `.fig` 可在倉庫根目錄用 `make verify-fig FILE="/absolute/path/design.fig"` 做結構檢查。
- 結果是**頁面快照**：受支援文字可編輯，但 JS 交互、CSS 動畫和應用程式邏輯不會還原；Flex/Grid、漸變、陰影、模糊與表格邊框只映射子集。
- 內聯 SVG、可讀取的 Canvas 像素和靜態影片 poster 可捕獲為圖片，不捕獲播放中的影片影格。
  `IMAGE_CAPTURE_MISSING`、`BACKGROUND_IMAGE_CAPTURE_MISSING` 可定位缺失像素。
- 瀏覽器和 Node 都支援字形生成，但字型解析、整形、回退與權限可能不同；複雜文字、混合字型、從右到左或竪排文字可能不匹配來源。
- Node 檔案導出會更新傳入場景節點的字型來源；需要保留不變基線時先複製場景。
- 結構有效不代表像素一致；發佈前建議在原生 Figma 中冒煙驗證。

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` 相容 ZIP 的 stored / deflate 條目，以及 `canvas.fig` 內的 deflate / zstd 資料，可在瀏覽器執行。
- `ConvertOptions` 支援 `compositionName`、`compositionDuration` 與 `includeInvisibleNodes`。
- `result.scene` 是精簡 GE JSONScene，`result.debugMap` 保存 Figma 節點到 GE 元素的映射，便於定位問題。
- `result.issues` 包含 warning 和 error，轉換器即使有 issue 也可能返回場景；issues 為空**不**代表完全保真。
- 不支援原型交互，也不能通過 Figma URL / API 讀取檔案；呼叫方需自行提供 `.fig` 位元組。
- 該套件仍在開發中：自動版面配置、效果、文字和組件會被近似或省略。公開測試前確認 `.fig` 素材的授權。

## 串聯：網頁 → Figma → GE

兩個套件沒有一鍵鏈路：先用 `html2figma` 得到 `.fig` 位元組，再按上一節的方式解碼並轉換。兩段各自有診斷與限制，
誤差會疊加，因此對關鍵頁面應分別檢查 `validation` 與 `issues`，並在 GE Runtime 中目測。串聯前請先用代表性頁面
確認 `.fig` 能被 `decodeFigFile` 讀取。

需要即時體驗時，使用工作台的 `/html2figma` 與 `/figma2ge` 頁面，見[在本機工作台體驗](../playground/)。
