# Buenas prácticas

Esta página recomienda prácticas por escenario. Los ejemplos son estáticos y no se ejecutan en la página. Para resultados en directo, consulte [Probar el entorno local](../playground/).

## Escenario 1: publicar recursos Lottie en GE

1. Valide inmediatamente después de convertir con `validateIRScene` antes de generar GE.
2. Recorra `diagnostics`; registre `dropped` y `unsupported` en el log de compilación y someta `approximated` a revisión de diseño.
3. Resuelva las rutas relativas mediante `resourceBaseUrl` absoluta. `extractLottieFromZip` convierte los recursos internos admitidos en Data URL;
   los recursos externos ausentes del ZIP deben seguir accesibles en ejecución.
4. Revise fotogramas representativos en la comparación del entorno y después ejecute regresiones por lotes.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie2ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## Escenario 2: edición controlada de GE, incluida IA

La ruta es `GE → IR → DSL → edición → IR → GE`. Conserve los dos conjuntos asociados y limite los cambios DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Edición manual o mediante un modelo

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (complemento GE) y `editable.preservedData` (complemento DSL) deben almacenarse con la escena que los generó;
  no los reutilice entre escenas.
- Tras reescribir DSL a un IR nuevo, concilie primero el complemento GE con `updateGEToIRPreservedData` antes de exportar GE.
- Valide primero la salida del modelo con `validateDSL`. Si falla, devuelva la lista de problemas para corregirla en lugar de recurrir silenciosamente a otra salida.
- Modifique solo los campos necesarios. El complemento reconstruye las capas intactas para preservar al máximo la semántica GE original.
- `convertDSLToIR` ofrece los callbacks `onChange` / `onWarning` para auditar los cambios realmente aplicados.
- Los paquetes GE y DSL son independientes y la aplicación los encadena. Guarde los complementos en campos separados y páselos solo a su adaptador.

## Escenario 3: animación vectorial SVG y capas de texto/imagen

- Para reproducir: `convertSVGToGE` genera GE; revise `warnings` antes de pasarlo al reproductor.
- Para seguir editando: `convertSVGToIR` y después la ruta de edición DSL.
- Para entregar capas: `convertSVGToLayers`; centralice la lectura de imágenes con `loadImage` y gestione autenticación y caché.
- La exportación estática del navegador rasteriza gráficos admitidos en PNG. Conserve el orden del array, revise advertencias y elija la resolución con `rasterScale`.
  Node no ofrece esta ruta de rasterización del navegador.
- El SVG dinámico obtiene su duración del intervalo de activación SMIL; para SVG estático, proporcione `durationSeconds` explícitamente sin depender del valor por defecto.
- Las fuentes deben estar disponibles en ejecución GE e inyectarse mediante `fonts`.

## Escenario 4: reconstruir páginas web en Figma

- Fije `viewport`, desactive scripts innecesarios y agrupe recursos en ZIP o proyecto virtual. Node también admite `networkPolicy: 'offline'`;
  la API del navegador no tiene un interruptor sin conexión equivalente.
- Proporcione bytes de fuente o Local Font Access al exportar en el navegador. La generación `.fig` rechaza por defecto glifos ausentes del texto visible.
  Use disposición de instantánea para conservar posiciones medidas y Auto Layout solo cuando desee redistribución.
- Tras generar el archivo, revise `result.validation` antes de escribir `result.bytes`.
- No se reconstruyen interacciones ni animaciones CSS; use el resultado como instantánea de diseño.
- Use la raíz en Node.js y `@galacean/html2figma/browser` en el navegador; no importe la cadena Playwright al navegador.

## Escenario 5: diseño Figma a GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

El paquete sigue en desarrollo. Tras cada actualización, pruebe los mismos archivos `.fig` representativos, especialmente disposiciones, textos y efectos aproximados;
para una ruta completa de la web al motor, encadene explícitamente `html2figma` y `figma2ge` sin esperar un único paso sin pérdidas.

## Escenario 6: shader como fondo procedural

- Mantenga un fragment shader de una pasada con sintaxis WebGL 1.0 y compruebe primero la compilación en GE Runtime destino.
- `uniformOverrides` expone parámetros, `channelTextures` vincula texturas de imagen y `result.uniforms` permite generar un panel de ajustes.
- Defina `duration`, `previewSize` y `endBehavior` explícitamente sin depender de los valores de 5 segundos y 512×512.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Hábitos generales de ingeniería

| Hábito | Motivo |
| --- | --- |
| Leer siempre diagnósticos, advertencias o issues | Una conversión correcta no garantiza preservación semántica |
| Guardar la base de edición por separado | Los adaptadores GE/IR/DSL conservan la entrada; la exportación HTML Node actualiza fuentes de los nodos recibidos |
| Guardar complementos con sus resultados | Los datos de preservación corresponden a una escena concreta |
| Usar ejemplos pequeños y estables | Las regresiones por lotes revelan cambios tras actualizaciones |
| Importar solo entradas públicas | Las rutas internas no son un contrato estable |
| Verificar píxeles en el reproductor destino | Una validación correcta no garantiza renderizado idéntico |

Para profundizar: [Guía de edición DSL](../dsl-editing/), [Guía de Shader a GE](../shader-to-ge/) y [Archivos de diseño y páginas web](../design-to-ge/).

Después: [Resolución de problemas](../troubleshooting/) y [Probar el entorno local](../playground/).
