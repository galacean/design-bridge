# Arquivos de design e páginas web

Este capítulo cobre duas direções independentes de Animation IR: HTML/CSS → Figma (`@galacean/html2figma`) e Figma `.fig` → GE (`@galacean/figma2ge`).
Você deve encadeá-las explicitamente; não existe caminho sem perdas com um clique.

## HTML / CSS → Figma

### Escolher a entrada

| Ambiente | Caminho de importação | Descrição |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` ou `/node` | Playwright Chromium; leitura de arquivos locais |
| Navegador | `@galacean/html2figma/browser` | iframe e `Document`, sem Node.js |
| ZIP do navegador | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Saída do navegador | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Área de transferência e download `.fig` |

### Node.js: arquivo HTML → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

Execute primeiro `pnpm exec playwright install chromium` no projeto consumidor. `extractSceneDocument` preserva os diagnósticos de extração;
`extractScene` retorna apenas o nó raiz da cena. Ambos aceitam string HTML quando o segundo parâmetro é `true`.
Falha na validação estrutural lança exceção ao gerar o arquivo; mesmo com sucesso, verifique os avisos retornados.

### Navegador: string HTML ou ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

Este exemplo apenas de formas não exige configurar fontes. Um ZIP `file` obtido pelo seletor pode fornecer CSS, imagens e fontes locais:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Recursos do projeto ausentes são relatados em `diagnostics` por `RESOURCE_NOT_FOUND`; reutilize o mesmo `createFigmaFileFromSceneDocuments`
para exportar `projectDocument`. A entrada raiz Node oferece seu próprio `extractSceneDocumentFromProject`.

### Layout, fontes e área de transferência

`.fig` usa `layoutMode: 'snapshot'` por padrão, preservando posições e tamanhos medidos; `layoutMode: 'auto-layout'` infere um layout redistribuível,
o que pode alterar a aparência. A geração para área de transferência infere Auto Layout.

O navegador pode codificar caminhos reais dos glifos. Forneça bytes das fontes correspondentes ao CSS renderizado ou, em Chromium compatível,
use Local Font Access com autorização do usuário em HTTPS / localhost. `localFontAccess` suporta `auto` (padrão), `disabled` e `required`.
Se a fonte já foi lida como `fontBytes`:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

O documento deve usar a mesma família, peso e estilo. Carregue as fontes CSS antes da extração.

| Ambiente de exportação `.fig` | Padrão se faltarem glifos visíveis | Opção |
| --- | --- | --- |
| Node.js | Aviso; possíveis glifos substitutos | `requireTextGlyphs: true` rejeita glifos ausentes |
| Navegador | Rejeita glifos obrigatórios ausentes | `requireTextGlyphs: false` permite texto editável alternativo |

Permitir alternativa não garante visibilidade no Figma nem layout idêntico. Emojis coloridos em texto horizontal da esquerda à direita podem ser capturados como imagens;
`rasterizeSyntheticText: true` também permite capturar estilos sintéticos de fonte suportados do navegador como imagens e relata `TEXT_RASTERIZED`;
esses trechos deixam de ser editáveis como texto.

Prepare primeiro os dados da área de transferência e grave-os depois no callback de clique de um botão:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` é um botão da aplicação; a gravação continua sujeita a permissões da área de transferência e contexto seguro.
Em Node, `createCurrentFigmaClipboard` prepara os dados de forma assíncrona; a aplicação hospedeira realiza a gravação real.

### Política de segurança

A extração HTML executa conteúdo não confiável ou parcialmente confiável:

| Política | Valores | Significado |
| --- | --- | --- |
| Navegador `scriptPolicy` | `disabled` / `sandboxed` (padrão) / `trusted` | Não executar / iframe isolado / permissões do chamador |
| Node `scriptPolicy` | `trusted` (padrão) / `disabled` | Executar ou não scripts de entrada |
| Node `networkPolicy` | `allow` (padrão) / `offline` | Interceptar ou não requisições HTTP(S) |
| Node `maxInputBytes`, `timeoutMs` | Padrão 10 MiB, 30 segundos | Tamanho HTML de entrada e prazo de extração |
| Navegador `timeoutMs`, `signal` | Padrão 60 segundos, `AbortSignal` opcional | Prazo e cancelamento; sem opção `maxInputBytes` |

O modo offline Node **não isola** acesso a arquivos locais nem controla a geração posterior de arquivos ou área de transferência.
No navegador, `disabled` apenas desativa scripts, não requisições de imagens/fontes; scripts isolados ainda podem solicitar recursos externos.
Processe páginas não confiáveis em processos isolados com restrições do sistema para arquivos, rede e recursos. Não inclua segredos nem endereços de serviços internos nas páginas.

### Validação e expectativas

- A geração valida entradas ZIP, referências de nós, índices de blobs, hashes de imagem e outras estruturas; verifique `validation`.
- Verifique a estrutura de um `.fig` existente a partir da raiz do repositório com `make verify-fig FILE="/absolute/path/design.fig"`.
- O resultado é um **snapshot da página**. Texto suportado é editável, mas interações JS, animações CSS e lógica da aplicação não são reconstruídas. Flex/Grid, gradientes, sombras, desfoques e bordas de tabela são mapeados parcialmente.
- SVG inline, pixels Canvas legíveis e posters de vídeo estáticos podem ser capturados como imagens, mas não quadros de vídeo em reprodução.
  `IMAGE_CAPTURE_MISSING` e `BACKGROUND_IMAGE_CAPTURE_MISSING` ajudam a localizar pixels ausentes.
- Navegador e Node geram glifos, mas resolução de fontes, modelagem, fallback e permissões podem diferir. Escritas complexas, fontes mistas, texto RTL ou vertical podem divergir da origem.
- A exportação Node atualiza as fontes dos nós recebidos; copie antes a cena se precisar de uma base intacta.
- Estrutura válida não garante igualdade de pixels; faça um teste rápido no Figma nativo antes de publicar.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` suporta entradas ZIP stored / deflate e dados deflate / zstd em `canvas.fig`, e funciona no navegador.
- `ConvertOptions` suporta `compositionName`, `compositionDuration` e `includeInvisibleNodes`.
- `result.scene` é uma GE JSONScene compacta; `result.debugMap` preserva o mapeamento entre nós Figma e elementos GE para depuração.
- `result.issues` contém avisos e erros. O conversor pode retornar cena apesar de issues; lista vazia **não garante** fidelidade completa.
- Não suporta interações de protótipo nem leitura por URL/API Figma; o chamador deve fornecer bytes `.fig`.
- O pacote continua em desenvolvimento: Auto Layout, efeitos, texto e componentes são aproximados ou omitidos. Verifique direitos dos recursos `.fig` antes de testes públicos.

## Encadear: página web → Figma → GE

Não existe caminho com um clique: use `html2figma` para obter bytes `.fig` e depois decodifique e converta como acima. Cada etapa tem diagnósticos e limites próprios;
as diferenças se acumulam. Verifique `validation` e `issues` separadamente e visualmente no GE Runtime. Antes de encadear, teste páginas representativas para confirmar
que `.fig` pode ser lido por `decodeFigFile`.

Para experimentar em tempo real, use as páginas `/html2figma` e `/figma2ge` do ambiente; veja [Experimentar o ambiente local](../playground/).
