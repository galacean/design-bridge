# Ambientes e limitações

Ao instalar uma biblioteca, escolha o ambiente adequado à sua entrada pública.

## Navegador e Node.js

O desenvolvimento do repositório e os usos Node.js documentados exigem Node.js 24+. O repositório usa pnpm 10+.
Aplicações de navegador devem usar entradas públicas compatíveis:

| Pacote | Entrada e ambiente |
| --- | --- |
| `animation-ir` | Entrada raiz ESM para tipos; `/validator` e `/adapter` para validação e utilitários de adaptação compartilhados |
| `ge-ir`, `dsl-ir`, `lottie2ir`, `shader2ge`, `figma2ge` | Entrada raiz pública com builds ESM e CommonJS |
| `svg2ir` | Exportações condicionais raiz escolhem a inicialização Node com `svgdom` ou a entrada do navegador; não há subcaminho `/node` |
| `html2figma` | A raiz e `/node` usam Playwright Chromium; `/browser` e suas entradas `/zip`, `/file`, `/clipboard` usam APIs do navegador |

A extração HTML em Node exige instalar Playwright Chromium; no navegador usa DOM e iframe sem instalar Playwright.
A rasterização SVG também exige SVG, Canvas e imagens do navegador. Camadas estáticas Node preservam texto e imagens nativos e avisam sobre gráficos não rasterizáveis.

## Recursos e player

As conversões IR/GE de IR, GE, DSL, Lottie e SVG apenas analisam ou preservam referências a recursos, sem baixá-los.
Camadas SVG estáticas leem e embutem imagens; extração e exportação HTML podem ler fontes e outros recursos. Acessos do navegador devem atender a CORS quando necessário.
Configure cada caminho separadamente; nem todas as conversões funcionam offline.

O player GE exige WebGL e os plugins da cena; `figma2ge` requer atualmente o peer compatível `@galacean/effects@2.11.0-alpha.1`.
A reprodução de shaders visa WebGL 1.0; a conversão não compila na GPU. Destrua o player ao trocar a cena ou sair da página. Fontes, disponibilidade dos recursos e versão do renderizador afetam os pixels.

## Escopo suportado

A validação verifica o contrato de dados, não a igualdade de pixels nem a segurança dos recursos. Leia também os diagnósticos:

- Efeitos Lottie, expressões, recursos 3D e pilhas de máscaras não suportadas são omitidos ou aproximados; glifos embutidos podem virar formas e deixar de ser texto editável.
- Grafos GE Runtime, dados de renderização de partículas e outros campos específicos de GE dependem dos dados de preservação GE associados e plugins de execução.
- Os recursos SVG diferem entre IR/GE e camadas estáticas; gráficos rasterizados não preservam edição vetorial nem animação.
- A conversão HTML captura um snapshot renderizado; `.fig` usa layout de snapshot por padrão e pode inferir Auto Layout opcionalmente.
- A integração Figma continua em desenvolvimento; verifique saídas `.fig` no Figma nativo e saídas GE no player de destino.

Limite bytes, volume descompactado, dimensões e tempo de processamento de entradas não confiáveis. Isolamento de scripts HTML não equivale a sandbox de rede ou arquivos;
veja [Arquivos de design e páginas web](../design-to-ge/).

## Versões da documentação

Verifique se o pacote e a versão selecionados na API correspondem aos instalados. `current` aponta para o snapshot selecionado do pacote; as versões são independentes.
Comentários sem tradução podem recorrer ao idioma de origem; símbolos sem comentários podem mostrar sua assinatura. O README do pacote define entradas e limites.

Em caso de problemas, veja [Solução de problemas](../troubleshooting/). Volte a [Primeiros passos](../getting-started/) ou explore [a API](../../api/).
