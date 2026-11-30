# Fichiers de conception et pages web

Ce chapitre couvre deux directions indépendantes d’Animation IR : HTML/CSS → Figma (`@galacean/html2figma`) et Figma `.fig` → GE (`@galacean/figma2ge`).
Vous devez les chaîner explicitement ; il n’existe pas de parcours sans perte en un clic.

## HTML / CSS → Figma

### Choisir l’entrée

| Environnement | Chemin d’importation | Description |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` ou `/node` | Playwright Chromium ; lecture des fichiers locaux |
| Navigateur | `@galacean/html2figma/browser` | iframe et `Document`, sans Node.js |
| ZIP navigateur | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Sortie navigateur | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Presse-papiers et téléchargement `.fig` |

### Node.js : fichier HTML → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

Exécutez d’abord `pnpm exec playwright install chromium` dans le projet consommateur. `extractSceneDocument` conserve les diagnostics d’extraction ;
`extractScene` ne renvoie que le nœud racine de scène. Les deux acceptent une chaîne HTML lorsque leur deuxième paramètre vaut `true`.
Un échec de validation structurelle fait lever une exception lors de la génération ; même en cas de succès, vérifiez les avertissements renvoyés.

### Navigateur : chaîne HTML ou ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

Cet exemple composé de formes n’exige aucune configuration de police. Un ZIP `file` obtenu par sélecteur de fichier peut fournir CSS, images et polices locales :

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Les ressources de projet absentes sont signalées dans `diagnostics` par `RESOURCE_NOT_FOUND` ; réutilisez le même `createFigmaFileFromSceneDocuments`
pour exporter `projectDocument`. L’entrée racine Node fournit son propre `extractSceneDocumentFromProject`.

### Disposition, polices et presse-papiers

`.fig` utilise `layoutMode: 'snapshot'` par défaut, préservant positions et dimensions mesurées ; `layoutMode: 'auto-layout'` infère une disposition redistribuable,
ce qui peut modifier l’apparence. La génération du presse-papiers infère Auto Layout.

Le navigateur peut encoder les vrais tracés des glyphes. Fournissez les octets de polices correspondant au CSS rendu ou, dans un navigateur Chromium compatible,
utilisez Local Font Access avec autorisation utilisateur sous HTTPS / localhost. `localFontAccess` accepte `auto` (défaut), `disabled` et `required`.
Si la police est déjà lue en `fontBytes` :

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

Le document doit utiliser les mêmes famille, graisse et style. Chargez les polices CSS avant l’extraction.

| Environnement d’exportation `.fig` | Défaut si des glyphes visibles manquent | Option |
| --- | --- | --- |
| Node.js | Avertissement ; glyphes de substitution possibles | `requireTextGlyphs: true` refuse les glyphes absents |
| Navigateur | Refus des glyphes obligatoires absents | `requireTextGlyphs: false` autorise le repli en texte modifiable |

Autoriser le repli ne garantit ni visibilité dans Figma ni disposition identique. Les emoji colorés du texte horizontal gauche-droite peuvent être capturés en images ;
`rasterizeSyntheticText: true` permet aussi de capturer en images les styles de police synthétiques compatibles du navigateur et signale `TEXT_RASTERIZED` ;
ces segments ne sont alors plus modifiables comme texte.

Préparez d’abord les données du presse-papiers, puis écrivez-les dans le rappel du clic d’un bouton :

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` est un bouton fourni par l’application ; l’écriture reste soumise aux permissions et au contexte sécurisé du presse-papiers.
Dans Node, `createCurrentFigmaClipboard` prépare les données de façon asynchrone ; l’application hôte effectue l’écriture réelle.

### Politique de sécurité

L’extraction HTML exécute des contenus non fiables ou partiellement fiables :

