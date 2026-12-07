# Premiers pas

Design Bridge fournit des bibliothèques de conversion TypeScript composables. Choisissez les paquets selon le format d’entrée et utilisez Animation IR comme format intermédiaire commun.

## Installation

Node.js 24 ou ultérieur est requis. Les applications peuvent installer les paquets nécessaires individuellement ; le développement de ce dépôt utilise pnpm 10.

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## Première conversion

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` représente votre objet d’animation Lottie. Vérifiez les diagnostics avant d’enregistrer ou de lire le résultat.

## Quel paquet utiliser ?

| Entrée | Destination | Paquets |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE, IR ou calques statiques | `@galacean/svg2ir` |
| GE existant | DSL / IR modifiable | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| Fragment shader GLSL | GE | `@galacean/shader2ge` |

## Ordre de lecture conseillé

1. [Parcours de conversion](../conversion/) : découvrez les huit paquets et les parcours possibles pour choisir ceux qui conviennent.
2. [Le modèle Animation IR](../animation-ir/) et [Créer Animation IR](../author-animation-ir/) : comprenez le modèle de données commun.
3. [Importer Lottie et SVG](../import-animation/), [Guide Shader vers GE](../shader-to-ge/) et [Fichiers de conception et pages web](../design-to-ge/) : choisissez le parcours selon l’entrée.
4. [Guide d’édition DSL](../dsl-editing/) et [Édition fidèle](../fidelity-editing/) : apprenez l’édition aller-retour GE ↔ IR ↔ DSL.
5. [Bonnes pratiques](../best-practices/) et [Dépannage](../troubleshooting/) : appliquez les recommandations et identifiez les problèmes selon leurs symptômes.
6. [Essayer l’atelier local](../playground/) et [Environnements et limites](../runtime-and-limits/) : déboguez en direct et découvrez les limites d’exécution.

Vous pouvez aussi consulter directement le contrat d’entrée de [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/).
