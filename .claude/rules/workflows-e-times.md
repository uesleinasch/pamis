---
paths:
  - "src/main/workflow*.ts"
  - "src/main/team*.ts"
  - "src/main/projectDelivery*.ts"
  - "src/main/claude*.ts"
  - "src/main/package{Export,File,Import,Ipc}.ts"
  - "src/main/step*.ts"
  - "src/main/{askUser,commandGuardHook,delegationRules,permissionPrompt,runWorktree}.ts"
  - "src/main/mcp/{stepPolicy,workflowGuide}.ts"
  - "src/main/mcp/tools/{permission,teams,workflowCatalog,workflows}.ts"
  - "src/shared/{allowedTools,claudeAgents,claudeStream,dangerousCommand,packageTypes,stepLoop,teamTree,workflowGraph}.ts"
  - "src/renderer/src/components/{workflow,teams,packages}/**/*"
  - "src/renderer/src/pages/{Agent,Catalog,Skill,Team,Teams,WorkflowEditor,WorkflowRun,Workflows}Page.tsx"
  - "src/renderer/src/hooks/use{Agents,ClaudeAgents,Packages,Skills,Teams,WorkflowRun,Workflows}.ts*"
---

## Workflows e Times

Workflows são grafos de passos que rodam o Claude Code headless já instalado; Times são
organogramas de membros (agente + cargo) que recebem tarefas e delegam entre si. Decisões do
runner em `docs/adr/0003-workflows-runner.md`; telas em `docs/ui/18-workflows.md` e
`docs/ui/19-times.md`; guia §8 "Workflows e Times".

- **Módulos.** Puros e testados: `shared/workflowGraph.ts` (validação, `nextStep`, variáveis,
  `RUN_RETENTION_DAYS`, `MAX_CONCURRENT_RUNS`), `shared/teamTree.ts` (líder, subordinados,
  profundidade, `TEAM_DEFAULT_LIMITS`), `shared/claudeStream.ts`, `shared/claudeAgents.ts`,
  `main/workflowQueries.ts` e `teamQueries.ts` (schema em `ensureWorkflowSchema`/`ensureTeamSchema`,
  no fim de `initDatabase()`), `workflowEngine.ts` (anda o grafo; `runStep` injetado),
  `workflowRunPlan.ts` (fila, binário, pasta da execução), `claudeArgs.ts`, `delegationRules.ts`,
  `teamIntake.ts` (recebimento pelo time), `workflowSchedule.ts`. Lado Electron: `workflowRunner.ts`
  (processos, logs, token do passo, eventos `workflow:runEvent`) e `workflowService.ts` (o que IPC
  e MCP compartilham; emite `workflows:refresh`). IPC em `workflowIpc.ts` (`agent:`, `skill:`,
  `workflow:`, `workflowRun:`, `team:`, `member:`, `teamEntry:`, `claude:`), validado por
  `workflowSchemas.ts` (zod). Renderer: `components/workflow/`, `components/teams/`, hooks
  `useWorkflows`, `useWorkflowRun`, `useTeams`, `useClaudeAgents`.
- **Filas.** No máximo 2 execuções rodando no app (`MAX_CONCURRENT_RUNS`), uma por time e uma por
  workflow fora de time (`runsToStart`); execução pausada segura a vez do time, não a vaga, e só
  retoma com vaga (`resumeRefusal`; encerrar sempre pode). Sub-execução (disparada por um passo) não
  passa pela fila; o limite de delegações conta a árvore da execução raiz (`countDelegations`), e
  cada sub-execução de `run_workflow` conta como uma delegação; passou, a chamada é recusada.
  Cancelar a fila (`cancelTeamQueue`) segue o recebimento por `followQueueCancel`. Tarefa entregue ao time (`assignTeam`, único caminho
  de `tasks.team_id`; tarefa bloqueada é recusada com `BLOCKED_FOR_TEAM`) põe os workflows de entrada
  na fila, em cadeia (`{{entrada}}` = saída da anterior) ou cada um sozinho, e move a tarefa por
  `changeTaskStatus`. Ao abrir o app, execuções `rodando`/`pausada` viram `falhou` (o estado da
  pausa vive só na memória; o de `aguardando` fica no banco e ela sobrevive); `before-quit` e a restauração de backup as cancelam. Nos dois casos
  `closeInterruptedRuns` (`teamIntake.ts`) segue o recebimento (status da tarefa, cadeia
  interrompida, histórico) e a `fila` sobrevive. O PID de cada passo fica em
  `workflow_run_steps.pid`; ao abrir, os órfãos de um crash são mortos (`orphanStepGroups` confere
  o `--mcp-config` do passo em `/proc/<pid>/cmdline`).
