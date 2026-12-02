# Fehlerbehebung

Suchen Sie Ursachen nach Symptomen. Lesen Sie zuerst die Diagnosen: Sie beschreiben direkt, was der Konverter geändert hat und warum.

## Diagnoseübersicht

| Quelle | Ort | Prüfen |
| --- | --- | --- |
| `lottie2ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action` (`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | Herabgestufte oder verworfene SVG-Funktionen |
| `shader2ge` | `diagnostics[]` | `code` und `severity`; **Fehler zuerst beheben** |
| `figma2ge` | `issues[]` | Warnungen und Fehler; `debugMap` lokalisiert Knoten |
| `html2figma` | `diagnostics`, `validation` | Fehlende Ressourcen; Dateistrukturvalidierung |
| `animation-ir` | `validateIRScene`: `errors` / `warnings` | Stabile `code`, `path`, `layerId` |
| `dsl-ir` | `validateDSL`: `errors` / `warnings` | `code`, `path`, `layerId` |

## Konvertierung schlägt mit Ausnahme fehl

| Symptom | Mögliche Ursache | Maßnahme |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | Nach `error.code` unterscheiden und `details` lesen; ZIP muss Lottie JSON enthalten |
| DSL → IR löst Ausnahme aus | Ungültige DSL oder unpassende Erhaltungsdaten | Zuerst `validateDSL`; `preservedData` muss aus derselben Szene stammen |
| IR → GE löst Ausnahme aus, Partikel | Vertrauenswürdige GE-Erhaltungsdaten fehlen | Gekoppeltes `preservedData` zurückgeben oder Originalimport und Instanz-ID-Zuordnung über `sources` bereitstellen |
| `particleSources`-Platzierung löst Ausnahme aus | Ungültige Zielgeometrie oder Quellbindung | Partikelblatt auf Wurzelebene, statische Platzierung, gleichmäßige XY-Skalierung; ein System oder vollständige gekoppelte Quellgruppe binden |
| GE → IR löst Ausnahme aus | Einstiegskomposition fehlt oder Pflichtdaten ungültig | `compositions` in JSONScene prüfen |
| `.fig`-Dekodierung schlägt fehl | Kein Figma-ZIP oder beschädigte Komprimierung | `canvas.fig` muss vorhanden sein; mit `make verify-fig` prüfen |

## Konvertierung erfolgreich, Ergebnis falsch

| Symptom | Ursache | Maßnahme |
| --- | --- | --- |
| Bilder/Schriften fehlen in IR/GE | Relative Pfade nicht aufgelöst; IR/GE lädt keine Ressourcen | Absolutes `resourceBaseUrl` oder ZIP / Data URLs verwenden und Laufzeitladen organisieren |
| Schrift weicht vom Design ab | Systemschriften hängen von der Umgebung ab | Schriftressourcen bereitstellen; Validierung meldet `IR_ASSET_FONT_SYSTEM_PORTABILITY` |
| Effekte fehlen oder sind verformt | Diagnose `dropped` / `approximated` / `unsupported` | Über `path` lokalisieren, Design ändern oder Annäherung akzeptieren |
| Eigenschaften nach GE-Rundlauf verloren | GE-Sidecar nicht zurückgegeben oder nach IR-Änderung nicht abgeglichen | `preservedData` übergeben; nach IR-Änderung zuerst `updateGEToIRPreservedData` |
| DSL-Änderung ohne Wirkung | Erhaltendes Rückschreiben unterstützt Änderung nicht, etwa neue Ebene oder Typwechsel | `onWarning` lesen; auf IR-Seite bearbeiten |
| Falsche Ebenenreihenfolge | Arrayreihenfolge als Überdeckung interpretiert | IR verwendet Array-Zeichenreihenfolge, DSL anfängliches `position.z` |
| Falsches Timing | Sekunden und Frames verwechselt | IR verwendet Frames mit eigener Framerate je Komposition; DSL und GE Sekunden |
| Animation länger oder kürzer als erwartet | `endBehavior` von Komposition und Ebenen unterscheidet sich | `loop` / `freeze` / `destroy` ausdrücklich setzen |
| Gültige Daten, abweichendes Rendering | Struktur garantiert keine Pixelgleichheit | Schriften, Ressourcen und Version im Zielplayer prüfen |
| Statische SVG-Formen fehlen beim Node-Export | Rasterisierung benötigt Browser-SVG und Canvas | Im Browser exportieren; Warnungen und Arbeitsgrößengrenze von `rasterScale` prüfen |
| Lottie-Text nicht editierbar | Unterstützte eingebettete Glyphen wurden Formen | Für editierbaren Text Schrifttextquelle behalten und Glyphenersatzdiagnosen prüfen |

## Shader

| Symptom | Maßnahme |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | GLSL ES 1.0 verwenden: `varying`, `gl_FragColor`, `texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | `main()` mit Ausgabe nach `gl_FragColor` oder `mainImage` bereitstellen |
| Shader-Kompilierfehler bei Wiedergabe | Konverter kompiliert GLSL nicht vollständig; Syntax und Präzision auf Zielgerät prüfen |
| Externe Werte ohne Wirkung | `UNIFORM_OVERRIDE_*` prüfen; `vec2`/`vec3` durch `vec4` ersetzen |
| Textur wird weiß | `TEXTURE_FALLBACK_USED`: URL, CORS und Eingabeform prüfen |

## HTML → Figma

| Symptom | Maßnahme |
| --- | --- |
| Node-Extraktion schlägt fehl | Playwright Chromium installieren; `timeoutMs` und `maxInputBytes` prüfen |
| Ressourcen fehlen | `RESOURCE_NOT_FOUND` lesen; lokale Ressourcen über ZIP / VirtualProject liefern |
| Browser-`.fig`-Export meldet fehlende Glyphen | Passende `fonts`-Bytes oder Local Font Access bereitstellen; Glyphenabdeckung wird standardmäßig geprüft |
| Textmaße unterscheiden sich zwischen Umgebungen | Beide unterstützen Glyphenpfade; Familie, Stärke, Stil, Schriftbytes und Formung angleichen und Warnungen prüfen |
| Text wird zum Bild | `TEXT_RASTERIZED` lesen; farbige Emojis und explizit aktivierte synthetische Schriftstile verlieren Textbearbeitbarkeit |
| Layout ändert sich nach Import | `.fig` nutzt standardmäßig `snapshot`; `auto-layout` nur für gewünschte Layoutinferenz aktivieren |
| Animation fehlt | Paket erzeugt nur Seitensnapshots, keine Animationen oder Interaktionen |

## Umgebung und Build

| Symptom | Maßnahme |
| --- | --- |
| Installation abgelehnt | Repository erzwingt pnpm; Node 24+ und pnpm 10+ erforderlich |
| Werkbank listet GE/DSL/Lottie nicht auf | HTTP(S)-JSON-URLs in `web-packages/tests/fixtures/<format>/urls.txt` eintragen; CORS und Listenfehler prüfen |
| Node-spezifische APIs im Browser importiert | Browser-Untereinstiege verwenden, nicht die Playwright-Kette |

Falls das Problem bleibt: Speichern Sie minimale Eingabe, Diagnosen und Paketversion, reproduzieren Sie es in der Werkbank und [melden Sie ein Issue](https://github.com/galacean/design-bridge/issues).
Siehe auch [Laufzeitumgebungen und Grenzen](../runtime-and-limits/).
