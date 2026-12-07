# Lottie と SVG の取り込み

「入力 → IR → 検証 → 出力」の順に、主な 2 種類のアニメーション入力を説明します。Lottie や SVG を
Galacean Effects（GE）シーンに変換し、診断を読む方法を学べます。

## Lottie → IR → GE

`@galacean/lottie-ir` は Lottie JSON オブジェクトまたはシリアライズ文字列を受け付けます。変換は同期的で、失敗時は `LottieConverterError` を投げます。

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` は絶対 URL が必須で、Lottie 内の相対画像・フォントパスを解決します。変換中に外部リソースをダウンロードしません。
- `diagnostics` の各項目には `action`（`normalized`、`approximated`、`dropped`、`unsupported`）と JSON パスがあり、
  近似または破棄された機能を特定できます。
- `convertIRToGE` は `scene`（GE JSONScene）、`diagnostics`、`itemLayerIds`（GE 要素と IR レイヤーの対応）を返します。

### リソース付き ZIP

素材は通常 ZIP で提供されます。先に JSON とリソースを抽出してから変換します。同梱リソースは Data URL になります。

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

埋め込み `chars` を持つ静的な塗りつぶしポイントテキストは、グリフ輪郭を保持するベクトル Shape レイヤーに変換できますが、テキストの編集性は失われます。
欠落または非対応のグリフはフォントテキストへフォールバックし、`LOTTIE_UNSUPPORTED_TEXT_GLYPHS` を報告します。
作者のマスクは、順序付き、閉じた静的・完全不透明の add/subtract/intersect パスの部分集合に対応します。非対応項目があるとマスク全体を破棄し、
`LOTTIE_UNSUPPORTED_MASK` を報告します。IR は GE が出力できない輝度マスクも保持できるため、取り込みと GE 出力の両診断を確認します。

## SVG → GE

`@galacean/svg2ir` の [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) は SVG 文字列を GE シーンに変換します。

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` は GE JSONScene、`warnings` は破棄・簡略化した SVG 機能の一覧です。静的 SVG の表示時間は `durationSeconds` で決まり、
SMIL 付き SVG はその有効区間を使います。`splitSVG` コンテキストを渡すと SVG 固有データを保持し、解析済み IR を再利用して再解析を避けられます。

### IR のみが必要な場合

IR で編集を続けるには [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) を呼びます。結果は
`{ ir, warnings }` です。続けて `convertIRToGE` または `convertIRToDSL` を呼べます。

### 静的レイヤー出力

デザインや画像・テキスト分離には Promise を返す `convertSVGToLayers` を使用します。

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` はキャンバスの幅と高さ、`data` は画像・テキストレイヤー一覧です。`loadImage` は生バイトと MIME 型（Base64 ではない）を返し、認証付き画像に適します。省略時は `fetch` を使い、埋め込み Data URL は読み取り不要です。
コールバックの型は [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/) を参照してください。

- `data` の配列順にレイヤーを作成して painter order を保ちます。ネイティブ SVG テキストは編集可能で、画像内文字は認識しません。境界はキャンバスのピクセル単位です。
- ブラウザーでは自己完結する静的図形を透過 PNG にベイクでき、対応するグラデーション、フィルター、pattern、クリップ、マスクを含みます。
  グループ効果は子図形を結合することがあります。ネイティブテキストと画像は独立して残ります。
- ベイクには SVG、Canvas、画像対応が必要です。Node はベイクできない図形を報告します。ネイティブ文字・画像の混合グループや外部描画資源はベイクできない場合があります。
- `rasterScale` の既定は `2` で、表示サイズを変えずにラスタ解像度だけを変えます。作業ラスタ上限は 1600 万ピクセルです。
  ベイク後のベクトル形状は編集できず、normal 以外の合成モードは簡略化され警告されます。
- 静的出力は SMIL アニメーション要素を除去し、フレームをサンプリングしません。`strict: true` は非対応機能とスタイルの簡略化を拒否しますが、ベイク成功は通知のみです。

このベイク機能は静的レイヤー出力専用で、SVG → IR → GE にフィルターや pattern 対応が追加されるわけではありません。

## 診断の読み方

| フィールド | 意味 | 推奨対応 |
| --- | --- | --- |
| `info` + `normalized` | ソースの意味を標準化 | 通常は対処不要 |
| `warning` + `approximated` | エフェクトを近似 | 対象プレイヤーで目視確認 |
| `warning` + `dropped` | 機能を破棄 | 見た目への影響を評価し必要なら素材を変更 |
| `warning` + `unsupported` | ソース機能が非対応 | デザイン側で変更、または別経路を使う |

診断は形式差異を直接示す証拠です。保存・公開前にログへ記録し、代表フレームを抜き取り確認します。
残り 6 パッケージは[変換経路](../conversion/)、推奨手順は[ベストプラクティス](../best-practices/)を参照してください。