- **Aguardando resposta.** Run e passo têm o estado `aguardando` (Feed). O nó `pergunta`
  (`ask` `confirmar`/`texto`, `deadline_minutes` opcional) para o motor sem processo:
  `recordWaiting` (runner) grava o passo `pergunta` em aguardando e publica no Feed (kind
  `confirmar`/`texto`, `run_id`/`step_id`/`node_id`, rota da execução); o `EngineState` vai para
  `workflow_runs.engine_state` (`saveEngineState`, apagado ao sair de aguardando; fica também na run que falhou no limite de turnos). Por isso a run
  aguardando sobrevive ao app fechado (`closeInterruptedRuns` só fecha rodando/pausada). Responder
  (`answerFeed` → `onFeedAnswered` → `resumeWaiting`) relê o estado e chama `answerRun`
  (`workflowEngine.ts`): confirmar sai por Sim/Não (saída "Sim"/"Não", `{{anterior}}` fica o do
  passo antes), texto vira saída e `{{anterior}}`. Prazo: `sweepQuestionDeadlines` na varredura de
  minuto da agenda, só depois de o MCP subir (roda também nessa hora: o caminho pelo Não pode ter
  nó Membro); confirmar vencido segue por Não, texto vencido falha. Run encerrada expira as
  perguntas dela (`settleQuestions`, `expired_reason`) e cancela as sub-runs ativas dela
  (`cancelSubRuns`). **Sub-run na Pergunta** (#1188): a sub-run (run_workflow de membro) também
  para em aguardando, com `sub` (profundidade e teto) no estado guardado; o passo pai fica em
  aguardando com o relógio parado (`holdStepWaiting`, o mesmo da pergunta de passo vivo) e o
  `run_workflow` espera o fim dela (`subCalls`). Se o processo do pai acabar antes, só o passo do
  grafo de uma run raiz recebe: a run pai fica em aguardando no passo e o fim da sub-run a retoma
  por `--resume` com `subRunReplyPrompt` (`deliverToParent`); os outros pais (delegação, sub-run)
  cancelam a sub-run ao perder a chamada, e a abertura/saída fecha a sub-run aguardando que ninguém
  vai receber (`orphanWaitingSubRuns` em `closeInterruptedRuns`). Sub-run fechada pela saída/crash
  depois da resposta (estava rodando) é entregue à run pai na abertura, depois do MCP subir
  (`undeliveredSubRuns` → `deliverToParent`). Aguardando segura a vez do time/workflow (`runsToStart`,
  `pausedInLane`) mas não ocupa vaga; a resposta retoma na hora, mesmo com as vagas cheias.
  **Pergunta de passo vivo** (N6/N7): `askFromStep(caller, question, opts)` no runner publica,
  põe passo (e run, se for o passo do grafo de uma run raiz) em aguardando com o `EngineState` do
  começo do nó, para o relógio e espera. Se o processo acabar com a pergunta aberta, o motor para
  em aguardando (`waitingStepId`) e a resposta relança o mesmo passo (`resumeStepId`) com
  `--resume <claude_session_id>` (gravado no `init` do stream) e `stepReplyPrompt` como prompt.
  Se só a chamada cair (processo vivo), a resposta ou o prazo vencido vai para `queuedReplies` e o
  fim do processo para o passo e relança do mesmo jeito (`parksAtEnd`, `stepWaiting.ts`, puro). Cada
  pergunta ou sub-execução aberta é uma espera do passo (`tree.waits`, por chave `feed:<id>` /
  `run:<id>`): o passo só volta a rodar quando a última fecha. Sub-execução que para no laço vira
  `cancelada` no `advance`, sem passar por `pausada`. Na tela, a execução lista as perguntas abertas dela (`useFeed` com `run_id`) com `FeedAnswer`
  e "Abrir no Feed" (`/feed?id=`); o contador de Workflows da sidebar soma pausadas e aguardando.
- **Token do passo.** Cada passo recebe um token MCP próprio (`stepTokens` em `mcp/auth.ts`), só
  em memória, gravado no `--mcp-config` do passo e revogado (arquivo apagado) quando ele termina.
  Com ele o MCP vê `caller.kind === 'step'`: libera `my_team`/`delegate_to_member`, limita
  `run_workflow` aos workflows do membro, esconde as tools de escrita do catálogo e recusa as
  destrutivas, a troca de time, `integrations`, marcar o Feed e qualquer `confirm_token`
  (`mcp/stepPolicy.ts`); o `tools/list` do passo não traz as recusadas inteiras nem o `timer`, e as
  instruções do `initialize` são as curtas (`STEP_INSTRUCTIONS`). O passo só vê a árvore da execução raiz dele (`runTreeIds`): a run, as
  sub-runs e os itens do Feed ligados a elas (`workflow_runs` list/get, `feed` list/get/wait);
  pergunta pelo `feed` (`confirmar`/`texto`) só no modo iterativo, como o `ask_user`.
- **Permissão de ferramenta.** Passo restrito (e com o MCP ligado) roda com
  `--permission-prompt-tool mcp__pamis__ask_permission` (`mcp/tools/permission.ts`, só com token
  de passo): ferramenta fora do `--allowedTools` vira item `permissao` no Feed por `askPermission`
  → `askFromStep` (runner), e a resposta volta como `{"behavior":"allow"|"deny",…}`. "Sempre
  permitir" grava a regra em `workflows.allowed_tools` (soma às do agente em `buildClaudeArgs` em
  todo passo restrito do workflow; a execução em curso também passa a enxergar). Cada entrada é
  `{ rule, origin? }`, com `origin` = `{ run_id, feed_item_id, at }` do "Sempre permitir" (regra
  posta à mão não tem); a origem fica no workflow, não vem do `feed_items`, então não some na
  retenção. `normalizeAllowedTools` (`shared/allowedTools.ts`, puro e testado) lê também o
  `string[]` antigo; `buildClaudeArgs` recebe só as regras (`toolRules`). O zod
  (`workflowSchemas.ts`) recusa regra com `-` e repetida. Tela: Opções do workflow → Permissões,
  campo Ferramentas permitidas (`WfAllowedTools.tsx`).
  Processo morto com o pedido aberto: o `--resume` usa `permissionReplyPrompt` e, se permitido,
  leva a regra só naquele relançamento (`resumeGrants`). Regras puras em `permissionPrompt.ts`; todo
  passo tem tool timeout de 6 h e, com o MCP ligado, o `--permission-prompt-tool` (no total, só
  chega o que o Claude Code não libera nem com `--dangerously-skip-permissions`).
