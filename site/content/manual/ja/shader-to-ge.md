# Shader から GE へのガイド

`@galacean/shader2ge` は GLSL フラグメントシェーダーを、固定の全画面 Quad、単一パス、タイムラインを持つ再生可能な GE シーンに変換します。
入力の 2 形式、uniform とテクスチャ、診断の処理、再生について説明します。

## 2 つの入力形式

### GE ネイティブ：`main()`

固定頂点シェーダーは `vUV`（0..1 の UV）と `vTime`（時間）を出力します。使用するには対応する `varying` を宣言します。

```glsl
precision highp float;
varying vec2 vUV;
varying float vTime;
uniform vec4 uResolution;

void main() {
  vec2 uv = vUV;
  uv.x *= uResolution.x / uResolution.y;
  gl_FragColor = vec4(uv, abs(sin(vTime)), 1.0);
}
```

`uResolution` は宣言時のみ設定され、値は `previewSize` から取得します。形式は `{ x: width, y: height, z: 1, w: 0 }` です。
宣言された `uniform float uTime` は `vTime` varying に書き換えられます。サイズは `previewSize` で設定します。
外部からの解像度の指定は置き換えられ、`UNIFORM_OVERRIDE_IGNORED` が報告されます。

### `mainImage`：ShaderToy 形式

`mainImage` 入力には `iTime`、`iResolution`、実際に使用する `iChannel0`–`iChannel3` が自動的に与えられ、コンバーターが `main()` を生成します。

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

両形式とも **WebGL 1.0 / GLSL ES 1.0** の記法、`varying`、`gl_FragColor`、`texture2D()` を使用します。
`#version 300 es`、ES 3.0 のフラグメント入出力宣言、`texture()` には対応していません。
`mainImage` の `in`/`out` 関数引数は有効な ES 1.0 構文です。

## 変換オプション

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(fragmentSource, {
  sceneName: 'Aurora',
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5, uTint: { r: 0.2, g: 0.6, b: 1, a: 1 } },
  channelTextures: { iChannel0: { url: 'https://cdn.example.com/noise.png' } },
});
```

| オプション | 説明 | 既定値 |
| --- | --- | --- |
| `sceneName` | シーン名 | `ShaderScene` |
| `duration` | 長さ（秒） | 5 |
| `endBehavior` | 終了時の動作 | restart |
| `previewSize` | プレビューサイズ `[width, height]` | `[512, 512]` |
| `uniformOverrides` | 外部からの値指定 | なし |
| `channelTextures` | `iChannel*` の画像テクスチャ | なし |

結果には `scene`（GE JSONScene）、`uniforms`（パラメーターパネルの生成に利用できる検出済み宣言）、`diagnostics` が含まれます。

## Uniform のマッピング

| GLSL 型 | 外部値 | 説明 |
| --- | --- | --- |
| `float` | `number` | `materials[].floats` に書き込み |
| `int` | 有限の整数 | `ints` に書き込み |
| `vec4` | `{x,y,z,w}` または `{r,g,b,a}` | 前者はベクトル、後者は色として書き込み |
| `sampler2D` | `{ url, ... }` | 画像、テクスチャ、マテリアルの参照を生成 |
| `vec2` / `vec3` | — | 宣言の検出のみ。`UNIFORM_VECTOR_SIZE_UNSUPPORTED` を報告 |

2 次元または 3 次元ベクトルを渡す場合は `vec4` を使い、シェーダーで `.xy` / `.xyz` を読み取ります。
同じチャンネルに `uniformOverrides` と `channelTextures` の両方を設定した場合は `uniformOverrides` が優先されます。
テクスチャは画像 URL のみを受け付けます。欠落または無効な場合は白にフォールバックし、警告を報告します。

## 診断の処理

`ShaderDiagnostic` は安定した `code`、`severity`（`warning` または `error`）、メッセージ、任意のパスを持ちます。
コンバーターは例外を投げるよりもシーンの返却を試みるため、**再生前に error を必ず確認します**。

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

主な code：`SHADER_MAIN_MISSING`、`SHADER_OUTPUT_MISSING`（エントリー欠落）、`SHADER_VERSION_UNSUPPORTED`（ES 3.0 の使用）、
`UNIFORM_OVERRIDE_UNKNOWN`（指定名と宣言の不一致）、`TEXTURE_FALLBACK_USED`（テクスチャのフォールバック）、`OPTION_*_INVALID`（オプションを既定値に置換）。

## 再生

変換自体にプレイヤーは不要です。再生には GE Player を使用します。

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// ページのアンマウント時やシーンの置換時：player.dispose();
```

コンバーターが検査するのはエントリー、uniform、JSONScene の参照のみで、GLSL の完全なコンパイルは行いません。構文エラーや機器固有の WebGL 制限は
実際のランタイムで初めて判明するため、対象機器で再生確認してください。

## 制限

- 単一パスのフラグメントシェーダーと固定の全画面ジオメトリのみ。独自の頂点シェーダー、フィードバックバッファー、マルチパス描画には非対応です。
- 動画、キューブ、バイナリのテクスチャには非対応です。
- uniform の配列と行列には非対応です。

ブラウザーで値を調整しながらプレビューするには、ワークベンチの `/shader2ge` を開きます。[ローカルワークベンチ](../playground/)を参照してください。
