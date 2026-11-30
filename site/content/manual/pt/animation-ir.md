# O modelo Animation IR

Animation IR é um modelo de animação 2D independente da origem. `@galacean/animation-ir` é a única referência para os tipos e a validação.

## Cenas e composições

[IRScene](../../api/animation-ir/current/IRScene/) contém a lista de composições, o ID da composição de entrada e o registro de recursos. As composições referenciam camadas, que podem referenciar pré-composições compartilhadas. Os IDs representam identidades estáveis e não indicam a ordem de renderização.

## Tempo, coordenadas e animação

As camadas contêm campos independentes de tempo e transformação. As propriedades podem ser valores estáticos ou sequências de quadros-chave. O conversor mapeia a semântica de coordenadas e tempo do formato de origem para IR. Não copie os campos brutos de um formato diretamente para IR.

## Validação

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

Os relatórios de validação distinguem erros e avisos. Avisos sobre portabilidade de recursos ou conteúdo vazio não significam que o modelo seja inválido. Para criar uma cena, consulte [Criar Animation IR](../author-animation-ir/); caso contrário, continue em [Caminhos de conversão](../conversion/).
