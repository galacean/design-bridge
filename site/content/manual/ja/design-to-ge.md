# デザインファイルと Web ページの取り込み

Animation IR から独立した HTML/CSS → Figma（`@galacean/html2figma`）と Figma `.fig` → GE（`@galacean/figma2ge`）の 2 方向を説明します。
どちらも明示的な連携が必要で、ワンクリックの無損失変換ではありません。

## HTML / CSS → Figma

### エントリーの選択

| 実行環境 | インポートパス | 説明 |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` または `/node` | Playwright Chromium を使用。ローカルファイルを読み取り可能 |
| ブラウザー | `@galacean/html2figma/browser` | iframe と `Document` を使用。Node.js 不要 |
| ブラウザーの ZIP | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| ブラウザー出力 | `@galacean/html2figma/browser/clipboard`、`/browser/file` | クリップボード、`.fig` ダウンロード |

### Node.js：HTML ファイル → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

利用側のプロジェクトで先に `pnpm exec playwright install chromium` を実行します。`extractSceneDocument` は抽出診断を保持し、
`extractScene` はシーンのルートノードのみを返します。どちらも第 2 引数が `true` の場合は HTML 文字列を受け取ります。
構造検証に失敗するとファイル生成は例外を投げます。成功した場合も返された警告を確認してください。

### ブラウザー：HTML 文字列または ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

図形のみのこの例ではフォント設定は不要です。ファイル選択から取得した ZIP `file` でローカル CSS、画像、フォントを提供できます。

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

プロジェクトのリソースが欠落すると `diagnostics` に `RESOURCE_NOT_FOUND` が報告されます。同じ `createFigmaFileFromSceneDocuments` を使って
`projectDocument` をエクスポートします。Node のルートエントリーには独自の `extractSceneDocumentFromProject` があります。

### レイアウト、フォント、クリップボード

`.fig` の既定値は `layoutMode: 'snapshot'` で、測定済み位置とサイズを保持します。`layoutMode: 'auto-layout'` は再配置可能なレイアウトを推定するため、
外観が変わる可能性があります。クリップボード生成では Auto Layout が推定されます。

ブラウザーでは実際のグリフパスをエンコードできます。ページ描画の CSS と一致するフォントバイトを提供するか、対応する Chromium ブラウザーで
ユーザー許可と HTTPS / localhost の下で Local Font Access を使用します。`localFontAccess` は `auto`（既定）、`disabled`、`required` に対応します。
フォントを `fontBytes` に読み込んである場合：

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

文書では同じフォントファミリー、ウェイト、スタイルを使用し、抽出前に CSS フォントを読み込みます。

| `.fig` の出力環境 | 可視テキストのグリフが欠落した場合の既定動作 | オプション |
| --- | --- | --- |
| Node.js | 警告。代替グリフを使う可能性あり | `requireTextGlyphs: true` で欠落を拒否 |
| ブラウザー | 必須グリフの欠落を拒否 | `requireTextGlyphs: false` で編集可能テキストのフォールバックを許可 |

フォールバックを許可しても Figma での表示やレイアウトの一致は保証されません。横書きの左から右へのテキストにあるカラー絵文字は画像として取得できます。
抽出時に `rasterizeSyntheticText: true` を設定すると、対応するブラウザー合成フォントスタイルも画像化でき、`TEXT_RASTERIZED` が報告されます。
これらのテキスト部分は編集できなくなります。

クリップボード出力では先にデータを準備し、ボタンクリックのコールバックで書き込みます。

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` はアプリ側で用意するボタンです。書き込みにはクリップボード権限と安全なコンテキストの条件が引き続き適用されます。
Node の `createCurrentFigmaClipboard` は非同期でデータを準備し、実際のクリップボード書き込みはホストアプリが行います。

### セキュリティポリシー

HTML 抽出は信頼できない、または部分的に信頼できる内容を実行します。

