# Visão geral

## O que é a Pamis

Aplicativo de desktop (Electron) para gestão pessoal de tarefas e tempo, organizado em torno do
método **GTD** (*Getting Things Done*). Local-first: tudo vive num SQLite na máquina do usuário;
a sincronização com o Notion é opcional e unidirecional (app → Notion).

Duas ideias convivem na interface e às vezes competem por espaço:

1. **Sistema GTD completo** — inbox, contextos, projetos, áreas, horizontes, revisão semanal.
2. **Cronômetro de tarefas** — timer por tarefa, sessões, limite de tempo, alerta de *time leak*.

Toda a interface está em português. A janela principal tem tema claro e escuro (padrão: seguir o
sistema), escolhido em Configurações → Aparência, no menu de aparência do header ou na paleta. O
timer flutuante e a captura rápida seguem o mesmo tema e a mesma densidade (F8-a).

A base visual é o Ant Design, com as cores, fontes e raios definidos em `src/renderer/src/theme/`
(ver [14](14-design-tokens.md)). O Tailwind sobrou só para layout (`flex`, `h-full`, `overflow-*`);
não há classe de cor do Tailwind nem hex solto em componente.

## Vocabulário do domínio

Estes termos aparecem literalmente na tela e devem ser preservados num redesenho.

### Status da tarefa (`TaskStatus`)

O ciclo de vida GTD. Uma tarefa tem exatamente um status.

O `StatusChip` (`components/chips/`) mostra ícone e rótulo, nunca só a cor; as cores vêm de
`STATUS_COLORS` em `theme/semantic.ts`, uma versão para cada tema.

| Valor | Rótulo no chip | Ícone | Cor | Significado |
| --- | --- | --- | --- | --- |
| `inbox` | Inbox | `Inbox` | ardósia | Capturado, ainda não processado |
| `aguardando` | Aguardando | `Hourglass` | âmbar | Delegado / esperando terceiro |
| `proximas` | Próximas | `CircleArrowRight` | azul | Próxima ação, pronta para execução |
| `executando` | Executando | `CirclePlay` | verde | Em andamento |
| `finalizada` | Finalizada | `CircleCheck` | verde acinzentado | Concluída |
| `someday` | Someday | `Lightbulb` | azul-petróleo | Talvez um dia |

Chip, menus e seletores usam o mesmo `STATUS_LABELS` de `shared/types.ts`. O
timer rodando aparece como `LiveDot` (ponto verde que pulsa), não como chip pulsando.

### Categoria da tarefa (`TaskCategory`)

Prioridade/natureza. Independente do status.

| Valor | Rótulo no chip | Ícone | Cor |
| --- | --- | --- | --- |
| `urgente` | Urgente | `Flame` | vermelho |
| `prioridade` | Prioridade | `Flag` | laranja |
| `normal` | Normal | — | sem cor: só borda e texto secundário |
| `time_leak` | Time leak | `Clock` | âmbar |

O `CategoryChip` lê `CATEGORY_COLORS` de `theme/semantic.ts`; chip e menus usam o mesmo
`CATEGORY_LABELS` de `shared/types.ts`.

**Time leak** é a categoria mais visualmente carregada do app: identifica tarefas que consomem
tempo sem gerar valor. O fundo do card/linha muda conforme o tempo acumulado (amarelo → laranja →
vermelho; níveis em Configurações → Fluxo de trabalho, padrão 30 min, 1 h e 2 h), e a partir do
nível laranja o sistema dispara notificação a cada 5 minutos (intervalo também configurável).

### Nível de energia (`EnergyLevel`)

Quanto de disposição a tarefa exige. Usado como filtro mental e alimenta o gráfico do dashboard.

O `EnergyMeter` desenha três barras na cor primária; o nível é quantas estão cheias, e o tooltip
diz "Energia alta/média/baixa". Não há emoji nem cor própria por nível.

| Valor | Rótulo (`ENERGY_LABELS`, `shared/types.ts`) | Barras cheias |
| --- | --- | --- |
| `alto` | Alta | 3 |
| `medio` | Média | 2 |
| `baixo` | Baixa | 1 |

Onde o nível aparece sem o medidor (filtro, dashboard, tooltip), o texto é "Energia alta/média/
baixa".

### Demais entidades

