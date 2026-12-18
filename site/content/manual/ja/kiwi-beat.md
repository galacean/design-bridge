# KiwiBeat でアニメーションを作成

[KiwiBeat](https://galacean.github.io/kiwi-beat) は、テキストや画像、個別のレイヤーから編集可能な DSL を生成する AI アニメーションエージェントです。Design Bridge で
DSL を検証し、Animation IR を経由して Lottie JSON と Galacean Effects（GE）のシーンを書き出します。

## 4 秒のギフトボックスのアニメーションを作る

箱が着地して軽く跳ね、後ろに紙吹雪が舞い、手前に星がきらめきます。最後にボタンが飛び出します。[KiwiBeat リポジトリ](https://github.com/galacean/kiwi-beat)
の手順でツールをインストールし、[パーティクルのサンプル](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md) の
`celebration-gift` を実行します。

この例では `prepare` で画像レイヤーを 4 枚読み込み、モデルの代わりに `make_raw.py` で初稿を作るため、モデルの API キーは不要です。`check` は検証後に `final.json` を書き出します。
`generate` で作成した `dsl.json` も `convert` に渡せます。

## 着地時のつぶれ方を弱める

検証済みの DSL をコピーし、`gift` レイヤーの `scale.animation` で 0.53 秒の時点でつながる 2 区間を探します。前の区間の `end` と次の区間の `start` を両方とも
`[1.08, 0.92, 1]` から `[1.04, 0.96, 1]` に変更します。元のコンテキストで再度検証して書き出し、着地時の箱の形を比較します。

## 書き出した結果を比較する

`preview/index.html` を開いてプレイヤーを切り替えます。`lottie.json` と `ge.json` のどちらにも箱とボタンが表示されますが、紙吹雪と星のパーティクルは GE のみで描画されます。GE
ファイルがなければ、`skipped.ge` と `particles.unbound` でソースが未設定のレイヤーを確認します。

自分のアプリでは [validateDSL](../../api/dsl-ir/current/validateDSL/) で構造を検証し、
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) で IR を作成します。通常のレイヤーは
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) または
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/) で書き出せます。GE のパーティクルにはソースシーンとレイヤーの対応付けも必要です。
[DSL 編集ガイド](../dsl-editing/) を参照してください。

生成やプレビューの問題は [KiwiBeat](https://github.com/galacean/kiwi-beat/issues) に報告してください。公開 API で再現できる変換の問題は、
[Design Bridge](https://github.com/galacean/design-bridge/issues) に最小限の DSL、パッケージのバージョン、診断情報を添えて報告してください。
