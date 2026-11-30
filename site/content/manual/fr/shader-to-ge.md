# Guide Shader vers GE

`@galacean/shader2ge` encapsule les fragment shaders GLSL dans des scènes GE lisibles avec quadrilatère plein écran fixe, une passe et une chronologie.
Ce chapitre couvre les deux formats d’entrée, uniforms et textures, diagnostics et lecture.

## Deux formats d’entrée

### GE natif : `main()`

Le vertex shader fixe produit `vUV` (UV de 0 à 1) et `vTime` (temps). Déclarez les `varying` correspondants pour les utiliser :

```glsl
precision highp float;
varying vec2 vUV;
varying float vTime;
uniform vec4 uResolution;

void main() {
  vec2 uv = vUV;
  uv.x *= uResolution.x / uResolution.y;
  gl_FragColor = vec4(uv, abs(sin(vTime)), 1.0);
}
```

`uResolution` n’est affecté que s’il est déclaré ; sa valeur vient de `previewSize` sous la forme `{ x: width, y: height, z: 1, w: 0 }`.
Un `uniform float uTime` déclaré est remplacé par le varying `vTime`. Réglez la taille via `previewSize` ;
les affectations externes de résolution sont remplacées et signalent `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage` : style ShaderToy

`mainImage` reçoit automatiquement `iTime`, `iResolution` et les canaux `iChannel0`–`iChannel3` effectivement utilisés ; le convertisseur génère `main()` :

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Les deux formats exigent **WebGL 1.0 / GLSL ES 1.0** : `varying`, `gl_FragColor` et `texture2D()` ;
`#version 300 es`, les déclarations d’entrée/sortie de fragments ES 3.0 et `texture()` ne sont pas pris en charge ;
`mainImage` peut utiliser les paramètres de fonction `in`/`out`, valides en ES 1.0.

## Options de conversion

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(fragmentSource, {
  sceneName: 'Aurora',
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5, uTint: { r: 0.2, g: 0.6, b: 1, a: 1 } },
  channelTextures: { iChannel0: { url: 'https://cdn.example.com/noise.png' } },
});
```

| Option | Description | Défaut |
| --- | --- | --- |
| `sceneName` | Nom de scène | `ShaderScene` |
| `duration` | Durée en secondes | 5 |
| `endBehavior` | Comportement final | restart |
| `previewSize` | Taille d’aperçu `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Valeurs externes | Aucune |
| `channelTextures` | Textures d’image de `iChannel*` | Aucune |

Le résultat contient `scene` (GE JSONScene), `uniforms` (déclarations reconnues pour générer un panneau de paramètres) et `diagnostics`.

## Correspondance des uniforms

| Type GLSL | Valeur externe | Description |
| --- | --- | --- |
| `float` | `number` | Écrit dans `materials[].floats` |
| `int` | Entier fini | Écrit dans `ints` |
| `vec4` | `{x,y,z,w}` ou `{r,g,b,a}` | Le premier devient vecteur, le second couleur |
| `sampler2D` | `{ url, ... }` | Génère les références image, texture et matériau |
| `vec2` / `vec3` | — | Déclarations reconnues uniquement ; signale `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Pour des vecteurs à deux ou trois dimensions, utilisez `vec4` et lisez `.xy` / `.xyz` dans le shader.
Si `uniformOverrides` et `channelTextures` sont définis pour le même canal, `uniformOverrides` prévaut.
Les textures n’acceptent que des URL d’image ; une valeur absente ou invalide produit une texture blanche avec avertissement.

## Traiter les diagnostics

`ShaderDiagnostic` contient un `code` stable, `severity` (`warning` ou `error`), un message et un chemin facultatif.
Le convertisseur tente de renvoyer une scène plutôt que de lever une exception ; **vérifiez impérativement les erreurs avant lecture** :

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Codes courants : `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (entrée absente), `SHADER_VERSION_UNSUPPORTED` (utilisation d’ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (nom d’affectation sans déclaration), `TEXTURE_FALLBACK_USED` (texture de repli), `OPTION_*_INVALID` (option remplacée par défaut).

## Lecture

La conversion ne nécessite pas de lecteur. Utilisez GE Player pour la lecture :

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Au déchargement de la page ou au remplacement de la scène : player.dispose();
```

Le convertisseur ne vérifie que l’entrée, les uniforms et les références JSONScene, sans compilation GLSL complète. Les erreurs de syntaxe et limites WebGL propres aux appareils n’apparaissent qu’à
l’exécution réelle ; testez sur les appareils cibles.

## Limites

- Fragment shader en une passe, géométrie plein écran fixe ; aucun vertex shader personnalisé, tampon de rétroaction ou rendu multipasse.
- Pas de textures vidéo, cubiques ou binaires.
- Pas de tableaux ni matrices uniform.

Pour régler les paramètres avec aperçu en direct, ouvrez `/shader2ge` dans l’atelier ; voir [Essayer l’atelier local](../playground/).
