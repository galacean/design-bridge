# Guia de Shader para GE

`@galacean/shader2ge` encapsula fragment shaders GLSL em cenas GE reproduzíveis com Quad fixo de tela inteira, passagem única e linha do tempo.
Este capítulo cobre dois formatos de entrada, uniforms e texturas, diagnósticos e reprodução.

## Dois formatos de entrada

### GE nativo: `main()`

O vertex shader fixo produz `vUV` (UV de 0 a 1) e `vTime` (tempo). Declare os `varying` correspondentes para usá-los:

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

`uResolution` só recebe valor se declarado; o valor vem de `previewSize` na forma `{ x: width, y: height, z: 1, w: 0 }`.
Um `uniform float uTime` declarado é reescrito como varying `vTime`. Ajuste o tamanho por `previewSize`;
atribuições externas de resolução são substituídas e relatam `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: estilo ShaderToy

`mainImage` recebe automaticamente `iTime`, `iResolution` e os canais `iChannel0`–`iChannel3` usados; o conversor gera `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Ambos os formatos exigem **WebGL 1.0 / GLSL ES 1.0**: `varying`, `gl_FragColor` e `texture2D()`;
`#version 300 es`, declarações de entrada/saída de fragmentos ES 3.0 e `texture()` não são suportados;
`mainImage` pode usar os parâmetros de função `in`/`out`, válidos em ES 1.0.

## Opções de conversão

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

| Opção | Descrição | Padrão |
| --- | --- | --- |
| `sceneName` | Nome da cena | `ShaderScene` |
| `duration` | Duração em segundos | 5 |
| `endBehavior` | Comportamento final | restart |
| `previewSize` | Tamanho da prévia `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Valores externos | Nenhum |
| `channelTextures` | Texturas de imagem de `iChannel*` | Nenhuma |

O resultado contém `scene` (GE JSONScene), `uniforms` (declarações reconhecidas para gerar um painel de parâmetros) e `diagnostics`.

## Mapeamento de uniforms

| Tipo GLSL | Valor externo | Descrição |
| --- | --- | --- |
| `float` | `number` | Gravado em `materials[].floats` |
| `int` | Inteiro finito | Gravado em `ints` |
| `vec4` | `{x,y,z,w}` ou `{r,g,b,a}` | O primeiro é vetor e o segundo cor |
| `sampler2D` | `{ url, ... }` | Gera referências de imagem, textura e material |
| `vec2` / `vec3` | — | Reconhece apenas declarações e relata `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Para vetores de duas ou três dimensões, use `vec4` e leia `.xy` / `.xyz` no shader.
Se `uniformOverrides` e `channelTextures` forem definidos para o mesmo canal, `uniformOverrides` prevalece.
Texturas aceitam apenas URLs de imagem; valores ausentes ou inválidos produzem textura branca com aviso.

## Tratar diagnósticos

`ShaderDiagnostic` contém `code` estável, `severity` (`warning` ou `error`), mensagem e caminho opcional.
O conversor tenta retornar uma cena em vez de lançar exceções; **verifique os erros antes de reproduzir**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Códigos comuns: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (entrada ausente), `SHADER_VERSION_UNSUPPORTED` (uso de ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (nome sem declaração correspondente), `TEXTURE_FALLBACK_USED` (textura alternativa), `OPTION_*_INVALID` (opção substituída pelo padrão).

## Reprodução

A conversão não exige player. Use GE Player para reproduzir:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Ao descarregar a página ou substituir a cena: player.dispose();
```

O conversor verifica apenas entrada, uniforms e referências JSONScene, sem compilação GLSL completa. Erros de sintaxe e limites WebGL do dispositivo só aparecem na
execução real; teste no dispositivo de destino.

## Limitações

- Fragment shader de passagem única com geometria fixa de tela inteira; sem vertex shaders personalizados, buffers de realimentação nem múltiplas passagens.
- Sem texturas de vídeo, cúbicas ou binárias.
- Sem arrays nem matrizes uniform.

Para ajustar parâmetros com prévia em tempo real, abra `/shader2ge` no ambiente; veja [Experimentar o ambiente local](../playground/).
