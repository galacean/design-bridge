# ローカルワークベンチで試す

サイトは文書と静的コード例のみを提供します。変換を実行し、調整と描画を確認するには、ソースリポジトリ内の
`web-packages` ワークベンチを使用します。Vite + React のローカルデバッグアプリで、npm ライブラリーとしては公開しません。

## 起動

Node.js 24+ と pnpm 10+ が必要です。

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

`http://localhost:8080` を開きます。ワークベンチに本番ビルドコマンドはなく、開発サーバーから使用します。

Node/Playwright の HTML 抽出を使用する場合は、一度 Chromium をインストールします。

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## 目的別のページ選択

| 目的 | 開くページ | 説明 |
| --- | --- | --- |
| Lottie を GE に変換しプレビュー・動画出力 | `/lottie2ge` | 最初に試す推奨ページ |
| DSL を編集し GE をプレビュー | `/dsl2ge` | オンラインプレビューと JSON 出力 |
| GLSL Shader をデバッグ | `/shader2ge` | 編集、調整、GE プレビュー |
| Web ページを Figma データに変換 | `/html2figma` | ZIP / HTML → Figma Scene、クリップボード、`.fig` |
| `.fig` をインポート | `/figma2ge` | デコード、変換、シーンプレビュー |
| GE の DSL または IR を編集 | `/ge2dsl-bundle`、`/ir-editing` | 分離、編集、忠実な再構築 |
| 往復の忠実性を検証 | `/ge2ir`、`/ge2dsl` | GE 往復比較 |
| 描画差を比較 | `/frame-test` | Lottie と GE をフレームごとに比較 |
| SVG 描画を比較 | `/svg-frame-test` | SVG と GE の比較、プレビュー、出力 |
| 一括フレーム回帰 | `/auto-frame-test`、`/ge-auto-frame-test`、`/svg-auto-frame-test` | Lottie、GE 往復、SVG |
| DSL を検証 | `/dsl-validator` | 形式と意味の検査 |

## 推奨する学習順序

1. `/lottie2ge`：Lottie を読み込み、結果と診断を観察し、[Lottie と SVG の取り込み](../import-animation/)と照合します。
2. `/ir-editing` または `/ge2dsl-bundle`：GE を編集可能データに分けて再構築し、[忠実な編集](../fidelity-editing/)を理解します。
3. `/frame-test`：同じ素材の元形式と GE 出力を比較し、近似や破棄を判断します。
4. `/shader2ge`、`/html2figma`、`/figma2ge`：必要な他経路を試します。

## ローカルの入力と出力

以下はすべて `web-packages/` からの相対パスです。GE、DSL、Lottie 選択欄は一覧の HTTP(S) JSON URL を読み、ローカル入力ディレクトリーは走査しません。

| パス | 用途 |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie 変換、フレーム比較、一括回帰 |
| `tests/fixtures/ge/urls.txt` | GE 往復、DSL / IR 編集 |
| `tests/fixtures/dsl/urls.txt` | DSL → GE と形式検証 |
| `tmp/dsl-input` | GE → DSL の一括出力。DSL 選択欄には追加されない |
| `tmp/output` | 変換後に保存したシーンと画像 |
| `tmp/html-input` | HTML/ZIP の一時アップロード。API が削除 |

1 行に 1 URL を指定します。空行と重複は無視します。空一覧では入力を選択せず、一覧欠落や無効 URL はエラーになります。
ブラウザー読み取りは CORS を満たす必要があります。対応する単発のローカル取り込みにはファイル選択を使用できます。
SVG 比較は `tmp/svg_input`、`tmp/svg_dynamic_tests/` 内のローカル例を使用します。`tmp/` 出力は Git の対象外です。

上のインストールは Node HTML 抽出用 Chromium を用意します。フレーム回帰 CLI はローカルの Chrome、Chromium、Edge を使用し、
自動検出に失敗したら `CHROME_EXECUTABLE` を設定します。ワークベンチとローカルファイル API は開発機でのみ使用してください。

## 自分の変換をデバッグする

- `packages/*/src` の変更は開発サーバーが workspace ソースから読み込み、事前ビルドは不要です。
- ページで再現してから最小入力を対象パッケージのテスト fixture として保存します。
- 個別パッケージのテストを実行します：`pnpm --filter @galacean/lottie-ir test`。
- 詳細なページ、一括 API、ディレクトリー規約はリポジトリ内の
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md)。

差がある場合は、先に[実行環境と制限](../runtime-and-limits/)、次に [API 参考](../../api/)で契約を確認してください。
