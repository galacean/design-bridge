## Design Bridge 解決什麼問題

動畫與設計素材分散在 Lottie、SVG、Figma、HTML、Shader 和 Galacean Effects（GE）等不同格式中，
每種格式都有自己的資料模型，互相轉換往往要逐對手寫。Design Bridge 的做法是引入一個
來源無關的中間格式 **Animation IR**，再配一份便於人和 AI 編輯的 **DSL**：

![Lottie 和 SVG 進入 Animation IR，IR 與 GE、DSL 雙向轉換；SVG 靜態分層、GLSL 與 HTML/Figma 使用各自的直接轉換路徑。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/tO8AQ4xiRV8AAAAAQIAAAAgADuimAQFr/original)

每個包只負責一段轉換，應用按需組合；新增動畫適配器可以復用 IR，Shader 和設計檔案則使用各自的直接轉換鏈路。

## 適合你的場景

| 你想做什麼 | 推薦路徑 | 閱讀 |
| --- | --- | --- |
| 把 Lottie 動畫放進 Galacean Effects | `lottie-ir` → `ge-ir` | [接入 Lottie 與 SVG](./import-animation/) |
| 把 SVG 變成動畫場景或分層靜態圖 | `svg2ir` | [接入 Lottie 與 SVG](./import-animation/) |
| 用程式碼生成或程序化編輯動畫 | `animation-ir` | [構建 Animation IR](./author-animation-ir/) |
| 用文字或圖片製作動畫 | KiwiBeat → DSL → IR | [用 KiwiBeat 製作動畫](./kiwi-beat/) |
| 讓用戶或 AI 通過 DSL 修改已有 GE 動畫 | `ge-ir` + `dsl-ir` | [DSL 編輯指南](./dsl-editing/)、[保真編輯](./fidelity-editing/) |
| 把 GLSL 效果做成 GE 材質 | `shader2ge` | [Shader 到 GE 指南](./shader-to-ge/) |
| 把網頁還原為可編輯的設計稿 | `html2figma` | [設計檔案與網頁接入](./design-to-ge/) |
| 把 Figma 設計稿接入動畫執行階段 | `figma2ge` | [設計檔案與網頁接入](./design-to-ge/) |
| 轉換結果和預期不一致 | — | [常見問題與排查](./troubleshooting/) |

## 五分鐘上手

安裝後只需兩次呼叫，就能完成 Lottie 到 GE 的轉換：

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` 是同步函數；兩個結果都帶有 `diagnostics`，用來告訴你哪些語義被保留、
歸一化、丟棄或不受支援。**保存或播放之前先檢查診斷**，這是使用所有轉換器的基本習慣。
完整的安裝與選擇套件說明見[快速開始](./getting-started/)。

## 使用前需要瞭解的原則

- **轉換不承諾無損**：箭頭表示已提供的方向，不代表任意素材都能完整還原。結果由輸入、診斷和目標執行環境共同決定。
- **IR 是中樞，不是必經之路**：HTML → Figma、Figma → GE、Shader → GE 不經過 Animation IR，按輸入與目標選最短鏈路即可。
- **編輯要走保真鏈路**：DSL 與 DSL sidecar 成對保存，同時保留獨立的 GE sidecar；編輯 IR 後，先協調 GE sidecar 再導出 GE。
- **瀏覽器與 Node.js 能力不同**：核心轉換可在瀏覽器執行；`html2figma` 根入口等需要 Node.js 與 Playwright。詳見[執行環境與限制](./runtime-and-limits/)。

## 選一條學習路徑

1. **快速接入**：[快速開始](./getting-started/) → [接入 Lottie 與 SVG](./import-animation/) → [最佳實踐](./best-practices/)。目標是盡快把現有素材轉成 GE。
2. **理解模型**：[轉換鏈路](./conversion/) → [Animation IR 模型](./animation-ir/) → [構建 Animation IR](./author-animation-ir/)。適合要做二次開發或程序化生成的人。
3. **編輯與回寫**：[DSL 編輯指南](./dsl-editing/) → [保真編輯](./fidelity-editing/) → [最佳實踐](./best-practices/)。適合搭建編輯器或接入 AI 改寫。
4. **設計與 Shader**：[設計檔案與網頁接入](./design-to-ge/)、[Shader 到 GE 指南](./shader-to-ge/)。

左側目錄按學習順序列出了全部頁面；需要查具體函數簽名時，請使用 [API 參考](../api/)。

## 在本機即時體驗

手冊中的程式碼是靜態範例。想上傳真實素材、觀察轉換結果並除錯，可以克隆原始碼倉庫，
執行 `pnpm install && pnpm dev` 啟動 `web-packages` 工作台（預設 `http://localhost:8080`）。
各轉換頁面的入口、輸入清單和除錯建議見[在本機工作台體驗](./playground/)。