- **Contexto** — *onde* ou *com o que* a ação pode ser feita (`@computador`, `@telefone`). Tem nome,
  emoji e cor. Uma tarefa pode ter vários. Oito contextos padrão são criados na primeira execução.
- **Tag** — rótulo livre, criado enquanto se digita. Tem nome e cor. Uma tarefa pode
  ter várias.
- **Projeto** — resultado que exige mais de uma ação. Tem nome, descrição, *outcome* (resultado
  desejado), status (`active` / `someday` / `done` / `archived`), cor, data limite e área.
- **Área de foco** (Horizonte 2) — responsabilidade contínua (Carreira, Saúde). Tem nome, descrição e
  emoji. Agrupa projetos.
- **Meta / Visão / Propósito** (Horizontes 3, 4 e 5) — objetivos de longo prazo, opcionalmente
  ligados a uma área.
- **Bloco de tempo** — reserva de agenda (`data`, `início`, `fim`) apontando para uma tarefa.
- **Revisão semanal** — sessão com checklist de 8 itens, notas e carimbo de conclusão.

### Relações entre tarefas

- **Subtarefa** — `parent_task_id`. Uma tarefa-pai exibe barra de progresso e contador `feitas/total`.
- **Dependência** — "depende de". Enquanto a dependência não estiver `finalizada`, a tarefa fica
  **bloqueada**: cadeado laranja em toda listagem e botão Iniciar desabilitado.
- **Recorrência** — `daily` / `weekly` / `monthly`. Concluir a tarefa gera a próxima instância.

## Estrutura da janela principal

```
┌──────────┬───────────────────────────────────────────────────┐
│ Sider    │ Header — 52px: título da tela · [Nova tarefa]     │
│ 232px    ├───────────────────────────────────────────────────┤
│ (64px    │ Content — a rota ativa (h-full, nunca 100vh)      │
│ recolhida)│                                                  │
│          ├───────────────────────────────────────────────────┤
│          │ TerminalPanel (quando aberto)                     │
│          ├───────────────────────────────────────────────────┤
│          │ StatusBar — 28px: Notion · Google · Jira · MCP …  │
└──────────┴───────────────────────────────────────────────────┘
Sobrepostos: message e modal do antd (App.useApp()), CommandPalette, NewTaskModal
```

Dentro do `Content`, a página usa `PageContainer` (`components/shell/`): 24px de margem lateral,
20px em cima e 32px embaixo (12, 12 e 24 abaixo de `md`), e largura máxima de 1480px centralizada; com
`fullWidth` a largura é livre (calendário, cadernos, modo foco). `padBlock` deixa só o padding de
cima ou de baixo, para telas com cabeçalho fixo e conteúdo rolável, como a lista de tarefas.

O shell é `components/shell/AppShell.tsx` (antd `Layout`), com as rotas aninhadas no `HashRouter`
(`App.tsx`); `/float` e `/quick-capture` ficam fora dele. Sidebar, header, conteúdo e terminal têm
cada um o seu `RegionBoundary`: se um quebra, os outros continuam. Rota desconhecida (link antigo
do Feed ou do `open_in_app`) mostra `NotFoundPage`: `Result` 404 "Esta tela não existe" com
**Ir para Tarefas**, no mesmo padrão do "Time não encontrado".

O `HashRouter` troca de rota numa transição (`startTransition`): até ela entrar, a tela anterior
segue na tela e clicável. O `Content` (`<main>`) leva `data-route` com a rota já desenhada
(`pathname + search`); os testes de UI (`goto` em `ui-tests/app.ts`) esperam por ele.

Abaixo do breakpoint `lg` (992px) a sidebar fica sempre recolhida em 64px e o item "Recolher menu"
some; abaixo de `md` (768px) ela sai e abre num `Drawer` pelo botão de menu do header, que fecha ao
navegar (`Grid.useBreakpoint`).

Dimensões da janela: `1024 × 700`, mínimo `400 × 600`, moldura nativa do SO com menu escondido
(`autoHideMenuBar`). Os canais `window:minimize` / `maximize` / `close` existem no preload mas **não
estão ligados a nenhum botão**.

### Sidebar (`components/shell/SiderNav.tsx`)

Em todas as rotas. Logo "Pamis" (`PamisLogo`, Denk One; só "P" com a sidebar recolhida, com o nome por
extenso no `title`) e quatro grupos, como no guia de design §7. Itens e rotas em `navigation.ts`:

| Grupo | Item | Ícone | Rota | Indicador |
| --- | --- | --- | --- | --- |
| Fluxo | Tarefas | `ListTodo` | `/` (marcado também em `/task/:id`) | tarefas no Inbox |
| Fluxo | Hoje | `CalendarDays` | `/today` | tarefas não finalizadas no plano de hoje |
| Fluxo | Calendário | `Calendar` | `/calendar` | — |
| Fluxo | Revisão semanal | `ClipboardCheck` | `/review` | ponto âmbar sem revisão concluída em 7 dias |
| Organizar | Projetos | `FolderKanban` | `/projects` (e `/project/:id`) | projetos ativos |
| Organizar | Horizontes | `Mountain` | `/horizons` | — |
| Organizar | Contextos e tags | `Tags` | `/contexts` (e `/tags`) | — |
| Conhecimento | Cadernos | `NotebookTabs` | `/notebooks` | — |
| Conhecimento | Memória | `Brain` | `/memory` | sugestões para revisar |
| Conhecimento | Grafo | `ChartNetwork` | `/graph` | — |
| Conhecimento | Dashboard | `BarChart3` | `/dashboard` | — |
| Automação | Times | `UsersRound` | `/teams` (e `/teams/:id`) | — |
| Automação | Workflows | `Waypoints` | `/workflows` (e `/workflows/...`) | execuções pausadas ou aguardando sua resposta |
| Automação | Agentes e Skills | `Bot` | `/catalog` (e `/catalog/...`) | — |
| Rodapé | Feed | `Bell` | `/feed` | perguntas esperando resposta (badge em `warning`) |
| Rodapé | Terminais | `SquareTerminal` | alterna o painel (`Ctrl + '`); desabilitado sem sessão | sessões abertas |
| Rodapé | Arquivo | `Archive` | `/archived` | — |
| Rodapé | Configurações | `Settings` | `/settings` | — |
| Rodapé | Recolher menu | `PanelLeftClose` | alterna 232px ⇄ 64px (`ticktask:siderCollapsed`) | — |

Os contadores (`useNavCounts`) são relidos a cada troca de rota e a cada `tasks:refresh`; o de
Memória, só a cada `tasks:refresh`; o de Workflows, a cada `workflows:refresh` e a cada mudança de
estado de uma execução; o do Feed, a cada `feed:refresh`.

### Header (`components/shell/ShellHeader.tsx`)

Grid de três zonas (`minmax(0, 1fr) · 200–520px · minmax(max-content, 1fr)`): a zona da esquerda
pode encolher, então numa janela estreita o título da tela corta com reticências antes de os botões
da direita apertarem.

- **Esquerda:** botão de menu (só abaixo de `md`, abre o `Drawer`) e o título da tela (`screenTitle`).
- **Centro:** `HeaderCapture`, o campo "Capturar para o Inbox…": Enter grava pelo mesmo
  `quickCapture` da janela de captura rápida e confirma com `message`. Some abaixo de `sm`.
- **Direita:** `RunningTimersPill`: o tempo do timer iniciado por último e, com mais de um, o
  número; abaixo de `md` fica compacta (ponto ao vivo e tempo, sem o número). O popover lista
  todos, com link para a tarefa e botão de pausar. Substitui
  o antigo `FloatingTimer`. Depois, **Buscar** (abre a paleta; mostra "Ctrl K" a partir de `xxl`),
  **Aparência** (`Dropdown` com o grupo Tema — Seguir o sistema, Claro, Escuro, com o atual
  marcado — e a troca de densidade; o ícone do botão segue o tema escolhido: `Monitor`, `Sun` ou
  `Moon`), o **sino do Feed** (`FeedBell`: badge de não lidos, na cor de aviso quando há pergunta
  esperando; abre o painel do Feed, ver [20-feed.md](20-feed.md)) e **Nova tarefa** (só ícone com tooltip abaixo de `lg`), que abre o
  `NewTaskModal` montado no shell, por cima da tela atual (`lib/newTaskRequest.ts`).

As telas não têm mais botão "Voltar"; só os detalhes (tarefa e projeto) mantêm o seu.

### Barra de status (`components/shell/StatusBar.tsx`)

