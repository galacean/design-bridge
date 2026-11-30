# Environnements et limites

Lors de l’installation d’une bibliothèque, choisissez l’environnement adapté à son point d’entrée public.

## Navigateur et Node.js

Le développement du dépôt et les usages Node.js documentés exigent Node.js 24+. Le dépôt utilise pnpm 10+.
Les applications navigateur doivent utiliser des entrées publiques compatibles :

| Paquet | Entrée et environnement |
| --- | --- |
| `animation-ir` | Entrée racine ESM pour les types ; `/validator` et `/adapter` pour validation et outils d’adaptation partagés |
| `ge-ir`, `dsl-ir`, `lottie2ir`, `shader2ge`, `figma2ge` | Entrée racine publique avec versions ESM et CommonJS |
| `svg2ir` | Les exports conditionnels racine choisissent l’initialisation Node avec `svgdom` ou l’entrée navigateur ; aucun sous-chemin `/node` |
| `html2figma` | La racine et `/node` utilisent Playwright Chromium ; `/browser` et ses entrées `/zip`, `/file`, `/clipboard` utilisent les API navigateur |

L’extraction HTML Node exige Playwright Chromium installé ; l’extraction navigateur utilise DOM et iframe sans installation de Playwright.
La rastérisation SVG exige aussi SVG, Canvas et les images du navigateur. Les calques statiques Node conservent images et textes natifs et avertissent pour les graphismes non rastérisables.

## Ressources et lecteur

Les conversions IR/GE d’IR, GE, DSL, Lottie et SVG analysent ou préservent les références de ressources sans les télécharger.
Les calques SVG statiques lisent et intègrent les images ; l’extraction et l’exportation HTML peuvent lire polices et autres ressources. Les accès navigateur doivent respecter CORS si nécessaire.
Configurez chaque parcours séparément ; toutes les conversions ne fonctionnent pas hors ligne.

Le lecteur GE exige WebGL et les extensions de la scène ; `figma2ge` requiert actuellement le pair compatible `@galacean/effects@2.11.0-alpha.1`.
La lecture des shaders cible WebGL 1.0 ; la conversion ne compile pas sur GPU. Détruisez le lecteur au remplacement de la scène ou au départ de la page. Polices, disponibilité des ressources et version du moteur influencent les pixels.

## Périmètre pris en charge

La validation vérifie le contrat de données, pas l’identité des pixels ni la sécurité des ressources. Lisez aussi les diagnostics :

- Effets Lottie, expressions, fonctions 3D et piles de masques incompatibles sont omis ou approximés ; les glyphes intégrés peuvent devenir des formes non modifiables comme texte.
- Les graphes GE Runtime, données de rendu des particules et autres champs propres à GE dépendent des données de préservation GE associées et des extensions d’exécution.
- Les capacités SVG diffèrent entre IR/GE et calques statiques ; les graphismes rastérisés ne conservent ni édition vectorielle ni animation.
- La conversion HTML capture un instantané rendu ; `.fig` utilise par défaut une disposition instantanée, avec inférence Auto Layout facultative.
- L’intégration Figma reste en développement ; vérifiez les sorties `.fig` dans Figma natif et les sorties GE dans le lecteur cible.

Limitez octets, volume décompressé, dimensions et durée de traitement des entrées non fiables. L’isolation des scripts HTML n’est pas une sandbox réseau ou de fichiers ;
voir [Fichiers de conception et pages web](../design-to-ge/).

## Versions de la documentation

Vérifiez que le paquet et la version sélectionnés dans l’API correspondent à ceux installés. `current` désigne l’instantané sélectionné pour ce paquet ; leurs versions sont indépendantes.
Les commentaires non traduits peuvent revenir à la langue source ; les symboles sans commentaire peuvent afficher leur signature. Le README du paquet fait référence pour les entrées et limites.

En cas de problème, voir [Dépannage](../troubleshooting/). Revenez aux [Premiers pas](../getting-started/) ou parcourez [l’API](../../api/).
