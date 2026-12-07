# Bewährte Verfahren

Diese Seite empfiehlt Vorgehensweisen nach Anwendungsfall. Die statischen Beispiele laufen nicht interaktiv auf der Seite. Live-Ergebnisse finden Sie unter [Lokale Werkbank ausprobieren](../playground/).

## Szenario 1: Lottie-Material für GE veröffentlichen

1. Validieren Sie unmittelbar nach der Konvertierung mit `validateIRScene`, bevor Sie GE erzeugen.
2. Durchlaufen Sie `diagnostics`. Protokollieren Sie `dropped` und `unsupported` im Build-Log und lassen Sie `approximated` vom Design stichprobenartig prüfen.
3. Lösen Sie relative Ressourcenpfade einheitlich über das absolute `resourceBaseUrl` auf. `extractLottieFromZip` wandelt unterstützte interne Ressourcen in Data URLs um;
   externe, im ZIP fehlende Ressourcen müssen zur Laufzeit weiterhin erreichbar sein.
4. Prüfen Sie repräsentative Frames auf der Frame-Vergleichsseite der Werkbank und führen Sie anschließend Batch-Regressionen aus.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie-ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## Szenario 2: Bestehendes GE kontrolliert bearbeiten, auch mit KI

Der Pfad ist `GE → IR → DSL → Bearbeiten → IR → GE`. Entscheidend sind zwei gekoppelte Datensätze und möglichst kleine DSL-Änderungen.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Manuell oder durch ein Modell bearbeiten

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (GE-Sidecar) und `editable.preservedData` (DSL-Sidecar) müssen zusammen mit ihrer Ursprungsszene gespeichert werden;
  verwenden Sie sie nicht für andere Szenen.
- Nach dem DSL-Rückschreiben in neues IR müssen Sie zuerst mit `updateGEToIRPreservedData` das GE-Sidecar abgleichen und erst dann GE exportieren.
- Validieren Sie Modellausgaben zuerst mit `validateDSL`. Bei Fehlern geben Sie die Problemliste zur Korrektur zurück, statt still zurückzufallen.
- Ändern Sie nur notwendige Felder. Unveränderte Ebenen werden aus dem Sidecar rekonstruiert, um möglichst viel ursprüngliche GE-Semantik zu erhalten.
- `convertDSLToIR` bietet die Callbacks `onChange` / `onWarning` zur Prüfung tatsächlich übernommener Bearbeitungen.
- GE- und DSL-Pakete sind unabhängig und werden von der Anwendung verkettet. Speichern Sie Sidecars in getrennten Feldern und geben Sie sie nur an ihren jeweiligen Adapter.

## Szenario 3: SVG-Vektoranimation und Text-/Bildebenen

- Für Wiedergabe: `convertSVGToGE` erzeugt GE; prüfen Sie `warnings` vor Übergabe an den Player.
- Für weitere Bearbeitung: `convertSVGToIR`, dann der DSL-Bearbeitungspfad.
- Für Ebenenübergabe: `convertSVGToLayers`. Laden Sie Bilder einheitlich mit `loadImage` und verwalten Sie Authentifizierung und Cache dort.
- Statischer Browserexport rasterisiert unterstützte Grafiken zu PNG. Erhalten Sie die Arrayreihenfolge, prüfen Sie Rasterisierungswarnungen und wählen Sie die Auflösung mit `rasterScale`.
  Node bietet diesen Browser-Rasterisierungspfad nicht.
- Dynamisches SVG bezieht die Dauer aus dem SMIL-Aktivierungsintervall. Übergeben Sie bei statischem SVG `durationSeconds` ausdrücklich statt des Standardwerts.
- Schriften müssen zur GE-Laufzeit verfügbar sein und werden über `fonts` eingebunden.

## Szenario 4: Webseiten in Figma rekonstruieren

- Fixieren Sie `viewport`, deaktivieren Sie unnötige Skripte und bündeln Sie Ressourcen als ZIP oder virtuelles Projekt. Node unterstützt zusätzlich `networkPolicy: 'offline'`;
  die Browser-API hat keinen entsprechenden Offline-Schalter.
- Geben Sie beim Browserexport Schriftbytes oder Local Font Access frei. Die browserseitige `.fig`-Erzeugung lehnt standardmäßig fehlende Glyphen für sichtbaren Text ab.
  Verwenden Sie Snapshot-Layout zum Erhalt gemessener Positionen und Auto Layout nur für bewusst gewünschtes Umfließen.
- Prüfen Sie nach der Dateierzeugung `result.validation`, bevor Sie `result.bytes` schreiben.
- Interaktionen und CSS-Animationen werden nicht rekonstruiert. Verwenden Sie das Ergebnis als Designsnapshot.
- Verwenden Sie unter Node.js den Wurzeleinstieg und im Browser `@galacean/html2figma/browser`. Importieren Sie die Playwright-Kette nicht in den Browser.

## Szenario 5: Figma-Design nach GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

Das Paket ist noch in Entwicklung. Prüfen Sie nach jedem Upgrade dieselben repräsentativen `.fig`-Dateien, besonders angenäherte Layouts, Texte und Effekte.
Für einen vollständigen Web-zu-Laufzeit-Pfad verkettet die Anwendung `html2figma` und `figma2ge` explizit; erwarten Sie keinen verlustfreien Einzelschritt.

## Szenario 6: Shader als prozeduraler Hintergrund

- Bleiben Sie bei einem einzelnen Fragment-Shader-Durchlauf mit WebGL-1.0-Syntax und prüfen Sie die Kompilierung zuerst in der Ziel-GE-Runtime.
- `uniformOverrides` stellt Parameter bereit, `channelTextures` bindet Bildtexturen und `result.uniforms` kann eine Parameteroberfläche erzeugen.
- Setzen Sie `duration`, `previewSize` und `endBehavior` ausdrücklich, statt sich auf 5 Sekunden und 512×512 zu verlassen.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Allgemeine Entwicklungsgewohnheiten

| Vorgehensweise | Grund |
| --- | --- |
| Diagnosen, Warnungen und issues immer lesen | Erfolgreiche Konvertierung garantiert keine verlustfreie Semantik |
| Bearbeitungsbaseline getrennt speichern | GE/IR/DSL-Adapter erhalten Eingaben; Node-HTML-Export aktualisiert Schriftquellen der übergebenen Szenenknoten |
| Sidecars zusammen mit ihren Ergebnissen speichern | Erhaltungsdaten gehören genau zu einer Szene |
| Kleine, stabile Beispiele für Regressionen verwenden | Batch-Regressionen decken Upgrade-Unterschiede auf |
| Nur öffentliche Paketeinstiege importieren | Interne Pfade sind kein stabiler Vertrag |
| Pixel im Zielplayer prüfen | Gültige Daten garantieren kein identisches Rendering |

Weitere Details: [DSL-Bearbeitung](../dsl-editing/), [Shader zu GE](../shader-to-ge/) und [Designdateien und Webseiten](../design-to-ge/).

Als Nächstes: [Fehlerbehebung](../troubleshooting/) und danach [Lokale Werkbank ausprobieren](../playground/).
