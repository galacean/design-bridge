# Le modèle Animation IR

Animation IR est un modèle d’animation 2D indépendant de la source. `@galacean/animation-ir` constitue la référence unique pour les types et la validation.

## Scènes et compositions

[IRScene](../../api/animation-ir/current/IRScene/) contient la liste des compositions, l’ID de la composition d’entrée et le registre des ressources. Les compositions référencent des calques, qui peuvent référencer des précompositions partagées. Les ID représentent des identités stables et ne déterminent pas l’ordre de rendu.

## Temps, coordonnées et animation

Les calques contiennent des champs de temps et de transformation distincts. Les propriétés peuvent être des valeurs statiques ou des séquences d’images clés. Le convertisseur traduit la sémantique des coordonnées et du temps du format source en IR. Ne copiez pas directement ses champs bruts dans IR.

## Validation

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

Les rapports de validation distinguent erreurs et avertissements. Un avertissement sur la portabilité d’une ressource ou un contenu vide ne signifie pas que le modèle est invalide. Pour créer une scène vous-même, consultez [Créer Animation IR](../author-animation-ir/) ; sinon, poursuivez avec les [parcours de conversion](../conversion/).
