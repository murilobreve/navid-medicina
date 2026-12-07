---
name: Navid Medicina do Trabalho, páginas públicas
description: "Sala de exame: uma fotografia real de atendimento, os registros do sistema pousados sobre ela, um campo de cor funda e um único sinal para apertar."
colors:
  campo: "#0B363C"
  campo-2: "#114B52"
  no-campo: "#EEF6F4"
  no-campo-2: "#A8C8C5"
  campo-linha: "rgb(238 246 244 / .18)"
  sinal: "#F5B301"
  sinal-2: "#FFC933"
  no-sinal: "#1B1A0C"
  chao: "#F2F6F5"
  papel: "#FDFEFD"
  agua: "#DDECE9"
  agua-2: "#C9E0DC"
  tinta: "#0E2529"
  tinta-2: "#4E6163"
  fio: "#D3DEDC"
  apto: "#17714A"
  apto-fundo: "#DDF0E5"
  clinica-cor-padrao: "#0E6B80"
  clinica-cor-escura-padrao: "#0E2A30"
typography:
  display:
    fontFamily: "Bricolage Grotesque, IBM Plex Sans, system-ui, sans-serif"
    fontSize: "clamp(38px, 5.1vw, 68px)"
    fontWeight: 700
    lineHeight: 1.02
    letterSpacing: "-0.032em"
  headline:
    fontFamily: "Bricolage Grotesque, IBM Plex Sans, system-ui, sans-serif"
    fontSize: "clamp(28px, 3.3vw, 46px)"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.028em"
  title:
    fontFamily: "Bricolage Grotesque, IBM Plex Sans, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.012em"
  lead:
    fontFamily: "IBM Plex Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(17px, 1.35vw, 19px)"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "IBM Plex Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "IBM Plex Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.005em"
  ficha:
    fontFamily: "IBM Plex Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  selo:
    fontFamily: "IBM Plex Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12.5px"
    fontWeight: 700
    lineHeight: 1.5
    letterSpacing: "0.01em"
  codigo:
    fontFamily: "IBM Plex Mono, ui-monospace, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "0.04em"
rounded:
  raio-painel: "clamp(20px, 2.4vw, 32px)"
  raio-ficha: "18px"
  raio-tela: "14px"
  raio-btn: "999px"
  raio-trilho: "2px"
spacing:
  margem: "clamp(14px, 2.2vw, 28px)"
  dentro: "clamp(28px, 4.4vw, 64px)"
  entre: "clamp(64px, 8vw, 116px)"
  largura: "1320px"
components:
  button-primary:
    backgroundColor: "{colors.campo}"
    textColor: "{colors.no-campo}"
    typography: "{typography.label}"
    rounded: "{rounded.raio-btn}"
    padding: "0 26px"
    height: "52px"
  button-primary-hover:
    backgroundColor: "{colors.campo-2}"
  button-primary-pequeno:
    backgroundColor: "{colors.campo}"
    textColor: "{colors.no-campo}"
    rounded: "{rounded.raio-btn}"
    padding: "0 20px"
    height: "42px"
  button-sinal:
    backgroundColor: "{colors.sinal}"
    textColor: "{colors.no-sinal}"
    typography: "{typography.label}"
    rounded: "{rounded.raio-btn}"
    padding: "0 26px"
    height: "52px"
  button-sinal-hover:
    backgroundColor: "{colors.sinal-2}"
  button-quieto:
    backgroundColor: "transparent"
    textColor: "{colors.tinta}"
    rounded: "{rounded.raio-btn}"
    padding: "0 26px"
    height: "52px"
  button-quieto-no-campo:
    backgroundColor: "transparent"
    textColor: "{colors.no-campo}"
    rounded: "{rounded.raio-btn}"
    padding: "0 26px"
    height: "52px"
  painel-campo:
    backgroundColor: "{colors.campo}"
    textColor: "{colors.no-campo}"
    rounded: "{rounded.raio-painel}"
    padding: "{spacing.dentro}"
  painel-agua:
    backgroundColor: "{colors.agua}"
    textColor: "{colors.tinta}"
    rounded: "{rounded.raio-painel}"
    padding: "{spacing.dentro}"
  painel-papel:
    backgroundColor: "{colors.papel}"
    textColor: "{colors.tinta}"
    rounded: "{rounded.raio-painel}"
    padding: "{spacing.dentro}"
  ficha:
    backgroundColor: "{colors.papel}"
    textColor: "{colors.tinta}"
    typography: "{typography.ficha}"
    rounded: "{rounded.raio-ficha}"
    padding: "16px 18px 18px"
  selo-apto:
    backgroundColor: "{colors.apto-fundo}"
    textColor: "{colors.apto}"
    typography: "{typography.selo}"
    rounded: "{rounded.raio-btn}"
    padding: "3px 10px"
  selo-campo:
    backgroundColor: "{colors.agua}"
    textColor: "{colors.campo}"
    typography: "{typography.selo}"
    rounded: "{rounded.raio-btn}"
    padding: "3px 10px"
  tela:
    backgroundColor: "{colors.papel}"
    rounded: "{rounded.raio-tela}"
  foto:
    backgroundColor: "{colors.agua}"
    rounded: "{rounded.raio-painel}"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.tinta-2}"
    rounded: "{rounded.raio-btn}"
    padding: "9px 14px"
  nav-link-hover:
    backgroundColor: "{colors.agua}"
    textColor: "{colors.tinta}"
