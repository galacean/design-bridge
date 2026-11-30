# 在本機工作台體驗

站點只提供文件和靜態程式碼範例。要即時執行轉換、調參並看到渲染結果，請使用原始碼倉庫中的
`web-packages` 工作台。它是 Vite + React 本機除錯應用，不作為 npm 庫發佈。

## 啟動

需要 Node.js 24+ 和 pnpm 10+。

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

打開 `http://localhost:8080`。工作台沒有生產構建命令，只通過開發服務使用。

使用 Node/Playwright HTML 提取鏈路時，另行安裝一次 Chromium：

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## 按目標選擇頁面

| 我想… | 打開 | 說明 |
| --- | --- | --- |
| 把 Lottie 轉成 GE 並預覽、導出影片 | `/lottie2ge` | 第一個推薦體驗的頁面 |
| 編輯 DSL 並預覽 GE | `/dsl2ge` | 在線預覽與 JSON 導出 |
| 除錯 GLSL Shader | `/shader2ge` | 編輯、調參、GE 預覽 |
| 把網頁轉成 Figma 資料 | `/html2figma` | ZIP / HTML → Figma Scene、剪貼簿與 `.fig` |
| 導入 `.fig` 檔案 | `/figma2ge` | 解碼、轉換與場景預覽 |
| 編輯 GE 的 DSL 或 IR | `/ge2dsl-bundle`、`/ir-editing` | 拆分、編輯、保真重組 |
| 驗證往返是否保真 | `/ge2ir`、`/ge2dsl` | GE 往返對比 |
| 對比渲染差異 | `/frame-test` | Lottie 與 GE 逐影格對比 |
| 對比 SVG 渲染 | `/svg-frame-test` | SVG 與 GE 對比、預覽及導出 |
| 批量影格回歸 | `/auto-frame-test`、`/ge-auto-frame-test`、`/svg-auto-frame-test` | Lottie、GE 往返或 SVG |
| 驗證 DSL | `/dsl-validator` | 格式與語義檢查 |

## 建議的學習順序

1. `/lottie2ge`：載入一個 Lottie，觀察轉換結果和診斷，與手冊[接入 Lottie 與 SVG](../import-animation/)對照。
2. `/ir-editing` 或 `/ge2dsl-bundle`：體驗 GE 拆分成可編輯資料再重組，理解[保真編輯](../fidelity-editing/)。
3. `/frame-test`：對同一素材比較源格式與 GE 輸出，學會判斷近似與丟棄。
4. `/shader2ge`、`/html2figma`、`/figma2ge`：按需體驗其餘鏈路。

## 本機輸入與輸出

本節路徑均相對於 `web-packages/`。GE、DSL 與 Lottie 選擇器從清單讀取 HTTP(S) JSON URL，不掃描本機輸入目錄：

| 路徑 | 用途 |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie 轉換、影格對比與批量回歸 |
| `tests/fixtures/ge/urls.txt` | GE 往返、DSL / IR 編輯 |
| `tests/fixtures/dsl/urls.txt` | DSL 轉 GE 與格式驗證 |
| `tmp/dsl-input` | GE → DSL 批處理輸出，不會加入 DSL 選擇器 |
| `tmp/output` | 轉換後保存的場景與圖片 |
| `tmp/html-input` | HTML/ZIP 臨時上傳，由 API 清理 |

每行填寫一個 URL，忽略空行與重複項。空清單不選擇輸入，清單缺失或 URL 非法會報告錯誤。
瀏覽器讀取需滿足 CORS；支援的一次性本機導入可使用檔案選擇器。
SVG 對比使用 `tmp/svg_input`、`tmp/svg_dynamic_tests/` 下的本機範例，`tmp/` 輸出由 Git 忽略。

上方安裝命令為 Node HTML 提取準備 Chromium；影格回歸 CLI 使用本機 Chrome、Chromium 或 Edge，
自動發現失敗時設定 `CHROME_EXECUTABLE`。工作台和本機檔案 API 應只在開發機器使用。

## 除錯自己的轉換

- 修改 `packages/*/src` 後，開發服務會使用 workspace 原始碼，無需先構建。
- 在頁面中復現問題，再把最小輸入保存為對應套件的測試 fixture。
- 執行單個套件的測試：`pnpm --filter @galacean/lottie2ir test`。
- 工作台的詳細頁面、批處理接口和目錄約定見倉庫中的
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md)。

遇到差異時，先看[執行環境與限制](../runtime-and-limits/)，再到 [API 參考](../../api/)核對契約。