Faixa de 28px no pé da coluna de conteúdo, com indicadores passivos: Notion, Google Calendar e Jira
(ponto + texto: sincronizando, sincronizado há X, não conectado, com erro) e o MCP (porta, parado
ou desligado). Erro vira ponto vermelho com tooltip; clicar abre Configurações. À direita, a dica
de que fechar a janela mantém o app na bandeja. Com execução de workflow ativa, aparece também
"N rodando · N pausada · N aguardando você · N na fila" (`Waypoints`), que abre a aba Execuções (ver
`18-workflows.md`). Abaixo de `md` ficam só o Notion e as execuções. O estado inicial
vem das configs (`notionGetConfig`, `gcalGetStatus`, `jiraGetStatus`, `mcpGetStatus`, relidas a
cada troca de rota) e muda com os eventos de sync; as regras ficam em `integrationStatus.ts`
(testado). Substituiu o banner `SyncNotification`.

### Paleta de comandos (`components/shell/CommandPalette.tsx`)

`Ctrl+K` (ou `Cmd+K`) em qualquer rota da janela principal, menos com o foco no terminal, onde o
atalho é do shell. Um `Modal` com campo de busca e lista navegável por setas e Enter:

- **Ações:** capturar o texto digitado no Inbox (o substituto da captura do header abaixo de `sm`)
  alternar a densidade e trocar o tema ("Tema: Claro", "Tema: Escuro", "Tema: Seguir o sistema",
  menos o que já está ativo).
- **Ir para:** uma entrada por tela da sidebar.
- **Tarefas:** `listTasks({ search, limit: 8 })`, com botão para iniciar o timer de quem não está
  rodando.
- **Projetos:** `listProjects` ao abrir a paleta, filtrado pelo nome (sem acento e caixa) ou pelo
  número exato (`12` ou `#12`, que vem primeiro), até 5, abrindo `/project/<id>`; a dica é `#id`, ou
  `#id · Arquivado`.
- **Times:** para cada time, "Time <nome> · organograma", "· tarefas" e "· fila" (abrem
  `/teams/<id>` na aba) e "Tarefas do time <nome>" (abre a lista com `?status=all&time=<id>`).
- **Execuções:** ao abrir a paleta, as execuções ativas e, até completar 5, as mais recentes
  (`listWorkflowRuns`), "Execução #id · workflow" com o estado na dica, abrindo
  `/workflows/runs/<id>`.
- **Páginas:** `searchPages`, até 5, abrindo `/notebooks?page=<id>`.

A busca espera 150 ms sem digitar e descarta respostas atrasadas. A filtragem de comandos ignora
acento e caixa (`paletteCommands.ts`, testado).

### Aviso de migração da marca (`components/shell/BrandNoticeModal.tsx`)

`Modal` de 520px que o `AppShell` abre uma vez na janela principal, até o clique em **Entendi** ou
no fechar (`pamis:brandNoticeSeen` no `localStorage`). Só abre para quem já usava o app: alguma
preferência guardada no `localStorage` ou alguma task no banco (`brandNotice.ts`); numa instalação
nova, a chave é gravada sem mostrar nada. Título é a logo; depois "Personal Action &
Mind Inbox System", "CrafyTask agora é Pamis", "Só o nome mudou…" e quatro linhas com ícone: Nome
novo (`Type`), Servidor MCP agora é `pamis` (`Plug`), Google e Notion (`CalendarDays`) e Seus dados
(`Database`). A linha do MCP aceita o estado da migração do registro (botão **Migrar para pamis**,
"Claude Code já usa pamis" ou a falha com **Ver em Servidor MCP**, que abre
`/settings?section=mcp`). O estado vem de `stores/mcpRegistrationStore.ts`, o mesmo de
Configurações → Servidor MCP, lido quando o aviso abre; sem registro antigo no Claude Code (ou sem o
Claude Code), a linha sai sem ação. Configurações → Sobre reabre o mesmo aviso (`useBrandNoticeStore`).

## Rotas