- **Auto mode da execução.** `workflow_runs.auto_mode` da execução raiz (`runAutoMode`/
  `setRunAutoMode` em `workflowQueries.ts`, sobre a árvore) vale para as sub-execuções. Ligado,
  `autoAnswerOpen` (runner) responde pelo `answerFeed` as perguntas abertas da árvore que
  `autoModeAnswer` (`shared/feed.ts`) aceita: permissão que fica na pasta da execução → `permitir`,
  Confirmar → `sim`; Texto e permissão que sai da pasta esperam o usuário. Quem decide é
  `staysInProject` (`projectScope.ts`, testado): comando destrutivo só passa quando o texto prova
  que todo alvo fica dentro do `working_dir` (links resolvidos); variável, `$()`, `xargs`, `sudo`,
  `git push` destrutivo e pasta protegida pedem. `Write`/`Edit` de fora também; Bash comum não é
  analisado. Roda ao ligar
  (`workflowRun:setAutoMode`, Switch no cabeçalho da execução), depois de `askFromStep` registrar a
  espera (`openAsks`) e no fim do `advance` que parou num nó Pergunta; essas perguntas são
  publicadas com `publishFeed(…, { silent: true })`, sem notificação do sistema. Pelo MCP:
  `workflow_runs` com `action: 'auto_mode'` e `on` (recusado ao token de passo); e2e em
  `e2e/workflows-auto-mode.test.ts`.
- **Comando destrutivo.** Todo passo (restrito e total) leva por `--settings` um hook `PreToolUse`
  do Bash (`commandGuardSettings`/`commandGuardCommand` em `claudeArgs.ts`):
  `ELECTRON_RUN_AS_NODE=1 <process.execPath> <commandGuardHook?modulePath>`, lido de dentro do
  `app.asar`, com `onFailure: "block"`. O script roda o detector puro `dangerousCommand.ts`
  (`git push --force`/`--delete`/`+ref`/`:ref`, `reset --hard`, `clean`, `branch -D`,
  `checkout -- .`, `restore .`, `stash drop/clear`, `rm -r`, `find -delete` e `-exec`, pipe para
  `sh`/`bash`/`zsh`; compostos, laços e `if` (`do`, `then`, `!`, `{`), `$()`, `<<<`, comando em
  variável atribuída no texto, wrappers como `sudo`/`timeout`/`xargs`/`rtk` com as opções que levam
  valor, `git -C` e `sh -c` incluídos) e devolve `ask`, que vai ao `ask_permission`
  (Feed) ou, sem MCP, é negado. Regra `ask`/`deny` do Claude Code não serve: ela casa o comando
  depois de outros hooks o reescreverem (o `rtk` do usuário escapa dela); o `ask` de um hook vence o
  `allow` dos outros e o bypass. `askPermission` publica o item sem `permission_rule`, então o Feed
  esconde "Sempre permitir" e nada vai para `allowed_tools` nem para `resumeGrants`: pede toda vez.
  O mesmo guarda vai em `PreSkillShellCommand` (Claude Code 2.1.332+): o comando embutido no corpo de
  uma skill roda ao carregá-la sem passar pelo `PreToolUse`, e ali o `ask` bloqueia sem perguntar.
  O `permission_rule` do pedido de Bash é o comando exato (`Bash(<comando>)`); ao responder "Sempre permitir", o
  Feed manda no lugar dele as regras por parte do comando composto que o usuário deixou (`feed:answer` com
  `rules`; sugestão em `suggestedCommands`, `shared/commandRules.ts`, puro e testado). O processo vivo só conhece
  as regras do lançamento: `askPermission` confere as de agora (`allowedSinceLaunch`) antes de publicar.
  `commandAllowed` exige regra para toda parte e recusa o que uma regra por parte não descreve (`$()`, laço,
  heredoc, `&`, escrita em arquivo); o destrutivo nem chega a ele.
- **Poda de 7 dias.** `prune()` roda ao iniciar o runner e a cada 24 h: apaga execuções encerradas
  há mais de `RUN_RETENTION_DAYS` e os logs delas (`userData/workflow-runs/<run>/<passo>.jsonl`),
  com o plugin de skills de cada passo (`<run>/<passo>.plugin`, `skillPluginDir`, apagado também no
  fim do passo), e as pastas de
  `workflow-runs/` sem run no banco (`orphanRunDirs`: depois de restaurar um backup, a run nova
  reusaria o id e o log da antiga). Nada disso entra no backup. Na abertura e na saída do runner,
  `removeStepFiles` tira de `workflow-runs/<run>/` tudo o que não é log (`stepLeftovers`): token,
  `--mcp-config`, agentes e plugin de passos que não acabaram pelo caminho normal. Ao fim normal do
  passo, o grupo de processos dele recebe SIGTERM e, depois da folga, SIGKILL (`endGroup`): o que o
  passo deixou em segundo plano não sobrevive.
- **Colunas locais.** `tasks.team_id`, `tasks.workflow_id` e tudo das tabelas de workflow/time não
  vão ao Notion nem ao Jira.
- **Exclusão.** Workflow com execução ativa é recusado (apagar leva as execuções e os logs); time
  com tarefas, workflows (do time ou ligados a ele) ou execução ativa é recusado; membro usado em nó (direto ou pelo `member_map`), ou de time com execução
  ativa (também pelo organograma, `saveOrg`), é recusado e apagar membro
  passa os subordinados ao chefe; agente usado por membro ou nó e skill em uso são recusados.
  Apagar tarefa (IPC `task:delete`/`bulkDelete`/`deleteArchivedBefore` e `delete_tasks` do MCP)
  passa antes por `cancelRunsOfTasks` (workflowService), com as subtarefas: as execuções ativas
  dela são canceladas pelo `cancelRun` com o motivo "A tarefa foi apagada." (a fila primeiro; a que
  tem processo para pelo sinal e guarda o motivo), com o encerramento de sempre (perguntas do Feed,
  sub-runs, recebimento), e as encerradas ficam no histórico sem tarefa (`ON DELETE SET NULL`). As confirmações de exclusão e o preview do
  `delete_tasks` dizem quantas serão canceladas (`task:countActiveRuns`). Tirar a tarefa do time
  cancela a fila do time antigo (a execução em curso termina). Enviar de novo ao time
  (`resendToTeam`) é recusado enquanto o recebimento anterior tem run ativa (`INTAKE_IN_PROGRESS`).
