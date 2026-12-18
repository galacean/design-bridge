## Quels problèmes résout Design Bridge ?

Les ressources d’animation et de conception se répartissent entre Lottie, SVG, Figma, HTML, Shader et Galacean Effects (GE).
Chaque format possède son modèle de données, imposant souvent des conversions écrites pour chaque paire. Design Bridge introduit
un format intermédiaire indépendant de la source, **Animation IR**, accompagné d’une **DSL** facile à modifier par les humains et l’IA :

![Lottie et SVG sont importés dans Animation IR. IR est converti dans les deux sens avec GE et DSL. Les calques SVG statiques, GLSL et HTML/Figma suivent leurs propres parcours de conversion directe.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/tmfLTLVc9dsAAAAAQIAAAAgADuimAQFr/original)

Chaque paquet assure une étape de conversion, à composer selon les besoins. Les nouveaux adaptateurs d’animation réutilisent IR ; les shaders et fichiers de conception suivent leurs parcours directs.

## Vos cas d’usage

| Objectif | Parcours conseillé | Lecture |
| --- | --- | --- |
| Utiliser une animation Lottie dans Galacean Effects | `lottie-ir` → `ge-ir` | [Importer Lottie et SVG](./import-animation/) |
| Transformer SVG en scène animée ou calques statiques | `svg2ir` | [Importer Lottie et SVG](./import-animation/) |
| Générer ou modifier des animations par programmation | `animation-ir` | [Créer Animation IR](./author-animation-ir/) |
| Animer un texte ou une image | KiwiBeat → DSL → IR | [Créer des animations avec KiwiBeat](./kiwi-beat/) |
| Modifier une animation GE via DSL avec des utilisateurs ou une IA | `ge-ir` + `dsl-ir` | [Guide d’édition DSL](./dsl-editing/), [Édition fidèle](./fidelity-editing/) |
| Transformer un effet GLSL en matériau GE | `shader2ge` | [Guide Shader vers GE](./shader-to-ge/) |
| Reconstruire une page web en conception modifiable | `html2figma` | [Fichiers de conception et pages web](./design-to-ge/) |
| Intégrer une conception Figma au moteur d’animation | `figma2ge` | [Fichiers de conception et pages web](./design-to-ge/) |
| Comprendre un résultat de conversion inattendu | — | [Dépannage](./troubleshooting/) |

## Démarrer en cinq minutes

Après installation, deux appels suffisent pour convertir Lottie vers GE :

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` est synchrone. Les deux résultats contiennent `diagnostics` pour indiquer les sémantiques préservées,
normalisées, supprimées ou non prises en charge. **Vérifiez les diagnostics avant d’enregistrer ou de lire**, quel que soit le convertisseur.
Consultez [Premiers pas](./getting-started/) pour l’installation et le choix des paquets.

## Principes à connaître

- **La conversion n’est pas garantie sans perte** : les flèches indiquent les directions disponibles, sans promettre de restituer toute ressource. L’entrée, les diagnostics et l’environnement cible déterminent le résultat.
- **IR est un point central, pas un passage obligé** : HTML → Figma, Figma → GE et Shader → GE n’utilisent pas Animation IR. Choisissez le parcours le plus court adapté à l’entrée et à l’objectif.
- **L’édition suit le parcours de préservation** : conservez ensemble DSL et son fichier annexe, ainsi que le fichier annexe GE séparé. Après modification d’IR, réconciliez ce dernier avant l’exportation GE.
- **Les capacités du navigateur et de Node.js diffèrent** : les conversions centrales fonctionnent dans le navigateur ; l’entrée racine de `html2figma` exige notamment Node.js et Playwright. Voir [Environnements et limites](./runtime-and-limits/).

## Choisir un parcours d’apprentissage

1. **Importation rapide** : [Premiers pas](./getting-started/) → [Importer Lottie et SVG](./import-animation/) → [Bonnes pratiques](./best-practices/), pour convertir rapidement des ressources existantes vers GE.
2. **Comprendre le modèle** : [Parcours de conversion](./conversion/) → [Le modèle Animation IR](./animation-ir/) → [Créer Animation IR](./author-animation-ir/), pour étendre le système ou générer des scènes par programmation.
3. **Modifier et réécrire** : [Guide d’édition DSL](./dsl-editing/) → [Édition fidèle](./fidelity-editing/) → [Bonnes pratiques](./best-practices/), pour créer un éditeur ou intégrer des réécritures par IA.
4. **Conception et shaders** : [Fichiers de conception et pages web](./design-to-ge/), [Guide Shader vers GE](./shader-to-ge/).

Le sommaire à gauche répertorie les pages dans l’ordre d’apprentissage. Consultez la [référence API](../api/) pour les signatures de fonctions.

## Essayer en direct localement

Les exemples du manuel sont statiques. Pour charger vos ressources, observer les conversions et déboguer, clonez le dépôt puis
lancez `pnpm install && pnpm dev` pour démarrer l’atelier `web-packages` (par défaut `http://localhost:8080`).
Les pages, listes d’entrée et conseils de débogage figurent dans [Essayer l’atelier local](./playground/).
