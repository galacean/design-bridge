# 変換経路

Design Bridge はアニメーションモデル、デザインファイル、Shader のための 8 独立パッケージを提供します。入力と目的で経路を選び、
すべての素材を Animation IR に変換する必要はありません。

## 機能一覧

| パッケージ | 変換方向 | 主な用途 |
| --- | --- | --- |
| `@galacean/animation-ir` | ソース非依存の 2D アニメーションモデル | 型、キーフレーム、モデル検証。IR の唯一の正本 |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | 対応する Lottie レイヤーとアニメーションの入出力 |
| `@galacean/svg2ir` | SVG → IR / GE / 静的レイヤー | ベクトル入力、シーン出力、画像・テキスト分離 |
| `@galacean/ge-ir` | GE ↔ IR | Galacean Effects JSONScene の解析と生成 |
| `@galacean/dsl-ir` | DSL ↔ IR | 編集可能表現、検証、忠実な再構築 |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene、クリップボード、`.fig` の生成 |
| `@galacean/figma2ge` | Figma `.fig` → GE | デザインのデコードと GE シーン生成。開発中 |
| `@galacean/shader2ge` | GLSL fragment shader → GE | 全画面マテリアル、テクスチャ、タイムラインの生成 |

矢印は対応する方向であり、全機能の無損失は保証しません。診断、保持データ、対象環境が実際の結果を決めます。

## 入力から IR へ

Lottie は [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/)、SVG は [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)、GE は [convertGEToIR](../../api/ge-ir/current/convertGEToIR/) を使用します。各結果の診断は正規化、破棄、非対応とした意味を示します。

## GE、IR、DSL の双方向編集

`GE ↔ IR ↔ DSL` の各段階に独立した API があります。

- GE → IR：[convertGEToIR](../../api/ge-ir/current/convertGEToIR/)。
- IR → GE：[convertIRToGE](../../api/ge-ir/current/convertIRToGE/)。
- IR → DSL：[convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/)。
- DSL → IR：[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/)。

GE と DSL コンバーターは相互依存せず、アプリが IR を介して明示的に組み合わせます。編集時は DSL と `IRToDSLPreservedData` を
組で保存し、GE 固有の意味は `GEToIRPreservedData` で管理します。双方向変換でも任意編集後の完全復元は保証しません。

新しい合成へ既存粒子システムを配置する場合、`convertDSLToIR` は `particleSources` を受け取り `sourceInstances` を返します。
対応する元 GE インポート結果と ID マッピングを `sources` で `convertIRToGE` に渡します。
配置条件と完全な例は [DSL 編集ガイド](../dsl-editing/)を参照してください。

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

GE 出力は JSONScene で、対応する Galacean Effects プレイヤーへ渡せます。全編集手順は[忠実な編集](../fidelity-editing/)を参照してください。

[KiwiBeat のギフトボックスの例](../kiwi-beat/)では、同じ DSL を Lottie と GE に書き出す方法を紹介します。

## HTML / CSS から Figma へ

Web ページからデザインデータを取得するには `@galacean/html2figma` を使い、Animation IR は経由しません。
描画後のレイアウト、文字、画像、対応スタイルを抽出し、Figma Scene、クリップボード、`.fig` を出力します。

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

`result.validation` を確認してから `result.bytes` を使用します。ルートは Node.js 向けで Playwright Chromium に依存し、
ブラウザーは `@galacean/html2figma/browser` で抽出し、`/browser/file` または `/browser/clipboard` で出力を生成します。
HTML 文字列、Document、リソース付き仮想プロジェクト／ZIP は入口が異なります。詳細は
[html2figma API](../../api/?package=html2figma)。

`.fig` 出力は既定でスナップショットレイアウトです。ブラウザー出力はグリフパスの符号化に対応し、既定で可視文字の完全なグリフを要求します。
フォントバイトか Local Font Access 権限を提供してください。両環境の既定値、フォント、クリップボードの流れは[デザインファイルと Web ページの取り込み](../design-to-ge/)を参照します。

ページのスナップショットであり、JavaScript 操作、CSS アニメーションのタイムライン、アプリのロジックを Figma 動作へ変換しません。
テキストは編集可能ですが、フォント、リソース、CSS 対応範囲が結果に影響します。入力スクリプト、ネットワーク、ファイル権限は呼び出し側が管理します。
スクリプト無効化やネットワークのオフライン化は、ローカルファイルの完全分離ではありません。

## Figma デザインファイルから GE へ

`.fig` をアニメーションランタイムに取り込むには、独立した `@galacean/figma2ge` を使用します。

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` は呼び出し側が提供する `.fig` ファイルバイトです。`result.issues` を確認してから `result.scene` を対応プレイヤーへ渡します。
開発中のためレイアウト、エフェクト、文字、コンポーネントの一部は近似・省略されます。Figma URL / API による取得は含みません。
パッケージ内の Figma IR を使用し、Animation IR ではありません。

`HTML / CSS → Figma → GE` はアプリが 2 パッケージを明示的に連携する必要があり、ワンクリックの無損失な Web → ランタイム変換ではありません。
[figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md)を参照してください。

## GLSL Shader から GE へ

手続き的なビジュアル効果には `@galacean/shader2ge` で直接 GE JSONScene を生成し、IR 変換は不要です。
GE 形式の `main()` と `mainImage` フラグメントシェーダーを受け取り、全画面 Quad、Shader、マテリアル、タイムラインを生成します。

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

`result.scene` 使用前に `result.diagnostics` を確認します。変換にプレイヤーは不要ですが、再生には対応 GE Runtime
と WebGL 1.0 が必要です。対応する画像テクスチャと一部 uniform を設定でき、非対応値は警告やフォールバックになります。

固定全画面ジオメトリ上の単一パス fragment shader が対象で、GLSL ES 3.0、独自頂点シェーダー、
フィードバックバッファー、マルチパス構成には非対応です。GPU コンパイルや実行時検証の代わりにもなりません。
[shader2ge API](../../api/?package=shader2ge)を参照してください。

## 組み合わせと検証

入力と目的を選んでから必要なパッケージを導入します。診断と対応 sidecar を保持し、対象プラットフォームのフォント、リソース、
実行環境を確認します。構造検証合格はピクセル一致を意味しません。全実行境界は[実行環境と制限](../runtime-and-limits/)を参照してください。
