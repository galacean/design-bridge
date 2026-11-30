# Édition fidèle

Conservez la DSL modifiable avec son fichier annexe de préservation. Celui-ci contient les données source et les correspondances impossibles à exprimer directement lors de la projection en DSL.

![GE est converti en IR et DSL. La DSL et ses données de préservation sont conservées ensemble. Après l’édition, la DSL est réécrite en IR. Les données de préservation GE sont d’abord réconciliées, puis GE est exporté.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/dzTwQr3fausAAAAAQIAAAAgADuimAQFr/original)

## Aller-retour entre IR et DSL

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// Modifiez editable.dsl et conservez editable.preservedData.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) doit rester associé à la DSL qui l’a produit. Ne mélangez pas les fichiers annexes de scènes différentes. Les convertisseurs ne modifient pas leurs entrées.

## Préservation des données source GE

GE → IR renvoie son propre `GEToIRPreservedData`. L’application conserve séparément les fichiers annexes GE et DSL et restitue les données de préservation GE lors de IR → GE. Si IR a été modifié, réconciliez-les d’abord avec `updateGEToIRPreservedData` ; voir le [guide d’édition DSL](../dsl-editing/). Le paquet DSL ne traite pas les fichiers annexes GE.

Ce fichier annexe peut préserver les éléments d’exécution propres à GE, les pistes de composants, les matériaux, les médias et les paramètres de rendu des particules.
La préservation de ces données ne permet pas nécessairement de les modifier via IR ou DSL. La lecture nécessite toujours les extensions d’exécution correspondantes.
Pour placer des sources de particules dans une nouvelle composition, utilisez `convertIRToGE` avec `sources` pour transmettre le résultat d’importation d’origine et la correspondance des ID. L’exportation réconcilie ces sources.

## Limites d’édition

Les modifications non prises en charge mais récupérables produisent des diagnostics. Une DSL ou un IR invalide, ou un fichier annexe incompatible, peut lever une exception. Lisez les diagnostics et vérifiez le rendu réel : un retour réussi ne garantit pas l’identité des pixels.