- **Workflow compartilhado** (ADR 0010). Tabela `workflow_team_links` (`ensureTeamSchema`; o dono nunca tem linha):
  `member_map` leva o membro do dono ao do outro time. Puros em `workflowGraph.ts` (`graphForTeam`, `linkProblem`,
  `suggestMemberMap`); leitura e `createRun` em `workflowQueries.ts`; vínculo, recusas e junção em `workflowShare.ts`
  (testado com banco real). `createRun` traduz o grafo no `graph_snapshot` e recusa time sem vínculo completo; o motor
  não sabe do vínculo. `run_workflow` de membro usa o time dele só se ligado (`linkedTeam`). `workflow_ids` e entrada
  novos passam por `assertTeamWorkflows`; o antigo que não cumpre aparece em `teamWorkflowProblems`. `planShare.risks`
  pede confirmação. Permissão, `allowed_tools`, modelo e pasta são do workflow e valem para todos; a agenda roda só
  para o dono. `mergeWorkflowInto` junta uma cópia: **tabela nova com `workflow_id` precisa entrar nela**, senão o
  `DELETE` leva as linhas em cascata.
- **Agenda.** `workflowSchedule.ts` + varredura por minuto (`startWorkflowScheduler`), só com o app
  aberto (a bandeja conta): perdidos rodam uma vez ao abrir; ligar, retomar ou mudar zera atrasos;
  execução ativa ou grafo com erro pula a vez (pausada na faixa avisa uma vez por execução, pelo `dedupe_key` de `scheduleSkipNotice`, também
  depois de reabrir); marca no
  futuro (relógio para trás) recomeça a contagem. `workflows.by_task` ("Pela task") decide se o
  workflow aparece no campo Workflow da tarefa e no Rodar a partir dela.
- **Binário do Claude Code.** `resolveClaudeBinary()`/`claudeBinary()` (workflowRunner) para toda
  chamada: o escolhido pelo usuário (`readClaudeBinaryPref`, em `app_prefs`) → locais comuns
  (`~/.local/bin`, `~/.claude/local`, npm/bun/volta/nvm) → `PATH` → `PATH` do shell de login. O
  processo roda sem shell; o prompt vai pelo stdin (fechado em seguida), nunca em argv, pelo
  limite de 128 KB por argumento (`spawn E2BIG`). Falha ao lançar (`guardLaunch`) fecha o passo
  como `falhou`.
- **Pasta real da execução.** `runWorkingDir` (task/projeto da task → workflow → projeto do
  workflow → time → home) é gravada em `workflow_runs.working_dir` quando a execução começa;
  `runResumeDir` (renderer) usa essa pasta em "Copiar comando" e "Abrir no terminal". `prepare`
  (runner) falha a execução antes de lançar o processo por `runDirRefusal`: pasta explícita
  protegida (ver "Pasta protegida") em qualquer permissão, e o fallback home só com permissão
  `total` (restrito na home segue rodando, porque os workflows sem pasta dependem disso).
- **Modo de trabalho na execução.** `taskModeOf` (runner) lê o modo da task ao começar: com `parallel`,
  `runTaskWorktree` (um de cada vez, sobre `runWorktree.ts`, testado com repo real) volta ao
  `tasks.worktree_dir` ou cria `.claude/worktrees/<id>-<nome>`, e o `working_dir` da run passa a ser
  ele. Um worktree por task, nunca apagado pela Pamis. `max_subagents` vai por
  `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`; o modelo segue `resolveModel`: nó, agente, task, workflow, time.
  As ferramentas recomendadas da task (`tools`, de `stepToolsPrompt`) vão no `--append-system-prompt`, junto da identidade do
  membro; só o texto muda, nunca permissão ou `--mcp-config`, e ficam fora do `stepIdentity`.
- **Condição leve e limite de turnos.** O passo de Condição por IA sai de `buildClaudeArgs` só com
  `CONDITION_ARGS` (sem ferramentas, skills, plugin nem config do usuário; `--max-turns 1`, `--effort low`) e
  o runner grava o `--mcp-config` dele vazio. `node.max_turns` (agente, instrução, membro) vira `--max-turns`;
  `error_max_turns` é `failure: 'turns'` em `claudeStream.ts`.
- **Limite do time e Retomar passo** (ADR 0003, 2027-01-02). `agent_teams.max_step_turns` vale para o nó Membro
  e a delegação sem `max_turns` no nó (`resolveMaxTurns`, `shared/workflowGraph.ts`); o passo grava o limite em
  `workflow_run_steps.max_turns` e, ao parar nele, `stop_reason = 'turns'`. O motor devolve `state.stopped` (o
  estado em aguardando do começo do nó, com o custo e as sessões de agora) só enquanto esse é o último passo; a
  run de topo que falha nele guarda isso em `engine_state` e publica `turnsStopNotice` no lugar do "… falhou".
  `retryStoppedStep` (serviço): `prepareRetry` (runner) confere tudo antes de escrever (`retryRefusal`: vaga e vez
  do time ou workflow; teto; `prepare`), `reopenAttempt` reabre a tentativa da entrega sem criar outra (recusa a
  que já seguiu), `reopenStoppedRun` volta run e passo a aguardando, `restoreChain` devolve à fila as que a cadeia
  cancelou, e `launchWaiting` segue por `answerRun` como uma resposta do Feed. A nota `resumed` no log tira o tempo
  parado do `stepTime`. Delegação não retoma: o erro volta ao chefe. e2e em `e2e/workflows-limite.test.ts`.
