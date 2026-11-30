# Importar Lottie y SVG

Este capítulo presenta las dos entradas de animación más comunes siguiendo entrada → IR → validación → salida. Podrá convertir Lottie o SVG en
escenas Galacean Effects (GE) y entender los diagnósticos.

## Lottie → IR → GE

`@galacean/lottie2ir` acepta un objeto JSON Lottie o una cadena serializada. La conversión es síncrona y lanza `LottieConverterError` si falla.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie2ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` debe ser absoluta para resolver rutas relativas de imágenes y fuentes Lottie; la conversión no descarga recursos externos.
- Cada entrada de `diagnostics` contiene `action` (`normalized`, `approximated`, `dropped`, `unsupported`) y una ruta JSON,
  para localizar las funciones aproximadas o descartadas.
- `convertIRToGE` devuelve `scene` (GE JSONScene), `diagnostics` y `itemLayerIds` (correspondencia entre elementos GE y capas IR).

### ZIP con recursos

Los recursos suelen entregarse en ZIP. Extraiga primero JSON y recursos y páselos al convertidor; los recursos internos se convierten en Data URL.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie2ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

El texto de punto estático con relleno y `chars` incrustados puede convertirse en capas Shape vectoriales: conserva los contornos, pero pierde la edición como texto.
Los glifos ausentes o no admitidos recurren a texto con fuente y notifican `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Las máscaras de autor admiten un subconjunto de trazados add/subtract/intersect ordenados, cerrados, estáticos y opacos. Una entrada no admitida descarta todo el grupo
y notifica `LOTTIE_UNSUPPORTED_MASK`. IR puede preservar máscaras de luminancia que GE no exporta; lea los diagnósticos de importación y exportación GE.

## SVG → GE

`@galacean/svg2ir` ofrece [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) para convertir una cadena SVG en escena GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` es GE JSONScene; `warnings` enumera funciones SVG descartadas o degradadas. Para SVG estático, `durationSeconds` define la duración;
un SVG con SMIL usa su intervalo de activación. El contexto `splitSVG` conserva datos específicos de SVG y reutiliza el IR ya analizado, sin volver a analizar el origen.

### Obtener solo IR

Para seguir editando en IR, llame a [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/). El resultado es
`{ ir, warnings }`. Después puede continuar con `convertIRToGE` o `convertIRToDSL`.

### Exportar capas estáticas

Para diseño y separación de texto e imágenes, use `convertSVGToLayers`, que devuelve una Promise:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` contiene el tamaño del lienzo y `data` las capas de imagen y texto. `loadImage` devuelve bytes sin procesar y tipo MIME, no Base64, y sirve para imágenes autenticadas. Si se omite, se usa `fetch`; las Data URL incrustadas no requieren lectura.
Consulte [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/) para la firma del callback.

- Cree las capas en el orden del array `data` para conservar el orden del pintor. El texto SVG nativo sigue editable; no se reconoce texto en imágenes. Los límites usan píxeles del lienzo.
- El navegador puede rasterizar gráficos estáticos autónomos como PNG transparentes, con degradados, filtros, patrones, recortes y máscaras admitidos.
  Los efectos de grupo pueden combinar gráficos secundarios; texto e imágenes nativos permanecen separados.
- La rasterización requiere SVG, Canvas e imágenes. La exportación Node advierte sobre gráficos no rasterizables. Los grupos mixtos con texto/imágenes nativos o recursos externos no siempre son compatibles.
- `rasterScale` vale `2` por defecto y solo cambia la resolución ráster, no el tamaño mostrado. El ráster de trabajo está limitado a 16 millones de píxeles.
  La geometría vectorial rasterizada deja de ser editable; los modos de mezcla distintos de normal se degradan con advertencia.
- La exportación estática elimina elementos SMIL sin muestrear fotogramas animados. `strict: true` rechaza funciones no admitidas y degradaciones de estilo; una rasterización correcta solo genera información.

Estas capacidades pertenecen a las capas estáticas y no añaden filtros ni patrones a SVG → IR → GE.

## Leer los diagnósticos

| Campo | Significado | Consejo |
| --- | --- | --- |
| `info` + `normalized` | Semántica de origen normalizada | Normalmente no requiere intervención |
| `warning` + `approximated` | Efecto aproximado | Revisar visualmente en el reproductor destino |
| `warning` + `dropped` | Función descartada | Evaluar el impacto visual y modificar el recurso si es necesario |
| `warning` + `unsupported` | Función de origen no admitida | Modificar el diseño o elegir otra ruta |

Los diagnósticos son evidencia directa de diferencias entre formatos. Regístrelos antes de guardar o publicar y revise fotogramas representativos.
Continúe con [Rutas de conversión](../conversion/) para los otros seis paquetes, o con [Buenas prácticas](../best-practices/).
