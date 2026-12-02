# Shader zu GE

`@galacean/shader2ge` kapselt GLSL-Fragment-Shader als abspielbare GE-Szenen mit festem Vollbild-Quad, einem Renderdurchlauf und Zeitachse.
Dieses Kapitel behandelt zwei Eingabeformate, Uniforms und Texturen, Diagnosen und Wiedergabe.

## Zwei Eingabeformate

### Natives GE: `main()`

Der feste Vertex-Shader gibt `vUV` (UV von 0 bis 1) und `vTime` (Zeit) aus. Deklarieren Sie die entsprechenden `varying`, um sie zu verwenden:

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

`uResolution` wird nur bei Deklaration gesetzt, aus `previewSize` und in der Form `{ x: width, y: height, z: 1, w: 0 }`.
Deklariertes `uniform float uTime` wird zum Varying `vTime` umgeschrieben. Die Größe setzen Sie mit `previewSize`;
externe Auflösungszuweisungen werden ersetzt und melden `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: ShaderToy-Stil

`mainImage` erhält automatisch `iTime`, `iResolution` und tatsächlich verwendete `iChannel0`–`iChannel3`. Der Konverter erzeugt `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Beide Formate müssen **WebGL 1.0 / GLSL ES 1.0** verwenden: `varying`, `gl_FragColor` und `texture2D()`;
`#version 300 es`, ES-3.0-Fragment-Ein-/Ausgabedeklarationen und `texture()` werden nicht unterstützt.
`mainImage` darf die Funktionsparameter `in`/`out` verwenden; sie sind gültige ES-1.0-Syntax.

## Konvertierungsoptionen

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

| Option | Beschreibung | Standard |
| --- | --- | --- |
| `sceneName` | Szenenname | `ShaderScene` |
| `duration` | Dauer in Sekunden | 5 |
| `endBehavior` | Verhalten am Ende | restart |
| `previewSize` | Vorschaugröße `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Externe Werte | Keine |
| `channelTextures` | Bildtexturen für `iChannel*` | Keine |

Das Ergebnis enthält `scene` (GE JSONScene), `uniforms` (erkannte Deklarationen zum Erzeugen einer Parameteroberfläche) und `diagnostics`.

## Uniform-Zuordnung

| GLSL-Typ | Externer Wert | Beschreibung |
| --- | --- | --- |
| `float` | `number` | Wird in `materials[].floats` geschrieben |
| `int` | Endliche Ganzzahl | Wird in `ints` geschrieben |
| `vec4` | `{x,y,z,w}` oder `{r,g,b,a}` | Erstes wird Vektor, zweites Farbe |
| `sampler2D` | `{ url, ... }` | Erzeugt Bild-, Textur- und Materialreferenzen |
| `vec2` / `vec3` | — | Erkennt nur Deklarationen und meldet `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Für zwei- oder dreidimensionale Vektoren verwenden Sie `vec4` und lesen im Shader `.xy` / `.xyz`.
Sind für denselben Kanal `uniformOverrides` und `channelTextures` gesetzt, hat `uniformOverrides` Vorrang.
Texturen akzeptieren nur Bild-URLs; fehlende oder ungültige Werte erzeugen eine weiße Ersatztextur mit Warnung.

## Diagnosen behandeln

`ShaderDiagnostic` enthält stabile `code`, `severity` (`warning` oder `error`), eine Nachricht und einen optionalen Pfad.
Der Konverter versucht, eine Szene statt einer Ausnahme zurückzugeben. Daher **müssen Fehler vor der Wiedergabe geprüft werden**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Häufige Codes: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (fehlender Einstieg), `SHADER_VERSION_UNSUPPORTED` (ES 3.0 verwendet),
`UNIFORM_OVERRIDE_UNKNOWN` (Wertname passt nicht zur Deklaration), `TEXTURE_FALLBACK_USED` (Ersatztextur), `OPTION_*_INVALID` (Option durch Standardwert ersetzt).

## Wiedergabe

Die Konvertierung benötigt keinen Player. Zur Wiedergabe verwenden Sie GE Player:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Beim Verlassen der Seite oder Wechseln der Szene: player.dispose();
```

Der Konverter prüft nur Einstieg, Uniforms und JSONScene-Referenzen; er kompiliert GLSL nicht vollständig. Syntaxfehler und gerätespezifische WebGL-Grenzen zeigen sich erst
zur Laufzeit. Testen Sie daher auf dem Zielgerät.

## Grenzen

- Einzelner Fragment-Shader-Durchlauf über feste Vollbildgeometrie; keine eigenen Vertex-Shader, Feedback-Puffer oder Mehrpass-Renderings.
- Keine Video-, Würfel- oder Binärtexturen.
- Keine Uniform-Arrays oder -Matrizen.

Für Parameteranpassung und Live-Vorschau öffnen Sie die Werkbankseite `/shader2ge`; siehe [Lokale Werkbank ausprobieren](../playground/).