- **Nó Comando.** `type: 'comando'` (`command`, `timeout_minutes` 1–120, padrão 10, `output_var`; ADR 0003
  "Nó Comando") roda sem o Claude Code: `runNode` → `runCommandNode` (motor, tempo limite do nó) → `runCommandStep`
  (runner) → `runCommand` (`stepCommand.ts`, testado com processos reais: `/bin/sh -c` em grupo próprio, PATH do
  passo com o `bin` do plugin na frente (`toolsetPath`: `pamis-check` e `pamis-diff`, como nos passos Claude; o
  runner grava só o `bin/` em `<run>/<passo>.plugin` e apaga no fim), `PAMIS_COMMAND_STEP` no ambiente para `orphanStepGroups`, que lê também `/proc/<pid>/environ`; fim do
  stdout+stderr em `COMMAND_OUTPUT_MAX_CHARS`). Destrutivo (`dangerousCommand`, agora em `src/shared`) passa por
  `askPermission` com `Bash` antes de rodar: Feed sem "Sempre permitir", auto mode como nos passos. Saída vira
  `{{anterior}}` e `{{no.<outputKey>.saida}}`; o comando não leva variáveis. `exit_code` em `workflow_run_steps`;
  código ≠ 0 com Condição logo depois (`commandFeedsCondition`, também em `nextStep`) deixa o passo `ok` e a Condição
  decide; sem Condição, falha. App fechado com o pedido aberto: a resposta falha a execução. A prévia do pacote
  avisa cada comando. e2e em `e2e/workflows-comando.test.ts`.
  `error_max_turns` é `failure: 'turns'` em `claudeStream.ts`. `node.effort` (`baixo`/`medio`/`alto`) vira
  `--effort low|medium|high`. No painel: Esforço, Limite de turnos e a sugestão de modelo (`suggestModel`,
  `workflowEditor.ts`); no cartão, `tuningText`.
- **Apoios da Pamis no passo.** Todo passo de trabalho (não a Condição) leva `HELPER_AGENTS` (`claudeArgs.ts`:
  `pamis-coletor` e `pamis-resumidor`, Haiku 5.5, `effort: low`, só `Read`/`Grep`/`Glob`) no `--agents`, antes dos
  agentes do passo. `HELPER_AGENTS_INSTRUCTION` (`teamTree.ts`) vai no `memberIdentity` e, fora de membro, sozinho no
  `--append-system-prompt`: delegar coleta e resumo, nunca decisão, código ou revisão.
- **Formato da saída.** `node.output` JSON vira `--json-schema` (`jsonOutputFields`/`outputJsonSchema` em
  `shared/workflowGraph.ts`); o `result` já é o JSON. `{{no.<id>.saida.<campo>}}` e `condition.field` (regra `contem`/`regex`,
  `evaluateRule`) leem um campo por `outputField`. Todo passo de trabalho recebe `longOutputFile`
  (`workflowRunPlan.ts`: `<run>/passos/<nó>-<passo>.md`, um por passo: a delegação usa o nó do pai e o laço repete o nó), com
  `outputInstruction` no prompt de sistema, `--add-dir` da pasta e, no restrito, `Write`/`Edit` dela no `--allowedTools`;
  `stepLeftovers` não apaga `passos/`. A instrução mantém na resposta final o veredito e o formato que o prompt pede (a regra
  da Condição lê a saída, não o arquivo); só o material de apoio vai para o arquivo. Campo da condição sem tela: só pelo MCP
  (falta mockup). `validateWorkflowGraph` olha os passos antes da Condição por regra `contem`/`regex` (`conditionSources`,
  atravessa outras Condições): `field` que o passo não declara é erro (`condicao_campo_inexistente`); passo com saída JSON e
  regra sem `field` é aviso (`condicao_sem_campo`).
- **Passo enxuto.** `workflows.lean_steps` (padrão 1, também nos antigos; ADR 0003 "Passo enxuto") põe
  `--setting-sources project,local` (`LEAN_SETTING_SOURCES`) no passo de trabalho: sem plugins, skills,
  agentes, hooks e settings pessoais; ficam o projeto, os `CLAUDE.md` (o global também) e o que vem por flag
  (`--plugin-dir`, `--agents`, `--settings`, `--permission-prompt-tool`). Agente de source `claude` (principal e
  apoio) vai no `--agents`, lido do arquivo por `claudeAgentDefinitions` (`claudeDiscovery.ts`) no
  `claudeAgents` do `ClaudeStepInput`. Vale o workflow do retrato da execução. Tela: Opções do workflow →
  Execução, interruptor Passo enxuto com a lista de `leanItems` (`workflowCentral.ts`).
- **Chaves dos apoios.** `workflows.helper_agents`, `step_toolset` e `short_output` (padrão 1, também nos antigos; ADR
  0003) desligam, em todos os passos do workflow, os Apoios, o Toolset e a instrução do material longo. Compare sempre
  com `=== false`: retrato de execução antiga não tem os campos e conta como ligado. O nó Comando mantém o `bin/` do
  toolset com a chave desligada. No pacote só vão quando desligados, e então ele sai na versão 2. Tela: Opções do
  workflow → Execução (`OptSwitch`).
- **Teto do time.** `agent_teams.run_budget_usd` = 0 é sem teto (campo vazio na tela); o runner passa
  `null` ao motor e o passo sai sem `--max-budget-usd`.
- **Delegação em paralelo.** Até `MAX_PARALLEL_DELEGATIONS` (2) membros diferentes por passo (`tree.waitingFor`);
  `run_workflow` e pergunta seguem sozinhos. `delegate_to_member` leva `readOnlyHint`: o Claude Code só chama em
  paralelo ferramenta MCP com essa marca. Os dois dividem a pasta, e o teto pode passar: cada um sai com a sobra inteira.