---

# Design System: Navid Medicina do Trabalho, páginas públicas

## Overview

**Creative North Star: "Sala de exame"**

Este documento registra o mundo visual das **páginas públicas** do produto, e só delas: a página inicial do Navid (`/`, `web/src/pages/Landing.tsx` com `landing.css`) e o site de cada clínica (`/c/<clínica>`, `web/src/pages/Site.tsx` com `site.css`). As peças comuns e os tokens moram em `web/src/sala.css`, sob a classe `.sala`. Foi escrito depois da construção, a partir do código entregue; onde este texto e o código divergirem, o código vale e o texto deve ser corrigido.

A sala de exame é a página. Uma fotografia real de atendimento segura a primeira tela, e os registros do próprio sistema (o ASO marcado "Apto", a fila do dia, o exame que vai vencer) ficam pousados sobre ela como papel sobre a mesa do médico. Um campo de cor funda é dono de painéis inteiros; entre eles o chão é um branco frio de clínica; e um único sinal marca o que se aperta e o passo que está acontecendo agora. O tom é firme e sério, de luz do dia: quem lê está numa mesa de escritório ou no balcão da clínica. A direção foi escolhida pelo dono como a mais próxima de três páginas de saúde que ele deu como inspiração, e foi construída só com código e fotografias de banco de imagens, sem imagem gerada.

No site da clínica o mundo é o mesmo com o rosto dela: a cor escura da clínica vira o campo, a cor dela vira o sinal, e o âmbar do Navid não entra. Essas cores são calculadas por `tons()` em `Site.tsx`, que ajusta cada par até o contraste pedido (texto sobre o campo e sobre o sinal em 4,5:1, sinal contra o campo em 3:1). As escolhas do assistente "Meu site" (estilo, letras, capa) são variantes desta mesma sala, descritas em Components.

**Sistema vizinho: "Petróleo e sinal".** O sistema por dentro (fila, prontuário, portal: `web/src/styles.css` e `web/src/pages/oc/`) tem o seu próprio mundo de trabalho: cinzas neutros, petróleo, âmbar só na marca e nos sinais acesos, com tokens próprios (`--bg`, `--surface`, `--ink`, `--brand`, `--accent`). Este arquivo não o redefine. As páginas públicas não usam nenhuma classe dele e nada de `sala.css` chega a ele. Os dois compartilham só a marca do capacete (`web/src/desenhos/marca/`, `web/src/lib/mark.ts`), a família IBM Plex Sans e, no site da clínica, o tema escuro do sistema. As telas do sistema aparecem nas páginas públicas como capturas (`web/public/lp/`), nunca redesenhadas.

**Key Characteristics:**
- Uma fotografia real por painel de campo, sem tingimento, que se dissolve no campo pelo lado das palavras.
- Registros do sistema como fichas de papel em profundidades diferentes; a que está sendo lida fica mais perto.
- Painéis grandes de cantos largos, como as janelas da sala; botões em pílula.
- Uma cor funda dona de painéis inteiros e um único sinal aceso.
- Listas compostas em tipografia sobre fios finos, no lugar de grades de cartões com ícone.
- Movimento curto: as fichas pousam uma vez, depois só o trilho anda.

## Colors

Paleta de cor comprometida: um petróleo fundo, um branco frio com painéis de "água" tingidos, e o âmbar do capacete.

