# Entornos y limitaciones

Al instalar una biblioteca, elija el entorno adecuado para su entrada pública.

## Navegador y Node.js

El desarrollo del repositorio y los usos Node.js documentados requieren Node.js 24+. El repositorio usa pnpm 10+.
Las aplicaciones de navegador deben usar entradas públicas compatibles:

| Paquete | Entrada y entorno |
| --- | --- |
| `animation-ir` | Entrada raíz ESM para tipos; `/validator` y `/adapter` para validación y utilidades de adaptación compartidas |
| `ge-ir`, `dsl-ir`, `lottie2ir`, `shader2ge`, `figma2ge` | Entrada raíz pública con builds ESM y CommonJS |
| `svg2ir` | Las exportaciones condicionales raíz eligen la inicialización Node con `svgdom` o la entrada de navegador; no hay subruta `/node` |
| `html2figma` | La raíz y `/node` usan Playwright Chromium; `/browser` y sus entradas `/zip`, `/file`, `/clipboard` usan API de navegador |

La extracción HTML en Node requiere instalar Playwright Chromium; en el navegador usa DOM e iframe sin instalar Playwright.
La rasterización SVG también requiere SVG, Canvas e imágenes del navegador. Las capas estáticas Node conservan texto e imágenes nativos y advierten sobre gráficos no rasterizables.

## Recursos y reproductor

Las conversiones IR/GE de IR, GE, DSL, Lottie y SVG solo analizan o conservan referencias a recursos, sin descargarlos.
Las capas SVG estáticas leen e incrustan imágenes; la extracción y exportación HTML pueden leer fuentes y otros recursos. Los accesos del navegador deben cumplir CORS cuando corresponda.
Configure cada ruta por separado; no todas las conversiones funcionan sin conexión.

El reproductor GE requiere WebGL y los plugins de la escena; `figma2ge` exige actualmente el peer compatible `@galacean/effects@2.11.0-alpha.1`.
La reproducción de shaders se dirige a WebGL 1.0; la conversión no compila en GPU. Destruya el reproductor al cambiar de escena o salir de la página. Fuentes, disponibilidad de recursos y versión del renderizador afectan a los píxeles.

## Alcance admitido

La validación comprueba el contrato de datos, no la igualdad de píxeles ni la seguridad de los recursos. Lea también los diagnósticos:

- Los efectos Lottie, expresiones, funciones 3D y pilas de máscaras no admitidas se omiten o aproximan; los glifos incrustados pueden convertirse en formas y dejar de ser texto editable.
- Los grafos GE Runtime, datos de renderizado de partículas y otros campos específicos de GE dependen de datos de preservación GE asociados y plugins de ejecución.
- Las capacidades SVG difieren entre IR/GE y capas estáticas; los gráficos rasterizados no conservan edición vectorial ni animación.
- La conversión HTML captura una instantánea renderizada; `.fig` usa disposición de instantánea por defecto y puede inferir Auto Layout opcionalmente.
- La integración Figma sigue en desarrollo; revise las salidas `.fig` en Figma nativo y las salidas GE en el reproductor destino.

Limite bytes, tamaño descomprimido, dimensiones y tiempo de procesamiento de entradas no fiables. El aislamiento de scripts HTML no equivale a un sandbox de red o archivos;
consulte [Archivos de diseño y páginas web](../design-to-ge/).

## Versiones de documentación

Compruebe que el paquete y la versión seleccionados en la API coincidan con los instalados. `current` apunta a la instantánea seleccionada del paquete; las versiones son independientes.
Los comentarios sin traducir pueden recurrir al idioma de origen; los símbolos sin comentarios pueden mostrar su firma. El README del paquete define entradas y límites.

Si hay problemas, consulte [Resolución de problemas](../troubleshooting/). Vuelva a [Primeros pasos](../getting-started/) o explore [la API](../../api/).
