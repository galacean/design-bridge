# Experimentar o ambiente local

Este site oferece apenas documentação e exemplos estáticos. Para executar conversões, ajustar parâmetros e ver resultados em tempo real, use
o ambiente `web-packages` do repositório fonte. É uma aplicação local Vite + React de depuração, não publicada como biblioteca npm.

## Iniciar

São necessários Node.js 24+ e pnpm 10+.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

Abra `http://localhost:8080`. O ambiente não tem comando de build de produção e é usado apenas pelo servidor de desenvolvimento.

Para extração HTML Node/Playwright, instale Chromium uma vez separadamente:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Escolher página conforme o objetivo

| Quero… | Abrir | Descrição |
| --- | --- | --- |
| Converter Lottie para GE, pré-visualizar e exportar vídeo | `/lottie2ge` | Primeira página recomendada |
| Editar DSL e pré-visualizar GE | `/dsl2ge` | Prévia e exportação JSON |
| Depurar shaders GLSL | `/shader2ge` | Edição, parâmetros e prévia GE |
| Converter páginas web em dados Figma | `/html2figma` | ZIP / HTML → Figma Scene, área de transferência e `.fig` |
| Importar arquivos `.fig` | `/figma2ge` | Decodificação, conversão e prévia |
| Editar DSL ou IR de GE | `/ge2dsl-bundle`, `/ir-editing` | Separação, edição e reconstrução fiel |
| Verificar fidelidade de ida e volta | `/ge2ir`, `/ge2dsl` | Comparação de ida e volta GE |
| Comparar diferenças de renderização | `/frame-test` | Comparação quadro a quadro Lottie / GE |
| Comparar renderização SVG | `/svg-frame-test` | Comparação SVG / GE, prévia e exportação |
| Executar regressões de quadros em lote | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, ida e volta GE ou SVG |
| Validar DSL | `/dsl-validator` | Verificação de formato e semântica |

## Ordem de aprendizado recomendada

1. `/lottie2ge`: carregue Lottie e observe resultados e diagnósticos junto com [Importar Lottie e SVG](../import-animation/).
2. `/ir-editing` ou `/ge2dsl-bundle`: separe GE em dados editáveis e reconstrua-o para entender [Edição com fidelidade](../fidelity-editing/).
3. `/frame-test`: compare formato de origem e saída GE do mesmo recurso para avaliar aproximações e descartes.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: experimente os outros caminhos conforme necessário.

## Entradas e saídas locais

Os caminhos são relativos a `web-packages/`. Seletores GE, DSL e Lottie leem URLs JSON HTTP(S) de listas, sem varrer diretórios locais:

| Caminho | Uso |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Conversão Lottie, comparação de quadros e regressões em lote |
| `tests/fixtures/ge/urls.txt` | Ida e volta GE e edição DSL / IR |
| `tests/fixtures/dsl/urls.txt` | DSL para GE e validação de formato |
| `tmp/dsl-input` | Saída em lote GE → DSL; não aparece no seletor DSL |
| `tmp/output` | Cenas e imagens convertidas salvas |
| `tmp/html-input` | Uploads HTML/ZIP temporários, limpos pela API |

Escreva uma URL por linha; linhas vazias e duplicadas são ignoradas. Lista vazia não seleciona entrada; lista ausente ou URL inválida gera erro.
Acessos do navegador devem atender a CORS; use o seletor para importações locais pontuais suportadas.
A comparação SVG usa exemplos locais de `tmp/svg_input` e `tmp/svg_dynamic_tests/`; Git ignora as saídas `tmp/`.

O comando de instalação prepara Chromium para extração HTML em Node. A CLI de regressão usa Chrome, Chromium ou Edge local;
defina `CHROME_EXECUTABLE` se a detecção automática falhar. Use o ambiente e a API de arquivos apenas em máquinas de desenvolvimento.

## Depurar suas conversões

- Após modificar `packages/*/src`, o servidor usa fontes do workspace sem build prévio.
- Reproduza o problema na página e salve a entrada mínima como fixture de teste do pacote correspondente.
- Execute testes de um único pacote: `pnpm --filter @galacean/lottie2ir test`.
- Detalhes de páginas, interfaces em lote e convenções de diretórios estão no
  [README do web-packages](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md) do repositório.

Se houver diferenças, veja [Ambientes e limitações](../runtime-and-limits/) e depois confira o contrato na [referência da API](../../api/).
