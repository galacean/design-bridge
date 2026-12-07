# Resolución de problemas

Busque causas según los síntomas. Lea primero los diagnósticos: explican directamente qué cambió el convertidor y por qué.

## Referencia de diagnósticos

| Origen | Ubicación | Qué revisar |
| --- | --- | --- |
| `lottie-ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action` (`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | Funciones SVG degradadas o descartadas |
| `shader2ge` | `diagnostics[]` | `code` y `severity`; **resolver errores primero** |
| `figma2ge` | `issues[]` | Advertencias y errores; `debugMap` localiza nodos |
| `html2figma` | `diagnostics`, `validation` | Recursos ausentes; validación estructural |
| `animation-ir` | `validateIRScene`: `errors` / `warnings` | `code` estable, `path`, `layerId` |
| `dsl-ir` | `validateDSL`: `errors` / `warnings` | `code`, `path`, `layerId` |

## Conversión fallida con excepción

| Síntoma | Posible causa | Solución |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | Distinguir por `error.code` y leer `details`; ZIP debe contener Lottie JSON |
| Excepción DSL → IR | DSL inválida o datos incompatibles | Primero `validateDSL`; `preservedData` debe proceder de la misma escena |
| Excepción IR → GE, partículas | Faltan datos de preservación GE fiables | Devolver `preservedData` asociado o proporcionar importación original y correspondencia de ID de instancia mediante `sources` |
| Excepción al colocar `particleSources` | Geometría destino o vínculo de origen inválido | Hoja de partículas raíz, colocación estática, escala XY uniforme; vincular un sistema o grupo acoplado completo |
| Excepción GE → IR | Falta composición de entrada o datos obligatorios inválidos | Revisar `compositions` en JSONScene |
| Falla la decodificación `.fig` | No es ZIP Figma o compresión dañada | Confirmar `canvas.fig`; comprobar con `make verify-fig` |

## Conversión correcta, resultado incorrecto

| Síntoma | Causa | Solución |
| --- | --- | --- |
| Faltan imágenes/fuentes en IR/GE | Rutas relativas sin resolver; IR/GE no carga recursos | Proporcionar `resourceBaseUrl` absoluta o ZIP / Data URL y organizar carga en ejecución |
| Fuente distinta del diseño | Fuentes del sistema dependen del entorno | Proporcionar fuentes; la validación avisa `IR_ASSET_FONT_SYSTEM_PORTABILITY` |
| Efectos ausentes o deformados | Diagnóstico `dropped` / `approximated` / `unsupported` | Localizar por `path`, modificar diseño o aceptar aproximación |
| Propiedades perdidas tras ida y vuelta GE | Complemento GE no devuelto o no conciliado tras editar IR | Proporcionar `preservedData`; tras editar IR, primero `updateGEToIRPreservedData` |
| La edición DSL no surte efecto | Cambio no admitido, como añadir capas o cambiar tipos | Leer `onWarning`; editar desde IR |
| Orden de capas incorrecto | Orden del array interpretado como superposición | IR usa orden del pintor del array; DSL usa `position.z` inicial |
| Tiempo incorrecto | Confusión entre segundos y fotogramas | IR usa fotogramas con frecuencia propia por composición; DSL y GE segundos |
| Animación más larga o corta | `endBehavior` difiere entre composición y capas | Definir `loop` / `freeze` / `destroy` explícitamente |
| Renderizado distinto pese a validación | Estructura válida no garantiza píxeles | Revisar fuentes, recursos y versión en el reproductor destino |
| Faltan formas SVG estáticas en Node | Rasterización requiere SVG y Canvas del navegador | Exportar en navegador; revisar advertencias y límite de trabajo de `rasterScale` |
| Texto Lottie no editable | Glifos incrustados convertidos en formas | Conservar origen de texto con fuente y revisar diagnósticos de reserva |

## Shader

| Síntoma | Solución |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | Usar GLSL ES 1.0: `varying`, `gl_FragColor`, `texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | Proporcionar `main()` que escriba `gl_FragColor`, o `mainImage` |
| Falla compilación shader al reproducir | Sin compilación GLSL completa; revisar sintaxis y precisión en dispositivo destino |
| Valores externos sin efecto | Revisar `UNIFORM_OVERRIDE_*`; sustituir `vec2`/`vec3` por `vec4` |
| Textura blanca | `TEXTURE_FALLBACK_USED`: revisar URL, CORS y forma de entrada |

## HTML → Figma

| Síntoma | Solución |
| --- | --- |
| Falla extracción Node | Confirmar Playwright Chromium instalado; revisar `timeoutMs` y `maxInputBytes` |
| Recursos ausentes | Leer `RESOURCE_NOT_FOUND`; incluir recursos locales con ZIP / VirtualProject |
| Exportación `.fig` del navegador: faltan glifos | Proporcionar bytes `fonts` compatibles o Local Font Access; la cobertura se verifica por defecto |
| Métricas de texto distintas | Ambos admiten trazados; igualar familia, peso, estilo, bytes de fuente y conformado, y revisar advertencias |
| Texto convertido en imagen | Leer `TEXT_RASTERIZED`; emoji de color y estilos sintéticos activados pierden edición como texto |
| Cambia la disposición al importar | `.fig` usa `snapshot` por defecto; activar `auto-layout` solo para inferir flujo |
| Falta animación | El paquete solo crea instantáneas, sin animaciones ni interacciones |

## Entorno y compilación

| Síntoma | Solución |
| --- | --- |
| Instalación rechazada | El repositorio exige pnpm; Node 24+ y pnpm 10+ |
| No se listan recursos GE/DSL/Lottie | Escribir URL JSON HTTP(S) en `web-packages/tests/fixtures/<format>/urls.txt`; revisar CORS y errores de lista |
| API Node importada en navegador | Usar subentradas browser, sin cadena Playwright |

Si persiste, guarde entrada mínima, diagnósticos y versión del paquete, reproduzca en el entorno y [abra un issue](https://github.com/galacean/design-bridge/issues).
Consulte también [Entornos y limitaciones](../runtime-and-limits/).
