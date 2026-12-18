# Caminhos de conversão

O Design Bridge inclui oito pacotes independentes para modelos de animação, arquivos de design e shaders. Escolha o caminho conforme a entrada e o destino;
não é necessário converter primeiro todos os recursos para Animation IR.

## Visão geral dos recursos

| Pacote | Direção | Uso principal |
| --- | --- | --- |
| `@galacean/animation-ir` | Modelo de animação 2D independente da origem | Tipos, quadros-chave e validação; referência única de IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Importar e exportar camadas e animações Lottie compatíveis |
| `@galacean/svg2ir` | SVG → IR / GE / camadas estáticas | Importação vetorial, cenas, camadas de texto e imagem |
| `@galacean/ge-ir` | GE ↔ IR | Ler e gerar Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | Representação editável, validação e reconstrução fiel |
| `@galacean/html2figma` | HTML / CSS → Figma | Gerar Figma Scene, área de transferência e arquivos `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | Decodificar arquivos de design em cenas GE; em desenvolvimento |
| `@galacean/shader2ge` | Fragment shader GLSL → GE | Encapsular materiais de tela inteira, texturas e linhas do tempo |

As setas indicam direções disponíveis, sem garantir que todos os recursos sejam preservados sem perdas. Diagnósticos, dados de preservação e ambiente de destino determinam o resultado.

## Entradas para IR

Lottie usa [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) e GE [convertGEToIR](../../api/ge-ir/current/convertGEToIR/). Os diagnósticos descrevem semânticas normalizadas, descartadas ou não suportadas.

## Edição bidirecional entre GE, IR e DSL

Cada etapa de `GE ↔ IR ↔ DSL` tem sua própria API:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

Os conversores GE e DSL são independentes; a aplicação os combina explicitamente por IR. Salve DSL e `IRToDSLPreservedData`
como par. `GEToIRPreservedData` gerencia as semânticas específicas de GE. A bidirecionalidade não garante reconstrução completa após qualquer edição.

Para colocar sistemas de partículas existentes em uma nova composição, `convertDSLToIR` aceita `particleSources` e retorna `sourceInstances`;
passe o resultado da importação GE original e o mapeamento de IDs por `sources` para `convertIRToGE`.
O [guia de edição DSL](../dsl-editing/) detalha os requisitos de posicionamento e oferece um exemplo completo.

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

A saída GE é JSONScene e pode ser passada a um player Galacean Effects compatível. Veja [Edição com fidelidade](../fidelity-editing/) para o fluxo completo.

O [exemplo da caixa de presente do KiwiBeat](../kiwi-beat/) mostra como exportar a mesma DSL para Lottie e GE.

## HTML / CSS para Figma

Para reconstruir dados de design de uma página web, use `@galacean/html2figma` sem passar por Animation IR.
Extrai o layout renderizado, texto, imagens e estilos suportados para gerar Figma Scene, conteúdo da área de transferência ou arquivos `.fig`.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Verifique `result.validation` antes de usar `result.bytes`. A entrada raiz é para Node.js e depende do Playwright Chromium;
no navegador, extraia por `@galacean/html2figma/browser` e gere os dados por `/browser/file` ou `/browser/clipboard`.
Strings HTML, Document e projetos virtuais ou ZIP com recursos têm entradas distintas; veja
[a API html2figma](../../api/?package=html2figma).

A exportação `.fig` usa layout de snapshot por padrão. O navegador codifica caminhos de glifos e exige por padrão cobertura completa para o texto visível;
forneça bytes das fontes ou permissão Local Font Access. Padrões, fontes e área de transferência são explicados em [Arquivos de design e páginas web](../design-to-ge/).

É um snapshot da página: interações JavaScript, linhas do tempo CSS e lógica da aplicação não se tornam comportamentos Figma.
O texto continua editável, mas fontes, recursos e suporte a CSS afetam o resultado. O chamador controla scripts, rede e arquivos;
desativar scripts ou rede não isola completamente os arquivos locais.

## Arquivos Figma para GE

Para integrar `.fig` ao motor de animação, use o pacote independente `@galacean/figma2ge`:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` contém os bytes do arquivo `.fig` fornecidos pelo chamador. Verifique `result.issues` e passe `result.scene` a um player compatível.
O pacote continua em desenvolvimento: alguns layouts, efeitos, textos e componentes são aproximados ou omitidos. Não inclui obtenção por URL ou API do Figma.
Usa seu Figma IR interno, diferente de Animation IR.

`HTML / CSS → Figma → GE` exige encadear explicitamente os dois pacotes; não é uma conversão sem perdas com um clique da web para o motor.
Veja o [README do figma2ge](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## Shaders GLSL para GE

Para efeitos procedurais existentes, `@galacean/shader2ge` gera GE JSONScene diretamente sem passar por IR.
Aceita fragment shaders GE com `main()` ou `mainImage` e gera Quad de tela inteira, shader, materiais e linha do tempo.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

Antes de usar `result.scene`, verifique `result.diagnostics`. A conversão não exige player; a reprodução precisa de GE Runtime compatível
e WebGL 1.0. Texturas de imagem suportadas e alguns uniforms são configuráveis; valores não suportados podem gerar avisos ou valores alternativos.

A conversão se destina a um fragment shader de passagem única sobre geometria fixa de tela inteira. Não suporta GLSL ES 3.0, vertex shaders personalizados,
buffers de realimentação nem orquestração de múltiplas passagens, e não substitui compilação GPU nem validação em execução.
Veja [a API shader2ge](../../api/?package=shader2ge).

## Combinar e verificar

Escolha primeiro entrada e destino e instale os pacotes necessários. Preserve diagnósticos e arquivos auxiliares associados, e verifique fontes, recursos e
ambiente de destino. Uma estrutura válida não garante igualdade de pixels. Veja [Ambientes e limitações](../runtime-and-limits/) para os limites completos.
