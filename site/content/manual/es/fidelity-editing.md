# Edición con fidelidad

Guarde la DSL editable junto con su archivo complementario de preservación. Este registra los datos de origen y las correspondencias que no pueden expresarse directamente al proyectarlos a DSL.

![GE se convierte a IR y DSL. La DSL y sus datos de preservación se guardan juntos. Tras editar, la DSL se reescribe a IR. Primero se concilian los datos de preservación GE y después se exporta GE.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/W-9VTYaAGyIAAAAAQIAAAAgADuimAQFr/original)

## Conversión de ida y vuelta entre IR y DSL

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// Edite editable.dsl y conserve editable.preservedData.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) debe permanecer asociado a la DSL que lo generó. No mezcle archivos complementarios de escenas distintas. Los convertidores no modifican la entrada.

## Preservación del origen de GE

GE → IR devuelve su propio `GEToIRPreservedData`. La aplicación administra por separado los complementos de GE y DSL y devuelve los datos de preservación de GE durante IR → GE. Si IR se ha editado, concílielos primero con `updateGEToIRPreservedData`; consulte la [guía de edición DSL](../dsl-editing/). El paquete DSL no procesa complementos de GE.

Este complemento puede conservar elementos de ejecución específicos de GE, pistas de componentes, materiales, medios y ajustes de renderizado de partículas.
Conservar estos datos no significa que puedan editarse mediante IR o DSL. La reproducción sigue requiriendo los complementos de ejecución correspondientes.
Para colocar fuentes de partículas en una composición nueva, use `convertIRToGE` con `sources` para pasar el resultado de importación original y la correspondencia de ID. La exportación concilia estas fuentes.

## Límites de edición

Las ediciones no admitidas pero recuperables generan diagnósticos. Una DSL o un IR inválido, o un complemento incompatible, puede lanzar una excepción. Lea los diagnósticos y compruebe el renderizado real; una devolución correcta no garantiza igualdad de píxeles.
