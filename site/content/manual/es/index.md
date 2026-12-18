## Qué problemas resuelve Design Bridge

Los recursos de animación y diseño se distribuyen entre Lottie, SVG, Figma, HTML, Shader y Galacean Effects (GE).
Cada formato tiene su propio modelo de datos y las conversiones suelen programarse para cada pareja. Design Bridge introduce
un formato intermedio independiente del origen, **Animation IR**, junto con una **DSL** fácil de editar para personas e IA:

![Lottie y SVG se importan a Animation IR. IR se convierte en ambos sentidos con GE y DSL. Las capas SVG estáticas, GLSL y HTML/Figma usan sus propias rutas de conversión directa.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/nMYaQoS6g4cAAAAAQIAAAAgADuimAQFr/original)

Cada paquete se ocupa de un paso y la aplicación los combina según sus necesidades. Los adaptadores de animación nuevos pueden reutilizar IR; los shaders y archivos de diseño usan sus propias rutas directas.

## Casos de uso

| Objetivo | Ruta recomendada | Lectura |
| --- | --- | --- |
| Usar una animación Lottie en Galacean Effects | `lottie-ir` → `ge-ir` | [Importar Lottie y SVG](./import-animation/) |
| Convertir SVG en escena animada o capas estáticas | `svg2ir` | [Importar Lottie y SVG](./import-animation/) |
| Generar o editar animaciones mediante código | `animation-ir` | [Crear Animation IR](./author-animation-ir/) |
| Animar texto o imágenes | KiwiBeat → DSL → IR | [Crear animaciones con KiwiBeat](./kiwi-beat/) |
| Permitir que personas o IA editen animaciones GE mediante DSL | `ge-ir` + `dsl-ir` | [Guía de edición DSL](./dsl-editing/), [Edición con fidelidad](./fidelity-editing/) |
| Convertir efectos GLSL en materiales GE | `shader2ge` | [Guía de Shader a GE](./shader-to-ge/) |
| Reconstruir páginas web como diseños editables | `html2figma` | [Archivos de diseño y páginas web](./design-to-ge/) |
| Integrar diseños Figma en el motor de animación | `figma2ge` | [Archivos de diseño y páginas web](./design-to-ge/) |
| Investigar resultados de conversión inesperados | — | [Resolución de problemas](./troubleshooting/) |

## Empezar en cinco minutos

Tras instalar, bastan dos llamadas para convertir Lottie a GE:

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` es síncrona. Ambos resultados incluyen `diagnostics` para indicar qué semántica se conserva,
normaliza, descarta o no se admite. **Revise los diagnósticos antes de guardar o reproducir**; es una práctica básica para todos los convertidores.
Consulte [Primeros pasos](./getting-started/) para la instalación y la selección de paquetes.

## Principios antes de usarlo

- **La conversión no garantiza ausencia de pérdidas**: las flechas indican direcciones disponibles, no una reconstrucción completa de cualquier recurso. La entrada, los diagnósticos y el entorno destino determinan el resultado.
- **IR es el centro, no un paso obligatorio**: HTML → Figma, Figma → GE y Shader → GE no pasan por Animation IR. Elija la ruta más corta según la entrada y el destino.
- **La edición requiere la ruta de preservación**: guarde juntos DSL y su complemento, además del complemento GE independiente. Tras editar IR, concilie el complemento GE antes de exportar.
- **El navegador y Node.js ofrecen capacidades distintas**: las conversiones principales funcionan en el navegador; la entrada raíz de `html2figma` requiere Node.js y Playwright. Consulte [Entornos y limitaciones](./runtime-and-limits/).

## Elegir una ruta de aprendizaje

1. **Importación rápida**: [Primeros pasos](./getting-started/) → [Importar Lottie y SVG](./import-animation/) → [Buenas prácticas](./best-practices/), para convertir recursos existentes a GE cuanto antes.
2. **Entender el modelo**: [Rutas de conversión](./conversion/) → [El modelo Animation IR](./animation-ir/) → [Crear Animation IR](./author-animation-ir/), para desarrollar extensiones o generar escenas por código.
3. **Editar y reescribir**: [Guía de edición DSL](./dsl-editing/) → [Edición con fidelidad](./fidelity-editing/) → [Buenas prácticas](./best-practices/), para crear editores o integrar cambios por IA.
4. **Diseño y shaders**: [Archivos de diseño y páginas web](./design-to-ge/), [Guía de Shader a GE](./shader-to-ge/).

El índice de la izquierda muestra las páginas en orden de aprendizaje. Consulte la [referencia de la API](../api/) para ver las firmas de funciones.

## Probar en directo localmente

Los ejemplos del manual son estáticos. Para cargar recursos reales, observar resultados y depurar, clone el repositorio y
ejecute `pnpm install && pnpm dev` para iniciar el entorno `web-packages` (por defecto `http://localhost:8080`).
Las páginas, listas de entrada y consejos de depuración se describen en [Probar el entorno local](./playground/).