| ポリシー | 値 | 意味 |
| --- | --- | --- |
| ブラウザー `scriptPolicy` | `disabled` / `sandboxed`（既定）/ `trusted` | 実行しない / 分離 iframe で実行 / 呼び出し側権限で実行 |
| Node `scriptPolicy` | `trusted`（既定）/ `disabled` | 入力スクリプトを実行するか |
| Node `networkPolicy` | `allow`（既定）/ `offline` | HTTP(S) 要求を遮断するか |
| Node `maxInputBytes`、`timeoutMs` | 既定 10 MiB、30 秒 | 入力 HTML サイズと抽出期限 |
| ブラウザー `timeoutMs`、`signal` | 既定 60 秒、任意の `AbortSignal` | 抽出期限とキャンセル。`maxInputBytes` オプションはなし |

Node のオフラインモードはローカルファイルへのアクセスを**分離しません**。後続のファイルやクリップボード生成も制御しません。
ブラウザーの `disabled` はスクリプトのみ無効にし、画像やフォントの要求は遮断しません。サンドボックス内のスクリプトも外部リソースを要求できます。
信頼できないページは、OS レベルのファイル・ネットワーク制限とリソース上限を持つ分離プロセスで処理し、鍵や内部サービスの URL をページに渡さないでください。

### 検証と期待する結果

- 生成時に ZIP エントリー、ノード参照、blob インデックス、画像ハッシュなどを検証します。`validation` を必ず確認してください。
- 既存の `.fig` はリポジトリのルートで `make verify-fig FILE="/absolute/path/design.fig"` を使って構造を検証できます。
- 結果は**ページのスナップショット**です。対応するテキストは編集できますが、JS の操作、CSS アニメーション、アプリのロジックは復元しません。Flex/Grid、グラデーション、影、ぼかし、表の境界線は一部のみマッピングします。
- インライン SVG、読み取り可能な Canvas ピクセル、静止した動画 poster は画像化できます。再生中の動画フレームは取得しません。
  `IMAGE_CAPTURE_MISSING`、`BACKGROUND_IMAGE_CAPTURE_MISSING` で欠落したピクセルを特定できます。
- ブラウザーと Node はグリフ生成に対応しますが、フォント解析、シェーピング、フォールバック、権限が異なる場合があります。複雑な文字、混合フォント、右から左や縦書きのテキストは元と一致しない可能性があります。
- Node のファイル出力は渡されたシーンノードのフォントソースを更新します。不変の基準を保持する場合は先にシーンをコピーしてください。
- 構造が有効でもピクセルの一致は保証されません。公開前にネイティブ Figma でスモークテストを行ってください。

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` は ZIP の stored / deflate エントリーと `canvas.fig` 内の deflate / zstd データに対応し、ブラウザーでも動作します。
- `ConvertOptions` は `compositionName`、`compositionDuration`、`includeInvisibleNodes` に対応します。
- `result.scene` は簡略化された GE JSONScene です。`result.debugMap` は Figma ノードから GE 要素への対応を保持し、問題の特定を支援します。
- `result.issues` は warning と error を含みます。issue があってもシーンを返す場合があり、issues が空でも完全な忠実性を**意味しません**。
- プロトタイプの操作や Figma URL / API によるファイル取得には非対応です。呼び出し側が `.fig` バイトを提供します。
- このパッケージは開発中です。Auto Layout、エフェクト、テキスト、コンポーネントは近似または省略されます。公開テスト前に `.fig` 素材の使用許諾を確認してください。

## 連携：Web ページ → Figma → GE

2 つのパッケージにワンクリックの連携はありません。先に `html2figma` で `.fig` バイトを生成し、前節の手順でデコード・変換します。各段階に診断と制限があり、
誤差は積み重なります。重要なページでは `validation` と `issues` を個別に確認し、GE Runtime でも目視してください。連携前に代表的なページで
`.fig` を `decodeFigFile` が読み取れることを確認します。

リアルタイムで試すにはワークベンチの `/html2figma` と `/figma2ge` を使用します。[ローカルワークベンチ](../playground/)を参照してください。
