# Erste Schritte

Design Bridge bietet kombinierbare TypeScript-Konvertierungsbibliotheken. Wählen Sie Pakete nach dem Eingabeformat und verwenden Sie Animation IR als gemeinsames Zwischenformat.

## Installation

Node.js 24 oder neuer ist erforderlich. Anwendungen können benötigte Pakete einzeln installieren; für die Entwicklung dieses Repositorys wird pnpm 10 verwendet.

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## Erste Konvertierung

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` ist Ihr Lottie-Animationsobjekt. Prüfen Sie die Diagnosen, bevor Sie das Ergebnis speichern oder abspielen.

## Welches Paket verwenden?

| Eingabe | Ziel | Pakete |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE, IR oder statische Ebenen | `@galacean/svg2ir` |
| Bestehendes GE | Editierbare DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL-Fragment-Shader | GE | `@galacean/shader2ge` |

## Empfohlene Lesereihenfolge

1. [Konvertierungspfade](../conversion/): Lernen Sie die acht Pakete und möglichen Pfade kennen und wählen Sie die benötigten aus.
2. [Das Animation IR-Modell](../animation-ir/) und [Animation IR erstellen](../author-animation-ir/): Verstehen Sie das gemeinsame Datenmodell.
3. [Lottie und SVG importieren](../import-animation/), [Shader zu GE](../shader-to-ge/) und [Designdateien und Webseiten](../design-to-ge/): Wählen Sie den Importpfad nach der Eingabe.
4. [DSL-Bearbeitung](../dsl-editing/) und [Bearbeitung mit Wiedergabetreue](../fidelity-editing/): Lernen Sie die Hin- und Rückbearbeitung GE ↔ IR ↔ DSL.
5. [Bewährte Verfahren](../best-practices/) und [Fehlerbehebung](../troubleshooting/): Wenden Sie Empfehlungen an und grenzen Sie Probleme anhand der Symptome ein.
6. [Lokale Werkbank ausprobieren](../playground/) und [Laufzeitumgebungen und Grenzen](../runtime-and-limits/): Debuggen Sie interaktiv und lernen Sie die Laufzeitgrenzen kennen.

Sie können auch direkt den Eingabevertrag von [convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/) nachlesen.
