# Lottie und SVG importieren

Dieses Kapitel zeigt die beiden häufigsten Animationseingaben in der Reihenfolge Eingabe → IR → Validierung → Ausgabe. Danach können Sie Lottie oder SVG in
Galacean Effects (GE)-Szenen konvertieren und die Diagnosen lesen.

## Lottie → IR → GE

`@galacean/lottie-ir` akzeptiert ein Lottie-JSON-Objekt oder einen serialisierten String. Die Konvertierung ist synchron und löst bei Fehlern `LottieConverterError` aus.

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

- `resourceBaseUrl` muss absolut sein, um relative Bild- und Schriftpfade aus Lottie aufzulösen. Externe Ressourcen werden bei der Konvertierung nicht heruntergeladen.
- Jeder Eintrag in `diagnostics` enthält `action` (`normalized`, `approximated`, `dropped`, `unsupported`) und einen JSON-Pfad,
  um angenäherte oder verworfene Funktionen zu lokalisieren.
- `convertIRToGE` liefert `scene` (GE JSONScene), `diagnostics` und `itemLayerIds` (Zuordnung zwischen GE-Elementen und IR-Ebenen).

### ZIP mit Ressourcen

Material wird häufig als ZIP geliefert. Extrahieren Sie zuerst JSON und Ressourcen und übergeben Sie sie dann dem Konverter. Ressourcen im ZIP werden zu Data URLs.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Statischer gefüllter Punkttext mit eingebetteten `chars` kann zu Vektor-Shape-Ebenen werden. Glyphenkonturen bleiben erhalten, die Textbearbeitbarkeit entfällt.
Fehlende oder nicht unterstützte Glyphen fallen auf Schrifttext zurück und melden `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Autorenmasken unterstützen eine Teilmenge geordneter, geschlossener, statischer, vollständig deckender add/subtract/intersect-Pfade. Ein nicht unterstützter Eintrag verwirft den gesamten Maskensatz
und meldet `LOTTIE_UNSUPPORTED_MASK`. IR kann Luminanzmasken erhalten, die GE nicht exportieren kann. Lesen Sie daher Import- und GE-Exportdiagnosen.

## SVG → GE

`@galacean/svg2ir` bietet [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) zum Konvertieren eines SVG-Strings in eine GE-Szene.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` ist GE JSONScene; `warnings` listet verworfene oder herabgestufte SVG-Funktionen. Bei statischem SVG bestimmt `durationSeconds` die Anzeigedauer;
SVG mit SMIL folgt seinem Aktivierungsintervall. Der Kontext `splitSVG` erhält SVG-spezifische Daten und verwendet das bereits geparste IR wieder, statt die Quelle erneut zu parsen.

### Nur IR

Für weitere IR-Bearbeitungen rufen Sie [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) auf. Das Ergebnis ist
`{ ir, warnings }`. Anschließend können Sie mit `convertIRToGE` oder `convertIRToDSL` fortfahren.

### Statische Ebenen exportieren

Für Design- und Text-/Bildzerlegung verwenden Sie `convertSVGToLayers`, das ein Promise zurückgibt:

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

`size` enthält die Leinwandmaße, `data` die Bild- und Textebenen. `loadImage` liefert Rohbytes und MIME-Typ, nicht Base64, und eignet sich für authentifizierte Bilder. Ohne Angabe wird `fetch` verwendet; eingebettete Data URLs müssen nicht geladen werden.
Die Callback-Signatur steht unter [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/).

- Erstellen Sie Ebenen in der Reihenfolge des Arrays `data`, um die Zeichenreihenfolge zu erhalten. Nativer SVG-Text bleibt editierbar; Text in Bildern wird nicht erkannt. Ebenengrenzen verwenden Leinwandpixel.
- Browser können eigenständige statische Grafiken als transparente PNGs rasterisieren, einschließlich unterstützter Verläufe, Filter, Muster, Beschneidungen und Masken.
  Gruppeneffekte können Untergrafiken zusammenführen; nativer Text und Bilder bleiben separat erhalten.
- Rasterisierung benötigt SVG-, Canvas- und Bildunterstützung. Node-Exporte melden nicht rasterisierbare Grafiken. Gemischte Gruppen mit nativem Text/Bildern oder externen Zeichenressourcen lassen sich nicht immer rasterisieren.
- `rasterScale` ist standardmäßig `2` und ändert nur die Rasterauflösung, nicht die Anzeigegröße. Das Arbeitsraster ist auf 16 Millionen Pixel begrenzt.
  Rasterisierte Vektorgeometrie ist nicht editierbar; von normal abweichende Mischmodi werden mit Warnung herabgestuft.
- Der statische Export entfernt SMIL-Animationselemente und tastet keine Animationsframes ab. `strict: true` weist nicht unterstützte Funktionen und Stilherabstufungen zurück; erfolgreiche Rasterisierung erzeugt nur einen Hinweis.

Diese Rasterisierung gehört zur statischen Ebenenausgabe und erweitert SVG → IR → GE nicht um Filter- oder Musterunterstützung.

## Diagnosen lesen

| Feld | Bedeutung | Empfehlung |
| --- | --- | --- |
| `info` + `normalized` | Quellsemantik normalisiert | Normalerweise keine Maßnahme nötig |
| `warning` + `approximated` | Effekt angenähert | Visuell im Zielplayer prüfen |
| `warning` + `dropped` | Funktion verworfen | Visuelle Auswirkung bewerten und Material gegebenenfalls ändern |
| `warning` + `unsupported` | Quellfunktion nicht unterstützt | Im Design ändern oder anderen Pfad wählen |

Diagnosen sind direkte Belege für Formatunterschiede. Protokollieren Sie sie vor dem Speichern oder Veröffentlichen und prüfen Sie repräsentative Frames stichprobenartig.
Lesen Sie [Konvertierungspfade](../conversion/) für die übrigen sechs Pakete oder [Bewährte Verfahren](../best-practices/).
