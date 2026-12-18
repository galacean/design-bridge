# Crear animaciones con KiwiBeat

[KiwiBeat](https://galacean.github.io/kiwi-beat) es un agente de IA que convierte descripciones, imágenes o capas
individuales en DSL editable. Usa Design Bridge para validar el DSL y exportar, mediante Animation IR, archivos JSON
de Lottie y escenas de Galacean Effects (GE).

## Anima una caja de regalo en cuatro segundos

La caja rebota ligeramente al aterrizar. Cae confeti detrás y aparecen destellos delante. Al final, entra un botón.
Sigue las instrucciones de instalación del [repositorio de KiwiBeat](https://github.com/galacean/kiwi-beat) y ejecuta
el caso de los [ejemplos de partículas](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md)
llamado `celebration-gift`.

En el ejemplo, `prepare` lee cuatro capas de imagen y `make_raw.py` crea un borrador sin necesidad de una clave de
modelo. Tras la validación, `check` guarda `final.json`. Si usas `generate`, también puedes pasar el archivo
`dsl.json` a `convert`.

## Suaviza el aterrizaje

Copia el DSL validado. En la capa `gift`, busca en `scale.animation` los dos segmentos que se unen a los 0,53
segundos. Cambia tanto el valor de `end` del primero como el de `start` del segundo de `[1.08, 0.92, 1]` a
`[1.04, 0.96, 1]`. Vuelve a validar y exportar con el contexto original. Observa cuánto se comprime la caja al
aterrizar.

## Compara los resultados

Abre `preview/index.html` y alterna entre los reproductores. Tanto `lottie.json` como `ge.json` muestran la caja y el
botón. Solo GE muestra las partículas de confeti y los destellos. Si falta el archivo GE, consulta `skipped.ge` y
`particles.unbound` para detectar capas de partículas sin origen asignado.

En tu aplicación, comprueba la estructura con [validateDSL](../../api/dsl-ir/current/validateDSL/) y genera la IR con
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/). Exporta las capas normales con
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) o
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). Las partículas de GE también requieren escenas de origen y
una correspondencia entre capas. Consulta la [guía de edición de DSL](../dsl-editing/).

Informa de los problemas de generación o vista previa en [KiwiBeat](https://github.com/galacean/kiwi-beat/issues). Si
puedes reproducir un error de conversión con la API pública, envía a
[Design Bridge](https://github.com/galacean/design-bridge/issues) un ejemplo mínimo de DSL, las versiones de los
paquetes y los diagnósticos.
