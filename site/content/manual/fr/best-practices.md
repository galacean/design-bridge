# Bonnes pratiques

Cette page propose des pratiques par scénario. Les exemples sont statiques et ne s’exécutent pas dans la page. Pour des résultats en direct, voir [Essayer l’atelier local](../playground/).

## Scénario 1 : publier Lottie dans GE

1. Validez immédiatement après conversion avec `validateIRScene` avant de générer GE.
2. Parcourez `diagnostics` ; journalisez `dropped` et `unsupported` dans la construction, et soumettez `approximated` à une vérification de conception.
3. Résolvez les chemins relatifs via `resourceBaseUrl` absolue. `extractLottieFromZip` transforme les ressources internes prises en charge en Data URL ;
   les ressources externes absentes du ZIP doivent rester accessibles à l’exécution.
4. Vérifiez des images représentatives dans la comparaison de l’atelier, puis lancez les régressions par lots.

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

## Scénario 2 : édition contrôlée de GE, y compris par IA

Le parcours est `GE → IR → DSL → modification → IR → GE`. Conservez les deux jeux de données associés et limitez les modifications DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Modification manuelle ou par un modèle

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (annexe GE) et `editable.preservedData` (annexe DSL) doivent être stockés avec la scène qui les a produits ;
  ne les réutilisez pas entre scènes.
- Après réécriture de DSL vers un nouvel IR, réconciliez d’abord l’annexe GE avec `updateGEToIRPreservedData` avant l’exportation GE.
- Validez d’abord la sortie du modèle avec `validateDSL`. En cas d’échec, renvoyez les problèmes au modèle pour correction au lieu d’un repli silencieux.
- Modifiez uniquement les champs nécessaires. L’annexe restitue les calques inchangés pour préserver au mieux les sémantiques GE d’origine.
- `convertDSLToIR` propose les rappels `onChange` / `onWarning` pour auditer les modifications réellement appliquées.
- Les paquets GE et DSL sont indépendants et chaînés par l’application. Stockez les annexes dans des champs séparés et transmettez-les seulement à leur adaptateur.

## Scénario 3 : animation vectorielle SVG et calques texte/image

- Pour lire : `convertSVGToGE` produit GE ; vérifiez `warnings` avant de transmettre au lecteur.
- Pour poursuivre l’édition : `convertSVGToIR`, puis le parcours d’édition DSL.
- Pour livrer des calques : `convertSVGToLayers` ; centralisez la lecture des images avec `loadImage`, ainsi que l’authentification et le cache.
- L’exportation statique navigateur rastérise les graphismes compatibles en PNG. Conservez l’ordre du tableau, vérifiez les avertissements et choisissez la résolution avec `rasterScale`.
  Node ne fournit pas ce parcours de rastérisation navigateur.
- Un SVG dynamique tire sa durée de l’intervalle d’activation SMIL ; pour un SVG statique, fournissez explicitement `durationSeconds` sans dépendre du défaut.
- Les polices doivent être disponibles à l’exécution GE et injectées via `fonts`.

## Scénario 4 : reconstruire une page web dans Figma

- Fixez `viewport`, désactivez les scripts inutiles et regroupez les ressources dans un ZIP ou projet virtuel. Node propose aussi `networkPolicy: 'offline'` ;
  l’API navigateur n’a pas de commutateur hors ligne équivalent.
- Fournissez les octets des polices ou Local Font Access lors de l’exportation navigateur. La génération `.fig` refuse par défaut les glyphes absents du texte visible.
  Utilisez la disposition instantanée pour préserver les positions mesurées et Auto Layout uniquement pour une redistribution voulue.
- Après génération, vérifiez `result.validation` avant d’écrire `result.bytes`.
- Interactions et animations CSS ne sont pas restituées ; utilisez le résultat comme instantané de conception.
- Utilisez la racine dans Node.js et `@galacean/html2figma/browser` dans le navigateur, sans y importer la chaîne Playwright.

## Scénario 5 : conception Figma vers GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

Le paquet reste en développement. Après chaque mise à jour, testez les mêmes fichiers `.fig` représentatifs, surtout dispositions, textes et effets approximés ;
pour un parcours complet du web au moteur, chaînez explicitement `html2figma` et `figma2ge` sans attendre une étape unique sans perte.

## Scénario 6 : shader comme fond procédural

- Gardez un fragment shader en une passe avec syntaxe WebGL 1.0 et vérifiez d’abord sa compilation dans le GE Runtime cible.
- `uniformOverrides` expose les paramètres, `channelTextures` lie les textures d’image et `result.uniforms` permet de générer un panneau de réglage.
- Définissez explicitement `duration`, `previewSize` et `endBehavior` sans dépendre des valeurs de 5 secondes et 512×512.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Habitudes générales d’ingénierie

| Habitude | Raison |
| --- | --- |
| Toujours lire diagnostics, avertissements ou issues | Une conversion réussie ne garantit pas la préservation sémantique |
| Conserver séparément la base d’édition | Les adaptateurs GE/IR/DSL préservent l’entrée ; l’exportation HTML Node met à jour les sources de polices des nœuds fournis |
| Stocker l’annexe avec son résultat | Les données de préservation correspondent à une scène précise |
| Utiliser de petits exemples stables | Les régressions par lots révèlent les écarts après mise à jour |
| Importer uniquement les entrées publiques | Les chemins internes ne sont pas un contrat stable |
| Vérifier les pixels dans le lecteur cible | Une validation réussie ne garantit pas un rendu identique |

Pour approfondir : [Guide d’édition DSL](../dsl-editing/), [Guide Shader vers GE](../shader-to-ge/) et [Fichiers de conception et pages web](../design-to-ge/).

Ensuite : [Dépannage](../troubleshooting/), puis [Essayer l’atelier local](../playground/).
