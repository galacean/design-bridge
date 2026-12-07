# Importer Lottie et SVG

Ce chapitre présente les deux entrées d’animation les plus courantes selon le parcours entrée → IR → validation → sortie. Vous pourrez convertir Lottie ou SVG en
scènes Galacean Effects (GE) et comprendre les diagnostics.

## Lottie → IR → GE

`@galacean/lottie-ir` accepte un objet JSON Lottie ou une chaîne sérialisée. La conversion est synchrone et lève `LottieConverterError` en cas d’échec.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` doit être absolue pour résoudre les chemins relatifs des images et polices Lottie ; la conversion ne télécharge pas les ressources externes.
- Chaque entrée de `diagnostics` contient `action` (`normalized`, `approximated`, `dropped`, `unsupported`) et un chemin JSON,
  pour localiser les fonctionnalités approximées ou supprimées.
- `convertIRToGE` renvoie `scene` (GE JSONScene), `diagnostics` et `itemLayerIds` (correspondance entre éléments GE et calques IR).

### ZIP avec ressources

Les ressources sont souvent livrées en ZIP. Extrayez d’abord JSON et ressources avant la conversion ; les ressources internes deviennent des Data URL.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Un texte ponctuel statique rempli avec `chars` intégré peut devenir un calque vectoriel Shape : les contours des glyphes sont préservés, mais le texte n’est plus modifiable.
Les glyphes absents ou non pris en charge reviennent au texte avec police et signalent `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Les masques d’auteur prennent en charge un sous-ensemble de tracés add/subtract/intersect ordonnés, fermés, statiques et opaques. Une entrée incompatible supprime tout le groupe
et signale `LOTTIE_UNSUPPORTED_MASK`. IR peut préserver des masques de luminance non exportables vers GE ; lisez les diagnostics d’importation et d’exportation GE.

## SVG → GE

`@galacean/svg2ir` fournit [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) pour convertir une chaîne SVG en scène GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` est la GE JSONScene ; `warnings` liste les fonctionnalités SVG supprimées ou dégradées. Pour un SVG statique, `durationSeconds` fixe la durée ;
un SVG animé par SMIL suit son intervalle d’activation. Le contexte `splitSVG` préserve les données SVG spécifiques et réutilise IR déjà analysé, sans relire la source.

### Obtenir uniquement IR

Pour poursuivre l’édition dans IR, appelez [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/). Le résultat est
`{ ir, warnings }`. Continuez ensuite avec `convertIRToGE` ou `convertIRToDSL`.

### Exportation en calques statiques

Pour la conception et la séparation texte/images, utilisez `convertSVGToLayers`, qui renvoie une Promise :

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` contient les dimensions du canevas, `data` les calques image et texte. `loadImage` renvoie les octets bruts et le type MIME, pas du Base64, et convient aux images authentifiées. À défaut, `fetch` est utilisé ; les Data URL intégrées ne nécessitent aucune lecture.
Voir [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/) pour la signature du rappel.

- Créez les calques dans l’ordre du tableau `data` pour conserver l’ordre du peintre. Le texte SVG natif reste modifiable, sans reconnaissance du texte des images ; les limites sont en pixels du canevas.
- Le navigateur peut rastériser les graphiques statiques autonomes en PNG transparents, avec dégradés, filtres, motifs, découpes et masques pris en charge.
  Les effets de groupe peuvent fusionner les sous-graphismes ; texte et images natifs restent séparés.
- La rastérisation exige SVG, Canvas et les images. L’exportation Node signale les graphismes non rastérisables. Les groupes mixtes avec texte/images natifs et les ressources externes ne sont pas toujours compatibles.
- `rasterScale` vaut `2` par défaut et ne modifie que la résolution raster, pas la taille affichée. Le raster de travail est limité à 16 millions de pixels.
  La géométrie vectorielle rastérisée n’est plus modifiable ; les modes de fusion autres que normal sont dégradés avec avertissement.
- L’exportation statique supprime les éléments SMIL sans échantillonner les images animées. `strict: true` refuse les fonctionnalités incompatibles et les dégradations de style ; une rastérisation réussie ne produit qu’une information.

Ces capacités concernent les calques statiques et n’ajoutent pas les filtres ou motifs au parcours SVG → IR → GE.

## Lire les diagnostics

| Champ | Signification | Conseil |
| --- | --- | --- |
| `info` + `normalized` | Sémantique source normalisée | Aucune action généralement nécessaire |
| `warning` + `approximated` | Effet approximé | Vérifier visuellement dans le lecteur cible |
| `warning` + `dropped` | Fonctionnalité supprimée | Évaluer l’impact visuel et adapter la ressource si nécessaire |
| `warning` + `unsupported` | Fonction source non prise en charge | Modifier la conception ou choisir un autre parcours |

Les diagnostics documentent directement les différences de format. Journalisez-les avant enregistrement ou publication et vérifiez un échantillon d’images représentatives.
Poursuivez avec les [Parcours de conversion](../conversion/) pour les six autres paquets, ou les [Bonnes pratiques](../best-practices/).
