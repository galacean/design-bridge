# Lokale Werkbank ausprobieren

Diese Website bietet nur Dokumentation und statische Codebeispiele. Für interaktive Konvertierung, Parameteranpassung und gerenderte Ergebnisse verwenden Sie die
Werkbank `web-packages` im Quellrepository. Sie ist eine lokale Vite-/React-Debugging-Anwendung und wird nicht als npm-Bibliothek veröffentlicht.

## Starten

Node.js 24+ und pnpm 10+ werden benötigt.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Öffnen Sie `http://localhost:8080`. Die Werkbank hat keinen Produktionsbuild-Befehl und wird nur über den Entwicklungsserver genutzt.

Für Node-/Playwright-HTML-Extraktion installieren Sie Chromium einmal separat:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Seite nach Ziel auswählen

| Ich möchte … | Öffnen | Beschreibung |
| --- | --- | --- |
| Lottie nach GE konvertieren, ansehen und als Video exportieren | `/lottie2ge` | Empfohlener erster Einstieg |
| DSL bearbeiten und GE ansehen | `/dsl2ge` | Live-Vorschau und JSON-Export |
| GLSL-Shader debuggen | `/shader2ge` | Bearbeiten, Parameter und GE-Vorschau |
| Webseiten in Figma-Daten umwandeln | `/html2figma` | ZIP / HTML → Figma Scene, Zwischenablage und `.fig` |
| `.fig`-Dateien importieren | `/figma2ge` | Dekodieren, konvertieren und Szenenvorschau |
| DSL oder IR von GE bearbeiten | `/ge2dsl-bundle`, `/ir-editing` | Aufteilen, bearbeiten und treu rekonstruieren |
| Wiedergabetreue beim Hin und Zurück prüfen | `/ge2ir`, `/ge2dsl` | GE-Rundlaufvergleich |
| Rendering-Unterschiede vergleichen | `/frame-test` | Lottie und GE Frame für Frame |
| SVG-Rendering vergleichen | `/svg-frame-test` | SVG-/GE-Vergleich, Vorschau und Export |
| Frame-Regressionen als Batch ausführen | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, GE-Rundlauf oder SVG |
| DSL validieren | `/dsl-validator` | Format- und Semantikprüfung |

## Empfohlene Lernreihenfolge

1. `/lottie2ge`: Laden Sie Lottie und prüfen Sie Ergebnis und Diagnosen anhand von [Lottie und SVG importieren](../import-animation/).
2. `/ir-editing` oder `/ge2dsl-bundle`: Zerlegen Sie GE in editierbare Daten und rekonstruieren Sie es, um [Bearbeitung mit Wiedergabetreue](../fidelity-editing/) zu verstehen.
3. `/frame-test`: Vergleichen Sie Quellformat und GE-Ausgabe desselben Materials und lernen Sie Annäherungen und Verwerfungen zu beurteilen.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: Probieren Sie die übrigen Pfade nach Bedarf aus.

## Lokale Ein- und Ausgaben

Alle Pfade dieses Abschnitts sind relativ zu `web-packages/`. GE-, DSL- und Lottie-Auswahlfelder lesen HTTP(S)-JSON-URLs aus Listen; sie durchsuchen keine lokalen Eingabeverzeichnisse:

| Pfad | Verwendung |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie-Konvertierung, Frame-Vergleiche und Batch-Regressionen |
| `tests/fixtures/ge/urls.txt` | GE-Rundlauf und DSL-/IR-Bearbeitung |
| `tests/fixtures/dsl/urls.txt` | DSL nach GE und Formatvalidierung |
| `tmp/dsl-input` | GE → DSL-Batch-Ausgabe; erscheint nicht in der DSL-Auswahl |
| `tmp/output` | Gespeicherte konvertierte Szenen und Bilder |
| `tmp/html-input` | Temporäre HTML-/ZIP-Uploads; von der API bereinigt |

Tragen Sie eine URL pro Zeile ein; Leerzeilen und Duplikate werden ignoriert. Eine leere Liste wählt keine Eingabe. Fehlende Listen oder ungültige URLs erzeugen Fehler.
Browserzugriffe müssen CORS erfüllen. Unterstützte einmalige lokale Importe können die Dateiauswahl verwenden.
SVG-Vergleiche verwenden lokale Beispiele aus `tmp/svg_input` und `tmp/svg_dynamic_tests/`. Ausgaben in `tmp/` werden von Git ignoriert.

Der Installationsbefehl oben stellt Chromium für Node-HTML-Extraktion bereit. Die Frame-Regressions-CLI verwendet lokales Chrome, Chromium oder Edge;
setzen Sie `CHROME_EXECUTABLE`, wenn die automatische Erkennung fehlschlägt. Verwenden Sie Werkbank und lokale Datei-API nur auf Entwicklungsrechnern.

## Eigene Konvertierungen debuggen

- Änderungen an `packages/*/src` werden vom Entwicklungsserver direkt als Workspace-Quellen verwendet, ohne vorherigen Build.
- Reproduzieren Sie Probleme auf der Seite und speichern Sie die minimale Eingabe als Test-Fixture des betroffenen Pakets.
- Führen Sie Tests eines einzelnen Pakets aus: `pnpm --filter @galacean/lottie-ir test`.
- Seitenbeschreibungen, Batch-Schnittstellen und Verzeichnisregeln stehen in der
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md) im Repository.

Bei Abweichungen lesen Sie zuerst [Laufzeitumgebungen und Grenzen](../runtime-and-limits/) und prüfen Sie dann den Vertrag in der [API-Referenz](../../api/).
