# DSL 編集ガイド

DSL は人とモデルによる編集向けの JSON です。時間は**秒**、色は文字列、アニメーションは区分曲線で表し、Animation IR より読み書きしやすくなっています。
`@galacean/dsl-ir` は検証と IR との双方向変換を提供します。フィールドは [Composition](../../api/dsl-ir/current/Composition/) などの型を参照し、
正式な定義は [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts) を確認してください。

## 文書構造

DSL 文書は `meta` と `layers` で構成されます。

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
        t: [0, 1], // この区間の開始・終了時刻（秒）
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // 3 次ベジェ曲線
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- レイヤー型：`null`（変換ノード）、`layer`（画像、`asset` が必要）、`text`（`text` が必要）、`particle`（`particle` が必要）。
- `{ a: false, value }` は静的値、`{ a: true, animation: [...] }` は区分アニメーションです。隣接区間の終点と始点は異なる値にでき、
  瞬間的なリセットを表現できます。
- `position.z` の**初期値**が同階層の重なり順を決め、大きい値ほど手前になります。配列順では決まりません。
- `time_range`、`rotation`、`scale`、`anchor`、`opacity` は省略できます。忠実な書き戻しでは元の値、新規変換では既定値を使用します。
- テキストのローカル原点は水平配置点と最初の行のベースラインの交点です。幅と高さは追加の平行移動を生みません。変換は IR のテキスト境界オフセットで行い、親の変換は維持し、
  テキストアンカーは一度だけ適用します。

## 検証してから変換する

`validateDSL` は任意の入力を受け付け、例外を投げずに `result`（`'pass'` または `'fail'`）、`errors`、`warnings` を返します。

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

各問題には安定した `code`、JSON `path`、任意の `layerId` があります。手動編集もモデル出力も先に検証し、
`errors` をそのままモデルへ返せば自己修正に利用できます。

## ゼロから作成する

新規作成する DSL に保持データは不要です。

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

変換後の `scene` は必ず Animation IR 契約を満たし、そのまま `convertIRToGE` に渡せます。

テキストや画像から DSL の初稿を作るには、[KiwiBeat の例](../kiwi-beat/)を参照してください。

## 既存シーンの編集

IR から DSL を出力し、`preservedData` と DSL を一緒に保存します。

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

- `onChange` は反映された変更を項目ごとに報告します。`onWarning` は新規レイヤーや型変更など、安全に無視した編集を報告します。warning は変換を中断しません。
- `preservedData` は `JSON.stringify` で永続化できますが、内部構造を変更したり、それに依存したりしないでください。
- 忠実な書き戻しでは既存レイヤーのフィールド編集、削除、同じ親の下での並べ替えに対応します。
- プリコンポジションは DSL で展開されます。共有インスタンスは同じ元レイヤーを連動編集します。同じフィールドの競合は元の値を保持し warning を報告します。
- 無効な DSL、不一致の保持データ、元の深度を維持できない位置編集は例外を投げます。捕捉後は最後の有効なシーンを保持し、成功してから置き換えてください。

## GE との組み合わせ

GE シーンを編集する際、GE と DSL の保持データは**独立**しています。DSL 書き戻しで新しい IR を得た後、先に GE 保持データを整合させてから出力します。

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

`updateGEToIRPreservedData` を省略すると GE sidecar と編集済み IR が不整合になります。

## パーティクルレイヤー

パーティクルは `type: 'particle'` の通常レイヤーで、`options`（`maxCount`、`startLifetime`）と `emission` を編集できます。
（`rateOverTime`、`bursts`）。

- 数値は GE `NumberExpression` の部分集合である固定値またはランダム範囲を使用します。IR の曲線は診断付きで投影され、未編集フィールドは sidecar が保持します。
- `startLifetime`、burst の時刻と間隔は秒、`rateOverTime` は毎秒の粒子数です。アダプターはプリコンポジション内も含め、粒子が属する IR 合成のフレームレートで換算します。
- `burst.cycles` の省略または `0` は連続反復です。一度だけ放出するには `cycles: 1` を明示します。反復時の `interval`（秒）は 0 より大きい必要があります。
- `shape` は元のアダプターが提供する読み取り専用のエミッタージオメトリで、モデルの理解を助けるものです。手動で書き戻さないでください。
- レンダラー、テクスチャ、GE 固有フィールドは GE 保持データに残ります。出力には元シーン、または後述の配置元ごとの信頼できる GE sidecar が必要です。

## パーティクルソースの組み合わせ

`particleSources` を使用すると、既存パーティクルシステムと通常レイヤーを完全な対象 DSL に配置できます。
以下の `fullDSL` は検証済み対象文書で、ID が `target-particle` のルート階層パーティクル葉ノードを含みます。
`particleGE` は信頼できる GE 3.6 ソースで、パーティクル合成は自己完結している必要があります。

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

- `layers` は対象 DSL ID を元 DSL ID に対応させます。各エントリーは 1 システムまたは完全なソースグループを独立した IR Precomp に配置します。
  相互依存するシステムはまとめて保持し、繰り返し配置には別エントリーを使用します。
- 対象はルート階層のパーティクル葉ノードで、静的位置、Z 軸のみの回転、XY 等倍拡縮、`scale.z = 1` が必要です。
  同じエントリーを共有するシステムは対象サイズと配置変換が同じである必要があります。
- 対象の幅・高さ・位置は元領域を等比で収め、切り抜きません。`position.z` が通常レイヤーとの重なり順を決定します。
  任意の `authoringBounds` で元領域を選択でき、既定では元キャンバス全体を使用します。
- 回転と拡縮はラッパーに作用し、元エミッターは変えません。元レイヤーを複製して新規配置する際は先に両フィールドをリセットします。
  名前、不透明度、時間、編集可能な粒子パラメーターは元 IR を引き続き更新します。
- `time_range` を省略すると粒子と祖先をホストの長さまで延長し、明示時刻は維持します。`meta.duration` はホストの再生範囲です。
- 複数ソースでは返された `sourceIndex` / `idMap` と、対応するインデックスの元 GE インポート結果を組にします。
  GE 出力は `sources` で元ペイロードを復元・整合し、DSL パッケージは GE sidecar を読み取りません。

GE ソース配置はワールド空間の動きを適応し、既定でスプライトサイズ補正を有効にします。`GE_PARTICLE_SIZE_COMPENSATION`、
`GE_PARTICLE_TEXTURE_FILL_MISSING`、`GE_PARTICLE_DEPTH_CLIPPED` などの診断を確認してください。
各ソースの `sizeCompensation` は `false` または正の固定倍率にできます。`particleTextureFills` は元の ParticleSystem コンポーネント ID ごとに
事前計算した平均アルファ被覆値を指定します。詳細は
[GE パーティクルガイド](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配)を参照してください。

## よくあるエラー

| 現象 | 原因 | 対処 |
| --- | --- | --- |
| 編集後にレイヤー順が変わらない | DSL は配列順ではなく `position.z` で並べる | 初期 `position.z` を変更 |
| 追加レイヤーが表示されない | 忠実な書き戻しは追加に非対応 | `onWarning` を確認し IR 側で追加 |
| 保持データ不一致の例外 | 別シーンの `preservedData` を使用 | 対応 DSL と組で保存 |
| フォントサイズ検証失敗 | `size`、`line_height` は 0 より大きい必要あり | 値を修正 |

[忠実な編集](../fidelity-editing/)へ進むか、[ベストプラクティス](../best-practices/)へ戻ります。