### Primary
- **Campo, petróleo fundo** (`campo`): dono de painéis inteiros (a capa, a faixa de prova, o fechamento) e fundo do botão comum. `campo-2` é o seu passo de hover.
- **Sobre o campo** (`no-campo`, `no-campo-2`, `campo-linha`): o texto principal, o texto de apoio e os fios e trilhos apagados dentro de um painel de campo.

### Secondary
- **Sinal, âmbar do capacete** (`sinal`, `sinal-2` no hover, `no-sinal` para o texto sobre ele): a ação principal de cada painel de campo e o passo "agora" de um trilho. É também a cor fixa do capacete na marca (`--mark-dot`).

### Tertiary
- **Apto, verde de laudo** (`apto` sobre `apto-fundo`): só para a conclusão de um registro, o selo "Apto" e a caixa marcada do ASO. Não é cor de marca nem de ação.

### Neutral
- **Chão** (`chao`): o branco frio entre os painéis e o fundo da barra do topo.
- **Papel** (`papel`): fichas, telas e o painel de papel.
- **Água** (`agua`, `agua-2`): painéis tingidos claros, hover de links da navegação, fundo de fotografias enquanto carregam.
- **Tinta** (`tinta`, `tinta-2`): texto principal e texto de apoio sobre o chão e o papel. A marca "navid" é desenhada em `tinta`.
- **Fio** (`fio`): as linhas finas que separam itens.

### As cores da clínica
No site da clínica os mesmos nomes recebem outros valores. `tons(cor, cor_escura)` escreve `--campo`, `--campo-2`, `--no-campo`, `--no-campo-2`, `--sinal`, `--no-sinal`, `--sinal-2`, `--marca`, `--marca-cheia`, `--na-marca`, `--marca-tinta` e `--marca-escura`; `site.css` deriva o resto com `color-mix` (`--agua` é 10% de `--marca` sobre branco, `--agua-2` 19%, `--tinta` 30% de `--marca-escura` sobre quase preto). Sem cores próprias, a clínica entra com o par padrão `clinica-cor-padrao` e `clinica-cor-escura-padrao`. O site tem versão noturna (o tema escuro do sistema): chão `#0D1112`, papel `#171D1F`, tinta `#E6ECEB`. A página inicial do Navid é só de dia (`color-scheme: light`).

### Named Rules
**A Regra do Sinal.** O sinal aparece no que se aperta e no passo que está acontecendo agora, e em mais nada. Fundo, título, ícone decorativo e painel nunca são da cor do sinal.

**A Regra do Campo Inteiro.** O campo é dono do painel todo, de canto a canto. Não existe faixa, borda lateral ou bloco pequeno de campo solto no chão; fora dos painéis, o campo só aparece no botão.

**A Regra da Cor da Casa.** No site da clínica o âmbar do Navid não entra: o sinal é a cor da clínica, corrigida por `tons()`. O âmbar só volta no capacete da marca do Navid.

## Typography

**Display Font:** Bricolage Grotesque (com IBM Plex Sans, system-ui)
**Body Font:** IBM Plex Sans (com system-ui, -apple-system, Segoe UI)
**Label/Mono Font:** IBM Plex Mono, só para o código de autenticidade do ASO

**Character:** Títulos largos e firmes, de entrelinha curta e espaçamento negativo, sobre um texto corrente que é a mesma letra das telas mostradas. A página fala com a voz do sistema, mais alto.

### Hierarchy
- **Display** (700, `clamp(38px, 5.1vw, 68px)`, 1.02, -0.032em): o `h1` da capa, em linhas curtas (até 13 caracteres por linha no site).
- **Headline** (700, `clamp(28px, 3.3vw, 46px)`, 1.06, -0.028em): o `h2` de cada seção e de cada painel.
- **Title** (600, 19px, 1.25, -0.012em): `h3`; os termos de lista (`dt`) usam o display entre 17,5px e 30px conforme o peso do item.
- **Lead** (400, `clamp(17px, 1.35vw, 19px)`, 1.55): a frase de apoio sob o título, com no máximo 42ch.
- **Body** (400, 17px, 1.6): texto corrente; descrições de lista em 15 a 16,5px com 44 a 52ch. O corpo de um artigo usa 19px/1.7 numa coluna de 39,5rem (cerca de 72 caracteres).
- **Label** (600, 16px, linha 1, -0.005em): botões; 15px no botão pequeno e nos links da navegação (500).
- **Ficha** (400, 14px, 1.45): o texto de dentro de um registro; números com `tabular-nums`.
- **Selo** (700, 12,5px, +0.01em): selos de estado, em caixa normal.

