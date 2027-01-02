# Detalhe da tarefa — `/task/:id`

`src/renderer/src/pages/SingleTaskPage.tsx` orquestra a tela; as peças moram em `components/tasks/`
(`TaskHeader`, `TaskWorkspace`, `TaskInspector`, `TaskTimePanel`, `TaskDetailsPanel`,
`TaskRelationsPanel`) e em `components/editor/FocusOverlay.tsx`. O desenho-alvo está no guia de
design (§7, "Detalhe da task"); esta página descreve o que o código faz hoje.

## Função

1. **Escrever e desenhar** sobre a tarefa — a área principal, porque é nas notas que o trabalho é
   retomado.
2. **Cronometrar** — o bloco do timer fica no cabeçalho, sempre visível.
3. **Editar os dados** da tarefa — no inspetor.

## Layout por largura

| Largura (`Grid.useBreakpoint`) | Onde fica o inspetor |
| --- | --- |
| `xl` ou mais | coluna à direita, 380px (420px em `xxl`), escondível pelo botão **Painel** do cabeçalho. Aberto/fechado fica em `ticktask:taskInspectorOpen` |
| `md` e `lg` | `Drawer` de 400px à direita, com o nome da tarefa no título, aberto pelo botão **Painel** |
| abaixo de `md` | não há inspetor: abas **Notas · Tempo · Detalhes · Relações** abaixo do cabeçalho |

Trocar de arranjo não remonta a área de trabalho (`MovableSlot`): a aba aberta e o que ainda não foi
gravado, como a anotação do Histórico, continuam.

```
┌ Cabeçalho ───────────────────────────────────────────────────────────────┐
│ ← Tarefas / Projeto                                                      │
│ [Status▾] #711                          ● 02:32:10 [Pausar] [✓]  ⌨ ◧ ⋯ │
│ Nome da tarefa                                                           │
│ descrição                                                                │
├ Área de trabalho ─────────────────────────────┬ Inspetor (380–420px) ────┤
│ [Notas | Desenho]      [💾] [⟳] [Foco]        │ [Tempo|Detalhes|Relações]│
│ editor                                        │ conteúdo da aba          │
└───────────────────────────────────────────────┴──────────────────────────┘
```

A página tem `h-full` e rola na vertical (`PageContainer` com as margens do shell). De `md` para
cima, a linha da área de trabalho ocupa o resto da altura (mínimo 520px): o editor e o inspetor
rolam dentro dos seus cartões. Abaixo de `md`, a área de trabalho tem altura mínima de 360px (480px
na aba Desenho) e cresce com o conteúdo.

## Cabeçalho — `TaskHeader`

- **Linha 1:** botão **← Tarefas** (vai para `/`), com projeto `/ Nome do projeto`, que abre o
  projeto, e, numa subtarefa, `/ #id Nome da pai` (`#id` em Geist Mono, nome com reticências até
  320px, tooltip "Abrir a tarefa pai: <nome completo>"), que abre a pai. Em tela estreita a pai
  desce para a linha de baixo e encolhe; nunca passa da borda. Nome e status da pai vêm de
  `hooks/useParentTask.ts`, chamado uma vez em `SingleTaskPage` e passado ao cabeçalho e a Relações; ele relê a pai a cada `tasks:refresh`.
- **Identidade:** **Status** (`Select` do antd, pequeno e preenchido, cada opção com o ícone e a
  cor do status; Executando desabilitado quando a tarefa está bloqueada), o **selo do time**
  (`teams/TaskTeamChip`, classe `ct-teamchip`: ponto na cor do time, nome com reticências até 220px e
  o estado da fila com ícone e texto — Trabalhando, Na fila, Fila parada, Concluída, Só marcada —; sem
  time, borda tracejada com `UsersRound` e "Sem time"; o clique abre Detalhes, rola até o bloco Time
  e o destaca com `ct-flash`), `#id` em `Tag` mono (clique
  ou Enter copia), etiqueta do Jira com tipo · chave · status Jira (só task do Jira), "Arquivada"
  (só arquivada), o **nome** (`Input` sem borda, 22px/600; grava ao sair do campo ou com Enter; vazio volta
  ao nome anterior) e a **descrição** (`TextArea` sem borda, 1 a 4 linhas, grava ao sair).
- **Bloco do timer:** ponto ao vivo quando roda, cronômetro em Geist Mono tabular de 30px (24px
  abaixo de `md`) — `colorTextTertiary` parado, `colorText` rodando, `colorError` a partir do
  limite —, **Iniciar/Pausar** (primário; o texto aparece a partir de `lg`; desabilitado com o
  tooltip "Bloqueada: depende de #id" quando há dependência aberta) e **Finalizar** (para o timer e
  muda o status para Finalizada).
