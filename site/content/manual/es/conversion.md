# Rutas de conversión

Design Bridge incluye ocho paquetes independientes para modelos de animación, archivos de diseño y shaders. Elija la ruta según la entrada y el destino;
no es necesario convertir primero todos los recursos a Animation IR.

## Resumen de capacidades

| Paquete | Dirección | Uso principal |
| --- | --- | --- |
| `@galacean/animation-ir` | Modelo de animación 2D independiente del origen | Tipos, fotogramas clave y validación; referencia única de IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Importar y exportar capas y animaciones de Lottie compatibles |
| `@galacean/svg2ir` | SVG → IR / GE / capas estáticas | Importación vectorial, escenas, capas de texto e imagen |
| `@galacean/ge-ir` | GE ↔ IR | Leer y generar Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | Representación editable, validación y reconstrucción fiel |
| `@galacean/html2figma` | HTML / CSS → Figma | Generar Figma Scene, portapapeles y archivos `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | Decodificar archivos de diseño en escenas GE; en desarrollo |
| `@galacean/shader2ge` | Fragment shader GLSL → GE | Encapsular materiales de pantalla completa, texturas y líneas de tiempo |

Las flechas indican direcciones disponibles, sin garantizar que todas las funciones se conserven sin pérdidas. Los diagnósticos, los datos de preservación y el entorno destino determinan el resultado.

## Entradas a IR

Lottie usa [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) y GE [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Los diagnósticos describen la semántica normalizada, descartada o no admitida.

## Edición bidireccional entre GE, IR y DSL

Cada etapa de `GE ↔ IR ↔ DSL` tiene su propia API:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

Los convertidores GE y DSL son independientes; la aplicación los combina explícitamente mediante IR. Guarde DSL y `IRToDSLPreservedData`
como pareja. `GEToIRPreservedData` administra la semántica específica de GE. La bidireccionalidad no garantiza una reconstrucción completa tras cualquier edición.

Para colocar sistemas de partículas existentes en una composición nueva, `convertDSLToIR` acepta `particleSources` y devuelve `sourceInstances`;
pase el resultado de importación GE original y la correspondencia de ID mediante `sources` a `convertIRToGE`.
La [guía de edición DSL](../dsl-editing/) detalla los requisitos de colocación y ofrece un ejemplo completo.

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

La salida GE es JSONScene y puede pasarse a un reproductor Galacean Effects compatible. Consulte [Edición con fidelidad](../fidelity-editing/) para el proceso completo.

El [ejemplo de la caja de regalo de KiwiBeat](../kiwi-beat/) muestra cómo exportar el mismo DSL a Lottie y GE.

## HTML / CSS a Figma

Para reconstruir los datos de diseño de una página web, use `@galacean/html2figma` sin pasar por Animation IR.
Extrae la disposición renderizada, texto, imágenes y estilos admitidos para generar Figma Scene, contenido del portapapeles o archivos `.fig`.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Revise `result.validation` antes de usar `result.bytes`. La entrada raíz se dirige a Node.js y depende de Playwright Chromium;
en el navegador, extraiga mediante `@galacean/html2figma/browser` y genere los datos mediante `/browser/file` o `/browser/clipboard`.
Las cadenas HTML, Document y los proyectos virtuales o ZIP con recursos tienen entradas distintas; consulte
[la API html2figma](../../api/?package=html2figma).

La exportación `.fig` usa disposición de instantánea por defecto. El navegador codifica trazados de glifos y exige por defecto cobertura completa para el texto visible;
proporcione bytes de fuente o permiso Local Font Access. Los valores por defecto, las fuentes y el portapapeles se explican en [Archivos de diseño y páginas web](../design-to-ge/).

Es una instantánea de página: las interacciones JavaScript, líneas de tiempo CSS y lógica de la aplicación no se convierten en comportamientos Figma.
El texto sigue siendo editable, pero las fuentes, recursos y cobertura CSS afectan al resultado. El llamador controla scripts, red y archivos;
desactivar scripts o la red no aísla por completo los archivos locales.

## Archivos Figma a GE

Para integrar `.fig` en el motor de animación, use el paquete independiente `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` contiene los bytes del archivo `.fig` proporcionados por el llamador. Revise `result.issues` y pase `result.scene` a un reproductor compatible.
El paquete sigue en desarrollo: algunas disposiciones, efectos, textos y componentes se aproximan u omiten. No incluye obtención mediante URL o API de Figma.
Usa su Figma IR interno, distinto de Animation IR.

`HTML / CSS → Figma → GE` requiere encadenar explícitamente ambos paquetes; no es una conversión sin pérdidas con un clic desde la web al motor.
Consulte el [README de figma2ge](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## Shaders GLSL a GE

Para efectos procedurales existentes, `@galacean/shader2ge` genera GE JSONScene directamente sin pasar por IR.
Acepta fragment shaders GE con `main()` o `mainImage` y genera un Quad de pantalla completa, shader, materiales y línea de tiempo.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

Antes de usar `result.scene`, revise `result.diagnostics`. La conversión no requiere reproductor; la reproducción necesita GE Runtime compatible
y WebGL 1.0. Las texturas de imagen admitidas y algunos uniforms son configurables; los valores no admitidos pueden generar advertencias o valores de reserva.

La conversión se dirige a un fragment shader de una pasada sobre geometría fija de pantalla completa. No admite GLSL ES 3.0, vertex shaders personalizados,
búferes de realimentación ni composición de múltiples pasadas, y no sustituye la compilación GPU ni la validación en ejecución.
Consulte [la API shader2ge](../../api/?package=shader2ge).

## Combinar y verificar

Elija primero entrada y destino e instale los paquetes necesarios. Conserve diagnósticos y complementos asociados, y compruebe fuentes, recursos y
entorno destino. Una estructura válida no garantiza igualdad de píxeles. Consulte [Entornos y limitaciones](../runtime-and-limits/) para los límites completos.
