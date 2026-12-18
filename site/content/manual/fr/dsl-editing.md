# Guide d’édition DSL

La DSL est un JSON destiné aux humains et aux modèles : temps en **secondes**, couleurs en chaînes et animations en courbes segmentées. Elle est plus lisible qu’Animation IR.
`@galacean/dsl-ir` fournit validation et conversion bidirectionnelle avec IR. Voir les types comme [Composition](../../api/dsl-ir/current/Composition/) pour les champs ;
la définition de référence est [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Structure du document

Un document DSL comprend `meta` et `layers` :

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Secondes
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
        t: [0, 1], // Début et fin de ce segment en secondes
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Bézier cubique
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Types : `null` (nœud de transformation), `layer` (image, exige `asset`), `text` (exige `text`), `particle` (exige `particle`).
- Les propriétés utilisent `{ a: false, value }` pour le statique et `{ a: true, animation: [...] }` pour l’animation segmentée. La fin d’un segment et le début du suivant peuvent différer,
  afin d’exprimer des réinitialisations instantanées.
- La **valeur initiale** de `position.z` détermine l’empilement des calques frères ; les valeurs élevées sont au-dessus. L’ordre du tableau ne détermine pas l’occlusion.
- `time_range`, `rotation`, `scale`, `anchor` et `opacity` sont facultatifs. Lorsqu’ils sont omis, la réécriture fidèle conserve les valeurs source ; une nouvelle conversion utilise les valeurs par défaut.
- L’origine locale du texte est l’intersection de l’alignement horizontal et de la première ligne de base ; largeur et hauteur n’ajoutent aucune translation. La conversion utilise le décalage des limites IR sans changer les transformations parentes ;
  l’ancrage du texte n’est appliqué qu’une fois.

## Valider avant de convertir

`validateDSL` accepte toute entrée sans jamais lever d’exception et renvoie `result` (`'pass'` ou `'fail'`), `errors` et `warnings` :

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Chaque problème porte un `code` stable, un `path` JSON et éventuellement `layerId`. Validez d’abord les éditions humaines et sorties du modèle ;
renvoyez `errors` tel quel au modèle pour qu’il se corrige.

## Créer de zéro

Une DSL nouvelle ne nécessite aucune donnée de préservation :

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

`scene` converti respecte le contrat Animation IR et peut être transmis à `convertIRToGE`.

Pour générer une ébauche en DSL à partir d’un texte ou d’une image, consultez [l’exemple KiwiBeat](../kiwi-beat/).

## Modifier une scène existante

Exportez la DSL depuis IR et conservez `preservedData` avec la DSL :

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

- `onChange` signale chaque modification appliquée ; `onWarning` signale les éditions ignorées sans risque, telles qu’ajouts de calques ou changements de type. Les avertissements n’interrompent pas la conversion.
- `preservedData` peut être persisté avec `JSON.stringify` ; ne modifiez pas sa structure interne et n’en dépendez pas.
- La réécriture fidèle permet de modifier les champs, supprimer et réordonner les calques existants sous le même parent.
- Les précompositions sont développées en DSL. Les instances partagées modifient le même calque source ; les conflits sur un champ conservent l’original avec avertissement.
- DSL invalide, données de préservation incompatibles ou édition de position incapable de préserver la profondeur source lèvent une exception. Conservez la dernière scène valide et remplacez-la seulement après succès.

## Composer avec GE

En édition GE, les données de préservation GE et DSL sont **indépendantes**. Après réécriture DSL vers un nouvel IR, réconciliez celles de GE avant l’exportation :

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

Omettre `updateGEToIRPreservedData` laisse l’annexe GE incohérente avec IR modifié.

## Calques de particules

Les particules sont des calques ordinaires de type `type: 'particle'` ; vous pouvez modifier `options` (`maxCount`, `startLifetime`) et `emission`
(`rateOverTime`, `bursts`).

- Les nombres utilisent un sous-ensemble de GE `NumberExpression` : valeurs fixes ou plages aléatoires. Les courbes IR sont projetées avec diagnostics et préservées par l’annexe si inchangées.
- `startLifetime`, temps et intervalles de burst sont en secondes ; `rateOverTime` est en particules par seconde. L’adaptateur utilise la fréquence de la composition IR, y compris dans les précompositions.
- `burst.cycles` omis ou égal à `0` signifie répétition continue ; une émission unique exige `cycles: 1` explicite. En répétition, `interval` en secondes doit être supérieur à 0.
- `shape` est la géométrie d’émetteur en lecture seule fournie par l’adaptateur source pour aider le modèle ; ne la réécrivez pas manuellement.
- Moteur de rendu, textures et champs GE sont conservés dans les données GE. L’exportation des particules exige la scène d’origine ou les annexes GE fiables des sources placées ci-dessous.

## Composer des sources de particules

`particleSources` permet de placer des systèmes de particules existants et des calques ordinaires dans une DSL cible complète.
Dans l’exemple, `fullDSL` est un document cible validé avec un calque feuille de particules racine d’ID `target-particle` ;
`particleGE` est une source GE 3.6 fiable dont la composition de particules est autonome :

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

- `layers` mappe les ID DSL cibles vers les ID sources. Chaque entrée place un système ou un groupe source complet dans une IR Precomp indépendante ;
  les systèmes couplés doivent rester ensemble ; les placements répétés utilisent des entrées distinctes.
- La cible doit être une feuille de particules racine, à position statique, rotation autour de Z uniquement, échelle XY uniforme et `scale.z = 1`.
  Les systèmes d’une même entrée doivent partager dimensions cibles et transformation de placement.
- Largeur, hauteur et position cibles ajustent proportionnellement la région source sans découpe ; `position.z` fixe l’empilement avec les calques ordinaires.
  `authoringBounds` facultatif sélectionne la région source ; le canevas source entier est utilisé par défaut.
- Rotation et échelle affectent l’enveloppe, pas l’émetteur source ; réinitialisez-les avant de cloner des calques pour une nouvelle disposition.
  Nom, opacité, temps et paramètres de particules modifiables continuent de mettre à jour IR source.
- Omettre `time_range` prolonge les particules et leurs ancêtres à la durée hôte ; les temps explicites restent inchangés. `meta.duration` contrôle la fenêtre de lecture hôte.
- Pour plusieurs sources, associez `sourceIndex` / `idMap` renvoyés au résultat d’importation GE d’origine du même index.
  L’exportation GE restaure et réconcilie les données source via `sources` ; le paquet DSL ne lit pas l’annexe GE.

Le placement de sources GE adapte le mouvement en espace monde et active par défaut la compensation de taille des sprites. Vérifiez `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING` et `GE_PARTICLE_DEPTH_CLIPPED`, entre autres diagnostics.
Pour chaque source, `sizeCompensation` accepte `false` ou un facteur positif fixe ; `particleTextureFills` fournit, par ID de composant ParticleSystem d’origine,
les valeurs de couverture d’opacité moyenne précalculées. Voir
le [guide des particules GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Erreurs courantes

| Symptôme | Cause | Solution |
| --- | --- | --- |
| Ordre des calques inchangé | DSL trie par `position.z` et non par tableau | Modifier la valeur initiale de `position.z` |
| Nouveau calque absent | Ajout non pris en charge en réécriture fidèle | Lire `onWarning` et ajouter côté IR |
| Données de préservation incompatibles | `preservedData` d’une autre scène | Conserver avec la DSL correspondante |
| Taille de police invalide | `size` et `line_height` doivent être supérieurs à 0 | Corriger les valeurs |

Poursuivez avec [Édition fidèle](../fidelity-editing/) ou revenez aux [Bonnes pratiques](../best-practices/).