- **Delegação estacionada** (ADR 0003, 2027-01-01). Passados `DELEGATION_PARK_MS` (50 min, `stepWaiting.ts`; o e2e
  encurta com `PAMIS_E2E_DELEGATION_PARK_MS`, só fora do app empacotado), `delegateToMember` devolve `parked: true` e o
  filho segue, fora do sinal da chamada (`dropped`), em `tree.parked`. `launchSettled` (nó Membro e delegação) espera
  o processo acabar e todas as estacionadas terminarem e relança o mesmo passo com `--resume` e
  `delegationReplyPrompt`; falha ou parada cancela as estacionadas (`resumesAfterDelegations`). Passo e run ficam
  `rodando`, na memória: crash e saída seguem `closeInterruptedRuns`. Não confundir com o `aguardando` no banco.
- **Checagem pesada.** `memberIdentity` (`shared/teamTree.ts`) manda quem delega rodar suíte inteira, e2e e build uma vez,
  no fim da rodada, e o subordinado checar só a parte dele. É instrução, não trava.
- **Dividir e delegar.** `DELEGATION_RULE_INSTRUCTION` (`memberIdentity`, só para quem delega) diz o que fazer sozinho, o
  tamanho da delegação (cerca de 40 turnos) e o que a instrução traz; `LONG_STEP_INSTRUCTION` vai em todo membro. É
  instrução, não trava, e vai em todo passo: as duas somam menos de 900 caracteres.
- **Toolset do passo.** Todo passo (menos Condição) recebe o plugin `<run>/<passo>.plugin` mesmo sem skill
  local: `toolsetPluginFiles` (`stepToolset.ts`, puro e testado com saídas reais de tsc, vitest, eslint e
  npm em `__fixtures__/step-toolset/`) põe nele `bin/pamis-check`, `bin/pamis-diff` e a skill
  `pamis-ferramentas`; o runner põe `<plugin>/bin` na frente do `PATH` do passo. Os scripts são `sh` que
  rodam `stepToolsetCli.ts` (`?modulePath`) com `ELECTRON_RUN_AS_NODE=1 <process.execPath>`, e o CLI tira
  essa variável antes de rodar o comando (senão um e2e abriria o Electron como Node). `pamis-check`
  roda o comando sem shell e devolve o código dele, a duração e só as linhas de erro (`relevantLines`;
  sem padrão, o fim da saída). `pamis-diff [base]` resume `git diff --numstat` desde o merge-base, com
  os não rastreados, por pasta. `pamis-check` está nos wrappers do `dangerousCommand.ts` e no
  `EXACT_ONLY` do `commandRules.ts`: o guarda vê o comando de dentro e "Sempre permitir" nunca vira
  curinga. `TOOLSET_INSTRUCTION` (`memberIdentity`) cita os dois.
- **Modelo do time.** Todo time precisa de `default_model`: criar sem ele ou apagá-lo é recusado (`workflowService.ts`), e
  `createRun` recusa execução de time sem modelo (`teamModelRefusal`). Importação de pacote aceita vazio: o time entra
  parado e a tela avisa.
- **Tempo do passo.** `shared/stepTime.ts` (puro, testado) reparte o relógio do `stream-json` em modelo,
  ferramentas, equipe (`delegate_to_member`, `run_workflow`) e usuário (`ask_user` e a espera entre as notas
  `pamis`, que por isso levam `timestamp`). O main lê os logs inteiros (`workflowRun:times`); a linha de agora
  (`StepNow`) sai do fim do log que a tela já carrega. O total da execução soma só os passos do grafo: a
  delegação já está no tempo de equipe de quem delegou.
- **Telemetria do passo.** Ao fim de cada lançamento, `startStep` relê o log inteiro do passo e grava em
  `workflow_run_steps` o que `shared/stepTelemetry.ts` (puro, testado, sobre `stepTime`) tira dele: tokens e
  `num_turns` somados de todos os `result` (o `usage` é da rodada, não da sessão, ao contrário do custo), chamadas
  por ferramenta (`tool_calls`, JSON), segundos em Bash e nas outras ferramentas e o modelo do `init`
  (`actual_model`), o contexto do 1º turno (`first_turn_tokens`, do primeiro `assistant` com `usage`, sem subagente)
  e as chamadas de `Bash` que começam por `pamis-check`/`pamis-diff` (`toolset_calls`). `spawnClaude` só resolve depois de o log terminar de gravar. Sai no `workflow_runs get`
  (`telemetry`) e vai embora com a execução na poda de 7 dias. O que fica é `workflow_step_telemetry`
  (`SCHEMA`, sem chave estrangeira de propósito, para a poda não levar): `recordStepTelemetry`, chamado logo
  depois de `setStepTelemetry`, copia do passo uma linha por `step_id` com run, workflow, time, nó, cargo do
  membro, volta, data, tokens, turnos, segundos, `agent_calls` (`tool_calls.Agent`) e modelo real; no
  relançamento os números do log trocam e o custo próprio (`ownCostUsd`) soma, como o `cost_usd` do passo.
  O nó Comando grava a linha dele em `runCommandStep`, com tokens e turnos zero e o `exit_code`. `status`, `seconds`
  (do início ao fim do passo, com as esperas) e `exit_code` mudam depois da cópia: toda query que troca o status
  de um passo (`updateRunStep`, `closeRunIds`, `closeWaitingSteps`) chama `syncTelemetryStatus`. Coluna nova
  entra no `SCHEMA` e em `DURABLE_COLUMNS`.
  `stepTelemetryReport` (testado) soma por workflow e por nó, membro e modelo, com filtro de execução, workflow, time e
  período (com `run_id`, também `rows`, uma linha por passo), e sai em `workflow_runs` `action=telemetry` (só leitura; o passo de workflow não lê). Nada apaga
  essa tabela, nem excluir o workflow. Na tela (`RunTime.tsx`), o bloco Consumo do
  passo/da delegação e o total da execução somam por `sumUsage` (`runView.ts`, testado): passo sem
  telemetria (`input_tokens` nulo) fica fora; o total e os "N tokens" do cabeçalho contam as delegações.
