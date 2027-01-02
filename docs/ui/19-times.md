# Times — rotas `/teams` e `/teams/:id`

Lista de times e a tela de cada time (`pages/TeamsPage.tsx`, `pages/TeamPage.tsx`, componentes em
`components/teams/`). Regras de desenho no guia §8 "Workflows e Times"; protótipo `#times` e `#time`.
Os dados vêm de `useTeams` (`team:list`, relido em `workflows:refresh` e nos eventos de execução).

## Lista (`/teams`)

- Frase curta do que é um time, Cards/Tabela (`ticktask:teams-view`, padrão Cards; abaixo de `md`
  só cards), **Importar** (só ícone abaixo de `sm`) e **Novo time**.
- **Card**: ponto de cor, nome (`Typography.Link`, reticências e dica; `Tab` chega nele e `Enter`
  abre), estado da fila (`TeamQueueChip`), `⋯`;
  Líder (`Crown`, cargo · agente, ou "Sem organograma"; com mais de um líder, "+N" e os outros
  na dica), Membros, Tarefas (link para a aba Tarefas,
  ou "Nenhuma"), Entrada (a cadeia de workflows ligados, com a lista numerada na dica), Fila (`#id`
  da tarefa em curso, que abre a tarefa; "N na fila" quando há execução ativa sem tarefa; senão "Vazia") e o custo de 7 dias no rodapé.
- **Tabela**: Time e Fila sempre; Líder a partir de `lg`; Membros, Em curso a partir de `xl`;
  Entrada a partir de `md` (o primeiro workflow e `+N`, a lista na dica); 7 dias a partir de `xxl`.
- `⋯` e clique direito (card e linha): Abrir organograma, Tarefas, Entrada, Fila (abrem a tela do
  time na aba), Ver workflows do time (`/workflows?team=<id>`), Exportar… e Excluir….