- **Rodar workflow:** `Space.Compact` com o botão `Play` (texto a partir de `lg`) e a seta
  "Escolher o workflow". Com workflow na tarefa, o botão abre o `RunWorkflowModal` com ele e a
  tarefa já escolhida; sem, abre o menu "Rodar com esta tarefa" (workflows com o gatilho "Pela
  task" ligado, `taskWorkflows`; o da tarefa marcado "· da tarefa"). Desabilitado na tarefa arquivada.
- **Ações:** **Terminal** (`TerminalTaskButton`: sem diretório de trabalho, próprio ou herdado do
  projeto, abre o seletor de pasta e depois o terminal; com diretório, alterna o painel de terminal
  na sessão desta task; fica primário quando o painel mostra esta task; ver
  [16-terminal.md](16-terminal.md)), **Campos do Jira** (só task do Jira, abre o `JiraFieldsSheet`),
  **Painel** (de `md` para cima) e o menu **⋯**: Copiar `#id`, Zerar tempo… (confirmação), Arquivar
  (fica na tela; o menu passa a oferecer Desarquivar) ou Desarquivar, Excluir tarefa… (confirmação que cita notas, desenho, Notion e
  Google e, se houver, quantas execuções de workflow ainda não encerradas são canceladas).

### Aviso de outra tarefa no mesmo repositório — `SameRepoBanner`

`Alert` âmbar no topo, só com a tarefa em Executando e o trabalho paralelo desligado: "Outra tarefa
está em andamento neste diretório" ("neste repositório", quando a outra está em outro worktree ou há mais de uma), com
link para cada uma, fechável, e **Trabalhar em paralelo**, que liga a opção no modo de trabalho da
tarefa. Vem de `git:neighbors` (`repoNeighbors.ts`), relido em `tasks:refresh`. A tarefa pai, as
subtarefas dela e as que trabalham em paralelo não contam.

### Barra de propriedades — `TaskPropertyBar`

As pílulas moram em `tasks/propertyPills.tsx`, com `value`/`onChange`, e o modal Nova tarefa usa as
mesmas. A barra só liga cada uma ao `update` da task (e resolve as tags por id).

Pílulas de 28px (classe `.ct-prop` em `main.css`, sobre as variáveis do antd; vazia fica tracejada e
apagada) que abrem um `Popover` de edição (`role="dialog"`, foco no primeiro controle, `aria-expanded`
na pílula). Cada mudança grava na hora; campos de texto gravam ao sair ou com Enter.

| Pílula | Aparece | Edição |
| --- | --- | --- |
| Aguardando (`Hourglass`) | primeira, com status Aguardando ou texto salvo | campo de até 120 caracteres; grava `waiting_for` ao sair ou com Enter (vazio limpa). Com texto: "Aguardando: Revisor externo" na cor de Aguardando; vazia: "Aguardando quem?" |
| Categoria | sempre | os quatro `CategoryChip` (Urgente, Prioridade, Normal, Time leak); Normal aparece como texto |
| Projeto | sempre | `Select` com busca (ativos, someday e o atual, mesmo concluído ou arquivado, para não perder o vínculo) + "Abrir projeto →" |
| Marco | tarefa de projeto com marcos | `Select` com os marcos do projeto (ícone do tipo e data) e a dica "Os marcos são do projeto…"; grava `milestone_id` por `task:update` (`updateTask` valida que o marco é do projeto). Trocar de projeto tira do marco (trigger `tasks_milestone_follows_project`). |
| Contextos (`MapPin` quando vazia) | sempre | `CheckableTag` por contexto; a pílula mostra dois e "+N"; sem contextos, `Empty` com o link "Criar em Contextos e tags" |
| Prazo (`Flag`) | sempre | data + hora (`DatePicker`/`TimePicker`), "Remover prazo"; vermelha se vencido, âmbar se hoje |
| Energia | sempre | três botões com `EnergyMeter`; clicar no ativo limpa |
| Modo de trabalho (`Bot`) | sempre | `WorkModePill` (`tasks/WorkModePill.tsx`), `Popover` de 360px: Usar subagentes, Máximo ao mesmo tempo (só com o anterior ligado), Portal, Trabalho paralelo, Método, Modelo de planejamento e Modelo de implementação. Valor herdado mostra a origem ("da tarefa pai", "do projeto", "padrão"); valor próprio mostra "Voltar a herdar" (`Undo2`). O modelo é a versão exata: grava ao escolher ou ao sair do campo, recusa apelido e, vazio, volta a herdar. A pílula resume o que foge do padrão ("TDD · Portal · 3 subagentes · paralelo · Opus 5.6"); com os dois modelos diferentes, mostra "planeja em Fable 5.2 · implementa em Opus 5.6". No pé, uma nota diz o papel de cada modelo e outra, a troca do Portal. Grava `work_mode` por `task:update` |
| Programado (`CalendarClock`) | com valor, ou por "+ Propriedade" | data + início/fim (`TimePicker.RangePicker`; o fim só libera com início, e fim antes do início avisa e não grava), "Remover agendamento" |
| Recorrência (`Repeat`) | idem | `Select` (Não repete, diária, semanal, mensal; regra fora disso aparece como Personalizada) |
| Tags (`Tags`) | idem | `Select` em modo tags; nome novo vira tag (`tag:getOrCreate`) |
| Link externo (`Link`) | idem | URL `http(s)` gravada ao sair ou com Enter (inválida avisa e volta), botão abre no navegador por `appOpenExternal`; em task do Jira, avisa que é o link da issue |

Fim ≤ início do agendamento é descartado pelo main (`normalizeTaskTimes`). Tasks importadas do Jira
trazem o link da issue, e nelas as **Notas** espelham a descrição da issue: a importação as
substitui quando a descrição muda no Jira, e salvar as notas envia a descrição de volta (~2s
depois). Uma importação que traz descrição nova chega ao editor aberto como qualquer escrita de
fora (ver "Escrita de fora com a tarefa aberta").

### Aviso de bloqueio

Com dependência aberta, um `Alert` de aviso (`Lock`) diz "Bloqueada por dependências: nome, nome"
(os nomes vêm de `getDependencies`, filtrados pelos ids de `blocked_by`) e oferece **Ver
dependências**, que abre a aba Relações (no inspetor lateral, no `Drawer` ou nas abas do estreito).

O cronômetro gigante da antiga coluna central, a faixa de acento colorida pela categoria e os botões
Arquivar/Deletar no fim do painel saíram. Ao atingir o limite, o app ainda dispara a notificação do
sistema uma única vez (até zerar o tempo ou trocar de tarefa).

## Área de trabalho — `TaskWorkspace`

Cartão com as abas **Notas | Desenho | Histórico | Arquivos | Git**, as ações da nota (só na aba Notas) e o
botão **Modo foco** (`Expand`, "Modo foco (Esc sai)"; some nas abas Histórico, Arquivos e Git).

### Aba Histórico — `TaskHistoryPanel`

Só existe na task (página de caderno não recebe a prop `history`). A aba aberta é estado local do
`TaskWorkspace`, não entra em `NotesTab` nem na preferência persistida, e os editores continuam
montados por baixo (`display: none`) para não perder edição em curso.

- **Onde parei** (`Flag`): o último checkpoint da própria task, com resumo, Feito, Falta,
  Decisões, Correções suas e Arquivos (`CheckpointDetails`: caminho em mono e `: motivo`, 3 visíveis e "Mostrar mais
  N"/"Mostrar menos"). Só aparece o que o checkpoint tem.
- **Filtros:** `Segmented` Tudo · Checkpoints · Movimentações; `Switch` Subtarefas (só em task com
  subtarefa, ligado por padrão) junta o histórico das filhas, com o nome da subtarefa em cada item.
- **Anotar** (`Pencil`; some em task arquivada): abre `HistoryComposer`, um Tiptap com as extensões
  das notas (`buildExtensions` com a task como dono, então `/`, `@` e imagem colada ou arrastada
  funcionam igual) e uma barra fixa no topo: estilo do bloco (`Select`), negrito, itálico, tachado,
  código, listas, lista de tarefas, link (`Popover` com o endereço), imagem e menção. Os ícones e a ordem seguem o protótipo. `Ctrl+Enter`
  grava e `Esc` cancela (atalhos com prioridade baixa, para o `Esc` do menu `@`/`/` fechar o menu
  primeiro). Grava uma entrada `note` de origem `app` (`task:addHistory`, que recebe o JSON do
  documento): o main guarda o JSON em `task_history.body` e o Markdown dele em `summary`
  (`historyNote.ts`), que é o que o MCP e a busca leem.
- **Anotação formatada:** entrada com `body` aparece num Tiptap só leitura (`HistoryNoteView`, menção
  clicável); as demais (MCP, anotações antigas) seguem como texto simples.
- **Linha do tempo** (`Timeline`), da mais nova para a mais antiga: movimentação de status (chips de
  origem e destino, ou "Criada em"), checkpoint, operação e anotação, com a origem (`Bot` Claude,
  `User` Você). Decisões, Correções suas e Arquivos do checkpoint ficam recolhidos em "Ver 2 decisões, 1 correção e 5 arquivos"
  (`aria-expanded`). Vem de `task:history` (`listTaskHistory`, até 200 itens) e recarrega no
  `tasks:refresh`, então o que o MCP grava aparece sozinho. Horas saem de `formatHistoryTime`
  (`lib/taskHistoryView.ts`), que lê o `created_at` do banco como UTC.

As três ações (`NotesActions`) são botões `text` com tooltip, também na barra do modo foco:

- **Salvar em arquivo local** (`Save`) — na primeira vez abre o seletor de arquivo e grava a nota
  como Markdown com frontmatter YAML + imagens copiadas; depois cada auto-save (de nota ou desenho)
  reexporta. Com arquivo escolhido, o nome aparece em mono ao lado do ícone a partir de `lg`, e o
  tooltip mostra o caminho; clicar de novo escolhe outro arquivo.
- **Salvar e sincronizar com o Notion** (`RefreshCw`, gira enquanto sincroniza) — força o save e
  empurra a nota para o Notion. Além disso, a cada **60
  segundos** a página sincroniza sozinha se houver alteração pendente e o Notion estiver configurado.
- **Google Drive** (`components/drive/DriveButton.tsx`) — o primeiro clique salva as notas e envia
  o mesmo pacote do arquivo local para `Pamis/Tarefas/#id Nome/` no Drive (sem conta ou sem a
  permissão do Drive, abre o navegador para permitir antes, com o aviso "Conclua no navegador que
  acabou de abrir."). A task fica vinculada: o main reenvia a cada salvamento de nota ou desenho e
  a cada mudança da task (`scheduleDriveTaskPush`, 3 s de espera, fila única). Ícones: `CloudUpload`
  (nunca enviada), carregando (enviando), `CloudCheck` (vinculada; clique abre Abrir no Google
  Drive · Enviar agora · Parar de atualizar) e `CloudAlert` em `colorWarning` (falha; tooltip com o
  motivo, clique tenta de novo). O estado chega pelo evento `drive:status`. Parar de atualizar não
  apaga o que está no Drive.

### Aba Arquivos — `TaskFilesPanel`

Quarta aba, só na task (prop `files` do `TaskWorkspace`), com `FolderTree`. Some quando
Configurações → Arquivos está desligado (`showFilesTab` das preferências; a aba Git fica). Monta na
primeira abertura e depois fica montada (`display: none`), para não perder o rascunho de um
diagrama ao trocar de aba. Código em `components/files/`; regras puras em `filesView.ts` (testado),
textos nos `.tsx`.

- **Mestre-detalhe:** à esquerda (280px por padrão) a barra com a pasta de trabalho efetiva em mono
  e os botões Novo arquivo, Nova pasta e Atualizar; abaixo, o `Tree` do antd (`FileTree`, `blockNode`,
  `showLine`, mesma árvore de Cadernos). À direita o arquivo aberto (`FileViewer`). Abaixo de 720px
  de largura do painel (`usePaneWidth`) vira lista → arquivo, com "Arquivos" (`ArrowLeft`).
- **Divisória:** entre a árvore e o arquivo (`FilesSplit`, limites em `treeWidth`). Arrastar muda a
  largura da árvore, duplo clique volta a 280px e, com foco, as setas esquerda e direita mudam 16px.
  A árvore vai de 200 a 600px e o arquivo fica com pelo menos 360px; num painel de 720px, a árvore
  para em 356px (a divisória ocupa 4px). A largura é uma só para todas as tarefas, na chave
  `pamis:filesTreeWidth`, gravada ao soltar, na seta e no duplo clique. Painel que encolhe ajusta só
  a exibição: ao alargar, volta a largura escolhida. É `role="separator"` com o nome "Largura da
  lista de arquivos". No modo lista → arquivo não há divisória, e a lista da aba Git não tem uma.
- **Leitura por pasta:** `useTaskFiles` lê só a raiz ao abrir a aba; cada pasta lê o conteúdo
  quando é aberta (`loadData` do `Tree`, `files:list`). Pastas antes dos arquivos, ordem
  alfabética; só `.git` fica oculto. Pasta com mais de 2000 itens termina na linha "Mostrando os
  primeiros 2000 itens."; pasta sem permissão de leitura abre com "Sem permissão para ler esta
  pasta.". Link simbólico é folha com o ícone `File` e nunca expande.
- **Sem watcher:** a árvore e o arquivo aberto relêem ao abrir a aba, no foco da janela, em
  `tasks:refresh` (só com a aba ativa), no Atualizar e depois de cada escrita; depois de escrever,
  o painel chama o `reload` do git, para o número da aba Git acompanhar.
- **Criar, renomear e excluir:** menu do `⋯` e do botão direito (Novo arquivo aqui, Nova pasta
  aqui, Renomear com F2, Mostrar na pasta, Excluir). Criar e renomear usam um `Input` no lugar do
  nó (Enter grava, Esc cancela); erros de nome abaixo do campo; pasta sem permissão de escrita dá a
  `message` "Sem permissão para mudar esta pasta." e o campo fica aberto. Excluir é definitivo,
  sem lixeira: a confirmação conta os itens da pasta até 5000 (`files:count`). Link: só o link sai.
- **Arquivo aberto:** Markdown com **Formatado** (`FileMarkdownView`: `markdownToProsemirror` +
  Tiptap só leitura, menções viram texto, `openOnClick` desligado e clique em link só abre
  `http(s)` por `app:openExternal`) e **Raw**, os dois só leitura. Mermaid (`.mmd`) com
  **Diagrama** e **Código**: `useMermaid` importa o `mermaid` sob demanda, com `securityLevel:
  'strict'`, `suppressErrorRendering`, tema `neutral`/`dark` e `parse` antes de `render`; com erro,
  `Alert` com a linha (ou a primeira linha da mensagem) e o último SVG válido. Só o `.mmd` grava
  (Salvar, Ctrl+S, `Tag` "Não salvo"); o rascunho vive no painel, por caminho. Excalidraw
  (`.excalidraw`) com **Desenho** e **Raw**, os dois só leitura: `FileDrawingView` carrega o Excalidraw
  sob demanda, em modo de visualização e no tema do app, enquadra o desenho ao abrir e troca o menu e
  as barras dele por Afastar, porcentagem (volta ao começo) e Aproximar; link do desenho só abre
  `http(s)`. Sem elementos mostra "Desenho vazio."; o que não é desenho, "Não dá para mostrar este
  desenho.". Outro texto: Raw em
  mono. Binário, maior que 1 MB ou link: `Empty` com o motivo e **Mostrar na pasta**.
- **Mudança fora da Pamis:** o save manda o `mtime` lido; arquivo mudado ou apagado no disco recusa
  o save e mostra o `ExternalChangeAlert` (Manter as minhas faz o Salvar seguinte gravar, ou
  recriar; Carregar a versão nova descarta o rascunho). Sem rascunho, arquivo apagado mostra "Este
  arquivo não existe mais.". Sair da tarefa com diagrama não salvo pergunta "Sair sem salvar o
  diagrama?" (`useLeaveGuard` com textos próprios); fechar o app não pergunta.
- **Vazios:** sem pasta e pasta que sumiu (com **Escolher pasta**, `useTaskDirPick`) e erro ao ler
  a raiz (com **Tentar de novo**). Tarefa arquivada: a aba funciona igual.
- **Fora do protótipo:** arquivo que não se lê por outro motivo (sem permissão, erro) mostra o
  `Empty` "Não dá para mostrar este arquivo aqui." com **Mostrar na pasta**, sem motivo; criar ou
  renomear um item que sumiu dá a `message` "Este item não existe mais."; erro sem texto previsto,
  "Não deu para concluir.". Nome e caminho cortados mostram o texto todo pelo `title` nativo, como o
  `GitPath` da aba Git (guia §7).

### Aba Git — `TaskGitPanel`

Última aba, só na task (prop `git` do `TaskWorkspace`, que a página de caderno não passa). O rótulo
leva `GitBranch` e o número de arquivos alterados em mono `colorTextSecondary` (arquivo nos dois
grupos conta uma vez; `changedCount`). O status vem de `useGitStatus` na `SingleTaskPage`, então o
número aparece antes de abrir a aba; o painel só monta na primeira abertura e depois fica montado
(`display: none`), para não perder a mensagem do commit ao trocar de aba. Cada abertura da aba
dispara `git:fetch` com `auto: true`, sem aviso e sem girar o ícone (o main pula se o último fetch
tem menos de 5 min). Código em `components/git/`; textos e regras puras em `gitView.ts` (testado).

- **Mestre-detalhe:** à esquerda (280px) a barra (`GitBar`), os avisos, a caixa de commit
  (`GitCommitBox`) e os grupos Staged Changes e Changes (`GitFileList`); à direita o diff
  (`GitDiffView`). Abaixo de 720px de largura do painel (`ResizeObserver`), vira lista → diff, com
  "Alterações" (`ArrowLeft`) para voltar.
- **Barra:** branch em mono, ↑/↓ com tooltip, **Fetch** (relê e busca), **Pull** e **Push**, ou
  **Publish Branch** na branch sem upstream. Layout por container query de 480px (`.ct-git-bar`,
  botões com a classe própria `ct-git-syncbtn`). Sem branch ou sem remoto, ↑/↓ viram "–" e Pull e
  Push ficam desligados com o motivo no tooltip. Enquanto uma operação roda (estado local `op`, não
  o `busy` do hook, que também conta o fetch automático), os outros botões ficam desligados.
- **Avisos:** falha de push, pull, fetch ou publish vira um único `GitOpAlert` fechável (título, o
  que fazer, **Abrir terminal** quando faz sentido e "Detalhes" com a saída do git); Pull ou Push
  feito o fecha, Fetch feito fecha só o do fetch. Sucesso vai por `message`. Branch divergida só
  manda ao terminal: o pull é sempre fast-forward.
- **Commit:** `Ctrl+Enter` confirma; recusado pelo hook ou falho vira `GitOpAlert` abaixo da caixa
  e a mensagem fica; repositório ocupado só dá `message` de erro.
- **Seleção:** chave `staged + path` (`fileKey`); depois de Stage/Unstage, `nextSelection` segue o
  arquivo para o outro grupo ou solta a seleção. O diff relê a cada status novo.
- **Abrir terminal** abre (nunca fecha) o terminal da task (`showFor` em `terminalStore`).
  **Escolher pasta** (tarefa sem pasta ou pasta que sumiu) usa `useTaskDirPick`, o mesmo caminho
  do botão de terminal do cabeçalho.
- **Vazios:** sem pasta, pasta que sumiu, não é repositório, git ausente e erro de leitura (com
  **Tentar de novo**), conforme o `reason` do `git:status` (`emptyView`).
- **Diff:** tabela de 4 colunas (número antigo, novo, sinal, texto), cabeçalho `@@` em
  `colorBgLayout`, fundo das linhas por `diffLineBg` (`theme/semantic.ts`), passado ao CSS pelas
  variáveis `--ct-diff-add`/`--ct-diff-del` na raiz do painel. Fora do protótipo: falha ao ler o
  diff mostra o `Empty` "Não deu para ler o diff deste arquivo.", e Push com nada a enviar (o botão
  já fica desligado, só numa corrida) avisa "Nada para enviar.".

### Modo foco — `FocusOverlay`

Camada `position: fixed` sobre o shell inteiro (sidebar, header e barra de status somem), no
`zIndexPopupBase` do tema. Barra de 48px: **Sair**, nome da tarefa, ponto ao vivo, cronômetro mono,
Iniciar/Pausar, `Segmented` Notas/Desenho (rótulos a partir de `sm`), as ações da nota e o botão de
sair (`Shrink`). As notas ficam numa coluna de leitura de 68 caracteres em 17px; o desenho usa a
largura toda. **Esc** sai, menos com um popup de sugestão aberto (`[data-suggestion-popup]`), para
não fechar o modo quando o usuário só queria fechar o menu de barra ou de menção.

Ao abrir, o foco do teclado vai para a camada e o Tab fica preso nela; ao sair, volta para o botão
Modo foco. O editor não é remontado ao entrar ou sair do foco: a camada é o próprio cartão da área de trabalho
trocando de estilo, com o editor na mesma posição da árvore. O foco substituiu os modos
**maximizado** e **zen** de antes, e a largura arrastável do painel de notas saiu junto.

## Inspetor — `TaskInspector`

Abas **Tempo** (`Timer`), **Detalhes** (`FileText`) e **Relações** (`Network`; vira um cadeado
laranja quando a tarefa está bloqueada e mostra `feitas/total` das subtarefas em mono). Em Tempo e
Relações, cada seção abre com um `SectionHeader` (`components/shell/`): rótulo 11px/600 em maiúsculas,
linha até o fim e um número em mono à direita. Em Detalhes, cada seção é um cartão (`SectionCard`).

### Tempo — `TaskTimePanel`

- Barra do limite, só com limite: `colorSuccess` até 80%, `colorWarning` até 100%, `colorError`
  depois; porcentagem em mono.
- **Total** (o cronômetro ao vivo, em formato curto: `2h32`, `45 min`) e **Sessões** (quantidade),
  em `Statistic` com valor mono. O rótulo do limite usa o mesmo formato curto.
- **Sessões:** a em andamento no topo, com ponto ao vivo e "– agora"; as encerradas com dia,
  início e fim e `+HH:MM:SS`. Cada encerrada tem **editar** (`Pencil`: início e fim em `HH:MM` no
  dia da sessão, Enter ou Salvar grava, Esc ou Cancelar desiste; fim antes do início avisa) e
  **excluir** (`Trash2`, `Popconfirm` que avisa que o tempo sai do total e o worklog do Jira é
  apagado). O main (`timeEntry:update`/`timeEntry:delete`, regras em `timeEntryQueries.ts`) recusa
  a sessão em andamento e ajusta `total_seconds` pela diferença.
- **Ajustes de tempo:** Adicionar, Total e Limite, cada um com campo mono `HH:MM:SS` e botão (Enter
  também confirma; valor fora do formato avisa e não grava). **Remover limite** grava 0.
  Adicionar e Total lançam a diferença como sessão manual, com início e fim no momento do ajuste:
  entra na soma das sessões e no worklog do Jira como qualquer sessão, mas não ocupa horário na
  grade do calendário nem no foco por hora do dashboard. Assim `total_seconds` fica igual à soma
  das sessões encerradas. Total abaixo dessa soma é recusado com aviso: para diminuir,
  edite ou exclua sessões (`setTaskTotal` em `timeEntryQueries.ts`).

### Detalhes — `TaskDetailsPanel`

Cada seção é um `SectionCard` (`components/shell/`: `Card` pequeno com ícone e título, 12px entre os
itens; 16px no Workflow), com 20px entre os cartões. Dentro, `Field` (rótulo de 92px à esquerda,
controle à direita).

- **Jira** (só task do Jira):
  - **Issue:** o tipo (`tasks.jira_issue_type`) numa `Tag` e a chave em mono, que abre a issue no
    navegador; o tooltip da chave diz o espaço (`tasks.jira_space`, ou o prefixo da chave antes da
    primeira importação que o preenche).
  - **Status Jira:** `JiraStatusSelect`, um `Select` que mostra o status atual e, ao abrir, busca as
    transições da issue (`jira:listTransitions`) e aplica a escolhida (`jira:transition`). É
    independente do status local: mudar um não muda o outro.
  - **Pai:** chave + resumo da issue pai, que abre no navegador.
  - Botão **Campos do Jira**, que abre o `JiraFieldsSheet` (o mesmo do cabeçalho): um `Drawer` do
    antd de 380px, título "Campos do Jira · CHAVE", com Abrir no Jira e Recarregar no canto. Dentro,
    o status Jira e os campos editáveis da issue (vindos do `editmeta`) em `Field`, um editor antd
    por tipo (`Input`, `TextArea`, `InputNumber`, `DatePicker`, `Select` simples, múltiplo, de tags e
    de pessoa com busca e "Atribuir a mim"); cada campo grava ao sair ou escolher; erro do Jira volta
    por `message` e o campo retorna ao valor anterior.
- **Time** (`TaskTeamSection`, âncora `#ct-task-team`; dados de `teams/useTaskTeam`, que relê no
  `tasks:refresh` e nos eventos de workflow; se a leitura falha, o bloco mostra "Não deu para carregar
  o time da tarefa" com Tentar de novo) — `Select` do time, com busca pelo nome ("Sem time" limpa). A primeira
  entrega a cada time pede confirmação com a lista dos workflows de entrada; quem já confirmou fica
  em `localStorage` (`ticktask:teamIntakeConfirmed`, `teams/teamIntakeConfirm.ts`; a Nova tarefa
  também marca). Trocar ou tirar o time com a fila andando confirma antes ("Trocar de time" /
  "Tirar do time"), avisando quantas execuções esperando são canceladas e que a em curso termina.
  Tarefa bloqueada não entra: o aviso `BLOCKED_FOR_TEAM` aparece no bloco e nada é gravado. Sem
  workflow de entrada, um `Alert` leva à aba Entrada do time. Com fila: Status (chip, "muda sozinho
  pela fila"), Em curso ("2 de 3 · workflow" ou "Fila concluída"), Membro (o que roda agora,
  inclusive o subordinado numa delegação, "delegado pelo X · nível N"; "Esperando a vez" ou
  "Ninguém: a execução espera você"), aviso de execução pausada com Ver, as execuções do
  recebimento (posição, modo, estado, custo e `#id`, cada uma abre a execução), **Enviar de novo ao
  time**, **Cancelar fila** (com a fila andando; `Popconfirm`, só cancela o que espera) e Abrir time.
- **Workflow** (`TaskWorkflowSection`) — três grupos. Escolha: `Select` "Workflow da tarefa" (grava
  `workflow_id`). Última execução desta tarefa com esse workflow: chip de estado e `#id`, que abrem a
  execução, e hora, ou "Ainda não rodou nesta tarefa"; pausada ou aguardando resposta, um aviso com
  Ver. Botões: **Rodar workflow** (dica diz quando já há execução em andamento e a nova entra na
  fila) e Abrir (editor).
- **Ferramentas recomendadas** (`TaskToolsCard`, em `components/tools/`; o mesmo cartão e a mesma
  linha do projeto) — a lista efetiva de `resolveRecommendedTools`: nome, tipo, origem ("Da Pamis,
  sempre incluída", "Global do projeto", "Projeto", "Tarefa pai", "Esta tarefa"), a chave **Usar**,
  prioridade e Remover. As da Pamis e as globais ficam travadas (`Lock`). Mexer numa herdada grava a
  lista própria em `tasks.recommended_tools`, com as demais e "Desfazer"; **Herdar** apaga a própria.
  Remover a última própria volta a herdar; remover a única herdada só a desliga. "Não está instalada"
  aparece só depois que a descoberta (`claude:discoverTools`) respondeu. **Adicionar ferramentas**
  abre o `ToolPicker`: busca sem acento, filtro por tipo, seleção múltipla e prioridade, com aviso
  quando as escolhidas substituem as herdadas. Sem o servidor `pamis` no Claude Code, o topo do cartão
  mostra "O MCP da Pamis não está instalado" (`PamisMcpNotice`) com **Instalar**, que liga o
  servidor se ele estiver desligado (`mcp:setEnabled`) e o registra (`mcp:migrateRegistration`); a falha mostra o motivo, o comando para copiar e "Tentar de
  novo". Com o registro antigo, o aviso diz "O Claude Code ainda usa o nome antigo da Pamis" e o botão é
  "Migrar para pamis". Sem o Claude Code na máquina, o botão é "Ver em Workflows". O aviso só aparece
  depois que a descoberta respondeu.
- **Google Calendar** — só com a conta Google conectada e a agenda permitida: `Switch` que grava `gcal_sync` e sincroniza na
  hora (desligar apaga os eventos da task), o texto "Na agenda Pamis" / "Fora do Google
  Calendar" e, ligado, o botão de ressincronizar (`RefreshCw`).
- **Ambiente** — Diretório: o fim do caminho em mono (`…/pasta/repo`, completo no tooltip), etiqueta
  "do projeto" quando herdado, **Escolher/Alterar** (seletor de pasta do sistema,
  `workflow:pickDirectory`, grava na hora com `terminal:setTaskWorkspace`) e, com diretório próprio
  num projeto que também tem um, o botão de voltar a herdar (`Undo2`). Se a tarefa tem execução de
  workflow com acesso total na fila e a pasta efetiva dela muda (Alterar, Herdar ou trocar o
  **Projeto** na barra de propriedades), antes de gravar abre "Rodar com acesso total em outra
  pasta?" (`useTaskDirConfirm`, prévia em `task:dirChanges`): De → Para em mono inteiro e cada
  execução afetada (Na fila, `#id`, workflow · time). **Manter a pasta** (foco inicial) não grava
  nada; **Rodar na pasta nova** grava. O main recusa a mesma troca sem essa confirmação
  (`task:update`, `terminal:setTaskWorkspace`, `terminal:pickDirectory`, `task:bulkMoveToProject`;
  regra em `taskDirChanges`). Mover de projeto pelo menu de contexto ou pela barra de seleção abre o
  mesmo modal (ver `01-lista-de-tarefas.md`). Tarefa com pasta própria: trocar o projeto não muda a pasta e não
  pergunta. Com o trabalho paralelo ligado, **Worktree**: "Criado quando o trabalho começar" ou, depois
  que o agente grava pelo MCP (`update_task`, `worktree_dir`), a pasta e a branch em mono; com pasta
  gravada, o campo aparece mesmo com o paralelo desligado. Com diretório, **Comando ao abrir o terminal** (mono, grava
  ao sair ou com Enter). **Abrir terminal** mostra o painel de terminal na sessão desta task (sem
  diretório, pede a pasta antes; se o painel já mostra esta task, não fecha). Erros dessas ações
  aparecem como aviso. Diretório e comando são locais: não vão ao Notion nem ao Jira.

### Relações — `TaskRelationsPanel`

**Tarefa pai** (`CornerLeftUp`) — só numa subtarefa, no lugar de Subtarefas: `#id` em Geist Mono,
o nome (link que abre a pai, com reticências e o mesmo tooltip do cabeçalho) e o `StatusChip` dela; `Spin` enquanto carrega e "Não foi possível carregar a tarefa pai." se a leitura falhar.
Abaixo, o `Select` "Trocar a tarefa pai…" busca como o de Depende de (mesmo `TaskPicker`) e lista só
tarefas abertas que não são subtarefa, sem a pai atual. Escolher grava na hora (`task:update` com
`parent_task_id`), mostra "Tarefa pai trocada" e atualiza a trilha do cabeçalho; a subtarefa entra
no fim da ordem da nova pai e herda dela o projeto e os contextos que estiverem vazios. O main recusa (`parentChangeRefusal`) subtarefa que tem subtarefas e
dependência direta com a nova pai, e o motivo aparece num `message.error`.

**Subtarefas** — só quando a tarefa não é ela mesma uma subtarefa (`!task.parent_task_id`): não há
hierarquia de três níveis. O `SectionHeader` mostra `feitas/total`.

- `Alert` "Subtarefas bloqueadas: conclua as dependências da tarefa pai primeiro." quando a pai está
  bloqueada;
- `Progress` pequeno com a porcentagem;
- cada subtarefa (`SequenceList`), na ordem de execução: alça para arrastar, número, `Checkbox`
  (desabilitado para as abertas se a pai está bloqueada), nome que **navega para a subtarefa**
  (riscado quando finalizada) e **Subir**/**Descer**. A ordem fica em `tasks.sequence`
  (`subtask:reorder`) e é a mesma da visão Sequência do projeto; sem ordem gravada, vale a de
  criação, e a subtarefa nova entra no fim. A finalizada mantém o número. Abaixo do nome, a aberta
  tem o **modelo** de implementação (`SubtaskModel`): Herdar ou uma versão exata; as outras opções do modo de trabalho
  ficam na tela da própria subtarefa. Com o trabalho paralelo ligado, antes do modelo vem **Livre**
  (`GitBranch`) ou **Espera a 1, 2** (`Lock`): o número é o passo na lista, e `#id` quando a
  dependência é de fora dela. Com a tarefa pai bloqueada, só o aviso aparece;
- botão tracejado **Nova subtarefa**, que vira campo inline (Enter confirma, Esc ou Cancelar
  descartam o texto) com Adicionar (desabilitado com o nome vazio) / Cancelar.

Marcar o checkbox alterna entre `finalizada` e `inbox` — não devolve ao status anterior.

**Depende de** — cada dependência é uma linha com fundo da cor de Executando e "✓ concluída" quando
já não bloqueia, ou da cor de Prioridade e "pendente" quando bloqueia (vem de `blocked_by`), com
cadeado, nome e "×" para remover. Abaixo, um `Select` "Adicionar dependência…" que **busca no main**
(`listTasks` com `search` e `limit`, 250ms de debounce) e mostra até 10 tarefas com o `StatusChip` à
direita. Escolher a própria tarefa ou uma que já depende dela (direta ou indiretamente) é recusado
no main com a mesma regra do MCP (`dependencyRefusal`), e o motivo aparece num `message.error`.

**Issues filhas no Jira** — em task do Jira que não é subtarefa. Ao abrir, busca no Jira as issues
com `parent = <chave>` (`jira:getChildren`) — **todas**, inclusive as de outras pessoas, que a
importação não traz. Cada linha: tipo numa `Tag`, chave em mono, resumo e status Jira. A chave abre a task na
Pamis se a issue já foi importada; senão abre a issue no navegador (ícone `ExternalLink`). Sem
filhas, a seção some. Se o Jira falhar, mostra um aviso e só as filhas já importadas
(`jira_parent_key` local).

## Notas e desenho

O editor de notas, o de desenho e cada terminal ficam dentro de um `RegionBoundary` próprio
("editor de notas", "editor de desenho", "terminal"): se um quebra, só aquela área mostra "Esta área
falhou" com Tentar de novo, e o resto da tela continua. As cores do conteúdo do Tiptap e dos popups
dele (classes `.ct-popup`, `.ct-popup-item` e `.ct-tool` em `main.css`) vêm das variáveis CSS do
antd; o menu `/` e as menções são pendurados dentro do shell (`[data-popup-root]`) para herdá-las. O
Excalidraw recebe o tema atual (`theme`).

### Editor de notas (Tiptap / ProseMirror)

Conteúdo com `class="notes-editor-content p-5 min-h-[200px]"`. Auto-save com **debounce de 400ms**
(`window.api.updateTaskNotes`). Além disso, enquanto o painel está aberto, um intervalo de **60
segundos** sincroniza com o Notion se houver alterações pendentes e o Notion estiver configurado;
sair da tarefa (ou trocar de tarefa) com alteração ainda não sincronizada sincroniza na hora.
Salvar que falha mostra `message.error` "As notas não foram salvas: <motivo>" (uma por vez, chave
`notes-save`); a edição continua pendente e a próxima tecla tenta de novo.

#### Escrita de fora com a tarefa aberta

A página relê a tarefa a cada `tasks:refresh` (`useTaskDetail`), então notas gravadas pelo MCP
(`write_notes`) ou pela importação do Jira chegam ao editor aberto. A regra fica no editor
(`TaskNotesEditor`, decisão pura em `notesSync.ts`) e vale também para a página de caderno:

- **Sem edição local pendente**, o editor troca o conteúdo pelo novo na hora.
- **Com edição pendente** (digitação ainda no debounce, save em andamento ou que falhou), nada é
  sobrescrito: acima do editor aparece o `ExternalChangeAlert` "Esta nota mudou fora daqui e você
  tem mudanças não salvas." com **Manter as minhas** (primário: grava o que está na tela) e
  **Recarregar** (texto: descarta a edição e mostra a versão de fora). Enquanto o aviso está aberto
  o editor não grava, e sair da tela (ou trocar de página no caderno) abre "Sair sem salvar?"
  (`useLeaveGuard`): Ficar volta ao aviso, Descartar sai com a versão de fora.
- Uma releitura que devolve algo que o próprio editor gravou (os últimos 10 envios) é ignorada.

O desenho segue a mesma regra (`TaskDrawingEditor`, `write_drawing` do MCP): sem edição pendente a
cena é trocada pela nova; com edição pendente o aviso "Este desenho (O desenho desta página) mudou
fora daqui…" aparece acima do Excalidraw, com os mesmos botões. Só conta como edição pendente uma
mudança nos elementos ou na cor de fundo; seleção, zoom e rolagem não. Notas e Desenho ficam
montados depois de abertos (a aba escondida fica com `hidden`), então trocar de aba com o aviso
aberto não descarta nada: o aviso continua lá na volta. Esvaziar o desenho apaga o PNG.

Recursos disponíveis:

| Recurso | Como se aciona | Detalhes |
| --- | --- | --- |
| **Barra flutuante** | selecionar texto | negrito, itálico, tachado, código, marca-texto, **tamanho da fonte** (12/14/16/18/24/32 + Padrão), link (via `window.prompt`) |
| **Menu de barra** | digitar `/` | Título 1/2/3, Lista, Lista numerada, Checklist, Citação, Código, Divisor, Tabela, Imagem — navegável por ↑↓ e Enter; o mouse só troca o item quando se move |
| **Menções** | digitar `@` | busca tarefas, páginas de caderno, projetos e contextos (sem arquivados), em grupos de até 5 com "Mais N resultados" (pede o grupo de novo, até 50); cada item mostra a origem embaixo (projeto / tarefa pai, caderno / seção, área) e a tarefa o ícone do status. A busca aceita espaço e para de buscar depois de um texto terminado em espaço sem resultado. O popup (`suggestionPopup.ts` + `popupPlacement.ts`, o mesmo do `/`) só segue o mouse quando ele se move: o ponteiro parado sob a lista que aparece ou rola não troca o item escolhido pelas setas. Vira para cima perto do fim da janela, encosta a 8px das bordas e rola por dentro. Vira um chip azul-índigo no texto; contexto não dobra o `@`. Clicar no chip salva a nota e abre a task, o projeto ou a página (contexto não navega) |
| **Alça de arraste** | passar o mouse à esquerda de um bloco | `GripVertical` para reordenar blocos |
| **Menu de tabela** | botão direito | dentro de tabela: adicionar/excluir coluna e linha, mesclar, dividir, excluir tabela (vermelho); fora: "Inserir tabela" |
| **Imagens** | colar ou arrastar arquivo | gravadas em `userData/notes-assets`, referenciadas pelo esquema `ticktask-asset://` |
| **Placeholder** | documento vazio | "Escreva suas anotações... (digite / para comandos)" |

O menu de barra mostra no máximo 12 itens (a lista tem 11) e filtra pelo texto digitado.

### Editor de desenho (Excalidraw)

Carregado com `React.lazy` — o pacote é grande e só a aba de desenho paga por ele. Enquanto carrega,
um `Loader2` girando ocupa a área.

- Idioma `pt-BR`.
- Auto-save com **debounce de 800ms**.
- Salva o JSON da cena **e** um PNG derivado no mesmo IPC (`drawing:save`) — MCP, Notion e exportação
  local leem esse PNG, então as duas gravações não podem divergir.
- Do `appState` só o `viewBackgroundColor` é persistido; o resto é estado volátil.
- A biblioteca de formas prontas do Excalidraw é escondida por CSS (`.sidebar-trigger`) por não fazer
  parte do fluxo do app.

### Persistência do conteúdo entre remontagens

O editor grava direto pelo IPC, sem passar pelo hook de detalhe da tarefa. Para que uma remontagem
(por exemplo, a `RegionBoundary` que se recupera de um erro) não restaure um conteúdo velho, a página guarda o último JSON salvo em estado local (`savedNotes` / `savedDrawing`) e o usa
na remontagem; quando a releitura traz `notes` (ou `drawing`) diferente, o cache correspondente é
descartado e vale o do banco. Trocar de tarefa limpa esses caches, sai do
modo foco e volta para a aba **Notas**.

## Estados especiais

| Situação | O que aparece |
| --- | --- |
| Carregando (primeira vez ou outra tarefa) | `Spin` centralizado. Recarregar a mesma tarefa depois de uma edição não troca a tela pelo spinner |
| Tarefa inexistente | `Empty` "Tarefa não encontrada" + botão "Voltar para Tarefas" |
| Tarefa bloqueada | Iniciar desabilitado com "Bloqueada: depende de #id"; cadeado na aba Relações |
| Limite atingido | Cronômetro e barra em `colorError` + notificação do sistema (uma vez) |
| Tarefa arquivada | Só leitura (`task.is_archived`). Acima do cabeçalho, `ArchivedTaskBanner`: `Alert` informativo "Arquivada em DD/MM/AAAA · só leitura", a frase do que fica travado e **Desarquivar**. Nome e descrição `readOnly`; status, Iniciar, Finalizar, terminal e Campos do Jira desabilitados (Pausar continua se o timer estava rodando); pílulas tracejadas, em cinza, sem popover e sem "+ Propriedade"; "Zerar tempo" desabilitado no `⋯`; Tiptap com `editable: false` e sem barra/alça; Excalidraw em `viewModeEnabled` (não grava); nada regrava as notas (clicar em menção só navega, exportar não salva antes); painéis do inspetor sob `ConfigProvider componentDisabled` (links continuam abrindo). Voltar, abas, modo foco, exportar as notas e o `⋯` (Desarquivar, Copiar, Excluir) continuam. Desarquivar relê a tarefa e libera tudo |

## Nota de arquitetura visível na UI

A página usa `h-full`, nunca `h-screen`: o `Content` do `AppShell` já desconta o header. Com
`100vh`, um `scrollIntoView` (o Excalidraw dá foco ao canvas ao selecionar um elemento) rolaria o
excesso e esconderia parte da tela atrás do header. No modo foco a camada é `fixed` e não rola.

## Desenhado, ainda sem código

- **Modo de trabalho** (#1639, protótipo `#modelo-de-planejamento`): Modelo de planejamento e Modelo de
  implementação no lugar de Modelo; a pílula mostra os dois quando diferem. Regras no guia §8.
