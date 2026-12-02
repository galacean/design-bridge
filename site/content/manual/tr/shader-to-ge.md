# Gölgelendiriciden GE'ye kılavuz

`@galacean/shader2ge`, GLSL parça gölgelendiricisini sabit tam ekran Quad, tek geçiş ve zaman çizelgesiyle oynatılabilir GE sahnesine sarar.
Bu bölüm iki girdi biçimi, uniform/doku, tanı yönetimi ve oynatmayı kapsar.

## İki girdi biçimi

### GE yerel biçimi: `main()`

Sabit köşe gölgelendiricisi `vUV` (0..1 UV) ve `vTime` (zaman) üretir. Kullanmak için ilgili `varying` bildirimlerini yazın:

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

`uResolution` yalnızca bildirilirse atanır; değeri `previewSize` ile gelir, biçimi `{ x: width, y: height, z: 1, w: 0 }` şeklindedir.
Bildirilen `uniform float uTime`, `vTime` varying'e çevrilir. Boyutu `previewSize` ile ayarlayın;
çözünürlük dış atamaları değiştirilir ve `UNIFORM_OVERRIDE_IGNORED` raporlanır.

### `mainImage`: ShaderToy tarzı

`mainImage` girdisi otomatik `iTime`, `iResolution` ve kullanılan `iChannel0`–`iChannel3` değerlerini alır; dönüştürücü `main()` üretir:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

İkisi de **WebGL 1.0 / GLSL ES 1.0** sözdizimi ister: `varying`, `gl_FragColor`, `texture2D()`;
`#version 300 es`, ES 3.0 fragment girdi/çıktıları ve `texture()` desteklenmez;
`mainImage` işlevinin `in`/`out` parametreleri geçerli ES 1.0 sözdizimidir.

## Dönüşüm seçenekleri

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

| Seçenek | Açıklama | Varsayılan |
| --- | --- | --- |
| `sceneName` | Sahne adı | `ShaderScene` |
| `duration` | Süre (saniye) | 5 |
| `endBehavior` | Bitiş davranışı | restart |
| `previewSize` | Önizleme boyutu `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Dış uniform değerleri | yok |
| `channelTextures` | `iChannel*` resim dokuları | yok |

Sonuç `scene` (GE JSONScene), `uniforms` (parametre paneli için tanınan bildirimler) ve `diagnostics` içerir.

## Uniform eşlemesi

| GLSL türü | Dış değer | Açıklama |
| --- | --- | --- |
| `float` | `number` | `materials[].floats` içine yazılır |
| `int` | Sonlu tamsayı | `ints` içine yazılır |
| `vec4` | `{x,y,z,w}` veya `{r,g,b,a}` | İlki vektör, ikincisi renk |
| `sampler2D` | `{ url, ... }` | Resim, doku ve materyal başvuruları |
| `vec2` / `vec3` | — | Yalnız bildirim tanınır; `UNIFORM_VECTOR_SIZE_UNSUPPORTED` bildirir |

2B/3B vektör için `vec4` kullanıp gölgelendiricide `.xy` / `.xyz` okuyun.
Aynı kanal için `uniformOverrides` ve `channelTextures` verilirse `uniformOverrides` önceliklidir.
Dokular yalnız resim URL'si kabul eder; eksik veya geçersizse beyaza döner ve uyarı verir.

## Tanı yönetimi

`ShaderDiagnostic`; kararlı `code`, `severity` (`warning` veya `error`), mesaj ve isteğe bağlı yol içerir.
Dönüştürücü hata fırlatmak yerine sahne döndürmeye çalışır; **oynatmadan önce error kontrol edin**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Yaygın kodlar: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (giriş yok), `SHADER_VERSION_UNSUPPORTED` (ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (ad bildirimle eşleşmiyor), `TEXTURE_FALLBACK_USED` (doku geri dönüşü), `OPTION_*_INVALID` (seçenek varsayılanla değişti).

## Oynatma

Dönüşüm oynatıcı gerektirmez. Oynatmak için GE Player:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Sayfadan ayrılırken veya sahne değiştirilirken: player.dispose();
```

Dönüştürücü giriş, uniform ve JSONScene başvurularını kontrol eder; tam GLSL derlemesi yapmaz. Sözdizimi ve cihaza özgü WebGL sınırları yalnız
gerçek çalışmada ortaya çıkar; hedef cihazda deneyin.

## Sınırlar

- Sabit tam ekran geometride tek geçiş; özel köşe gölgelendiricisi, geri besleme tamponu ve çoklu geçiş yoktur.
- Video, küp veya ikili dokular desteklenmez.
- Uniform dizileri ve matrisleri desteklenmez.

Canlı ayar/önizleme için tezgâhta `/shader2ge` açın; bkz. [yerel çalışma tezgâhı](../playground/).
