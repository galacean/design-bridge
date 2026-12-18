## Welche Probleme löst Design Bridge?

Animationen und Designmaterial verteilen sich auf Formate wie Lottie, SVG, Figma, HTML, Shader und Galacean Effects (GE).
Jedes Format hat sein eigenes Datenmodell; Konvertierungen erfordern oft individuelle Lösungen für jedes Paar. Design Bridge führt stattdessen
das quellunabhängige Zwischenformat **Animation IR** sowie eine für Menschen und KI leicht bearbeitbare **DSL** ein:

![Lottie und SVG werden in Animation IR importiert. IR wird in beide Richtungen mit GE und DSL konvertiert. Statische SVG-Ebenen sowie GLSL und HTML/Figma verwenden eigene direkte Konvertierungspfade.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/QG9LRoxqE9EAAAAAQIAAAAgADuimAQFr/original)

Jedes Paket übernimmt nur einen Konvertierungsschritt; Anwendungen kombinieren sie nach Bedarf. Neue Animationsadapter können IR wiederverwenden, während Shader und Designdateien eigene direkte Pfade nutzen.

## Passende Anwendungsfälle

| Ihr Ziel | Empfohlener Pfad | Weiterlesen |
| --- | --- | --- |
| Lottie-Animation in Galacean Effects verwenden | `lottie-ir` → `ge-ir` | [Lottie und SVG importieren](./import-animation/) |
| SVG in eine Animationsszene oder statische Ebenen umwandeln | `svg2ir` | [Lottie und SVG importieren](./import-animation/) |
| Animationen per Code erzeugen oder bearbeiten | `animation-ir` | [Animation IR erstellen](./author-animation-ir/) |
| Animation aus Text oder Bild erstellen | KiwiBeat → DSL → IR | [Animationen mit KiwiBeat erstellen](./kiwi-beat/) |
| Bestehende GE-Animationen durch Benutzer oder KI über DSL bearbeiten | `ge-ir` + `dsl-ir` | [DSL-Bearbeitung](./dsl-editing/), [Bearbeitung mit Wiedergabetreue](./fidelity-editing/) |
| GLSL-Effekte als GE-Material verwenden | `shader2ge` | [Shader zu GE](./shader-to-ge/) |
| Webseiten als editierbare Designs rekonstruieren | `html2figma` | [Designdateien und Webseiten](./design-to-ge/) |
| Figma-Designs in eine Animationslaufzeit integrieren | `figma2ge` | [Designdateien und Webseiten](./design-to-ge/) |
| Unerwartete Konvertierungsergebnisse untersuchen | — | [Fehlerbehebung](./troubleshooting/) |

## Einstieg in fünf Minuten

Nach der Installation reichen zwei Aufrufe für die Konvertierung von Lottie nach GE:

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` ist synchron. Beide Ergebnisse enthalten `diagnostics` und zeigen damit, welche Semantik erhalten,
normalisiert, verworfen oder nicht unterstützt wurde. **Prüfen Sie Diagnosen vor dem Speichern oder Abspielen**; das gilt für alle Konverter.
Vollständige Installations- und Paketauswahlhinweise finden Sie unter [Erste Schritte](./getting-started/).

## Grundsätze vor der Verwendung

- **Konvertierung garantiert keine Verlustfreiheit**: Pfeile zeigen angebotene Richtungen, keine vollständige Wiederherstellung beliebiger Inhalte. Eingabe, Diagnosen und Zielumgebung bestimmen das Ergebnis.
- **IR ist eine Drehscheibe, kein Pflichtschritt**: HTML → Figma, Figma → GE und Shader → GE umgehen Animation IR. Wählen Sie den kürzesten passenden Pfad.
- **Bearbeitung braucht den Erhaltungspfad**: Speichern Sie DSL und DSL-Sidecar als Paar sowie das separate GE-Sidecar. Gleichen Sie nach IR-Bearbeitungen das GE-Sidecar vor dem GE-Export ab.
- **Browser und Node.js bieten unterschiedliche Funktionen**: Die Kernkonvertierungen laufen im Browser; unter anderem der Wurzeleinstieg von `html2figma` benötigt Node.js und Playwright. Siehe [Laufzeitumgebungen und Grenzen](./runtime-and-limits/).

## Einen Lernpfad wählen

1. **Schnell importieren**: [Erste Schritte](./getting-started/) → [Lottie und SVG importieren](./import-animation/) → [Bewährte Verfahren](./best-practices/). Konvertieren Sie bestehendes Material schnell nach GE.
2. **Modell verstehen**: [Konvertierungspfade](./conversion/) → [Das Animation IR-Modell](./animation-ir/) → [Animation IR erstellen](./author-animation-ir/). Für Erweiterungen und programmatische Erzeugung.
3. **Bearbeiten und zurückschreiben**: [DSL-Bearbeitung](./dsl-editing/) → [Bearbeitung mit Wiedergabetreue](./fidelity-editing/) → [Bewährte Verfahren](./best-practices/). Für Editoren und KI-gestützte Änderungen.
4. **Design und Shader**: [Designdateien und Webseiten](./design-to-ge/), [Shader zu GE](./shader-to-ge/).

Die linke Navigation enthält alle Seiten in Lernreihenfolge. Konkrete Funktionssignaturen finden Sie in der [API-Referenz](../api/).

## Lokal interaktiv ausprobieren

Die Beispiele im Handbuch sind statisch. Um echtes Material hochzuladen, Ergebnisse anzusehen und zu debuggen, klonen Sie das Repository und
führen Sie `pnpm install && pnpm dev` aus, um die Werkbank `web-packages` zu starten (standardmäßig `http://localhost:8080`).
Seiteneinstiege, Eingabelisten und Debugging-Hinweise finden Sie unter [Lokale Werkbank ausprobieren](./playground/).
