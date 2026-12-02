# Designdateien und Webseiten

Dieses Kapitel behandelt zwei von Animation IR unabhängige Richtungen: HTML/CSS → Figma (`@galacean/html2figma`) und Figma `.fig` → GE (`@galacean/figma2ge`).
Sie müssen beide explizit verketten; es gibt keinen verlustfreien Ein-Klick-Pfad.

## HTML / CSS → Figma

### Einstieg auswählen

| Umgebung | Importpfad | Beschreibung |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` oder `/node` | Playwright Chromium; Zugriff auf lokale Dateien |
| Browser | `@galacean/html2figma/browser` | iframe und `Document`, ohne Node.js |
| Browser-ZIP | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Browserausgabe | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Zwischenablage und `.fig`-Download |

### Node.js: HTML-Datei → `.fig`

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

Führen Sie zuerst `pnpm exec playwright install chromium` im verwendenden Projekt aus. `extractSceneDocument` erhält die Extraktionsdiagnosen;
`extractScene` liefert nur den Szenenwurzelknoten. Beide akzeptieren einen HTML-String, wenn ihr zweiter Parameter `true` ist.
Fehlgeschlagene Strukturvalidierung löst bei der Dateierzeugung eine Ausnahme aus. Prüfen Sie auch bei Erfolg die zurückgegebenen Warnungen.

### Browser: HTML-String oder ZIP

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

Dieses reine Formenbeispiel benötigt keine Schriftkonfiguration. Ein über die Dateiauswahl erhaltenes ZIP-`file` kann lokale CSS-, Bild- und Schriftdateien liefern:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Fehlende Projektressourcen werden in `diagnostics` als `RESOURCE_NOT_FOUND` gemeldet. Verwenden Sie anschließend dasselbe `createFigmaFileFromSceneDocuments`
zum Export von `projectDocument`. Der Node-Wurzeleinstieg bietet ein eigenes `extractSceneDocumentFromProject`.

### Layout, Schriften und Zwischenablage

`.fig` verwendet standardmäßig `layoutMode: 'snapshot'` und erhält gemessene Positionen und Maße. `layoutMode: 'auto-layout'` leitet ein umfließendes Layout ab,
was das Aussehen verändern kann. Die Zwischenablageerzeugung leitet Auto Layout ab.

Der Browser kann echte Glyphenpfade kodieren. Stellen Sie Schriftbytes passend zum gerenderten CSS bereit oder verwenden Sie in unterstützten Chromium-Browsern
Local Font Access mit Benutzerfreigabe über HTTPS / localhost. `localFontAccess` unterstützt `auto` (Standard), `disabled` und `required`.
Wenn die Schrift bereits als `fontBytes` vorliegt:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

Das Dokument muss dieselbe Schriftfamilie, Stärke und Stil verwenden. Laden Sie CSS-Schriften vor der Extraktion.

| `.fig`-Exportumgebung | Standard bei fehlenden Glyphen für sichtbaren Text | Option |
| --- | --- | --- |
| Node.js | Warnung; eventuell Platzhalterglyphen | `requireTextGlyphs: true` lehnt fehlende Glyphen ab |
| Browser | Fehlende erforderliche Glyphen werden abgelehnt | `requireTextGlyphs: false` erlaubt editierbaren Textersatz |

Das Zulassen von Ersatz garantiert weder Sichtbarkeit in Figma noch identisches Layout. Farbige Emojis in horizontalem LTR-Text können als Bilder erfasst werden;
mit `rasterizeSyntheticText: true` lassen sich beim Extrahieren auch unterstützte synthetische Browser-Schriftstile als Bilder erfassen. Dies meldet `TEXT_RASTERIZED`;
diese Textabschnitte sind danach nicht mehr editierbar.

Bereiten Sie Zwischenablagedaten zuerst vor und schreiben Sie sie dann im Klick-Callback eines Buttons:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` ist ein anwendungseigener Button. Schreiben erfordert weiterhin Zwischenablageberechtigung und einen sicheren Kontext.
Nodes `createCurrentFigmaClipboard` bereitet Daten asynchron vor; das eigentliche Schreiben übernimmt die Hostanwendung.

### Sicherheitsrichtlinien

HTML-Extraktion führt nicht oder nur teilweise vertrauenswürdige Inhalte aus:

| Richtlinie | Werte | Bedeutung |
| --- | --- | --- |
| Browser `scriptPolicy` | `disabled` / `sandboxed` (Standard) / `trusted` | Keine Ausführung / isoliertes iframe / Aufruferberechtigungen |
| Node `scriptPolicy` | `trusted` (Standard) / `disabled` | Eingabeskripte ausführen oder nicht |
| Node `networkPolicy` | `allow` (Standard) / `offline` | HTTP(S)-Anfragen blockieren oder nicht |
| Node `maxInputBytes`, `timeoutMs` | Standard 10 MiB, 30 Sekunden | Größe der HTML-Eingabe und Extraktionsfrist |
| Browser `timeoutMs`, `signal` | Standard 60 Sekunden, optional `AbortSignal` | Extraktionsfrist und Abbruch; keine Option `maxInputBytes` |

Nodes Offline-Modus isoliert lokale Dateizugriffe **nicht** und kontrolliert keine spätere Datei-/Zwischenablageerzeugung.
Browser-`disabled` deaktiviert nur Skripte, nicht Bild-/Schriftanfragen. Auch Sandbox-Skripte können weiterhin externe Ressourcen anfordern.
Verarbeiten Sie nicht vertrauenswürdige Seiten in isolierten Prozessen mit Betriebssystemgrenzen für Dateien, Netzwerk und Ressourcen. Betten Sie keine Geheimnisse oder internen Dienstadressen in Seiten ein.

### Validierung und erwartete Ergebnisse

- Die Erzeugung prüft ZIP-Einträge, Knotenreferenzen, Blob-Indizes, Bild-Hashes und weitere Strukturen. Prüfen Sie unbedingt `validation`.
- Bestehendes `.fig` lässt sich vom Repository-Stamm mit `make verify-fig FILE="/absolute/path/design.fig"` strukturell prüfen.
- Das Ergebnis ist ein **Seitensnapshot**. Unterstützter Text ist editierbar, JS-Interaktionen, CSS-Animationen und Anwendungslogik werden nicht rekonstruiert. Flex/Grid, Verläufe, Schatten, Unschärfe und Tabellenrahmen werden nur teilweise abgebildet.
- Inline-SVG, lesbare Canvas-Pixel und statische Video-Poster können als Bilder erfasst werden, laufende Videoframes nicht.
  `IMAGE_CAPTURE_MISSING` und `BACKGROUND_IMAGE_CAPTURE_MISSING` helfen, fehlende Pixel zu lokalisieren.
- Browser und Node erzeugen Glyphen, aber Schriftauflösung, Formung, Ersatz und Berechtigungen können abweichen. Komplexe Schrift, Schriftmischungen, RTL- oder Vertikaltext stimmen möglicherweise nicht mit der Quelle überein.
- Node-Dateiexport aktualisiert die Schriftquellen der übergebenen Szenenknoten. Kopieren Sie die Szene vorher, wenn eine unveränderte Baseline nötig ist.
- Gültige Struktur garantiert keine Pixelgleichheit. Prüfen Sie das Ergebnis vor Veröffentlichung im nativen Figma.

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

- `decodeFigFile` unterstützt gespeicherte und deflate-komprimierte ZIP-Einträge sowie deflate-/zstd-Daten in `canvas.fig` und läuft im Browser.
- `ConvertOptions` unterstützt `compositionName`, `compositionDuration` und `includeInvisibleNodes`.
- `result.scene` ist eine kompakte GE JSONScene. `result.debugMap` enthält die Zuordnung von Figma-Knoten zu GE-Elementen für die Fehlersuche.
- `result.issues` enthält Warnungen und Fehler. Trotz issues kann der Konverter eine Szene liefern; leere issues garantieren **keine** vollständige Wiedergabetreue.
- Prototypinteraktionen und Abrufe über Figma-URL/API werden nicht unterstützt. Der Aufrufer muss `.fig`-Bytes bereitstellen.
- Das Paket ist in Entwicklung: Auto Layout, Effekte, Text und Komponenten werden angenähert oder ausgelassen. Prüfen Sie vor öffentlichen Tests die Nutzungsrechte am `.fig`-Material.

## Verketten: Webseite → Figma → GE

Die Pakete bieten keinen Ein-Klick-Pfad. Erzeugen Sie mit `html2figma` zuerst `.fig`-Bytes und dekodieren/konvertieren Sie diese wie oben. Jede Stufe hat eigene Diagnosen und Grenzen;
Abweichungen addieren sich. Prüfen Sie bei wichtigen Seiten `validation` und `issues` separat sowie visuell in GE Runtime. Testen Sie vor der Verkettung mit repräsentativen Seiten,
ob `.fig` von `decodeFigFile` gelesen werden kann.

Zum interaktiven Ausprobieren öffnen Sie die Werkbankseiten `/html2figma` und `/figma2ge`; siehe [Lokale Werkbank ausprobieren](../playground/).
