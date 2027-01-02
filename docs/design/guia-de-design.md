# Guia de design

Regras da interface nova da Pamis: Ant Design com paleta própria, AppShell que isola falhas,
responsivo de 400px a monitor largo, com modo escuro. O [protótipo](prototipo/index.html)
([versão publicada](https://claude.ai/artifact/Vvt5YdciJdFX6ut1sqfbAm)) mostra as regras juntas; o
[plano de refatoração](plano-de-refatoracao.md) diz em que ordem elas chegam ao código; a
[pesquisa](pesquisa/README.md) explica de onde cada uma veio.

Quando código e guia discordarem, o guia vence. Para mudar uma regra, mude o guia primeiro (a skill
`design-pamis` descreve o passo a passo).

## 1. Direção: bancada

A Pamis é uma bancada de trabalho: fica aberta o dia todo, guarda o que a cabeça não precisa
guardar e mostra o que está rodando agora. Daí três escolhas:

- **Calma por padrão.** Superfícies neutras com um leve tom violeta. A cor aparece só onde existe
  estado: ação primária, o que está executando, erro e prazo vencido.
- **Precisão no que é medido.** Tempo é o dado mais lido do app. Tempo, ids e contadores usam fonte
  mono com algarismos tabulares, sempre alinhados.
- **Ofício, não enfeite.** O roxo da marca (`#705EFF`, logo em Denk One) é a assinatura. Ele aparece
  no logo e na ação, nunca como fundo decorativo, gradiente ou faixa.

### 1.1 Marca: Pamis

O nome visível do app é **Pamis**, sigla de *Personal Action & Mind Inbox System*. Ele substitui
CrafyTask (que já tinha substituído TickTask) em tudo o que o usuário vê; os identificadores de
código que ficam por compatibilidade estão em "Marca: Pamis" no `CLAUDE.md`. Recurso novo já nasce
dizendo Pamis.

- **Logo:** a palavra "Pamis" em Denk One, na cor `brand` (`.ct-logo` no protótipo, `font-brand`
  no app). Recolhida, a sidebar mostra só "P". A logo não ganha ícone, selo nem gradiente.
- **Nome por extenso:** "Personal Action & Mind Inbox System" aparece onde há espaço para uma
  linha secundária: Configurações → Sobre, o aviso de migração, a vitrine e o `title` da logo na
  sidebar. Nunca ao lado da logo na sidebar nem no header.
- **Fora da janela:** título da janela, menu da bandeja ("Abrir Pamis"), remetente das
  notificações, atalho no menu de aplicativos e início automático dizem Pamis, com o texto do
  sistema (a Denk One fica dentro do app). Protótipo: `#janelas`, card "Bandeja e notificações".
- **Gênero:** "a Pamis" ("salve na Pamis", "Iniciar a Pamis com o sistema", "Abrir a tarefa na
  Pamis"). Onde o artigo atrapalha, a frase vai sem ele ("Abrir Pamis").
- **Nomes antigos:** "CrafyTask" e "TickTask" não aparecem na interface. As exceções são o título
  do aviso de migração ("CrafyTask agora é Pamis") e o nome técnico `crafytask` (ou `ticktask`) do
  registro antigo no Claude Code, mostrado em mono só enquanto a migração do MCP está pendente.
- **Integrações:** o servidor MCP se chama `pamis`; a agenda do Google e a raiz dos cadernos no
  Notion passam a se chamar Pamis, sem trocar os ids.

**Aviso de migração** (protótipo: abre sozinho na primeira visita; reabre pelo link "aviso da
marca" no rodapé e por Configurações → Sobre → "O que mudou com o nome novo"). É um `Modal` de
520px que aparece **uma vez**, na primeira abertura depois do upgrade, e fecha por "Entendi"
(primário), `Esc` ou o X. É modal porque o nome do app mudou: a pessoa precisa entender isso antes
de usar a tela, e o aviso traz uma ação. Uma `notification` não cabe a lista nem a ação, e um
`Alert` dentro de uma tela ficaria preso a ela. Conteúdo: a logo como título, o nome por extenso, o
título "CrafyTask agora é Pamis", uma frase ("Só o nome mudou…") e quatro linhas com ícone
lucide em `textTertiary`, título e descrição:

| Linha          | Ícone          | Diz                                                                                       |
| -------------- | -------------- | ----------------------------------------------------------------------------------------- |
| Nome novo      | `Type`         | janela, bandeja, notificações e atalho do menu dizem Pamis                                |
| Servidor MCP   | `Plug`         | o servidor agora é `pamis`; outros clientes trocam o nome à mão; estado da migração abaixo |
| Google e Notion| `CalendarDays` | agenda e página dos cadernos renomeadas, sem perder eventos nem páginas                   |
| Seus dados     | `Database`     | tudo continua na mesma pasta; nada a fazer                                                |

Na linha do MCP: com o registro antigo, o botão "Migrar para pamis" (padrão, pequeno, com
`loading`); migrado, uma `Tag` neutra com o ponto `success` "Claude Code já usa pamis"; com falha,
o texto em `error` (`role="alert"`) com o link "Ver em Servidor MCP". O texto quebra linha dentro
do modal (`overflow-wrap: anywhere`), nunca vaza.

## 2. Princípios

Cada princípio vem de uma conclusão da pesquisa ([lista completa](pesquisa/README.md#conclusoes-principais)).

| Princípio                             | O que muda na tela                                                                                                   | Base                              |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Manter o sistema tem que custar pouco | Captura de uma linha em qualquer tela, edição inline, nenhum campo obrigatório além do nome                          | Bellotti 2004; Kamsin 2012        |
| Planejar libera a mente               | Processar o inbox pede próxima ação, contexto e quando em poucos cliques; o plano do dia tem lugar fixo na navegação | Masicampo e Baumeister 2011       |
| O app é memória externa               | Inbox, executando e aguardando sempre visíveis (contadores na navegação e nas abas)                                  | Heylighen e Vidal 2008            |
| Retomar precisa de pista              | Timers rodando no header em toda tela; a task mostra a última nota, a sessão e o terminal                            | Iqbal e Horvitz 2007              |
| Notificação custa atenção             | `message` só como retorno da ação de quem clicou; sync e integrações ficam na barra de status, sem interromper     | Stothart 2015; Mark 2008          |
| Cor guia, cor sozinha exclui          | Status sempre com ícone e texto; vermelho só para erro, prazo vencido e urgente (exceção: diff da aba Git, §3.3)       | Wolfe e Horowitz 2004; WCAG 1.4.1 |
| Teclado primeiro                      | `Ctrl+K` em todo lugar, captura global, atalhos visíveis nos tooltips                                                | Linear, Things, Akiflow           |

## 3. Cor

### 3.1 Base

Neutros com croma baixo puxado para o violeta (matiz ≈ 282 em OKLCH), nunca cinza puro. Valores
calculados e conferidos: todo texto passa WCAG AA (4,5:1) sobre a superfície onde aparece.

| Token            | Claro     | Escuro    | Uso                                   | Token antd                                   |
| ---------------- | --------- | --------- | ------------------------------------- | -------------------------------------------- |
| `bg`             | `#F6F5FA` | `#111018` | fundo do layout                       | `colorBgLayout`                              |
| `surface`        | `#FFFFFF` | `#1A1923` | cards, tabela, header                 | `colorBgContainer`                           |
| `elevated`       | `#FFFFFF` | `#22202E` | popover, modal, dropdown              | `colorBgElevated`                            |
| `sider`          | `#FBFAFE` | `#15141D` | navegação lateral                     | `Layout.siderBg`                             |
| `border`         | `#E4E2EE` | `#2E2B3C` | divisórias, borda de card             | `colorBorderSecondary`                       |
| `borderStrong`   | `#8A8796` | `#706C85` | borda de controle                     | `colorBorder`                                |
| `text`           | `#1B1A27` | `#ECEAF6` | texto principal                       | `colorText`                                  |
| `text2`          | `#5B5970` | `#A9A6BE` | texto secundário                      | `colorTextSecondary`                         |
| `text3`          | `#6B6980` | `#8C89A1` | metadado, rótulo de seção             | `colorTextTertiary`, `colorTextQuaternary`   |
| `primary`        | `#5B47EB` | `#8F82FF` | ação primária, link, seleção          | `colorPrimary`, `colorLink`                  |
| `primarySoft`    | `#EFEDFF` | `#221E3D` | item selecionado                      | `Menu.itemSelectedBg`, `Table.rowSelectedBg` |
| `onPrimary`      | `#FFFFFF` | `#111018` | texto sobre `primary` (botão)         | `colorTextLightSolid`                        |
| `brand`          | `#705EFF` | `#8F82FF` | logo                                  | —                                            |
| `hover`          | `#F0EFF6` | `#25232F` | item de menu sob o ponteiro           | `Menu.itemHoverBg`                           |
| `rowHover`       | `#F7F6FC` | `#201E2B` | linha de tabela sob o ponteiro        | `Table.rowHoverBg`                           |
| `track`          | `#ECEBF3` | `#15141D` | trilho do `Segmented`                 | `Segmented.trackBg`                          |
| `calBlock`       | `#EFEDFF` | `#252047` | fundo do bloco de tempo no calendário | `semantic.ts`                                |
| `calBlockBorder` | `#C9C1FF` | `#3E3770` | borda do bloco de tempo no calendário | `semantic.ts`                                |

`#705EFF` com texto branco dá 4,44:1 e não passa AA; por isso o botão usa `#5B47EB` (5,92:1) e o
`#705EFF` fica no logo, que é texto grande ([cálculo](pesquisa/03-cor-acessibilidade-e-modo-escuro.md)).
No escuro, branco sobre `#8F82FF` dá 3,09:1; por isso o texto do botão primário usa o `bg` escuro
(6,12:1).

`borderStrong` passa 3:1 (WCAG 1.4.11, borda que identifica o controle) sobre `bg`, `surface`,
`sider` e as cores de hover nos dois temas; `text3` passa 4,5:1 também sobre o hover e as linhas
de time leak do escuro. O teste `theme/contrast.test.ts` confere cada par.

Feedback do sistema: sucesso `#0B7A50` / `#4CD69A`, aviso `#A15C00` / `#F0B44C`, erro `#C02331` /
`#FF7A82`, informação `#2A62D6` / `#7AA5FF` (`colorSuccess`, `colorWarning`, `colorError`,
`colorInfo`).

O ponto pulsante de executando (chip, pílula de timers, bloco do calendário, modo foco) usa
`success`: `#0B7A50` no claro, `#4CD69A` no escuro. O anel do pulso é a mesma cor com transparência
(`color-mix`), nunca outro verde. O ponto de integração em dia na barra de status também usa
`success`.

### 3.2 Domínio GTD

Um módulo só (`src/renderer/src/theme/semantic.ts`) define estas cores. Cada par é texto sobre
fundo do chip; todos passam 4,5:1 nos dois temas.

**Status da task** — o croma diz o quanto é acionável agora: forte para próximas e executando,
médio para aguardando, baixo para inbox, someday e finalizada.

| Status     | Ícone (lucide)                | Claro texto / fundo   | Escuro texto / fundo  |
| ---------- | ----------------------------- | --------------------- | --------------------- |
| Inbox      | `Inbox`                       | `#5D6B82` / `#EEF1F6` | `#9AA8C0` / `#232A36` |
| Aguardando | `Hourglass`                   | `#A15C00` / `#FFF4E0` | `#F0B44C` / `#33280F` |
| Próximas   | `CircleArrowRight`            | `#2A62D6` / `#EAF0FF` | `#7AA5FF` / `#1C2744` |
| Executando | `CirclePlay` + ponto pulsando | `#0B7A50` / `#E3F6EC` | `#4CD69A` / `#123326` |
| Finalizada | `CircleCheck` + nome riscado  | `#526B5E` / `#EDF2EF` | `#93AE9F` / `#1F2A25` |
| Someday    | `Lightbulb`                   | `#0F6E7A` / `#E2F4F6` | `#5CC8D4` / `#12302F` |

**Categoria** — `normal` não tem cor (é o caso comum e não deve gritar).

| Categoria  | Ícone   | Claro                       | Escuro                |
| ---------- | ------- | --------------------------- | --------------------- |
| Urgente    | `Flame` | `#C02331` / `#FDECEE`       | `#FF7A82` / `#3A1A1E` |
| Prioridade | `Flag`  | `#A84803` / `#FFF0E5`       | `#FF9A55` / `#3A2414` |
| Normal     | —       | texto secundário, sem fundo | idem                  |
| Time leak  | `Clock` | `#94600E` / `#FFF6DD`       | `#F2C062` / `#352A10` |

Time leak é âmbar em todo lugar. O roxo que ele usa hoje no acento da task e no dashboard sai
(inconsistência A1).

**Escala de time leak** — a única semântica que pinta o fundo da linha ou do card inteiro. Vale
para tarefa da categoria time leak e sobe com o tempo acumulado nela: 30 min ou mais pinta o nível
1 (âmbar), 1 h ou mais o nível 2 (laranja), 2 h ou mais o nível 3 (vermelho). Cores: `#FFF6DD` →
`#FFF0E5` → `#FDECEE` no claro, `#2A2412` → `#2E2016` → `#301A1E` no escuro. O texto continua
`text`. Os três limiares são preferência (Configurações → Fluxo de trabalho, `timeLeakLevels` em
`shared/workflowPrefs.ts`); `timeLeakLevel` (`theme/semantic.ts`) diz o nível com os limiares de
`useTimeLeakThresholds()`. O aviso do sistema começa no nível laranja e repete no intervalo escolhido.

**Energia** — não usa cor: um medidor de três barras na cor primária (cheias = nível), com tooltip
"Energia alta/média/baixa". O emoji atual sai.

**Projetos, contextos, tags, cadernos e seções** — cor escolhida pelo usuário numa paleta fixa de dez, `USER_COLORS`
em `semantic.ts`: `#E5484D #A84803 #A15C00 #0B7A50 #0F6E7A #2A62D6 #5B47EB #7647B0 #B8327A #5D6B82`.
Os seletores oferecem só essas dez. Uma cor já gravada fora delas continua valendo e
aparece como está. A cor aparece como ponto de 8px ao lado do nome, nunca como fundo de texto. A
exceção é o emoji do contexto: fica num quadrado com a cor do contexto a ~14% de opacidade (sufixo
hex `24`, como em `#2A62D624`).

**Status do projeto** — `ProjectStatusChip` reaproveita as cores dos status de task, com ícone
próprio:

| Status do projeto | Ícone (lucide) | Cores de   |
| ----------------- | -------------- | ---------- |
| Ativo             | `FolderOpen`   | Próximas   |
| Someday           | `Lightbulb`    | Someday    |
| Concluído         | `CircleCheck`  | Finalizada |
| Arquivado         | `Archive`      | Inbox      |

**Sem próxima ação** — o chip e o aviso em texto usam as cores de Aguardando (tom de aviso), com
`TriangleAlert`, em todo lugar: lista e detalhe do projeto, Horizontes e Revisão semanal. Nunca o
âmbar do time leak, que é categoria.

**Gráficos** — a cor segue o trabalho do dado:

| Uso                                     | Claro                                                                          | Escuro                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Série única e destaque                  | `#5B47EB`                                                                      | `#8F82FF`                                                                      |
| Série recuada (contexto do destaque)    | `#8F8BA6`                                                                      | `#6C6884`                                                                      |
| Sequencial (heatmap, vazio → mais)      | `#ECEBF3 #A99DFF #8F80FA #7462F2 #5B47EB #4532C4`                              | `#24222F #4A3F94 #5F50B8 #7766DA #9185FF #B7AEFF`                              |
| Categórica (só quando a série é o tema) | `#5B47EB #EB6834 #1BAF7A #EDA100 #E87BA4 #008300 #2A78D6 #E34948`, nessa ordem | `#8577F5 #D95926 #199E70 #C98500 #D55181 #0CA30C #3987E5 #E66767`, nessa ordem |

As quatro passaram no validador da skill `dataviz` (`validate_palette.js`): faixa de luminosidade,
croma, separação para daltonismo (ΔE ≥ 8 entre vizinhas), visão normal (ΔE ≥ 15) e contraste
sobre `surface`. A paleta categórica anterior (`#2A62D6 #0F6E7A…`) reprovou: laranja e âmbar
vizinhos com ΔE 4,7 e cinza sem croma. No claro, verde-água, amarelo e rosa ficam abaixo de 3:1,
então gráfico categórico sempre tem legenda com nome e a visão de tabela. A ordem é fixa: uma
série nova pega o próximo slot, nunca uma cor gerada; acima de oito, o resto vira "Outros". Fora
dos gráficos, o único uso é o tipo de nó no minimapa do editor de workflow (slots 1–6, com
contorno e legenda; ver §8 "Workflows e Times").

Status, categoria e energia **não** viram cor de série: as cores de status reprovaram como paleta
categórica (inbox e próximas com ΔE 14,8). Nesses gráficos a barra é da cor única e a identidade
vem do chip com ícone e texto ao lado.

**Horizontes H0–H5** — uma escala violeta única, do mais claro (H0, ações) ao mais escuro (H5,
propósito), usada só no chip `H0`…`H5` (fundo / texto): claro `#F1EFFF/#4B3BC9`, `#E4E0FF/#4433B8`,
`#D5CFFF/#3B2BA6`, `#C3BAFF/#2E218C`, `#AFA3FA/#24196F`, `#9D8FF5/#170F4D`; escuro
`#1E1B33/#B9B0FF`, `#262143/#C3BBFF`, `#2F2854/#CEC7FF`, `#3A3168/#D9D3FF`, `#463B80/#E6E2FF`,
`#5B4CA8/#FFFFFF`. Mora em `semantic.ts` com as outras cores de domínio.

### 3.3 Regras

- Sem paleta padrão do antd: `colorPrimary` sempre definido pelos tokens.
- Cor em componente vem de `theme.useToken()`, das variáveis CSS do antd ou de `semantic.ts`. Hex
  solto e classe de cor do Tailwind são proibidos (`F9.1`, `F9.5` do checklist).
- Paleta nova se monta em OKLCH e passa 4,5:1 (texto) e 3:1 (ícone, borda de controle) nos dois
  temas antes de entrar.
- **Diff da aba Git** (exceção ao vermelho só para erro, prazo vencido e urgente, §14): linha adicionada com fundo
  `color-mix(in srgb, success 10%, surface)` e removida com `color-mix(in srgb, error 10%,
  surface)`; o sinal (`+`/`−`) e a contagem da linha do arquivo (`+N`/`−N`) usam `success` e
  `error`. Conferido: texto `text` passa de 12:1, número da linha em `text2` passa de 5,7:1 e o
  sinal passa de 4,6:1 sobre esses fundos nos dois temas; `+N`/`−N` passam de 4,6:1 sobre `surface`,
  `bg` e `primarySoft`. O número da linha usa `text2`, não `text3` (que cai para 4,3:1 no fundo do
  diff escuro). A cor sempre vem com o sinal, nunca sozinha. As duas cores de fundo moram em
  `semantic.ts` e entram no teste de contraste (`theme/contrast.test.ts`) com esses pares.

## 4. Tipografia

| Papel                  | Fonte                           | Tamanho / peso                                                             | Onde                                                          |
| ---------------------- | ------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Marca                  | Denk One                        | 22px (header), 28px (vitrine)                                              | só o logo                                                     |
| Título de tela         | Geist                           | 15 / 600 no Header; 20–24 / 600 só em cabeçalho próprio (detalhe, revisão) | o Header do shell mostra o nome da tela                       |
| Título de seção        | Geist                           | 15 / 600; 14 no card pequeno (`Card.headerFontSize`, `headerFontSizeSM`)   | card, painel                                                  |
| Interface              | Geist                           | 14 / 400–500                                                               | texto, tabela, controles                                      |
| Metadado               | Geist                           | 12 / 400                                                                   | ids, datas, legendas; nunca abaixo de 12, exceto eixos de gráfico (11) e dias da Constância (10) |
| Rótulo de seção        | Geist                           | 11 / 600, maiúsculas, `letter-spacing: .08em`                              | "ORGANIZAÇÃO", "AGENDA"                                       |
| Números                | Geist Mono, `tabular-nums`      | 12–14 em listas; 24–30 no cronômetro da task; 40 na vitrine                | tempo, ids, contadores, prazos                                |
| Número de painel       | Geist, algarismos proporcionais | 48 / 600 (herói, um por tela); 26 / 600 (`Statistic.contentFontSize`)      | totais do dashboard, que não se alinham em coluna             |
| Valor de saúde         | Geist                           | 20 / 600                                                                   | valor do `HealthCard` (dashboard e revisão)                   |
| Número de card pequeno | Geist Mono, `tabular-nums`      | 20 (`Statistic` com `styles.content`)                                          | card Progresso do projeto (abertas, bloqueadas, tempo, prazo) |

Geist e Geist Mono entram por `@fontsource-variable/*` (o app é offline e a CSP bloqueia fonte
remota). Isso também corrige `--font-sans`/`--font-mono`, que hoje apontam para variáveis que não
existem. Token antd: `fontFamily` (Geist) e `fontFamilyCode` (Geist Mono), `fontSize: 14`.

Exceção ao `@fontsource`: a Symbols Nerd Font (`assets/fonts/`, `@font-face` em `main.css`), usada só
no terminal (`FONT_FAMILY_TERMINAL`), para os ícones que prompt, nvim e outros programas imprimem.
A MesloLGS NF vem depois dela como reserva, se estiver instalada na máquina.
Ícone da interface continua sendo lucide (§6).

A "vitrine" é a tela Identidade visual do protótipo (`IdentityPage`), que mostra tokens, chips e
tipografia juntos. Ela existe só no protótipo: nenhuma fase a constrói no app.

## 5. Forma, espaço e densidade

- **Raio:** 4 (`borderRadiusXS`, tag), 6 (`borderRadiusSM`, chip e controle pequeno), 8
  (`borderRadius`, controle e card), 12 (`borderRadiusLG`, modal, coluna do Kanban, barra
  flutuante). `999px` só para pílula de timer e ponto. Nada de outros valores, exceto 1–3px em micro-elementos
  (barras do medidor de energia, células de heatmap).
- **Cabeçalho de card:** altura mínima de 48px no `size="small"` (56px no normal), 16px de
  padding lateral (20px no normal), corpo com o mesmo padding. Título com subtítulo (duas linhas)
  ganha 12px de padding vertical via `styles.header`, nunca encostando nas bordas; entre o
  marcador (chip, ícone) e o título, 12–14px. Tokens: `Card.headerHeightSM`, `headerPaddingSM`,
  `bodyPaddingSM` (e as versões normais).
- **Sombra:** um token só, `boxShadowSecondary`: `0 8px 24px rgba(17,16,24,.10)` no claro,
  `0 8px 24px rgba(0,0,0,.45)` no escuro. Vale para tudo que flutua: popover, modal, barra de ações
  em massa e o bloco do calendário enquanto é arrastado. Card na página tem borda, sem sombra.
- **Contêiner de página:** `PageContainer` (em `components/shell/`) dá à página padding de 20px 24px
  32px (12px 12px 24px abaixo de `md`) e largura máxima de 1480px, centralizada. Calendário,
  Cadernos, modo foco e terminal usam a variante de largura total. No protótipo são as classes
  `.ct-page` e `.ct-page-narrow`. Cadernos usa ainda a **altura total**: as colunas rolam por
  dentro e a página não, com padding de 16px 24px (12px abaixo de `md`), classe `.ct-nb` no
  protótipo.
- **Espaço:** múltiplos de 4. 16px entre cards, 8px entre controles de uma barra.
- **Densidade:** padrão "confortável" (`controlHeight` 32, linhas de tabela com 10px). "Compacta"
  liga o `compactAlgorithm`, passa `componentSize="small"` ao `ConfigProvider` e usa linhas de 6px;
  `controlHeightSM` fica em 24px. Alvo de clique nunca menor que 24px (WCAG 2.5.8).
- **Abas:** espaço mínimo de 24px entre o fim de um rótulo e o início do próximo (16px na densidade
  compacta), em todos os tamanhos. No tema: `Tabs.horizontalItemGutter` 24 (16 compacto) e padding
  lateral de 4px em `horizontalItemPadding`, `horizontalItemPaddingSM` e `horizontalItemPaddingLG`;
  nunca deixar o `size="small"` com o padding padrão (`8px 0`), que cola os rótulos. Rótulo com
  ícone e contador conta como um só bloco.
- **Metadado em texto, não em badge.** Uma linha de tabela tem no máximo dois chips (status e
  categoria); projeto é ponto + nome, contexto é tag sem borda.

## 6. Ícones

Lucide continua sendo o único conjunto de ícones do produto, em 16px (18px no Sider recolhido),
`strokeWidth` 1.75. Componentes do antd aceitam qualquer `ReactNode` como ícone. Os ícones internos
do antd (setas de select, fechar de modal) continuam os dele. O protótipo usa `@ant-design/icons`
só porque roda de CDN; os nomes lucide de cada lugar estão nas tabelas acima e nestas:

| Lugar                 | Item → ícone (lucide)                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detalhe da task       | Finalizar `Check` · terminal `SquareTerminal` · campos do Jira `SlidersHorizontal` · painel `PanelRightOpen`/`PanelRightClose` · mais `Ellipsis` · zerar tempo `RotateCcw` · desarquivar `ArchiveRestore` · modo foco `Expand`/`Shrink` · Notas `FileText` · Desenho `PenTool` · Histórico `History` · Arquivos `FolderTree` · Git `GitBranch` · Google Drive: enviar `CloudUpload`, vinculado `CloudCheck`, falha `CloudAlert`, abrir `ExternalLink`, parar de atualizar `CloudOff` · bloqueada `Lock` · pílulas: aguardando `Hourglass`, projeto vazio `Folder`, contextos vazios `MapPin`, prazo `Flag`, programado `CalendarClock`, recorrência `Repeat`, tags `Tags`, link `Link` (abrir no navegador `ExternalLink`), + Propriedade `Plus` · editar sessão `Pencil`, excluir sessão `Trash2` · seções do inspetor: sessões `History`, ajustes `PencilLine`, Jira `Plug`, Google Calendar `Calendar`, Ambiente `SquareTerminal`, Subtarefas `ListChecks`, Tarefa pai `CornerLeftUp`, Depende de `Lock`, Issues filhas `ListTree` |
| Ferramentas           | título `Puzzle` · skill `Puzzle` · agente `Bot` · plugin `Unplug` · servidor MCP `Network` · comando `SquareTerminal` · mod `Shapes` · prioridade alta `ArrowUp`, média `ArrowRight`, baixa `ArrowDown` · travada `Lock` · não instalada `TriangleAlert` · herdar `Undo2` |
| Abas do inspetor      | Tempo `Timer` · Detalhes `FileText` · Relações `Network`                                                                                                                                                                                       |
| `HealthCard`          | em dia `CircleCheck` · Inbox `Inbox` · sem próxima ação `CircleArrowRight` · projetos parados `CirclePause` · aguardando `Hourglass` · próximas paradas `Clock` · prazos vencidos `CalendarX` · revisão `ClipboardCheck` · someday `Lightbulb` |
| Janelas auxiliares    | Captura `Inbox` · Fechar `X` · Capturado `CircleCheck` · Rascunho `PencilLine` · Pausar `Pause` · Abrir Pamis `Maximize2` |
| Configurações         | Geral `Settings` · Aparência `Palette` · Fluxo de trabalho `Workflow` · Feed `Bell` · Terminal `SquareTerminal` · Arquivos `FolderTree` · Backup `DatabaseBackup` · Notion `BookOpen` · Google `Cloud` (conectar `LogIn`, permitida `Check`, desconectar `LogOut`, ressincronizar `RefreshCw`, salvar credenciais `Save`, abrir a pasta do Drive `ExternalLink`) · Jira `Plug` · Servidor MCP `Cable` (Pedir aprovação `ShieldCheck`, Automático `Zap`, aviso das travas `Lock`) · Ditado (Handy) `Mic` (instalar e atualizar `Download`, procurar atualização `RefreshCw`, abrir o Handy `ExternalLink`) · Sobre `Info` |
| Passos da revisão     | `collect` `Download` · `inbox` `Inbox` · `mind` `Brain` · `next` `CircleArrowRight` · `past` `History` · `upcoming` `CalendarDays` · `waiting` `Hourglass` · `projects` `FolderKanban` · `someday` `Lightbulb` · `creative` `Rocket`           |
| Menu da tarefa e ações em massa | Abrir `FileText` · timer `Play`/`Pause` · hoje `CalendarDays` · marcar como `CircleCheck` · categoria `Flag` · projeto `Folder` · marco `Milestone` (só na lista do projeto) · contextos `MapPin` · copiar `Copy` · Jira `Plug` · abrir no Jira `ExternalLink` · campos do Jira `SlidersHorizontal` · arquivar `Archive` · excluir `Trash2` |
| Projetos              | abas pelo status (`LayoutGrid` em Todos, `FolderOpen` ativo, `Lightbulb` someday, `CircleCheck` concluído, `Archive` arquivado) · busca `Search` · Cards `LayoutGrid` · Tabela `Table2` · novo `Plus` · mais `Ellipsis` · resultado desejado `Target` · próxima ação `CircleArrowRight` · sem próxima ação `TriangleAlert` · área `TrendingUp` · meta `Trophy` · prazo `CalendarDays` · sequência `ListOrdered` (arrastar `GripVertical`, subir `ChevronUp`, descer `ChevronDown`, tirar `X`, adicionar `Plus`, abrir os passos `ChevronRight`/`ChevronDown`) · marcos `Milestone` (Início `Rocket`, Desenvolvimento `Milestone`, Fim `FlagTriangleRight`, concluir `Check`, concluído `CircleCheck`, reabrir `Undo2`) · abrir `FolderOpen` · marcar como `CircleCheck` · copiar `Copy` · excluir `Trash2` · terminal `SquareTerminal` |
| Horizontes            | chips `H0`…`H5` (texto, sem ícone) · Adicionar `Plus` · timer `Play`/`Pause` · mais `Ellipsis` · filtrar `Filter` · ver projetos `Folder` · editar `Pencil` · mover `ArrowLeftRight` · concluir `Check`/`CircleCheck` · concluídas `CircleCheck` · reabrir `Undo2` · excluir `Trash2` · projetos da meta `Folder` |
| Contextos e tags      | abas `MapPin`/`Tags` · busca `Search` · Cards `LayoutGrid` · Tabela `Table2` · novo `Plus` · mais `Ellipsis` · Ver tarefas `ListTodo` · editar `Pencil` · mesclar `Merge` · excluir `Trash2` |
| Arquivo               | busca `Search` · abrir `FileText` · desarquivar `ArchiveRestore` · excluir de vez `Trash2` · limpar o arquivo `Eraser` · mais `Ellipsis` · grupo por mês `CalendarDays` · grupo sem projeto `Folder` |
| Legenda do calendário | urgente `Flame` · prioridade `Flag` · time leak `Clock` · no Google `CalendarSync`                                                                                                                                                             |
| Cadernos              | caderno `BookOpen` · busca `Search` · novo `Plus` · mais `Ellipsis` · sincronizar `RefreshCw` · exportar `Download` · enviar ao Google Drive `CloudUpload` · editar `Pencil` · mover `ArrowUp`/`ArrowDown` (abas: `ArrowLeft`/`ArrowRight`) · mover para a seção `ArrowLeftRight` · nova subpágina `FilePlus2` · promover `IndentDecrease` · tornar subpágina `IndentIncrease` · excluir `Trash2` · Páginas (abaixo de `md`) `ListTree` · Notas `FileText` · Desenho `PenTool` · modo foco `Expand`/`Shrink` |
| Dashboard             | Agora `Gauge` · tarefas abertas `ListTodo` · No período `CalendarRange` · Exportar PDF `FileDown` · alternar gráfico e tabela `ChartColumn`/`Table2` · Tempo focado `Timer` · concluídas `CircleCheck` · sessões `Zap` · média por sessão `History` · para onde foi o tempo `FolderOpen` (área `TrendingUp`) · tarefas com mais tempo `ListOrdered` · categoria `Flag` · energia `Zap` · quando você foca `Clock` · constância `CalendarDays` · diferença `ArrowUp`/`ArrowDown`/`Minus` |
| Aparência             | Seguir o sistema `Monitor` · Claro `Sun` · Escuro `Moon` · densidade `Rows4` (ir para compacta) / `Rows3` (ir para confortável) |
| Nova tarefa           | Inbox `Inbox` · Limite de tempo `Timer` · Propriedade `Plus` · Link externo `Link` · as demais pílulas usam os ícones do detalhe |
| Workflows e Times     | o mapa completo (lugar, item, ícone) está no protótipo `#wf-icones`. Nós: Início `Rocket` · Agente `Bot` · Membro `UserRound` · Instrução `MessageSquareText` · Comando `SquareTerminal` (variável da saída `Braces`) · Condição `Split` (Sim `Check`, Não `X`, por IA `Sparkles`, regra `ListFilter`) · Pergunta `MessageCircleQuestion` (confirmar ou negar `SquareCheck`, texto `TextCursorInput`, prazo `Bell`, aviso do painel `BellRing`) · Fim `FlagTriangleRight` · laço `Repeat` · esforço, turnos e formato `Gauge` · sugestão de modelo `WandSparkles` · material longo `FileText`. Opções: passo enxuto `Feather` · sessão nova com resumo `ScrollText` · agentes de apoio da Pamis `BotMessageSquare` · ferramentas prontas `Wrench` · saída curta `AlignLeft` · workflow compartilhado `Share2`. Execução: tokens `Hash` · Retomar passo `Play` · parou no limite de turnos `Gauge` · Aguardando você `MessageCircleQuestion` · pedido de permissão `ShieldQuestion` · Abrir no Feed `Bell`. Central: Workflows `Waypoints` · Agentes `Bot` · Skills `Puzzle` · Execuções `History` · Claude Code só leitura `Lock`. Times: líder `Crown` · Organograma `Network` · Entrada `ArrowDownToLine` · Fila `ListOrdered` · Configuração `Settings2` · Tarefas `ListTodo` · delega `Forward` · não delega `CircleSlash` · agente de apoio `BotMessageSquare` (recusado `BotOff`) · Modo iterativo `MessageCircleQuestion`. Tarefa: Rodar workflow `Play` · Enviar ao time `SendHorizontal` · selo do time `UsersRound`. Pacotes: Exportar… e Salvar arquivo… `Download` · Importar `Upload` · Escolher arquivo… `FolderOpen` · pede permissões `ShieldAlert` · nomes repetidos `Copy` · agenda desligada `CalendarClock` · aviso ao exportar `TriangleAlert`, ao importar `Info` |
| Arquivos e Git da task | Arquivos: novo arquivo `FilePlus` · nova pasta `FolderPlus` · atualizar `RefreshCw` · pasta `Folder`/`FolderOpen` · Markdown `FileText` · Mermaid `Workflow` · texto `FileCode` · binário `File` · mais `Ellipsis` · renomear `Pencil` · mostrar na pasta `FolderOpen` · excluir `Trash2` · salvar `Save` · voltar à lista `ArrowLeft` · diagrama `ArrowRight` entre colunas. Git: branch `GitBranch` · a enviar `ArrowUp` · a receber `ArrowDown` · Fetch `RefreshCw` · Pull `ArrowDown` · Push `ArrowUp` · Publish Branch `Upload` · Commit `Check` · Stage e Stage All `Plus` · Unstage e Unstage All `Minus` · Abrir terminal `SquareTerminal` · Escolher pasta `FolderOpen` · arquivo em conflito `TriangleAlert` (14px, `warning`) · aviso de lista cortada `TriangleAlert` · Tentar de novo `RotateCcw` |
| Terminal (cabeçalho)  | Ir para a task `ListTodo` · Ir para o projeto `FolderKanban` (os mesmos da sidebar) · Abrir o diretório de trabalho `FolderOpen` · Reiniciar `RotateCcw` (só o ícone abaixo de 576px) |
| Feed                  | sino `Bell` · origens: Workflow `Waypoints`, Time `UsersRound`, Prazo `CalendarClock`, Integrações `RefreshCw`, MCP `Cable`, Sistema `Monitor` · pergunta `MessageCircleQuestion` · permissão `ShieldQuestion` · estados: não lido `Mail`, lido `MailOpen`, respondida `CircleCheck`, expirada `Hourglass` · marcar como lido `MailOpen` / não lido `Mail` · marcar todas `CheckCheck` · apagar `Trash2` · configurar `Settings2` · Abrir o Feed `ArrowRight` · Confirmar `Check` · Negar `X` · Permitir `ShieldCheck` · Responder `Send` · grupo por dia `CalendarDays` · contexto `Link` |
| Menção `@`            | tarefa: ícone do status (`Inbox`, `Hourglass`, `CircleArrowRight`, `CirclePlay`, `CircleCheck`, `Lightbulb`) na cor dele · página de caderno `FileText` · projeto `Folder` na cor do projeto · contexto: o emoji · Mais N resultados `Ellipsis` |
| Calendário            | painel A agendar `PanelLeftOpen`/`PanelLeftClose` · gaveta `ListTodo` · alça `GripVertical` · reservar `Plus` · repetir `Copy` · abrir `FileText` · timer `Play` · excluir `Trash2` · tarefa com horário `Calendar` |

## 7. AppShell

```text
ConfigProvider (tema, cssVar) → App (message, modal, notification) → RegionBoundary raiz
└─ Layout
   ├─ Sider ............ RegionBoundary "navegação"
   │   logo · Fluxo · Organizar · Conhecimento · Automação · (rodapé) Feed, Terminais, Arquivo, Configurações, Recolher
   └─ Layout
      ├─ Header ........ RegionBoundary "barra superior"
      │   menu · título · captura · timers · Ctrl+K · aparência · sino do Feed · Nova tarefa
      ├─ Content ....... RegionBoundary por rota (reset ao trocar de rota ou de id)
      │   └─ ilhas com boundary próprio: Tiptap, Excalidraw, terminal, gráficos, canvas de workflow,
      │      execução e organograma
      └─ StatusBar ..... Notion · Google · Jira · MCP · execuções · dica da bandeja
```

- **Navegação** em todas as rotas. Substitui os doze botões do `TitleBar` (só na home) e os quatro
  botões "Voltar" (B1, B2, B4). Voltar fica só em telas de detalhe (task, projeto), como botão
  `text` com o nome do destino. A sidebar completa, de cima para baixo, é esta; nada fora dela:

  | Região       | Item                                | Ícone (lucide)                     | Ação                                                     | Indicador                                  |
  | ------------ | ----------------------------------- | ---------------------------------- | -------------------------------------------------------- | ------------------------------------------ |
  | Topo         | Logo "Pamis" (só "P" recolhida)     | —                                  | —                                                        | —                                          |
  | Fluxo        | Tarefas                             | `ListTodo`                         | rota `/` (e `/task/:id` fica marcada)                    | contador do Inbox                          |
  | Fluxo        | Hoje                                | `CalendarDays`                     | `/today`                                                 | contador do plano de hoje                  |
  | Fluxo        | Calendário                          | `Calendar`                         | `/calendar`                                              | —                                          |
  | Fluxo        | Revisão semanal                     | `ClipboardCheck`                   | `/review`                                                | ponto âmbar quando a revisão está atrasada |
  | Organizar    | Projetos                            | `FolderKanban`                     | `/projects` (e `/project/:id`)                           | contador de projetos ativos                |
  | Organizar    | Horizontes                          | `Mountain`                         | `/horizons`                                              | —                                          |
  | Organizar    | Contextos e tags                    | `Tags`                             | `/contexts` (abas Contextos e Tags; `/tags` redireciona) | —                                          |
  | Conhecimento | Cadernos                            | `NotebookTabs`                     | `/notebooks`                                             | —                                          |
  | Conhecimento | Memória                             | `Brain`                            | `/memory`                                                | sugestões para revisar                     |
  | Conhecimento | Grafo                               | `ChartNetwork`                     | `/graph`                                                 | —                                          |
  | Conhecimento | Dashboard                           | `BarChart3`                        | `/dashboard`                                             | —                                          |
  | Automação    | Times                               | `UsersRound`                       | `/teams` (e a tela do time)                              | tarefas do time andando ou esperando       |
  | Automação    | Workflows                           | `Waypoints`                        | `/workflows` (editor e execução também)                  | execuções pausadas ou aguardando sua resposta |
  | Automação    | Agentes e Skills                    | `Bot`                              | `/catalog` (`?tab=skills`; agente e skill também)        | —                                          |
  | Rodapé       | Feed                                | `Bell`                             | `/feed`                                                  | perguntas esperando sua resposta           |
  | Rodapé       | Terminais                           | `SquareTerminal`                   | abre/fecha o painel de terminal (`Ctrl+'`), não navega   | número de sessões abertas, neutro          |
  | Rodapé       | Arquivo                             | `Archive`                          | `/archived` (tabela de arquivadas no molde da de tarefas) | —                                          |
  | Rodapé       | Configurações                       | `Settings`                         | `/settings`                                              | —                                          |
  | Rodapé       | Recolher / Expandir menu            | `PanelLeftClose` / `PanelLeftOpen` | alterna 232px ⇄ 64px; some abaixo de `lg`                | —                                          |

  A sidebar fica aberta (232px) a partir de `lg` e recolhida (64px) abaixo de `lg`. Recolhida, cada
  item mostra só o ícone e o rótulo (com o indicador) em tooltip à direita. Abaixo de `md` a mesma
  lista abre num `Drawer` pelo botão de menu do header. O terminal sai do header (o
  botão laranja de hoje) e passa a viver só aqui e no atalho.

- **Header (52px)** em três zonas de grid
  (`minmax(0, 1fr) · 200–520px · minmax(max-content, 1fr)`: a direita nunca fica menor que os
  botões, a esquerda encolhe e o título corta com reticências numa janela estreita, e com folga
  os lados ficam iguais, o que centraliza a captura): à esquerda, botão de menu (só abaixo de `md`) e título da tela; **no
  centro, o campo "Capturar para o Inbox…"** (Enter grava, mesmo IPC da captura rápida); à direita,
  pílula com os timers rodando, busca `Ctrl+K`, menu de aparência, o sino do Feed e "Nova tarefa". "Nova tarefa"
  fica só com o ícone abaixo de `lg`; o texto "Ctrl K" dentro do botão Buscar aparece a partir de
  `xxl`. O centro dá à captura uma posição fixa, que não anda com o tamanho do título nem com
  quantos botões há à direita; posição estável vira memória espacial e a captura, que é a ação de
  menor esforço do GTD (Bellotti 2004), fica sempre no mesmo lugar e larga como alvo (Fitts). Abaixo
  de `sm` a captura sai do header e vai para a paleta de comandos.
- **Nova tarefa** (botão do header; abaixo de `lg`, só ícone com tooltip "Nova tarefa"): `Modal` de
  640px montado no shell, por cima da tela atual (não navega para Tarefas). No corpo, o nome num
  `Input` sem borda (18px, semibold, foco ao abrir) e a descrição num `TextArea` sem borda (opcional,
  cresce até 6 linhas); embaixo, as **mesmas pílulas do detalhe** — Categoria, Projeto (só ativos e
  someday), Contextos, Prazo e Energia sempre; Programado, Recorrência, Tags e Link externo por
  "+ Propriedade". Duas diferenças do detalhe: não há Aguardando (task nova vai para o Inbox) e há a
  pílula **Limite de tempo** (`HH:MM:SS`, `MM:SS` ou minutos, em mono), que no detalhe fica no
  inspetor Tempo. Sem contextos cadastrados, o popover de Contextos mostra `Empty` com link para
  Contextos e tags. Tags novas só são criadas ao criar a tarefa (nada fica órfão se cancelar).
  Rodapé: à esquerda, `Checkbox` "Criar outra em seguida" e o lembrete "Vai para o Inbox" (`Inbox`);
  à direita, as teclas `Ctrl` `Enter` em `Kbd` (a partir de `sm`), Cancelar e "Criar tarefa"
  (primário, tooltip "Ctrl+Enter", desabilitado sem nome ou com limite inválido, `loading` enquanto
  grava). Enter no nome ou `Ctrl+Enter` em qualquer campo criam, uma vez só: o envio trava até a
  resposta. Criada a tarefa, o modal fecha e abre o detalhe. Com "Criar outra" ligado (fica ligado
  enquanto o app está aberto), ele continua aberto, mantém categoria, projeto e contextos, limpa o
  resto (nome, descrição, prazo, energia, programado, recorrência, tags, link e limite), esconde as
  pílulas opcionais de novo e volta o foco ao nome. Um formulário rotulado campo a campo repetiria a
  tela de detalhe com outra cara; as pílulas são a mesma peça, então o que se aprende num lugar
  vale no outro.
- **Sino do Feed** (`Bell`, botão padrão do header, mockup #1162): `Badge` pequeno com o número
  de não lidos, na cor primária; com pergunta esperando resposta, na cor de Aguardando
  (`warning`). Dica e rótulo acessível dizem as duas contas ("Feed: 6 não lidos, 3 precisam de
  você"). Abre e fecha o painel do Feed (§8 Feed). O ícone fica `Bell`: é o sinal de "algo pede
  você" no header; `Inbox` brigaria com o Inbox do GTD e `Rss` sugere assinatura externa.
- **Pílula de timers:** ponto ao vivo, tempo do timer mais recente e o contador de timers; clicar
  abre o `Popover` com a lista. Abaixo de `md` ela continua no header, compacta: só o ponto e o
  tempo, sem contador, com o mesmo popover.
- **Menu de aparência:** o grupo Tema (Seguir o sistema, Claro, Escuro, com o atual marcado) e a
  troca de densidade (confortável ou compacta). O ícone do botão segue o tema escolhido. As mesmas
  opções ficam em Configurações → Aparência.
- **Paleta de comandos (`Ctrl+K`):** navegar, buscar tasks, projetos (abre o projeto; por nome ou
  pelo número, que vem primeiro; `#id` à direita) e páginas,
  abrir as execuções de workflow ativas e recentes, iniciar timer, mudar tema e densidade.
  Componente próprio sobre `Modal` + `Input` e uma lista própria (`role="listbox"`, um `option`
  por resultado); o antd não tem um.
- **Barra de status (28px):** indicadores passivos de integração. Substitui o banner
  `SyncNotification`. Erro de sync vira ponto vermelho com tooltip e ação, não toast.
- **RegionBoundary:** fallback com `Result` do antd: "Esta área falhou: {região}", "O resto do app
  continua funcionando. Seus dados estão salvos no banco local.", botões "Tentar de novo" e "Copiar
  detalhes". Erros assíncronos (IPC) chegam ao boundary por `useErrorBoundary().showBoundary`
  (`react-error-boundary`); `createRoot` registra `onCaughtError`/`onUncaughtError`; o main trata
  `render-process-gone` e `unresponsive`. Quando a recarga desiste (quatro quedas em um minuto),
  o main publica um aviso de erro no Feed e, nas janelas principal e do timer, abre o diálogo
  nativo "… parou e não foi recarregada." com Recarregar e Agora não. O painel do terminal tem o
  seu boundary. Rota desconhecida mostra o `Result` 404 "Esta tela não existe" com "Ir para
  Tarefas", no padrão do "Time não encontrado". Detalhes em
  [resiliência](pesquisa/05-resiliencia-e-responsividade.md).
- **Falha de carga dentro da tela:** quando só um bloco não carrega (o time da tarefa, a entrada
  do time no envio, a execução, o workflow no editor, o arquivo do Claude Code no agente e na skill, as execuções da central, as
  skills do catálogo), ele mostra `LoadErrorAlert` (`Alert` de
  aviso com `TriangleAlert`, "Não deu para carregar …", a mensagem do erro e "Tentar de novo"), sem
  derrubar a rota; "Tentar de novo" volta ao `Spin` enquanto tenta. Recarga por evento que falha
  mantém o dado na tela e avisa por `message` (um aviso por vez, sem empilhar): "Não deu para
  atualizar …".
- **Feedback:** sempre por `App.useApp()` (`message`, `modal`, `notification`). Os métodos
  estáticos ignoram o tema.
- **Modo foco (zen):** uma camada de tela cheia dentro do app (`FocusOverlay`, `position: fixed`
  sobre o shell inteiro: Sider, Header e barra de status somem). Fica só a barra de foco de 48px
  (sair, nome da task, ponto de executando, cronômetro, pausar/iniciar, Notas/Desenho, as ações da
  nota na aba Notas) e o editor:
  notas numa coluna de leitura de ~68 caracteres, desenho na largura toda. Sai por `Esc` (menos
  com popup de sugestão aberto) ou pelo mesmo botão. Não aciona o fullscreen da janela; o modo
  maximizado de hoje vira este.
- **Detalhe da task: cabeçalho, área de trabalho e inspetor.** A tela deixa de ser três colunas
  disputando espaço (dados · timer · notas). As notas viram a área principal, porque é nelas que o
  trabalho é retomado; o resto se organiza em volta. Nenhum recurso de hoje sai: a tabela abaixo diz
  onde cada um foi parar.

  ```text
  ┌ Cabeçalho ───────────────────────────────────────────────────────────────┐
  │ ← Tarefas / Projeto / #711 Tarefa pai (só subtarefa)                     │
  │ [Status▾] #711 [Jira]                    ● 02:32:10 [Pausar] [✓]  ⌨ ◧ ⋯ │
  │ Nome da tarefa                                                           │
  │ descrição                                                                │
  │ (Normal) (● Pamis)     (💻 @dev) (⚑ Prazo 21/11) (▮▮▮ Energia) (+ Prop.) │
  │ ⚠ Bloqueada por dependências: …                     [Ver dependências]   │
  ├ Área de trabalho ─────────────────────────────┬ Inspetor (380–420px) ────┤
  │ [Notas|Desenho|Histórico|Arquivos|Git] [Foco] │ [Tempo|Detalhes|Relações]│
  │                                               │                          │
  │ editor                                        │ conteúdo da aba          │
  └───────────────────────────────────────────────┴──────────────────────────┘
  ```

  | Onde                  | O que tem                                                                                                                                                                                                                                                                                                                                                            |
  | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Cabeçalho, linha 1    | Voltar para Tarefas, o nome do projeto (abre o projeto) e, numa subtarefa, `#id` + nome da tarefa pai (mono no `#id`, reticências até 320px, encolhe e desce de linha em tela estreita; tooltip "Abrir a tarefa pai: <nome completo>", que mostra o nome cortado), que abre a pai |
  | Cabeçalho, linha 2    | Status (Executando desabilitado se bloqueada) · `#id` (clique copia) · etiqueta Jira com tipo, chave e status Jira · "Arquivada" · **bloco do timer** (ponto de executando, cronômetro mono 30px, Iniciar/Pausar, Finalizar) · Terminal · Campos do Jira (só Jira) · mostrar/esconder inspetor · menu `⋯` (Copiar `#id`, Zerar tempo, Arquivar/Desarquivar, Excluir) |
  | Cabeçalho, linhas 3–4 | Nome e descrição editáveis no lugar                                                                                                                                                                                                                                                                                                                                  |
  | Barra de propriedades | Pílulas que abrem um `Popover` de edição: Aguardando (primeira, só com status Aguardando ou com texto salvo: "Aguardando: Revisor externo" na cor de Aguardando, vazia "Aguardando quem?"), Categoria, Projeto (+ "Abrir projeto →"), Contextos, Prazo (data + hora, cor de vencido/hoje), Energia (clicar no ativo limpa). Programado (data + início/fim), Recorrência, Tags e Link externo aparecem quando têm valor; vazias, entram por "+ Propriedade". **Modo de trabalho** (`Bot`) abre o editor descrito em "Modo de trabalho", em §8 |
  | Aviso                 | `Alert` de bloqueio com "Ver dependências", que abre o inspetor em Relações. `Alert` de aviso "Outra tarefa está em andamento neste diretório" ("neste repositório" em outro worktree ou com mais de uma; número e nome como link, fechável), com "Trabalhar em paralelo"; some com o trabalho paralelo ligado |
  | Área de trabalho      | Abas Notas, Desenho, Histórico, Arquivos e Git, botão de modo foco (só em Notas e Desenho) e, só na aba Notas, as ações da nota: Salvar em arquivo local (`Save`; depois da primeira exportação o nome do arquivo aparece em mono a partir de `lg` e o tooltip diz que ele é reexportado a cada salvamento) e Salvar e sincronizar com o Notion (`RefreshCw`, gira enquanto sincroniza), e **Google Drive** (ver "Enviar ao Google Drive" abaixo da tabela) |
  | Histórico (só task)   | Terceira aba da área de trabalho (`History`), sem ações de nota e sem modo foco. No topo, o cartão **Onde parei** (`Flag`): o último checkpoint da task, com resumo, Feito, Falta, Decisões e Correções suas (listas) e Arquivos (caminho em Geist Mono e `: motivo`; 3 visíveis e o link "Mostrar mais N"/"Mostrar menos"). Caminho longo quebra a linha. Depois os filtros (`Segmented` Tudo · Checkpoints · Movimentações), o `Switch` Subtarefas (só em task com subtarefa) e o botão **Anotar** (`Pencil`), que abre o editor da anotação no molde do comentário do Jira: caixa com borda e, no topo, uma barra fixa (`role="toolbar"`, fundo `colorBgLayout`) com o estilo do bloco num `Select` sem borda (Texto normal, Título 1–3, Citação, Bloco de código), negrito `Bold`, itálico `Italic`, tachado `Strikethrough`, código `Code`, lista `List`, lista numerada `ListOrdered`, lista de tarefas `ListChecks`, link `Link`, imagem `Image` e menção `AtSign`, separados em grupos; abaixo, o texto (Tiptap, mesmo `/` e `@` das notas, 96–320px com rolagem; imagem também entra colando ou arrastando, guardada como as imagens das notas da task). Embaixo, a dica "Ctrl+Enter grava · / blocos · @ menciona · cole imagens" e Cancelar e Gravar; `Esc` cancela. A lista é um `Timeline` do antd, do mais novo para o mais antigo: movimentação mostra os chips de status de origem e destino com `ArrowRight` (ou "Criada em"), no ponto o ícone do status de destino; checkpoint (`Flag`), operação (`Zap`) e anotação (`MessageSquare`) mostram rótulo, origem (`Bot` Claude ou `User` Você), texto (a anotação escrita no app aparece formatada, em 14px; o texto gravado pelo MCP segue simples) e, no checkpoint, Feito e Falta; Decisões, Correções suas (o que o usuário corrigiu no trabalho do agente) e Arquivos ficam recolhidos no link "Ver 2 decisões, 1 correção e 5 arquivos"/"Ocultar…", que cita só o que existe. Checkpoint sem esses campos não mostra nada a mais. Hora e nome da subtarefa em `colorTextSecondary`, hora em Geist Mono. Largura de leitura de 76ch. Em task arquivada o botão Anotar some. Sem nenhuma entrada, `Empty` simples com "Ainda não há histórico"; com filtro sem resultado, "Nada no histórico com este filtro". Página de caderno não tem esta aba. |
  | Arquivos (só task)    | Quarta aba (`FolderTree`, mockup #1050, protótipo `#arquivos`), sem ações de nota e sem modo foco; some quando Configurações → Arquivos está desligado. Mestre-detalhe: à esquerda (280px por padrão, com a divisória no lugar da borda à direita) a barra com a pasta de trabalho efetiva em mono com reticências e os botões de ícone Novo arquivo `FilePlus`, Nova pasta `FolderPlus` e Atualizar `RefreshCw`; abaixo, o `Tree` do antd (mesma árvore de Cadernos: `blockNode`, `showLine`) com pastas antes dos arquivos, em ordem alfabética, ícone `Folder`/`FolderOpen`, `FileText` (Markdown), `Workflow` (Mermaid), `PenTool` (desenho do Excalidraw), `FileCode` (texto) ou `File` (binário), nome com reticências e tooltip, e o `⋯` (`Ellipsis`) que aparece no hover/foco. A árvore é lida por pasta: ao abrir a aba vem só a raiz, e cada pasta lê o conteúdo quando é aberta, com o ícone de carregando do `Tree` no nó enquanto lê (`loadData`). Só `.git` fica oculto; dotfiles (`.env`, `.github`) e `node_modules` aparecem como qualquer item. Pasta com mais de 2000 itens mostra os 2000 primeiros e, no fim, a linha "Mostrando os primeiros 2000 itens." (12px, `colorTextSecondary`, não se seleciona). Pasta sem permissão de leitura abre com um único filho nesse estilo: "Sem permissão para ler esta pasta.". Link simbólico é folha com o ícone `File` e nunca expande, mesmo apontando para pasta; renomear e excluir agem só no link (Excluir link…, 'Excluir o link "<nome>"?', "Só o link sai da pasta de trabalho; o destino continua onde está. Não dá para desfazer." e depois "Link excluído."). O mesmo menu abre com o botão direito: Novo arquivo aqui e Nova pasta aqui (só pasta), Renomear (`Pencil`, atalho F2 no arquivo selecionado), Mostrar na pasta (`FolderOpen`, só arquivo) e Excluir arquivo… ou Excluir pasta… (`Trash2`, perigo). Criar e renomear usam um `Input` pequeno no lugar do nó: Enter grava, Esc cancela e o campo fica aberto até um dos dois (clicar fora não grava nem cancela); nome com `/` mostra "O nome não pode ter /.", nome `.`, `..`, `.git` ou com mais de 255 bytes "Esse nome não pode ser usado." e nome repetido na mesma pasta "Já existe um item com esse nome.", em `error` abaixo do campo, sem fechar. Criar, renomear ou excluir numa pasta sem permissão de escrita dá a `message` de erro "Sem permissão para mudar esta pasta." e nada muda (o campo fica aberto). Excluir abre a confirmação do §11 ('Excluir o arquivo "<nome>"?' ou 'Excluir a pasta "<nome>"?', Excluir em perigo e Cancelar; pasta diz quantos itens vão junto, contando até 5000: acima disso, "A pasta e mais de 5000 itens dentro dela saem da pasta de trabalho."; sempre "Não dá para desfazer.", porque a exclusão é definitiva, sem lixeira; arquivo com rascunho não salvo pede só essa confirmação), e depois a `message` "Arquivo excluído." ou "Pasta excluída.". A divisória entre a árvore e o arquivo é uma barra de 4px em `colorBorderSecondary`, `colorPrimary` no hover e no arraste, com 8px de área de pegar e a dica "Arraste para mudar a largura. Clique duas vezes para voltar ao padrão.". Arrastar muda a largura da árvore entre 200px e 600px, sem deixar o arquivo com menos de 360px; duplo clique volta a 280px; com foco, as setas esquerda e direita mudam 16px (`role="separator"`, nome acessível "Largura da lista de arquivos"). A largura escolhida é uma só para todas as tarefas e fica salva; painel que encolhe ajusta só a exibição. À direita, o arquivo aberto: barra com nome (peso 500) e pasta em `colorTextSecondary`, as duas com reticências, e os controles do tipo. Markdown: `Segmented` **Formatado** (largura de leitura das notas; link abre no navegador por `app:openExternal`, só `http(s)`; imagem (`![texto](caminho)`) e frontmatter YAML saem como texto, sem carregar nada) e **Raw**, só leitura. Mermaid (`.mmd`): **Diagrama** e **Código**; o diagrama é desenhado pelo Mermaid real, com o tema `neutral` no claro e `dark` no escuro e a fonte do app (o protótipo só aproxima, com caixas); `.mmd` vazio, como o recém-criado, abre em Código, sem `Alert`, e a vista Diagrama mostra o `Empty` "Diagrama vazio. Escreva em Código.". Só ele edita, com `Tag` "Não salvo" e **Salvar** (`Save`, Ctrl+S; tooltip "Salvar (Ctrl+S)", ou "Nada para salvar" desligado sem mudança; depois a `message` "Arquivo salvo."). Sair da tarefa com o diagrama não salvo pergunta "Sair sem salvar o diagrama?" (Descartar em perigo, Ficar com o foco); trocar de aba dentro da tarefa não perde o rascunho; fechar o app com o diagrama não salvo não pergunta nem bloqueia. Se o arquivo mudar no disco enquanto há mudança não salva, o mesmo `Alert` `warning` do editor de agente e de skill avisa que ele mudou fora desta tela, com "Manter as minhas" (primário) e "Carregar a versão nova" (texto). Salvar com o arquivo mudado no disco não sobrescreve: o save é recusado e aparece esse mesmo aviso. Manter as minhas fecha o aviso e o Salvar seguinte grava a sua versão; Carregar a versão nova descarta o rascunho. Arquivo aberto apagado ou renomeado fora da Pamis: sem rascunho, a árvore relê e o lado direito mostra o caminho na barra e o `Empty` "Este arquivo não existe mais."; com rascunho do `.mmd`, o mesmo aviso de mudança, e Manter as minhas faz o Salvar recriar o arquivo (Carregar a versão nova cai no `Empty`). Com erro de sintaxe, `Alert` `error` "O diagrama tem um erro na linha N." e o diagrama continua mostrando a última versão sem erro; erro sem número de linha (tipo de diagrama desconhecido, por exemplo) diz "O diagrama tem um erro." com a primeira linha da mensagem do Mermaid em mono na descrição. Desenho do Excalidraw (`.excalidraw`, task #1280): `Segmented` **Desenho** e **Raw**, os dois só leitura; o Desenho abre enquadrado, move-se arrastando ou com a roda do mouse (Ctrl + roda dá zoom, como na aba Desenho), segue o tema e não mostra o menu nem as barras do Excalidraw: embaixo à esquerda ficam Afastar `Minus`, a porcentagem ("Voltar ao começo", enquadra de novo) e Aproximar `Plus`. Sem elementos: "Desenho vazio."; arquivo que não é um desenho: "Não dá para mostrar este desenho." e, em 12px `colorTextSecondary`, "O arquivo não é um desenho válido do Excalidraw. Veja o conteúdo em Raw.". Outro texto: Raw em mono, só leitura, com rolagem horizontal. Binário, grande demais ou link simbólico: `Empty` "Não dá para mostrar este arquivo aqui.", o motivo em 12px `colorTextSecondary` ("Arquivo binário.", "Arquivo maior que 1 MB." ou "Link simbólico para" e o alvo em mono) e **Mostrar na pasta**. O limite de 1 MB vale para ler e para gravar. Ligar ou desligar a aba em Configurações dá a `message` "A aba Arquivos voltou às tarefas." ou "A aba Arquivos saiu das tarefas.". Sem arquivo aberto: "Escolha um arquivo para abrir."; pasta vazia: "Nenhum arquivo nesta pasta."; tarefa sem pasta: "Esta tarefa não tem pasta de trabalho." com **Escolher pasta** (`FolderOpen`); pasta que não existe mais: "A pasta de trabalho não existe mais." com o caminho em mono e **Escolher pasta**, como no Git; erro ao ler a raiz: "Não deu para ler a pasta de trabalho." com **Tentar de novo** (`RotateCcw`). Tarefa arquivada: a aba funciona igual, sem trava, como o Git. |
  | Git (só task)         | Última aba (`GitBranch`, mockup #1050, protótipo `#git`), sem ações de nota e sem modo foco; o rótulo leva o número de arquivos alterados em mono `colorTextSecondary`. Segue o Source Control do VS Code, com os termos git em inglês e as frases em português. Mestre-detalhe: à esquerda (280px) a barra com `GitBranch`, a branch em mono com reticências, `ArrowUp`/`ArrowDown` com os commits a enviar e a receber (tooltip "2 commits para enviar, 0 para receber") e os botões pequenos de sincronizar, nenhum primário (o primário é o Commit). A barra se ajusta à própria largura (container query, não à janela): estreita (menos de 480px, o caso da coluna de 280px), a branch e os contadores ficam na primeira linha, alinhados ao centro, e os botões na segunda, em colunas de largura igual que ocupam a linha inteira (um botão só, como Publish Branch, ocupa tudo); larga, tudo numa linha, a branch cresce e os botões ficam à direita no tamanho natural. Rótulo de botão que não cabe trunca com reticências. Os botões: **Fetch** (`RefreshCw`, que gira enquanto busca; relê as alterações da pasta e busca no remoto, sem botão Atualizar à parte; tooltip "Último fetch há 3 min", ou "Nenhum fetch ainda"; feito, `message` "Fetch feito: 3 commits para receber." ou "Fetch feito: nada de novo no remoto."), **Pull** (`ArrowDown`; tooltip "Receber 3 commits", ou "Buscar e receber o que houver no remoto" com ↓0; sempre ligado com remoto; busca antes e só avança a branch, sem merge nem rebase; `loading` enquanto recebe, depois `message` "Pull feito: 3 commits recebidos." ou "Nada para receber: a branch já está em dia.") e **Push** (`ArrowUp`; tooltip "Enviar 2 commits"; `loading` enquanto envia, depois `message` "Push feito: 2 commits enviados."; desligado com tooltip "Nada para enviar" sem commit a enviar). As alterações da pasta são relidas sozinhas ao abrir a aba, ao focar a janela e depois de cada operação; ao abrir a aba, se o último fetch tem mais de 5 minutos, o app faz um fetch sem aviso (o ícone não gira e a falha fica quieta). Enquanto uma operação roda, os outros botões da barra ficam desligados. A barra fica parada; abaixo dela, o aviso, a caixa de commit e os grupos rolam juntos, para o aviso comprido nunca passar da altura do painel. Branch ainda não publicada (o repositório tem remoto, a branch não) troca o Push por **Publish Branch** (`Upload`; feito, `message` "Branch publicada.") e esconde o Pull e o ↑/↓; o Fetch fica. Abaixo, a caixa de commit: `TextArea` de 1 a 4 linhas "Mensagem do commit (Ctrl+Enter confirma)" e **Commit** primário na largura toda (`Check`), desligado com tooltip ("Nada em Staged Changes para o commit." ou "Escreva a mensagem do commit."); feito, `message` "Commit a1b2c3d criado." (hash em mono) e o ↑ sobe. Commit recusado pela verificação do repositório: `Alert` `error` fechável "O commit foi recusado." abaixo da caixa, com o que fazer em uma frase (a mensagem e as alterações ficam), **Abrir terminal** e o `Collapse` "Detalhes" com a saída do git. Outro erro do git no commit: o mesmo `Alert`, "O commit falhou." e "O git devolveu um erro. Veja os Detalhes; a mensagem e as alterações continuam aqui.". Commit com o repositório ocupado por outro processo do git: só a `message` de erro "O commit não foi feito. Outro processo do git está usando este repositório. Espere terminar e tente de novo.". Depois os grupos **Staged Changes** (com **Unstage All**, `Minus`; some vazio) e **Changes** (com **Stage All**, `Plus`), cada um com o total em mono. Linha do arquivo (28px): nome e pasta (a pasta encolhe primeiro e corta com reticências; o nome corta por último), **Stage**/**Unstage** (`Plus`/`Minus`, só no hover ou foco, sempre visível em tela de toque), `+N` em `success` e `−N` em `error` em mono e a letra **M**, **A**, **D**, **U** ou **R** em mono com tooltip "Modified", "Added", "Deleted", "Untracked" ou "Renamed" (no renomeado, "Renamed de <caminho antigo>"); arquivo não rastreado vira **A** ao entrar em Staged Changes e volta a **U** ao sair; arquivo apagado tem o nome riscado; arquivo com parte preparada aparece nos dois grupos, e cada linha abre o diff do seu grupo; a linha aberta usa `primarySoft`. Arquivo em conflito (fica em Changes): `TriangleAlert` de 14px em `warning` antes da letra, com tooltip "Em conflito: resolva pelo terminal"; a letra diz "Modified, em conflito" e o Stage "Stage (marca o conflito como resolvido)"; depois do Stage o arquivo sai do conflito. Com mais de 2000 arquivos alterados, um `Alert` `warning` não fechável no topo da área que rola: "A lista mostra só os primeiros 2000 arquivos alterados. Veja o resto pelo terminal.". Stage ou Unstage que falha: `message` de erro "Não deu para mudar Staged Changes." e nada muda na lista. À direita, o diff do arquivo escolhido: barra com nome e pasta, a letra e **Stage**/**Unstage**; corpo unificado em Geist Mono 12px, com as duas colunas de número (`colorTextSecondary`), a coluna do sinal e o cabeçalho `@@` em `colorBgLayout`; linha adicionada com fundo `success` a 10% sobre `surface` e `+` em `success`, removida com fundo `error` a 10% e `−` em `error` (exceção do §14); rola na horizontal dentro do painel, sem quebrar linha. Arquivo em conflito: a barra do diff ganha uma linha própria, abaixo, com `TriangleAlert` em `warning` e "Em conflito. O diff mostra o arquivo com as duas versões marcadas.", e o Stage com o mesmo tooltip da lista. Arquivo sem quebra de linha no fim (na versão nova ou na antiga): logo depois da linha sem quebra, uma linha sem número nem sinal, em `colorTextSecondary`, "Sem quebra de linha no fim do arquivo". Diff grande demais: o corpo mostra o começo e um rodapé fixo, fora da rolagem, com borda em cima e 12px em `colorTextSecondary`, "Diff cortado: o arquivo é grande demais para mostrar inteiro."; arquivo novo grande demais vem sem nenhuma linha, e no lugar do corpo fica o `Empty` "Arquivo grande demais: não dá para mostrar o diff aqui." (o protótipo não mostra). Sem arquivo escolhido: "Escolha um arquivo para ver o diff." ("Sem diff para mostrar." sem alterações). Arquivo binário: "Arquivo binário: não dá para mostrar o diff aqui." Sem alterações: "Nenhuma alteração." e o Commit desligado. Push, pull ou fetch que não deu certo: um só `Alert` `error` fechável entre a barra e a caixa de commit (sem `message` repetindo; uma falha nova troca o aviso, Pull ou Push feito o fecha e Fetch feito fecha o do fetch), com o título, o que fazer em uma frase, **Abrir terminal** (`SquareTerminal`) e o `Collapse` "Detalhes" com a saída do git em mono. Branch divergida (commits a enviar e a receber ao mesmo tempo): "O push foi recusado." no push e "O pull não foi feito." no pull (o app nem tenta), os dois com "Esta branch e o remoto seguiram caminhos diferentes: 3 commits para receber e 1 para enviar. Junte os dois pelo terminal e tente de novo." e sem botão Pull; depois do push recusado o app faz um fetch, e o ↓ mostra o que chegou. Alterações locais que o pull mudaria: "O pull não foi feito.", "Estes arquivos têm alterações aqui e também mudaram no remoto. Faça o commit delas ou resolva pelo terminal e tente de novo." e até 3 caminhos (nome e pasta, com reticências) mais "e mais N". Sem conexão: "O pull falhou.", "O fetch falhou." ou "O push falhou." com "Não deu para falar com o remoto. Confira a conexão e tente de novo." e só os Detalhes. Login: "O push precisa de login. Faça o primeiro push pelo terminal." e "O pull precisa de login. Faça o primeiro acesso pelo terminal." (o mesmo no fetch): o app roda o git sem pergunta interativa. Push recusado pelo remoto por outro motivo (branch protegida, regra do servidor): "O push foi recusado." e "O remoto não aceitou o push. Veja os Detalhes e resolva pelo terminal.", com **Abrir terminal**. Repositório ocupado por outro processo do git: "O pull não foi feito." (o mesmo com fetch, push e publish) e "Outro processo do git está usando este repositório. Espere terminar e tente de novo.", só com os Detalhes. Outro erro do git: "O fetch falhou." (pull, push, publish) e "O git devolveu um erro. Veja os Detalhes.", com **Abrir terminal**. Publish Branch sem remoto para onde publicar: "O publish não foi feito." e, com mais de um remoto e nenhum chamado origin, "Há mais de um remoto e nenhum se chama origin. Publique a branch pelo terminal." (com **Abrir terminal**); sem nenhum remoto, "Este repositório não tem remoto." (o protótipo não mostra: lá o Push fica desligado antes). Pull que falha não muda nada na pasta. Sem branch (HEAD solto): a barra mostra o hash curto em mono e "HEAD solto" em `colorTextSecondary`; ↑/↓ viram "–" em `colorTextTertiary` e Pull e Push ficam desligados, todos com o tooltip "Sem branch (HEAD solto): use o terminal.". Repositório sem nenhum remoto: o mesmo, com "Este repositório não tem remoto."; o Fetch continua ligado, com tooltip "Reler a pasta", só relê a pasta e avisa com a `message` "Pasta relida. Este repositório não tem remoto.". Fetch sem upstream com mais de um remoto e nenhum origin não busca nada: só relê a pasta e avisa com a `message` "Pasta relida. Há mais de um remoto e nenhum se chama origin: faça o fetch pelo terminal.". Git ausente no computador: `Empty` "O git não foi encontrado neste computador." no lugar da aba, sem botão. Pasta de trabalho apagada ou movida: `Empty` "A pasta de trabalho não existe mais.", o caminho em mono e **Escolher pasta** (`FolderOpen`). Erro ao ler o git da pasta: `Empty` "Não deu para ler o git desta pasta." com **Tentar de novo** (`RotateCcw`). Pasta que não é repositório: `Empty` com "Esta pasta não é um repositório git.", o caminho em mono e **Abrir terminal** (a tela não cria repositório). Tarefa sem pasta: o mesmo `Empty` da aba Arquivos. Fora do escopo: descartar alteração, pull com merge ou rebase, git init e estado git na árvore de Arquivos. |
  | Inspetor · Tempo      | Barra do limite (`success` → `warning` 80% → `error` 100%), Total e Sessões, lista de sessões (em andamento no topo; encerradas com editar início/fim e excluir), Ajustes de tempo (adicionar, ajustar total, limite, remover limite)                                                                                                                                |
  | Inspetor · Detalhes   | Cada seção é um cartão (`SectionCard`: `Card` pequeno, ícone e título, 12px entre os itens, 20px entre os cartões), na ordem Jira, Time, Workflow, Ferramentas recomendadas, Google Calendar e Ambiente. Jira (issue, status com transição, pai, Campos do Jira) · Google Calendar (switch, ressincronizar) · Ambiente (diretório herdado/alterar/voltar a herdar, comando, abrir terminal). Com o trabalho paralelo ligado, Ambiente ganha **Worktree**: pasta e branch em mono com reticências, ou "Criado quando o trabalho começar"; com pasta gravada, aparece sempre |
  | Inspetor · Relações   | Subtarefas (aviso de pai bloqueado, progresso; cada linha é um passo numerado na ordem de execução: alça `GripVertical`, número em mono, checkbox, nome que navega com reticências, Subir/Descer; a nova entra no fim, inline); numa subtarefa, no lugar dela, **Tarefa pai** (`CornerLeftUp`: `#id`, nome que navega com reticências e o mesmo tooltip do cabeçalho, chip de status; abaixo, o `Select` com busca "Trocar a tarefa pai…", igual ao de Depende de: lista as tarefas abertas que não são subtarefa, com o chip de status, e escolher move na hora, com a `message` "Tarefa pai trocada"; a subtarefa entra no fim da ordem da nova pai e a recusa vira `message` de erro com o motivo) · Depende de (verde/laranja, remover, adicionar com busca) · Issues filhas no Jira. A aba mostra cadeado se bloqueada e `feitas/total`. Subtarefa aberta tem uma segunda linha com o modelo e a versão (`Bot`, menu com "Herdar") e, com o trabalho paralelo ligado, "Livre" (`GitBranch`) ou "Espera a N" (`Lock`; `#id` quando a dependência é de fora da lista); com a pai bloqueada, só o aviso |

  **Arquivos e Git abaixo de 720px de largura do painel:** o mestre-detalhe vira lista → detalhe,
  sem a divisória de Arquivos. A lista ocupa a largura toda; abrir um arquivo troca a lista pelo arquivo, com o botão de texto
  "Alterações" ou "Arquivos" (`ArrowLeft`) na barra para voltar. A largura medida é a do painel, não
  a da janela: com o inspetor aberto, o painel estreita antes da tela. Nenhum texto passa da borda:
  caminho, branch e nome de arquivo cortam com reticências (o texto todo vai no `title` nativo, como no protótipo: são listas de até 2000 itens, e um `Tooltip` do antd por linha pesa; decisão do usuário na #1054), e a barra
  quebra os controles para a linha de baixo quando falta espaço. Com o inspetor aberto em telas de
  1280 a 1366px o painel fica abaixo de 720px, então as abas aparecem como lista → detalhe; lado a
  lado só com tela larga ou inspetor fechado. Só no protótipo (o app não tem): o seletor "Exemplo:"
  em cada aba (no Git, um `Select` pequeno em grupos: Alterações com Com alterações, Limpo, Em
  conflito, Lista cortada, Diff cortado e Sem quebra no fim; Sincronizar com A receber, Branch nova,
  Push recusado, Push barrado, Pull bloqueado, Sem conexão, Pedindo login, Repositório ocupado, Erro
  do git, Vários remotos, Sem remoto e HEAD solto; Commit com Commit recusado e Commit falhou; Vazios
  com Sem repositório, Sem pasta, Pasta sumiu, Git ausente e Erro de leitura; nos Arquivos,
  também um `Select` em grupos: Árvore com Explorador, Pasta vazia, Abrindo pasta, Dotfiles e
  node_modules, Mais de 2000 itens, Sem permissão de leitura e Link simbólico; Criar e excluir com Nome
  inválido, Sem permissão de escrita e Excluir pasta grande; Arquivo aberto com Diagrama com erro, Erro
  sem linha, Diagrama vazio, Mudou no disco, Apagado por fora, Apagado com rascunho, Maior que 1 MB,
  Binário e Markdown com frontmatter; Vazios com Sem pasta, Pasta sumiu e Erro de leitura; a task do Jira não tem
  `.mmd`, então Diagrama com erro, Erro sem linha, Mudou no disco e Apagado com rascunho somem dela;
  Mudou no disco mostra o Salvar recusado, sem o aviso antes do clique); "Task do Jira" abre o Git em Push
  recusado.

  **Menção `@`** (mockup #1164, protótipo: linha de teste em Notas → Relacionado): o mesmo popup nas
  notas da task, na página de caderno e no Anotar do Histórico. Digitar `@` abre uma lista de
  360px (no máximo a janela menos 16px) agrupada em **Tarefas**, **Páginas de caderno**,
  **Projetos** e **Contextos**, nessa ordem, com o nome do grupo em 12px `colorTextTertiary` e
  borda entre grupos; grupo sem resultado some. Cada linha tem duas linhas de texto: o nome
  (trecho buscado em negrito) e, embaixo, em 12px `colorTextTertiary`, de onde ele vem: tarefa
  mostra o quadrado da cor do projeto + "Projeto / Tarefa pai" ("Sem projeto" sem projeto), página
  "Caderno / Seção", projeto a área; contexto não tem segunda linha. As duas cortam com
  reticências, nunca quebram nem passam da borda. Ícone à esquerda: tarefa com o ícone do status na
  cor dele (o nome do status vai no `title`), página `FileText`, projeto `Folder` na cor do
  projeto, contexto o emoji. Cada grupo mostra 5 e, se houver mais, a linha **Mais N resultados**
  (`Ellipsis`) abre o resto do grupo ali mesmo, até 50. A busca aceita espaço ("@refatoração visual") e
  fecha sozinha quando o texto termina em espaço sem nenhum resultado. A lista nunca sai da
  janela: abre abaixo do cursor e vira para cima quando sobra menos de 240px embaixo e mais em
  cima; a altura é a do espaço que sobra (até 360px) e rola por dentro, com o item ativo sempre à
  vista; na horizontal encosta a 8px da borda (o menu `/` usa o mesmo posicionamento). Rodapé fixo com "↑↓ navega · Enter insere · Esc
  fecha" (teclas em mono). Sem resultado: "Nada encontrado para “texto”". Tarefas arquivadas e
  projetos arquivados ficam de fora. A linha ativa tem fundo `colorPrimaryBg`, o mesmo do chip de menção (o mouse em cima também
  a ativa); `Enter` ou `Tab` insere, `Esc` fecha, e texto depois do `@` com mais de 60 caracteres
  fecha a lista. O contexto entra com o nome dele, que já começa com `@` ("@dev", nunca "@@dev").
  Acessibilidade: o editor é o combobox (`aria-expanded`, `aria-controls` e
  `aria-activedescendant` apontando para a opção ativa); só a lista é `listbox`, cada grupo é
  `group` com `aria-labelledby` no nome do grupo e cada linha é `option` com `id`, fora do Tab
  (`tabIndex -1`); o rodapé fica fora do `listbox`.

  **Enviar ao Google Drive** é um botão só, nas ações da nota (task e página de caderno) e no `⋯`
  do caderno. O pacote é o mesmo do export local (Markdown com frontmatter, `assets/`, PNG e
  `.excalidraw` do desenho), dentro da pasta **Pamis** que o app cria: `Tarefas/#id Nome/` para
  task e `Cadernos/<caderno>/<seção>/<página>.md` para caderno, a mesma árvore do export local de
  caderno. Sem conta Google ou sem a permissão do Drive, o clique pede a permissão e envia, sem
  explicar o mecanismo. Estados do botão (`Button` `type="text"`, sempre com tooltip):

  | Estado        | Ícone                          | Tooltip / ação                                                                                                                                              |
  | ------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Nunca enviado | `CloudUpload`                  | "Enviar ao Google Drive, na pasta Pamis"; clique envia                                                                                                  |
  | Enviando      | `loading`                      | "Enviando ao Google Drive…", também enquanto a permissão é pedida no navegador; o `loading` impede um segundo envio                                              |
  | Vinculado     | `CloudCheck`                   | "No Google Drive em <caminho>. Atualiza a cada salvamento." (na página, só a primeira frase); clique abre o menu Abrir no Google Drive · Enviar agora · Parar de atualizar (só task) |
  | Falha         | `CloudAlert` em `colorWarning` | "Não foi possível enviar ao Google Drive: <motivo>. Clique para tentar de novo."                                                                            |

  Task vinculada reenvia a cada mudança da task, das notas ou do desenho, como o arquivo local; página e
  caderno enviam quando clicados e atualizam os mesmos arquivos. Parar de atualizar não apaga o que
  já está no Drive. Sucesso vira `message` com "Abrir no Drive"; caderno mostra "Enviando o
  caderno ao Google Drive…" e depois "N páginas enviadas para Pamis/Cadernos/<caderno>".

  O cronômetro grande da coluna central sai: o tempo fica no bloco do cabeçalho (sempre visível),
  na pílula do header do shell e no modo foco. O cronômetro fica em `text3` parado, `text` rodando
  e `error` ao passar do limite. Editar e excluir sessão são recursos novos (hoje a lista é só
  leitura). O protótipo tem um seletor "Task local / Task do Jira" para mostrar os blocos que só
  aparecem em task do Jira.

  **Pasta de execução com acesso total** (mockup P01 #1121): trocar o diretório no Ambiente
  (Alterar, Herdar do projeto, ou o botão Terminal da tarefa sem pasta) ou o projeto da tarefa,
  quando ela tem execução com acesso total na fila e a pasta efetiva dessa execução muda, abre
  antes de gravar a confirmação de acesso total
  (§11) "Rodar com acesso total em outra pasta?": quantas execuções estão na fila, a pasta De → Para
  e cada execução afetada (chip Na fila, `#id` em mono, workflow e time com reticências). **Manter a
  pasta** (foco inicial) deixa o valor antigo (o campo volta sozinho, nada foi gravado); **Rodar na
  pasta nova** grava. Trocar o projeto
  de uma tarefa com pasta própria não muda a pasta e não pergunta. No protótipo, "Task do Jira"
  tem a execução #63 (Triagem de issues do Jira, acesso total) na fila.

  "Mover para projeto" da lista (menu de contexto e barra de seleção, mockup Q01 #1141) abre o
  mesmo modal antes de mover. Com mais de uma tarefa, o texto diz quantas das selecionadas têm
  execuções ("Uma das 2 tarefas selecionadas tem uma execução na fila…") e cada execução leva
  também o nome da tarefa, depois do workflow e do time, na mesma linha com reticências. A escolha
  vale para o lote inteiro: **Manter a pasta** não move nenhuma tarefa e **Rodar na pasta nova**
  move todas. No protótipo, a #702 (Planejar sprint 48) tem a execução #65 na fila, com pasta
  herdada de Squad Connect; a #740 tem pasta própria e não pergunta.

## 8. Responsividade e telas

Breakpoints do antd para a casca; container queries para componentes dentro de painéis
redimensionáveis (notas, terminal). A janela principal passa a aceitar `minWidth` 400 (hoje 800,
o que impede ver qualquer layout estreito).

| Faixa            | Sider                         | Header                                                 | Lista de tarefas                                                   | Detalhe da task                                      |
| ---------------- | ----------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------- |
| `< 576` (xs)     | `Drawer` pelo botão de menu   | sem captura; pílula compacta; "Nova tarefa" só ícone   | status em `Select`, cards                                          | cabeçalho + abas Notas / Tempo / Detalhes / Relações |
| `576–767` (sm)   | `Drawer`                      | captura volta; pílula compacta; "Nova tarefa" só ícone | status em `Select`, cards                                          | idem                                                 |
| `768–991` (md)   | recolhido, 64px               | pílula com contador; "Nova tarefa" só ícone            | `Tabs` com contadores; tabela com ID, tarefa, prazo, tempo e ações | cabeçalho + notas; inspetor em `Drawer`              |
| `992–1199` (lg)  | aberto, 232px (pode recolher) | completo                                               | + categoria, contextos                                             | idem                                                 |
| `1200–1599` (xl) | aberto, 232px                 | completo                                               | + projeto, energia                                                 | cabeçalho + notas + inspetor 380px (pode esconder)   |
| `≥ 1600` (xxl)   | aberto                        | completo + "Ctrl K" no botão Buscar                    | idem, linhas mais altas                                            | cabeçalho + notas + inspetor 420px                   |

As abas de status são o centro da lista e continuam abas (não viram menu) enquanto couberem numa
linha: seis status mais "Todas" estão no limite recomendado pela NN/g. Abaixo de `md` viram `Select`
com o mesmo ícone, rótulo e contador.

### Tabela de tarefas

Cada linha leva só o que ajuda a decidir o que fazer agora; metadado secundário é texto discreto, não
mais um badge (pesquisa: poucos elementos por linha; Hick e carga cognitiva).

- **Colunas:** ID (`#711`, mono, 72px) · Tarefa · Status (**só na aba "Todas"**: dentro de um status
  a coluna repetiria a aba) · Categoria (vazia quando normal) · Projeto · Contextos · Energia ·
  Prazo · Tempo · ações. As colunas entram por breakpoint (tabela acima) e somem quando viram
  agrupamento (agrupar por projeto tira Projeto; por contexto tira Contextos).
- **Altura de linha constante:** toda linha da tabela tem uma linha de texto só. Nada de barra de
  progresso, contador ou texto secundário embaixo do nome; o que for extra vira ícone com tooltip na
  mesma linha.
- **Célula Tarefa:** caret de subtarefas (quando houver), cadeado de bloqueio (tooltip "Bloqueada:
  depende de #id", até três ids e "e mais N"), ponto de executando,
  o nome (link focável) e, à direita dele, relógio com o horário agendado e ampulheta com
  "Aguardando: …" no tooltip (texto de `waiting_for`) e, em task do Jira, só a chave em mono
  discreto (`CONNECT-1234`, tipo e status Jira no tooltip). O caret já diz que
  há subtarefas; a quantidade fica no rótulo acessível e no tooltip, e o progresso aparece nos
  cards, no detalhe da task (aba Relações) e ao expandir.
- **Contextos:** o primeiro como tag e `+N` ao lado. Passar o mouse abre um popover com todos, já
  editáveis (marcar/desmarcar).
- **Subtarefas:** linha expansível. O caret ao lado do nome abre as subtarefas recuadas logo
  abaixo, cada uma com checkbox de concluir, status (como chip, quando a coluna Status está oculta),
  timer e menu. Por padrão ficam recolhidas e não entram na lista principal, para não duplicar
  linhas. Seleção não propaga do pai para as filhas (`checkStrictly`).
- **Agrupamento na tabela:** cada grupo é uma linha de cabeçalho que ocupa a largura toda (cor do
  projeto ou emoji do contexto, nome, quantidade, "Selecionar grupo" e tempo somado), recolhível.
  Agrupar por contexto repete a tarefa em cada contexto dela, com um ícone discreto "Também em …" e
  um aviso acima da tabela de que a soma dos grupos passa do total.
- **Carregamento:** a lista vem do banco 30 por vez; a sentinela "Carregando mais N tarefas…" no
  fim traz as próximas ao se aproximar. Quantidade e tempo somado do grupo e "Selecionar todas (N)"
  contam só as tarefas já carregadas. O Kanban carrega tudo de uma vez.
- **Ações da linha:** Hoje, timer e `⋯`. O `⋯` abre o mesmo menu do botão direito.
- **Barra de ações em massa:** flutua no fundo, só com seleção: contagem, "Selecionar todas (N)"
  quando faltam visíveis, Limpar, Marcar como…, Mover para projeto… (com "Sem projeto"), Hoje,
  Arquivar (sem confirmação, é reversível) e Excluir (com `modal.confirm` citando a quantidade).
- **Cards** (visão Cards, grupos em cards e Kanban): `#id` em mono com a checkbox de seleção ao lado
  (a seleção vale em todas as visões, para as ações em massa), nome, progresso das subtarefas
  (`feitas/total`, abre a lista), Hoje e `⋯` (sem timer); embaixo, status (só em "Todas"),
  categoria, projeto, contextos, prazo, a chave do Jira (mono discreto) e o tempo à direita. Descrição, tags e limite ficam no
  detalhe. Recolher um grupo vale para tabela e cards ao mesmo tempo.
- **Vazio:** `Empty` simples, "Inbox zerado. Tudo processado." no Inbox, "Nenhuma tarefa aqui." nas
  outras abas e, com busca ou filtro ativo, "Nenhuma tarefa com esses filtros." com "Limpar filtros".
- **Menu de contexto** (botão direito na linha ou no card): Abrir · Iniciar/Pausar timer · Planejar
  para hoje · Marcar como ▸ · Categoria ▸ · Mover para projeto ▸ · Jira ▸ (só em task do Jira e sem
  seleção: Abrir no Jira, Status no Jira ▸ com as transições, Campos do Jira…) · Contextos ▸ · Copiar `#id` ·
  Arquivar · Excluir… (com confirmação). O item atual de cada submenu aparece marcado. Se a linha
  faz parte de uma seleção maior, o menu age sobre a seleção toda (título "N tarefas selecionadas",
  sem Abrir, timer, contextos e copiar), igual à barra de ações em massa.
- **Filtros** (`Popover`, `Drawer` abaixo de `md`): categoria, contexto, projeto, tag, ordenar
  (atualização, prazo ou "pela mais parada"), "Parada há mais de 7/14/30 dias" (conta da última
  mudança de status), "Só com prazo vencido" (abertas com prazo antes de hoje) e "Só bloqueadas".
  A URL abre a lista já recortada, para os indicadores de saúde e outras telas levarem a ela:
  `?status=`, `?context=`, `?tag=`, `?prazo=vencido`, `?parada=N` e `?ordem=parada|prazo`.

### Projetos

No GTD, projeto é um resultado que pede mais de uma ação, e só anda se tiver uma **próxima ação**
concreta (Allen; Masicampo e Baumeister: o plano específico é o que libera a mente). As duas telas
giram em torno disso.

**Lista (`/projects`)** segue o mesmo esqueleto da lista de tarefas:

- Abas de status com contador (Todos, Ativos, Someday, Concluídos, Arquivados); `Select` abaixo de
  `md`.
- Barra: busca (nome, resultado desejado, descrição, área e o número exato, `12` ou `#12`), ordenar (prazo, progresso, mais
  recentes, nome), Cards/Tabela, agrupar por área de foco (liga a lista aos Horizontes) e "Novo
  projeto".
- Aviso GTD: "N projetos ativos estão sem próxima ação", com "Mostrar só esses" (filtro). É o que a
  revisão semanal precisa achar rápido.
- Projetos parados (ativos, sem sessão nem tarefa concluída há mais de 7 dias): ordenar por "Mais
  parados primeiro" e, vindo do indicador de saúde (`?parados=1`), um aviso informativo com
  "Mostrar todos". `?semProxima=1` abre com "Mostrar só esses" ligado.
- Projetos de uma meta (`?meta=<id>`, vindo de Horizontes): abre na aba Todos, com um aviso
  informativo "Projetos que servem a "{meta}"" e "Mostrar todos". Sem nenhum, o vazio oferece "Criar
  projeto para esta meta" (já com a meta e a área dela).
- **Card:** cor, `#id` em mono secundário 12px e menu `⋯`; nome na linha de baixo, com reticências
  (id, status e nome não cabem juntos num card de 260px); resultado desejado; progresso `feitas/total`; próxima ação (ou chip
  "Sem próxima ação"); área e prazo. Status só aparece na aba Todos.
- **Tabela:** ID (72px, mono secundário 12px, como nas tarefas) · Projeto (cor + nome, resultado no tooltip do ícone de alvo) · Status (só em Todos) ·
  Área (`lg+`, some ao agrupar por área) · Próxima ação · Progresso (barra curta na mesma linha) ·
  Prazo (`md+`, âmbar a 7 dias, vermelho vencido) · Tempo (`xl+`) · `⋯`. Uma linha por projeto,
  mesma regra de altura constante da tabela de tarefas.
- Menu de contexto (botão direito e `⋯`): Abrir · Marcar como ▸ · Área de foco ▸ · Meta ▸ (metas
  agrupadas por H3/H4/H5, mais "Sem meta") · Entregar projeto… · Copiar #id · Excluir… (avisa que as tarefas ficam sem projeto).
- **Novo projeto:** `Modal` com Nome, Resultado desejado (com a pergunta "Como fica o mundo quando o
  projeto estiver pronto?"), Descrição, Área de foco, Meta (`Select` agrupado por H3/H4/H5, com a
  pergunta "A que meta, visão ou propósito este projeto serve?") e Cor (as dez de `USER_COLORS`).
  Criar abre o detalhe. Já na criação o projeto ganha área e meta, ligando a lista aos Horizontes.

**Detalhe (`/project/:id`)** usa o mesmo esqueleto do detalhe da task, com as tarefas no lugar das
notas:

- **Cabeçalho:** voltar para Projetos / área; status do projeto e `Tag` `#id` em mono ("Copiar
  número": clique, Enter ou Espaço), como na tarefa; cor + nome e descrição editáveis; **Entregar projeto** (abaixo); terminal (se
  houver diretório) e `⋯` (copiar #id, copiar nome, arquivar/reativar, excluir).
- **Pílulas:** Área de foco (editável aqui: resolve E2; link para Horizontes), Meta (`Trophy`; o
  mesmo `Select` agrupado do "Novo projeto" e link para Horizontes; o nome longo corta com
  reticências), Prazo (com dias
  restantes e cor, âmbar e vermelho só em projeto ativo), Cor (paleta), Diretório de trabalho (escolher, alterar, remover),
  Modo de trabalho (abaixo).
- **Modo de trabalho** (`Bot`; mockup #1489): a mesma pílula no projeto, na tarefa e na subtarefa.
  Vazia diz "Modo de trabalho"; com valor, resume ("TDD · Portal · 3 subagentes · paralelo · Opus 5.6"). O
  `Popover` de 360px tem Usar subagentes (`Switch`), Máximo ao mesmo tempo (`InputNumber` 1 a 10, só
  com o anterior ligado), Portal (`Switch`, desligado por padrão; mockup #1561), Trabalho paralelo
  (`Switch`), Método (Automático, TDD, SDD), **Modelo de planejamento** e **Modelo de implementação** (o
  mesmo `AutoComplete` nos dois; #1639, protótipo `#modelo-de-planejamento`). A pílula junta os dois quando
  diferem ("planeja em Fable 5.2 · implementa em Opus 5.6"); iguais, ou só o de implementação, fica só o
  nome do modelo. O modelo da linha da subtarefa é o de implementação. Portal não é um método: combina
  com TDD e SDD. No pé do painel, uma nota diz o papel de cada modelo e outra, a troca do Portal: custa
  menos e demora mais. A subtarefa herda da tarefa pai, que herda do projeto: valor herdado mostra a
  origem embaixo do rótulo ("do projeto", "da tarefa pai", "padrão"); valor próprio mostra "Voltar a
  herdar" (`Undo2`). No Modo de trabalho o modelo é sempre a versão exata ("Opus 5.6"
  ou `claude-opus-5-6`), nunca o apelido, que muda sozinho: grava ao escolher ou ao sair do campo,
  recusa valor sem versão, e campo vazio volta a herdar.
  O mesmo campo vale em agente, nó, Condição por IA, workflow e time (#1511). Valor antigo sem versão
  (`opus`) continua gravado e rodando: o campo fica com `status="warning"` e a linha "Sem versão, o
  Claude Code usa a que ele escolher. Escolha a versão exata.", e só o usuário troca. A ordem é nó,
  agente, tarefa, workflow, time.
- **Ferramentas recomendadas** (`Puzzle`; mockup #1541, protótipo `#ferramentas-recomendadas` e
  `#projeto`): o mesmo cartão e a mesma linha no projeto, na tarefa e na subtarefa. A linha tem nome,
  tipo com ícone, origem ("Projeto", "Global do projeto", "Tarefa pai", "Esta tarefa"), chave,
  prioridade (Alta, Média, Baixa) e "Remover". O que não pode mudar fica travado com `Lock`, no mesmo
  lugar; nunca some da linha.
  - Recurso da Pamis (hoje, o servidor MCP `pamis`) vem primeiro em toda lista, com "Da Pamis, sempre
    incluída": não se remove, não se desliga e não muda de prioridade.
  - No projeto a chave é **Global**: ligada, vale em todas as tarefas e aparece travada nelas. Na
    tarefa a chave é **Usar**.
  - Sem lista própria, a subtarefa herda da tarefa pai, que herda do projeto. A lista própria
    substitui as não globais. Mexer numa herdada cria a lista própria com as demais, com aviso e
    "Desfazer"; "Herdar" (`Undo2`) volta atrás. Desligada na tarefa pai chega desligada na subtarefa,
    que pode ligar.
  - Lista própria vazia não existe: remover a última própria volta a herdar, e remover a única
    herdada só a desliga. Tarefa que não usa nenhuma tem todas desligadas, menos as travadas.
    Remover sempre oferece "Desfazer".
  - "Adicionar ferramentas" abre um `Modal` com busca, filtro por tipo, seleção múltipla e prioridade
    (no projeto, também "Global, em todas as tarefas"),
    e avisa antes quando as escolhidas vão substituir as herdadas.
  - Sem o servidor `pamis` no Claude Code, o cartão mostra "O MCP da Pamis não está instalado" com o
    botão "Instalar", que liga o servidor da Pamis e o registra; a falha mostra o motivo e, quando
    ajuda, o comando para copiar. Com o registro antigo, o botão é "Migrar para pamis"; sem o Claude
    Code na máquina, "Ver em Workflows". Ferramenta que saiu da máquina fica na lista com "Não está
    instalada".
  - Lugar no projeto: na coluna lateral e na aba Resumo, entre Resultado desejado e Progresso; nas
    larguras médias, em linha inteira abaixo de Marcos.
- **Entrega de projeto** (`SendHorizontal`; mockup #1578, protótipo `#entregar` e `#entrega-ativa`): o
  projeto vai para um time ou um workflow, e as tarefas rodam sozinhas, uma por vez.
  - **Entregar projeto** é botão padrão no cabeçalho, à esquerda do terminal, e item do menu do projeto
    na lista. Não entra no `⋯` do detalhe, que não repete botão à vista. Projeto não ativo ou com
    entrega aberta deixa a ação desabilitada; a dica diz o motivo, e o cartão Entrega o repete em texto
    quando o projeto não está ativo.
  - **Modal** de 600px com o miolo que rola e o rodapé parado (o mesmo de Exportar e importar pacotes).
    Ordem: destino (`Segmented` Time/Workflow e `Select`), resumo em uma linha ("3 tarefas entram · 1
    espera ser liberada · 2 ficam de fora"), Planejar antes, teto de gasto, acesso total, workflows que
    rodam e as três listas. Decisão e risco vêm antes das listas, que podem ser longas. Lista vazia não
    aparece. Cada tarefa presa ou de fora diz o motivo com ícone e texto (de fora: em Someday, recorrente, de
    outro time ou já entregue).
  - "Planejar antes" é um `Checkbox`, ligado quando nenhuma tarefa pode entrar. O primário diz o que vai
    acontecer: "Entregar 3 tarefas", "Planejar e entregar" ou "Entregar projeto". Recusa troca o resto do
    modal por um `Alert` com o motivo e o primário fica desabilitado. Acesso total lista as pastas em
    mono, com quebra em qualquer ponto, e só libera com a caixa marcada; trocar o destino a desmarca.
  - **Cartão Entrega**, sempre presente, logo abaixo da Próxima ação (`xl+`), em linha inteira acima de
    Marcos (`md` a `lg`) e na aba Resumo (abaixo de `md`). Abaixo de `md`, entrega pausada ou esperando
    resposta mostra um `Alert` com "Ver" no cabeçalho, porque o cartão está em outra aba.
  - Ordem do cartão: destino, aviso, tarefa da vez com o estado da execução, feitas e restantes, gasto e
    teto (`Gauge` e `warning` a partir de 80%), ações e as tarefas que já rodaram, da mais nova para a
    mais antiga (cinco, com "Mostrar todas (N)"). Com espaço, a lista vai para uma segunda coluna.
  - Estados, sempre com ícone e texto e as cores dos status de tarefa: Ativa `CirclePlay` (Executando),
    Aguardando `Hourglass` e Pausada `CirclePause` (Aguardando), Concluída `CircleCheck` (Finalizada),
    Encerrada `Ban` (Inbox). Tentativa pulada usa `SkipForward` (Inbox).
  - Ações: Pausar ou Continuar, no mesmo lugar, e Encerrar…. Depois de falha ou cancelamento, Tentar de
    novo e Pular no lugar de Continuar. O motivo da pausa vem de `pause_kind`, nunca do texto. No teto de
    gasto, o cartão mostra o mesmo campo de teto do modal, com o valor atual, e Continuar só libera com
    um teto maior que o gasto ou com o campo vazio (sem teto). Na pasta não confirmada, o aviso lista as
    pastas pendentes e Continuar só libera com a caixa de acesso total marcada. Nas 50 tarefas, Continuar
    fica desabilitado: encerrar e entregar de novo não repete as já entregues. Projeto fora de Ativo
    desabilita Continuar e Tentar de novo até o status voltar. Desabilitado, o motivo
    fica à vista. Só Encerrar pede confirmação, com o foco em Voltar; pausar, pular e tentar de
    novo são rotina ([NN/g](https://www.nngroup.com/articles/confirmation-dialog/)).
  - Concluída diz que o status do projeto não mudou; quem conclui o projeto é o usuário.
- **Aviso** "Sem próxima ação definida" com "Definir", quando ativo, com tarefas abertas e sem
  próxima.
- **Área principal:** a mesma tabela de tarefas (abas de status, busca, filtros, agrupamento, menu
  de contexto, ações em massa), filtrada pelo projeto, sem a coluna Projeto, com um campo
  "Adicionar tarefa a {projeto}…" no topo (cria em Próximas; resolve E1) e Kanban por status. No
  Kanban do projeto o card **arrasta** para outra coluna e muda o status (as regras de sempre:
  tarefa bloqueada não vai para Executando, finalizar fecha o timer), com a dica "Arraste um card
  para outra coluna para mudar o status." acima; a coluna sob o card ganha borda e fundo primários
  e, vazia, diz "Solte aqui". Teclado: espaço pega o card, setas trocam de coluna, espaço solta.
- **Coluna do Kanban** (todo Kanban): a lista de cards rola dentro da coluna, com altura máxima de
  `max(320px, 100vh − 320px)`, e o cabeçalho fica fixo; assim a barra de rolagem horizontal fica à
  vista sem rolar a página até o fim. O quadro também anda para o lado com `Shift` + rolagem e
  arrastando o fundo (fora dos cards; cursor de mão), e com as setas quando está em foco — em
  tela pequena ninguém depende da barra lá embaixo. A dica do projeto cita os dois atalhos.
- **Sequência** (`ListOrdered`, quarta opção do seletor de visão, só no projeto; `#sequencia` no
  protótipo): a ordem em que as tarefas abertas do projeto devem ser feitas. Sem abas de status,
  busca, filtros nem agrupamento: filtrar esconderia passos. Cada tarefa é uma linha com alça,
  número em mono, `#id` e nome (reticências), chip de status, "Bloqueada" com cadeado, barra
  "feitas/total" das subtarefas, **Subir**/**Descer** e **Tirar da sequência**. A ordem muda
  arrastando, pelos botões ou pelo teclado na alça. O épico abre e mostra as subtarefas numeradas
  na ordem delas, com os mesmos controles (a mesma ordem da aba Relações). A próxima ação tem borda
  e fundo primários e o rótulo "Próxima ação" com ícone. Abaixo, **Fora da sequência** lista as
  outras tarefas abertas, com **Adicionar** (entra no fim) e **Adicionar todas no fim**. Entrar na
  sequência é opcional: tarefa nova nasce fora. Tarefa finalizada sai da lista e as outras sobem;
  reaberta, volta ao lugar. Subtarefa sempre tem número e o mantém depois de finalizada.
- **De onde sai a próxima ação:** a escolhida à mão, enquanto estiver aberta; senão, a primeira da
  sequência que dá para fazer (pula bloqueada, Aguardando e Someday); senão, a de Próximas mexida por
  último. Assim, terminar uma tarefa já traz a seguinte.
- **Coluna lateral (`xl+`):** Próxima ação (nome, status, contextos, Iniciar, trocar por outra
  tarefa; em épico, "Passo n/total" com a primeira subtarefa que dá para fazer, e é ela que o Iniciar
  liga; "Depois" com as duas seguintes da sequência; escolhida à mão com sequência pronta mostra
  "Escolhida fora da sequência." e **Seguir a sequência**), Resultado desejado (editável) e Progresso (barra, abertas, bloqueadas, tempo total,
  prazo). Entre `md` e `lg` os três cards ficam em linha acima das tarefas, e Marcos numa linha
  inteira abaixo deles; abaixo de `md`, abas Tarefas e Resumo.
- **Marcos** (`Milestone`; card logo abaixo da Próxima ação, com "feitos/total" em mono no título e
  **Novo marco** `Plus`): dão início, meio e fim ao projeto. Cada marco tem nome, tipo (Início
  `Rocket`, Desenvolvimento `Milestone`, Fim `FlagTriangleRight`; no máximo um Início e um Fim por
  projeto), data opcional e "o que fica pronto". A lista é um `Timeline` ordenado por tipo e data:
  nome (abre o `Modal` de edição), `Tag` do tipo com ícone, data em mono com "faltam Nd" (âmbar a 7
  dias, vermelho vencido, como o prazo), "· próximo" no primeiro marco aberto (ponto na cor
  primária), barra "feitas/total" das tarefas do marco e o botão **Concluir marco** (`Check`;
  concluído vira `CircleCheck` no tom de Finalizada, nome riscado e **Reabrir** `Undo2`), seguido do
  botão `⋯` (`Ellipsis`) com **Editar marco** (`Pencil`) e **Excluir marco** (`Trash2`,
  `modal.confirm` com quantas tarefas ficam no projeto, sem marco). Concluir é
  manual; com todas as tarefas feitas aparece "Todas as tarefas feitas. Concluir marco". Sem marco:
  texto "Divida o projeto em entregas…" e **Novo marco**. O `Modal` tem Nome, Tipo (`Segmented`;
  Início/Fim tomados ficam desabilitados com tooltip), Data e "O que fica pronto neste marco";
  editar mostra **Excluir** (`Popconfirm`: as tarefas ficam no projeto, sem marco).
- A tarefa entra num marco pela pílula **Marco** (`Milestone`, só em tarefa de projeto com marcos) e,
  na lista do projeto, pelo menu de contexto (Marco ▸). A tabela do projeto ganha **Agrupar por
  marco** (ordem dos marcos, rótulo "nome · Tipo · dd/mm", "Sem marco" por último). Tirar a tarefa do projeto tira do marco.
- Próxima ação passa a ser **escolhida** (hoje é derivada da tarefa `proximas` mais recente). Isso
  pede uma coluna `projects.next_task_id`, com a regra atual como padrão quando estiver vazia.

### Horizontes

A única tela que liga a ação de hoje ao propósito. O redesenho dá a ela o que falta: navegar de um
nível para outro.

- **Escala única:** os seis níveis deixam de ter seis cores soltas. Cada um tem um chip `H0`…`H5`
  numa escala de violeta da marca, mais clara embaixo (ação) e mais escura em cima (propósito):
  claro `#F1EFFF/#4B3BC9` → `#9D8FF5/#170F4D`, escuro `#1E1B33/#B9B0FF` → `#5B4CA8/#FFFFFF`, todos
  com contraste AA. Os níveis são `Card` neutros, sem fundo tingido nem `border-2`.
- **Trilho lateral** (`lg+`): H0 a H5 com o chip; clicar rola até o nível. Não usa âncora de URL
  (o app roteia pelo hash).
- **Filtro por área**, no topo: escolhida uma área, todos os níveis mostram só o que é dela (ações
  de hoje dos projetos da área, projetos, a área, metas). Metas sem área aparecem em todas. Clicar
  num card de área ou numa etiqueta de área liga o mesmo filtro.
- **H0** ações de hoje (abre a task; timer na linha) · **H1** projetos ativos (abre o projeto;
  próxima ação ou "Sem próxima ação"; progresso) · **H2** áreas em cards (emoji, descrição,
  "N projetos · M metas") · **H3–H5** metas, visão e propósito (emoji do nível, área, descrição com
  quebras de linha, "N projetos" em mono ou "Nenhum projeto"). Clicar na meta abre os projetos que
  servem a ela (`/projects?meta=<id>`; resolve E3). A contagem ignora projetos arquivados.
- **Ações:** "+ Adicionar" de cada nível abre o diálogo **já no nível certo** (hoje sempre H3).
  Menu `⋯`/botão direito: área (filtrar, ver projetos, editar, excluir), meta (ver projetos da
  meta, editar, mover para outro nível, excluir). Excluir sempre confirma e diz o que acontece com
  projetos e metas (E6): ao excluir uma meta, os projetos dela ficam sem meta.
- **Concluir meta** (H3–H5): botão `Check` na linha (tooltip "Marcar como concluída") e o mesmo item
  no menu (`CircleCheck`). Com projetos ativos ligados, confirma ("N projetos ativos ainda servem a
  esta meta…; reveja se ainda fazem sentido"): eles continuam ligados. A meta concluída sai da lista
  e da contagem do nível e da área e vai para **Mostrar concluídas (N)** (`Button` link com
  `CircleCheck`, contador em mono) no fim do nível; aberta, a linha fica apagada, sem descrição, com
  o chip "Concluída em dd/mm/aaaa" no tom de Finalizada, e o botão vira **Reabrir** (`Undo2`, também
  no menu, que perde o "Mover para"). Os seletores de meta (Novo projeto, pílula Meta, menu Meta ▸)
  não oferecem meta concluída, salvo a que o projeto já tem, marcada "(concluída)".
- Diálogo de meta com `Segmented` H3/H4/H5; de área com grade de emojis.

### Contextos e tags

Uma tela (`/contexts`, abas **Contextos** e **Tags** com contador; `/tags` abre na aba Tags) com os
mesmos recursos nas duas (C4, D1):

- Uma frase do que é cada um (sem faixa azul), busca, ordenar (mais usados, nome, menos usados),
  "Só sem uso" com contador (limpeza), Cards/Tabela e "Novo contexto"/"Nova tag".
- **Card:** contexto com emoji em quadrado tingido pela cor; tag com o ponto da cor. Nome (tag com
  `#`), "em N tarefas · M abertas" ou "não usado". Clicar abre a lista de tarefas filtrada pelo
  rótulo (E3); sem uso, abre a edição.
- **Tabela:** rótulo, tarefas, abertas, `⋯`.
- **Menu** (`⋯` e botão direito): Ver tarefas · Editar · Mesclar em… · Excluir…
- **Editar/criar** com prévia ao vivo para os dois (hoje só contexto tem), emoji só em contexto,
  paleta `USER_COLORS` (§3.2). Nome repetido é recusado com a dica de usar Mesclar.
- **Mesclar** vale para tags e, agora, para contextos (novo): diz quantas tarefas passam e que o
  rótulo de origem deixa de existir.
- **Excluir** confirma citando o uso, no modelo da exclusão de tag de hoje (D3).

### Configurações

Mesmo esqueleto das outras telas, com navegação própria porque são muitas seções:

- **Navegação interna** (232px, fixa ao rolar): busca de configuração no topo (filtra por nome e
  palavras-chave, como "tema", "worklog", "porta"); grupos **Aplicativo** (Geral, Aparência, Fluxo de
  trabalho, Feed, Terminal, Arquivos, Backup) e **Integrações** (Notion, Google, Jira, Servidor MCP, Ditado (Handy)),
  e Sobre no fim. Integração mostra um `Badge` de estado (conectado, desligado, erro) com o texto no
  tooltip. A seção aberta fica salva. Abaixo de `md` a navegação vira um `Select` agrupado. O
  conteúdo da seção tem largura máxima de 780px.
- **Cabeçalho da seção:** ícone em quadrado `primarySoft`, título, `Tag` neutra de estado com o
  ponto do `Badge` (integrações) e uma frase do que a seção faz.
- **Linha de ajuste** (`SettingRow`): título e descrição curta à esquerda, controle à direita
  (`Switch`, `Select`, `Segmented`, `InputNumber`, botão). Quebra para baixo quando falta espaço.
  Linhas relacionadas ficam num `Card` com título ("Inicialização", "Time leak").
- **Guias de configuração** (Notion, Google) usam `Steps` vertical com o passo atual, campos dentro
  do passo e "Marcar como feito" nos passos manuais. Com a integração conectada, o guia fica num
  `Collapse` para trocar credenciais. No Google o guia é só do cliente próprio e fica sempre no
  `Collapse` "Avançado".
- **Google** é uma ação só: o app traz o próprio cliente OAuth e a seção abre com "Conectar com
  Google" (primário; abre o navegador, entra na conta e libera a agenda). Conectado, o card **Conta
  Google** mostra o e-mail e "Desconectar" (confirma e diz que as tarefas já enviadas ficam na
  agenda), e o card **Permissões** lista Agenda e Google Drive, cada uma com `Tag` "Permitida" ou o
  botão "Permitir" (pede só aquela permissão). Com o Drive permitido, a linha diz que as notas vão para a pasta
  Pamis e traz "Abrir pasta" (`ExternalLink`). Tirar uma permissão é desconectar. Com a agenda
  permitida, o card **Agenda Pamis** traz "Sincronizar automaticamente" (`Switch`) e
  "Ressincronizar". O guia antigo, com
  cliente próprio, fica num `Collapse` "Avançado: usar um cliente OAuth próprio"; a tela não explica
  OAuth nem o aviso do Google fora dele.
- **Confirmações** destrutivas (restaurar backup, regenerar token, limpar Notion) dizem o que
  acontece e o que não acontece.
- **Servidor MCP:** o card Servidor traz o `Switch` e a linha "Nome do servidor" com a `Tag` mono
  `pamis`; o comando de registro usa `pamis` e registra a ponte stdio local (não leva o token: a
  ponte lê porta e token a cada chamada, então regenerar o token não derruba o registro). Entre as
  duas, a linha **Modo código** (`Switch`, desligado por padrão) com a ajuda "O assistente junta
  várias operações da Pamis num passo só. Vale na próxima sessão do cliente."
  Mudar mostra `message` "Modo código ligado/desligado. Vale na próxima sessão do cliente."; não
  há botão de reconectar nem texto sobre a rota. Ligado, logo abaixo vem a linha **Mudanças feitas
  pelo assistente** (ajuda "O que o assistente pode fazer sem perguntar. Vale na próxima sessão do
  cliente."), com duas opções no padrão de cartão de escolha das Permissões do workflow
  (`radiogroup`, uma por linha): **Pedir aprovação (padrão)** (ícone `ShieldCheck`, "O assistente
  consulta à vontade e pede a sua aprovação antes de criar, mudar ou apagar algo.") e
  **Automático** (ícone `Zap`, "O assistente consulta e muda o que precisar, sem pedir a cada
  vez."). Embaixo, em texto secundário com o ícone `Lock`: "Nos dois modos, a Pamis não aceita
  pasta do sistema como pasta de trabalho, e os workflows pedem a sua permissão antes de apagar
  pastas ou mexer no histórico do git." Trocar mostra `message` "Pedir aprovação para mudanças.
  Vale na próxima sessão do cliente." ou "Automático. Vale na próxima sessão do cliente.". Grava
  `codeModePermission` (`perguntar` | `automatico`). A tela não fala em `execute`, ferramentas nem
  permissões salvas: diz só o efeito. Com o Modo código desligado, a linha some (a escolha só vale
  nele; o padrão já é o seguro, e ligar o modo mostra a linha na hora). Esta linha substitui o
  `Alert` "Permissões salvas por ferramenta não valem neste modo" do primeiro desenho. Quando o
  app encontra o registro antigo (`crafytask` ou `ticktask`) no Claude Code, a seção abre com um `Alert` `info` "O Claude Code ainda usa o nome
  antigo", que explica que migrar regrava o registro como `pamis` com a mesma porta e o mesmo token,
  pede para trocar o nome nos outros clientes MCP e traz o primário "Migrar para pamis". Migrado,
  vira um `Alert` `success` fechável "Claude Code migrado para pamis" lembrando os outros clientes;
  com falha, um `Alert` `error` com o erro, o comando `claude mcp remove crafytask --scope user` e
  "Tentar de novo" (em `loading` enquanto tenta). Sem registro antigo, nenhum alerta.
  No card Registrar no Claude Code, entre o comando e "Regenerar token", a linha **Contexto
  automático** (`Switch`, desligado por padrão) com a ajuda "O Claude Code já começa sabendo em qual
  tarefa você está e não perde o fio quando a conversa é resumida. Vale na próxima sessão." Mudar
  mostra `message` "Contexto automático ligado/desligado. Vale na próxima sessão do Claude Code.". Se o
  arquivo de configurações do Claude Code estiver inválido, o `Switch` continua desligado e a linha
  ganha, em texto de erro de 12px com `role="alert"`: "Não foi possível ligar: o arquivo de
  configurações do Claude Code está com erro. Corrija o arquivo e ligue de novo." Se a falha for ao
  desligar, o `Switch` continua ligado e a `message` de erro diz "Não foi possível desligar: o arquivo de
  configurações do Claude Code está com erro."; sem permissão para gravar, "Não foi possível mudar o
  arquivo de configurações do Claude Code." A tela não fala em hooks nem no caminho do arquivo. A linha não depende do `Switch` do servidor.
- **Sobre:** card **Aplicativo** com a logo (28px), "Personal Action & Mind Inbox System" e o link
  "O que mudou com o nome novo" (reabre o aviso de migração, §1.1), acima do card Versões.
- **Seções novas:** **Aparência** (tema Sistema/Claro/Escuro com miniaturas montadas dos tokens, sem
  hex, e densidade) e **Fluxo de trabalho** (jornada diária, início da semana, níveis e repetição do
  time leak, faixa de horas do calendário, os quatro avisos de prazo, intervalo do envio das notas
  ao Notion), guardadas no banco (`app_prefs`) e lidas pelo main e pelo renderer. Também novos:
  alterar o atalho da captura (em Geral) e backup automático (em Backup: diário, guarda os 14
  automáticos mais recentes e nunca apaga os manuais; desabilitado sem pasta).
- **Gravar um atalho:** uma linha só, com as teclas atuais e o botão "Definir atalho". Ao clicar, o
  botão vira primário com "Pressione as teclas…" (`aria-pressed`) e a descrição da linha diz o que
  fazer; a combinação vale com dois modificadores ou Super (Ctrl+C, Alt+F4 e Ctrl+Shift+C/V/Z… são
  recusados, e a descrição fica `error` com a regra). `Esc`, `Tab` ou tirar o foco cancela. Definir
  já deixa o atalho valendo, seja qual for o sistema; a tela não explica o mecanismo. Se o atalho
  salvo não está valendo, uma `Tag` `warning` "Inativo" fica ao lado das teclas.
- **Arquivos** (mockup #1050): card **Explorador de arquivos** com a linha "Mostrar a aba Arquivos
  nas tarefas" (`Switch`, ligado por padrão). Desligado, a aba some do detalhe de todas as tarefas
  (a aba Git fica) e a descrição da linha diz isso; ligar ou desligar dá uma `message` curta.
- **Ditado (Handy)** também é uma ação por vez: card **Handy** com "Instalar" (primário) sem
  instalação, o `Progress` do download ao instalar, a versão em mono e "Procurar atualização" (vira
  "Atualizar", primário, com versão nova) depois, e o `Switch` "Ditado por voz"; card **Atalho** com
  a linha "Ditar" no mesmo gravador de atalho (o da captura e o do ditado se recusam); card
  **Modelo, microfone e idioma** com "Abrir o Handy". O que depende de instalar ou ligar fica
  desabilitado com tooltip dizendo o que falta. A tela não explica como o texto chega ao campo.

### Cadernos

Anotações livres no molde do OneNote: caderno → seção → página, com até 2 níveis de subpágina.
Variante de altura total (§5), em colunas que ocupam a altura da área, sem rolar a página:

- **Coluna de cadernos** (248px, a partir de `lg`): busca nas páginas no topo (`AutoComplete` com
  título, caderno › seção e um trecho; o título que bate vem primeiro), `Menu` com os cadernos
  (ícone `BookOpen` na cor do caderno) e "Novo caderno" no pé. Cada caderno tem `⋯` no hover e o
  mesmo menu no botão direito: Sincronizar com o Notion, Exportar em Markdown, Enviar ao Google
  Drive, Editar, Mover para
  cima, Mover para baixo, Excluir. Arrastar o caderno também reordena. Abaixo de `lg` a coluna vira
  uma barra: `Select` do caderno (com "Novo caderno" no fim da lista), `⋯` e a busca.
- **Seções** em `Tabs` `editable-card` acima das páginas e do editor: ponto na cor da seção e nome,
  `+` cria, `⋯` à direita e botão direito na aba (Editar, Mover para a esquerda, Mover para a
  direita, Excluir). Arrastar a aba reordena. Soltar uma página numa aba move a página, com as
  subpáginas, para o fim daquela seção; a aba ganha um contorno tracejado enquanto a página está
  por cima.
- **Páginas** num `Tree` (card de 280px com "Páginas" e "Nova página"): linhas-guia, subpáginas
  recolhíveis, arrastar entre páginas reordena e soltar sobre uma página a torna subpágina; a
  soltura que passaria de 2 níveis não é aceita. Cada linha tem "Nova subpágina" e `⋯` no hover, e
  o mesmo menu no botão direito: Nova subpágina, Promover, Tornar subpágina da anterior, Mover para
  cima, Mover para baixo, Mover para a seção ▸, Excluir. Tudo que se faz arrastando tem caminho
  pelo menu. Página sem título aparece em itálico, em `colorTextTertiary`. Abaixo de `md` a árvore
  vai para um `Drawer` aberto pelo botão "Páginas".
- **Editor** no molde do detalhe da tarefa: título grande sem borda (salva sozinho), "criada ·
  editada" em mono, abas Notas e Desenho, ações das notas e **Modo foco**, o mesmo da tarefa sem o
  timer. O Modo foco substitui os antigos Maximizar e Zen da página. As ações diferem da tarefa:
  a página **exporta uma vez**, pelo diálogo de salvar `.md` (`Download`), em vez de manter um
  arquivo atualizado a cada salvamento; ao lado, Salvar e sincronizar com o Notion e Google Drive,
  que na página também só envia quando clicado.
- **Cor** de caderno e seção na paleta fixa de dez (§3.2), no mesmo modal de nome e cor
  ("Novo caderno", "Editar caderno", "Nova seção", "Editar seção"). Cada amostra tem nome
  ("Cor azul"), não o hex.
- **Vazios** com `Empty` e o próximo passo: sem caderno ("Novo caderno"), sem seção ("Nova
  seção"), seção sem página ("Nova página").
- **Excluir** confirma com o que vai junto e quantos (seções, páginas, subpáginas, com notas,
  imagens e desenhos) e o que não acontece: as tarefas não mudam e menções `@` às páginas ficam sem
  destino. No Notion, as páginas vão para o arquivo só com o envio automático ligado.
- A árvore de páginas e o editor ficam cada um num `RegionBoundary` (os editores de notas e de
  desenho já têm o seu).

### Memória

Fatos curtos que os agentes precisam saber e o código não mostra. Substitui o caderno "Memória dos
projetos". Protótipo `#memoria`.

- **Duas abas:** Fatos e Para revisar, cada uma com contador. O contador do menu é o de Para revisar.
- **Fatos:** tabela ou cards (só cards abaixo de `md`), em dois grupos: Fixados e Outros fatos. Filtros por
  texto, projeto, tipo e situação (a conferir, sem prova, nunca úteis).
- **Tipo** (Regra `Scale`, Armadilha `TriangleAlert`, Decisão `Signpost`) tem ícone e texto, sem cor: cor fica para o
  que pede ação.
- **A conferir** (`FileClock`, âmbar): um arquivo citado mudou ou sumiu, ou o fato foi esquecido: sem fixar, 90 dias sem edição
  do texto, confirmação ou nota útil de um agente. Ser entregue não conta. O aviso acima da lista (N fatos para conferir) filtra
  esses fatos; no detalhe, o motivo (o do arquivo tem prioridade) e Ainda vale ou Corrigir. Ainda vale tira do fato o arquivo que sumiu e também confirma o fato sem prova.
- **Sem prova** (`CircleDashed`, neutro): gravado por agente sem prova. O detalhe oferece Confirmar.
- **Detalhe e formulário** no mesmo Drawer: onde vale, de onde veio, uso e o texto anterior com data e motivo.
- **Para revisar:** lista separada por linha, sem card. Aceitar, Editar ou Recusar; mostra em quantos dias a sugestão expira.
  Origem com ícone e texto: Achado comprovado (`BadgeCheck`), Decisão de um checkpoint (`Signpost`) e Correção sua (`UserRound`).
  Decisão e correção aceitas ficam com a origem Você.
- **Fato parecido:** mostra o antigo e pede Trocar o antigo ou Guardar os dois, na revisão e no formulário.
  Se o antigo vale para todos os projetos, a caixa diz isso e o novo também vale. Campo vazio não apaga sinônimos,
  pasta nem arquivos do antigo.
- **Vale para:** num fato novo sem filtro de projeto, o campo começa vazio e é obrigatório. Fato de projeto apagado
  mostra Projeto apagado (`FolderX`) e não vale para nenhum.
- **Também chamado de:** sinônimos do fato, em texto no detalhe e em tags no formulário. A busca procura neles também.
- Mudar o texto passa a origem para Você; mudar só tipo, lugar ou fixado mantém a origem.
- Texto com senha ou token não é salvo; o erro fica no campo.

### Grafo

Relações entre projetos, tarefas, fatos, páginas de caderno e arquivos. Protótipo `#grafo`. Usa o canvas do editor de workflow, só leitura.

- **Dois níveis:** Projetos (um nó por projeto, com o número de tarefas abertas; a ligação mostra quantas relações há
  entre os dois) e Tarefas (tarefas, fatos, páginas e arquivos, agrupados por projeto numa moldura com o nome). Duplo clique ou
  Ver as tarefas abre o projeto; Ver os dois juntos abre dois projetos ligados.
- **Nós:** tarefa com o ícone e a cor do status; fato com `Brain`, na cor primária; arquivo com `File`, quadrado; página com
  `NotebookText`, canto esquerdo reto como a lombada de um caderno. Página que cita um projeto só fica na moldura dele; com
  vários ou nenhum, na moldura Fora de um projeto. O painel mostra o caderno e a seção.
  Arquivo só aparece se uma tarefa ou um fato do filtro o usa. Fato de projeto apagado fica em Fora de um projeto e o
  painel diz Projeto apagado.
- **Ligações:** cada tipo tem traço próprio e a seta diz o sentido. A legenda mostra só os tipos visíveis. Estar no
  mesmo projeto é a moldura, nunca uma linha. Duas ligações do mesmo par saem lado a lado. Mais de 12 tarefas na mesma
  branch ou PR ligam-se a uma só, e o painel diz que ela não é a principal.
- **Filtros:** projetos (vários), tipos de nó, tipos de ligação e Só tarefas abertas, que começa ligado. Projeto grande
  mostra no máximo 150 nós de cada tipo (tarefas, fatos e páginas mexidos por último, arquivos com mais ligações) e um
  aviso diz quantos havia.
- **Nó escolhido:** o resto esmaece. O painel lista as relações, abre a tarefa ou o fato, mostra só o que está perto (1 a
  3 passos, sempre a partir do nó escolhido) e acha o caminho até outro nó. Painel ao lado a partir de `xl`; abaixo, Drawer.
  Com Só tarefas abertas ligado, diz quantas finalizadas ligadas ao nó estão escondidas, com Mostrar finalizadas.
- **Mover:** arrastar fundo e nós, roda do mouse para zoom, setas, `+`, `-` e Shift+1. Longe, os rótulos somem e o nome
  da moldura cresce. O zoom vai até 10%.
- **Lista:** as mesmas ligações em tabela, mais os nós sem ligação, para teclado, leitor de tela e janela estreita. De 100 em
  100, nas duas partes.
- **Voltar à tela** com o app aberto traz nível, filtros, visão e nó escolhido; Ver no grafo vence o que estava guardado.

### Arquivo

Arquivar tira a tarefa de todas as listas sem apagar nada. A tela deixa de ser a "Arquivo Morto"
de cartões sem ação e vira uma **tabela de tarefas arquivadas** (`listTasks` com `archived: true`),
no molde da tabela de tarefas: as mesmas linhas de grupo, menu no `⋯` e no botão direito, seleção e
barra flutuante (`FloatingActionBar`), com as colunas próprias do arquivo abaixo (C3, D2).

- **Topo:** uma frase do que é arquivar e onde ficam os projetos arquivados (Projetos →
  Arquivados, com link), e o total em mono ("12 tarefas · 21h 17min registradas").
- **Filtros** numa linha: busca por nome ou `#id`, projeto (inclui "Sem projeto"), status que a
  tarefa tinha ao ser arquivada, "Arquivada em" (30 dias, 90 dias, último ano), ordenar
  (arquivadas por último, nome, mais tempo) e agrupar (por mês, padrão; por projeto; nenhum).
  Os grupos são as mesmas linhas de cabeçalho da tabela de tarefas.
- **Tabela:** ID, Tarefa (abre a tarefa **só leitura**, com a faixa "Arquivada · Desarquivar"),
  Status (o de quando foi arquivada, com tooltip explicando), Projeto, Arquivada em, Tempo e
  "Desarquivar" + `⋯`. Botão direito na linha abre o mesmo menu. Abaixo de `lg`, projeto e data
  descem para baixo do nome.
- **Tarefa arquivada aberta** (pelo Arquivo, pela busca ou por link): o detalhe abre **só leitura**.
  Acima do cabeçalho, a faixa `ArchivedTaskBanner` (`Alert` informativo com `Archive`): "Arquivada em
  DD/MM/AAAA · só leitura", a frase "Notas, desenho, campos e timer ficam travados. Desarquive para
  editar; a tarefa volta ao status que tinha." e o botão **Desarquivar** (`ArchiveRestore`). Ficam
  travados nome, descrição, status, pílulas, notas, desenho, os campos do inspetor e o timer
  (Iniciar e Finalizar desabilitados); continuam ativos voltar, as abas, o menu `⋯` (Desarquivar,
  Copiar `#id`, Excluir) e exportar as notas. Desarquivar libera a tela na hora.
- **Desarquivar** devolve a tarefa ao status que tinha e mostra "Desfazer" na mensagem. **Excluir
  de vez** confirma com o tempo de sessões que vai junto e avisa do Notion e do Google. Toda
  confirmação de exclusão de tarefa (aqui, no detalhe, na lista e na revisão) e o Limpar o arquivo dizem
  quantas execuções de workflow ainda não encerradas serão canceladas, só quando há alguma.
- **Ações em massa:** a mesma barra flutuante da lista, com Desarquivar e Excluir de vez.
- **Limpar o arquivo** (novo, no `⋯` da barra e num `Alert` quando há tarefas arquivadas há mais de
  um ano): `Modal` com "arquivadas há mais de 3 / 6 / 12 / 24 meses", a contagem que vai sair e a
  dica de fazer backup antes. Uma confirmação só, em vez de uma por tarefa.
- **Vazio:** "Nada no arquivo" e como arquivar; com filtros, "Limpar filtros".
- **Backend novo:** coluna `tasks.archived_at` (gravada ao arquivar, limpa ao desarquivar), filtros
  e ordenação no SQL (`listTasks` com `archived`, `archivedBefore`, `archivedAfter`) e exclusão em
  lote por idade.

### Hoje

O plano do dia é o "plano específico" que libera a mente (Masicampo e Baumeister 2011): o que
fazer hoje e em que ordem.

- **Card "Plano de {dia da semana}, {data}"**: lista densa (`size="small"`), sem arrasto nem alça,
  cada linha com nome (abre a tarefa), chip de status, projeto e, à direita, a hora do prazo ou o
  tempo em mono. A ordem é automática: tarefas com horário (`scheduled_time`) primeiro, pela hora,
  com a faixa `09:00–10:30` (relógio + mono) na linha de baixo, antes do status; depois as de prazo
  com hora, pela hora; o resto pela ordem do `plan_day` do MCP, quando houver, e pela data de
  criação. Para mudar a ordem, dê horário à tarefa. Sem espaço extra no topo do card.
  No cabeçalho do card, a carga planejada contra a jornada: `Progress` fino e curto (~96px) seguido
  de "6,5h de 8h"; a barra não ocupa uma linha própria no corpo. Abaixo de `sm`, a barra encolhe e
  "passa da jornada" vira tooltip, para o título caber. A carga é a soma dos blocos de tempo do
  dia, a mesma conta do calendário (`plannedMin`). Passou da jornada: âmbar e "passa da jornada",
  nunca vermelho (aviso, não alarme).
- **Card "Semana"** ao lado (abaixo de `lg`, embaixo): um `Progress` por dia com as horas
  planejadas; hoje em negrito; dia acima da jornada em âmbar.
- **Vazio:** "Nada planejado para hoje." e a dica "Na lista de tarefas, use **Hoje** (botão da linha
  ou do menu ⋯) para trazer tarefas para cá.", com o botão **Ir para Tarefas** (D5).
- A jornada vem das preferências (Configurações → Fluxo de trabalho; padrão 8h).

### Calendário

O calendário é onde a próxima ação ganha hora: o _time blocking_ que Masicampo e Baumeister (2011)
mostram liberar a mente. Ele junta o plano (blocos), o compromisso (tarefa com horário), o prazo e
o que de fato aconteceu (sessões do timer) na mesma grade.

- **Barra da tela:** Hoje, `‹ ›`, o período como botão que abre um `DatePicker` para pular de data,
  `Segmented` Dia / 3 dias / Semana / Mês / Agenda, "Mostrar" e **"Novo bloco"** (primário na cor
  do tema; sai o azul exclusivo desta tela). Visão inicial por largura: Semana a partir de `lg`,
  3 dias em `md`, Dia abaixo disso. Abaixo de `md` o `Segmented` de visão vira `Select`. O
  calendário ocupa a largura toda do conteúdo (variante de largura total do `PageContainer`).
  A URL pode abrir a tela numa visão e numa data (`?visao=semana&semana=AAAA-MM-DD`); é assim que
  a revisão semanal leva à semana que passou e à Agenda das próximas duas semanas.
- **"Mostrar"** é ao mesmo tempo filtro e legenda (corrige D4): Blocos de tempo, Tarefas com
  horário, Agendadas sem horário, Prazos, Sessões registradas e Fins de semana, cada um com a
  amostra do que aparece na grade, mais a chave dos ícones (urgente, prioridade, time leak, Google).
- **Painel "A agendar"** (novo, à esquerda): aberto por padrão a partir de `xl`, fechado com botão
  para abrir em `lg`, `Drawer` abaixo de `lg`. Lista as tarefas em Próximas e Executando sem bloco
  nos dias visíveis, com busca, projeto, energia e prazo. Arrastar para a grade cria
  um bloco de 1h na hora em que soltou; o `+` reserva 1h num dia escolhido. Vazio diz "Toda
  próxima ação tem tempo reservado".
- **Cabeçalho do dia:** dia da semana, número (hoje em círculo da cor primária) e um medidor fino
  das horas em blocos contra a jornada das configurações. Passou da jornada, o medidor fica âmbar
  e o tooltip diz "passa da jornada" — aviso, não alarme. Clicar no dia abre a visão Dia.
- **Faixa "Dia":** agendadas sem horário (chip com ponto do projeto) e prazos (bandeira, borda
  tracejada; âmbar no dia, vermelho só se venceu; mostra a hora do prazo quando tem). `+N` abre um
  `Popover` com o resto. Arrastar um chip para outro dia reagenda ou move o prazo.
- **Grade:** faixa de horas das configurações; o padrão é o dia inteiro, 00:00–24:00, com a régua
  em 24 horas como no Google Calendar (rótulos de 01:00 a 23:00, nenhum na meia-noite das pontas,
  para nada ficar cortado). 48px por hora (40 no compacto), snap de 15 minutos, linha de hora em `border`, fim de semana em `bg`. A linha do agora é da cor
  primária (vermelho é só para erro) e a tela abre rolada até ela. Rola dentro do próprio card, com
  cabeçalho e faixa "Dia" fixos.
- **Bloco de tempo:** fundo `calBlock` com borda `calBlockBorder` (§3.1), ponto do projeto, ícone da
  categoria quando não é normal, nome, horário em mono e ícone do Google quando está na agenda
  Pamis. Time leak usa a escala de time leak de três níveis (a única semântica que pinta fundo).
  Tarefa concluída fica apagada e riscada; a que está rodando ganha o ponto pulsante. A cor do
  projeto nunca vira fundo.
- **Tarefa com horário** (`scheduled_time`–`scheduled_end_time`): mesmo formato, fundo `surface`,
  borda forte e ícone de calendário — é compromisso, não reserva.
- **Sobreposição:** blocos que se cruzam dividem a largura da coluna lado a lado.
- **Sessões registradas** (novo): uma faixa de 4px na borda direita da coluna para cada sessão do
  timer, tracejada enquanto roda. Planejado × feito lado a lado, sem julgamento.
- **Editar direto na grade** (novo): arrastar o bloco ou a tarefa com horário move (inclusive para
  outro dia), a alça de baixo muda o fim, clique abre um `Popover` com tarefa, projeto, status,
  `TimePicker.RangePicker`, duração, "Iniciar timer", "Abrir" e excluir. Botão direito: abrir,
  iniciar timer, repetir no dia seguinte, excluir. Teclado: Enter abre, Delete exclui. Exclusão
  mostra "Desfazer" na mensagem. Excluir, repetir e o botão direito são só do bloco: a tarefa com
  horário é compromisso, e tirar o horário é na própria tarefa.
- **Criar:** clicar num espaço vazio abre o `Modal` "Novo bloco de tempo" já com dia e hora (1h),
  com busca da tarefa e duração calculada.
- **Mês:** semana começando na segunda (configuração "início da semana"), número do dia como botão
  que abre o Dia, "N · Xh" em mono (tooltip com os horários) no lugar do selo laranja, chips de
  agendadas e prazos arrastáveis, `+N mais`. Hoje só no círculo do número, sem pintar a célula.
  Soltar uma tarefa de "A agendar" num dia reserva 1h às 09:00, como o `+` do painel.
- **Agenda:** lista dos próximos 14 dias com algo marcado, por dia: agendadas, prazos e blocos com
  horário. É a visão acessível e a melhor no celular.
- **Vazio:** dias sem nada mostram uma dica sobre a grade ("clique ou arraste de A agendar").
- **Backend novo:** sessões por intervalo de datas para a grade, mover/redimensionar bloco
  (`timeBlock:update` já existe), jornada, faixa de horas e início da semana das configurações.

### Revisão semanal

A revisão é o hábito que mantém o sistema confiável (Heylighen e Vidal 2008). A tela deixa de ser
um checklist de marcar e vira um **fluxo guiado**, em que cada passo traz a lista que ele revisa e
as ações para resolver ali mesmo (E5).

- **Três fases, dez passos** (a estrutura de David Allen):
  - **Clarear** — Coletar itens soltos · Processar o Inbox · Esvaziar a cabeça (novo, com lista de
    gatilhos);
  - **Atualizar** — Revisar próximas ações · Olhar a semana que passou (novo) · Olhar as próximas
    duas semanas · Revisar aguardando · Revisar projetos;
  - **Criar** — Revisar someday · Pensar adiante.
- **Antes de começar:** cartão com dias desde a última revisão, as três fases e **um** botão
  primário "Começar revisão" (some o botão duplicado do cabeçalho, B3). Ao lado, "Ritmo": as últimas
  12 semanas em quadrados (com ou sem revisão) e o texto "9 de 12 semanas". Sem contador de
  sequência e sem vermelho por semana perdida (Kim et al. 2016). Embaixo, "Como está o sistema" com
  os mesmos `HealthCard` do dashboard (mesmos tons) e o histórico em `Table` paginada; a linha abre
  um `Drawer` com os passos feitos e pulados e as notas.
- **Durante:** cabeçalho com "Revisão da semana", há quanto tempo começou, progresso `N/10` e
  "Pausar". À esquerda, trilho com um `Steps` vertical por fase; clicar num passo vai até ele, e o
  passo pulado mostra "Pulado". No centro, o card do passo: fase e número, título, a pergunta do
  passo, o conteúdo e o rodapé com "Anterior", "Pular" e **"Concluir passo"** (primário,
  `Ctrl+Enter`). "Abrir a tela" no cabeçalho do card leva à tela completa e a revisão continua de
  onde estava. À direita (a partir de `xxl`; abaixo do card antes disso): "Sistema nesta revisão",
  com cada indicador no começo → agora, e "Notas da revisão", salvas sozinhas.
- **O que cada passo traz:**
  - Coletar, Esvaziar a cabeça, Semana que passou e Próximas semanas: um campo de captura (Enter
    manda para o Inbox) e a lista do que foi capturado nesta revisão. Semana que passou mostra
    também as sessões, as tarefas concluídas e os eventos dos últimos 7 dias (usa a consulta por
    intervalo da F4-b1);
  - Processar o Inbox: cada item com Próxima, Aguardando, Someday, Feito (< 2 min) e Excluir
    (que confirma antes, como nos outros passos); vazio vira "Inbox zero" em tom positivo;
  - Próximas ações e Aguardando: ordenadas pela mais parada, com chip âmbar "parada há N dias"
    acima do limiar (14 e 7 dias); Aguardando mostra de quem se espera e tem "Recebi" e "Cobrar"
    (cria a ação de cobrança no Inbox);
  - Projetos: próxima ação de cada projeto ativo; sem ela, um `Select` define uma das tarefas
    abertas como próxima; menu para mover para someday ou concluir;
  - Someday: tarefas e projetos someday com "Ativar";
  - Pensar adiante: texto livre, uma ideia por linha, "Mandar para o Inbox" e atalho para
    Horizontes.
- **Fechar a revisão:** resumo (Inbox no começo → agora, coletados, processados, projetos com
  próxima ação nova, cobranças, tarefas tiradas das listas), duração e os passos sem marcar.
  Dá para concluir com passos sem marcar: só passo pendente pede confirmação, que diz que ele fica
  registrado como pulado ("uma revisão parcial vale mais que nenhuma"). O histórico guarda passos feitos e pulados.
- **Retomar:** a revisão em andamento fica no banco. Sair da tela ("Abrir a tela" ou a sidebar) e
  voltar cai de novo no passo em que estava. Pausada, ou ao abrir o app de novo, a entrada mostra um
  `Alert` "Revisão em andamento · N de 10 · próximo: …" com "Retomar" (primário) e "Descartar"
  (confirma, e avisa que o que mudou nas tarefas continua mudado).
- **Lembrete:** o ponto âmbar no item da navegação aparece só depois de 7 dias sem revisão.
- **Responsivo:** trilho a partir de `lg`; abaixo disso, um `Select` agrupado por fase com ✓ e –
  no lugar do trilho. As ações das linhas mostram texto a partir de `lg` e só ícone com tooltip
  abaixo.
- **Backend novo:** `checklist_state` guarda `done` ou `skipped` por passo. As chaves dos oito
  passos antigos migram para as dez novas (`collect`, `inbox`, `mind`, `next`, `past`, `upcoming`,
  `waiting`, `projects`, `someday`, `creative`); revisão antiga aparece no histórico sobre 8.
  Também: contadores da sessão, o passo atual (para retomar), o retrato dos indicadores no início
  (`start_health`, base do "Sistema nesta revisão"), a semana que passou (`review:pastWeek`),
  descartar a revisão em andamento, data da última mudança de status para "parada há N dias", e a
  revisão concluída com passos pulados. Dados em `docs/ui/07-revisao-semanal.md`.

### Dashboard

O dashboard responde duas perguntas, nessa ordem: **o sistema está em dia?** e **para onde foi o
tempo?** Toda métrica abre o que ela conta (E4). Base: NN/g (comprimento e posição leem melhor que
área e ângulo), Kim et al. 2016 (enquadramento neutro), Mark et al. 2014 (foco varia por hora e dia).

- **Duas seções.** "Agora" mostra o estado atual e não tem filtro. "No período" começa com a linha
  de filtros, e os filtros valem para tudo abaixo dela; nenhum card tem filtro próprio.
- **Saúde do sistema** (Agora): seis cartões clicáveis em grade — Inbox para processar (com o item
  mais antigo e a taxa processada na semana), Projetos sem próxima ação (novo), Projetos parados (>
  7 dias), Aguardando sem resposta (> 7 dias), Prazos vencidos (novo) e Revisão semanal (dias desde
  a última). Ícone num quadrado tingido, com os tons do `HealthCard`: **em dia** usa as cores de
  Executando com `CircleCheck`; **atenção**, as de Aguardando com o ícone do indicador; **erro**, as
  de Urgente, **só** para prazo vencido; **neutro**, as de Inbox, para o que só informa (Someday).
  Valor em 20/600. Cada cartão leva à lista já filtrada (rotas em `HEALTH_TARGETS`, ver Tabela de
  tarefas e Projetos). Os limiares são os mesmos da revisão
  semanal e tudo vem de uma consulta só (`review:healthIndicators`), para as duas telas nunca
  discordarem. A consulta traz oito indicadores: Inbox, sem próxima ação, projetos parados (> 7
  dias), aguardando (> 7 dias), próximas paradas (> 14 dias), prazos vencidos, someday e dias desde
  a última revisão. O dashboard mostra seis (sem próximas paradas e someday); a revisão mostra seis
  (sem projetos parados e a própria revisão). Título e texto de cada indicador são os mesmos nas duas telas
  (`healthItems.ts`), e o ponto âmbar da Revisão na sidebar usa a mesma regra do cartão (mais de 7
  dias de calendário desde a última concluída). "Há mais de N dias" conta da última mudança de
  status, não da última edição.
- **Tarefas abertas por status** (Agora): barras horizontais ordenadas pelo fluxo, chip do status
  ao lado, contagem e %. Substitui o funil, que punha Aguardando como etapa depois de Executando.
- **Filtros** (No período): `Segmented` 7 dias / 30 dias / 90 dias / 12 meses (padrão 30),
  `RangePicker` para período livre e `Select` de projeto. "Exportar PDF" fica na mesma linha e
  exporta o período escolhido. Ao trocar o filtro, o conteúdo fica com 55% de opacidade até os
  dados novos chegarem, sem skeleton e sem pulo de layout.
- **Tempo focado** (o único número herói da tela, 48px, sans, algarismos proporcionais): total do
  período, diferença para o período anterior e média por dia útil. Embaixo, colunas por dia (até
  31 dias), por semana (até 120) ou por mês. Colunas na cor recuada e a atual (hoje, esta semana,
  este mês) na cor primária. Ao lado, três números: tarefas concluídas, sessões de foco e média por
  sessão, cada um com a diferença para o período anterior.
- **Diferenças são neutras.** Seta e texto secundário, sem verde nem vermelho: menos horas não é
  erro (Kim et al. 2016).
- **Barras horizontais ordenadas** no lugar de toda pizza e rosca: "Para onde foi o tempo" (com
  `Segmented` Projeto / Área / Contexto no cabeçalho do card — troca a visão, não filtra), "Tarefas
  com mais tempo" (oito), "Por categoria" e "Por nível de energia". Uma cor só; a identidade vem do
  ponto do projeto, do chip ou do medidor de energia. Cada linha mostra tempo e %, e clicar abre o
  projeto, a tarefa ou a lista filtrada. "Por categoria" mostra "N tarefas" em cada linha e, quando
  time leak passa de 10% do tempo do período, uma frase avisa. "Por nível de energia" mostra a
  média por tarefa.
- **Quando você foca** (novo): heatmap dia da semana × hora (6h–23h) com a escala sequencial, para
  achar os horários bons para tarefas de energia alta. Precisa de consulta nova sobre o início das
  sessões.
- **Constância**: o heatmap anual de hoje, agora com rótulo de mês e de dia da semana, a escala
  sequencial dos tokens e o período do filtro. Hoje fica contornado.
- **Todo gráfico** tem tooltip no hover e no foco do teclado, e um botão "Ver como tabela" no
  cabeçalho do card (acessibilidade e números exatos). Cada card tem `RegionBoundary` próprio.
- **Vazio:** período sem sessão mostra um `Empty` só no lugar dos gráficos, com atalhos "Todos os
  projetos" e "Ver 12 meses". A seção Agora continua visível.
- **Sai do dashboard:** o painel "Em execução agora" (o timer já está no Header e na barra de
  status), o gráfico "Tempo por status" (tempo somado pelo status atual da tarefa não responde
  nada útil) e o título "Dashboard Avançado".
- **Biblioteca:** nenhuma. Colunas, barras horizontais, cartões e heatmaps são HTML com tokens
  (`CHART_COLORS`), o que já dá tooltip no foco do teclado e o "Ver como tabela" sem adaptação. O
  Recharts saiu do projeto na F7-b3.
- **Período livre** vai até 365 dias (o `RangePicker` não deixa passar disso e a consulta recusa).
- **Responsivo:** grade `Row`/`Col` — dois cards por linha a partir de `lg`, herói + números lado a
  lado a partir de `xl` (16/8) e os dois heatmaps em 14/10 a partir de `xl`. No celular os filtros
  ocupam a largura toda e os heatmaps rolam na horizontal dentro do card.

### Janelas auxiliares

Captura rápida e timer flutuante (protótipo: `#janelas`). Seguem o tema e a densidade da janela
principal, com os mesmos tokens e fontes; nada de cor fixa (o timer era sempre escuro, a captura
sempre branca com uma tarja verde). As duas são um cartão `elevated` com borda `borderStrong` e
raio 12 ocupando a janela transparente inteira, sem moldura e sempre no topo. **Sem sombra:** a
janela não tem sobra em volta do cartão para desenhá-la; a borda separa do que está atrás.

- **Captura rápida** (400×140, centrada a 1/3 da altura): cabeçalho de 36px que arrasta a janela,
  com `Inbox` + "Capturar para o Inbox" e o fechar (`X`, botão `text` só com ícone, tooltip
  "Fechar (Esc)"); `Input` "O que precisa ser feito?" (grande; médio na densidade compacta) com
  foco ao abrir; rodapé com `Kbd` "Enter captura · Esc fecha" e o primário "Capturar"
  (desabilitado vazio). Capturado troca o corpo por `CircleCheck` em `success`, "Capturado no
  Inbox" e o texto em cinza (`role="status"`), e fecha sozinha em 1,2 s. Erro mantém o texto no
  campo e troca as teclas do rodapé por "Não foi possível capturar. Tente de novo." em `error`
  (`role="alert"`), sem mudar a altura. Perder o foco ou `Esc` fecha. Cria só o nome, no Inbox.
  **Rascunho** (mockup #1268, aprovado): fechar sem capturar (perder o foco, `Esc` ou o
  app fechar) guarda o texto; ao reabrir, ele volta no campo com o cursor no fim, e o rodapé troca
  as teclas por `PencilLine` + "Rascunho guardado" (`role="status"` só no texto) e o link
  "Descartar" (alvo de 24px), sem mudar a altura. Capturar ou Descartar apagam o rascunho; campo vazio não guarda nada. O texto não some
  porque a janela perdeu o foco: a captura é rápida, não descartável.
- **Timer flutuante** (300px, canto superior direito, aparece ao minimizar ou fechar a janela
  principal com timer rodando): uma linha de 44px por timer, até 5 (depois rola), com o ponto ao
  vivo (`LiveDot`), o nome (um botão sem moldura, focável, que abre a tarefa na janela principal),
  o tempo em Geist Mono tabular 14/600 e pausar (`Pause`, botão `text` só com ícone, tooltip e
  `aria-label` "Pausar <nome>", sem vermelho, como na pílula do header). A linha de time leak ganha
  o fundo do nível, como na lista. Rodapé de 44px em `surface`: "N em andamento", "Pausar todos"
  (só com mais de um) e "Abrir Pamis" (`Maximize2`). Antes do primeiro dado, uma linha
  "Carregando os timers…". Arrasta pelo rodapé e pelos espaços das linhas; o nome e os botões são
  `no-drag` (no Electron, clique em região de arraste não chega ao elemento).

### Feed

Um lugar para tudo o que a Pamis quer contar ou perguntar ao usuário (mockup #1162, épico #1160;
protótipo: o sino no header e `#feed`). Cada entrada é um **item do Feed** (lido ou não lido).
"Notificação do sistema" é outra coisa: o aviso nativo do sistema operacional, ligado ou desligado
por origem em Configurações → Feed. Origens, com ícone lucide: Workflow (`Waypoints`), Time
(`UsersRound`), Prazo (`CalendarClock`), Integrações (`RefreshCw`, com Notion, Jira ou Google
depois do rótulo), MCP (`Cable`: a tool `notify` e as tools do Feed) e Sistema (`Monitor`: desbloqueio, captura rápida,
backup). Pergunta usa `MessageCircleQuestion` e pedido de permissão `ShieldQuestion`, no lugar do
ícone da origem. Cor do ícone: `warning` para pergunta esperando e aviso, `error` só para falha,
`textSecondary` no resto.

**Estados** (chip de ícone + texto, cores dos status de tarefa): Não lido `Mail` (Próximas), Lido
`MailOpen` (Inbox), Aguardando resposta `MessageCircleQuestion` (Aguardando), Respondida
`CircleCheck` (Finalizada) e Expirada `Hourglass` (Inbox; prazo vencido ou execução cancelada antes
da resposta). Itens não lidos e perguntas esperando ficam sempre; lidos e respondidos somem depois
de 30 dias. A pergunta pendente sobrevive ao app fechado.

**Tudo pelo MCP.** Todo recurso do Feed é exposto pelo servidor MCP `pamis`, para o Claude Code ou
qualquer serviço: publicar item (informativo, pergunta Confirmar ou negar, pergunta de texto),
listar e filtrar (origem, estado, busca), marcar como lido ou não lido, ler a resposta e esperar
por ela, responder a uma pergunta quando o usuário pede ao cliente e apagar itens (`delete`, em
duas fases como toda operação destrutiva do MCP, com a mesma regra da pergunta bloqueada abaixo;
o token de passo não apaga). A tool `notify` grava no
Feed além da notificação do sistema. O passo de workflow (token de passo) nunca responde a uma
pergunta nem aprova a própria permissão. O que o MCP faz aparece na tela igual ao que vem do app:
mesma peça, mesmos estados.

**Resposta** (a mesma peça no painel, na tela, na execução e na delegação; só o usuário responde,
no app ou pedindo a um cliente MCP): Confirmar ou negar com Confirmar (primário, `Check`) e Negar (`X`, padrão, não
vermelho); Texto com `TextArea` (2 a 6 linhas, até 2.000 caracteres), "Ctrl+Enter envia" e
Responder (`Send`, desligado vazio); Permissão de ferramenta com a ferramenta e a entrada num bloco
mono com quebra em qualquer ponto, o `Checkbox` "Sempre permitir <regra> neste workflow" e Permitir
(primário, `ShieldCheck`) e Negar; pedido sem regra (comando git ou rm destrutivo, que pede a cada
vez) vem sem o `Checkbox`, e a dica diz isso. Respondida, vira a linha `CircleCheck` "Você respondeu
<resposta> às 16:25"; expirada, `Hourglass` com o motivo. Responder marca como lido e avisa por
`message` que a execução segue.

**Apagar** (#1195): exclusão definitiva, sem lixeira nem desfazer. Sempre com `modal.confirm`:
"Apagar este item do Feed?" ou "Apagar 3 itens do Feed?", texto "O item some do Feed de vez. Não dá
para desfazer." ("Os itens somem…" no plural), Apagar (`danger`) e Cancelar; depois, `message`
"Item apagado." ou "3 itens apagados.". Pergunta aguardando ligada a uma execução não pode ser
apagada, porque a execução está parada esperando por ela: o botão fica desligado com a dica
"Responda ou cancele a execução antes de apagar" e, no lote, ela é pulada (a confirmação conta só
o que apaga e diz quantas ficam) e o aviso vira "2 itens apagados. 1 pergunta esperando resposta
ficou: responda ou cancele a execução.". Pergunta aguardando sem execução (de um cliente MCP)
apaga normal. Não existe "apagar tudo" nem ação por linha na tabela.

- **Painel** (`Drawer` à direita, 420px; tela cheia abaixo de `sm`): título Feed e, no
  `extra`, Marcar todas como lidas (`CheckCheck`) e Configurar o Feed (`Settings2`, abre
  Configurações → Feed). `Segmented` em bloco: Todos, Não lidos e Precisam de você (contas
  em mono; "Para você" abaixo de `sm`). Em Todos, as perguntas esperando ficam no grupo "Precisam de
  você" no topo, e o resto vem agrupado por dia (Hoje, Ontem, "Domingo, 15 de novembro"), do mais
  novo ao mais velho. Item: ícone em quadro de 28px, origem e hora (mono) com reticências, ponto
  primário de não lido, título (um botão, que leva o foco do teclado) e texto em até 2 linhas,
  contexto (workflow, execução, passo, membro, tarefa; números em mono) numa linha com reticências, a resposta quando é pergunta e, empilhados numa coluna à
  direita (o título não perde largura), os botões de ícone Marcar como lido/não lido
  (`MailOpen`/`Mail`) e Apagar (`Trash2`; rótulo acessível "Apagar: <título>"). Na pergunta
  bloqueada, o motivo fica só na dica: a peça de resposta está à vista no próprio item. Cada grupo é uma lista (`role="list"`, itens `listitem`). Não lido tem
  o fundo `primarySoft` (um pouco mais claro no hover) e o título em 600. Clicar no item
  marca como lido e leva ao que gerou (execução, tarefa, time, Configurações). Rodapé: "Lidos e
  respondidos somem em 30 dias" e Abrir o Feed (`ArrowRight`), que abre a tela com o filtro da aba.
  Vazio: `Empty` com o texto da aba ("Nenhuma pergunta esperando você.", "Tudo lido.", "O Feed está
  vazio.").
- **Tela `/feed`** (item Feed no rodapé da sidebar, `Bell`, contador das perguntas
  esperando em `warning`): texto da tela e contas em mono; `Alert` de aviso "3 perguntas esperam sua resposta"
  com Mostrar só elas, quando há pergunta e o filtro não é esse; barra com busca (título, texto e
  contexto), Origem e Status (`Select` com ícone; o status é exclusivo: não lido, lido, aguardando
  resposta, respondida, expirada) e Marcar todas como lidas. Lista no molde do
  Arquivo: `Table` agrupada por dia, seleção com barra em lote (Marcar como lidos, Marcar como não
  lidos, Apagar `danger`; desligado com a dica quando só há perguntas bloqueadas), colunas ícone,
  Item (título com reticências até 640px, em 600 quando não lido, e o texto numa linha), Origem (a
  partir de `lg`; sem ela, a origem vai na segunda linha), Contexto (a partir de `xxl`), Status
  (chip) e Hora (mono); sem ação por linha. Abaixo de `md`, os mesmos itens do painel em lista,
  com o Apagar. Clicar abre o detalhe, em toda largura, num `Drawer` à direita "Item do Feed"
  (440px; tela cheia abaixo de `sm`), só por clique ou pelo `?id=` da rota: nada abre sozinho, nem
  a primeira pergunta esperando, e a tabela não divide a largura com o detalhe. `?id=` de item que
  não existe mais (apagado ou podado) abre o Drawer com `Empty` "Este item não existe mais."; falha
  ao ler esse item mostra o `LoadErrorAlert` "Não deu para carregar o item" (§7).
  Apagar pelo detalhe fecha o Drawer. Detalhe: origem, chip de estado, título (16/600, quebra
  em qualquer ponto), dia e hora, texto, seção Sua resposta (a peça de resposta e uma nota sobre o
  que acontece depois) e seção Contexto (`Field`: Workflow, Execução, Passo, Time, Membro com "modo
  iterativo", Tarefa; Passo leva à execução e Membro ao organograma do time, todos com reticências), e os botões do destino ("Abrir execução #66")
  e Marcar como lido/não lido, com Apagar (`Trash2`, `danger`) no fim da linha; na pergunta
  bloqueada ele fica desligado e a dica também aparece em texto secundário logo abaixo, porque botão
  desligado não recebe foco do teclado. Páginas de 100 itens (filtro e página no SQL), com Mais recentes e
  Mais antigos e o intervalo em mono; página que fica vazia (depois de apagar tudo nela) volta
  uma. Filtro sem resultado: `Empty` com Limpar filtros ("Nenhum item com
  esses filtros").
- **Configurações → Feed** (§8 Configurações): card "Notificação do sistema por origem" com
  um `Switch` por origem (todos ligados por padrão) e a regra fixa "Sempre no Feed" (desligar só
  cala o aviso do sistema); card "Guardar no Feed" com a retenção de 30 dias (informativa) e o
  atalho para os avisos de prazo em Fluxo de trabalho.
- **Texto nunca vaza:** título e texto do item cortam em 2 linhas, origem e contexto com
  reticências e `title`, a entrada da ferramenta quebra em qualquer ponto, e o detalhe quebra o
  título.

### Workflows e Times

Orquestração de agentes do Claude Code (protótipo: `#workflows`, `#catalogo`, `#workflow`,
`#execucao`, `#agente`, `#skill`, `#times`, `#time`, `#wf-icones` e, na tarefa, `#tarefa` e
`#tarefas`). O grupo **Automação** da sidebar traz Times, Workflows e Agentes e Skills. Os itens que cada subtarefa entrega estão na
fase W do `checklist.json`.

**Estados.** Execução e passo usam um chip de ícone + texto com as cores dos status de tarefa, sem
cor nova: Na fila `Clock` e Cancelada `Ban` (cor do Inbox), Rodando `CirclePlay` (Executando, com o
ponto ao vivo), Pausada `CirclePause` (Aguardando), Concluída `CircleCheck` (Finalizada), Falhou
`CircleX` (o par de cores da categoria urgente, o vermelho de erro), Não chegou `CircleDashed` e Recusada `CircleSlash` (cor do Inbox),
Aguardando você `MessageCircleQuestion` (Aguardando; passo parado numa pergunta ou num pedido de
permissão, mockup #1162).
O estado da fila do time numa tarefa segue a mesma regra: Trabalhando, Na fila, Fila parada,
Concluída e Só marcada.

- **Central `/workflows`:** abas Workflows (`Waypoints`) e Execuções (`History`), com o seletor
  de time no topo ("Todos os times", global ou um time), o atalho para Times e o atalho "Agentes e
  Skills" (`Bot`, leva o time escolhido). Workflows em Cards ou Tabela (padrão Tabela, preferência
  persistida): nome, time, gatilho, última execução, execuções em 7 dias, "Rodar" e `⋯` (Abrir,
  Rodar…, Duplicar, Excluir…); o selo "Entrada do time" marca os workflows que rodam ao receber
  tarefa. Na aba Execuções, `#id`, Workflow e o chip de Estado abrem a execução (o chip com
  "Abrir execução #N", como na coluna Última execução). O estado do Claude Code fica
  num popover (binário, versão, login, MCP) e vira `Alert` só quando impede ou vai impedir: não
  encontrado (comando de instalação para copiar, Como instalar, Procurar o binário…, Procurar de
  novo; a tela não explica onde o app procura), login acabando (Copiar comando) e MCP desligado
  (Ligar o MCP).
- **Agentes e Skills `/catalog`** (mockup #1202, task #1166): página própria no grupo Automação,
  com as abas Agentes (`Bot`) e Skills (`Puzzle`, `?tab=skills`) no mesmo padrão das abas da
  central (ícone, rótulo e contador em mono; abaixo de `md` viram `Select`). O cabeçalho leva só o
  seletor de time ("Todos os times", global ou um time; um time mostra os dele e os globais), porque
  agente e skill têm time; o estado do Claude Code fica na central, onde as execuções dependem dele
  (a descoberta lê arquivos e não precisa do binário). Cada aba tem busca, origem (Todos, Pamis,
  Claude Code com `Lock`), "Procurar no Claude Code" (`RefreshCw`, só ícone abaixo de `lg`) e
  "Novo agente"/"Nova skill" (só ícone abaixo de `sm`); sem nenhum item da Pamis, o `Alert` "Nenhum
  agente da Pamis ainda" (ou skill) com o botão de criar. Tabela de agentes: nome com descrição,
  origem, time, modelo, skills, Usado em e `⋯` (Editar ou Ver, Excluir…); de skills: nome, origem,
  time, Agentes que usam e `⋯`. Agentes e skills do Claude Code aparecem sozinhos, só para leitura
  (`Lock`), de `~/.claude`, dos plugins e da pasta dos projetos; os de projeto levam "Projeto
  <nome>" sob o selo, com reticências. Nomes e listas cortam com reticências e dica. Filtro sem
  resultado mostra o `Empty` com "Limpar filtros" (limpa busca, origem e time). Excluir em uso é
  recusado com a lista de onde é usado.
- **Modal Rodar:** entrada livre, task (opcional, só quando o workflow aceita task), pasta, modelo,
  permissão e limites, `Kbd` Ctrl+Enter. Modelo e permissão são os efetivos: o modelo da
  task escolhida vence o do workflow, e campo vazio no workflow herda do time (`effectiveRunSettings`), e o primário só libera depois que o time carrega. Com
  o workflow já rodando, avisa que entra na fila. Acesso total pede um checkbox explícito ("Entendo
  e quero rodar com acesso total") antes de liberar o primário. Se o time do workflow não carrega,
  um `Alert` de erro "Não foi possível carregar o time deste workflow" ("Sem ele não dá para saber
  a permissão herdada. Feche e abra de novo.") fica acima do aviso de acesso total e o primário não
  libera. Rodar abre a página da execução sem mensagem (a navegação é a confirmação); só a que entra
  na fila avisa por `message.info` ("Execução #N na fila: … já tem uma em andamento") e leva à aba
  Execuções.
- **Canvas** (editor, execução e organograma são o mesmo componente, em modo editar ou ler e na
  horizontal ou vertical): fundo `bg` com pontos de 1px a cada 16px em `borderStrong` a 50%, borda
  `border` e raio 12; controles de zoom, ajustar, Organizar (`AlignHorizontalDistributeCenter`, ou
  `AlignVerticalDistributeCenter` em árvore) e travar (`LockOpen`/`Lock`) no canto inferior esquerdo
  e minimapa (168×104) no inferior direito, ambos em `elevated`. No editor, o minimapa pinta cada nó
  com a cor do tipo, tirada da paleta categórica do §3.2 na ordem fixa: Início, Agente, Membro,
  Instrução, Condição e Fim nos seis primeiros slots e Pergunta no sétimo (o vermelho do oitavo fica
  de fora); o Comando, que roda sem modelo, fica no tom neutro da paleta (`muted`). No claro,
  três dessas cores ficam abaixo de 3:1 sobre `elevated`, então cada nó leva contorno de 1px em
  `borderStrong` (1px na tela; 3,5:1 no claro, 3,2:1 no escuro), e a cor nunca é a única pista: o minimapa é
  focável e abre ao passar o mouse ou focar um `Popover` "Tipos de nó" com amostra, ícone e nome de
  cada tipo, e cada nó tem a dica "Tipo · título". O nó selecionado mantém a cor do tipo e ganha
  contorno de 2px em `text`. Na execução e no organograma o minimapa não usa a cor do tipo: o
  selecionado fica na cor primária e os passos que já rodaram em `textSecondary`. Na execução, cada nó
  do minimapa tem a dica "Tipo · título · estado", para a cor não ser a única pista.
  **Forma no minimapa da execução** (mockup P03 #1123): `textSecondary` e `borderStrong` ficam a
  1,9:1 entre si no claro e o selecionado (primária) a 1,1:1 do rodado, então o estado vai na
  forma e a seleção num anel. Passo que chegou (rodou, está rodando ou parou): cheio em
  `textSecondary` (6,8:1 sobre `elevated` nos dois temas). Passo que não chegou: sem preenchimento, só contorno tracejado de 1px em
  `borderStrong` (3,5:1 no claro, 3,2:1 no escuro), o mesmo tracejado do nó que não chegou no
  canvas. Selecionado: mantém a forma do estado na cor primária e ganha um anel de 1,25px em `text`,
  2,5px para fora do nó. O minimapa da execução é focável e, ao passar o mouse ou focar, abre o
  `Popover` "Passos no minimapa" com as três amostras (Chegou, Não chegou, Selecionado); a dica
  "Tipo · título · estado" continua em cada nó, inclusive nos que não chegaram. Nos três (editor,
  execução e organograma), clicar no minimapa leva o canvas até o ponto, no mesmo zoom; o cursor
  vira a mãozinha de clique.
  Travar impede arrastar, ligar e soltar; Organizar continua valendo. Botão direito abre um
  `Dropdown` com o atalho de cada item: no nó Duplicar, Copiar, Abrir agente e Apagar; na ligação
  Apagar; no fundo Colar, Selecionar tudo, Organizar e
  Ajustar à tela. Ligações em `borderStrong` 1,5px; selecionada
  na cor primária; laço tracejado com rótulo "até N×" e as saídas da Condição com "Sim" ou "Não";
  rótulo da ligação num chip `elevated` de 22px. Arrastar no fundo move; a alça de saída fica em `primary-soft` ao ligar.
  **Religar:** a ligação selecionada, ou com o mouse em cima, mostra na ponta de chegada uma alça
  de 14px (`surface`, borda de 2px na cor primária, cursor de agarrar). Arrastar a alça deixa a
  ligação original tracejada a 35% e puxa uma provisória da mesma saída até o cursor; os nós que
  aceitam a ligação acendem a alça de entrada em `primary-soft`, o nó sob o cursor ganha o realce
  de soltar, e os que recusam ficam a 45% com cursor de proibido. Sobre um nó que recusa aparece
  junto do cursor um chip `elevated` com borda e texto `warning`, `CircleSlash` e o motivo (as
  regras de `canConnect`: "Um nó não liga nele mesmo.", "Nada liga no Início.", "Um laço precisa
  passar por uma Condição.", que basta valer para um dos caminhos de volta); soltar ali mostra o mesmo motivo em `message.warning` e a ligação
  fica como estava. Soltar no vazio, ou no próprio destino, não muda nada, e a dica do canto
  avisa isso durante o arrasto ("Solte sobre um nó para religar · fora de um nó, a ligação fica
  como estava"). Religar mantém a ligação (id, saída e limite de voltas); se passar a fechar um
  laço por uma Condição, vira laço com "até 3×" e o mesmo aviso de laço criado. Só a ponta de
  chegada religa: trocar a origem é puxar uma ligação nova da alça de saída. Sem arrastar, o
  painel da ligação tem o campo Destino, com os nós que recusam desabilitados e o motivo ao lado.
  Travar ou só leitura escondem a alça e travam o campo Destino junto com o canvas, com a dica
  "Edição travada: destrave o canvas para mudar o destino."; o organograma não religa por aqui (trocar o chefe é ligar
  outro).
  Ligar pelo teclado: o painel do nó (menos o Fim) tem o campo **Ligar a**, um por saída ("Sim:
  ligar a" e "Não: ligar a" no nó com ramos), com as mesmas opções e recusas do Destino e a dica
  "Ou arraste da alça de saída até outro nó."; travado junto com o canvas, a dica vira "Edição
  travada: destrave o canvas para ligar.". O Início tem uma alça de entrada invisível, que só
  aparece em vermelho quando uma ligação chega até ela; soltar ali diz "Nada liga no Início.".
  Arrastar um nó que faz parte da seleção (Ctrl+A ou o resultado de Duplicar e Colar) leva a
  seleção inteira. Ctrl+C copia a seleção (os nós, menos o Início, e as ligações entre eles; "Nó
  copiado" ou "N nós copiados") e Ctrl+V cola 48px abaixo e à direita, selecionando o que colou;
  Duplicar faz o mesmo a 32px, com "(cópia)" no título. Se o lugar já tem nó, a cópia anda mais um
  passo até achar espaço livre.
- **Cartão de nó** (232px de largura, `surface`, borda `border`, raio 12, sem sombra): cabeçalho de
  48px com o ícone do tipo, o rótulo do tipo em eyebrow (11/600 maiúsculas) e o título 14/600 numa
  linha com reticências; corpo em 12px `textSecondary` com uma linha por fato (agente, modelo e de
  onde vem, sessão, delega ou não), cada uma com ícone e reticências; chips de skill de 20px
  (tracejado quando a skill vale só naquele passo); prompt da Instrução em até 2 linhas. A Condição
  tem as saídas Sim (`Check`) e Não (`X`) em linhas próprias, cada uma com a sua alça. A
  **Pergunta** (`MessageCircleQuestion`, sétima cor da paleta categórica no minimapa) mostra o tipo
  de resposta (`SquareCheck` Confirmar ou negar, `TextCursorInput` Texto), a pergunta em até 2
  linhas e o prazo (`Bell`, "Sem prazo: espera você" ou "Expira em 4 h"); em Confirmar ou negar tem
  as saídas Sim e Não como a Condição, em Texto uma saída só. Selecionado:
  borda e anel de 1px na cor primária. Erro: borda `error` e `CircleX` com a lista na dica; aviso:
  `TriangleAlert` em `warning`. Na execução o chip de estado fica sobre a borda superior direita, o
  nó que não chegou fica tracejado e esmaecido, a borda dos demais ganha a cor do estado, e o corpo
  ganha volta, duração e custo em mono.
- **Editor `/workflows/:id`:** paleta (Nós, Membros só em workflow de time, Agentes, Skills, busca)
  à esquerda, com o nome no início da dica de cada item (o texto da linha pode cortar), canvas no meio e propriedades à direita; três colunas a partir de 1200px, gavetas
  abaixo. A busca da paleta (e a do organograma) tem o tamanho padrão dos inputs, como as barras
  de Tarefas, Projetos e Workflows: altura padrão do antd (nunca `size="small"`), ícone `Search`
  16 e a largura toda do painel; o corpo da paleta tem 8px nas laterais e a ajuda do rodapé
  `padding: 0 4px`, alinhada aos títulos dos grupos. Cabeçalho: voltar, trilha do projeto, nome editável no lugar, pílula da execução em
  andamento, indicador Salvo / Salvando / Não salvo, Desfazer, Refazer (a partir de 768px, onde o
  canvas edita), Problemas, Opções, Salvar
  (Ctrl+S) e Rodar. Mudança de fora com edição pendente põe entre o cabeçalho e o corpo um `Alert`
  de aviso (`TriangleAlert`) "Este workflow mudou fora desta tela e você tem mudanças não salvas.",
  com "Manter as minhas" (primário) e "Carregar a versão nova" (texto); sem edição pendente o editor
  recarrega sozinho. A tela do time usa o mesmo aviso ("Este time…"), e as do agente e da skill o põem acima do cabeçalho ("Este agente…", "Esta skill…").
  Com o aviso aberto, sair da tela (sidebar, voltar da tela, paleta, qualquer link, e também o
  voltar do teclado ou do mouse) não sai direto: abre
  "Sair sem salvar?" (§11), que diz que "Este workflow mudou fora desta tela e as suas mudanças
  ainda não foram salvas. Se sair agora, elas se perdem e fica a versão nova." e lembra de escolher
  Manter as minhas no aviso; Ficar fecha o modal e Descartar sai. Vale nas quatro telas do aviso
  (mockup P05 #1125).
  As notas da tarefa e da página de caderno usam o mesmo `Alert`, acima do editor, com o texto
  "Esta nota (Esta página) mudou fora daqui e você tem mudanças não salvas." e o botão de texto
  **Recarregar** no lugar de "Carregar a versão nova" (decisão do usuário, épico #1244); sem
  edição pendente, o editor recarrega sozinho. Sair com o aviso aberto abre o mesmo
  "Sair sem salvar?", com "Esta nota (Esta página) mudou fora daqui…". O desenho usa o mesmo
  aviso, acima do Excalidraw, com "Este desenho (O desenho desta página) mudou fora daqui…".
  Workflow apagado mostra no centro o `Empty` "Este workflow não existe mais." com o botão
  Workflows; execução apagada, "Esta execução não existe mais. Execuções terminadas ficam 7 dias."
  com Execuções; time apagado, o `Result` 404 "Time não encontrado" com Ir para Times. Com vários nós selecionados (Ctrl+A), as propriedades mostram "N nós
  selecionados" com Duplicar e Apagar os passos. As propriedades do nó Agente e do nó Membro
  terminam no mesmo campo Skills: as do agente (no Membro, o agente principal do cargo) em `Tag` sem borda,
  só leitura, no Membro também as dos agentes de apoio (`BotMessageSquare`, dica "Do agente de apoio
  <nome>"), e as extras do passo tracejadas e removíveis, com o `Select` "Adicionar skill só
  neste passo" (só as skills que o time enxerga); soltar uma skill da paleta sobre um nó Agente ou
  Membro faz o mesmo. Trocar o agente ou o membro do nó tira das extras só as que o agente novo
  já tem, com uma `message` curta dizendo quais saíram; as outras extras ficam. O selo "Acesso total" (`ShieldAlert`)
  aparece no cabeçalho quando a permissão está liberada. Problemas: contador, lista, clique leva ao
  nó; erro impede rodar (botão, agenda e MCP), aviso não. Opções em quatro seções: Geral (nome,
  descrição, time, projeto, pasta com o botão "Escolher pasta" `FolderOpen`), Execução (sessão única
  ou nova por passo, modelo, tempo limite e teto de gasto por passo em US$; vazio, sem teto por
  passo), Permissões (Restrita, padrão; Acesso total com confirmação) e Gatilho (pela task, agenda).
  **Liberar comandos no pedido** (#1593, protótipo `#feed`, item "Executor quer usar Bash"): no pedido de
  Bash, "Sempre permitir comandos assim neste workflow" abre um `Select` de `mode="tags"` com uma regra
  por parte do comando composto (`cd *`, `git log *`, `head *`), que o usuário tira, muda ou completa.
  Lista vazia desliga o Permitir. O comando que não dá para separar (laço, heredoc, `$()`, escrita em
  arquivo) mantém a caixa com a regra exata. Nas Opções do workflow, a regra nova aceita o comando sem o
  `Bash(…)`. Comando destrutivo continua pedindo, e o pedido dele não mostra a opção.
  **Teto de gasto do time** (#1589): o campo segue o do passo e o da entrega, com `placeholder`
  "Sem teto"; vazio, a execução não para por gasto. Sem teto, somem o "de US$ X" do cabeçalho e o aviso
  de 80%, e a ajuda do campo diz que o tempo limite e os limites de delegação continuam valendo.
  **O que o passo está fazendo** (#1590, protótipo `#execucao`): no detalhe do passo e da delegação,
  a linha de agora (`Brain` Pensando, `Terminal` Rodando + comando em mono com reticências e
  `Tooltip`, `Forward` Esperando o membro, `Hourglass` Esperando você) com o tempo "há X"; e **Onde foi
  o tempo**, barras ordenadas da maior para a menor numa cor só (modelo, comandos, equipe, você), com
  duração e porcentagem. A soma da execução fica recolhida abaixo da lista de passos. A delegação
  mostra também o Modelo e de onde ele veio ("do agente", "do time", "padrão do seu Claude Code").
  **Ferramentas permitidas** (#1182, protótipo `#ferramentas-permitidas`): na seção
  Permissões, abaixo dos dois cartões, as regras de `workflows.allowed_tools`, que valem em todo
  passo restrito do workflow somadas às do agente. Lista com borda, uma linha por regra: a regra em
  mono com quebra em qualquer ponto e, quando veio do "Sempre permitir", a origem em `--ct-text-3`
  ("Sempre permitir" na execução #57, hoje às 11:10; dia como hoje, ontem ou dd/mm). A origem fica
  guardada na própria regra do workflow, então não some quando o item sai do Feed pela retenção de
  30 dias: só o "· Ver no Feed", que abre o item, aparece enquanto ele existe. Regra adicionada à
  mão não tem origem e mostra só a regra.
  Remover é o botão de texto `X` com `aria-label` "Remover <regra>", sem confirmação (o passo pede
  de novo no Feed), com `message` curta. Adicionar à mão: `AutoComplete` com as ferramentas comuns +
  "Adicionar" (`Plus`, desligado vazio), Enter adiciona; regra começando com `-` ou repetida mostra
  o erro abaixo e não entra. Vazio: caixa tracejada "Nenhuma ainda…" explicando o "Sempre permitir
  neste workflow". Com acesso total (próprio ou herdado do time) a lista some e fica uma linha
  secundária dizendo que o passo não consulta a lista e que as regras ficam guardadas para a
  Restrita.
  A Condição por IA tem o campo Modelo (vazio usa o Haiku 5.5). Abaixo de 768px o canvas só mostra: dá para
  ver, rodar e mudar as opções.
  **Nó Pergunta** (mockup #1162): para a execução e pergunta ao usuário. Propriedades: `Alert`
  informativo (`BellRing`) "A execução para e pergunta a você" (a pergunta chega no Feed, só
  você responde, no app ou por um cliente MCP, o tempo esperando não conta no limite do passo e a
  pergunta sobrevive ao app fechado); Tipo de resposta em `Segmented` (Confirmar ou negar, Texto;
  trocar para Texto junta as saídas numa, trocar de volta leva a saída para Sim); Pergunta em
  `TextArea` com as mesmas variáveis do prompt; Prazo (`Select` Sem prazo, padrão, 1 h, 4 h, 1 dia;
  ao expirar, Confirmar ou negar segue por Não e Texto termina como falhou); Saída
  `{{no.<id>.saida}}` (Sim ou Não, ou o texto) e, em Confirmar ou negar, Saídas como na Condição.
  Problemas: "Escreva a pergunta." e saída Sim ou Não solta são erro. A Pergunta aparece em
  `{{no.<id>.saida}}` nos prompts dos passos seguintes. Exemplo no editor: "Com pergunta"
  (workflow Publicar release).
  **Eficiência dos workflows** (épico #1614, protótipo `#no-de-trabalho`, `#no-comando`,
  `#opcoes-de-eficiencia`, `#telemetria-do-passo` e `#passo-comando`; exemplo "Com comando", workflow
  Corrigir e testar, execução #68). Estes recursos não citam flag do Claude Code.
  *Nó de trabalho* (Agente, Membro, Instrução), logo abaixo do Modelo: a sugestão de modelo pelo tipo
  de trabalho (`WandSparkles`, não `Lightbulb`, que é o Someday; "Para coleta e resumo, sugerimos Haiku 5.5" com o botão de texto Usar; só
  aparece quando difere do modelo que vale; código, plano e revisão sugerem Opus 5.6, documentação
  Sonnet 5.6); **Esforço** em `Segmented` (Baixo, Médio, Alto, Padrão), com a ajuda que muda com a
  escolha; **Limite de turnos** (`InputNumber` inteiro, `placeholder` "Sem limite"; vazio, sem limite;
  no limite, o passo conta como falhou); **Formato da saída** em `Segmented` (Texto curto, JSON), e
  no JSON um editor de esquema simples, uma linha por campo (nome em mono, tipo em `Select`: Texto,
  Número, Sim ou não, Lista de textos, e `X` para tirar, desligado no último) com "Adicionar
  campo" (nasce `campo_N`; nome só com minúsculas, números e `_`, sem começar por número, e o inválido
  fica vermelho com a regra abaixo da lista e vira erro em Problemas); abaixo, sempre, `FileText` "O material longo vai para passos/<nó>.md, na pasta da
  execução". No cartão, uma linha `Gauge` junta o que não é padrão ("Esforço médio · até 40 turnos ·
  saída JSON"), também na execução, e o cartão cresce 22px.
  *Nó Comando* (`SquareTerminal`): roda um comando de shell sem modelo. Na paleta e no cartão o
  ícone fica no tom neutro (`textSecondary` sobre `bg`, contorno `borderStrong`), a mesma leitura de
  "sem IA" do minimapa. Cartão de 128px: o comando em mono em até 2 linhas, `Timer` "Até 10 min · sem
  modelo" e `Braces` com a variável `{{no.<nome>.saida}}`; na execução, o código (`CircleCheck`
  "Código 0 · deu certo" ou `CircleX` "Código 1 · falhou"). Painel: "Roda sem modelo: não gasta
  tokens.", Comando (`TextArea` mono; a ajuda mostra a pasta da execução), o aviso do guarda de
  comando destrutivo (`Alert` info "Comando que apaga pede confirmação"; vira `warning` "Este comando
  apaga ou reescreve" quando o texto casa com rm -rf, git reset --hard, push forçado e parecidos, e
  Problemas ganha o aviso), Tempo limite (min), Saída (nome da variável entre `{{no.` e `.saida}}`,
  só minúsculas, números e hífen, sem repetir) e Código de saída (0 deu certo, outro falhou), com a
  dica de ligar a uma Condição por regra "O passo anterior deu certo"; a Condição depois de um
  Comando diz na ajuda da Regra que olha o código de saída. Na execução, o passo mostra Comando (mono
  com reticências e dica), Código (chip de estado com o número), Duração e "Sem modelo, sem tokens";
  as abas viram Fim da saída (o log) e a variável. A lista de passos mostra "código N". **Estado do
  passo:** o comando que rodou até o fim fica Concluída, com o código em tom neutro (`CircleCheck` ou
  `CircleX` em `textTertiary`, "falhou; a Condição seguiu por Não"): o código não é falha da execução
  quando uma Condição decide por ele. Código diferente de 0 sem Condição logo depois, ou o tempo
  limite estourado ("Passou de N min: o comando foi interrompido." no log), põem o passo em Falhou
  e a execução para, como nos outros nós. Rodando, o passo mostra o log ao vivo, sem código. O
  comando destrutivo para o passo em Aguardando você com o mesmo pedido de comando destrutivo do Feed
  (corpo com o comando, sem "Sempre permitir"); ainda sem amostra no protótipo.
  *Consumo do passo* (execução, abaixo de "Onde foi o tempo"): grade de duas colunas, rótulo 12px
  `textSecondary` e valor em Geist Mono tabular com separador de milhar pt-BR, tudo com reticências:
  tokens de entrada e de saída, cache lido e gravado, turnos ("23 de 40" com limite), modelo que
  rodou (o id completo), tempo em Bash e em outras ferramentas e, na linha inteira, as três
  ferramentas mais usadas em chips focáveis com a contagem (nome inteiro na dica), mais "+N" com as
  outras na dica. A delegação mostra o mesmo bloco ("Consumo da delegação"). O total, que soma passos
  e delegações, fica recolhido em "Consumo da execução inteira", ao lado de "Tempo da execução inteira", e o cabeçalho
  ganha `Hash` "N tokens" (entrada + saída; a dica separa e diz que o cache fica de fora).
  *Opções → Execução*: **Sessão dos membros** (só em workflow de time), dois cartões de opção, "Nova,
  com resumo do que veio antes" (`ScrollText`) e "Continuar" (`CornerDownRight`); o painel do nó
  Membro repete a escolha com "Mudar nas opções do workflow". **Passo enxuto** (`Feather`, `Switch`):
  o passo não carrega plugins, skills e hooks pessoais; ligado, lista em `Tag` o que o workflow liga
  (MCP da Pamis, os agentes e as skills dos nós), desligado diz que o passo carrega tudo o que o
  Claude Code do usuário tem. O resumo do workflow mostra Membros e Passo.
  Abaixo dele, na mesma linha e com o mesmo componente (ícone, título, uma frase e `Switch`), ligados por
  padrão: **Agentes de apoio da Pamis** (`BotMessageSquare`), **Ferramentas prontas** (`Wrench`) e **Saída
  curta** (`AlignLeft`). Com a Saída curta desligada, o Formato da saída do nó diz "Texto" no lugar de "Texto
  curto" e perde a linha do arquivo `passos/<nó>.md`.
  *Limite de turnos do time* (protótipo `#limite-do-time`): **Limite de turnos por passo** em Times →
  Configuração → Limites por execução, com o mesmo `InputNumber` do nó (`placeholder` "Sem limite"). Vale para
  cada membro, também na delegação; o do nó vem antes, e o painel do nó Membro vazio diz "Vazio, vale o do
  time: 60 turnos.". Preenchido, o cartão sai de "Valores de fábrica".
  *Passo no limite de turnos* (protótipo `#passo-no-limite`, execução #69, e `#passo-no-limite-feed`): o
  passo e a execução ficam em Falhou, sem estado novo. A lista de passos mostra "limite de turnos" ao lado
  do nome e o detalhe, `Gauge` "Parou no limite de 40 turnos". O aviso no topo é o de falha, com os botões
  na descrição como na pausa do laço: **Retomar passo** (`Play`), Ver nó e Copiar comando. Retomar põe a
  execução em Rodando no mesmo passo. Delegação não tem Retomar: o chefe decide. No Feed, item informativo
  "Passo Executor parou no limite de 40 turnos", que abre a execução.
  *Chamada repetida* (protótipo `#laco-do-passo`): item informativo do Feed, tom de aviso, "Passo Executor
  repetiu a mesma chamada 5 vezes", com a ferramenta e o comando no corpo e Abrir execução. Só avisa: a
  execução continua.
  *Workflow compartilhado* (protótipo `#workflow-compartilhado`, `-falta`, `-central`, `-entrada` e
  `-rodar`; exemplo Implementar com o time, do Jacto com o Plataforma): a seção **Times que usam este
  workflow** (`Share2`), nas Opções logo depois de Geral e só em workflow de time. Lista com borda: o time
  dono ("Dono", só leitura) e um item por time, com "Pronto para rodar" (`CircleCheck`) ou "Falta escolher N
  membros" (`TriangleAlert`, `warning`; o item abre sozinho), Ver quem faz cada passo e Tirar time (com
  confirmação). Excluir um time ligado é recusado com o nome dos workflows. Aberto, uma linha por membro que o grafo usa, "Conferir a integração · Engenheiro de
  backend" (só o cargo quando o título do nó é igual a ele), com o `Select` dos membros do outro time; o
  rótulo quebra a linha, não corta. Workflow com pasta própria ou de projeto avisa que não roda na pasta do
  time. "Adicionar time" abre o item já com a sugestão e só grava no botão, depois de tudo escolhido; time
  restrito em workflow de acesso total confirma antes; time que já tem acesso total e passaria a agir na
  pasta do workflow também ("Deixar o time X agir na pasta deste workflow?"). O que impede o time sem ser
  membro faltando aparece como "Não roda: <motivo>", e as skills que não vão no passo, na linha da pasta. Na
  Entrada e em Workflows que dispara, o workflow já escolhido que o time não roda mostra o motivo. A marca `Share2` "Compartilhado · de <time dono>"
  (12px, reticências, a dica lista os outros times) aparece na central, abaixo do nome na tabela e do Time
  no card, e na aba Entrada, nos dois times. O modal Rodar ganha **Rodar com o time**, o primeiro campo, só
  com os times ligados (o incompleto fica desligado, "falta escolher membros"); vem escolhido o time do filtro da central, senão o dono; Pasta, Modelo, Permissão e
  o aviso de fila seguem o time escolhido. A tela não fala de id nem de mapa.
- **Execução `/workflows/runs/:id`:** o canvas só leitura com o estado em cada nó e, ao lado, os
  passos (lista com estado, duração e custo; delegações em árvore sob o nó Membro, com "Delegado
  por" e a recusa com o motivo) e o passo aberto: log ao vivo em mono, prompt com as variáveis
  trocadas, saída, sessão (com "Abrir no terminal" e Copiar comando). Cabeçalho com estado, a
  origem "Projeto X" antes do time ou da tarefa quando a execução é de uma entrega de projeto
  (protótipo `#entrega-na-execucao`), início, duração, custo, sessões, Auto mode (Switch pequeno com rótulo, só com a execução ativa: aprova
  os pedidos de permissão e responde Sim às confirmações da execução e das sub-execuções; comando
  destrutivo ou edição de arquivo fora da pasta do projeto, `git push` forçado e pergunta de texto
  continuam esperando; a regra vai na dica, aberta também pelo
  foco), Cancelar e Rodar de novo; com acesso total (do workflow ou herdado do
  time), Rodar de novo confirma antes com "Rodar de novo com acesso total?" (Voltar e Rodar com
  acesso total, mockup Q02 #1142). Pausada no limite do laço oferece Voltas a
  mais, Seguir pela outra saída e Encerrar. **Aguardando você** (mockup #1162): um nó Pergunta, um
  pedido de permissão de ferramenta (só em workflow sem acesso total, pelo
  `--permission-prompt-tool` do Pamis no comando do passo) ou a pergunta de um membro em modo
  iterativo (na delegação) põem no topo um `Alert` de aviso (`MessageCircleQuestion`) "Aguardando
  sua resposta desde 16:18: <pergunta>", com o texto, a resposta no próprio alerta (a mesma peça do
  painel do Feed), a nota "O tempo esperando não conta no limite de N min do passo. Pode
  fechar o app: a pergunta fica no Feed e, quando você responder, o passo retoma pela sessão do
  Claude Code (--resume)" (no nó Pergunta, que não abre sessão nem tem limite, a nota fica só com
  "Pode fechar o app…" e a fila do time) e o botão Abrir no Feed. O passo fica com o chip Aguardando você e o log
  mostra o pedido (`⏸`) e, depois, a resposta (`✓` permitiu, `⊘` negou). Respondida, a execução
  volta a Rodando (Negar no nó Pergunta segue por Não). Aguardando segura a vez do time, como a
  pausa, mas não ocupa uma das duas vagas. A delegação de um membro em modo iterativo mostra a
  pergunta e a resposta no detalhe dela. Exemplos: "Pergunta" (#66), "Permissão" (#67) e "Time:
  delegação" (#62, o Designer pergunta). Na fila mostra por quem espera. O aviso de falha tem Ver
  nó e Copiar comando (`claude /login` no erro de login; nas outras falhas, retomar a sessão do passo).
- **Agente e skill** (`/catalog/agents/:id`, `/catalog/skills/:id`; as rotas antigas em
  `/workflows/agents/` e `/workflows/skills/` redirecionam, e Voltar, Criar e Excluir levam à
  página Agentes e Skills na aba certa): instruções (ou corpo, que
  vira o `SKILL.md`) no editor de notas, e ao lado Configuração (time, modelo com "Herdar do
  workflow", ferramentas), Skills vinculadas, Usado em e Usado pelos membros (ou Agentes que usam).
  Os do Claude Code abrem só para leitura: o texto lido do arquivo, o caminho dele e Abrir pasta
  (`FolderOpen`); os de projeto dizem que só valem quando o passo roda na pasta do projeto.
- **Modelo do time:** obrigatório em Novo time e na Configuração, para membro nenhum cair no modelo da
  sessão do usuário. Time sem modelo mostra aviso com "Escolher modelo" e não começa execução nova.
- **Times:** lista em Cards ou Tabela (só cards abaixo de `md`) com líder (com mais de um, "+N" em
  mono e os outros na dica), membros, entrada, fila, em curso e 7 dias; vazio que explica o que é
  um time. O cabeçalho da tela do time tem o nome
  editável, o chip da fila do time (Trabalhando, Fila parada, Sem modelo, Sem fila), Desfazer, Refazer, o
  indicador de salvamento, Problemas do organograma (sem líder, mais de um líder, cargo vazio, sem agente, níveis acima do limite de delegação),
  Salvar e `⋯` (Ver workflows do time, Excluir time…, recusado com tarefas, workflows ou entrega de projeto aberta no time; workflow com entrega aberta também não se exclui). A
  cor fica na aba Configuração, na paleta fixa de dez dos cadernos, cada amostra com nome. Abas Organograma (`Network`), Tarefas (`ListTodo`), Entrada
  (`ArrowDownToLine`), Fila (`ListOrdered`) e Configuração (`Settings2`); as abas que não são canvas
  ficam no contêiner de página com largura máxima.
- **Organograma:** o canvas na vertical. O cartão do membro mostra cargo, agente, modelo, quantos
  abaixo e quantos workflows; o líder tem a coroa (`Crown`). A ligação "reporta a" sai da base do
  chefe para o topo do subordinado; cada membro tem um chefe só (trocar o chefe é ligar outro) e
  membro novo nasce sob o líder. **Desligar** (`Unplug`: no painel e no menu da ligação, Delete com
  a ligação selecionada, e "Desligar do chefe" no painel e no menu do membro) tira o chefe: quem
  fica sem chefe é líder do próprio ramo, com a coroa, e leva quem está abaixo dele. Com mais de um
  líder, Problemas avisa que a delegação de um não chega ao ramo do outro, e Tornar líder junta os
  ramos sob o escolhido. A paleta tem a busca no tamanho padrão (a mesma regra da paleta do
  editor), Novo membro solto logo abaixo dela, fora dos grupos, e os agentes (arrastar um agente
  cria o membro); o painel do membro tem cargo, responsabilidade, agente principal, agentes de
  apoio, reporta a, pode delegar, modo iterativo, workflows que dispara, Tornar líder, Desligar do
  chefe e Apagar (recusado com a lista quando o membro é usado).
- **Modo iterativo** (mockup #1162): `Switch` no painel do membro, desligado por padrão (o membro
  trabalha sozinho até o fim). A ajuda muda com o estado: desligado, "o membro trabalha sozinho até
  o fim. Ligue para ele poder parar e perguntar a você quando faltar uma decisão"; ligado, "quando
  faltar uma decisão sua, ele pergunta pela tool ask_user. A pergunta chega no Feed e o passo espera
  a resposta, sem contar no limite de tempo". Ligado, o cartão ganha a linha
  `MessageCircleQuestion` "Modo iterativo: pergunta a você" e "O que o Claude Code recebe" ganha a
  instrução de perguntar só o que só o usuário decide. No protótipo, o Designer do time Jacto.
- **Agentes de apoio** (ADR 0004): o agente do membro se chama **agente principal** e conduz o
  passo; abaixo dele, a seção "Agentes de apoio" com a contagem em mono ("2 de 8") e a ajuda "O
  membro decide sozinho quando chamar cada um". Cada apoio é uma linha separada por borda, sem
  card: seletor do agente (os mesmos grupos Do time, Globais e Do Claude Code, sem o principal e
  sem os já escolhidos), Abrir agente (`ExternalLink`) e tirar (`X`) como botões de texto com
  dica, e o campo "Quando usar" (rótulo visível, até 300 caracteres, contagem só perto do limite,
  borda de aviso quando vazio). "Adicionar agente de apoio" (`Plus`) abre o menu agrupado; no
  limite de 8, ou sem agente livre, fica desligado com a dica do motivo. Trocar o principal por um
  apoio tira esse agente da lista. O cartão ganha a linha "+N de apoio" (`BotMessageSquare`, nomes
  na dica) e cresce de 150 para 172px; Problemas avisa "Diga quando usar <agente>" e o agente de
  projeto usado como apoio. No catálogo, "Usado em" soma "N apoios" e a dica diz "apoio de
  <cargo> (<time>)"; a página do agente tem a seção "Apoio de" com o "quando usar" de cada
  membro. O painel do nó Membro no editor mostra "Agente principal" e "Apoio" (nomes com
  reticências e a lista na dica), e o cartão do nó soma as skills dos apoios. Na execução, o log
  mostra "Chamou o agente de apoio <nome>" numa linha própria (`text`, peso 500) com
  `BotMessageSquare`, "Ver instrução" (recolhido) para a instrução que o membro mandou e a
  resposta do apoio na linha seguinte, e o recusado pela lista fechada com `BotOff`, no tom das
  tools; falha do apoio que não é recusa sai como erro. No limite de
  8, o motivo também aparece em texto secundário abaixo do botão, não só na dica.
- **Notas de sistema no log do passo** (#1183): quando um passo do Claude Code pergunta
  (`ask_user`, membro em modo iterativo) ou pede uma ferramenta (`ask_permission`), a Pamis escreve
  linhas próprias no log do passo (`{"type":"pamis","note"}`), no tom `sys` e com ícone lucide antes
  do texto, nunca glifo: a pergunta (`MessageCircleQuestion`, "<cargo> perguntou às HH:MM:
  “<pergunta>”. O tempo esperando não conta no limite de N min do passo.") e o pedido
  (`ShieldQuestion`, "<ferramenta> está fora da lista do workflow: pediu sua permissão às HH:MM…").
  A resposta vem numa linha abaixo, sem apagar a do pedido: `CircleCheck` "Você permitiu." (com
  "(sempre neste workflow)") ou "Você respondeu Sim/Não/: “<texto>”.", `CircleSlash` "Você negou."
  com "sem a ferramenta" no fim e `Hourglass` com o motivo quando o prazo venceu. O fim diz o que o
  passo fez: "O passo seguiu." (o processo esperava a resposta), "O passo retomou pela sessão <id>
  (--resume)." (a resposta o relançou) ou "O passo não retomou.". Os textos saem de
  `src/main/stepNotes.ts`. No protótipo: a delegação do Designer na execução #62 (pergunta, e a
  resposta ao responder no Feed), a dele na #64 (prazo vencido) e o Revisor da #67 (permissão).
- **Entrada, Fila e Tarefas do time:** Entrada é uma lista ordenável (arrastar, Subir, Descer) com
  Em cadeia (`Link`) ou Isolado (`Unlink`) em cada workflow. Fila mostra o que roda agora, o membro
  atual ("delegado pelo X · nível N" numa delegação), quem espera a vez (Tirar da fila), "Fila
  parada" com Resolver quando uma execução pausou e, nos recebimentos recentes, a nota da cadeia
  interrompida. Tarefa que veio de uma entrega de projeto mostra a origem (`Folder`, "Projeto X", link
  para o projeto) em Agora e em Esperando a vez, e o cartão **Projetos entregues** lista as entregas
  abertas no time, com a tarefa da vez, feitas, restantes, gasto e estado; sem nenhuma, o cartão não
  aparece. A ordem é Agora, Esperando a vez, Projetos entregues e Recebimentos recentes (mockup #1578,
  protótipo `#entregas-do-time`). Tarefas é a tabela das tarefas do time (status, fila, workflow em curso, membro
  agora com "· delegado pelo X", Tirar do time), com o menu `⋯` também no clique direito da linha.
- **Selo do time** (`TeamChip`): 24px, borda `border`, raio 6; à esquerda o ponto na cor do time e
  o nome (reticências, 160px por padrão, 220px no cabeçalho da tarefa e 96px na tabela; nome inteiro
  na dica), à direita o estado da fila com ícone e texto no fundo do status correspondente (só o
  ícone na versão compacta da tabela). Sem time: borda tracejada, `UsersRound` e "Sem time" em
  `textTertiary`. No cabeçalho da tarefa o clique abre o bloco Time; na lista e em Hoje, abre a
  tela do time na aba Tarefas.
- **Na tarefa:** o selo ao lado do status no cabeçalho e o botão "Rodar workflow" (`Play`, com a
  seta para escolher o workflow) junto do timer. Em Detalhes, os blocos Time (entregar, com busca pelo nome no seletor; em curso "2
  de 3", membro atual, execuções do recebimento, Enviar de novo ao time, Cancelar fila) e Workflow
  (seletor, Rodar, última execução). Na lista, o selo colado ao nome, o filtro Time (com "Sem
  time", etiqueta removível "Filtrando por") e "Enviar ao time…" (`SendHorizontal`) no lote e no
  menu da linha, com uma confirmação só. Na Nova tarefa, a propriedade Time diz que a tarefa vai
  para a fila do time e quais workflows de entrada rodam. O status da tarefa segue a fila sozinho:
  fila andando = Executando, execução pausada = Aguardando, tudo concluído = Próximas, para revisar.
- **StatusBar:** as execuções ativas (`Waypoints`, "N rodando · N pausada · N aguardando você · N na fila") levam à
  aba Execuções; o item Workflows da sidebar conta as pausadas e as que aguardam sua resposta.
- **Exportar e importar pacotes** (mockup #1380, épico #1378; protótipo: `⋯` → Exportar… e o botão
  Importar, ou os atalhos `#exportar-pacote` e `#importar-pacote`, com o estado no fim, como
  `#importar-pacote-repetidos`): um time, workflow, agente ou skill vira um arquivo, com tudo o que
  usa, e entra em outra Pamis depois de uma prévia.
  **Onde:** Exportar… (`Download`) fica no `⋯` da lista e do cabeçalho dos quatro tipos, antes do
  divisor do Excluir; o editor de workflow ganha o `⋯` depois de Rodar (os dois quebram de linha
  juntos, e o rótulo de Salvar só aparece a partir de `xxl`) e o agente e a skill do Claude Code
  ganham o `⋯` só com ele. Item do Claude Code ainda sem uso mostra Exportar… desligado, com a dica
  "Ponha em uso num time ou workflow antes de exportar."; com o aviso "mudou fora desta tela" aberto,
  também, com "Resolva antes o aviso de mudança fora desta tela.". Importar (`Upload`) é botão padrão
  à esquerda do primário de Times, Workflows e das duas abas de Agentes e Skills (só ícone, com dica,
  abaixo de `sm`; no catálogo, abaixo de `lg`), e aparece no vazio de Times e Workflows. Os três
  abrem o mesmo modal e aceitam qualquer tipo.
  **Os dois modais:** `Modal` de 600px (exportar) e 640px (importar), a 48px do topo. Título, rodapé e
  botões ficam parados; só o miolo rola, com uma linha `border` acima do rodapé enquanto há mais
  abaixo. O miolo abre com o item (ícone, nome inteiro, tipo e descrição) e a contagem do que vem
  junto, porque a lista pode estar fora da vista. Decisão e risco vêm antes da lista. A lista é por
  tipo (`SectionHeader` com contagem), uma linha por item com nome e descrição em reticências; abaixo
  de 600px a descrição desce. Um só bloco colorido por modal, fora o erro. A tela não fala de JSON,
  referência nem token.
  **Exportar:** `Alert` de aviso "Revise o texto antes de publicar", sempre presente, e os avisos do
  pacote agrupados por mensagem, com os nomes embaixo (copiado do Claude Code, texto de plugin de
  terceiros, disparo retirado, ferramenta com comando ou caminho); na lista, o item com aviso leva
  `TriangleAlert` com a mensagem na dica. O primário é "Salvar arquivo…"; salvo, o modal fecha e a `message` diz o caminho.
  **Importar:** enquanto o arquivo não vem, o modal mostra "Escolha o arquivo do pacote. A prévia
  aparece aqui." com `Skeleton`; cancelar a escolha fecha. A prévia tem, nesta ordem: permissões,
  nomes repetidos, avisos (a agenda que entra desligada é o primeiro; limites de gasto ou de
  delegação fora do padrão vêm com os valores) e o que entra. **Permissões**
  só aparecem se o pacote pede: `Alert` `ShieldAlert` com quem pede acesso total e o que isso faz,
  as ferramentas em mono por item (recolhidas a partir de quatro itens) e **um** `Checkbox`, "Manter
  estas permissões", desmarcado, com a frase de apoio que muda com ele. Marcado, o primário vira
  "Importar com permissões". Item trocado para "Usar o que já existe" sai desse bloco. **Nomes que
  você já tem:** uma linha por agente ou skill repetido, com "igual ao seu" ou "diferente do seu" e o
  `Segmented` Usar o que já existe / Criar outro (igual começa em usar, diferente em criar); o que
  está ali não repete na lista de baixo.
  **Importando:** primário em `loading`, tudo desligado e o modal não fecha. **Erro:** `Alert` de
  erro com o que houve e o que fazer; o que dá para repetir na hora (falha ao salvar ou ao gravar)
  mantém a prévia e as escolhas, o resto troca o miolo pelo erro com "Escolher arquivo…" ou "Tentar de
  novo". **Sucesso:** abre o item importado, com a `message` "Time Squad Full-stack importado, com 2
  workflows, 8 agentes e 15 skills. 1 item seu foi reaproveitado.".
  **Do código, fora do mockup:** "Não exportei: há mudança sem salvar nesta tela. Confira e tente de
  novo." (`message` de aviso, quando a edição pendente não gravou), "Não deu para juntar os itens do
  arquivo" (título do erro sem motivo próprio ao abrir a prévia de exportação), "O pacote ficou
  grande demais" e "Este pacote não poderia ser importado" (títulos da exportação recusada), "Algo deu errado com o
  pacote" (título de qualquer outro erro) e "O resto entrou: …" (o item do pacote já existia e foi
  reaproveitado, mas outros entraram). **Diferença do desenho:** ao salvar e ao importar, o X continua
  visível e fica desligado; no protótipo ele some.
- **Texto nunca vaza:** nome de workflow, agente, skill, time, membro, cargo e título de nó cortam
  com reticências e mostram o texto inteiro no tooltip, em card, chip, célula, nó e item de paleta
  (onde o `title` do protótipo é a dica de arrastar, o código mostra o nome inteiro). O protótipo
  faz isso com um tooltip global sobre qualquer texto cortado; no código, `Typography` com
  `ellipsis={{ tooltip: true }}` ou `Tooltip` no elemento.

## 9. Modo escuro

- Preferência Sistema / Claro / Escuro, aplicada no main por `nativeTheme.themeSource`, para as
  três janelas (principal, timer flutuante, captura rápida) mudarem juntas. O renderer lê
  `prefers-color-scheme` e escolhe `darkAlgorithm` ou `defaultAlgorithm`.
- Padrão: seguir o sistema. Polaridade clara lê melhor com fonte pequena (Piepenbrock 2013/2014),
  por isso o claro é o tema de referência e o escuro é cuidado com o mesmo rigor, não uma inversão.
- Fundo cinza-violeta escuro, nunca preto. Elevação por luminosidade (`bg` < `surface` <
  `elevated`), cores dessaturadas e mais claras, texto em três níveis.
- Tiptap e Excalidraw recebem fundo, texto e borda dos tokens (via variáveis CSS).
- O terminal embutido é escuro nos dois temas, com paleta fixa tirada dos tokens escuros: fundo
  `#15141D` (`sider`), texto e cursor `#ECEAF6` (`text`), metadado `#8C89A1` (`text3`) e sucesso
  `#4CD69A` (`success`). Ela mora em `theme/semantic.ts` como `TERMINAL` (F7-c).
  O cabeçalho tem o tamanho da fonte (`− 100% +`, 70 a 200%) num grupo com moldura de 1px (borda do
  terminal, `borderRadiusSM`), que o separa do `+` de novo terminal; o número em Geist Mono tabular.
- O padrão é seguir o sistema. O seletor fica no menu de aparência do header, em Configurações →
  Aparência e na paleta de comandos. Ele ficou escondido até a F7-d3, enquanto havia tela sem
  tokens escuros.

## 10. Componentes: do atual para o antd

| Hoje                                              | Passa a ser                                                                         |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Botões do `TitleBar`                              | `Layout.Sider` + `Menu` agrupado                                                    |
| Abas em pílula (`rounded-full` escuro)            | `Tabs` com ícone e contador; `Select` no estreito; `Segmented` para alternar visão  |
| `StatusBadge`, `CategoryBadge`, spans com classes | `StatusChip`, `CategoryChip`, `EnergyMeter` (próprios, sobre tokens)                |
| `TaskTable` com `<table>`                         | `Table` com `rowSelection`, `responsive` nas colunas e `expandable` para subtarefas |
| Cartão `bg-white border rounded-sm`               | `Card size="small"`                                                                 |
| `SearchableSelect`                                | `Select showSearch`                                                                 |
| `Dialog`, `AlertDialog`, `DeleteConfirmDialog`    | `Modal`, `modal.confirm` com texto que cita o que será afetado                      |
| `ContextMenu` (Radix)                             | `Dropdown trigger={['contextMenu']}`                                                |
| `Progress` e `div` com `width` inline             | `Progress`                                                                          |
| `ScrollArea`                                      | rolagem nativa do `Content`                                                         |
| `sonner`                                          | `message` / `notification` de `App.useApp()`                                        |
| `SyncNotification`                                | `StatusBar`                                                                         |
| `FloatingTimer` dentro da janela                  | pílula de timers no header (a janela flutuante continua)                            |
| Estado vazio caseiro                              | `Empty` com frase específica da aba e uma ação                                      |
| Tela de erro inexistente                          | `Result` no `RegionBoundary`                                                        |

## 11. Padrões de tela

- **Cabeçalho de página:** o título está no header do shell; a página começa direto pelo conteúdo
  ou por uma barra de ferramentas (`Flex` com `wrap`, busca à esquerda, alternadores à direita).
- **Ação primária:** uma por tela, `type="primary"`, sempre na cor primária. O verde, azul e índigo
  de hoje saem (B3).
- **Edição no lugar** (nome e descrição da tarefa e do projeto, resultado desejado, título da página
  do caderno, nome e descrição do modal Nova tarefa): `Input`/`TextArea` `variant="borderless"` com
  8px de respiro dos lados e margem negativa de 8px (`lib/inlineEdit.ts`, `.ct-inline-edit` no
  protótipo). Em repouso o texto fica alinhado com o resto da tela; no foco o contorno tem folga e o
  texto não encosta nele. Nunca `padding: 0` nesses campos.
- **Ações reveladas no hover** continuam em listas densas, mas também ficam acessíveis pelo teclado
  (foco mostra) e pelo menu de contexto.
- **Estado vazio:** diz o que significa e o próximo passo. Inbox vazio: "Inbox zerado. Tudo
  processado."
- **Confirmação:** destrutiva sempre (inclui área e meta, E6), cita quantos itens e o que não
  acontece (o modelo é a confirmação de exclusão de tag).
- **Confirmação de acesso total:** mudança que faz o Claude Code rodar com acesso total onde o
  usuário não confirmou (dar acesso total a um workflow ou time, trocar a pasta de uma execução na
  fila)
  usa `modal.confirm` com `ShieldAlert` em `warning`, sem botão `danger` (não apaga nada), e foco
  inicial no Cancelar quando a mudança já foi feita pelo usuário em outro campo. Quando a escolha
  tem verbo claro, os dois botões o dizem (na troca de pasta da tarefa, "Manter a pasta" no lugar
  do Cancelar e "Rodar na pasta nova" no do Confirmar). O corpo diz o que
  muda e onde: caminho inteiro em mono, quebrando em qualquer ponto (`overflow-wrap: anywhere`,
  nunca reticências, porque o usuário precisa ver a pasta toda) e a lista do que é afetado.
- **Sair com mudança não salva:** só pergunta quando a tela não consegue salvar sozinha (o aviso de
  mudança externa aberto). `modal.confirm` "Sair sem salvar?" com `TriangleAlert` em `warning`,
  "Ficar" (foco inicial) e "Descartar" (`danger`, porque perde a edição). Sem o aviso, a tela salva
  ao sair e não pergunta nada.
- **Alerta GTD inline:** `Alert` com ação, como "Sem próxima ação definida · Definir" nos projetos e
  "N itens para processar" no topo do inbox.
- **Cabeçalho de seção** (`SectionHeader`, criado na F3-c): rótulo 11/600 em maiúsculas com
  `letter-spacing: .08em`, uma linha em `border` até o fim e, à direita, um número em mono (total,
  contagem). Usado no inspetor, no dashboard e na revisão.
  Na aba Detalhes do inspetor a seção é um cartão (`SectionCard`, §7), sem esse cabeçalho.
- **Tecla** (`Kbd`, criado na F7-d1, a partir do `.ct-kbd` do protótipo): tecla em mono 12px, borda
  `borderStrong` mais grossa embaixo, fundo `bg`. Usado onde um atalho aparece como texto
  (Configurações, captura, rodapé do modal Nova tarefa).
- **Atalho no tooltip:** todo controle que tem atalho diz o atalho no tooltip: "Buscar e comandos
  (Ctrl+K)", "Modo foco (Esc sai)", "Terminais (Ctrl+')".
- **Anel de foco:** elemento clicável próprio (que não é componente do antd) usa o `:focus-visible`
  global: contorno de 2px na cor primária, afastado 2px.

## 12. Movimento

Durações de 160ms (`motionDurationMid`) e 240ms (`motionDurationSlow`). O único movimento contínuo
é o ponto verde de "executando". Tudo respeita `prefers-reduced-motion`: sem pulso, sem transição
de layout.

## 13. Palavras

Um nome por coisa: **Tags** (não "Fonte / Tag"), **Arquivo** (não "Arquivo Morto"), **Contextos e
tags** na navegação. Verbos que dizem o que acontece: "Capturar", "Planejar para hoje", "Arquivar".
Erros dizem o que houve e o que fazer, sem pedir desculpa.

## 14. Proibido

- Paleta padrão do antd, inclusive as cores prontas de `Tag` (`color="blue"`, `"success"` e
  afins): tag de estado é neutra, com o ponto do `Badge status`. Cor de marca como fundo
  decorativo, gradiente decorativo (gradiente funcional, como a linha da grade ou a sessão em
  andamento no calendário, pode).
- Pizza, rosca e funil em gráfico; status, categoria ou energia como cor de série.
- Hex solto e classe de cor do Tailwind em componente.
- CSS mirando classes internas `.ant-*` (o DOM interno muda entre versões); customizar por token,
  `classNames` e `styles`.
- `message`, `Modal.confirm` e `notification` estáticos.
- `h-screen` em página; fonte ou imagem remota; status só com cor.
- Vermelho fora de erro, prazo vencido e urgente. Única exceção: o diff da aba Git (fundo da linha
  removida, sinal `−` e contagem `−N`), com as regras e o contraste do §3.3.

## 15. Stack e verificação

- `antd@^6.7` e React 19 (a v6 não precisa do patch de React 19), `cssVar` ligado, `hashed: false`.
- Tokens de componente do shell no `buildTheme`: `Layout.headerPadding` `'0 16px'` e
  `Menu.itemMarginInline` 8. Em `tokens.ts`, `colorTextQuaternary` recebe o mesmo `text3`.
- Tailwind v4 só para layout, com `@layer theme, base, antd, components, utilities;` antes do
  `@import 'tailwindcss'` e `StyleProvider layer` no antd. O preflight continua ligado.
- `npm run design:audit` confere o que do protótipo já existe no código
  ([checklist](prototipo/checklist.json)). Itens visuais só fecham com a validação do usuário no
  app rodando.
