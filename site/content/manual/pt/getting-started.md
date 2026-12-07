# Primeiros passos

Design Bridge oferece bibliotecas de conversão TypeScript combináveis. Escolha os pacotes conforme o formato de entrada e use Animation IR como formato intermediário compartilhado.

## Instalação

É necessário Node.js 24 ou superior. As aplicações podem instalar separadamente os pacotes necessários; o desenvolvimento deste repositório usa pnpm 10.

```bash
pnpm add @galacean/lottie-ir @galacean/ge-ir
```

## Primeira conversão

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` é seu objeto de animação Lottie. Verifique os diagnósticos antes de salvar ou reproduzir o resultado.

## Qual pacote usar

| Entrada | Destino | Pacotes |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie-ir` + `@galacean/ge-ir` |
| SVG | GE, IR ou camadas estáticas | `@galacean/svg2ir` |
| GE existente | DSL / IR editável | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| Fragment shader GLSL | GE | `@galacean/shader2ge` |

## Ordem de leitura recomendada

1. [Caminhos de conversão](../conversion/): conheça os oito pacotes e os caminhos possíveis para escolher os necessários.
2. [O modelo Animation IR](../animation-ir/) e [Criar Animation IR](../author-animation-ir/): entenda o modelo de dados compartilhado.
3. [Importar Lottie e SVG](../import-animation/), [Guia de Shader para GE](../shader-to-ge/) e [Arquivos de design e páginas web](../design-to-ge/): escolha o caminho conforme a entrada.
4. [Guia de edição DSL](../dsl-editing/) e [Edição com fidelidade](../fidelity-editing/): aprenda a edição de ida e volta GE ↔ IR ↔ DSL.
5. [Boas práticas](../best-practices/) e [Solução de problemas](../troubleshooting/): aplique as recomendações e localize problemas pelos sintomas.
6. [Experimentar o ambiente local](../playground/) e [Ambientes e limitações](../runtime-and-limits/): depure em tempo real e conheça os limites de execução.

Você também pode consultar diretamente o contrato de entrada de [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/).
