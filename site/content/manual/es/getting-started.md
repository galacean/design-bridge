# Primeros pasos

Design Bridge ofrece bibliotecas de conversión TypeScript combinables. Elija los paquetes según el formato de entrada y use Animation IR como formato intermedio compartido.

## Instalación

Se requiere Node.js 24 o posterior. Las aplicaciones pueden instalar los paquetes necesarios por separado; el desarrollo de este repositorio usa pnpm 10.

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## Primera conversión

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` es su objeto de animación Lottie. Revise los diagnósticos antes de guardar o reproducir el resultado.

## Qué paquete utilizar

| Entrada | Destino | Paquetes |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE, IR o capas estáticas | `@galacean/svg2ir` |
| GE existente | DSL / IR editable | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| Fragment shader GLSL | GE | `@galacean/shader2ge` |

## Orden de lectura recomendado

1. [Rutas de conversión](../conversion/): conozca los ocho paquetes y las rutas posibles para decidir cuáles utilizar.
2. [El modelo Animation IR](../animation-ir/) y [Crear Animation IR](../author-animation-ir/): comprenda el modelo de datos compartido.
3. [Importar Lottie y SVG](../import-animation/), [Guía de Shader a GE](../shader-to-ge/) y [Archivos de diseño y páginas web](../design-to-ge/): elija la ruta según la entrada.
4. [Guía de edición DSL](../dsl-editing/) y [Edición con fidelidad](../fidelity-editing/): aprenda la edición de ida y vuelta GE ↔ IR ↔ DSL.
5. [Buenas prácticas](../best-practices/) y [Resolución de problemas](../troubleshooting/): aplique las recomendaciones y localice problemas según sus síntomas.
6. [Probar el entorno local](../playground/) y [Entornos y limitaciones](../runtime-and-limits/): depure en directo y conozca los límites de ejecución.

También puede consultar directamente el contrato de entrada de [convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/).