- **Vazio**: "Nenhum time ainda", com o que é um cargo, Importar e Novo time.
- **Exportar… e Importar** abrem os modais descritos em
  [18-workflows.md](18-workflows.md#exportar-e-importar-pacotes-componentspackages). O time leva
  organograma, agentes, skills, entrada e workflows; a descrição dele na prévia é um resumo, como
  "8 membros e 1 workflow de entrada".
- **Novo time** (`NewTeamModal`): nome, modelo padrão (obrigatório) e cor (`ColorSwatches`, que lê o nome da cor ao leitor de
  tela). Salvar cria e abre o time.

O estado da fila sai das execuções de topo do time (`teamQueueState` em `teamMeta.ts`): alguma
pausada é "Fila parada"; alguma na fila ou rodando, "Trabalhando" (com ponto ao vivo); senão, "Sem
modelo" (sem modelo padrão) ou "Sem fila". O custo de 7 dias soma só as execuções de topo, que já incluem as sub-execuções dos membros
(`listTeamSummaries` em `teamQueries.ts`).

## Tela do time (`/teams/:id`)

- Cabeçalho: "Times" (volta à lista), ponto de cor, nome editável no lugar (o campo acompanha o
  tamanho do texto, classe `ct-autow`; fica vermelho vazio e não salva assim), estado da fila a 8 px
  do nome, indicador de salvo, na aba Organograma **Desfazer**/**Refazer** (a partir de `md`) e
  **Problemas**, **Salvar** (Ctrl+S; texto só a partir de `xl`) e `⋯` (Ver workflows do time,
  Exportar…, Excluir time…). Exportar… grava antes o time e o organograma; com cargo ou nome vazio, que
  não grava, avisa e não abre. Com o aviso de mudança de fora aberto, fica desligado.
- Salvar é automático 1,5 s depois da última mudança e ao sair da tela (`team:update` com o time
  inteiro e `member:saveOrg` com o organograma inteiro), como no editor de workflow. Mudança de
  fora (MCP `manage_teams`, outra tela) segue a mesma regra do editor: sem mudança pendente
  recarrega; com mudança pendente, o aviso "Este time mudou fora desta tela" pede a escolha entre
  "Manter as minhas" e "Carregar a versão nova". Com o aviso aberto (do time ou do organograma),
  sair da tela não grava e pergunta "Sair sem salvar?" com Ficar e Descartar, pela mesma guarda do
  editor de workflow (`useLeaveGuard`, ver `18-workflows.md`); trocar de aba (`?tab=`) não pergunta.
  Time excluído por fora leva a "Time não encontrado".
- Abas em `?tab=` (`tarefas`, `entrada`, `fila`, `config`; sem o parâmetro, Organograma), cada uma
  com ícone e contagem: membros, tarefas, workflows de entrada e tarefas na fila (andando ou esperando, `team:queueCounts`); Fila ganha o ponto
  ao vivo quando o time trabalha. Cada aba fica no próprio `RegionBoundary`.
- O Organograma ocupa a altura toda, fora do contêiner de página (como o editor de workflow); as
  outras abas ficam no `PageContainer`.
- Time inexistente: "Time não encontrado" com o botão para a lista.

## Aba Organograma (`TeamOrgTab`)

O mesmo `WfCanvas` do editor de workflow, com `orientation="vertical"` e o cartão `OrgNodeCard`.
Paleta à esquerda e painel à direita a partir de `xl`; abaixo, "Adicionar membro" e
"Propriedades" abrem gavetas; abaixo de `md`, só leitura com o aviso.

- **Cartão do membro**: coroa (`Crown`) e "Líder" (todo membro sem chefe) ou `UserRound` e "Membro", cargo (reticências e
  dica), ícone de erro/aviso com os problemas na dica; agente (`Lock` se do Claude Code, "Sem
  agente" em erro), "+N de apoio" (`BotMessageSquare`, nomes na dica; só com agente de apoio),
  modelo (do agente, senão do time, senão "modelo herdado"), "Delega a N
  subordinados", "Não delega" ou "Ninguém abaixo", quantos workflows dispara e, com o modo
  iterativo ligado, "Modo iterativo: pergunta a você" (`MessageCircleQuestion`). Entrada no topo (o
  líder único não tem; com mais de um líder, todos têm) e saída na base.
- **Reporta a**: puxar da base do chefe ao topo do subordinado troca o chefe dele (cada um tem um
  só), com a mensagem "X agora responde a Y (antes: Z)". Ciclo e ligação até o líder único são
  recusados com a explicação. **Desligar** (botão no painel da ligação, Delete com a ligação
  selecionada, "Desligar" no menu da ligação e "Desligar do chefe" no menu e no painel do membro)
  tira o chefe: o membro vira líder do próprio ramo e leva quem está abaixo dele
  (`unlinkMember` em `orgChart.ts`; regra no ADR 0003). Desfazer volta a ligação.
- **Paleta**: busca, **Novo membro** (cargo vazio) e os agentes do time, globais e do Claude Code,
  com quantos cargos do time usam cada um. Os do Claude Code incluem os descobertos em `~/.claude`,
  nos plugins e na pasta `.claude` dos projetos; usar um deles cria o registro do agente
  (`useClaudeAgents`). Arrastar ou dar duplo clique cria o membro sob o líder
  (o primeiro vira o líder), seleciona e abre o painel.
- **Painel do membro**: problemas no topo, Cargo, Responsabilidade, Agente principal (agrupado em
  Do time, Globais e Do Claude Code — este também com os agentes descobertos e ainda não usados —,
  com "Abrir agente"), **Agentes de apoio** (ADR 0004: contagem "N de 8" em mono; cada apoio é uma
  linha com o seletor nos mesmos grupos, sem o principal e sem os já escolhidos, Abrir agente
  (`ExternalLink`), tirar (`X`) e "Quando usar" até 300 caracteres, com borda de aviso quando
  vazio; "Adicionar agente de apoio" abre o menu agrupado e fica desligado, com o motivo na dica e
  abaixo do botão, no limite de `MAX_SUPPORT_AGENTS` ou sem agente livre; escolher um agente
  descoberto do Claude Code cria o registro como no principal; trocar o principal por um apoio
  tira esse agente da lista, `withMainAgent` em `orgChart.ts`), Reporta a (sem quem está abaixo dele), Abaixo
  dele, Pode delegar (com os limites do time), **Modo iterativo** (`Switch`, desligado por padrão:
  o membro trabalha sozinho; ligado, ganha a tool `ask_user` e pergunta pelo Feed quando faltar uma
  decisão, e o passo espera sem contar no limite de tempo; a nota abaixo muda com o estado),
  Workflows que dispara (os do time, os globais e os de outro time ligados a este; o já escolhido que o
  time não roda mostra o motivo), "O que o Claude Code recebe"
  (o mesmo texto de `memberIdentity`, em `shared/teamTree.ts`, que o runner usa, com os apoios
  pelo nome técnico de `agentHandle` e, no modo iterativo, a instrução do `ask_user`), **Tornar líder**
  (põe todos os líderes atuais abaixo dele), **Desligar do chefe** e **Apagar membro**. Com mais
  de um líder, Reporta a vira um seletor também para os líderes. Sem seleção: Resumo (líderes,
  membros, níveis), Regras e Atalhos; ligação selecionada: quem responde a quem e Desligar.
- **Apagar**: recusado com a lista dos workflows quando um nó Membro usa o membro (`member:usage`)
  e quando é o líder com subordinados ("Escolha outro líder antes"); senão confirma, e os
  subordinados passam ao chefe dele.
- **Problemas**: time sem líder, cargo vazio, sem agente (erros), "O time tem N líderes", "Pode
  delegar, mas ninguém responde a ele", agente de projeto do Claude Code ("só roda quando o passo
  usa a pasta desse projeto", também para o apoio, marcado "(apoio)"), "Diga quando usar
  <agente>" para apoio sem texto e níveis abaixo do líder acima do limite de delegação do time ("nunca
  recebe tarefa") (avisos); lista de apoio inválida (`checkSupportAgents`: repetido, o principal,
  de outro time, acima do limite) é erro. Fora da pasta, o runner falha o passo com o motivo. Cargo vazio ou organograma inválido não são gravados: o
  indicador fica em "não salvo" até corrigir.
- **Menu do botão direito**: no membro Tornar líder, Abrir agente, Desligar do chefe e Apagar; na
  ligação Desligar; no fundo Novo membro
  aqui, Organizar em árvore (dagre, `canvasLayout.ts`) e Ajustar à tela. Travar edição nos
  controles do canvas.
- **Desfazer/Refazer** (`useEditHistory`, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y), Delete, Shift+1 e Esc.
- `?member=<id>` abre a aba com o membro selecionado (vem de "Abrir no organograma" no editor de
  workflow). Membros criados fora do canvas, todos em (0, 0), abrem já organizados.
- Gravação (`member:saveOrg`, `saveOrg` em `teamQueries.ts`): o organograma inteiro numa
  transação, validado por `checkOrg`. Membro novo nasce com id negativo no rascunho e o main devolve
  o id gravado; membro apagado que volta pelo Refazer é regravado com o mesmo id.

## Aba Tarefas (`TeamTasksTab`)

- Tabela das tarefas com `tasks.team_id` do time, filtradas em SQL (`listTasks({ teamId })`,
  `buildTaskListWhere`): Tarefa (`#id` + nome com reticências e dica), Status (a partir de `md`),
  Fila, Workflow em curso e Membro agora (a partir de `xl`) e `⋯`.
- A Fila de cada tarefa vem do recebimento mais recente dela (`teamWork.ts`, puro): Trabalhando
  (rodando, ou entre uma execução e a próxima), Na fila, Fila parada (alguma pausou), Concluída e Só
  marcada (sem recebimento, ou com tudo cancelado por "Tirar da fila").
- Workflow em curso: "2 de 3 · <workflow>". Membro agora: o cargo do membro que roda o passo mais
  fundo (`current_member_id` da fila, inclui o subordinado numa delegação), com o ponto ao vivo e,
  numa delegação, "· delegado pelo <cargo>" (`current_delegated_by_member_id`).
- `⋯` e clique direito na linha: Abrir tarefa, Abrir execução #N, Enviar de novo ao time (só com a fila concluída ou só
  marcada; `team:resend`), Tirar da fila (só esperando; `team:cancelQueue`) e Tirar do time…
  (confirmação; `task:update` com `team_id: null`, que cancela a fila e deixa a execução em curso
  terminar).
- **Ver na lista** (`ListTodo`, ao lado do texto da aba, só com tarefas): abre a lista de tarefas
  em Todas, filtrada por este time (`/?status=all&time=<id>`).
- Vazio: "Nenhuma tarefa com este time.", a dica de entregar pelo campo Time, ao criar, por
  Enviar ao time… na lista ou pelo MCP, e Ir para Tarefas.

## Aba Entrada (`TeamEntryTab`)

- **Workflows de entrada**: lista ordenada (arrastar pela alça, Subir, Descer), cada um com
  posição, nome (abre o editor), descrição ou "Global", Em cadeia (`Link`) ou Isolado (`Unlink`),
  liga/desliga e Tirar da entrada. O de outro time ligado a este tem a marca "Compartilhado · de
  <time>"; o que o time não consegue rodar mostra o motivo (`WorkflowProblem`). "Adicionar workflow…"
  lista os do time, os ligados a ele (desligado, com "falta escolher membros", enquanto incompleto) e os
  globais que ainda não estão nela; entra no fim, em cadeia. Cada mudança grava na hora (`teamEntry:set`) e devolve a
  lista salva.
- Sem nenhum: aviso "Sem workflow de entrada" (a tarefa entregue fica só marcada).
- **Ao receber uma tarefa**: o que cada workflow ligado recebe (`entrySummary`) e as regras: um por
  vez, cadeia interrompida, pausa para a fila.

## Aba Fila (`TeamQueueTab`)

- Junta a fila (`team:queue`) com as últimas 200 execuções do time (`listWorkflowRuns({ team_id })`)
  por recebimento (`intake_id`); recarrega em `workflow:runEvent`, `workflows:refresh` e
  `tasks:refresh`.
- **Fila parada**: aviso quando a execução do recebimento atual pausou, com o motivo e **Resolver**
  (abre a execução).
- **Agora**: a tarefa, o status dela, o membro atual ("delegado pelo <cargo> · nível N" numa
  delegação, `current_depth`; "Ninguém: a execução espera você" na pausa) e
  as execuções do recebimento (posição, cadeia ou isolado, estado, custo, `#id`; clique abre).
  Recebimento que veio de uma entrega de projeto mostra **Origem**: "Projeto <nome>" com link para o
  projeto (`delivery_project` da execução na fila).
- **Esperando a vez**: os outros recebimentos, com hora e **Tirar da fila** (confirmação;
  `team:cancelQueue` só cancela o que espera). O que veio de entrega mostra o projeto de origem.
- **Projetos entregues** (`TeamDeliveriesCard`, antes de Recebimentos recentes): as entregas abertas
  do time (`projectDelivery:list` com `team_id` e `open: true`), com o projeto em link, o
  estado e "N de M tarefas"; some sem entrega aberta. Erro: "Não deu para carregar os projetos
  entregues" com **Tentar de novo**.
- **Recebimentos recentes**: os cinco últimos terminados, com o resultado (Falhou se algum falhou),
  hora, execuções e custo; com a cadeia interrompida, uma nota diz onde ela parou, quem foi
  cancelado e se os isolados rodaram (`chainNote`).
- Vazio: "Nada na fila."

## Time sem modelo

Time antigo ou importado sem modelo padrão ganha o chip "Sem modelo" no lugar de "Sem fila" e o aviso
"Este time está sem modelo", com "Escolher modelo", em toda aba menos a Configuração. Nenhuma execução
nova dele começa até escolher (`teamModelRefusal`, em `createRun`); a agenda pula a vez e avisa no Feed.

## Aba Configuração (`TeamConfigTab`)

- **Geral**: Nome, Cor (`ColorSwatches`), Pasta de trabalho (campo + "Escolher pasta", o mesmo
  seletor do workflow), Modelo padrão (com a versão exata, como Opus 5.6; obrigatório, não aceita
  ficar vazio; ver "Modelo e versão" em `18-workflows.md`).
- **Permissões**: Restrita (padrão) ou Acesso total. Acesso total pede confirmação ("Dar acesso
  total ao time?") e deixa um aviso fixo na aba.
- **Limites por execução**: profundidade (1–5 níveis), delegações (1–50) e teto de gasto (US$ 0,50 a
  100; vazio, sem teto). Nos de fábrica (3, 10, US$ 5) o cartão diz "Valores de fábrica"; fora deles aparece **Voltar
  aos de fábrica**.
- **Excluir**: recusa com "Não dá para excluir o time …" quando há tarefas com o time, workflows
  dele, workflows de outro time ligados a ele (com os nomes) ou entrega de projeto aberta (`teamDeleteBlockers`, contados na hora do clique, não pelo resumo já carregado na tela); o
  main também recusa time usado em nó Membro ou com execução ativa, e o motivo aparece no mesmo
  aviso.

## Paleta e sidebar

- Item **Times** (`UsersRound`) no grupo Automação, acima de Workflows; `/teams/:id` mantém o item
  marcado e o título "Time". O contador soma as tarefas dos times andando ou esperando
  (`team:queueCounts`, `teamQueueIndicator`), com a dica por time ("Jacto: 1 tarefa em andamento,
  1 esperando"); recarrega a cada `workflow:runEvent`.
- Ctrl+K: "Ir para Times" e, por time, "Time <nome> · organograma", "· tarefas" e "· fila"
  (grupo Times), cada um abrindo a aba, e "Tarefas do time <nome>" (`UsersRound`), que
  abre a lista de tarefas filtrada pelo time.
- `open_in_app` do MCP aceita `screen: teams`.

## Desenhado, ainda sem código

Mockup #1636; regras no guia §8, "Eficiência dos workflows".

- **Configuração → Limites por execução** (#1640, `#limite-do-time`): Limite de turnos por passo.
