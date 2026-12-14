# Criar Animation IR

Os conversores normalmente geram IR, mas construí-lo ajuda a entender o modelo e serve para fixtures de teste ou adaptadores de origem personalizados.
Este capítulo parte de uma cena mínima e adiciona camadas, quadros-chave e recursos. As definições dos campos seguem o [README de animation-ir](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
e a [referência da API](../../api/?package=animation-ir).

## Cena mínima

`IRScene` consiste em composição de entrada, lista de composições e registro de recursos. `format` e `schemaVersion` têm valores fixos.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## Tempo e coordenadas

- O tempo é medido em **quadros**; cada composição tem seu próprio `frameRate`. `60` quadros a 30 fps equivalem a 2 segundos.
- O intervalo ativo de uma camada é o intervalo semiaberto `[inFrame, outFrame)`.
- A origem fica no canto superior esquerdo, X cresce à direita e Y para baixo, em pixels. A rotação usa graus, a escala é um fator e as cores são RGBA em `0..1`.
- `position` é a posição da âncora no sistema de coordenadas pai; `anchor` é o centro de rotação e escala nas coordenadas locais da camada.
- O array `layers` segue a ordem do pintor, de baixo para cima. `parentId` herda apenas transformações e não afeta a ordem de desenho.

![A origem fica no canto superior esquerdo. X cresce para a direita e Y para baixo. O intervalo ativo de uma camada inclui o início e exclui o fim. A 30 fps, 60 quadros equivalem a 2 segundos. position é a posição de anchor no sistema de coordenadas pai.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/MNOvRqH7w4AAAAAAQHAAAAgADuimAQFr/original)

## Adicionar camadas

O tipo da camada determina os campos obrigatórios:

| Tipo | Campos obrigatórios |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (inclui `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (número de quadros da composição), `content.emission`, `localBounds` |
| `null` | Nenhum; costuma ser usado como nó pai de transformação |

Em seguida, adicione um fundo sólido e um texto que se mova para baixo, e registre uma fonte do sistema para o texto:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## Propriedades animadas

As propriedades animáveis (`position`, `scale`, `rotation`, `opacity`) são diferenciadas por `type`:

- `{ type: 'static', value }`: valor fixo.
- `{ type: 'keyframed', keyframes }`: sequência de quadros-chave. `frame` pertence ao **domínio de quadros da composição**, não é um deslocamento relativo ao início da camada.
  A interpolação entre dois quadros-chave depende de `outTangent` do início e `inTangent` do fim; `hold` mantém o valor até o próximo quadro-chave.

`anchor` é estática. O conteúdo do texto, a geometria, o preenchimento e o traço também são estáticos; quando necessário, anime-os pela transformação da camada.

## Recursos

Imagens e fontes são registradas em `scene.assets` e referenciadas pelas camadas por `assetId` / `fontAssetId`. Origens dos recursos:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Origens embutidas armazenam mimeType e data em Base64 sem o prefixo data:.
```

O adaptador deve resolver endereços relativos com base no endereço de origem antes de gravá-los. Fontes do sistema dependem do ambiente; a validação emite um aviso de portabilidade.

## Validação e tratamento de erros

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // Lança IRValidationError se falhar; em caso de sucesso, restringe input a IRScene.
```

Problemas comuns: IDs duplicados, referências a recursos ou pré-composições inexistentes, ciclos entre camadas pai, ausência de `localBounds` e intervalos temporais inválidos.
`validateIRScene` retorna todos os problemas de uma vez e serve para exibição em editores; `assertIRScene` permite falhar rapidamente nos limites de um serviço.
Uma validação bem-sucedida confirma apenas a estrutura, não garante o carregamento de recursos nem igualdade de pixels.

## Saída

Um IR válido pode ser passado diretamente aos conversores:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Continue em [Importar Lottie e SVG](../import-animation/) para aprender a gerar IR com os conversores.
