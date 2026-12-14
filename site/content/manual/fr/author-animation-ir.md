# Créer Animation IR

Les convertisseurs produisent généralement IR, mais le construire soi-même aide à comprendre le modèle et convient aux jeux de test ou aux adaptateurs de sources personnalisées.
Ce chapitre part d’une scène minimale, puis ajoute des calques, des images clés et des ressources. Les définitions des champs font référence au [README animation-ir](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
et à la [référence API](../../api/?package=animation-ir).

## Scène minimale

`IRScene` comprend une composition d’entrée, une liste de compositions et un registre de ressources. `format` et `schemaVersion` ont des valeurs fixes.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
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

## Temps et coordonnées

- Le temps s’exprime en **images** ; chaque composition a sa propre `frameRate`. `60` images à 30 fps représentent 2 secondes.
- La période d’activité d’un calque est l’intervalle semi-ouvert `[inFrame, outFrame)`.
- L’origine est en haut à gauche, X vers la droite et Y vers le bas, en pixels. La rotation est en degrés, l’échelle est un facteur et les couleurs sont des RGBA dans `0..1`.
- `position` est la position de l’ancrage dans le repère parent ; `anchor` est le centre de rotation et d’échelle dans les coordonnées locales du calque.
- Le tableau `layers` suit l’ordre du peintre, du fond vers le premier plan. `parentId` ne transmet que les transformations et n’affecte pas l’ordre de dessin.

![L’origine est en haut à gauche. X va vers la droite et Y vers le bas. La période d’activité d’un calque inclut le début et exclut la fin. À 30 fps, 60 images représentent 2 secondes. position est la position de anchor dans le repère parent.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/H-FHT7Mh8vkAAAAAQHAAAAgADuimAQFr/original)

## Ajouter des calques

Le type du calque détermine les champs obligatoires :

| Type | Champs obligatoires |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (avec `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (nombre d’images de la composition), `content.emission`, `localBounds` |
| `null` | Aucun ; souvent utilisé comme parent de transformation |

Ajoutez ensuite un fond uni et un texte animé vers le bas, puis enregistrez une police système pour ce texte :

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

## Propriétés animées

Les propriétés animables (`position`, `scale`, `rotation`, `opacity`) sont distinguées par `type` :

- `{ type: 'static', value }` : valeur fixe.
- `{ type: 'keyframed', keyframes }` : séquence d’images clés. `frame` appartient au **domaine temporel de la composition**, et n’est pas un décalage par rapport au début du calque.
  L’interpolation entre deux images clés dépend de `outTangent` au départ et de `inTangent` à l’arrivée ; `hold` maintient la valeur jusqu’à l’image clé suivante.

`anchor` est statique. Le contenu du texte, la géométrie, le remplissage et le contour le sont également ; animez-les si nécessaire via la transformation de leur calque.

## Ressources

Les images et polices sont enregistrées dans `scene.assets` et référencées par les calques via `assetId` / `fontAssetId`. Sources possibles :

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Les sources intégrées stockent mimeType et les data en Base64 sans préfixe data:.
```

L’adaptateur doit résoudre les adresses relatives à partir de l’adresse source avant de les enregistrer. Les polices système dépendent de l’environnement ; la validation signale leur portabilité.

## Validation et gestion des erreurs

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // Lève IRValidationError en cas d’échec ; sinon, affine le type de input en IRScene.
```

Problèmes fréquents : ID dupliqués, références de ressources ou de précompositions introuvables, cycles de calques parents, absence de `localBounds` et plages temporelles invalides.
`validateIRScene` renvoie tous les problèmes à la fois, ce qui convient aux éditeurs ; `assertIRScene` permet d’échouer rapidement aux frontières d’un service.
Une validation réussie confirme uniquement la structure, pas le chargement des ressources ni l’identité des pixels.

## Sortie

Un IR valide peut être transmis directement aux convertisseurs :

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Consultez ensuite [Importer Lottie et SVG](../import-animation/) pour produire IR avec les convertisseurs.
