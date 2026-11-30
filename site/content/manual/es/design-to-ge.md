# Archivos de diseño y páginas web

Este capítulo cubre dos direcciones independientes de Animation IR: HTML/CSS → Figma (`@galacean/html2figma`) y Figma `.fig` → GE (`@galacean/figma2ge`).
Debe encadenarlas explícitamente; no existe una ruta sin pérdidas con un clic.

## HTML / CSS → Figma

### Elegir la entrada

| Entorno | Ruta de importación | Descripción |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` o `/node` | Playwright Chromium; lectura de archivos locales |
| Navegador | `@galacean/html2figma/browser` | iframe y `Document`, sin Node.js |
| ZIP de navegador | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Salida de navegador | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Portapapeles y descarga `.fig` |

### Node.js: archivo HTML → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

Ejecute primero `pnpm exec playwright install chromium` en el proyecto consumidor. `extractSceneDocument` conserva los diagnósticos de extracción;
`extractScene` solo devuelve el nodo raíz de la escena. Ambos aceptan una cadena HTML si su segundo parámetro es `true`.
Un fallo de validación estructural lanza una excepción al generar el archivo; incluso con éxito, revise las advertencias devueltas.

### Navegador: cadena HTML o ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

Este ejemplo solo de formas no requiere configurar fuentes. Un ZIP `file` obtenido del selector puede proporcionar CSS, imágenes y fuentes locales:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Los recursos de proyecto ausentes se notifican en `diagnostics` mediante `RESOURCE_NOT_FOUND`; reutilice el mismo `createFigmaFileFromSceneDocuments`
para exportar `projectDocument`. La entrada raíz Node ofrece su propio `extractSceneDocumentFromProject`.

### Disposición, fuentes y portapapeles

`.fig` usa `layoutMode: 'snapshot'` por defecto, conservando posiciones y tamaños medidos; `layoutMode: 'auto-layout'` infiere una disposición redistribuible,
lo que puede cambiar la apariencia. La generación del portapapeles infiere Auto Layout.

El navegador puede codificar trazados reales de glifos. Proporcione bytes de fuente que coincidan con el CSS renderizado o, en Chromium compatible,
use Local Font Access con autorización del usuario bajo HTTPS / localhost. `localFontAccess` admite `auto` (predeterminado), `disabled` y `required`.
Si la fuente ya se ha leído como `fontBytes`:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

El documento debe usar la misma familia, peso y estilo. Cargue las fuentes CSS antes de extraer.

| Entorno de exportación `.fig` | Predeterminado si faltan glifos visibles | Opción |
| --- | --- | --- |
| Node.js | Advertencia; posibles glifos de sustitución | `requireTextGlyphs: true` rechaza glifos ausentes |
| Navegador | Rechaza glifos obligatorios ausentes | `requireTextGlyphs: false` permite texto editable de reserva |

Permitir reserva no garantiza visibilidad en Figma ni disposición idéntica. Los emoji de color en texto horizontal de izquierda a derecha pueden capturarse como imágenes;
`rasterizeSyntheticText: true` también permite capturar estilos sintéticos de fuente admitidos del navegador como imágenes y notifica `TEXT_RASTERIZED`;
esos fragmentos dejan de ser editables como texto.

Prepare primero los datos del portapapeles y escríbalos después en el callback de clic de un botón:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` es un botón de la aplicación; la escritura sigue sujeta a permisos del portapapeles y contexto seguro.
En Node, `createCurrentFigmaClipboard` prepara los datos de forma asíncrona; la aplicación anfitriona realiza la escritura real.

### Política de seguridad

La extracción HTML ejecuta contenido no fiable o parcialmente fiable:

| Política | Valores | Significado |
| --- | --- | --- |
| Navegador `scriptPolicy` | `disabled` / `sandboxed` (predeterminado) / `trusted` | No ejecutar / iframe aislado / permisos del llamador |
| Node `scriptPolicy` | `trusted` (predeterminado) / `disabled` | Ejecutar o no scripts de entrada |
| Node `networkPolicy` | `allow` (predeterminado) / `offline` | Interceptar o no solicitudes HTTP(S) |
| Node `maxInputBytes`, `timeoutMs` | Predeterminado 10 MiB, 30 segundos | Tamaño HTML de entrada y plazo de extracción |
| Navegador `timeoutMs`, `signal` | Predeterminado 60 segundos, `AbortSignal` opcional | Plazo y cancelación; sin opción `maxInputBytes` |

El modo sin conexión Node **no aísla** el acceso a archivos locales ni controla la generación posterior de archivos o portapapeles.
En el navegador, `disabled` solo desactiva scripts, no solicitudes de imágenes/fuentes; los scripts aislados aún pueden solicitar recursos externos.
Procese páginas no fiables en procesos aislados con límites del sistema para archivos, red y recursos. No incluya secretos ni direcciones de servicios internos en las páginas.

### Validación y expectativas

- La generación valida entradas ZIP, referencias de nodos, índices de blobs, hashes de imagen y otras estructuras; revise `validation`.
- Compruebe la estructura de un `.fig` existente desde la raíz del repositorio con `make verify-fig FILE="/absolute/path/design.fig"`.
- El resultado es una **instantánea de página**. El texto admitido es editable, pero no se reconstruyen interacciones JS, animaciones CSS ni lógica de aplicación. Flex/Grid, degradados, sombras, desenfoques y bordes de tabla solo se mapean parcialmente.
- SVG en línea, píxeles Canvas legibles y pósteres de vídeo estáticos pueden capturarse como imágenes, pero no fotogramas de vídeo en reproducción.
  `IMAGE_CAPTURE_MISSING` y `BACKGROUND_IMAGE_CAPTURE_MISSING` ayudan a localizar píxeles ausentes.
- Navegador y Node generan glifos, pero resolución de fuentes, conformado, reserva y permisos pueden diferir. Escrituras complejas, fuentes mixtas, texto RTL o vertical pueden no coincidir con el origen.
- La exportación Node actualiza las fuentes de los nodos recibidos; copie antes la escena si necesita una base intacta.
- Una estructura válida no garantiza igualdad de píxeles; haga una prueba rápida en Figma nativo antes de publicar.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` admite entradas ZIP stored / deflate y datos deflate / zstd en `canvas.fig`, y funciona en el navegador.
- `ConvertOptions` admite `compositionName`, `compositionDuration` y `includeInvisibleNodes`.
- `result.scene` es una GE JSONScene compacta; `result.debugMap` conserva la correspondencia entre nodos Figma y elementos GE para depurar.
- `result.issues` contiene advertencias y errores. El convertidor puede devolver una escena pese a issues; una lista vacía **no garantiza** fidelidad completa.
- No admite interacciones de prototipo ni lectura por URL/API Figma; el llamador debe proporcionar bytes `.fig`.
- El paquete sigue en desarrollo: Auto Layout, efectos, texto y componentes se aproximan u omiten. Verifique los derechos de los recursos `.fig` antes de pruebas públicas.

## Encadenar: página web → Figma → GE

No existe una ruta con un clic: use `html2figma` para obtener bytes `.fig` y después decodifique y convierta como antes. Cada etapa tiene diagnósticos y límites propios;
las diferencias se acumulan. Revise `validation` y `issues` por separado y visualmente en GE Runtime. Antes de encadenar, pruebe páginas representativas para confirmar
que `.fig` puede leerse con `decodeFigFile`.

Para probar en directo, use las páginas `/html2figma` y `/figma2ge` del entorno; consulte [Probar el entorno local](../playground/).