| Rota | Tela | Documento | Sub-página¹ |
| --- | --- | --- | --- |
| `/` | Lista de tarefas | [01](01-lista-de-tarefas.md) | não |
| `/task/:id` | Detalhe da tarefa | [02](02-detalhe-da-tarefa.md) | sim |
| `/today` | Plano do dia | [03](03-plano-do-dia.md) | sim |
| `/calendar` | Calendário | [04](04-calendario.md) | sim |
| `/notebooks` | Cadernos | [17](17-cadernos.md) | sim |
| `/memory` | Memória | [21](21-memoria.md) | sim |
| `/graph` | Grafo (`?node=`, `?project=`) | [22](22-grafo.md) | sim |
| `/workflows` | Central de Workflows (`?tab=runs` para Execuções) | [18](18-workflows.md) | sim |
| `/workflows/:id` | Editor do workflow | [18](18-workflows.md) | sim |
| `/workflows/runs/:id` | Execução | [18](18-workflows.md) | sim |
| `/catalog` | Agentes e Skills (`?tab=skills`, `?team=`) | [18](18-workflows.md) | sim |
| `/catalog/agents/:id` | Agente (`/workflows/agents/:id` redireciona) | [18](18-workflows.md) | sim |
| `/catalog/skills/:id` | Skill (`/workflows/skills/:id` redireciona) | [18](18-workflows.md) | sim |
| `/teams` | Times | [19](19-times.md) | sim |
| `/teams/:id` | Tela do time | [19](19-times.md) | sim |
| `/projects` | Projetos | [05](05-projetos.md) | sim |
| `/project/:id` | Detalhe do projeto | [05](05-projetos.md) | sim |
| `/horizons` | Horizontes GTD | [06](06-horizontes.md) | sim |
| `/review` | Revisão semanal | [07](07-revisao-semanal.md) | sim |
| `/dashboard` | Dashboard | [08](08-dashboard.md) | sim |
| `/contexts` | Contextos e tags (aba Contextos) | [09](09-contextos-e-tags.md) | sim |
| `/tags` | Contextos e tags (aba Tags) | [09](09-contextos-e-tags.md) | sim |
| `/feed` | Feed (`?state=` filtra o status) | [20](20-feed.md) | sim |
| `/archived` | Arquivo | [10](10-arquivadas.md) | sim |
| `/settings` | Configurações | [11](11-configuracoes.md) | sim |
| `/float` | Timer flutuante | [12](12-janelas-auxiliares.md) | janela própria |
| `/quick-capture` | Captura rápida | [12](12-janelas-auxiliares.md) | janela própria |

¹ "Sub-página" decidia onde aparecia o antigo `FloatingTimer`. Com a pílula de timers no header
(F1-d), todas as rotas se comportam igual.

## As três janelas

Todas as três carregam **o mesmo bundle do renderer** e se diferenciam pelo hash da URL.

| Janela | Rota | Dimensões | Características |
| --- | --- | --- | --- |
| Principal | `#/` | 1024×700 (mín. 400×600) | moldura do SO, menu escondido |
| Timer flutuante | `#/float` | 300 × dinâmica (44px por timer, até 5, + rodapé 44 + 16) | sem moldura, transparente, sempre no topo, fora da barra de tarefas, arrastável |
| Captura rápida | `#/quick-capture` | 400×140, centralizada a 1/3 da altura | sem moldura, transparente, sempre no topo, fecha ao perder o foco |

Regras de exibição do float, decididas no processo principal (não pelo renderer):

- **Minimizar** ou **fechar** a janela principal → mostra o float **se houver timer rodando**.
- Timer que começa com a janela principal escondida ou minimizada (ex.: `work_session start` do
  MCP com o app na bandeja) → mostra o float.
- **Mostrar**, **restaurar** ou **focar** a janela principal → esconde o float.
- Fechar a janela principal não encerra o app: ele fica na bandeja.

O app também registra um **ícone de bandeja** (Abrir Pamis · Captura rápida · Sair) e um **atalho
global** (padrão `Ctrl/Cmd + Shift + Space`, trocado em Configurações → Geral) que abre a captura
rápida de qualquer lugar do sistema.

## Padrões que se repetem em toda tela

Reconhecer estes padrões evita redesenhar a mesma coisa quinze vezes. A regra de cada um está no
[guia de design](../design/guia-de-design.md) (§10 e §11); aqui fica onde ele aparece no código.

### 1. Começo da página