### Named Rules
**A Regra das Duas Vozes.** Bricolage Grotesque é para títulos, termos de lista e o nome de um registro. Tudo o que se lê em frase, e tudo dentro de uma ficha, é IBM Plex Sans.

**A Regra da Caixa Normal.** Nenhum rótulo em maiúsculas espaçadas. Selos, legendas e avisos ("Exemplo", "Foto ilustrativa", "Dados de demonstração") são frases pequenas em caixa normal.

## Layout

A página é uma coluna de até `largura` (1320px), com `margem` de cada lado, feita de painéis grandes empilhados sobre o chão. Dentro de um painel o respiro é `dentro`; entre seções do site, `entre`; dois painéis seguidos ficam a uma `margem` um do outro, como duas janelas da mesma parede.

A capa é um painel de campo com altura mínima de `clamp(540px, 100svh - 112px, 700px)`: as palavras na primeira coluna (46% da largura), a fotografia sob os dois terços da direita (começa em 32%, ancorada pela borda direita) e as fichas na segunda coluna, encostadas à borda direita do painel: as fichas menores (o aviso de vencimento, a lista) empilhadas no alto, a ficha em leitura (o exame, o ASO) no pé, acima do trilho. O meio da fotografia, onde estão os rostos e o ato do exame, fica livre. O trilho de passos corre ao longo do pé do painel. O fechamento repete o mesmo painel, mais baixo.

As seções de leitura usam um par fixo: título à esquerda, conteúdo à direita (`.8fr` e `2fr`, com vão de `clamp(24px, 4vw, 64px)`). Listas ficam em duas ou três colunas sob fios. Nas partes do produto, a tela do sistema sangra pela borda direita e inferior do painel.

Quebras observadas: 1340px (some o link "entrar" do topo do site), 1240px (some a ficha da fila), 1180px (a navegação do site vira menu), 1080px (a coluna das palavras passa a 52% e fica uma ficha só), 860px (tudo em uma coluna), 520px (ajustes de telefone). Abaixo de 860px a capa se lê de cima para baixo: palavras e ação, fotografia (dissolvida no topo), fichas pousadas sobre a beira de baixo da fotografia, trilho. Alvos de toque têm 44px no mínimo; os botões da capa ocupam a largura.

**A Regra da Mesa.** Uma ficha fica sobre a fotografia, na ponta da mesa: junto à borda direita do painel, no alto ou no pé. Nunca cobre um rosto nem o ato do exame, e nunca fica sobre as palavras. Quando a largura não dá para todas, as fichas menores saem e fica a que está em leitura.

## Elevation & Depth

Híbrido. Os painéis são planos: campo, água e papel se distinguem por cor (o papel leva um fio interno de 1px), sem sombra. A sombra é reservada ao que está pousado sobre outra coisa: fichas e telas. A profundidade tem sentido: a ficha que está sendo lida fica mais perto e maior, as outras mais longe e menores.

### Shadow Vocabulary
- **Ficha** (`--sombra-ficha: 0 2px 4px rgb(8 34 38 / .10), 0 18px 36px -14px rgb(8 34 38 / .38)`): a ficha comum e o menu aberto do site.
- **Perto** (`--sombra-perto: 0 3px 6px rgb(8 34 38 / .12), 0 30px 54px -18px rgb(8 34 38 / .52)`): o registro em leitura, o maior.
- **Longe** (`--sombra-longe: 0 1px 2px rgb(8 34 38 / .10), 0 8px 14px -8px rgb(8 34 38 / .30)`): a ficha do fundo.
- **Tela** (`--sombra-tela: 0 2px 4px rgb(8 34 38 / .07), 0 30px 60px -30px rgb(8 34 38 / .42)`): uma captura do sistema, com um contorno de 1px `rgb(14 37 41 / .08)`.
- **Botão no hover** (`0 10px 22px -12px rgb(8 34 38 / .7)`; no sinal, a mesma forma na cor do sinal): só como resposta ao ponteiro, com 1px de subida.

Todas as sombras são tingidas do petróleo (`rgb(8 34 38)`), nunca de preto puro, e sempre em duas camadas: uma de contato e uma de ambiente com espalhamento negativo.

### Named Rules
**A Regra do Que Está Pousado.** Sombra só no que está sobre outra coisa: ficha, tela, menu aberto, botão sob o ponteiro. Painel não tem sombra.

**A Regra das Três Distâncias.** Fichas juntas usam sombras diferentes, da perto à longe, e a mais perto é a maior. Duas fichas na mesma distância são uma pilha, não uma mesa.