| Politique | Valeurs | Signification |
| --- | --- | --- |
| Navigateur `scriptPolicy` | `disabled` / `sandboxed` (défaut) / `trusted` | Pas d’exécution / iframe isolée / permissions de l’appelant |
| Node `scriptPolicy` | `trusted` (défaut) / `disabled` | Exécuter ou non les scripts d’entrée |
| Node `networkPolicy` | `allow` (défaut) / `offline` | Intercepter ou non les requêtes HTTP(S) |
| Node `maxInputBytes`, `timeoutMs` | Défaut 10 MiB, 30 secondes | Taille HTML d’entrée et délai d’extraction |
| Navigateur `timeoutMs`, `signal` | Défaut 60 secondes, `AbortSignal` facultatif | Délai et annulation ; aucune option `maxInputBytes` |

Le mode hors ligne Node **n’isole pas** l’accès aux fichiers locaux et ne contrôle pas la génération ultérieure de fichiers ou du presse-papiers.
Dans le navigateur, `disabled` désactive seulement les scripts, pas les requêtes d’images/polices ; les scripts isolés peuvent encore demander des ressources externes.
Traitez les pages non fiables dans un processus isolé avec restrictions système sur fichiers, réseau et ressources. N’intégrez ni secrets ni adresses de services internes dans les pages.

### Validation et attentes

- La génération valide entrées ZIP, références de nœuds, index de blobs, empreintes d’images et autres structures ; vérifiez impérativement `validation`.
- Vérifiez la structure d’un `.fig` existant depuis la racine du dépôt avec `make verify-fig FILE="/absolute/path/design.fig"`.
- Le résultat est un **instantané de page**. Le texte compatible est modifiable, mais pas les interactions JS, animations CSS ou logique applicative. Flex/Grid, dégradés, ombres, flous et bordures de tableaux sont partiellement mappés.
- SVG en ligne, pixels Canvas lisibles et affiches vidéo statiques peuvent être capturés en images, mais pas les images d’une vidéo en lecture.
  `IMAGE_CAPTURE_MISSING` et `BACKGROUND_IMAGE_CAPTURE_MISSING` aident à localiser les pixels absents.
- Navigateur et Node génèrent les glyphes, mais résolution des polices, façonnage, repli et permissions diffèrent parfois. Écritures complexes, polices mixtes, texte droite-gauche ou vertical peuvent diverger de la source.
- L’exportation Node met à jour les sources de polices des nœuds fournis ; copiez la scène auparavant si une base inchangée est nécessaire.
- Une structure valide ne garantit pas l’identité des pixels ; effectuez un test rapide dans Figma natif avant publication.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` accepte les entrées ZIP stored / deflate et les données deflate / zstd dans `canvas.fig`, y compris dans le navigateur.
- `ConvertOptions` accepte `compositionName`, `compositionDuration` et `includeInvisibleNodes`.
- `result.scene` est une GE JSONScene compacte ; `result.debugMap` conserve les correspondances entre nœuds Figma et éléments GE pour le diagnostic.
- `result.issues` contient avertissements et erreurs. Le convertisseur peut renvoyer une scène malgré des issues ; une liste vide **ne garantit pas** une fidélité complète.
- Aucune interaction de prototype ni lecture via URL/API Figma ; l’appelant doit fournir les octets `.fig`.
- Le paquet reste en développement : Auto Layout, effets, textes et composants sont approximés ou omis. Vérifiez les droits sur les ressources `.fig` avant des tests publics.

## Chaîner : page web → Figma → GE

Il n’existe pas de parcours en un clic : utilisez `html2figma` pour obtenir les octets `.fig`, puis décodez et convertissez comme ci-dessus. Chaque étape a ses diagnostics et limites ;
les écarts s’accumulent. Vérifiez séparément `validation` et `issues`, puis visuellement dans GE Runtime. Avant le chaînage, testez des pages représentatives pour confirmer
que `.fig` peut être lu par `decodeFigFile`.

Pour essayer en direct, utilisez les pages `/html2figma` et `/figma2ge` de l’atelier ; voir [Essayer l’atelier local](../playground/).
