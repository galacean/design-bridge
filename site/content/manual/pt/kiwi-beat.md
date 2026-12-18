# Criar animações com KiwiBeat

O [KiwiBeat](https://galacean.github.io/kiwi-beat) é um agente de IA que transforma descrições, imagens ou camadas
individuais em DSL editável. Ele usa o Design Bridge para validar a DSL e exportar, via Animation IR, JSON do Lottie e
cenas do Galacean Effects (GE).

## Anime uma caixa de presente em quatro segundos

A caixa quica de leve ao pousar. Confetes caem atrás dela, brilhos surgem à frente e, por fim, aparece um botão. Siga
as instruções de instalação do [repositório do KiwiBeat](https://github.com/galacean/kiwi-beat) e, nos
[exemplos de partículas](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md), execute
`celebration-gift`.

No exemplo, `prepare` lê quatro camadas de imagem e `make_raw.py` cria um rascunho sem precisar de uma chave de
modelo. Após a validação, `check` salva `final.json`. Se preferir usar `generate`, você também pode passar o arquivo
`dsl.json` para `convert`.

## Suavize o impacto

Copie a DSL validada. Na camada `gift`, encontre em `scale.animation` os dois segmentos que se encontram em 0,53
segundo. Altere o `end` do primeiro e o `start` do segundo de `[1.08, 0.92, 1]` para `[1.04, 0.96, 1]`. Valide e
exporte novamente com o contexto original. Observe quanto a caixa se comprime ao pousar.

## Compare os resultados

Abra `preview/index.html` e alterne entre os reprodutores. Tanto `lottie.json` quanto `ge.json` mostram a caixa e o
botão. Só o GE renderiza as partículas de confete e brilho. Se o arquivo GE não aparecer, consulte `skipped.ge` e
`particles.unbound` para identificar camadas de partículas sem origem vinculada.

No seu aplicativo, verifique a estrutura com [validateDSL](../../api/dsl-ir/current/validateDSL/) e crie a IR com
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/). Exporte as camadas comuns com
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) ou
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/). As partículas do GE também exigem cenas de origem e
mapeamento de camadas. Consulte o [guia de edição de DSL](../dsl-editing/).

Informe problemas de geração ou pré-visualização ao [KiwiBeat](https://github.com/galacean/kiwi-beat/issues). Se
conseguir reproduzir uma falha de conversão com a API pública, envie ao
[Design Bridge](https://github.com/galacean/design-bridge/issues) um exemplo mínimo de DSL, as versões dos pacotes e
os diagnósticos.
