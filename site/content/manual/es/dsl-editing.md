# Guía de edición DSL

DSL es JSON para personas y modelos: tiempo en **segundos**, colores como cadenas y animación como curvas segmentadas. Es más fácil de leer y escribir que Animation IR.
`@galacean/dsl-ir` ofrece validación y conversión bidireccional con IR. Consulte tipos como [Composition](../../api/dsl-ir/current/Composition/) para los campos;
la definición de referencia es [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Estructura del documento

Un documento DSL consta de `meta` y `layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Segundos
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // Inicio y fin de este segmento en segundos
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Bézier cúbica
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Tipos: `null` (nodo de transformación), `layer` (imagen, requiere `asset`), `text` (requiere `text`), `particle` (requiere `particle`).
- Las propiedades usan `{ a: false, value }` para valores estáticos y `{ a: true, animation: [...] }` para animación segmentada. El final de un segmento y el inicio del siguiente pueden diferir,
  para expresar reinicios instantáneos.
- El **valor inicial** de `position.z` determina el apilamiento entre capas hermanas; los valores mayores quedan encima. El orden del array no determina la superposición.
- `time_range`, `rotation`, `scale`, `anchor` y `opacity` son opcionales. Si se omiten, la reescritura fiel conserva valores originales; una conversión nueva usa valores por defecto.
- El origen local del texto es la intersección del punto de alineación horizontal y la primera línea base; ancho y alto no añaden traslación. La conversión usa el desplazamiento de límites IR sin cambiar transformaciones padre;
  el ancla del texto solo se aplica una vez.

## Validar antes de convertir

`validateDSL` acepta cualquier entrada sin lanzar excepciones y devuelve `result` (`'pass'` o `'fail'`), `errors` y `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Cada problema tiene `code` estable, `path` JSON y `layerId` opcional. Valide primero ediciones humanas y salidas del modelo;
devuelva `errors` sin cambios al modelo para que se corrija.

## Crear desde cero

Una DSL nueva no necesita datos de preservación:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

El `scene` convertido cumple el contrato Animation IR y puede pasarse a `convertIRToGE`.

Para crear un borrador en DSL a partir de texto o imágenes, consulta el [ejemplo de KiwiBeat](../kiwi-beat/).

## Editar escenas existentes

Exporte DSL desde IR y guarde `preservedData` junto con DSL:

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange` informa de cada cambio aplicado; `onWarning` informa de ediciones ignoradas de forma segura, como añadir capas o cambiar tipos. Las advertencias no interrumpen la conversión.
- `preservedData` puede persistirse con `JSON.stringify`; no modifique ni dependa de su estructura interna.
- La reescritura fiel admite editar campos, eliminar y reordenar capas existentes bajo el mismo padre.
- Las precomposiciones se expanden en DSL. Las instancias compartidas editan la misma capa de origen; los conflictos sobre un campo conservan el original con advertencia.
- Una DSL inválida, datos de preservación incompatibles o cambios de posición que no conserven la profundidad de origen lanzan excepciones. Conserve la última escena válida y sustitúyala solo tras el éxito.

## Combinar con GE

Al editar GE, los datos de preservación GE y DSL son **independientes**. Tras reescribir DSL a un IR nuevo, concilie los datos GE antes de exportar:

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

Omitir `updateGEToIRPreservedData` deja el complemento GE incoherente con el IR editado.

## Capas de partículas

Las partículas son capas normales de tipo `type: 'particle'`; puede editar `options` (`maxCount`, `startLifetime`) y `emission`
(`rateOverTime`, `bursts`).

- Los números usan un subconjunto de GE `NumberExpression`: valores fijos o rangos aleatorios. Las curvas IR se proyectan con diagnósticos y el complemento las conserva si no se editan.
- `startLifetime`, tiempos e intervalos de burst usan segundos; `rateOverTime` usa partículas por segundo. El adaptador convierte con la frecuencia de la composición IR, incluidas precomposiciones.
- `burst.cycles` omitido o igual a `0` significa repetición continua; para emitir una vez, defina `cycles: 1` explícitamente. Al repetir, `interval` en segundos debe ser mayor que 0.
- `shape` es geometría del emisor de solo lectura proporcionada por el adaptador de origen para ayudar al modelo; no la reescriba manualmente.
- Renderizador, texturas y campos GE se conservan en datos GE. Exportar partículas requiere la escena original o complementos GE fiables de las fuentes colocadas abajo.

## Combinar fuentes de partículas

`particleSources` permite colocar sistemas de partículas existentes y capas normales en una DSL destino completa.
En el ejemplo, `fullDSL` es un documento destino validado con un nodo hoja de partículas raíz de ID `target-particle`;
`particleGE` es un origen GE 3.6 fiable cuya composición de partículas es autónoma:

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers` asigna ID DSL destino a ID de origen. Cada entrada coloca un sistema o grupo de origen completo en una IR Precomp independiente;
  los sistemas acoplados deben permanecer juntos; las colocaciones repetidas usan entradas distintas.
- El destino debe ser una hoja de partículas raíz, con posición estática, rotación solo en Z, escala XY uniforme y `scale.z = 1`.
  Los sistemas de una misma entrada deben compartir tamaño destino y transformación de colocación.
- Ancho, alto y posición destino ajustan proporcionalmente la región de origen sin recortar; `position.z` determina el apilamiento con capas normales.
  `authoringBounds` opcional selecciona la región de origen; por defecto se usa todo el lienzo de origen.
- Rotación y escala afectan al contenedor, no al emisor de origen; restablézcalas antes de clonar capas para una disposición nueva.
  Nombre, opacidad, tiempo y parámetros editables de partículas siguen actualizando IR de origen.
- Omitir `time_range` extiende partículas y ancestros a la duración anfitriona; los tiempos explícitos no cambian. `meta.duration` controla la ventana de reproducción anfitriona.
- Con varias fuentes, asocie `sourceIndex` / `idMap` devueltos al resultado de importación GE original del mismo índice.
  La exportación GE restaura y concilia los datos de origen mediante `sources`; el paquete DSL no lee complementos GE.

La colocación de fuentes GE adapta el movimiento en espacio global y activa por defecto compensación de tamaño de sprites. Revise `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING` y `GE_PARTICLE_DEPTH_CLIPPED`, entre otros diagnósticos.
Para cada fuente, `sizeCompensation` acepta `false` o un factor positivo fijo; `particleTextureFills` proporciona, por ID de componente ParticleSystem original,
valores de sustitución precalculados para la cobertura media de opacidad. Consulte
la [guía de partículas GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Errores habituales

| Síntoma | Causa | Solución |
| --- | --- | --- |
| El orden de capas no cambia | DSL ordena por `position.z` y no por array | Cambiar el valor inicial de `position.z` |
| Falta la capa nueva | La reescritura fiel no admite añadir capas | Leer `onWarning` y añadir desde IR |
| Datos de preservación incompatibles | `preservedData` de otra escena | Guardar junto a la DSL correspondiente |
| Tamaño de fuente inválido | `size` y `line_height` deben ser mayores que 0 | Corregir valores |

Continúe con [Edición con fidelidad](../fidelity-editing/) o vuelva a [Buenas prácticas](../best-practices/).
