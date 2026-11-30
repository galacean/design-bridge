# Guía de Shader a GE

`@galacean/shader2ge` encapsula fragment shaders GLSL en escenas GE reproducibles con Quad fijo de pantalla completa, una pasada y línea de tiempo.
Este capítulo cubre dos formatos de entrada, uniforms y texturas, diagnósticos y reproducción.

## Dos formatos de entrada

### GE nativo: `main()`

El vertex shader fijo genera `vUV` (UV de 0 a 1) y `vTime` (tiempo). Declare los `varying` correspondientes para usarlos:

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

`uResolution` solo se asigna si está declarado; su valor procede de `previewSize` con la forma `{ x: width, y: height, z: 1, w: 0 }`.
Un `uniform float uTime` declarado se reescribe como el varying `vTime`. Ajuste el tamaño mediante `previewSize`;
las asignaciones externas de resolución se sustituyen y notifican `UNIFORM_OVERRIDE_IGNORED`.

### `mainImage`: estilo ShaderToy

`mainImage` recibe automáticamente `iTime`, `iResolution` y los canales `iChannel0`–`iChannel3` utilizados; el convertidor genera `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

Ambos formatos requieren **WebGL 1.0 / GLSL ES 1.0**: `varying`, `gl_FragColor` y `texture2D()`;
`#version 300 es`, las declaraciones de entrada/salida de fragmentos ES 3.0 y `texture()` no se admiten;
`mainImage` puede usar los parámetros de función `in`/`out`, válidos en ES 1.0.

## Opciones de conversión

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

| Opción | Descripción | Predeterminado |
| --- | --- | --- |
| `sceneName` | Nombre de escena | `ShaderScene` |
| `duration` | Duración en segundos | 5 |
| `endBehavior` | Comportamiento final | restart |
| `previewSize` | Tamaño de vista previa `[width, height]` | `[512, 512]` |
| `uniformOverrides` | Valores externos | Ninguno |
| `channelTextures` | Texturas de imagen de `iChannel*` | Ninguna |

El resultado contiene `scene` (GE JSONScene), `uniforms` (declaraciones reconocidas para generar un panel de parámetros) y `diagnostics`.

## Correspondencia de uniforms

| Tipo GLSL | Valor externo | Descripción |
| --- | --- | --- |
| `float` | `number` | Se escribe en `materials[].floats` |
| `int` | Entero finito | Se escribe en `ints` |
| `vec4` | `{x,y,z,w}` o `{r,g,b,a}` | El primero es vector y el segundo color |
| `sampler2D` | `{ url, ... }` | Genera referencias de imagen, textura y material |
| `vec2` / `vec3` | — | Solo reconoce declaraciones y notifica `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

Para vectores de dos o tres dimensiones, use `vec4` y lea `.xy` / `.xyz` en el shader.
Si se definen `uniformOverrides` y `channelTextures` para el mismo canal, prevalece `uniformOverrides`.
Las texturas solo aceptan URL de imagen; un valor ausente o inválido produce una textura blanca con advertencia.

## Gestionar diagnósticos

`ShaderDiagnostic` contiene `code` estable, `severity` (`warning` o `error`), un mensaje y una ruta opcional.
El convertidor intenta devolver una escena en lugar de lanzar excepciones; **compruebe los errores antes de reproducir**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

Códigos comunes: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (entrada ausente), `SHADER_VERSION_UNSUPPORTED` (uso de ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (nombre sin declaración coincidente), `TEXTURE_FALLBACK_USED` (textura de reserva), `OPTION_*_INVALID` (opción sustituida por defecto).

## Reproducción

La conversión no requiere reproductor. Use GE Player para reproducir:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// Al descargar la página o sustituir la escena: player.dispose();
```

El convertidor solo comprueba entrada, uniforms y referencias JSONScene, sin compilación GLSL completa. Los errores de sintaxis y límites WebGL del dispositivo solo aparecen en
la ejecución real; pruebe en el dispositivo destino.

## Limitaciones

- Fragment shader de una pasada con geometría fija de pantalla completa; sin vertex shaders personalizados, búferes de realimentación ni múltiples pasadas.
- Sin texturas de vídeo, cúbicas ni binarias.
- Sin arrays ni matrices uniform.

Para ajustar parámetros con vista previa en directo, abra `/shader2ge` en el entorno; consulte [Probar el entorno local](../playground/).
