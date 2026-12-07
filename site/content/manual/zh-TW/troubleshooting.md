# 常見問題與排查

按現象查找原因。遇到問題時先讀診斷：它們是轉換器對“哪裡被改了、為什麼”的第一手說明。

## 診斷速查

| 來源 | 位置 | 要看什麼 |
| --- | --- | --- |
| `lottie-ir`、`ge-ir`、`dsl-ir` | `diagnostics[]` | `severity`、`action`（`normalized` / `approximated` / `dropped` / `unsupported`）、`path` |
| `svg2ir` | `warnings[]` | 被降級或丟棄的 SVG 特性 |
| `shader2ge` | `diagnostics[]` | `code` 與 `severity`；**error 必須先處理** |
| `figma2ge` | `issues[]` | warning 與 error，另有 `debugMap` 用於定位節點 |
| `html2figma` | `diagnostics`、`validation` | 資源缺失；檔案結構驗證 |
| `animation-ir` | `validateIRScene` 的 `errors` / `warnings` | 穩定 `code`、`path`、`layerId` |
| `dsl-ir` | `validateDSL` 的 `errors` / `warnings` | `code`、`path`、`layerId` |

## 轉換失敗（拋出異常）

| 現象 | 可能原因 | 處理 |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`、`ZIP_PARSE_FAILED`、`ZIP_JSON_NOT_FOUND`、`IR_VALIDATION_FAILED`、`CONVERT_PIPELINE_FAILED` | 按 `error.code` 區分，並讀取 `details`；ZIP 需包含 Lottie JSON |
| DSL → IR 拋出異常 | DSL 無效、保真資料不匹配 | 先 `validateDSL`；確認 `preservedData` 來自同一場景 |
| IR → GE 拋出異常（粒子） | 缺少可信的 GE 保真資料 | 傳回配對的 `preservedData`，或通過 `sources` 提供原始來源導入結果與實例 ID 映射 |
| `particleSources` 放置拋出異常 | 目標幾何或來源綁定不合法 | 使用根級粒子葉節點、靜態放置、XY 等比縮放，並綁定單個系統或完整耦合來源組 |
| GE → IR 拋出異常 | 入口合成缺失、必要資料非法 | 檢查 JSONScene 的 `compositions` |
| `.fig` 解碼失敗 | 不是 Figma ZIP，或壓縮資料損壞 | 確認含 `canvas.fig`；用 `make verify-fig` 檢查 |

## 轉換成功但結果不對

| 現象 | 原因 | 處理 |
| --- | --- | --- |
| IR/GE 結果中圖片或字型不顯示 | 相對路徑未解析；IR/GE 轉換不讀取資源 | 傳絕對 `resourceBaseUrl`，或使用 ZIP / Data URL，並安排執行階段資源載入 |
| 字型與設計稿不同 | 系統字型依賴執行環境 | 提供字型資源；驗證會給出 `IR_ASSET_FONT_SYSTEM_PORTABILITY` 警告 |
| 效果缺失或變形 | 出現 `dropped` / `approximated` / `unsupported` 診斷 | 按 `path` 定位，在設計端改寫，或接受近似 |
| GE 往返後部分屬性丟失 | 沒有傳回 GE 保真資料，或 IR 編輯後沒協調 sidecar | 傳 `preservedData`；IR 被改過則先 `updateGEToIRPreservedData` |
| DSL 編輯未生效 | 屬於保真寫回不支援的編輯（新增圖層、改型別） | 看 `onWarning`；在 IR 一側處理 |
| 圖層順序不對 | 把陣列順序當遮擋順序 | IR 以陣列為 painter order；DSL 用初始 `position.z` |
| 時間不對 | 混淆秒與影格 | IR 用影格（每個合成獨立影格率），DSL 與 GE 用秒 |
| 動畫比預期長或短 | 合成與圖層的 `endBehavior` 不同 | 明確設定 `loop` / `freeze` / `destroy` |
| 驗證通過仍渲染不同 | 結構合法不等於像素一致 | 在目標播放器中檢查字型、資源和版本 |
| Node 導出的 SVG 靜態形狀缺失 | 圖形烘焙需要瀏覽器 SVG 與 Canvas 支援 | 在瀏覽器導出，檢查烘焙警告與 `rasterScale` 工作尺寸上限 |
| Lottie 文字不可編輯 | 支援的內嵌字形被轉成形狀 | 需要可編輯文字時保留字型文字來源，並檢查字形回退診斷 |

## Shader

| 現象 | 處理 |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | 改用 GLSL ES 1.0：`varying`、`gl_FragColor`、`texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | 提供 `main()` 並寫入 `gl_FragColor`，或提供 `mainImage` |
| 播放時 shader 編譯報告錯誤 | 轉換器不做完整 GLSL 編譯；在目標設備上排查語法與精度 |
| 外部賦值無效 | 檢查 `UNIFORM_OVERRIDE_*` 診斷；`vec2`/`vec3` 改用 `vec4` |
| 紋理變白 | `TEXTURE_FALLBACK_USED`：檢查 URL、跨域和輸入形態 |

## HTML → Figma

| 現象 | 處理 |
| --- | --- |
| Node 端提取失敗 | 確認已安裝 Playwright Chromium，並檢查 `timeoutMs`、`maxInputBytes` |
| 資源缺失 | 查看 `RESOURCE_NOT_FOUND`；用 ZIP / VirtualProject 帶上本機資源 |
| 瀏覽器 `.fig` 導出提示缺字 | 提供匹配的 `fonts` 位元組或授權 Local Font Access，瀏覽器預設檢查字形覆蓋 |
| 兩端文字度量不同 | 兩端都支援字形路徑；匹配家族、字重、樣式、字型位元組與整形，並檢查驗證警告 |
| 文字變成圖片 | 查看 `TEXT_RASTERIZED`，彩色 emoji 和主動啟用的合成字型樣式會失去文字可編輯性 |
| 導入後版面配置變化 | `.fig` 預設使用 `snapshot`，需要推斷流式版面配置時才啟用 `auto-layout` |
| 動畫沒有出現 | 本包只做頁面快照，不還原動畫與交互 |

## 環境與構建

| 現象 | 處理 |
| --- | --- |
| 安裝被拒絕 | 倉庫強制 pnpm；Node 需 24 以上，pnpm 需 10 以上 |
| 工作台無法列出 GE/DSL/Lottie 素材 | 在對應 `web-packages/tests/fixtures/<format>/urls.txt` 填寫 HTTP(S) JSON URL，檢查 CORS 和清單錯誤 |
| 瀏覽器中引入了 Node 專屬 API | 使用各套件的 browser 子入口，不要引入 Playwright 鏈路 |

仍無法定位時：保存最小輸入、診斷輸出和包版本，在工作台復現，再[提交 issue](https://github.com/galacean/design-bridge/issues)。
也可以回顧[執行環境與限制](../runtime-and-limits/)。