## Shapes

Cantos largos e contínuos. O painel tem o raio das janelas da sala (`raio-painel`, de 20 a 32px); a ficha, 18px; a tela do sistema, 14px (30px quando é um celular, com moldura de 7px em `tinta`); tudo o que se aperta é pílula (`raio-btn`), assim como selos e links da navegação. Os segmentos de trilho são barras baixas de 4 a 6px de altura com 2 a 3px de raio. Uma janela dentro de um painel usa o raio do painel menos 8px.

As divisões são fios horizontais: 1px em `fio` entre itens e 1,5px em `tinta` abrindo uma lista. Não há borda lateral colorida. A fotografia é cortada pelo painel ou pela janela e, dentro de um campo, some no campo por uma máscara em degradê do lado das palavras; não leva filtro, tingimento nem duotone.

## Components

### Buttons
Pílulas firmes, de altura generosa, com uma resposta curta ao ponteiro.
- **Shape:** pílula (999px), altura mínima de 52px, 26px de respiro lateral; variante pequena de 42px e 20px (44px em telefone, no site).
- **Primary:** fundo `campo`, texto `no-campo`, rótulo 600 de 16px. É o botão do topo e das seções claras.
- **Sinal:** fundo `sinal`, texto `no-sinal`. A ação principal de um painel de campo, uma por painel, em geral com uma seta de 18px depois do texto.
- **Quieto:** transparente, com um contorno interno de 1,5px na cor do texto (`campo-linha` dentro de um campo). A segunda ação, ao lado do sinal.
- **Hover / Focus:** o fundo passa ao passo `-2`, o botão sobe 1px e ganha a sombra de hover, em 0,18s com `--saida` (`cubic-bezier(.16, 1, .3, 1)`); ao apertar, volta. Foco: contorno de 2px a 3px de distância, em `campo` no chão e em `sinal` (ou `no-campo`, no site) dentro de um campo.

### Painéis
- **Campo:** fundo `campo`, texto `no-campo`, `raio-painel`, sem sombra. Texto de apoio em `no-campo-2`.
- **Água:** fundo `agua`, mesma forma; a seção tingida clara.
- **Papel:** fundo `papel` com fio interno de 1px; a folha das perguntas e do endereço.
- **Internal Padding:** `dentro`.

### Fichas (componente assinatura)
Um registro do sistema como papel sobre a mesa: fundo `papel`, raio de 18px, texto de 14px, sombra conforme a distância. São fragmentos verdadeiros das telas (quem é o colaborador, o passo do exame, a conclusão do ASO, os vencimentos, a fila), nunca cartões de ícone com um título. Dado de exemplo diz que é exemplo, em letra pequena na própria ficha ou no pé do painel. Entram pousando uma vez (0,9s, 18px de subida com um leve desfoque) em atrasos de 0,25s, 0,5s e 0,7s.

### Selos
Pílulas pequenas de estado, 700 de 12,5px: `apto` sobre `apto-fundo` (padrão), `campo` sobre `agua`, e uma variante de atenção em âmbar claro. No site, o selo de campo vira papel com fio.

### Trilho de passos (componente assinatura)
Os passos de um caminho em ordem, cada um com uma barra baixa sobre o nome: `campo-linha` para o que vem, `no-campo` para o que já foi, `sinal` para o agora. Na página inicial são os cinco passos de um exame (Recepção, Triagem, Exames, Exame clínico, ASO): o trilho anda sozinho, a barra do passo aceso enche em 3,4s, a ficha em leitura acompanha, e qualquer passo pode ser apertado. No site é o caminho da empresa até contratar; na seção "Como contratar" as barras enchem uma vez, em sequência, quando o painel entra na tela. A versão miniatura (segmentos de 14 por 6px) vive dentro das fichas.

### Telas e fotografias
- **Tela:** captura real do sistema (`web/public/lp/`), mostrada inteira, com raio de 14px e a sombra de tela; a legenda fica acima ou abaixo dela, no chão, nunca sobre a imagem.
- **Fotografia:** sem tingimento, numa janela de `raio-painel` ou sob um painel de campo. As fotografias atuais são de banco de imagens, provisórias, com origem em `web/public/fotos/CREDITOS.md` e num `.json` ao lado de cada arquivo. No site da clínica, a capa sem foto própria usa a fotografia da sala de exame (`exame-pressao`, a médica medindo a pressão de uma trabalhadora), a mesma da página inicial. Uma fotografia de banco leva a etiqueta "Foto ilustrativa", pequena e sólida, no canto direito da faixa do trilho, e as fotos da própria clínica a substituem.

