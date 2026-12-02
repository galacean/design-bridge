# Edição com fidelidade

Salve a DSL editável junto com seu arquivo auxiliar de preservação. Ele registra os dados de origem e os mapeamentos que não podem ser expressos diretamente na projeção para DSL.

![GE é convertido para IR e DSL. A DSL e seus dados de preservação são salvos juntos. Após editar, a DSL é regravada em IR. Primeiro os dados de preservação GE são conciliados e depois GE é exportado.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/AMDPTJH03wIAAAAAQIAAAAgADuimAQFr/original)

## Conversão de ida e volta entre IR e DSL

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// Edite editable.dsl e preserve editable.preservedData.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) deve permanecer associado à DSL que o gerou. Não misture arquivos auxiliares de cenas diferentes. Os conversores não modificam a entrada.

## Preservação da origem GE

GE → IR retorna seu próprio `GEToIRPreservedData`. A aplicação gerencia os arquivos auxiliares GE e DSL separadamente e devolve os dados de preservação GE em IR → GE. Se IR foi editado, concilie-os primeiro com `updateGEToIRPreservedData`; veja o [guia de edição DSL](../dsl-editing/). O pacote DSL não processa arquivos auxiliares GE.

Esse arquivo auxiliar pode preservar elementos de execução específicos de GE, trilhas de componentes, materiais, mídias e configurações de renderização de partículas.
Preservar esses dados não significa que eles possam ser editados por IR ou DSL. A reprodução continua exigindo os plugins de execução correspondentes.
Para colocar fontes de partículas em uma nova composição, use `convertIRToGE` com `sources` para passar o resultado da importação original e o mapeamento de IDs. A exportação concilia essas fontes.

## Limites de edição

Edições não suportadas, mas recuperáveis, geram diagnósticos. DSL ou IR inválido, ou um arquivo auxiliar incompatível, pode lançar uma exceção. Leia os diagnósticos e verifique a renderização real; um retorno bem-sucedido não garante igualdade de pixels.
