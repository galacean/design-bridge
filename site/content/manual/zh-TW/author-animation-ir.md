# 構建 Animation IR

大多數場景由轉換器生成 IR，但自己構建 IR 能幫你理解模型，也適合寫測試夾具或自訂來源適配器。
本章從最小場景開始，逐步加入圖層、關鍵影格和資源。欄位定義以 [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
和 [API 參考](../../api/?package=animation-ir) 為準。

## 最小場景

`IRScene` 由入口合成、合成列表和資源註冊表組成。`format` 與 `schemaVersion` 是固定值。

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## 時間與坐標

- 時間單位是**影格**，每個合成有自己的 `frameRate`。`60` 影格、30 fps 即 2 秒。
- 圖層活動區間是半開區間 `[inFrame, outFrame)`。
- 坐標原點在左上角，X 向右、Y 向下，單位為像素；旋轉是角度，縮放是倍率，顏色是 `0..1` 的 RGBA。
- `position` 是 anchor 在父坐標系的位置，`anchor` 是旋轉與縮放中心（圖層局部坐標）。
- `layers` 陣列按 painter order 從底到頂；`parentId` 只繼承變換，不影響繪制順序。

![座標原點在左上角，X 向右、Y 向下。圖層活動區間為左閉右開；30 fps 時，60 影格為 2 秒。position 是 anchor 在父座標系中的位置。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/JIwYTLw8F_kAAAAAQHAAAAgADuimAQFr/original)

## 添加圖層

圖層型別決定必填內容：

| 型別 | 必填內容 |
| --- | --- |
| `solid` | `content.color`、`localBounds` |
| `image` | `content.assetId`、`localBounds` |
| `text` | `content`（含 `fontAssetId`） |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`、`content.clipToBounds` |
| `particle` | `content.maxParticles`、`content.startLifetime`（所屬合成的影格數）、`content.emission`、`localBounds` |
| `null` | 無；常用作變換父節點 |

下面添加一個純色背景和一段會下移的文字，並為文字註冊一個系統字型資源：

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## 動畫屬性

可動畫屬性（`position`、`scale`、`rotation`、`opacity`）用 `type` 區分：

- `{ type: 'static', value }`：固定值。
- `{ type: 'keyframed', keyframes }`：關鍵影格序列。`frame` 屬於**合成影格域**，不是相對圖層起點的偏移。
  兩個關鍵影格之間的緩動由起點的 `outTangent` 和終點的 `inTangent` 決定；`hold` 表示保持到下一關鍵影格。

`anchor` 是靜態屬性；文字內容、形狀幾何、填充和描邊也是靜態資料，需要動畫時通過所屬圖層的變換實現。

## 資源

圖片和字型都登記在 `scene.assets`，圖層通過 `assetId` / `fontAssetId` 引用。資源來源：

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// 內嵌來源儲存 mimeType 與不含 data: 前綴的 Base64 data。
```

相對地址應由適配器結合來源地址解析後再寫入。系統字型依賴執行環境，驗證會給出可移植性警告。

## 驗證與錯誤處理

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // 失敗時拋出 IRValidationError，成功後 input 的型別會縮窄為 IRScene
```

常見問題：ID 重複、資源或 Precomp 引用懸空、父圖層成環、`localBounds` 缺失、時間範圍非法。
`validateIRScene` 一次返回全部問題，適合在編輯器中展示；`assertIRScene` 適合在服務邊界快速失敗。
驗證通過只說明結構合法，不保證資源可載入或像素一致。

## 輸出

合法的 IR 可直接交給轉換器：

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

接下來閱讀[接入 Lottie 與 SVG](../import-animation/)，瞭解如何用轉換器生成 IR。
