# El modelo Animation IR

Animation IR es un modelo de animación 2D independiente del origen. `@galacean/animation-ir` es la única fuente de referencia para los tipos y la validación.

## Escenas y composiciones

[IRScene](../../api/animation-ir/current/IRScene/) contiene la lista de composiciones, el ID de la composición de entrada y el registro de recursos. Las composiciones hacen referencia a capas que, a su vez, pueden referenciar precomposiciones compartidas. Los ID son identidades estables y no indican el orden de renderizado.

## Tiempo, coordenadas y animación

Las capas contienen campos independientes de tiempo y transformación. Las propiedades pueden ser valores estáticos o secuencias de fotogramas clave. El convertidor adapta la semántica de coordenadas y tiempo del formato de origen a IR. No copie directamente los campos originales de un formato a IR.

## Validación

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

Los informes de validación distinguen errores y advertencias. Las advertencias sobre portabilidad de recursos o contenido vacío no equivalen a un modelo inválido. Para crear una escena, consulte [Crear Animation IR](../author-animation-ir/); si no, continúe con las [rutas de conversión](../conversion/).
