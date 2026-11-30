# Essayer l’atelier local

Ce site fournit uniquement documentation et exemples statiques. Pour exécuter les conversions, régler les paramètres et voir le rendu en direct, utilisez
l’atelier `web-packages` du dépôt source. Cette application locale Vite + React de débogage n’est pas publiée comme bibliothèque npm.

## Démarrer

Node.js 24+ et pnpm 10+ sont requis.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Ouvrez `http://localhost:8080`. L’atelier n’a pas de commande de construction de production et s’utilise uniquement via le serveur de développement.

Pour l’extraction HTML Node/Playwright, installez Chromium séparément une fois :

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Choisir une page selon l’objectif

| Je souhaite… | Ouvrir | Description |
| --- | --- | --- |
| Convertir Lottie en GE, prévisualiser et exporter une vidéo | `/lottie2ge` | Première page conseillée |
| Modifier DSL et prévisualiser GE | `/dsl2ge` | Aperçu en direct et export JSON |
| Déboguer des shaders GLSL | `/shader2ge` | Édition, réglages et aperçu GE |
| Transformer une page web en données Figma | `/html2figma` | ZIP / HTML → Figma Scene, presse-papiers et `.fig` |
| Importer un fichier `.fig` | `/figma2ge` | Décodage, conversion et aperçu de scène |
| Modifier la DSL ou IR de GE | `/ge2dsl-bundle`, `/ir-editing` | Décomposition, édition et reconstruction fidèle |
| Vérifier la fidélité aller-retour | `/ge2ir`, `/ge2dsl` | Comparaison aller-retour GE |
| Comparer les écarts de rendu | `/frame-test` | Comparaison image par image Lottie / GE |
| Comparer le rendu SVG | `/svg-frame-test` | Comparaison SVG / GE, aperçu et exportation |
| Exécuter des régressions d’images par lots | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, aller-retour GE ou SVG |
| Valider DSL | `/dsl-validator` | Vérification du format et de la sémantique |

## Ordre d’apprentissage conseillé

1. `/lottie2ge` : chargez Lottie et observez résultat et diagnostics en parallèle de [Importer Lottie et SVG](../import-animation/).
2. `/ir-editing` ou `/ge2dsl-bundle` : décomposez GE en données modifiables et reconstruisez-le pour comprendre [l’édition fidèle](../fidelity-editing/).
3. `/frame-test` : comparez format source et sortie GE d’une même ressource pour juger approximations et suppressions.
4. `/shader2ge`, `/html2figma`, `/figma2ge` : explorez les autres parcours selon vos besoins.

## Entrées et sorties locales

Les chemins sont relatifs à `web-packages/`. Les sélecteurs GE, DSL et Lottie lisent des URL JSON HTTP(S) depuis des listes, sans scanner les dossiers locaux :

| Chemin | Usage |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Conversion Lottie, comparaison d’images et régressions par lots |
| `tests/fixtures/ge/urls.txt` | Aller-retour GE et édition DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL vers GE et validation du format |
| `tmp/dsl-input` | Sortie de lot GE → DSL ; absente du sélecteur DSL |
| `tmp/output` | Scènes et images converties enregistrées |
| `tmp/html-input` | Téléversements HTML/ZIP temporaires, nettoyés par l’API |

Saisissez une URL par ligne ; lignes vides et doublons sont ignorés. Une liste vide ne sélectionne rien ; une liste absente ou une URL invalide produit une erreur.
Les accès navigateur doivent respecter CORS ; utilisez le sélecteur pour les importations locales ponctuelles prises en charge.
La comparaison SVG utilise les exemples locaux de `tmp/svg_input` et `tmp/svg_dynamic_tests/` ; les sorties `tmp/` sont ignorées par Git.

La commande d’installation prépare Chromium pour l’extraction HTML Node. La CLI de régression utilise Chrome, Chromium ou Edge local ;
définissez `CHROME_EXECUTABLE` si la détection automatique échoue. Utilisez l’atelier et l’API de fichiers uniquement sur des machines de développement.

## Déboguer vos conversions

- Après modification de `packages/*/src`, le serveur utilise les sources du workspace sans construction préalable.
- Reproduisez le problème dans la page, puis sauvegardez l’entrée minimale comme jeu de test du paquet concerné.
- Exécutez les tests d’un seul paquet : `pnpm --filter @galacean/lottie2ir test`.
- Les détails des pages, interfaces de lots et conventions de dossiers figurent dans le
  [README web-packages](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md) du dépôt.

En cas d’écart, consultez [Environnements et limites](../runtime-and-limits/), puis vérifiez le contrat dans la [référence API](../../api/).
