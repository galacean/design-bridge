# DSL 編輯指南

DSL 是面向人和模型編輯的 JSON，時間用**秒**、顏色用字串、動畫用分段曲線，比 Animation IR 更易讀寫。
`@galacean/dsl-ir` 提供驗證和與 IR 的雙向轉換。欄位定義見 [Composition](../../api/dsl-ir/current/Composition/) 等型別，
權威定義是 [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts)。

## 文件結構

一個 DSL 文件由 `meta` 和 `layers` 組成：

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // 秒
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // 此區段的起止時間（秒）
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // 三次貝茲曲線
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- 圖層型別：`null`（變換節點）、`layer`（圖片，需要 `asset`）、`text`（需要 `text`）、`particle`（需要 `particle`）。
- 屬性用 `{ a: false, value }` 表示靜態值，`{ a: true, animation: [...] }` 表示分段動畫。相鄰段的終點與起點可以不同，
  用來表達瞬時復位。
- `position.z` 的**初始值**決定同級圖層的疊放順序，值越大越靠上；陣列順序不決定遮擋。
- 可省略 `time_range`、`rotation`、`scale`、`anchor`、`opacity`。省略時，保真寫回沿用來源值，全新轉換使用預設值。
- 文字局部原點為水平對齊點與首行基線的交點，寬高不產生額外平移。轉換通過 IR 文字邊界偏移完成，父級變換保持不變，
  文字錨點只應用一次。

## 先驗證，再轉換

`validateDSL` 接受任意輸入，永不拋出，返回 `result`（`'pass'` 或 `'fail'`）、`errors` 與 `warnings`：

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

每個問題帶穩定 `code`、JSON `path` 和可選 `layerId`。人工編輯或模型輸出都應先走這一步；
把 `errors` 原樣回饋給模型即可讓它自我修正。

## 從零創建

全新創建的 DSL 不需要保真資料：

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

轉換後的 `scene` 一定滿足 Animation IR 契約，可繼續 `convertIRToGE`。

若要用文字或圖片產生初稿，請參閱 [KiwiBeat 範例](../kiwi-beat/)。

## 在已有場景上編輯

從 IR 導出 DSL，並把 `preservedData` 與 DSL 一起保存：

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange` 逐項報告落地的修改；`onWarning` 報告被安全忽略的編輯（如新增圖層、修改型別）。warning 不會中斷轉換。
- `preservedData` 可以 `JSON.stringify` 持久化，但不要修改或依賴其內部結構。
- 保真寫回支援既有圖層的欄位編輯、刪除和同父級重排。
- 預合成會在 DSL 中展開；共享實例聯動編輯同一來源圖層，同一欄位的衝突編輯保留原值並報告 warning。
- 無效 DSL、不匹配的保真資料，或無法保留源深度的位置編輯會拋出異常。捕獲後保留上一次有效場景，成功後再替換。

## 與 GE 組合

編輯 GE 場景時，GE 與 DSL 的保真資料**各自獨立**。DSL 寫回得到新 IR 後，要先協調 GE 保真資料再導出：

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

遺漏 `updateGEToIRPreservedData` 會讓 GE sidecar 與已編輯的 IR 不一致。

## 粒子圖層

粒子是 `type: 'particle'` 的普通圖層，可編輯 `options`（`maxCount`、`startLifetime`）和 `emission`
（`rateOverTime`、`bursts`）。

- 數值用 GE `NumberExpression` 的子集：固定值或隨機範圍；IR 中的曲線會帶診斷投影，欄位未編輯時由 sidecar 保留。
- `startLifetime`、burst 時間與間隔使用秒，`rateOverTime` 使用每秒粒子數；適配器按粒子所在 IR 合成的影格率換算，包括預合成內部。
- `burst.cycles` 省略或為 `0` 時表示持續重複；只發射一次需顯式設定 `cycles: 1`。重複時 `interval`（秒）必須大於 0。
- `shape` 是來源適配器提供的唯讀發射器幾何，用於幫助模型理解，不要手工寫回。
- 渲染器、紋理與 GE 專有欄位保留在 GE 保真資料中，導出粒子需要原場景或下方各放置來源的可信 GE sidecar。

## 組合粒子來源

使用 `particleSources`，可將既有粒子系統和普通圖層放入一份完整目標 DSL。
下例的 `fullDSL` 是通過驗證的目標文件，含 ID 為 `target-particle` 的根級粒子葉節點；
`particleGE` 是可信的 GE 3.6 來源，粒子合成需自包含：

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers` 將目標 DSL ID 映射到來源 DSL ID。每個條目把一個系統或完整來源組放入獨立 IR Precomp；
  相互耦合的系統必須保持在一起，重複放置使用不同條目。
- 目標必須是根級粒子葉節點，位置為靜態，僅繞 Z 軸旋轉，XY 等比縮放且 `scale.z = 1`。
  共用一個條目的系統必須具有相同的目標尺寸與放置變換。
- 目標寬高和位置將來源區域等比放入目標，不進行裁剪；`position.z` 決定與普通圖層的疊放順序。
  可選 `authoringBounds` 用於選擇來源區域，預設使用完整來源畫布。
- 旋轉和縮放作用於包裝層，不修改來源發射器；克隆來源圖層做新版面配置時應先重置這兩個欄位。
  名稱、透明度、時間與可編輯粒子參數仍更新來源 IR。
- 省略 `time_range` 會將粒子及其祖先延長到宿主時長，顯式時間保持不變；`meta.duration` 控制宿主播放窗口。
- 多來源時，將返回的 `sourceIndex` / `idMap` 與對應索引的原始 GE 導入結果配對。
  GE 導出通過 `sources` 恢復並協調來源載荷，DSL 包不讀取 GE sidecar。

GE 來源放置會適配世界空間運動，並預設啟用精靈尺寸補償。檢查 `GE_PARTICLE_SIZE_COMPENSATION`、
`GE_PARTICLE_TEXTURE_FILL_MISSING`、`GE_PARTICLE_DEPTH_CLIPPED` 等診斷。
每個來源的 `sizeCompensation` 可設為 `false` 或固定正倍率；`particleTextureFills` 按原始 ParticleSystem 組件 ID
提供預計算平均透明度覆蓋值。詳見
[GE 粒子指南](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配)。

## 常見錯誤

| 現象 | 原因 | 處理 |
| --- | --- | --- |
| 編輯後圖層順序沒變 | DSL 靠 `position.z` 排序而非陣列順序 | 修改初始 `position.z` |
| 新增圖層沒有出現 | 保真寫回不支援新增圖層 | 查看 `onWarning`，改為從 IR 一側新增 |
| 拋出保真資料不匹配 | 用了另一個場景的 `preservedData` | 與對應 DSL 成對保存 |
| 字號驗證失敗 | `size`、`line_height` 必須大於 0 | 修正數值 |

繼續閱讀[保真編輯](../fidelity-editing/)，或回到[最佳實踐](../best-practices/)。
