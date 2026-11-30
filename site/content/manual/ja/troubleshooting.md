# トラブルシューティング

現象から原因を探します。まず診断を確認してください。変更箇所と理由についてコンバーターが直接示す情報です。

## 診断の早見表

| ソース | 場所 | 確認する内容 |
| --- | --- | --- |
| `lottie2ir`、`ge-ir`、`dsl-ir` | `diagnostics[]` | `severity`、`action`（`normalized` / `approximated` / `dropped` / `unsupported`）、`path` |
| `svg2ir` | `warnings[]` | 簡略化または破棄された SVG 機能 |
| `shader2ge` | `diagnostics[]` | `code` と `severity`。**error を先に解決** |
| `figma2ge` | `issues[]` | warning と error。ノード特定には `debugMap` |
| `html2figma` | `diagnostics`、`validation` | リソース欠落、ファイル構造検証 |
| `animation-ir` | `validateIRScene` の `errors` / `warnings` | 安定した `code`、`path`、`layerId` |
| `dsl-ir` | `validateDSL` の `errors` / `warnings` | `code`、`path`、`layerId` |

## 変換失敗（例外）

| 現象 | 考えられる原因 | 対処 |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`、`ZIP_PARSE_FAILED`、`ZIP_JSON_NOT_FOUND`、`IR_VALIDATION_FAILED`、`CONVERT_PIPELINE_FAILED` | `error.code` で区別し `details` を読む。ZIP には Lottie JSON が必要 |
| DSL → IR が例外 | 無効な DSL、保持データ不一致 | 先に `validateDSL`。`preservedData` が同じシーンのものか確認 |
| IR → GE が例外（粒子） | 信頼できる GE 保持データがない | 対応する `preservedData`、または `sources` で元のインポート結果とインスタンス ID マッピングを渡す |
| `particleSources` 配置が例外 | 対象形状またはソースの関連付けが無効 | ルート階層の粒子葉ノード、静的配置、XY 等比拡縮を使い、単一システムか完全な相互依存グループを関連付ける |
| GE → IR が例外 | 入口合成がない、必須データが無効 | JSONScene の `compositions` を確認 |
| `.fig` デコード失敗 | Figma ZIP でない、圧縮データ破損 | `canvas.fig` の存在を確認し `make verify-fig` で検査 |

## 変換は成功したが結果が違う

| 現象 | 原因 | 対処 |
| --- | --- | --- |
| IR/GE で画像やフォントが表示されない | 相対パス未解決。IR/GE 変換はリソースを読まない | 絶対 `resourceBaseUrl` または ZIP / Data URL を使い、実行時読み込みを用意 |
| フォントがデザインと違う | システムフォントは環境に依存 | フォントを提供。検証では `IR_ASSET_FONT_SYSTEM_PORTABILITY` を警告 |
| エフェクト欠落、変形 | `dropped` / `approximated` / `unsupported` の診断 | `path` で特定しデザインを変更、または近似を許容 |
| GE 往復後に属性が失われる | GE 保持データを渡していない、編集後に sidecar 未調整 | `preservedData` を渡す。IR 編集後は先に `updateGEToIRPreservedData` |
| DSL 編集が反映されない | 新規レイヤーや型変更など、書き戻し非対応の編集 | `onWarning` を読み IR 側で処理 |
| レイヤー順が違う | 配列順を重なり順と解釈 | IR は配列の painter order、DSL は初期 `position.z` |
| 時間が違う | 秒とフレームの混同 | IR はフレーム（合成ごとのフレームレート）、DSL と GE は秒 |
| アニメーションが想定より長い、短い | 合成とレイヤーの `endBehavior` が異なる | `loop` / `freeze` / `destroy` を明示 |
| 検証合格でも描画が異なる | 構造の有効性とピクセル一致は別 | 対象プレイヤーでフォント、リソース、バージョンを確認 |
| Node 出力の静的 SVG 図形が欠落 | ベイクにはブラウザーの SVG と Canvas が必要 | ブラウザーで出力し、警告と `rasterScale` の作業サイズ上限を確認 |
| Lottie テキストが編集できない | 対応する埋め込みグリフが図形化された | 編集が必要ならフォントテキストを保持し、グリフのフォールバック診断を確認 |

## Shader

| 現象 | 対処 |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | GLSL ES 1.0 の `varying`、`gl_FragColor`、`texture2D` を使用 |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | `main()` で `gl_FragColor` を書くか `mainImage` を提供 |
| 再生時に shader コンパイルエラー | 完全な GLSL コンパイルは行わない。対象機器で構文と精度を調べる |
| 外部値が反映されない | `UNIFORM_OVERRIDE_*` を確認。`vec2`/`vec3` は `vec4` に変更 |
| テクスチャが白い | `TEXTURE_FALLBACK_USED`。URL、CORS、入力形式を確認 |

## HTML → Figma

| 現象 | 対処 |
| --- | --- |
| Node で抽出失敗 | Playwright Chromium のインストールと `timeoutMs`、`maxInputBytes` を確認 |
| リソース欠落 | `RESOURCE_NOT_FOUND` を読み、ZIP / VirtualProject にローカル資源を含める |
| ブラウザー `.fig` 出力でグリフ欠落 | 一致する `fonts` バイトか Local Font Access を提供。既定でグリフ網羅性を検査 |
| 両環境でテキスト計測が違う | 両方グリフパスに対応。ファミリー、ウェイト、スタイル、バイト、シェーピングをそろえ検証警告を確認 |
| テキストが画像になる | `TEXT_RASTERIZED` を確認。カラー絵文字と有効化した合成フォントは編集性を失う |
| インポート後にレイアウトが変わる | `.fig` は既定で `snapshot`。フロー推定が必要な場合のみ `auto-layout` |
| アニメーションがない | このパッケージはページのスナップショットのみ。アニメーションや操作は復元しない |

## 環境とビルド

| 現象 | 対処 |
| --- | --- |
| インストールが拒否される | pnpm 必須。Node 24 以上、pnpm 10 以上 |
| ワークベンチに GE/DSL/Lottie 素材が出ない | 対応する `web-packages/tests/fixtures/<format>/urls.txt` に HTTP(S) JSON URL を書き、CORS と一覧エラーを確認 |
| ブラウザーに Node 専用 API が混入 | 各パッケージの browser サブエントリーを使い、Playwright を取り込まない |

特定できない場合は、最小入力、診断出力、パッケージバージョンを保存し、ワークベンチで再現してから [issue を報告](https://github.com/galacean/design-bridge/issues)してください。
[実行環境と制限](../runtime-and-limits/)も参照してください。
