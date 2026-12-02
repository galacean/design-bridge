# Crear Animation IR

Los convertidores suelen generar IR, pero construirlo ayuda a entender el modelo y resulta útil para fixtures de prueba o adaptadores de origen personalizados.
Este capítulo parte de una escena mínima y añade capas, fotogramas clave y recursos. Las definiciones de los campos se rigen por el [README de animation-ir](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
y la [referencia de la API](../../api/?package=animation-ir).

## Escena mínima

`IRScene` consta de una composición de entrada, una lista de composiciones y un registro de recursos. `format` y `schemaVersion` tienen valores fijos.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.0.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## Tiempo y coordenadas

- El tiempo se mide en **fotogramas**; cada composición tiene su propio `frameRate`. `60` fotogramas a 30 fps equivalen a 2 segundos.
- El intervalo activo de una capa es el intervalo semiabierto `[inFrame, outFrame)`.
- El origen está arriba a la izquierda, X crece a la derecha e Y hacia abajo, en píxeles. La rotación se expresa en grados, la escala como factor y los colores como RGBA en `0..1`.
- `position` es la posición del ancla en el sistema de coordenadas padre; `anchor` es el centro de rotación y escala en las coordenadas locales de la capa.
- El array `layers` sigue el orden del pintor, de abajo arriba. `parentId` solo hereda transformaciones y no afecta al orden de dibujo.

![El origen está arriba a la izquierda. X crece hacia la derecha e Y hacia abajo. El intervalo activo de una capa incluye el inicio y excluye el final. A 30 fps, 60 fotogramas equivalen a 2 segundos. position es la posición de anchor en el sistema de coordenadas padre.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/nzG9SrMVPzAAAAAAQHAAAAgADuimAQFr/original)

## Añadir capas

El tipo de capa determina los campos obligatorios:

| Tipo | Campos obligatorios |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (incluye `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (número de fotogramas de la composición), `content.emission`, `localBounds` |
| `null` | Ninguno; suele usarse como nodo padre de transformación |

A continuación, añada un fondo sólido y un texto que se desplace hacia abajo, y registre una fuente del sistema para el texto:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## Propiedades animadas

Las propiedades animables (`position`, `scale`, `rotation`, `opacity`) se distinguen mediante `type`:

- `{ type: 'static', value }`: valor fijo.
- `{ type: 'keyframed', keyframes }`: secuencia de fotogramas clave. `frame` pertenece al **dominio de fotogramas de la composición**, no es un desplazamiento relativo al inicio de la capa.
  La interpolación entre dos fotogramas clave depende de `outTangent` del inicio y `inTangent` del final; `hold` mantiene el valor hasta el siguiente fotograma clave.

`anchor` es estática. El contenido del texto, la geometría, el relleno y el trazo también son estáticos; si necesitan animación, utilice la transformación de su capa.

## Recursos

Las imágenes y fuentes se registran en `scene.assets` y las capas las referencian mediante `assetId` / `fontAssetId`. Orígenes de los recursos:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Los orígenes incrustados guardan mimeType y data en Base64 sin el prefijo data:.
```

El adaptador debe resolver las direcciones relativas a partir de la dirección de origen antes de escribirlas. Las fuentes del sistema dependen del entorno; la validación emite una advertencia de portabilidad.

## Validación y gestión de errores

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // Lanza IRValidationError si falla; si tiene éxito, restringe input a IRScene.
```

Problemas habituales: ID duplicados, referencias a recursos o precomposiciones inexistentes, ciclos entre capas padre, ausencia de `localBounds` e intervalos temporales inválidos.
`validateIRScene` devuelve todos los problemas de una vez y resulta útil en editores; `assertIRScene` permite fallar rápidamente en los límites de un servicio.
Una validación correcta solo confirma la estructura, no garantiza que los recursos se carguen ni que los píxeles coincidan.

## Salida

Un IR válido puede pasarse directamente a los convertidores:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Continúe con [Importar Lottie y SVG](../import-animation/) para aprender a generar IR con los convertidores.
