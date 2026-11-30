# Solução de problemas

Busque causas pelos sintomas. Leia primeiro os diagnósticos: explicam diretamente o que o conversor alterou e por quê.

## Referência de diagnósticos

| Origem | Localização | O que verificar |
| --- | --- | --- |
| `lottie2ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action` (`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | Recursos SVG degradados ou descartados |
| `shader2ge` | `diagnostics[]` | `code` e `severity`; **resolver erros primeiro** |
| `figma2ge` | `issues[]` | Avisos e erros; `debugMap` localiza nós |
| `html2figma` | `diagnostics`, `validation` | Recursos ausentes; validação estrutural |
| `animation-ir` | `validateIRScene`: `errors` / `warnings` | `code` estável, `path`, `layerId` |
| `dsl-ir` | `validateDSL`: `errors` / `warnings` | `code`, `path`, `layerId` |

## Conversão falha com exceção

| Sintoma | Possível causa | Solução |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | Distinguir por `error.code` e ler `details`; ZIP deve conter Lottie JSON |
| Exceção DSL → IR | DSL inválida ou dados incompatíveis | Primeiro `validateDSL`; `preservedData` deve vir da mesma cena |
| Exceção IR → GE, partículas | Faltam dados de preservação GE confiáveis | Devolver `preservedData` associado ou fornecer importação original e mapeamento de IDs de instância por `sources` |
| Exceção ao posicionar `particleSources` | Geometria de destino ou vínculo de origem inválido | Folha de partículas raiz, posicionamento estático, escala XY uniforme; vincular um sistema ou grupo acoplado completo |
| Exceção GE → IR | Falta composição de entrada ou dados obrigatórios inválidos | Verificar `compositions` em JSONScene |
| Falha na decodificação `.fig` | Não é ZIP Figma ou compressão danificada | Confirmar `canvas.fig`; verificar com `make verify-fig` |

## Conversão bem-sucedida, resultado incorreto

| Sintoma | Causa | Solução |
| --- | --- | --- |
| Faltam imagens/fontes em IR/GE | Caminhos relativos não resolvidos; IR/GE não carrega recursos | Fornecer `resourceBaseUrl` absoluta ou ZIP / Data URLs e organizar carregamento na execução |
| Fonte diferente do design | Fontes do sistema dependem do ambiente | Fornecer fontes; a validação avisa `IR_ASSET_FONT_SYSTEM_PORTABILITY` |
| Efeitos ausentes ou deformados | Diagnóstico `dropped` / `approximated` / `unsupported` | Localizar por `path`, alterar design ou aceitar aproximação |
| Propriedades perdidas após ida e volta GE | Auxiliar GE não devolvido ou não conciliado após editar IR | Fornecer `preservedData`; após editar IR, primeiro `updateGEToIRPreservedData` |
| Edição DSL sem efeito | Alteração não suportada, como adicionar camadas ou trocar tipos | Ler `onWarning`; editar por IR |
| Ordem de camadas incorreta | Ordem do array interpretada como sobreposição | IR usa ordem do pintor do array; DSL usa `position.z` inicial |
| Tempo incorreto | Confusão entre segundos e quadros | IR usa quadros com taxa própria por composição; DSL e GE segundos |
| Animação mais longa ou curta | `endBehavior` difere entre composição e camadas | Definir `loop` / `freeze` / `destroy` explicitamente |
| Renderização diferente apesar da validação | Estrutura válida não garante pixels | Verificar fontes, recursos e versão no player de destino |
| Faltam formas SVG estáticas em Node | Rasterização exige SVG e Canvas do navegador | Exportar no navegador; verificar avisos e limite de trabalho de `rasterScale` |
| Texto Lottie não editável | Glifos embutidos convertidos em formas | Preservar origem de texto com fonte e verificar diagnósticos de fallback |

## Shader

| Sintoma | Solução |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | Usar GLSL ES 1.0: `varying`, `gl_FragColor`, `texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | Fornecer `main()` que grave `gl_FragColor`, ou `mainImage` |
| Falha de compilação shader ao reproduzir | Sem compilação GLSL completa; verificar sintaxe e precisão no dispositivo de destino |
| Valores externos sem efeito | Verificar `UNIFORM_OVERRIDE_*`; substituir `vec2`/`vec3` por `vec4` |
| Textura branca | `TEXTURE_FALLBACK_USED`: verificar URL, CORS e forma de entrada |

## HTML → Figma

| Sintoma | Solução |
| --- | --- |
| Falha na extração Node | Confirmar Playwright Chromium instalado; verificar `timeoutMs` e `maxInputBytes` |
| Recursos ausentes | Ler `RESOURCE_NOT_FOUND`; incluir recursos locais com ZIP / VirtualProject |
| Exportação `.fig` do navegador: faltam glifos | Fornecer bytes `fonts` compatíveis ou Local Font Access; cobertura verificada por padrão |
| Métricas de texto diferentes | Ambos suportam caminhos; igualar família, peso, estilo, bytes da fonte e modelagem, e verificar avisos |
| Texto convertido em imagem | Ler `TEXT_RASTERIZED`; emojis coloridos e estilos sintéticos ativados perdem edição como texto |
| Layout muda ao importar | `.fig` usa `snapshot` por padrão; ativar `auto-layout` apenas para inferir fluxo |
| Falta animação | O pacote só cria snapshots, sem animações nem interações |

## Ambiente e build

| Sintoma | Solução |
| --- | --- |
| Instalação rejeitada | O repositório exige pnpm; Node 24+ e pnpm 10+ |
| Recursos GE/DSL/Lottie não listados | Escrever URLs JSON HTTP(S) em `web-packages/tests/fixtures/<format>/urls.txt`; verificar CORS e erros da lista |
| API Node importada no navegador | Usar subentradas browser, sem cadeia Playwright |

Se persistir, salve entrada mínima, diagnósticos e versão do pacote, reproduza no ambiente e [abra uma issue](https://github.com/galacean/design-bridge/issues).
Veja também [Ambientes e limitações](../runtime-and-limits/).
