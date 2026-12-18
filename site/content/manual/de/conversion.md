# Konvertierungspfade

Design Bridge umfasst acht eigenständige Pakete für Animationsmodelle, Designdateien und Shader. Wählen Sie den Pfad nach Eingabe und Ziel;
nicht jedes Material muss zuerst nach Animation IR konvertiert werden.

## Funktionsübersicht

| Paket | Konvertierungsrichtung | Hauptzweck |
| --- | --- | --- |
| `@galacean/animation-ir` | Quellunabhängiges 2D-Animationsmodell | Typen, Keyframes und Validierung; einzige maßgebliche IR-Definition |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Import und Export unterstützter Lottie-Ebenen und Animationen |
| `@galacean/svg2ir` | SVG → IR / GE / statische Ebenen | Vektorimport, Szenenausgabe, Text- und Bildebenen |
| `@galacean/ge-ir` | GE ↔ IR | Galacean Effects JSONScene lesen und erzeugen |
| `@galacean/dsl-ir` | DSL ↔ IR | Editierbare Darstellung, Validierung und treue Rekonstruktion |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene, Zwischenablage und `.fig`-Dateien erzeugen |
| `@galacean/figma2ge` | Figma `.fig` → GE | Designdateien dekodieren und GE-Szenen erzeugen; in Entwicklung |
| `@galacean/shader2ge` | GLSL-Fragment-Shader → GE | Vollbildmaterialien, Texturen und Zeitachsen kapseln |

Pfeile zeigen angebotene Richtungen, keine garantierte Verlustfreiheit aller Funktionen. Diagnosen, Erhaltungsdaten und Zielumgebung bestimmen das tatsächliche Ergebnis.

## Eingaben nach IR

Lottie verwendet [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) und GE [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Die Diagnosen jedes Ergebnisses beschreiben normalisierte, verworfene oder nicht unterstützte Semantik.

## GE, IR und DSL in beide Richtungen bearbeiten

Jeder Abschnitt von `GE ↔ IR ↔ DSL` hat eine eigene API:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

GE- und DSL-Konverter sind voneinander unabhängig; Anwendungen kombinieren sie explizit über IR. Speichern Sie DSL und `IRToDSLPreservedData`
als Paar. GE-spezifische Semantik verwaltet `GEToIRPreservedData`. Bidirektionale Konvertierung garantiert keine vollständige Rekonstruktion nach beliebigen Änderungen.

Beim Platzieren bestehender Partikelsysteme in einer neuen Komposition nimmt `convertDSLToIR` die `particleSources` entgegen und gibt `sourceInstances` zurück;
übergeben Sie das ursprüngliche GE-Importergebnis und die ID-Zuordnung über `sources` an `convertIRToGE`.
Platzierungsanforderungen und vollständige Beispiele stehen im [DSL-Bearbeitungsleitfaden](../dsl-editing/).

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

GE-Ausgabe ist JSONScene und kann an einen kompatiblen Galacean Effects Player übergeben werden. Den vollständigen Ablauf beschreibt [Bearbeitung mit Wiedergabetreue](../fidelity-editing/).

Das [Geschenkbox-Beispiel mit KiwiBeat](../kiwi-beat/) zeigt den Export derselben DSL nach Lottie und GE.

## HTML / CSS nach Figma

Um Designdaten aus Webseiten zu rekonstruieren, verwenden Sie `@galacean/html2figma` ohne Animation IR.
Es extrahiert gerendertes Layout, Text, Bilder und unterstützte Stile und erzeugt Figma Scene, Zwischenablageinhalte oder `.fig`-Dateien.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Prüfen Sie `result.validation` vor der Verwendung von `result.bytes`. Der Wurzeleinstieg ist für Node.js und benötigt Playwright Chromium;
im Browser erfolgt die Extraktion über `@galacean/html2figma/browser` und die Ausgabe über `/browser/file` oder `/browser/clipboard`.
HTML-Strings, Document und virtuelle Projekte beziehungsweise ZIP-Dateien mit Ressourcen haben unterschiedliche Einstiegspunkte; siehe
[html2figma API](../../api/?package=html2figma).

Der `.fig`-Export verwendet standardmäßig Snapshot-Layouts. Der Browserexport unterstützt kodierte Glyphenpfade und verlangt standardmäßig vollständige Glyphen für sichtbaren Text;
stellen Sie Schriftbytes oder Local Font Access bereit. Standardwerte beider Umgebungen, Schriftkonfiguration und Zwischenablageabläufe beschreibt [Designdateien und Webseiten](../design-to-ge/).

Dies ist ein Seitensnapshot. JavaScript-Interaktionen, CSS-Animationszeitachsen und Anwendungslogik werden nicht zu Figma-Verhalten.
Text bleibt editierbar, aber Schriften, Ressourcen und CSS-Unterstützung beeinflussen das Ergebnis. Der Aufrufer kontrolliert Skripte sowie Netzwerk- und Dateizugriffe;
deaktivierte Skripte oder ein Offline-Netzwerk isolieren lokale Dateien nicht vollständig.

## Figma-Designdateien nach GE

Um `.fig` in die Animationslaufzeit zu integrieren, verwenden Sie das unabhängige `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` enthält die vom Aufrufer bereitgestellten Bytes der `.fig`-Datei. Prüfen Sie `result.issues` und übergeben Sie anschließend `result.scene` an einen kompatiblen Player.
Das Paket ist noch in Entwicklung. Teile von Layouts, Effekten, Texten und Komponenten werden angenähert oder ausgelassen. Figma-URL-/API-Abrufe sind nicht enthalten.
Es verwendet das paketinterne Figma IR und nicht Animation IR.

Für `HTML / CSS → Figma → GE` muss die Anwendung beide Pakete explizit verketten. Das ist keine verlustfreie Ein-Klick-Konvertierung von Webseiten zur Laufzeit.
Siehe [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## GLSL-Shader nach GE

Für vorhandene prozedurale Effekte erzeugt `@galacean/shader2ge` direkt GE JSONScene, ohne den Umweg über IR.
Es akzeptiert Fragment-Shader mit GE-typischem `main()` oder `mainImage` und erzeugt Vollbild-Quad, Shader, Materialien und Zeitachse.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

Prüfen Sie vor der Verwendung von `result.scene` die `result.diagnostics`. Die Konvertierung benötigt keinen Player; die Wiedergabe erfordert eine kompatible GE Runtime
und WebGL 1.0. Unterstützte Bildtexturen und manche Uniforms sind konfigurierbar; nicht unterstützte Werte können Warnungen oder Ersatzwerte auslösen.

Die Konvertierung zielt auf einen einzelnen Fragment-Shader-Durchlauf über feste Vollbildgeometrie. GLSL ES 3.0, eigene Vertex-Shader,
Feedback-Puffer und Mehrpass-Orchestrierung werden nicht unterstützt. Sie ersetzt keine GPU-Kompilierung oder Laufzeitvalidierung.
Siehe [shader2ge API](../../api/?package=shader2ge).

## Kombinieren und prüfen

Wählen Sie zuerst Eingabe und Ziel und installieren Sie die benötigten Pakete. Bewahren Sie Diagnosen und gekoppelte Sidecars auf und prüfen Sie Schriften, Ressourcen und
Laufzeitumgebung des Ziels. Strukturelle Gültigkeit garantiert keine Pixelgleichheit. Alle Laufzeitgrenzen stehen unter [Laufzeitumgebungen und Grenzen](../runtime-and-limits/).
