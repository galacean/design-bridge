# 用 KiwiBeat 製作動畫

[KiwiBeat](https://galacean.github.io/kiwi-beat) 是一款 AI 動畫代理程式，能根據文字、圖片或獨立圖層產生可編輯的 DSL。它使用 Design Bridge 驗證 DSL，再透過
Animation IR 匯出 Lottie JSON 和 Galacean Effects（GE）場景。

## 製作四秒鐘的禮盒彈窗動畫

禮盒落地時輕輕回彈，彩紙從後方飄落，星光在前方閃爍，最後按鈕彈出。依照 [KiwiBeat 儲存庫](https://github.com/galacean/kiwi-beat) 的說明安裝工具，執行
[粒子範例](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md)中的 `celebration-gift`。

範例使用 `prepare` 讀取四個圖片圖層，再以 `make_raw.py` 代替模型產生初稿，無須模型金鑰。`check` 驗證後會寫入 `final.json`。若改用 `generate`，產生的 `dsl.json`
也可以交給 `convert`。

## 減輕落地時的擠壓

複製驗證過的 DSL，在 `gift` 圖層的 `scale.animation` 中找到在 0.53 秒處相接的兩段。將前一段的 `end` 和後一段的 `start` 一起從 `[1.08, 0.92, 1]` 改為
`[1.04, 0.96, 1]`。沿用原本的上下文重新驗證和匯出，觀察禮盒落地時的形變。

## 比較兩種匯出結果

開啟 `preview/index.html` 並切換播放器。`lottie.json` 和 `ge.json` 都包含禮盒和按鈕，只有 GE 顯示彩紙和星光粒子。若未產生 GE 檔案，請檢查 `skipped.ge` 和
`particles.unbound`，確認每個粒子圖層都已綁定來源。

在自己的應用程式中，先用 [validateDSL](../../api/dsl-ir/current/validateDSL/) 檢查結構，再用
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) 取得 IR。一般圖層可用
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) 或
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/) 匯出。GE 粒子還需要來源場景和圖層對應關係，詳見 [DSL 編輯指南](../dsl-editing/)。

產生或預覽時遇到問題，請回報給 [KiwiBeat](https://github.com/galacean/kiwi-beat/issues)。若能透過公開 API 重現轉換問題，請向
[Design Bridge](https://github.com/galacean/design-bridge/issues) 提供最小 DSL 範例、套件版本和診斷資訊。