O título da tela fica no header do shell (`screenTitle`), não na página. A página começa direto
pelo conteúdo ou por uma barra de ferramentas: um `Flex` com `wrap`, busca (`Input` com o ícone
`Search`) e ordenação (`Select`) à esquerda, e o alternador de visão (`Segmented`, Cards/Tabela) à
direita. Não há botão "Voltar" nas telas da sidebar; só os detalhes (tarefa e projeto) mantêm o seu.

### 2. Casca de página

```tsx
<div className="h-full overflow-y-auto">
  <PageContainer>…</PageContainer>
</div>
```

É o molde de Arquivo, Dashboard, Horizontes, Contextos e tags, Projetos, detalhe do projeto,
Configurações, Hoje e da lista de tarefas. A rolagem é a nativa do navegador (não há mais
`ScrollArea`). O `h-full` (não `h-screen`) é deliberado: o `Content` do shell já descontou a altura
do header. Detalhe da tarefa, revisão semanal, calendário e cadernos dividem a altura em painéis e
rolam cada painel por conta própria; calendário e cadernos usam `PageContainer fullWidth`.

### 3. Abas e alternadores

Filtros de status (lista de tarefas, projetos, contextos e tags) são `Tabs` do antd com ícone,
rótulo e contador (`StatusTabLabel`, `ProjectTabLabel`). Em Projetos, abaixo de `md`, as abas viram
um `Select`. Alternar a forma de ver a mesma coisa (Tabela/Cards/Kanban, período do dashboard,
Notas/Desenho) é `Segmented`.

### 4. Superfície

`Card` do antd, com o raio grande do tema (12px) e borda `colorBorderSecondary`, sem sombra. Sombra
só no que flutua (popover, modal, barra de ações em massa, bloco arrastado), sempre a mesma
`boxShadowSecondary`. Tabelas são `Table` do antd, com linha clicável e o menu da linha por
`MenuRow`.

### 5. Menus e ações reveladas

Cartões e linhas têm o botão `⋯` sempre visível e o mesmo menu no botão direito (`Dropdown` com
`trigger={['contextMenu']}`; em tabela, `MenuRow`). Ação que só aparece no hover sobrou em listas
densas: a árvore de páginas dos cadernos (`.ct-nb-act`), o fechar das abas do terminal
(`.ct-term-item-close`) e a alça de redimensionar bloco no calendário. As duas primeiras também
aparecem com o foco do teclado (`:focus-within`).

### 6. Estado vazio

`Empty` do antd com uma frase específica da tela ou da aba e, quando faz sentido, uma ação (ex.:
"Abrir o plano do dia", "Abrir projetos" nos níveis de Horizontes). Usado na lista de tarefas, Hoje,
Projetos, Horizontes, Contextos e tags, Arquivo, Cadernos, detalhe da tarefa, agenda do calendário,
passos da revisão e cartões do dashboard.

### 7. Confirmação

Destrutiva sempre confirma, citando o que será afetado. Exclusões e operações que mexem em muitos
itens usam `modal.confirm` de `App.useApp()` (tarefa, projeto, área, meta, contexto, tag, caderno,
arquivadas, restauração de backup, token do MCP, revisão). Ações curtas presas a um botão usam
`Popconfirm` ("Excluir esta sessão?", limpar o Notion, desconectar a conta Google e o Jira).

### 8. Feedback de ação

`message` de `App.useApp()` para sucesso e erro, no topo da janela. `notification` só no terminal.
Sincronização (Notion, Google Calendar, Jira) não gera aviso: aparece na barra de status.
Carregamento é `Spin` ou `Skeleton` no lugar do conteúdo.

### 9. Falha isolada

Cada região (sidebar, header, rota, editores, terminal, gráficos do dashboard, fluxo da revisão)
fica dentro de um `RegionBoundary`: se quebra, mostra um `Result` "Esta área falhou" com "Tentar de
novo" e "Copiar detalhes", e o resto da janela continua.

### 10. Cor com significado

Status, categoria e energia aparecem pelos chips de `components/chips/` (ícone e texto, nunca só a
cor). Qualquer outra cor vem do token do antd (`theme.useToken()` ou `var(--ant-*)` no CSS) ou de
`theme/semantic.ts`.

## Como os dados chegam à tela

Não há store global de dados — apenas o `timerStore` (Zustand) para o cronômetro ao vivo. Cada tela
busca o que precisa através de hooks que chamam `window.api.*` (IPC para o processo principal).

