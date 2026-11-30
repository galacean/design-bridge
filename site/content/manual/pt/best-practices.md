# Boas práticas

Esta página recomenda práticas por cenário. Os exemplos são estáticos e não executam na página. Para resultados em tempo real, veja [Experimentar o ambiente local](../playground/).

## Cenário 1: publicar recursos Lottie em GE

1. Valide imediatamente após converter com `validateIRScene` antes de gerar GE.
2. Percorra `diagnostics`; registre `dropped` e `unsupported` no log de build e submeta `approximated` à revisão de design.
3. Resolva caminhos relativos por `resourceBaseUrl` absoluta. `extractLottieFromZip` converte recursos internos suportados em Data URLs;
   recursos externos ausentes do ZIP devem continuar acessíveis na execução.
4. Verifique quadros representativos na comparação do ambiente e depois execute regressões em lote.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie2ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## Cenário 2: edição controlada de GE, incluindo IA

O caminho é `GE → IR → DSL → edição → IR → GE`. Preserve os dois conjuntos associados e minimize as alterações DSL.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Edição manual ou por um modelo

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (auxiliar GE) e `editable.preservedData` (auxiliar DSL) devem ser armazenados com a cena que os gerou;
  não os reutilize entre cenas.
- Após regravar DSL em um novo IR, concilie primeiro o auxiliar GE com `updateGEToIRPreservedData` antes de exportar GE.
- Valide primeiro a saída do modelo com `validateDSL`. Se falhar, devolva a lista de problemas para correção em vez de recorrer silenciosamente a outra saída.
- Altere apenas os campos necessários. O auxiliar reconstrói camadas intactas para preservar ao máximo a semântica GE original.
- `convertDSLToIR` oferece os callbacks `onChange` / `onWarning` para auditar alterações realmente aplicadas.
- Os pacotes GE e DSL são independentes e encadeados pela aplicação. Salve os auxiliares em campos separados e passe-os apenas ao adaptador correspondente.

## Cenário 3: animação vetorial SVG e camadas de texto/imagem

- Para reproduzir: `convertSVGToGE` gera GE; verifique `warnings` antes de passá-lo ao player.
- Para continuar editando: `convertSVGToIR` e depois o caminho de edição DSL.
- Para entregar camadas: `convertSVGToLayers`; centralize a leitura de imagens com `loadImage` e gerencie autenticação e cache.
- A exportação estática do navegador rasteriza gráficos suportados em PNG. Preserve a ordem do array, verifique avisos e escolha a resolução com `rasterScale`.
  Node não oferece esse caminho de rasterização do navegador.
- SVG dinâmico obtém sua duração do intervalo de ativação SMIL; para SVG estático, forneça `durationSeconds` explicitamente sem depender do padrão.
- Fontes devem estar disponíveis na execução GE e ser injetadas por `fonts`.

## Cenário 4: reconstruir páginas web em Figma

- Fixe `viewport`, desative scripts desnecessários e agrupe recursos em ZIP ou projeto virtual. Node também suporta `networkPolicy: 'offline'`;
  a API do navegador não tem uma opção offline equivalente.
- Forneça bytes das fontes ou Local Font Access na exportação do navegador. A geração `.fig` rejeita por padrão glifos ausentes do texto visível.
  Use layout de snapshot para preservar posições medidas e Auto Layout apenas quando desejar redistribuição.
- Após gerar o arquivo, verifique `result.validation` antes de gravar `result.bytes`.
- Interações e animações CSS não são reconstruídas; use o resultado como snapshot de design.
- Use a raiz em Node.js e `@galacean/html2figma/browser` no navegador; não importe a cadeia Playwright para o navegador.

## Cenário 5: design Figma para GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

O pacote continua em desenvolvimento. Após cada atualização, teste os mesmos arquivos `.fig` representativos, sobretudo layouts, textos e efeitos aproximados;
para um caminho completo da web ao motor, encadeie explicitamente `html2figma` e `figma2ge` sem esperar uma única etapa sem perdas.

## Cenário 6: shader como fundo procedural

- Mantenha um fragment shader de passagem única com sintaxe WebGL 1.0 e verifique primeiro a compilação no GE Runtime de destino.
- `uniformOverrides` expõe parâmetros, `channelTextures` vincula texturas de imagem e `result.uniforms` permite gerar um painel de ajustes.
- Defina `duration`, `previewSize` e `endBehavior` explicitamente sem depender dos padrões de 5 segundos e 512×512.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Hábitos gerais de engenharia

| Hábito | Motivo |
| --- | --- |
| Ler sempre diagnósticos, avisos ou issues | Conversão bem-sucedida não garante preservação semântica |
| Salvar a base de edição separadamente | Adaptadores GE/IR/DSL preservam a entrada; exportação HTML Node atualiza fontes dos nós recebidos |
| Salvar auxiliares com seus resultados | Dados de preservação correspondem a uma cena específica |
| Usar exemplos pequenos e estáveis | Regressões em lote revelam mudanças após atualizações |
| Importar apenas entradas públicas | Caminhos internos não são contrato estável |
| Verificar pixels no player de destino | Validação bem-sucedida não garante renderização idêntica |

Para aprofundar: [Guia de edição DSL](../dsl-editing/), [Guia de Shader para GE](../shader-to-ge/) e [Arquivos de design e páginas web](../design-to-ge/).

Depois: [Solução de problemas](../troubleshooting/) e [Experimentar o ambiente local](../playground/).
