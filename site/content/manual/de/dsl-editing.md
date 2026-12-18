# DSL-Bearbeitung

DSL ist JSON für Menschen und Modelle: Zeit in **Sekunden**, Farben als Strings und Animation als segmentierte Kurven. Das ist leichter les- und schreibbar als Animation IR.
`@galacean/dsl-ir` bietet Validierung und bidirektionale IR-Konvertierung. Felddefinitionen finden Sie in Typen wie [Composition](../../api/dsl-ir/current/Composition/);
maßgeblich ist [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Dokumentstruktur

Ein DSL-Dokument besteht aus `meta` und `layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Sekunden
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // Start- und Endzeit dieses Segments in Sekunden
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Kubische Bézierkurve
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Ebenentypen: `null` (Transformationsknoten), `layer` (Bild, benötigt `asset`), `text` (benötigt `text`), `particle` (benötigt `particle`).
- Eigenschaften verwenden `{ a: false, value }` für statische Werte und `{ a: true, animation: [...] }` für segmentierte Animation. Ende und Anfang benachbarter Segmente dürfen abweichen,
  um sofortige Rücksetzungen auszudrücken.
- Der **Anfangswert** von `position.z` bestimmt die Stapelreihenfolge gleicher Geschwister. Größere Werte liegen oben; die Arrayreihenfolge bestimmt keine Überdeckung.
- `time_range`, `rotation`, `scale`, `anchor` und `opacity` sind optional. Bei Weglassen erhält das erhaltende Rückschreiben die Quellwerte; eine neue Konvertierung verwendet Standardwerte.
- Der lokale Textursprung ist der Schnittpunkt aus horizontalem Ausrichtungspunkt und erster Grundlinie; Breite/Höhe erzeugen keine zusätzliche Verschiebung. Die Konvertierung nutzt den IR-Textgrenzenversatz, ohne Elterntransformationen zu ändern;
  der Textanker wird nur einmal angewendet.

## Erst validieren, dann konvertieren

`validateDSL` akzeptiert beliebige Eingaben, löst nie Ausnahmen aus und liefert `result` (`'pass'` oder `'fail'`), `errors` und `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Jedes Problem enthält einen stabilen `code`, einen JSON-`path` und optional `layerId`. Validieren Sie manuelle Änderungen und Modellausgaben zuerst;
geben Sie `errors` unverändert an das Modell zurück, damit es sich korrigieren kann.

## Von Grund auf erstellen

Neu erstellte DSL benötigt keine Erhaltungsdaten:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

Konvertiertes `scene` erfüllt garantiert den Animation-IR-Vertrag und kann an `convertIRToGE` weitergegeben werden.

Das [KiwiBeat-Beispiel](../kiwi-beat/) zeigt, wie Sie aus einem Text oder Bild einen DSL-Entwurf erstellen.

## Bestehende Szenen bearbeiten

Exportieren Sie DSL aus IR und speichern Sie `preservedData` zusammen mit der DSL:

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange` meldet jede übernommene Änderung. `onWarning` meldet sicher ignorierte Änderungen, etwa neue Ebenen oder Typwechsel. Warnungen unterbrechen die Konvertierung nicht.
- `preservedData` kann per `JSON.stringify` persistiert werden; verändern Sie seine interne Struktur nicht und verlassen Sie sich nicht darauf.
- Erhaltendes Rückschreiben unterstützt Feldänderungen, Löschen und Neuordnung bestehender Ebenen unter demselben Elternknoten.
- Vorkompositionen werden in DSL aufgefaltet. Gemeinsame Instanzen bearbeiten dieselbe Quelle gekoppelt; widersprüchliche Änderungen desselben Felds erhalten den Originalwert und melden eine Warnung.
- Ungültige DSL, unpassende Erhaltungsdaten oder Positionsänderungen ohne Erhalt der Quelltiefe lösen Ausnahmen aus. Behalten Sie dabei die letzte gültige Szene und ersetzen Sie sie erst nach Erfolg.

## Mit GE kombinieren

Bei GE-Bearbeitungen sind GE- und DSL-Erhaltungsdaten **voneinander unabhängig**. Nach dem Rückschreiben von DSL zu neuem IR gleichen Sie die GE-Daten vor dem Export ab:

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

Ohne `updateGEToIRPreservedData` stimmt das GE-Sidecar nicht mit dem bearbeiteten IR überein.

## Partikelebenen

Partikel sind normale Ebenen vom Typ `type: 'particle'`. Bearbeitbar sind `options` (`maxCount`, `startLifetime`) und `emission`
(`rateOverTime`, `bursts`).

- Zahlen verwenden eine Teilmenge von GE-`NumberExpression`: feste Werte oder Zufallsbereiche. IR-Kurven werden mit Diagnosen projiziert und bei unveränderten Feldern vom Sidecar erhalten.
- `startLifetime`, Burst-Zeit und -Intervalle verwenden Sekunden; `rateOverTime` verwendet Partikel pro Sekunde. Adapter rechnen mit der Framerate der zugehörigen IR-Komposition, auch innerhalb von Vorkompositionen.
- Fehlendes `burst.cycles` oder `0` bedeutet fortlaufende Wiederholung. Für einmalige Emission setzen Sie `cycles: 1` ausdrücklich. Bei Wiederholung muss `interval` in Sekunden größer als 0 sein.
- `shape` ist schreibgeschützte Emittergeometrie des Quelladapters zur Modellverständlichkeit. Schreiben Sie sie nicht manuell zurück.
- Renderer, Texturen und GE-spezifische Felder bleiben in GE-Erhaltungsdaten. Partikelexport benötigt die Ursprungsszene oder vertrauenswürdige GE-Sidecars der unten platzierten Quellen.

## Partikelquellen kombinieren

Mit `particleSources` können Sie bestehende Partikelsysteme und normale Ebenen in einer vollständigen Ziel-DSL zusammenführen.
Im Beispiel ist `fullDSL` ein validiertes Zieldokument mit einem Partikelblattknoten auf Wurzelebene mit ID `target-particle`;
`particleGE` ist eine vertrauenswürdige GE-3.6-Quelle mit eigenständiger Partikelkomposition:

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers` ordnet Ziel-DSL-IDs Quell-DSL-IDs zu. Jeder Eintrag platziert ein System oder eine vollständige Quellgruppe in einer eigenen IR Precomp;
  gekoppelte Systeme müssen zusammenbleiben; wiederholte Platzierungen nutzen getrennte Einträge.
- Ziele müssen Partikelblattknoten auf Wurzelebene sein, mit statischer Position, Rotation nur um Z, gleichmäßiger XY-Skalierung und `scale.z = 1`.
  Systeme desselben Eintrags müssen dieselben Zielmaße und Platzierungstransformationen besitzen.
- Zielbreite, -höhe und -position passen die Quellregion proportional ein, ohne Beschneidung. `position.z` bestimmt die Stapelreihenfolge gegenüber normalen Ebenen.
  Optionales `authoringBounds` wählt die Quellregion; standardmäßig wird die gesamte Quellleinwand verwendet.
- Rotation und Skalierung wirken auf den Wrapper, nicht auf den Quellemitter. Setzen Sie beide vor dem Klonen von Quellebenen für neue Layouts zurück.
  Name, Deckkraft, Zeit und editierbare Partikelparameter aktualisieren weiterhin das Quell-IR.
- Ohne `time_range` werden Partikel und Vorfahren bis zur Hostdauer verlängert; explizite Zeiten bleiben erhalten. `meta.duration` steuert das Wiedergabefenster des Hosts.
- Bei mehreren Quellen koppeln Sie zurückgegebenes `sourceIndex` / `idMap` mit dem ursprünglichen GE-Importergebnis desselben Index.
  Der GE-Export stellt Quellnutzdaten über `sources` wieder her und gleicht sie ab. Das DSL-Paket liest keine GE-Sidecars.

GE-Quellplatzierung passt Weltkoordinatenbewegung an und aktiviert standardmäßig Sprite-Größenkompensation. Prüfen Sie Diagnosen wie `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING` und `GE_PARTICLE_DEPTH_CLIPPED`.
Pro Quelle kann `sizeCompensation` auf `false` oder einen festen positiven Faktor gesetzt werden. `particleTextureFills` liefert anhand ursprünglicher ParticleSystem-Komponenten-IDs
vorab berechnete mittlere Deckungswerte. Siehe
[GE-Partikelleitfaden](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Häufige Fehler

| Symptom | Ursache | Maßnahme |
| --- | --- | --- |
| Ebenenreihenfolge bleibt unverändert | DSL sortiert nach `position.z` statt Arrayreihenfolge | Anfangswert von `position.z` ändern |
| Neue Ebene fehlt | Erhaltendes Rückschreiben erlaubt keine neuen Ebenen | `onWarning` lesen und auf IR-Seite ergänzen |
| Unpassende Erhaltungsdaten | `preservedData` einer anderen Szene verwendet | Als Paar mit der zugehörigen DSL speichern |
| Schriftgrößenvalidierung schlägt fehl | `size` und `line_height` müssen größer als 0 sein | Werte korrigieren |

Lesen Sie weiter unter [Bearbeitung mit Wiedergabetreue](../fidelity-editing/) oder zurück zu [Bewährte Verfahren](../best-practices/).
