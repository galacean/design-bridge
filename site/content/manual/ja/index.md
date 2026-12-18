## Design Bridge が解決する問題

アニメーションとデザイン素材は Lottie、SVG、Figma、HTML、Shader、Galacean Effects（GE）などの形式に分かれ、
独自のデータモデルを持つため、相互変換は形式ごとに実装しがちです。Design Bridge は
ソースに依存しない中間形式 **Animation IR** と、人や AI が編集しやすい **DSL** を導入します。

![Lottie と SVG を Animation IR に取り込み、IR と GE、DSL を双方向に変換します。SVG の静的レイヤー出力、GLSL、HTML/Figma はそれぞれ専用の直接変換経路を使用します。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/9e0eS4NKa4sAAAAAQIAAAAgADuimAQFr/original)

各パッケージは 1 段階を担当し、アプリが組み合わせます。新たなアニメーションアダプターは IR を再利用でき、Shader やデザインファイルは専用の直接経路を使用します。

## 適した用途

| 目的 | 推奨経路 | 参照 |
| --- | --- | --- |
| Lottie を Galacean Effects で使用 | `lottie-ir` → `ge-ir` | [Lottie と SVG の取り込み](./import-animation/) |
| SVG をアニメーションシーンや静的レイヤーに変換 | `svg2ir` | [Lottie と SVG の取り込み](./import-animation/) |
| コードでアニメーションを生成・編集 | `animation-ir` | [Animation IR の作成](./author-animation-ir/) |
| テキストや画像からアニメーションを作成する | KiwiBeat → DSL → IR | [KiwiBeat でアニメーションを作成](./kiwi-beat/) |
| ユーザーや AI が DSL で既存 GE を変更 | `ge-ir` + `dsl-ir` | [DSL 編集ガイド](./dsl-editing/)、[忠実な編集](./fidelity-editing/) |
| GLSL エフェクトを GE マテリアルにする | `shader2ge` | [Shader から GE へのガイド](./shader-to-ge/) |
| Web ページを編集可能デザインにする | `html2figma` | [デザインファイルと Web ページの取り込み](./design-to-ge/) |
| Figma デザインをアニメーションランタイムに取り込む | `figma2ge` | [デザインファイルと Web ページの取り込み](./design-to-ge/) |
| 変換結果が想定と異なる | — | [トラブルシューティング](./troubleshooting/) |

## 5 分で始める

インストール後は 2 回の呼び出しで Lottie → GE を変換できます。

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` は同期関数です。両結果の `diagnostics` はどの意味を保持し、
正規化、破棄、非対応としたかを示します。**保存・再生前に診断を確認する**のが全コンバーター共通の基本です。
導入と選択の詳細は[クイックスタート](./getting-started/)を参照してください。

## 使用前に知っておく原則

- **無損失は保証しない**：矢印は対応方向であり、すべての素材を完全復元できるという意味ではありません。結果は入力、診断、対象環境で決まります。
- **IR は中心だが必須ではない**：HTML → Figma、Figma → GE、Shader → GE は Animation IR を経由しません。入力と目的に最短の経路を選びます。
- **編集は保持経路で行う**：DSL と DSL sidecar を組で保存し、GE sidecar も独立して保存します。IR 編集後は GE sidecar を整合させてから GE を出力します。
- **ブラウザーと Node.js の能力は異なる**：中核変換はブラウザーで動きますが、`html2figma` ルートなどは Node.js と Playwright が必要です。[実行環境と制限](./runtime-and-limits/)を参照してください。

## 学習経路を選ぶ

1. **すぐに導入**：[クイックスタート](./getting-started/) → [Lottie と SVG の取り込み](./import-animation/) → [ベストプラクティス](./best-practices/)。既存素材をすばやく GE に変換します。
2. **モデルを理解**：[変換経路](./conversion/) → [Animation IR モデル](./animation-ir/) → [Animation IR の作成](./author-animation-ir/)。拡張開発やプログラム生成向けです。
3. **編集と書き戻し**：[DSL 編集ガイド](./dsl-editing/) → [忠実な編集](./fidelity-editing/) → [ベストプラクティス](./best-practices/)。エディターや AI 編集の実装向けです。
4. **デザインと Shader**：[デザインファイルと Web ページの取り込み](./design-to-ge/)、[Shader から GE へのガイド](./shader-to-ge/)。

左の目次に学習順ですべてのページがあります。関数の詳細なシグネチャは [API 参考](../api/)を使用してください。

## ローカルで実際に試す

マニュアルのコードは静的な例です。実素材をアップロードして変換結果を観察・デバッグするには、ソースリポジトリを複製し、
`pnpm install && pnpm dev` を実行して `web-packages` ワークベンチを起動します（既定 `http://localhost:8080`）。
ページ入口、入力一覧、デバッグ手順は[ローカルワークベンチ](./playground/)を参照してください。
