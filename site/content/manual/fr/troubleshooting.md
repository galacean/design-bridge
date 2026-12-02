# Dépannage

Recherchez les causes par symptôme. Lisez d’abord les diagnostics : ils expliquent directement ce que le convertisseur a modifié et pourquoi.

## Repères des diagnostics

| Source | Emplacement | À examiner |
| --- | --- | --- |
| `lottie2ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action` (`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | Fonctionnalités SVG dégradées ou supprimées |
| `shader2ge` | `diagnostics[]` | `code` et `severity` ; **traiter les erreurs d’abord** |
| `figma2ge` | `issues[]` | Avertissements et erreurs ; `debugMap` localise les nœuds |
| `html2figma` | `diagnostics`, `validation` | Ressources absentes ; validation de structure |
| `animation-ir` | `validateIRScene` : `errors` / `warnings` | `code` stable, `path`, `layerId` |
| `dsl-ir` | `validateDSL` : `errors` / `warnings` | `code`, `path`, `layerId` |

## Échec de conversion avec exception

| Symptôme | Cause possible | Solution |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | Distinguer selon `error.code` et lire `details` ; le ZIP doit contenir Lottie JSON |
| Exception DSL → IR | DSL invalide ou données incompatibles | D’abord `validateDSL` ; `preservedData` doit provenir de la même scène |
| Exception IR → GE, particules | Données de préservation GE fiables absentes | Restituer `preservedData` associé ou fournir import d’origine et correspondances d’ID d’instance via `sources` |
| Exception de placement `particleSources` | Géométrie cible ou liaison source invalide | Feuille de particules racine, placement statique, échelle XY uniforme ; lier un système ou un groupe couplé complet |
| Exception GE → IR | Composition d’entrée absente ou données obligatoires invalides | Vérifier `compositions` dans JSONScene |
| Décodage `.fig` échoué | Pas un ZIP Figma ou données compressées corrompues | Confirmer la présence de `canvas.fig` ; vérifier avec `make verify-fig` |

## Conversion réussie, résultat incorrect

| Symptôme | Cause | Solution |
| --- | --- | --- |
| Images/polices absentes dans IR/GE | Chemins relatifs non résolus ; IR/GE ne lit pas les ressources | Fournir `resourceBaseUrl` absolue ou ZIP / Data URL et prévoir le chargement à l’exécution |
| Police différente de la conception | Polices système dépendantes de l’environnement | Fournir les polices ; la validation signale `IR_ASSET_FONT_SYSTEM_PORTABILITY` |
| Effets absents ou déformés | Diagnostic `dropped` / `approximated` / `unsupported` | Localiser via `path`, modifier la conception ou accepter l’approximation |
| Propriétés perdues après aller-retour GE | Annexe GE non restituée ou non réconciliée après édition IR | Fournir `preservedData` ; après édition IR, d’abord `updateGEToIRPreservedData` |
| Édition DSL sans effet | Modification non prise en charge, comme ajout ou changement de type | Lire `onWarning` ; modifier côté IR |
| Ordre des calques incorrect | Ordre du tableau pris pour l’occlusion | IR suit l’ordre du peintre du tableau ; DSL utilise `position.z` initial |
| Temps incorrect | Confusion secondes/images | IR utilise des images avec fréquence propre à chaque composition ; DSL et GE des secondes |
| Animation plus longue ou courte | `endBehavior` diffère entre composition et calques | Définir explicitement `loop` / `freeze` / `destroy` |
| Rendu différent malgré validation | Structure valide sans garantie pixel | Vérifier polices, ressources et version dans le lecteur cible |
| Formes SVG statiques absentes sous Node | Rastérisation exige SVG et Canvas navigateur | Exporter dans le navigateur ; vérifier avertissements et limite de travail de `rasterScale` |
| Texte Lottie non modifiable | Glyphes intégrés convertis en formes | Conserver une source de texte avec police et vérifier les diagnostics de repli |

## Shader

| Symptôme | Solution |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | Utiliser GLSL ES 1.0 : `varying`, `gl_FragColor`, `texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | Fournir `main()` écrivant `gl_FragColor`, ou `mainImage` |
| Compilation shader échouée à la lecture | Pas de compilation GLSL complète ; vérifier syntaxe et précision sur appareil cible |
| Valeurs externes sans effet | Vérifier `UNIFORM_OVERRIDE_*` ; remplacer `vec2`/`vec3` par `vec4` |
| Texture blanche | `TEXTURE_FALLBACK_USED` : vérifier URL, CORS et forme d’entrée |

## HTML → Figma

| Symptôme | Solution |
| --- | --- |
| Extraction Node échouée | Confirmer Playwright Chromium installé ; vérifier `timeoutMs` et `maxInputBytes` |
| Ressources absentes | Lire `RESOURCE_NOT_FOUND` ; inclure les ressources locales via ZIP / VirtualProject |
| Exportation `.fig` navigateur : glyphes absents | Fournir les octets `fonts` compatibles ou Local Font Access ; la couverture est vérifiée par défaut |
| Mesures de texte différentes | Les deux gèrent les tracés ; aligner famille, graisse, style, octets de police et façonnage, puis vérifier les avertissements |
| Texte devenu image | Lire `TEXT_RASTERIZED` ; emoji colorés et styles synthétiques activés perdent l’édition en texte |
| Disposition modifiée à l’import | `.fig` utilise `snapshot` par défaut ; activer `auto-layout` uniquement pour inférer un flux |
| Animation absente | Le paquet produit un instantané, sans animations ni interactions |

## Environnement et construction

| Symptôme | Solution |
| --- | --- |
| Installation refusée | Le dépôt impose pnpm ; Node 24+ et pnpm 10+ requis |
| Ressources GE/DSL/Lottie non listées | Renseigner les URL JSON HTTP(S) dans `web-packages/tests/fixtures/<format>/urls.txt` ; vérifier CORS et erreurs de liste |
| API Node importée dans le navigateur | Utiliser les sous-entrées navigateur, sans chaîne Playwright |

Si le problème persiste, conservez l’entrée minimale, les diagnostics et la version du paquet, reproduisez dans l’atelier, puis [ouvrez une issue](https://github.com/galacean/design-bridge/issues).
Consultez aussi [Environnements et limites](../runtime-and-limits/).
