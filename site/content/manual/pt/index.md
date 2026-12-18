## Que problemas o Design Bridge resolve

Os recursos de animação e design se distribuem entre Lottie, SVG, Figma, HTML, Shader e Galacean Effects (GE).
Cada formato tem seu modelo de dados e as conversões costumam exigir implementações para cada par. O Design Bridge introduz
um formato intermediário independente da origem, **Animation IR**, acompanhado de uma **DSL** fácil de editar por pessoas e IA:

![Lottie e SVG são importados para Animation IR. IR é convertido nos dois sentidos com GE e DSL. Camadas SVG estáticas, GLSL e HTML/Figma usam seus próprios caminhos de conversão direta.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/QREIQJJCVmYAAAAAQIAAAAgADuimAQFr/original)

Cada pacote cuida de uma etapa e a aplicação os combina conforme necessário. Novos adaptadores de animação reutilizam IR; shaders e arquivos de design usam seus próprios caminhos diretos.

## Casos de uso

| Objetivo | Caminho recomendado | Leitura |
| --- | --- | --- |
| Usar animação Lottie no Galacean Effects | `lottie-ir` → `ge-ir` | [Importar Lottie e SVG](./import-animation/) |
| Converter SVG em cena animada ou camadas estáticas | `svg2ir` | [Importar Lottie e SVG](./import-animation/) |
| Gerar ou editar animações por código | `animation-ir` | [Criar Animation IR](./author-animation-ir/) |
| Criar uma animação a partir de texto ou imagem | KiwiBeat → DSL → IR | [Criar animações com KiwiBeat](./kiwi-beat/) |
| Permitir que pessoas ou IA editem animações GE por DSL | `ge-ir` + `dsl-ir` | [Guia de edição DSL](./dsl-editing/), [Edição com fidelidade](./fidelity-editing/) |
| Converter efeitos GLSL em materiais GE | `shader2ge` | [Guia de Shader para GE](./shader-to-ge/) |
| Reconstruir páginas web como designs editáveis | `html2figma` | [Arquivos de design e páginas web](./design-to-ge/) |
| Integrar designs Figma ao motor de animação | `figma2ge` | [Arquivos de design e páginas web](./design-to-ge/) |
| Investigar resultados de conversão inesperados | — | [Solução de problemas](./troubleshooting/) |

## Começar em cinco minutos

Após instalar, bastam duas chamadas para converter Lottie para GE:

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` é síncrona. Ambos os resultados incluem `diagnostics` para indicar quais semânticas foram preservadas,
normalizadas, descartadas ou não suportadas. **Verifique os diagnósticos antes de salvar ou reproduzir**; isso vale para todos os conversores.
Consulte [Primeiros passos](./getting-started/) para instalação e escolha de pacotes.

## Princípios antes de usar

- **A conversão não garante ausência de perdas**: as setas indicam direções disponíveis, não a reconstrução completa de qualquer recurso. A entrada, os diagnósticos e o ambiente de destino determinam o resultado.
- **IR é o centro, não uma etapa obrigatória**: HTML → Figma, Figma → GE e Shader → GE não passam por Animation IR. Escolha o caminho mais curto conforme a entrada e o destino.
- **A edição exige o caminho de preservação**: salve DSL e seu arquivo auxiliar juntos, além do arquivo auxiliar GE separado. Após editar IR, concilie o auxiliar GE antes de exportar.
- **Navegador e Node.js têm capacidades diferentes**: as conversões centrais funcionam no navegador; a entrada raiz de `html2figma` exige Node.js e Playwright. Veja [Ambientes e limitações](./runtime-and-limits/).

## Escolher um caminho de aprendizado

1. **Importação rápida**: [Primeiros passos](./getting-started/) → [Importar Lottie e SVG](./import-animation/) → [Boas práticas](./best-practices/), para converter rapidamente recursos existentes para GE.
2. **Entender o modelo**: [Caminhos de conversão](./conversion/) → [O modelo Animation IR](./animation-ir/) → [Criar Animation IR](./author-animation-ir/), para desenvolver extensões ou gerar cenas por código.
3. **Editar e regravar**: [Guia de edição DSL](./dsl-editing/) → [Edição com fidelidade](./fidelity-editing/) → [Boas práticas](./best-practices/), para criar editores ou integrar alterações por IA.
4. **Design e shaders**: [Arquivos de design e páginas web](./design-to-ge/), [Guia de Shader para GE](./shader-to-ge/).

O índice à esquerda lista as páginas na ordem de aprendizado. Consulte a [referência da API](../api/) para assinaturas de funções.

## Experimentar em tempo real localmente

Os exemplos do manual são estáticos. Para carregar recursos reais, observar resultados e depurar, clone o repositório e
execute `pnpm install && pnpm dev` para iniciar o ambiente `web-packages` (por padrão `http://localhost:8080`).
As páginas, listas de entrada e dicas de depuração estão em [Experimentar o ambiente local](./playground/).
