# Créer des animations avec KiwiBeat

[KiwiBeat](https://galacean.github.io/kiwi-beat) est un agent d’IA qui transforme du texte, des images ou des calques
distincts en DSL modifiable. Il utilise Design Bridge pour valider le DSL et exporter, via Animation IR, du JSON
Lottie et des scènes Galacean Effects (GE).

## Animer un coffret cadeau en quatre secondes

Le coffret rebondit légèrement à l’atterrissage. Des confettis tombent derrière lui, des étincelles brillent devant,
puis un bouton apparaît. Suivez les instructions d’installation du
[dépôt KiwiBeat](https://github.com/galacean/kiwi-beat) et lancez, parmi les
[exemples de particules](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md), le scénario
`celebration-gift`.

Dans cet exemple, `prepare` lit quatre calques d’image et `make_raw.py` produit une ébauche sans clé d’accès à un
modèle. Après validation, `check` enregistre `final.json`. Si vous utilisez `generate`, vous pouvez aussi transmettre
le fichier `dsl.json` à `convert`.

## Adoucir l’atterrissage

Copiez le DSL validé. Dans le calque `gift`, repérez les deux segments de `scale.animation` qui se rejoignent à 0,53
seconde. Pour `end` du premier et `start` du second, remplacez `[1.08, 0.92, 1]` par `[1.04, 0.96, 1]`. Relancez la
validation et l’export avec le contexte d’origine. Observez la déformation du coffret à l’atterrissage.

## Comparer les résultats

Ouvrez `preview/index.html` et passez d’un lecteur à l’autre. Les fichiers `lottie.json` et `ge.json` affichent le
coffret et le bouton. Seul GE affiche les particules de confettis et les étincelles. Si le fichier GE manque,
consultez `skipped.ge` et `particles.unbound` pour repérer les calques de particules sans source.

Dans votre application, vérifiez la structure avec [validateDSL](../../api/dsl-ir/current/validateDSL/) et créez l’IR
avec [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/). Exportez les calques ordinaires avec
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) ou
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). Les particules GE nécessitent aussi les scènes sources et les
correspondances entre calques. Consultez le [guide d’édition du DSL](../dsl-editing/).

Signalez les problèmes de génération ou d’aperçu à [KiwiBeat](https://github.com/galacean/kiwi-beat/issues). Si vous
reproduisez un problème de conversion avec l’API publique, envoyez à
[Design Bridge](https://github.com/galacean/design-bridge/issues) un exemple minimal de DSL, les versions des paquets
et les diagnostics.
