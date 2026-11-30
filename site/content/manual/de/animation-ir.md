# Das Animation IR-Modell

Animation IR ist ein quellunabhängiges Modell für 2D-Animationen. `@galacean/animation-ir` ist die einzige maßgebliche Definition für Typen und Validierung.

## Szenen und Kompositionen

[IRScene](../../api/animation-ir/current/IRScene/) enthält die Kompositionsliste, die ID der Einstiegskomposition und das Ressourcenregister. Kompositionen referenzieren Ebenen, die wiederum gemeinsame Vorkompositionen referenzieren können. IDs bezeichnen stabile Identitäten; sie bestimmen keine Zeichenreihenfolge.

## Zeit, Koordinaten und Animation

Ebenen enthalten getrennte Zeit- und Transformationsfelder. Eigenschaften können statische Werte oder Keyframe-Sequenzen sein. Der Konverter überträgt die Koordinaten- und Zeitsemantik des Quellformats auf IR. Kopieren Sie Rohfelder eines Formats nicht direkt nach IR.

## Validierung

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

Validierungsberichte unterscheiden Fehler und Warnungen. Warnungen zur Portabilität von Ressourcen oder zu leeren Inhalten bedeuten nicht, dass das Modell ungültig ist. Zum eigenen Erstellen einer Szene lesen Sie [Animation IR erstellen](../author-animation-ir/); andernfalls fahren Sie mit [Konvertierungspfaden](../conversion/) fort.
