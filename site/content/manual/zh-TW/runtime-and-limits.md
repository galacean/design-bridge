# 執行環境與限制

安裝轉換庫時，按其公開入口選擇對應執行環境。

## 瀏覽器與 Node.js

倉庫開發和文件說明的 Node.js 使用環境要求 Node.js 24+，倉庫使用 pnpm 10+。
瀏覽器應用程式應選擇相容的公開入口：

| 包 | 入口與執行環境 |
| --- | --- |
| `animation-ir` | ESM 根入口提供型別，`/validator`、`/adapter` 提供驗證與共享適配工具 |
| `ge-ir`、`dsl-ir`、`lottie2ir`、`shader2ge`、`figma2ge` | 公開根入口，提供 ESM 與 CommonJS 構建 |
| `svg2ir` | 根入口條件導出自動選擇 Node 的 `svgdom` 初始化或瀏覽器入口，沒有 `/node` 子路徑 |
| `html2figma` | 根入口和 `/node` 使用 Playwright Chromium；`/browser` 及其 `/zip`、`/file`、`/clipboard` 入口使用瀏覽器 API |

Node HTML 提取需安裝 Playwright Chromium；瀏覽器 HTML 提取使用 DOM 與 iframe，無需安裝 Playwright。
SVG 圖形烘焙還需要瀏覽器 SVG、Canvas 與圖片支援；Node 靜態分層可保留原生圖片與文字，並對無法烘焙的圖形報告警告。

## 資源與播放器

IR、GE、DSL、Lottie 與 SVG 的 IR/GE 轉換只解析或保留資源引用，不下載這些資源。
SVG 靜態分層會讀取並內嵌圖片；HTML 提取和導出可能讀取字型及其他資源。瀏覽器讀取按需滿足 CORS，
各鏈路應分別配置，不能假定所有轉換都離線執行。

GE 播放器需要 WebGL 和場景使用的插件；`figma2ge` 當前要求匹配的 `@galacean/effects@2.11.0-alpha.1` peer。
Shader 播放面向 WebGL 1.0，轉換階段不做 GPU 編譯。替換場景或離開頁面時銷毀播放器；字型、資源可用性與渲染器版本都會影響像素。

## 支援範圍

驗證檢查資料契約，不證明像素一致或資源安全；還應讀取轉換診斷：

- Lottie 的效果、表達式、3D 特性和不受支援的遮罩棧會被省略或近似；內嵌字形可能轉成形狀，不再是可編輯文字。
- GE Runtime 圖、粒子渲染資料與其他 GE 專有欄位依賴配對的 GE 保真資料和執行階段插件。
- SVG 的 IR/GE 與靜態分層能力不同；烘焙後的靜態圖形不再保留向量可編輯性或動畫。
- HTML 轉換捕獲渲染快照；`.fig` 預設使用快照版面配置，可選推斷 Auto Layout。
- Figma 接入仍在開發中；`.fig` 輸出應在原生 Figma 中檢查，GE 輸出應在目標播放器中檢查。

限制不可信輸入的位元組數、解壓體積、尺寸與處理時間。HTML 腳本隔離不等同於網絡或本機檔案沙箱，
詳見[設計檔案與網頁接入](../design-to-ge/)。

## 文件版本

核對 API 參考中選中的包與版本是否匹配應用實際安裝的版本。`current` 指向該套件當前選定的快照，各套件發佈版本相互獨立。
缺少注釋翻譯時可能回退到源語言，未注釋的符號仍可能展示簽名。入口與能力限制以對應套件 README 為準。

遇到問題見[常見問題與排查](../troubleshooting/)。返回[快速開始](../getting-started/)，或瀏覽 [API](../../api/)。
