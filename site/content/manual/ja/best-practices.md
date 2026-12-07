# ベストプラクティス

用途別の推奨手順です。例は静的コードで、このページ内では実行しません。実際に試すには[ローカルワークベンチ](../playground/)を使用します。

## 用途 1：Lottie 素材を GE で公開する

1. 変換直後に `validateIRScene` で検証してから GE を生成します。
2. `diagnostics` を走査し、`dropped`、`unsupported` をビルドログに記録し、`approximated` はデザイナーが抜き取り確認します。
3. 相対リソースパスは絶対 URL の `resourceBaseUrl` で解決します。`extractLottieFromZip` は対応する同梱リソースを Data URL に変換しますが、
   ZIP にない外部リソースは実行時にもアクセス可能である必要があります。
4. ワークベンチのフレーム比較で代表フレームを検証してから一括回帰テストを行います。

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie-ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## 用途 2：既存 GE の制御された編集（AI 編集を含む）

流れは `GE → IR → DSL → 編集 → IR → GE` です。2 組の対応データを保存し、DSL 変更を最小限に保つことが重要です。

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // ユーザーまたはモデルが編集

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData`（GE sidecar）と `editable.preservedData`（DSL sidecar）は生成元シーンと一緒に保存し、
  別のシーンに流用しないでください。
- DSL 書き戻しで新しい IR を得た後は、必ず `updateGEToIRPreservedData` で GE sidecar を整合させてから GE を出力します。
- モデル出力は `validateDSL` に合格してから変換します。失敗時は黙ってフォールバックせず、問題リストをモデルに返して修正します。
- 変更が必要なフィールドだけを編集し、未変更レイヤーは sidecar で復元すると、元の GE の意味を最大限保持できます。
- `convertDSLToIR` の `onChange` / `onWarning` コールバックで実際に反映された編集を監査できます。
- GE と DSL は相互依存せず、アプリ層で連携します。sidecar は別フィールドに保存し、それぞれのアダプターにのみ渡します。

## 用途 3：SVG のベクトルアニメーションと画像・テキストの分離

- 再生する場合：`convertSVGToGE` で GE を出力し、`warnings` を確認してプレイヤーに渡します。
- 編集を続ける場合：`convertSVGToIR` を呼び、DSL 編集へ進みます。
- レイヤーを分けて納品する場合：`convertSVGToLayers` を使い、画像は `loadImage` で読み込み、認証とキャッシュを管理します。
- ブラウザーの静的出力では対応図形を PNG にベイクできます。配列順を維持し、ベイク警告を確認して `rasterScale` で出力解像度を選びます。
  Node にはこのブラウザー用ラスタライズ経路はありません。
- 動的 SVG の長さは SMIL の有効区間から取得します。静的 SVG は既定値に頼らず `durationSeconds` を明示します。
- GE シーンのフォントは実行時に利用可能である必要があり、`fonts` オプションで注入します。

## 用途 4：Web ページを Figma に復元する

- `viewport` を固定し、不要なスクリプトを無効にし、リソースを ZIP または仮想プロジェクトに含めます。Node の抽出は `networkPolicy: 'offline'` にも対応しますが、
  ブラウザー API に同等のオフライン切り替えはありません。
- ブラウザー出力ではフォントバイトまたは Local Font Access 権限を提供します。ブラウザーの `.fig` 生成は既定で可視テキストのグリフ欠落を拒否します。
  測定済み位置を保つにはスナップショットを使用し、再配置が必要な場合にのみ Auto Layout を有効にします。
- ファイル生成後は `result.validation` を確認してから `result.bytes` を書き込みます。
- ページ操作や CSS アニメーションは復元されません。デザインのスナップショットとして使用します。
- Node.js ではルート、ブラウザーでは `@galacean/html2figma/browser` を使用し、Playwright 経路をブラウザーに取り込まないでください。

## 用途 5：Figma デザインを GE に変換する

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

このパッケージは開発中です。更新ごとに同じ代表的な `.fig` で回帰確認し、レイアウト、テキスト、エフェクトの近似に注目します。
Web ページからランタイムまでの全経路が必要な場合は、アプリが `html2figma` と `figma2ge` を明示的につなぎます。一度の無損失変換は期待しないでください。

## 用途 6：Shader を手続き的な背景に使う

- 単一パスの fragment shader と WebGL 1.0 構文を使用し、先に対象 GE Runtime でコンパイルを確認します。
- `uniformOverrides` で調整値、`channelTextures` で画像テクスチャを設定し、`result.uniforms` でパラメーターパネルを生成できます。
- 既定の 5 秒や 512×512 に頼らず、`duration`、`previewSize`、`endBehavior` を明示します。

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## 共通の開発習慣

| 習慣 | 理由 |
| --- | --- |
| 診断、警告、issues を必ず読む | 変換成功は意味の無損失を保証しない |
| 編集前の基準を別に保存する | GE/IR/DSL アダプターは入力を維持するが、Node HTML 出力は渡されたノードのフォントソースを更新する |
| sidecar と対応出力を一緒に保存する | 保持データとシーンは一対一で対応する |
| 小さく安定した例で回帰確認する | 一括回帰で更新による差異を発見できる |
| パッケージの公開エントリーからのみインポートする | 内部パスは安定した契約に含まれない |
| 対象プレイヤーでピクセルを確認する | 検証合格は描画一致を意味しない |

詳細：[DSL 編集ガイド](../dsl-editing/)、[Shader から GE へのガイド](../shader-to-ge/)、[デザインファイルと Web ページの取り込み](../design-to-ge/)。

次は[トラブルシューティング](../troubleshooting/)、続いて[ローカルワークベンチ](../playground/)を参照してください。