### Navigation
Barra clara sobre o chão: a marca à esquerda (a assinatura do Navid com 118px; no site, o retrato ou as iniciais da clínica e o nome em display 650 de 19px), links em pílula de 15px em `tinta-2` que ganham fundo `agua` no hover, e à direita um link de texto e o botão pequeno. No site a barra é fixa no topo com 76px e, abaixo de 1180px, vira um menu que abre como uma ficha.

### Listas em tipografia
Serviços, normas, equipe, perguntas e artigos são listas: o nome em display, grande, sobre o seu fio, com a descrição em `tinta-2` embaixo. A lista abre com um fio de 1,5px em `tinta`. As perguntas abrem e fecham com um sinal de mais num círculo de 32px em `agua`.

### As variantes do "Meu site"
Cada escolha do assistente é a mesma sala com outros valores, por atributos em `.site`.
- **Estilo** (`data-estilo`): Sóbrio (cantos de 6px, chão neutro, títulos 600), Acolhedor (cantos de 28 a 52px, chão quente tingido pela cor da clínica, fios todos de 1px), Moderno (cantos de 14px, chão branco, títulos 800 e maiores, fios de 3px na cor da clínica), Natural (terra e papel, chão `#F6F1E7`), Minimalista (cantos de 4px; nenhuma cor é dona de painel: o campo vira papel numa moldura fina, a fotografia é cortada reta e a cor da clínica fica só no que se aperta).
- **Letras** (`data-fonte-site`): troca só o display. Clássica (Newsreader, 500), Moderna (Inter Tight, 700), Arredondada (Nunito, 800). O texto continua em IBM Plex Sans.
- **Capa** (`data-capa`): a fotografia dissolvida no campo (padrão, com a lista no alto à direita e o fragmento do ASO no pé à direita); numa janela ao lado das palavras (só o fragmento do ASO, no pé da janela); de fundo, presa pelo topo, com uma faixa de pelo menos 22vw reservada aos rostos e o campo como folha sob ela segurando as palavras; ou só texto, sem fotografia.

## Do's and Don'ts

### Do:
- **Do** abrir cada página pública com um painel de campo que contenha uma fotografia real, as palavras na coluna da esquerda e pelo menos um registro do sistema pousado sobre a fotografia, junto à borda direita.
- **Do** usar os tokens de `.sala` pelo nome (`--campo`, `--sinal`, `--chao`, `--papel`, `--agua`, `--tinta`, `--fio`), para que a mesma peça funcione com as cores do Navid e com as de qualquer clínica.
- **Do** dar a ação principal de um painel de campo ao botão de sinal e a segunda ao botão quieto, lado a lado.
- **Do** mostrar o sistema por capturas reais e por fragmentos fiéis das telas, e dizer na própria peça quando o dado é de exemplo.
- **Do** registrar a origem de cada fotografia em `web/public/fotos/CREDITOS.md` e marcar com "Foto ilustrativa" a de banco de imagens no site da clínica.
- **Do** compor listas em tipografia sobre fios (1px em `fio`, 1,5px em `tinta` na abertura).
- **Do** respeitar `prefers-reduced-motion`: sem animação nem transição, a página mostra o estado final.
- **Do** passar toda cor nova de clínica por `tons()`, que garante os contrastes, em vez de escrever a cor direto no CSS.

### Don't:
- **Don't** usar grade de cartões com ícone para serviços ou recursos; a lista em tipografia é a forma deste mundo.
- **Don't** usar médico recortado sobre degradê, nem tingir, filtrar ou aplicar duotone numa fotografia.
- **Don't** pintar com o sinal nada que não se aperte ou que não seja o passo de agora.
- **Don't** levar o âmbar do Navid ao site de uma clínica, fora do capacete da marca do Navid.
- **Don't** pôr sombra em painel, nem usar sombra de preto puro: as sombras são de `rgb(8 34 38)`.
- **Don't** pousar uma ficha sobre um rosto, sobre o ato do exame ou sobre as palavras da capa, nem pôr legenda de tela sobre uma fotografia.
- **Don't** usar aqui classes ou tokens de `web/src/styles.css`, nem levar classes `.sala` para dentro do sistema: são dois mundos vizinhos.
- **Don't** redesenhar a marca do capacete nem trocar a cor do capacete na marca do Navid.
