# Probar el entorno local

Este sitio solo ofrece documentación y ejemplos estáticos. Para ejecutar conversiones, ajustar parámetros y ver resultados en directo, use
el entorno `web-packages` del repositorio fuente. Es una aplicación local Vite + React de depuración que no se publica como biblioteca npm.

## Iniciar

Se requieren Node.js 24+ y pnpm 10+.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Abra `http://localhost:8080`. El entorno no tiene comando de compilación de producción y solo se usa mediante el servidor de desarrollo.

Para extracción HTML Node/Playwright, instale Chromium una vez por separado:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Elegir página según el objetivo

| Quiero… | Abrir | Descripción |
| --- | --- | --- |
| Convertir Lottie a GE, previsualizar y exportar vídeo | `/lottie2ge` | Primera página recomendada |
| Editar DSL y previsualizar GE | `/dsl2ge` | Vista previa y exportación JSON |
| Depurar shaders GLSL | `/shader2ge` | Edición, parámetros y vista previa GE |
| Convertir páginas web en datos Figma | `/html2figma` | ZIP / HTML → Figma Scene, portapapeles y `.fig` |
| Importar archivos `.fig` | `/figma2ge` | Decodificación, conversión y vista previa |
| Editar DSL o IR de GE | `/ge2dsl-bundle`, `/ir-editing` | Separación, edición y reconstrucción fiel |
| Verificar fidelidad de ida y vuelta | `/ge2ir`, `/ge2dsl` | Comparación de ida y vuelta GE |
| Comparar diferencias de renderizado | `/frame-test` | Comparación fotograma a fotograma Lottie / GE |
| Comparar renderizado SVG | `/svg-frame-test` | Comparación SVG / GE, vista previa y exportación |
| Ejecutar regresiones de fotogramas por lotes | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, ida y vuelta GE o SVG |
| Validar DSL | `/dsl-validator` | Verificación de formato y semántica |

## Orden de aprendizaje recomendado

1. `/lottie2ge`: cargue Lottie y observe resultados y diagnósticos junto con [Importar Lottie y SVG](../import-animation/).
2. `/ir-editing` o `/ge2dsl-bundle`: separe GE en datos editables y reconstrúyalo para entender [Edición con fidelidad](../fidelity-editing/).
3. `/frame-test`: compare el formato de origen y la salida GE del mismo recurso para evaluar aproximaciones y descartes.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: pruebe las otras rutas según sus necesidades.

## Entradas y salidas locales

Las rutas son relativas a `web-packages/`. Los selectores GE, DSL y Lottie leen URL JSON HTTP(S) de listas, sin explorar directorios locales:

| Ruta | Uso |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Conversión Lottie, comparación de fotogramas y regresiones por lotes |
| `tests/fixtures/ge/urls.txt` | Ida y vuelta GE y edición DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL a GE y validación de formato |
| `tmp/dsl-input` | Salida por lotes GE → DSL; no aparece en el selector DSL |
| `tmp/output` | Escenas e imágenes convertidas guardadas |
| `tmp/html-input` | Cargas HTML/ZIP temporales, limpiadas por la API |

Escriba una URL por línea; se ignoran líneas vacías y duplicados. Una lista vacía no selecciona entrada; una lista ausente o una URL inválida genera error.
Los accesos del navegador deben cumplir CORS; use el selector para importaciones locales puntuales admitidas.
La comparación SVG usa ejemplos locales de `tmp/svg_input` y `tmp/svg_dynamic_tests/`; Git ignora las salidas `tmp/`.

El comando de instalación prepara Chromium para extraer HTML en Node. La CLI de regresión usa Chrome, Chromium o Edge local;
defina `CHROME_EXECUTABLE` si falla la detección automática. Use el entorno y la API de archivos solo en máquinas de desarrollo.

## Depurar sus conversiones

- Tras modificar `packages/*/src`, el servidor usa las fuentes del workspace sin compilar antes.
- Reproduzca el problema en la página y guarde la entrada mínima como fixture de prueba del paquete correspondiente.
- Ejecute pruebas de un solo paquete: `pnpm --filter @galacean/lottie2ir test`.
- Los detalles de páginas, interfaces por lotes y convenciones de directorios están en el
  [README de web-packages](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md) del repositorio.

Si hay diferencias, consulte [Entornos y limitaciones](../runtime-and-limits/) y después compruebe el contrato en la [referencia de la API](../../api/).
