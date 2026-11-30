# Bearbeitung mit Wiedergabetreue

Speichern Sie die editierbare DSL zusammen mit ihrem Erhaltungs-Sidecar. Das Sidecar enthält Quelldaten und Zuordnungen, die sich bei der Projektion auf DSL nicht direkt ausdrücken lassen.

![GE wird in IR und DSL konvertiert. DSL und ihre Erhaltungsdaten werden als Paar gespeichert. Nach der Bearbeitung wird DSL in IR zurückgeschrieben. Vor dem GE-Export werden zuerst die GE-Erhaltungsdaten abgeglichen.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/lRkxQK-B-ssAAAAAQIAAAAgADuimAQFr/original)

## Hin- und Rückkonvertierung zwischen IR und DSL

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// editable.dsl bearbeiten und editable.preservedData aufbewahren.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) muss mit der DSL gekoppelt bleiben, aus der es erzeugt wurde. Sidecars verschiedener Szenen dürfen nicht vermischt werden. Konverter verändern ihre Eingaben nicht.

## Erhaltung der GE-Quelldaten

GE → IR liefert ein eigenes `GEToIRPreservedData` zurück. Die Anwendung verwaltet GE- und DSL-Sidecars getrennt und übergibt die GE-Erhaltungsdaten bei IR → GE erneut. Wurde IR bearbeitet, gleichen Sie diese zuerst mit `updateGEToIRPreservedData` ab; siehe [DSL-Bearbeitung](../dsl-editing/). Das DSL-Paket verarbeitet keine GE-Sidecars.

GE-spezifische Laufzeitelemente, Komponentenspuren, Materialien, Medien und Partikel-Rendering-Einstellungen können in diesem Sidecar erhalten bleiben.
Erhaltene Nutzdaten lassen sich dadurch nicht automatisch über IR oder DSL bearbeiten. Die Wiedergabe benötigt weiterhin passende Laufzeit-Plugins.
Um Partikelquellen in einer neuen Komposition zu platzieren, verwenden Sie `convertIRToGE` mit `sources` für das ursprüngliche Importergebnis und die ID-Zuordnung. Der Export gleicht diese Quellen ab.

## Bearbeitungsgrenzen

Nicht unterstützte, aber behebbare Bearbeitungen erzeugen Diagnosen. Ungültige DSL, ungültiges IR oder unpassende Sidecars können Ausnahmen auslösen. Lesen Sie die Diagnosen und prüfen Sie das tatsächliche Rendering; eine erfolgreiche Rückgabe garantiert keine Pixelgleichheit.
