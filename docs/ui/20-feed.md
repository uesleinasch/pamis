# Feed — sino, painel e tela

O lugar para tudo o que a Pamis quer contar ou perguntar: avisos de workflows, times, prazos,
integrações, MCP e sistema, e as perguntas que esperam resposta. Regras de desenho no guia §7 (sino)
e §8 "Feed"; protótipo: o sino no header e `#feed`. Cada entrada é um **item do Feed**; "notificação
do sistema" é só o aviso nativo do sistema operacional.

Os dados vêm de `hooks/useFeed.ts`: `useFeedCounts` (`feed:counts`) e `useFeed(filtros)`
(`feed:list`), os dois relidos no evento `feed:refresh`, que o main emite em toda escrita (publicar,
marcar, responder, apagar, poda). As regras puras de exibição (destino do clique, contexto, grupos por dia,
texto da resposta) ficam em `lib/feedView.ts`.

## Sino (`components/shell/FeedBell.tsx`)

- Botão padrão do header com o ícone `Bell`, entre Aparência e Nova tarefa.
- `Badge` pequeno com o número de **não lidos**, na cor primária; com pergunta esperando resposta,
  na cor de aviso (`warning`). O texto do badge usa `colorTextLightSolid` (o `onPrimary` da paleta),
  legível nos dois temas.
