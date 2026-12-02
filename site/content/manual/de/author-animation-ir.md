# Animation IR erstellen

Meist erzeugen Konverter das IR. Es selbst zu erstellen hilft jedoch, das Modell zu verstehen, und eignet sich für Test-Fixtures oder Adapter für eigene Quellformate.
Dieses Kapitel beginnt mit einer minimalen Szene und ergänzt schrittweise Ebenen, Keyframes und Ressourcen. Maßgeblich für die Felder sind die [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
und die [API-Referenz](../../api/?package=animation-ir).

## Minimale Szene

`IRScene` besteht aus Einstiegskomposition, Kompositionsliste und Ressourcenregister. `format` und `schemaVersion` haben feste Werte.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.0.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## Zeit und Koordinaten

- Die Zeiteinheit sind **Frames**; jede Komposition hat eine eigene `frameRate`. `60` Frames bei 30 fps entsprechen 2 Sekunden.
- Das Aktivitätsintervall einer Ebene ist das halboffene Intervall `[inFrame, outFrame)`.
- Der Koordinatenursprung liegt links oben; X zeigt nach rechts, Y nach unten, in Pixeln. Rotation wird in Grad, Skalierung als Faktor und Farbe als RGBA in `0..1` angegeben.
- `position` ist die Position des Ankers im übergeordneten Koordinatensystem; `anchor` ist das Zentrum für Rotation und Skalierung in lokalen Ebenenkoordinaten.
- Das Array `layers` folgt der Zeichenreihenfolge von unten nach oben. `parentId` vererbt nur Transformationen und beeinflusst die Zeichenreihenfolge nicht.

![Der Ursprung liegt links oben. X zeigt nach rechts, Y nach unten. Das Aktivitätsintervall einer Ebene schließt den Anfang ein und das Ende aus. Bei 30 fps entsprechen 60 Frames 2 Sekunden. position ist die Position von anchor im übergeordneten Koordinatensystem.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/7xkeQbGkfwoAAAAAQHAAAAgADuimAQFr/original)

## Ebenen hinzufügen

Der Ebenentyp bestimmt die Pflichtfelder:

| Typ | Pflichtfelder |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (einschließlich `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (Frameanzahl der zugehörigen Komposition), `content.emission`, `localBounds` |
| `null` | Keine; häufig als übergeordneter Transformationsknoten verwendet |

Fügen Sie nun einen einfarbigen Hintergrund und einen nach unten animierten Text hinzu und registrieren Sie für diesen eine Systemschrift:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## Animierbare Eigenschaften

Animierbare Eigenschaften (`position`, `scale`, `rotation`, `opacity`) werden durch `type` unterschieden:

- `{ type: 'static', value }`: fester Wert.
- `{ type: 'keyframed', keyframes }`: Keyframe-Sequenz. `frame` liegt in der **Frame-Zeitachse der Komposition**, nicht relativ zum Ebenenbeginn.
  Das Easing zwischen zwei Keyframes wird durch `outTangent` des Startpunkts und `inTangent` des Endpunkts bestimmt; `hold` hält den Wert bis zum nächsten Keyframe.

`anchor` ist statisch. Textinhalt, Formgeometrie, Füllung und Kontur sind ebenfalls statisch; animieren Sie sie bei Bedarf über die Transformation ihrer Ebene.

## Ressourcen

Bilder und Schriften werden in `scene.assets` registriert und über `assetId` / `fontAssetId` von Ebenen referenziert. Ressourcenquellen:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Eingebettete Quellen speichern mimeType und Base64-data ohne data:-Präfix.
```

Adapter müssen relative Adressen anhand der Quelladresse auflösen, bevor sie sie speichern. Systemschriften hängen von der Laufzeitumgebung ab; die Validierung meldet eine Portabilitätswarnung.

## Validierung und Fehlerbehandlung

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // IRValidationError bei Fehler; bei Erfolg wird input als IRScene eingegrenzt.
```

Häufige Probleme: doppelte IDs, nicht auflösbare Ressourcen- oder Precomp-Referenzen, Zyklen übergeordneter Ebenen, fehlendes `localBounds` und ungültige Zeitbereiche.
`validateIRScene` liefert alle Probleme auf einmal und eignet sich zur Anzeige in Editoren. `assertIRScene` ermöglicht einen schnellen Abbruch an Dienstgrenzen.
Erfolgreiche Validierung bestätigt nur die Struktur, nicht die Ladbarkeit von Ressourcen oder Pixelgleichheit.

## Ausgabe

Gültiges IR kann direkt an die Konverter übergeben werden:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Lesen Sie als Nächstes [Lottie und SVG importieren](../import-animation/), um IR mit Konvertern zu erzeugen.