- **Laço do passo.** `spawnClaude` passa cada evento do stream ao `createLoopDetector` (`shared/stepLoop.ts`, puro e
  testado): a mesma ferramenta com a mesma entrada `LOOP_REPEAT` (5) vezes seguidas, ou `LOOP_DENIALS` (4) recusas de
  permissão seguidas, vira item informativo no Feed (`stepLoopNotice`, `workflowRunPlan.ts`). Só avisa: quem para a
  execução é o usuário. Um aviso de cada tipo por passo, também no relançamento (`dedupe_key` com o id do passo; a
  contagem recomeça). `LOOP_IGNORED` deixa de fora as ferramentas de espera (`feed`, `workflow_runs`); ferramenta nova
  que se repete para esperar entra ali. Resultado que começa com "Exit code" não é recusa. e2e em
  `e2e/workflows-laco.test.ts`.
- **Custo de sessão retomada.** No `--resume` (e no fork), o `total_cost_usd` e o `--max-budget-usd` do
  Claude Code contam a sessão inteira. `startStep` lê o que a sessão já gastou (`sessionCostUsd`, o
  maior `workflow_run_steps.session_cost_usd` dela), soma isso ao teto do passo e devolve só a
  diferença (`ownCostUsd`, `claudeArgs.ts`); `cost_usd` do passo e da run são sempre o gasto próprio.
- **Sessão do membro.** Nó Membro no padrão e `delegate_to_member` começam sessão nova
  (`resolveSessionMode` em `shared/workflowGraph.ts`; ADR 0003, 2027-01-01). Com passo `ok` do mesmo
  membro na árvore da execução raiz, o prompt abre com "O que você já entregou nesta execução"
  (`withMemberRecap` em `memberRecap.ts`, puro: últimos `MEMBER_RECAP_MAX_STEPS`, cada saída cortada
  no começo em `MEMBER_RECAP_CHARS`; dados de `memberDeliveries`). `continuar`/`bifurcar` no nó
  seguem da sessão do membro, sem resumo. Retomar o mesmo passo (`resumeStepId`, `subRunReplyPrompt`)
  não passa por aqui. `instruction` do passo guarda o prompt sem o resumo. `workflows.member_session_mode`
  (`nova`, padrão, ou `continuar`; Opções → Sessão dos membros, `write_workflow`, pacote) troca o padrão do
  nó Membro: com `continuar`, `resolveSessionMode` e `takesMemberRecap` seguem a sessão do membro sem
  resumo. A escolha do nó vence; `delegate_to_member` não muda.
- **PATH do passo.** O app aberto pelo menu não tem o PATH do shell (o `node` do nvm some). `startStep` espera
  a leitura do shell de login (uma por abertura do app) e lança o passo com `stepPath`: o do shell na frente.
- **Hooks da Pamis no passo.** Todo passo roda com `PAMIS_STEP=1`: o `mcp-bridge.js hook` do usuário, herdado
  pelo processo, sai sem entregar a cápsula da task.
- **Modelo com versão exata.** Toda escrita passa por `settleModel` (`shared/workMode.ts`), no
  `workflowService.ts`: grava o id completo e recusa apelido novo; o já gravado passa sem mudança e
  segue rodando. A importação de pacote não passa por ele, para o apelido antigo entrar como veio. Na
  tela, `ModelField` + `modelHint` (`components/tasks/`).
- **Retrato da execução.** Ao começar, a run grava em `workflow_runs.settings_snapshot` o workflow,
  o time, os membros e o modo da task que usou (`saveRunSettings`). A retomada (resposta no Feed, `continueRun`)
  usa esse retrato e a pasta gravada, não o que mudou depois (`runSettingsFor`); só as regras de
  "Sempre permitir" (`allowed_tools`) valem as de agora. O `team_snapshot` (organograma gravado por
  `createRun`) é só exibição: cargos na tela da execução e no `workflow_runs` do MCP.
- **Agentes do Claude Code no membro.** O membro aponta para `agents` com `source = 'claude'` e
  `external_name`, criado ou reaproveitado ao escolher na descoberta (`claudeDiscovery.ts`:
  `~/.claude`, plugins e `<pasta>/.claude` dos projetos ativos). O Claude Code roda sem o agente
  quando não o acha (código 0), então `claudeAgentRefusal` falha o passo antes, se o agente sumiu ou
  é de um projeto fora da pasta da execução.
- **Agentes de apoio do membro.** Decisão em `docs/adr/0004-agentes-de-apoio.md`. Tabela
  `team_member_agents` (agente, `when_to_use`, ordem; criada em `ensureTeamSchema`), lida em
  `TeamMember.support_agents` e validada por `checkSupportAgents` (`shared/teamTree.ts`: sem
  repetido, sem o principal, só agente visível ao time, no máximo `MAX_SUPPORT_AGENTS`). No passo,
  os apoios viram subagentes nativos: os locais entram no mesmo JSON de `--agents` do principal,
  como `agentHandle` (`shared/claudeAgents.ts`: `crafytask-agent-<id>`, ou o `external_name` do
  Claude Code), com `disallowedTools` que tira `Agent`, `delegate_to_member`, `run_workflow` e
  `ask_user` (só o principal pergunta ao usuário); os do Claude Code só entram no JSON com o
  passo enxuto (lidos do arquivo, com o mesmo `disallowedTools`); sem ele, não há como tirar uma tool só
  deles (`--disallowedTools` vale para o principal também). `memberIdentity` ganha o bloco "Seus agentes de apoio" e manda
  chamar pela tool `Agent` com `run_in_background false`. **Lista fechada** (`closedAgentList`,
  `deniedAgents` em `claudeArgs.ts`): membro com apoio roda com
  `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` no `env` do passo (tira os embutidos) mais
  `--disallowedTools "Agent(<nome>)"` para cada instalado fora da lista (`discoverInstalledClaude`);
  membro sem apoio fica como antes. Subagente em background gera vários `result` no `stream-json`:
  o runner fica com o último, que traz o texto final e o custo total.
