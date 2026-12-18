# Guia de edição DSL

DSL é JSON para pessoas e modelos: tempo em **segundos**, cores como strings e animação como curvas segmentadas. É mais fácil de ler e escrever que Animation IR.
`@galacean/dsl-ir` oferece validação e conversão bidirecional com IR. Veja tipos como [Composition](../../api/dsl-ir/current/Composition/) para os campos;
a definição de referência é [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts).

## Estrutura do documento

Um documento DSL contém `meta` e `layers`:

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
        t: [0, 1], // Início e fim deste segmento em segundos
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

- Tipos: `null` (nó de transformação), `layer` (imagem, exige `asset`), `text` (exige `text`), `particle` (exige `particle`).
- Propriedades usam `{ a: false, value }` para valores estáticos e `{ a: true, animation: [...] }` para animação segmentada. O fim de um segmento e o início do próximo podem diferir,
  para expressar reinicializações instantâneas.
- O **valor inicial** de `position.z` determina o empilhamento entre camadas irmãs; valores maiores ficam acima. A ordem do array não determina sobreposição.
- `time_range`, `rotation`, `scale`, `anchor` e `opacity` são opcionais. Se omitidos, a regravação fiel preserva valores originais; uma conversão nova usa padrões.
- A origem local do texto é a interseção do alinhamento horizontal e da primeira linha de base; largura e altura não adicionam translação. A conversão usa o deslocamento dos limites IR sem alterar transformações pai;
  a âncora do texto é aplicada apenas uma vez.

## Validar antes de converter

`validateDSL` aceita qualquer entrada sem lançar exceções e retorna `result` (`'pass'` ou `'fail'`), `errors` e `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Cada problema tem `code` estável, `path` JSON e `layerId` opcional. Valide primeiro edições humanas e saídas do modelo;
devolva `errors` sem alterações ao modelo para ele se corrigir.

## Criar do zero

Uma DSL nova não precisa de dados de preservação:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

O `scene` convertido cumpre o contrato Animation IR e pode ser passado a `convertIRToGE`.

Para gerar um rascunho em DSL a partir de texto ou imagem, veja o [exemplo do KiwiBeat](../kiwi-beat/).

## Editar cenas existentes

Exporte DSL de IR e salve `preservedData` junto com DSL:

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

- `onChange` relata cada alteração aplicada; `onWarning` relata edições ignoradas com segurança, como adicionar camadas ou trocar tipos. Avisos não interrompem a conversão.
- `preservedData` pode ser persistido com `JSON.stringify`; não modifique nem dependa da estrutura interna.
- A regravação fiel suporta editar campos, excluir e reordenar camadas existentes sob o mesmo pai.
- Pré-composições são expandidas em DSL. Instâncias compartilhadas editam a mesma camada de origem; conflitos no mesmo campo preservam o original com aviso.
- DSL inválida, dados de preservação incompatíveis ou alterações de posição que não preservem a profundidade da origem lançam exceções. Preserve a última cena válida e substitua-a apenas após sucesso.

## Combinar com GE

Na edição GE, os dados de preservação GE e DSL são **independentes**. Após regravar DSL em um novo IR, concilie os dados GE antes de exportar:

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

Omitir `updateGEToIRPreservedData` deixa o auxiliar GE inconsistente com IR editado.

## Camadas de partículas

Partículas são camadas normais do tipo `type: 'particle'`; você pode editar `options` (`maxCount`, `startLifetime`) e `emission`
(`rateOverTime`, `bursts`).

- Os números usam um subconjunto de GE `NumberExpression`: valores fixos ou intervalos aleatórios. Curvas IR são projetadas com diagnósticos e preservadas pelo auxiliar se não editadas.
- `startLifetime`, tempos e intervalos de burst usam segundos; `rateOverTime` usa partículas por segundo. O adaptador converte pela taxa da composição IR, incluindo pré-composições.
- `burst.cycles` omitido ou igual a `0` significa repetição contínua; para emitir uma vez, defina `cycles: 1` explicitamente. Ao repetir, `interval` em segundos deve ser maior que 0.
- `shape` é geometria do emissor somente leitura fornecida pelo adaptador de origem para ajudar o modelo; não a regrave manualmente.
- Renderizador, texturas e campos GE ficam nos dados GE. Exportar partículas exige a cena original ou auxiliares GE confiáveis das fontes posicionadas abaixo.

## Combinar fontes de partículas

`particleSources` permite colocar sistemas de partículas existentes e camadas normais em uma DSL de destino completa.
No exemplo, `fullDSL` é um documento de destino validado com um nó folha de partículas raiz de ID `target-particle`;
`particleGE` é uma origem GE 3.6 confiável cuja composição de partículas é autossuficiente:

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

- `layers` mapeia IDs DSL de destino para IDs de origem. Cada entrada coloca um sistema ou grupo de origem completo em uma IR Precomp independente;
  sistemas acoplados devem permanecer juntos; posicionamentos repetidos usam entradas distintas.
- O destino deve ser uma folha de partículas raiz, com posição estática, rotação apenas em Z, escala XY uniforme e `scale.z = 1`.
  Sistemas de uma mesma entrada devem compartilhar tamanho de destino e transformação de posicionamento.
- Largura, altura e posição de destino ajustam proporcionalmente a região de origem sem recortar; `position.z` determina o empilhamento com camadas normais.
  `authoringBounds` opcional seleciona a região de origem; por padrão usa-se toda a tela de origem.
- Rotação e escala afetam o contêiner, não o emissor de origem; redefina-as antes de clonar camadas para um layout novo.
  Nome, opacidade, tempo e parâmetros editáveis de partículas continuam atualizando IR de origem.
- Omitir `time_range` estende partículas e ancestrais à duração hospedeira; tempos explícitos não mudam. `meta.duration` controla a janela de reprodução hospedeira.
- Com várias fontes, associe `sourceIndex` / `idMap` retornados ao resultado da importação GE original do mesmo índice.
  A exportação GE restaura e concilia dados de origem por `sources`; o pacote DSL não lê auxiliares GE.

O posicionamento de fontes GE adapta o movimento no espaço global e ativa por padrão compensação de tamanho de sprites. Verifique `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING` e `GE_PARTICLE_DEPTH_CLIPPED`, entre outros diagnósticos.
Para cada fonte, `sizeCompensation` aceita `false` ou fator positivo fixo; `particleTextureFills` fornece, por ID do componente ParticleSystem original,
valores de substituição pré-calculados de cobertura média de opacidade. Veja
o [guia de partículas GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Erros comuns

| Sintoma | Causa | Solução |
| --- | --- | --- |
| A ordem das camadas não muda | DSL ordena por `position.z` e não pelo array | Alterar o valor inicial de `position.z` |
| Falta a camada nova | Regravação fiel não suporta adicionar camadas | Ler `onWarning` e adicionar por IR |
| Dados de preservação incompatíveis | `preservedData` de outra cena | Salvar junto à DSL correspondente |
| Tamanho de fonte inválido | `size` e `line_height` devem ser maiores que 0 | Corrigir valores |

Continue em [Edição com fidelidade](../fidelity-editing/) ou volte a [Boas práticas](../best-practices/).
