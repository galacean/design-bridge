# Parcours de conversion

Design Bridge comprend huit paquets indépendants couvrant les modèles d’animation, les fichiers de conception et les shaders. Choisissez selon l’entrée et la destination ;
il n’est pas nécessaire de tout convertir d’abord en Animation IR.

## Vue d’ensemble

| Paquet | Direction | Usage principal |
| --- | --- | --- |
| `@galacean/animation-ir` | Modèle d’animation 2D indépendant de la source | Types, images clés et validation ; référence unique d’IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Importer et exporter les calques et animations pris en charge |
| `@galacean/svg2ir` | SVG → IR / GE / calques statiques | Import vectoriel, scènes, séparation texte et images |
| `@galacean/ge-ir` | GE ↔ IR | Lire et générer Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | Représentation modifiable, validation et reconstruction fidèle |
| `@galacean/html2figma` | HTML / CSS → Figma | Générer Figma Scene, presse-papiers et fichiers `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | Décoder les fichiers de conception en scènes GE ; en développement |
| `@galacean/shader2ge` | Fragment shader GLSL → GE | Encapsuler matériaux plein écran, textures et chronologies |

Les flèches indiquent les directions disponibles, sans garantir toutes les fonctionnalités sans perte. Diagnostics, données de préservation et environnement cible déterminent le résultat.

## Importer vers IR

Lottie utilise [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) et GE [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Les diagnostics des résultats décrivent les sémantiques normalisées, supprimées ou non prises en charge.

## Édition bidirectionnelle entre GE, IR et DSL

Chaque étape de `GE ↔ IR ↔ DSL` possède sa propre API :

- GE → IR : [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE : [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL : [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR : [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

Les convertisseurs GE et DSL sont indépendants ; l’application les compose explicitement via IR. Conservez ensemble la DSL et `IRToDSLPreservedData`
comme paire. `GEToIRPreservedData` gère les sémantiques propres à GE. La bidirectionnalité ne garantit pas une restitution complète après toute modification.

Pour placer des systèmes de particules existants dans une nouvelle composition, `convertDSLToIR` accepte `particleSources` et renvoie `sourceInstances` ;
transmettez le résultat d’importation GE d’origine et la correspondance des ID via `sources` à `convertIRToGE`.
Le [guide d’édition DSL](../dsl-editing/) détaille les contraintes de placement et fournit un exemple complet.

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

La sortie GE est une JSONScene utilisable par un lecteur Galacean Effects compatible. Voir [Édition fidèle](../fidelity-editing/) pour le processus complet.

[L’exemple du coffret cadeau de KiwiBeat](../kiwi-beat/) montre comment exporter le même DSL vers Lottie et GE.

## HTML / CSS vers Figma

Pour reconstruire les données de conception d’une page web, utilisez `@galacean/html2figma` sans passer par Animation IR.
Il extrait la disposition rendue, le texte, les images et les styles pris en charge pour produire Figma Scene, le presse-papiers ou des fichiers `.fig`.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Vérifiez `result.validation` avant d’utiliser `result.bytes`. L’entrée racine cible Node.js et dépend de Playwright Chromium ;
dans le navigateur, l’extraction passe par `@galacean/html2figma/browser` et la production par `/browser/file` ou `/browser/clipboard`.
Les chaînes HTML, Document et les projets virtuels ou ZIP avec ressources ont des entrées distinctes ; voir
[l’API html2figma](../../api/?package=html2figma).

L’exportation `.fig` utilise par défaut une disposition instantanée. L’exportation navigateur encode les tracés des glyphes et exige par défaut tous les glyphes du texte visible ;
fournissez les octets des polices ou l’accès Local Font Access. Les valeurs par défaut, polices et opérations de presse-papiers figurent dans [Fichiers de conception et pages web](../design-to-ge/).

Il s’agit d’un instantané de page : interactions JavaScript, chronologies CSS et logique applicative ne deviennent pas des comportements Figma.
Le texte reste modifiable, mais les polices, ressources et limites CSS influencent le résultat. L’appelant contrôle scripts, réseau et fichiers ;
désactiver les scripts ou le réseau n’isole pas complètement les fichiers locaux.

## Fichiers Figma vers GE

Pour intégrer `.fig` au moteur d’animation, utilisez le paquet indépendant `@galacean/figma2ge` :

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` contient les octets du fichier `.fig` fournis par l’appelant. Vérifiez `result.issues`, puis transmettez `result.scene` à un lecteur compatible.
Le paquet reste en développement : certaines dispositions, effets, textes et composants sont approximés ou omis. Il ne récupère pas les données via les URL ou l’API Figma.
Il utilise son Figma IR interne, distinct d’Animation IR.

`HTML / CSS → Figma → GE` exige de chaîner explicitement les deux paquets ; ce n’est pas une conversion sans perte en un clic du site au moteur.
Voir le [README figma2ge](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## Shaders GLSL vers GE

Pour des effets procéduraux existants, `@galacean/shader2ge` génère directement une GE JSONScene sans passer par IR.
Il accepte les fragment shaders GE utilisant `main()` ou `mainImage` et produit un quadrilatère plein écran, le shader, les matériaux et la chronologie.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

Avant d’utiliser `result.scene`, vérifiez `result.diagnostics`. La conversion ne nécessite pas de lecteur ; la lecture exige un GE Runtime compatible
et WebGL 1.0. Les textures d’image et certains uniforms sont configurables ; les valeurs non prises en charge peuvent produire avertissements ou valeurs de repli.

La conversion vise un fragment shader en une passe sur une géométrie plein écran fixe. Elle ne prend pas en charge GLSL ES 3.0, les vertex shaders personnalisés,
les tampons de rétroaction ni l’orchestration multipasse, et ne remplace pas la compilation GPU ni la validation à l’exécution.
Voir [l’API shader2ge](../../api/?package=shader2ge).

## Composer et vérifier

Choisissez d’abord l’entrée et la destination, puis installez les paquets nécessaires. Conservez diagnostics et fichiers annexes associés, et vérifiez polices, ressources et
environnement cible. Une structure valide ne garantit pas l’identité des pixels. Voir [Environnements et limites](../runtime-and-limits/) pour les contraintes complètes.