- **Descoberta** (`claudeDiscovery.ts`, puro com `DiscoveryFs`). `discoverClaude` traz agentes e skills
  para estas telas; `discoverClaudeTools` (IPC `claude:discoverTools`, pelo id do projeto) traz a lista
  única para recomendar: skill, agente, plugin, mod, servidor MCP e comando, com id `tipo:nome`. O
  prefixo de plugin é o `name` do manifesto. Skills declaradas somam à pasta padrão; agentes e comandos
  declarados a substituem. Plugin só é lido por `confined` (nada fora da pasta dele, nem por link). De
  servidor MCP sai só o nome: a configuração pode ter token.
- **Modo iterativo do membro.** `team_members.iterative` (padrão 0, coluna guardada em
  `ensureTeamSchema`), `TeamMember.iterative`, Switch no painel do membro e a linha "Modo
  iterativo: pergunta a você" no cartão. O token do passo leva `StepIdentity.iterative`: só com
  ele o MCP registra `ask_user` (`mcp/tools/teams.ts`), que chama `askUser` do runner (recusa com
  `askUserRefusal` se o membro da execução não está no modo) → `askFromStep` (confirmar ou
  texto) e devolve a resposta (`askUserReply`, `askUser.ts`, puro). `memberIdentity` ganha
  `ITERATIVE_INSTRUCTION`: perguntar só quando não der para decidir sozinho.
- **Pacotes.** Exportar e importar um time, workflow, agente ou skill num `.pamis.json` com tudo o que
  ele usa; formato e regras em `docs/adr/0006-pacotes.md`, telas em `docs/ui/18-workflows.md`. Puros e
  testados: `shared/packageTypes.ts` (arquivo e canais), `main/packageExport.ts` (monta),
  `packageFile.ts` (lê e valida o arquivo hostil), `packageImport.ts` (prévia e gravação numa
  transação). `packageService.ts` junta isso ao banco, para a tela e o MCP (`mcp/tools/packages.ts`); `packageIpc.ts` tem os diálogos: `package:preview`, `package:export`, `package:open`,
  `package:import`; o renderer nunca manda caminho, só o `token` do pacote aberto. Renderer:
  `components/packages/` e `usePackages`. Regras: referências internas no lugar de ids; grava na ordem
  do arquivo (a ida e volta depende disso); item existente nunca muda; sem `keep_permissions`, nada
  entra com acesso total nem ferramenta; agenda entra desligada; pasta, projeto e regra com `origin`
  não saem. **Campo novo em time, workflow, agente ou skill precisa entrar em `packageTypes.ts`,
  `packageExport.ts`, `packageImport.ts` e no schema de `packageFile.ts`** (que deriva do
  `workflowSchemas.ts` e recusa campo desconhecido ou faltando), com `PACKAGE_VERSION` maior se já
  houve release com pacotes e a versão antiga ainda lida. Campo novo só vai ao arquivo fora do valor
  padrão e nunca entra em `VERSION_1` (`packageFile.ts`), o retrato do que a v4.10.0 lê: é por ele que
  `packageVersion` escolhe entre a versão 1 e a 2.

## Entrega de projeto

Entregar um projeto a um time, ou rodar um workflow nele, executa as tarefas do projeto uma por vez,
na ordem da sequência. `projectDeliveryRules.ts` é puro (classificação, próximo passo, resultado da
tentativa, contexto do projeto), `projectDeliveryEngine.ts` roda sobre `SqliteLike` com os efeitos
injetados (`DeliveryEffects`) e `projectDeliveryService.ts` liga ao Electron. Tabelas
`project_deliveries` e `project_delivery_tasks`, mais `workflow_runs.delivery_id`.

- **Uma entrega aberta por projeto**: o índice único parcial `idx_project_deliveries_open` garante;
  `startDelivery` só traduz o erro.
- **`delivery_id` e `auto_mode` entram na criação da execução**, na mesma transação da linha da
  tentativa; `fx.runsChanged` (o `pump()`) só roda depois. Marcar depois abriria a corrida em que a
  execução termina sem pertencer à entrega.
- **Só `advanceDelivery` anda a entrega**, e ela é idempotente: o runner avisa por `onDeliveryRuns`
  (fim de execução, fila cancelada, interrompidas fechadas) e a varredura de minuto repete a chamada.
  Erro ali vira aviso no Feed e nunca derruba o runner.
- **A próxima tarefa só começa quando todo o recebimento da atual acabou** (`attemptOutcome` olha
  todas as execuções da tentativa, não só a raiz).
- **Projeto fora de `active` pausa** com `pause_kind 'projeto'` antes de iniciar ou esperar tarefa
  (`nextStep`), e `resumeRefusal` recusa `continuar` e `repetir` até ele voltar; `pular` segue livre.
- **O acesso total da entrega é só o `auto_mode` da execução**: pasta nova pausa com `pause_kind
  'pasta'` e `pending_dirs`, comparada pelo caminho resolvido. `projectScope`, guarda de comando e
  pasta protegida seguem iguais.
  Tentar de novo (`repetir`) com pasta ainda não confirmada **não lança**: a entrega segue `pausada`
  por `falha`, com `pending_dirs`, sem rodar nada e sem aviso novo no Feed; quem chama confirma e
  repete. `execução` e fila do time trazem `delivery_project` pela junção `DELIVERY_PROJECT_JOIN`.
- **O contexto do projeto** vai por último no `--append-system-prompt` de todo passo da entrega e
  fica no retrato da execução (`delivery_context`); nome e descrição entram como dado, dentro de
  `<projeto-pamis>`, com as marcas removidas do texto.
- Time ou workflow com entrega aberta não é apagado; apagar o projeto encerra a entrega e cancela a
  fila antes (`stopDeliveriesOfProject`).