| Hook | Fornece |
| --- | --- |
| `useTasks(filters)` | Lista de tarefas filtrada, 30 por vez (`loadMore`/`hasMore`) + `createTask` / `refreshTasks` |
| `useTaskDetail(id)` | Tarefa, sessões de tempo, update/status/arquivar/deletar |
| `useParentTask(parentId)` | Tarefa pai de uma subtarefa (cabeçalho e Relações), relida a cada `tasks:refresh` |
| `useProjects()` | Projetos |
| `useLabels()` | Contextos e tags com uso e abertas |
| `useCalendarRange(de, até)` | Blocos, tarefas e sessões do intervalo do Calendário |
| `useWeeklyReview()` | Revisão corrente, histórico, indicadores de saúde |
| `timerStore` | Cronômetros ativos |
| `useNotification()` | Notificações do SO |
| `usePersistedState(chave, inicial)` | Preferência de visualização em `localStorage` |
| `useLoadMoreSentinel(hasMore, loadMore)` | Chama `loadMore` quando a sentinela chega perto da tela (`IntersectionObserver`) |

**Atualização entre telas** acontece por evento, não por estado compartilhado: o processo principal
emite `tasks:refresh` e as telas interessadas recarregam. Outros eventos push: `float:update`,
`float:clear`, `timer:stopped`, `task:unblocked`, `notion:syncStart|syncSuccess|syncError`.

## O que a interface memoriza

Chaves em `localStorage`, quase todas via `usePersistedState`:

| Chave | Padrão | Efeito |
| --- | --- | --- |
| `ticktask:theme` | `'system'` | Tema (Seguir o sistema, Claro, Escuro) |
| `ticktask:density` | `'comfortable'` | Densidade da interface |
| `ticktask:siderCollapsed` | `false` | Sidebar recolhida em 64px |
| `ticktask:taskListStatusFilter` | `'inbox'` | Aba de status ativa na lista |
| `ticktask:taskListView` | `'table'` | Tabela, cards ou Kanban na lista |
| `ticktask:taskListGroup` | `'none'` | Agrupamento da lista (projeto, contexto, espaço ou pai do Jira) |
| `ticktask:taskListGroupOrder` | `{}` | Ordem dos grupos arrastados |
| `ticktask:projectTaskView` / `projectTaskGroup` / `projectTaskGroupOrder` | tabela, sem grupo | O mesmo para a lista dentro do projeto |
| `ticktask:projectListViewMode` | `'cards'` | Cards ou tabela em Projetos |
| `ticktask:projects-sort` | `'due'` | Ordenação de Projetos |
| `ticktask:labelsView` | `'cards'` | Cards ou tabela em Contextos e tags |
| `pamis:memoryView` | `'tabela'` | Cards ou tabela em Memória |
| `ticktask:taskInspectorOpen` | `true` | Inspetor aberto no detalhe da tarefa (a partir de `xl`) |
| `ticktask:calendar-show` | todas | O que o Calendário mostra (menu Mostrar) |
| `ticktask:projects-by-area` | `false` | Agrupar Projetos por área |
| `ticktask:review-active` | — | Id da revisão semanal aberta (em `sessionStorage`) |
| `ticktask.notebooks.notebook` / `.section` / `.page` / `.tab` | — | Último caderno, seção, página e aba abertos |
| `pamis:filesTreeWidth` | `280` | Largura em px da árvore na aba Arquivos da tarefa, a mesma para todas as tarefas |
| `settings.section` | `'geral'` | Seção aberta em Configurações |
| `pamis:terminalZoom` | `100` | Tamanho da fonte do terminal em % (70 a 200, passo 10), o mesmo para todos os terminais |
| `terminal.shell` / `terminal.autoTimer` / `terminal.height` | — / `true` / 280 | Shell, timer no primeiro comando e altura do painel |

As chaves antigas da lista (`ticktask:taskListViewMode`, `taskListGrouping`, `taskListGroupBy`,
`executandoKanban`, `executandoKanbanGroupBy`) só são lidas uma vez, para montar o padrão das novas
(`legacyListPrefs` em `lib/taskListView.ts`).

Note a inconsistência de nomenclatura: a maioria usa `ticktask:`, os cadernos usam `ticktask.`, e
Configurações e terminal não têm prefixo. Chave nova usa `pamis:`.
