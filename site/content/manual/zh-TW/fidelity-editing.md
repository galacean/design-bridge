# 保真編輯

把可編輯 DSL 和保真 sidecar 成對保存。sidecar 記錄投影到 DSL 時無法直接表達的來源資料與映射。

![GE 轉為 IR 與 DSL；DSL 和 DSL 保真資料成對儲存。編輯後寫回 IR，先協調 GE 保真資料，再匯出 GE。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/PV9BRKTYD20AAAAAQHAAAAgADuimAQFr/original)

## IR 與 DSL 往返

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// 編輯 editable.dsl，保留 editable.preservedData。
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/)必須與生成它的 DSL 配對。不同場景的 sidecar 不能混用。輸入不會被轉換器修改。

## GE 的來源保真

GE → IR 會返回自己的 `GEToIRPreservedData`。應用分別保管 GE 與 DSL sidecar，並在 IR → GE 時傳回 GE 保真資料；IR 被編輯過時，先用 `updateGEToIRPreservedData` 協調，詳見 [DSL 編輯指南](../dsl-editing/)；DSL 包不負責處理 GE sidecar。

GE 專有執行階段元素、組件軌道、材質、媒體與粒子渲染設定可以保留在這份 sidecar 中。
保留載荷不代表能通過 IR 或 DSL 編輯這些欄位，播放仍需匹配的執行階段插件。
將粒子來源放入新合成時，通過 `convertIRToGE` 的 `sources` 傳入原始導入結果及 ID 映射，由導出階段協調這些來源。

## 編輯邊界

可恢復的不支援編輯會產生診斷；無效 DSL、無效 IR 或不匹配的 sidecar 可能拋出異常。讀取診斷並結合實際渲染驗證，不把成功返回等同於像素一致。
