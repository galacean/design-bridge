# 忠実な編集

編集可能な DSL と保持用 sidecar は組で保存します。sidecar は DSL へ投影する際に直接表現できない元データと対応関係を記録します。

![GE から IR と DSL に変換し、DSL と DSL 保持データを組で保存します。編集後に IR へ書き戻し、先に GE 保持データを整合させてから GE を出力します。](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/HTDiS7NbTy4AAAAAQIAAAAgADuimAQFr/original)

## IR と DSL の往復

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// editable.dsl を編集し、editable.preservedData を保持します。
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) は生成元の DSL と組にします。別シーンの sidecar は混用できません。コンバーターは入力を変更しません。

## GE ソースの保持

GE → IR は独自の `GEToIRPreservedData` を返します。アプリは GE と DSL の sidecar を別々に管理し、IR → GE では GE 保持データを戻します。IR 編集後は先に `updateGEToIRPreservedData` で整合させます。[DSL 編集ガイド](../dsl-editing/)を参照してください。DSL パッケージは GE sidecar を扱いません。

GE 固有の実行時要素、コンポーネントトラック、マテリアル、メディア、粒子描画設定はこの sidecar に保持できます。
ペイロードを保持しても IR や DSL でこれらを編集できるとは限らず、再生には対応する実行時プラグインが必要です。
粒子ソースを新しい合成に配置する場合は、`convertIRToGE` の `sources` で元のインポート結果と ID マッピングを渡し、出力段階で整合させます。

## 編集の境界

復旧可能な非対応編集は診断を生成します。無効な DSL、IR、不一致の sidecar は例外を投げる場合があります。診断と実描画で検証し、成功の返却をピクセル一致と見なさないでください。
