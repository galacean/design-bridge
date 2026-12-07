# Laufzeitumgebungen und Grenzen

Wählen Sie beim Installieren einer Konvertierungsbibliothek die Laufzeitumgebung passend zu ihrem öffentlichen Einstiegspunkt.

## Browser und Node.js

Repository-Entwicklung und dokumentierte Node.js-Anwendungen benötigen Node.js 24+. Das Repository verwendet pnpm 10+.
Browseranwendungen sollten kompatible öffentliche Einstiegspunkte verwenden:

| Paket | Einstieg und Laufzeitumgebung |
| --- | --- |
| `animation-ir` | ESM-Wurzeleinstieg für Typen; `/validator` und `/adapter` für Validierung und gemeinsame Adapterwerkzeuge |
| `ge-ir`, `dsl-ir`, `lottie-ir`, `shader2ge`, `figma2ge` | Öffentlicher Wurzeleinstieg mit ESM- und CommonJS-Builds |
| `svg2ir` | Bedingte Wurzelexporte wählen automatisch die Node-Initialisierung mit `svgdom` oder den Browsereinstieg; kein Unterpfad `/node` |
| `html2figma` | Wurzel und `/node` verwenden Playwright Chromium; `/browser` sowie `/zip`, `/file` und `/clipboard` verwenden Browser-APIs |

HTML-Extraktion unter Node benötigt installiertes Playwright Chromium. Browserextraktion verwendet DOM und iframe ohne Playwright-Installation.
SVG-Rasterisierung benötigt außerdem Browserunterstützung für SVG, Canvas und Bilder. Statische Node-Ebenen erhalten native Bilder und Texte und warnen bei nicht rasterisierbaren Grafiken.

## Ressourcen und Player

IR-/GE-Konvertierungen für IR, GE, DSL, Lottie und SVG lösen Ressourcenreferenzen nur auf oder erhalten sie; die Ressourcen selbst werden nicht heruntergeladen.
Statische SVG-Ebenen lesen und betten Bilder ein; HTML-Extraktion und -Export können Schriften und andere Ressourcen lesen. Browserzugriffe müssen gegebenenfalls CORS erfüllen.
Konfigurieren Sie jeden Pfad separat; nicht jede Konvertierung arbeitet offline.

Der GE-Player benötigt WebGL und die Plugins der Szene. `figma2ge` verlangt derzeit den passenden Peer `@galacean/effects@2.11.0-alpha.1`.
Shader-Wiedergabe zielt auf WebGL 1.0; die Konvertierung kompiliert nicht auf der GPU. Entsorgen Sie den Player bei Szenenwechsel oder Verlassen der Seite. Schriften, Ressourcenverfügbarkeit und Renderer-Version beeinflussen die Pixel.

## Unterstützungsumfang

Validierung prüft den Datenvertrag, nicht Pixelgleichheit oder Ressourcensicherheit. Lesen Sie zusätzlich die Konvertierungsdiagnosen:

- Lottie-Effekte, Ausdrücke, 3D-Funktionen und nicht unterstützte Maskenstapel werden ausgelassen oder angenähert. Eingebettete Glyphen können zu Formen werden und sind dann kein editierbarer Text mehr.
- GE-Runtime-Graphen, Partikel-Rendering-Daten und andere GE-spezifische Felder benötigen gekoppelte GE-Erhaltungsdaten und Laufzeit-Plugins.
- SVG bietet unterschiedliche Funktionen für IR/GE und statische Ebenen. Rasterisierte Grafiken erhalten weder Vektorbearbeitbarkeit noch Animation.
- HTML-Konvertierung erfasst gerenderte Snapshots. `.fig` verwendet standardmäßig Snapshot-Layout und kann optional Auto Layout ableiten.
- Die Figma-Integration ist noch in Entwicklung. Prüfen Sie `.fig`-Ausgaben im nativen Figma und GE-Ausgaben im Zielplayer.

Begrenzen Sie bei nicht vertrauenswürdigen Eingaben Bytes, entpacktes Volumen, Abmessungen und Verarbeitungszeit. HTML-Skriptisolation ersetzt keine Netzwerk- oder Dateisandbox;
siehe [Designdateien und Webseiten](../design-to-ge/).

## Dokumentationsversionen

Prüfen Sie, ob Paket und Version der API-Referenz zur tatsächlich installierten Anwendung passen. `current` verweist auf den aktuell gewählten Snapshot des Pakets; Pakete werden unabhängig versioniert.
Fehlende Kommentarübersetzungen können auf die Quellsprache zurückfallen; unkommentierte Symbole können weiterhin Signaturen zeigen. Maßgeblich für Einstiegspunkte und Grenzen ist die README des Pakets.

Bei Problemen siehe [Fehlerbehebung](../troubleshooting/). Zurück zu [Erste Schritte](../getting-started/) oder zur [API](../../api/).
