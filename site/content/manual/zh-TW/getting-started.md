# 快速開始

Design Bridge 提供可組合的 TypeScript 轉換庫。根據輸入格式選擇包，以 Animation IR 作為共享中間格式。

## 安裝

需要 Node.js 24 或更高版本。應用可以單獨安裝所需包；本倉庫開發使用 pnpm 10。

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## 第一次轉換

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` 是你的 Lottie 動畫物件。檢查 diagnostics 後再保存或播放結果。

## 我該用哪個包

| 輸入 | 目標 | 包 |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE、IR 或靜態圖層 | `@galacean/svg2ir` |
| 已有 GE | 可編輯 DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL fragment shader | GE | `@galacean/shader2ge` |

## 推薦閱讀順序

1. [轉換鏈路](../conversion/)：先瞭解八個包與可選鏈路，決定要用哪些。
2. [Animation IR 模型](../animation-ir/)、[構建 Animation IR](../author-animation-ir/)：理解共享資料模型。
3. [接入 Lottie 與 SVG](../import-animation/)、[Shader 到 GE 指南](../shader-to-ge/)、[設計檔案與網頁接入](../design-to-ge/)：按輸入選擇接入鏈路。
4. [DSL 編輯指南](../dsl-editing/)、[保真編輯](../fidelity-editing/)：學會 GE ↔ IR ↔ DSL 的往返編輯。
5. [最佳實踐](../best-practices/)、[常見問題與排查](../troubleshooting/)：套用推薦做法，按現象定位問題。
6. [在本機工作台體驗](../playground/)、[執行環境與限制](../runtime-and-limits/)：即時除錯，並瞭解執行邊界。

也可以直接查看 [convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/) 的輸入契約。
