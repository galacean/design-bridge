# Importar Lottie e SVG

Este capítulo apresenta as duas entradas de animação mais comuns no fluxo entrada → IR → validação → saída. Você poderá converter Lottie ou SVG em
cenas Galacean Effects (GE) e entender os diagnósticos.

## Lottie → IR → GE

`@galacean/lottie2ir` aceita um objeto JSON Lottie ou uma string serializada. A conversão é síncrona e lança `LottieConverterError` em caso de falha.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie2ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` deve ser absoluta para resolver caminhos relativos de imagens e fontes Lottie; a conversão não baixa recursos externos.
- Cada entrada em `diagnostics` contém `action` (`normalized`, `approximated`, `dropped`, `unsupported`) e um caminho JSON,
  para localizar os recursos aproximados ou descartados.
- `convertIRToGE` retorna `scene` (GE JSONScene), `diagnostics` e `itemLayerIds` (mapeamento entre elementos GE e camadas IR).

### ZIP com recursos

Os recursos costumam ser entregues em ZIP. Extraia primeiro JSON e recursos e passe-os ao conversor; os recursos internos tornam-se Data URLs.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie2ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Texto de ponto estático com preenchimento e `chars` embutidos pode virar camadas Shape vetoriais: preserva os contornos, mas perde a edição como texto.
Glifos ausentes ou não suportados recorrem a texto com fonte e relatam `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`.
Máscaras de autoria suportam um subconjunto de caminhos add/subtract/intersect ordenados, fechados, estáticos e opacos. Uma entrada não suportada descarta todo o grupo
e relata `LOTTIE_UNSUPPORTED_MASK`. IR pode preservar máscaras de luminância que GE não exporta; leia os diagnósticos de importação e exportação GE.

## SVG → GE

`@galacean/svg2ir` oferece [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) para converter uma string SVG em cena GE.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` é GE JSONScene; `warnings` lista recursos SVG descartados ou degradados. Para SVG estático, `durationSeconds` define a duração;
um SVG com SMIL usa seu intervalo de ativação. O contexto `splitSVG` preserva dados específicos de SVG e reutiliza IR já analisado, sem analisar a origem novamente.

### Obter apenas IR

Para continuar editando em IR, chame [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/). O resultado é
`{ ir, warnings }`. Depois continue com `convertIRToGE` ou `convertIRToDSL`.

### Exportar camadas estáticas

Para design e separação de texto e imagens, use `convertSVGToLayers`, que retorna uma Promise:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` contém o tamanho da tela e `data` as camadas de imagem e texto. `loadImage` retorna bytes brutos e tipo MIME, não Base64, e serve para imagens autenticadas. Se omitido, usa `fetch`; Data URLs embutidas não exigem leitura.
Veja [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/) para a assinatura do callback.

- Crie as camadas na ordem do array `data` para preservar a ordem do pintor. Texto SVG nativo continua editável; não há reconhecimento de texto em imagens. Os limites usam pixels da tela.
- O navegador pode rasterizar gráficos estáticos autossuficientes em PNG transparentes, com gradientes, filtros, padrões, recortes e máscaras suportados.
  Efeitos de grupo podem combinar gráficos filhos; texto e imagens nativos permanecem separados.
- A rasterização exige SVG, Canvas e imagens. A exportação Node avisa sobre gráficos não rasterizáveis. Grupos mistos com texto/imagens nativos ou recursos externos nem sempre são compatíveis.
- `rasterScale` vale `2` por padrão e altera apenas a resolução raster, não o tamanho exibido. O raster de trabalho é limitado a 16 milhões de pixels.
  A geometria vetorial rasterizada deixa de ser editável; modos de mistura diferentes de normal são degradados com aviso.
- A exportação estática remove elementos SMIL sem amostrar quadros animados. `strict: true` rejeita recursos não suportados e degradações de estilo; rasterização bem-sucedida gera apenas uma informação.

Esses recursos pertencem às camadas estáticas e não adicionam filtros ou padrões a SVG → IR → GE.

## Ler os diagnósticos

| Campo | Significado | Recomendação |
| --- | --- | --- |
| `info` + `normalized` | Semântica de origem normalizada | Normalmente não exige intervenção |
| `warning` + `approximated` | Efeito aproximado | Verificar visualmente no player de destino |
| `warning` + `dropped` | Recurso descartado | Avaliar o impacto visual e alterar o material se necessário |
| `warning` + `unsupported` | Recurso de origem não suportado | Alterar o design ou escolher outro caminho |

Os diagnósticos são evidências diretas das diferenças entre formatos. Registre-os antes de salvar ou publicar e verifique quadros representativos.
Continue em [Caminhos de conversão](../conversion/) para os outros seis pacotes, ou em [Boas práticas](../best-practices/).
