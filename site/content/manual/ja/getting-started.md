# クイックスタート

Design Bridge は組み合わせ可能な TypeScript 変換ライブラリーです。入力形式に応じてパッケージを選び、Animation IR を共有中間形式として使用します。

## インストール

Node.js 24 以上が必要です。必要なパッケージだけを導入できます。このリポジトリの開発には pnpm 10 を使用します。

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## 最初の変換

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` は Lottie アニメーションオブジェクトです。diagnostics を確認してから保存・再生します。

## 使用するパッケージの選択

| 入力 | 目的 | パッケージ |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE、IR または静的レイヤー | `@galacean/svg2ir` |
| 既存 GE | 編集可能な DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL fragment shader | GE | `@galacean/shader2ge` |

## 推奨する読む順序

1. [変換経路](../conversion/)：8 パッケージと利用可能な経路を把握して選択します。
2. [Animation IR モデル](../animation-ir/)、[Animation IR の作成](../author-animation-ir/)：共有データモデルを理解します。
3. [Lottie と SVG の取り込み](../import-animation/)、[Shader から GE へのガイド](../shader-to-ge/)、[デザインファイルと Web ページの取り込み](../design-to-ge/)：入力に応じた経路を選びます。
4. [DSL 編集ガイド](../dsl-editing/)、[忠実な編集](../fidelity-editing/)：GE ↔ IR ↔ DSL の往復編集を学びます。
5. [ベストプラクティス](../best-practices/)、[トラブルシューティング](../troubleshooting/)：推奨手順を適用し、現象から問題を特定します。
6. [ローカルワークベンチ](../playground/)、[実行環境と制限](../runtime-and-limits/)：実際にデバッグし、実行境界を把握します。

[convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/) の入力契約も直接参照できます。