- Dica e rótulo acessível dizem as duas contas: "Feed: 6 não lidos, 3 precisam de você" (ou "Feed:
  Nenhum não lido").
- Clicar abre e fecha o painel.

## Painel (`components/feed/FeedDrawer.tsx`)

`Drawer` à direita, 420px (tela cheia abaixo de `sm`). Só busca os itens enquanto está aberto.

- **Título** Feed; no `extra`, **Marcar todas como lidas** (`CheckCheck`, desligado sem não lidos)
  e **Configurar o Feed** (`Settings2`, abre `/settings?section=feed`, a seção Feed das Configurações;
  ver `11-configuracoes.md`).
- **`Segmented` em bloco**: Todos, Não lidos e Precisam de você ("Para você" abaixo de `sm`), com as
  contas em mono.
  - Todos: até 100 itens mais recentes e, sempre, todas as perguntas esperando (lidas à parte, para
    nenhuma ficar de fora pelo limite). As perguntas esperando vêm no grupo "Precisam de você"
    (`MessageCircleQuestion` em `warning`) no topo.
  - Não lidos: `unread: true`. Precisam de você: `state: 'aguardando'`.
- **Grupos por dia** (Hoje, Ontem, "Sexta-feira, 13 de novembro"; o ano aparece quando não é o
  atual), do mais novo ao mais velho, cada um com a conta em mono. Cada grupo é uma lista
  (`role="list"`, itens `listitem`).
- **Vazio**: `Empty` com o texto da aba ("O Feed está vazio…", "Tudo lido.", "Nenhuma pergunta
  esperando você."). Carregando: `Spin`. Falha na primeira leitura: `Empty` com Tentar de novo.
- **Rodapé**: "Lidos e respondidos somem em 30 dias" e **Abrir o Feed** (`ArrowRight`), que leva a
  `/feed` com o filtro da aba (`?state=nao_lido` ou `?state=aguardando`).

### Item (`components/feed/FeedListItem.tsx`)

Reaproveitado pela tela `/feed` abaixo de `md`, onde o clique abre o detalhe em vez de navegar.

- Ícone em quadro de 28px (`FeedIcon`): o da origem (Workflow `Waypoints`, Time `UsersRound`, Prazo
  `CalendarClock`, Integrações `RefreshCw`, MCP `Cable`, Sistema `Monitor`), ou
  `MessageCircleQuestion` para pergunta e `ShieldQuestion` para permissão. Cor `warning` para
  pergunta esperando e aviso, `error` para falha, `textSecondary` no resto (`feedIcons.ts`).
- Linha de cima: origem (com a sub-origem e "permissão", reticências), hora em mono e o ponto
  primário de não lido.
- Título (um `button`, que leva o foco do teclado; até 2 linhas, quebra em qualquer ponto), texto em
  até 2 linhas e o contexto (workflow, execução, passo, membro · time, tarefa; números em mono) numa
  linha com reticências.
- Pergunta: a peça de resposta (abaixo).
- À direita, empilhados: **Marcar como lido / não lido** (`MailOpen`/`Mail`) e **Apagar**
  (`Trash2`, botão de ícone com a dica "Apagar"), que pede confirmação (ver "Apagar" abaixo).
- Não lido: fundo `primarySoft` (variável `--ct-feed-unread`, posta no próprio item, um pouco mais claro no hover) e título
  em 600.
- **Clique** marca como lido e leva ao destino: `route` do item; sem ela, a execução, a tarefa, o
  time ou o workflow (`feedRoute`). Sem destino, só marca como lido e o painel fica aberto.

### Peça de resposta (`components/feed/FeedAnswer.tsx`)

A mesma no painel, na lista e no detalhe da tela. Grava por `feed:answer`, que marca o item como lido; sucesso avisa por
`message` ("Resposta enviada: a execução #66 segue."), falha mostra o erro do main.

- **Confirmar ou negar**: Confirmar (primário, `Check`) e Negar (`X`, padrão).
- **Texto**: `TextArea` de 2 a 6 linhas, até 2.000 caracteres, "Ctrl+Enter envia" e Responder
  (`Send`, desligado vazio).
- **Permissão de ferramenta**: a ferramenta e a entrada num bloco mono que quebra em qualquer ponto,
  o `Checkbox` "Sempre permitir `<regra>` neste workflow" (no Bash que dá para separar em partes, "Sempre
  permitir comandos assim neste workflow", com um `Select` de etiquetas; lista vazia desliga o Permitir) e Permitir (primário, `ShieldCheck`) e
  Negar. Marcado, Permitir envia `sempre`. Item sem `permission_rule` (comando git ou rm
  destrutivo de um passo de workflow) não tem o `Checkbox`: cada vez pede de novo, e a dica do
  painel troca a frase do "Sempre permitir" por "Comando destrutivo pede a sua permissão a cada vez."
- **Respondida**: `CircleCheck` "Você respondeu **Confirmado** às 16:25" (dia e hora quando não é
  hoje; "(sempre neste workflow)" quando foi `sempre`). **Expirada**: `Hourglass` "Expirou sem
  resposta." e o motivo.

## Tela (`pages/FeedPage.tsx`, rota `/feed`)

Item **Feed** (`Bell`) no rodapé da sidebar, antes de Terminais, com o número de perguntas
esperando resposta num `Badge` em `warning` (dica "3 precisam de você"; vem de `useFeedCounts` em
`useNavCounts`). O título do header é "Feed".

- **Topo**: o texto da tela e, em mono, "6 não lidos · 42 no total" (`feed:counts`).
- **Aviso**: `Alert` de aviso "3 perguntas esperam sua resposta" com **Mostrar só elas**, quando há
  pergunta esperando e o filtro de status não é Aguardando resposta.
- **Barra**: busca ("Buscar no título, texto e contexto", com debounce), **Origem** (Todas as
  origens ou uma, com o ícone da origem), **Status** (exclusivo: Qualquer status, Não lido, Lido,
  Aguardando resposta, Respondida, Expirada, com ícone) e **Marcar todas como lidas** (`CheckCheck`).
  O status mora na URL (`?state=`), então "Abrir o Feed" do painel chega filtrado; valor
  desconhecido vale como Qualquer status (`feedStateParam`). `?id=<item>` abre o item (é o que
  "Abrir no Feed" da execução usa); a seleção segue a URL quando ela muda. Nada abre sozinho: sem
  clique nem `?id=`, o detalhe fica fechado (as perguntas esperando chegam pelo aviso "Mostrar só
  elas"). Filtro, busca e página vão ao SQL
  (`feed:list` com `origin`, `state`, `search`, `limit` e `offset`); o renderer só agrupa.
- **Lista** (a partir de `md`): `Table` no molde do Arquivo, agrupada por dia (`CalendarDays`, nome
  do dia e a conta em mono), com seleção. Colunas: ícone, **Item** (ponto de não lido, título num
  `button` com reticências até 640px, em 600 quando não lido e na cor primária com `aria-current`
  quando aberto; o texto numa linha), **Origem** (a partir de `lg`; sem ela, a origem vai antes do
  texto), **Contexto** (a partir de
  `xxl`), **Status** (chip `FeedStateChip`: ícone e texto, cores dos status de tarefa) e **Hora**
  (mono). Clicar na linha abre o detalhe e marca como lido. A linha não tem ação própria: apagar é
  pelo detalhe ou pelo lote.
- **Abaixo de `md`**: os grupos por dia com o mesmo `FeedListItem` do painel.
- **Páginas de 100**: com mais itens, "Mais recentes" e "Mais antigos" e o intervalo em mono
  ("101–200"). Trocar filtro ou busca volta à primeira página; página que fica vazia (ex.: depois
  de apagar todos os itens dela) volta uma página.
- **Lote**: com linhas marcadas, a barra flutuante (`FloatingActionBar`) com "2 selecionados",
  Limpar, **Marcar como lidos** (`MailOpen`), **Marcar como não lidos** (`Mail`) e **Apagar**
  (`Trash2`, `danger`; desligado com a dica de bloqueio quando todos os marcados são perguntas de
  execução esperando).
- **Vazio**: sem filtro, "O Feed está vazio. Avisos de workflows, times, prazos, integrações, MCP e
  sistema chegam aqui."; com filtro, "Nenhum item com esses filtros." e **Limpar filtros**. Falha
  na primeira leitura: Tentar de novo.

### Detalhe (`components/feed/FeedDetail.tsx`)

Sempre num `Drawer` "Item do Feed" à direita, de 440px (tela cheia abaixo de `sm`), em toda
largura; não há painel ao lado da tabela. Abre só pelo clique num item ou por `?id=`. O item é
relido por `feed:get` (`useFeedItem`), então continua aberto mesmo quando sai do filtro (ex.: Não
lido, depois de lido); enquanto carrega, `Spin`. `?id=` de item apagado ou podado abre o Drawer com
o `Empty` "Este item não existe mais.". Falha ao ler um item que não está na página:
`LoadErrorAlert` "Não deu para carregar o item", com a mensagem do erro e **Tentar de novo**.

- Ícone, origem (reticências) e o chip do estado; título 16/600 que quebra em qualquer ponto; dia e
  hora (mono); o texto inteiro.
- **Sua resposta** (ou **Resposta**): a peça de resposta e, em pergunta de execução ainda
  esperando, a nota do que acontece depois (permissão: só o passo que pediu recebe; demais: o tempo
  esperando não conta no limite do passo).
- **Contexto** (`Link`, `Field`): Workflow, Execução (mono), Passo (leva à execução), Time (com a
  bolinha da cor do time, `TeamLabel`), Membro (leva ao organograma do time; "· modo iterativo" em
  secundário quando o membro está nesse modo) e Tarefa (`#id` em mono e nome), todos links com
  reticências. `team_color` e `member_iterative` vêm do join da listagem (`feedQueries.ts`).
- Botões: o destino (`feedTarget`: "Abrir execução #66", "Abrir tarefa #698", "Abrir time", "Abrir
  workflow", "Abrir Configurações"), **Marcar como lido / não lido** e, à direita, **Apagar**
  (`Trash2`, `danger`). Apagar fecha o Drawer.
- Pergunta de execução esperando: Apagar desligado, com a dica e a linha "Responda ou cancele a
  execução antes de apagar."

## Apagar

Exclusão definitiva, sem lixeira, por `feed:delete` (ids, 1 a 1.000), que devolve quantos apagou e
emite `feed:refresh`. Painel, detalhe e lote usam `components/feed/useFeedDelete.ts`:

- Confirmação por `modal.confirm` do `App.useApp()`: "Apagar este item do Feed?" (um item) ou
  "Apagar 3 itens do Feed?", com "O item some do Feed de vez. Não dá para desfazer." e, no lote com
  bloqueados, quantas perguntas ficam. Botão Apagar `danger` e Cancelar.
- Depois, `message`: "Item apagado." / "3 itens apagados."; se o main apagou menos que o pedido,
  aviso com quantas perguntas ficaram.
- **Pergunta esperando ligada a uma execução não apaga** (`isFeedDeletable` em `shared/feed.ts`):
  a guarda está no `DELETE` do main (`deleteFeedItems` em `feedQueries.ts`), então vale para IPC e
  MCP. Na tela o botão fica desligado com "Responda ou cancele a execução antes de apagar"; o lote
  pula essas e avisa. Pergunta esperando sem execução (a do MCP) apaga.
- Textos em `lib/feedView.ts` (`feedDeleteConfirm`, `feedDeleteResult`).
