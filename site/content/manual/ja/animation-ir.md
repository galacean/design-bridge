# Animation IR モデル

Animation IR はソースに依存しない 2D アニメーションモデルです。`@galacean/animation-ir` が型と検証の唯一の正本です。

## シーンと合成

[IRScene](../../api/animation-ir/current/IRScene/) は合成一覧、入口合成 ID、リソースレジストリを保持します。合成はレイヤーを参照し、レイヤーは共有プリコンポジションを参照できます。ID は安定した識別子で、描画順は推測できません。

## 時間、座標、アニメーション

レイヤーは独立した時間・変換フィールドを持ちます。属性は静的値かキーフレーム列です。コンバーターが元形式の座標・時間の意味を IR に対応させます。元のフィールドをそのまま IR にコピーしないでください。

## 検証

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

検証結果はエラーと警告を区別します。リソース可搬性や空内容の警告はモデル無効を意味しません。自作するには[Animation IR の作成](../author-animation-ir/)、それ以外は[変換経路](../conversion/)へ進みます。
