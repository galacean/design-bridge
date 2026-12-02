# Animation IR の作成

通常はコンバーターが IR を生成しますが、自作するとモデルを理解でき、テスト fixture や独自ソースアダプターにも役立ちます。
最小シーンから始め、レイヤー、キーフレーム、リソースを加えます。フィールドの定義は [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
と [API 参考](../../api/?package=animation-ir) を基準にします。

## 最小シーン

`IRScene` は入口合成、合成一覧、リソースレジストリで構成されます。`format` と `schemaVersion` は固定値です。

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.0.0',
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

## 時間と座標

- 時間単位は**フレーム**で、合成ごとに `frameRate` を持ちます。`60` フレーム、30 fps は 2 秒です。
- レイヤーの有効範囲は半開区間 `[inFrame, outFrame)` です。
- 原点は左上、X は右、Y は下、単位はピクセルです。回転は度、拡縮は倍率、色は `0..1` の RGBA です。
- `position` は親座標系での anchor の位置、`anchor` は回転・拡縮の中心（レイヤーローカル座標）です。
- `layers` 配列は下から上への painter order です。`parentId` は変換だけを継承し、描画順には影響しません。

![座標の原点は左上で、X は右向き、Y は下向きです。レイヤーの有効範囲は始点を含み終点を含みません。30 fps では 60 フレームが 2 秒です。position は親座標系における anchor の位置です。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/ByBmQ7nw69EAAAAAQHAAAAgADuimAQFr/original)

## レイヤーの追加

レイヤー型で必須データが決まります。

| 型 | 必須データ |
| --- | --- |
| `solid` | `content.color`、`localBounds` |
| `image` | `content.assetId`、`localBounds` |
| `text` | `content`（`fontAssetId` を含む） |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`、`content.clipToBounds` |
| `particle` | `content.maxParticles`、`content.startLifetime`（所属合成のフレーム数）、`content.emission`、`localBounds` |
| `null` | なし。通常は変換の親ノードに使用 |

以下では単色背景と下方に動くテキストを加え、テキスト用システムフォントをリソースとして登録します。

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

## アニメーション属性

アニメーション可能な属性（`position`、`scale`、`rotation`、`opacity`）は `type` で区別します。

- `{ type: 'static', value }`：固定値。
- `{ type: 'keyframed', keyframes }`：キーフレーム列。`frame` は**合成のフレーム領域**で、レイヤー開始からの相対オフセットではありません。
  2 キーフレーム間のイージングは始点の `outTangent` と終点の `inTangent` で決まり、`hold` は次のキーフレームまでの保持を示します。

`anchor` は静的属性です。テキスト内容、図形ジオメトリ、塗り、線も静的データで、動かすには所属レイヤーの変換を使います。

## リソース

画像とフォントは `scene.assets` に登録し、レイヤーは `assetId` / `fontAssetId` で参照します。リソースのソース：

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// 埋め込みソースは mimeType と data: 接頭辞のない Base64 data を保持します。
```

相対 URL はアダプターで元 URL と解決してから書き込みます。システムフォントは環境依存で、検証時に可搬性の警告が出ます。

## 検証とエラー処理

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // 失敗時は IRValidationError を投げ、成功時は input の型を IRScene に絞り込みます。
```

主な問題は、ID 重複、資源・Precomp の未解決参照、親レイヤーの循環、`localBounds` 欠落、不正な時間範囲です。
`validateIRScene` は全問題を返すためエディター表示向けです。`assertIRScene` はサービス境界での即時失敗に適します。
検証合格は構造が有効というだけで、リソース読み込みやピクセル一致を保証しません。

## 出力

有効な IR は直接コンバーターに渡せます。

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

続いて [Lottie と SVG の取り込み](../import-animation/)でコンバーターによる IR 生成を確認します。
