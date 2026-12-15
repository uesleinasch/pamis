# Análise de estabilidade — Workflows, Times, Agentes, Skills, Feed e permissões de passo

Base: branch `chore/estabilidade-analise` (commit `47ad9d8`). Especificação usada: `CLAUDE.md`
(seções "Workflows e Times", "Feed", "MCP server").

Método: leitura do código. Só o WF-02 foi executado (o detector `dangerousCommand` rodou com os
comandos listados). Nenhum outro achado foi reproduzido no app; o app e o `test:e2e` não rodaram.

Confiança: **CONFIRMADO** = caminho seguido linha a linha no código. **PLAUSÍVEL** = o código
permite, mas depende de comportamento externo (Claude Code, tela) que não foi conferido.

## 1. Mapa da área

### Pontos de entrada

| Entrada | Caminho |
| --- | --- |
| Tela (IPC `workflow:run`, `workflowRun:cancel`, `workflowRun:resumeLoop`, `team:*`, `feed:answer`) | `workflowIpc.ts` / `feedIpc.ts` → `workflowService.ts` / `feedService.ts` → `workflowRunner.ts` |
| MCP do usuário (`run_workflow`, `workflow_runs`, `feed`, `manage_*`, `write_workflow`) | `mcp/tools/*.ts` → mesmo serviço, por import dinâmico |
| MCP com token de passo (`my_team`, `delegate_to_member`, `run_workflow`, `ask_user`, `ask_permission`, `feed`) | `mcp/tools/teams.ts`, `permission.ts`, `workflows.ts` → funções do runner (`delegateToMember`, `runMemberWorkflow`, `askFromStep`) |
| Agenda | `startWorkflowScheduler` → `checkSchedules` (1 min) → `enqueueRun`; na mesma varredura, `sweepQuestionDeadlines` |
| Recebimento do time | `assignTaskToTeam` / `resendToTeam` → `teamIntake.assignTeam` cria as runs → `queueChanged` → `pump` |
| Abertura do app | `initWorkflowRunner`: `killOrphanSteps` → `closeInterrupted('falhou')` → `prune` → (MCP subiu) `deliverUndelivered`, `sweepQuestionDeadlines`, `pump` |
| Saída / restauração | `shutdownWorkflowRunner`: `stopping = true`, SIGKILL nos grupos, `closeInterrupted('cancelada')` |

### Máquina de estados da run (`RUN_TRANSITIONS`, `workflowQueries.ts:587`)

```
fila ──► rodando ──► ok | falhou | cancelada
  │         │  ▲
  │         ▼  │
  │      pausada      (laço no limite; estado só na memória: live[run].paused)
  │         │  ▲
  │         ▼  │
  │     aguardando    (Pergunta, pergunta de passo vivo, sub-run esperando; engine_state no banco)
  └──► falhou | cancelada
```

- Quem escreve o estado: `advance` (fim do motor), `close`, `execute`, `continueRun`,
  `resumeLoop`, `holdStepWaiting`/`releaseStepWaiting` (passo vivo), `closeRunIds` (abertura e
  saída, SQL direto, sem `RUN_TRANSITIONS`), `cancelTaskRuns`/`cancelQueuedRuns` (serviço).
- Fila: `pump` → `startQueued` → `runsToStart` (2 `rodando` no app; uma faixa por time ou por
  workflow; `pausada`/`aguardando` seguram a faixa, não a vaga). Sub-run não passa pela fila.
- `aguardando` tem três formas com o mesmo status: (a) nó Pergunta, sem processo; (b) passo do
  grafo com processo vivo esperando o Feed (run fica em `live`); (c) passo cujo processo acabou
  (`waiting.kind = 'passo'`, retoma por `--resume`). A diferença entre (b) e (c) é só `live.has(run)`.
- Passo: `rodando` → `aguardando` ↔ `rodando` → `ok | falhou | cancelada | recusada`; passo
  encerrado não reabre (`updateRunStep`, `workflowQueries.ts:1044`).

### O que já tem teste

- Unit (vitest): motor (`workflowEngine`), queries, `teamIntake`, `workflowRunPlan`, `claudeArgs`,
  `delegationRules`, `dangerousCommand`, `permissionPrompt`, `feedQueries`, `stepPolicy`, schemas.
- E2E (`e2e/pergunta*.test.ts`): Pergunta de topo e de sub-run, app fechado e SIGKILL, `ask_user`
  vivo e com processo morto, `ask_permission` (permitir, negar, sempre), comando destrutivo, prazo
  vencido, órfão morto na abertura.
- Sem teste: `workflowRunner.ts` (0% de 630 linhas) e `workflowService.ts` (0% de 286) no unit;
  fora do e2e ficam fila e vagas, pausa de laço, delegação, cancelamentos, recebimento do time,
  agenda, teto de gasto, exclusões com run ativa e toda a tela.

## 2. Achados

### WF-01 — Run fica presa em `aguardando` sem pergunta aberta (resposta perdida)

- **Severidade:** alto · **Confiança:** CONFIRMADO (leitura; não reproduzido)
- **Onde:** `workflowRunner.ts:1524-1536` (`askFromStep`), `:1302-1320` (`waitingState`,
  `resumeWaiting`), `:688-699` (`runStep`); gatilho em `mcp/transport.ts:124-137`.
- **Regra esperada:** "Se o processo acabar com a pergunta aberta, o motor para em aguardando e a
  resposta relança o mesmo passo" (CLAUDE.md, "Pergunta de passo vivo").
- **Evidência:** quando a chamada MCP cai com o processo vivo (`opts.signal` aborta),
  `askFromStep` devolve `null` sem `releaseStepWaiting`: passo e run seguem `aguardando`, a
  pergunta segue aberta no Feed e a run segue em `live`. Se o usuário responde nesse intervalo,
  `resumeWaiting` chama `waitingState`, que devolve `null` porque `live.has(runId)`: a resposta é
  gravada e ninguém a recebe. Quando o processo termina, `runStep` só olha
  `getRunStep(...).status === 'aguardando'` e estaciona a run com `waitingStepId`, sem conferir
  se ainda existe pergunta aberta. O mesmo vale para a expiração por prazo e para a janela de
  1 s do poll (`POLL_MS`) se o processo morrer logo depois da resposta.
- **Cenário:** um passo pede permissão; o usuário desliga e religa o servidor MCP (ou troca porta
  ou token) em Configurações — `stopMcpServer` faz `closeAllConnections`. O Claude Code recebe
  erro, trata como negado e continua. A pergunta ainda aparece no Feed; o usuário responde.
  O passo termina e a run fica `aguardando` para sempre: nada a responder na tela, a faixa do time
  ou do workflow fica travada (`runsToStart`) e a agenda pula as vezes. Só cancelar resolve.
  Enquanto isso a tela mostra "aguardando" com o processo trabalhando.
- **Como testar:** e2e com harness. Novo comando no `fake-claude.mjs` (desiste da chamada e segue
  vivo por alguns segundos); responder no Feed antes de o processo sair; esperar a run sair de
  `aguardando`. Unit: extrair a decisão "estaciona ou segue" de `runStep` para função pura
  (status do passo + pergunta aberta do passo).

### WF-02 — Comando destrutivo escapa do guard em compostos comuns

- **Severidade:** alto · **Confiança:** CONFIRMADO (detector executado)
- **Onde:** `dangerousCommand.ts:1-22` (`SEPARATORS`, `WRAPPERS`), `:72-85` (`unwrap`),
  `:127-128` (`stash`), `:134-151` (`dangerousWords`).
- **Regra esperada:** o hook detecta `rm -r`, `git reset --hard`, `git clean`, `stash drop`…
  "compostos, `$()`, wrappers … e `sh -c` incluídos" e devolve `ask` (CLAUDE.md, "Comando
  destrutivo").
- **Evidência:** `dangerousCommand()` devolveu `null` para:
  - `for f in *; do rm -rf "$f"; done` e `while read f; do git clean -fd; done` (a palavra `do`
    vira o nome do comando);
  - `if [ -d x ]; then rm -rf x; fi`, `if true; then git reset --hard; fi` (`then`);
  - `! rm -rf x`;
  - `find . -name node_modules -exec rm -rf {} +` e `find . -delete`;
  - `timeout -s KILL 5 rm -rf x` (`WRAPPER_ARG` não pula o valor de `-s`);
  - `git stash -q drop` (só olha `args[0]`);
  - `echo "rm -rf ." | sh`, `bash <<< "git reset --hard"`, `X="rm -rf"; $X dir`.
- **Cenário:** workflow com permissão total. O agente limpa pastas com um `for … do rm -rf` ou um
  `if … then git reset --hard`, formas que ele escreve o tempo todo. O hook não devolve `ask`, o
  `--dangerously-skip-permissions` libera e o comando roda sem pergunta no Feed.
- **Como testar:** unit puro em `dangerousCommand.test.ts`, uma linha por forma acima. Correção
  provável: tratar `do`, `then`, `else`, `elif`, `!`, `{` como prefixos em `unwrap`, olhar `-exec`,
  `-execdir` e `-delete` do `find`, pular valor de opções do `timeout`, e procurar `drop`/`clear`
  no primeiro posicional do `stash`. Pipe para shell e variável não têm solução por análise de
  texto: documentar o limite.

### WF-03 — Passo publica pergunta própria pelo `feed` e contorna o modo iterativo

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `mcp/tools/feed.ts:99-131`, `mcp/stepPolicy.ts:6-10`, `workflowRunner.ts:1315-1337`.
- **Regra esperada:** "só com ele [`iterative`] o MCP registra `ask_user`"; o token de passo "não
  responde nem apaga".
- **Evidência:** `stepPolicy` só bloqueia `answer` e `delete`. Com token de passo,
  `feed publish kind=confirmar|texto` cria pergunta `aguardando` com `run_id` e `step_id` do passo,
  e `feed wait` espera a resposta. Membro não iterativo (e nó agente/instrução) pergunta ao usuário
  assim. Segundo efeito: se a run estaciona nesse passo (`waiting.kind = 'passo'`) com uma pergunta
  real do `ask_user`/`ask_permission` aberta, responder a pergunta publicada à mão passa no teste
  `state.waiting.step_id === item.step_id` e relança o passo com o prompt da pergunta errada; a
  pergunta real fica aberta e a resposta dela cai no caso do WF-01.
- **Cenário:** agente de um time "não iterativo" enche o Feed de perguntas; ou o usuário responde
  duas perguntas do mesmo passo e a segunda resposta some.
- **Como testar:** unit em `stepPolicy.test.ts` (recusar `publish` com `kind` de pergunta para
  passo, ou deixar só para iterativo); e2e com `LISTAR_TOOLS` + chamada de `feed publish`.

### WF-04 — Duas perguntas abertas do mesmo passo se atropelam

- **Severidade:** médio · **Confiança:** PLAUSÍVEL (depende de o Claude Code pedir permissões em
  paralelo)
- **Onde:** `workflowRunner.ts:746-762` (`waitForChild`, `busy` é `Set`), `:1544-1583`
  (`holdStepWaiting`/`releaseStepWaiting`).
- **Evidência:** `holdStepWaiting` e `releaseStepWaiting` não contam esperas. A primeira resposta
  devolve passo e run para `rodando` e tira o passo de `busy`, com a segunda pergunta ainda aberta.
  Se o processo morre aí, `runStep` vê o passo `rodando`, não estaciona, e a segunda pergunta fica
  aberta até a run acabar; a tela mostra "rodando" com pergunta pendente.
- **Cenário:** passo restrito dispara duas ferramentas fora da lista na mesma rodada.
- **Como testar:** e2e com um comando novo no fake que abre dois `ask_permission` juntos; conferir
  status do passo e da run depois da primeira resposta.

### WF-05 — "Sempre permitir" grava regra larga demais para alguns comandos

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `permissionPrompt.ts:19-28` (`permissionRule`), `workflowRunner.ts:1373-1387`.
- **Evidência:** sem sintaxe de shell, a regra é o primeiro comando (ou os dois primeiros se o
  segundo parecer subcomando). `python3 tool.py` vira `Bash(python3:*)`, `bash build.sh` vira
  `Bash(bash:*)`, `rm notas.txt` vira `Bash(rm:*)`, `cat x.md` vira `Bash(cat:*)`. A regra fica
  em `workflows.allowed_tools` e vale para todo passo restrito do workflow, para sempre.
- **Cenário:** o usuário aprova "sempre" um script inofensivo e o workflow restrito passa a rodar
  qualquer código por aquele interpretador sem perguntar. O hook do WF-02 ainda pega `rm -r` e git
  destrutivo dentro de `bash -c`, mas não o resto.
- **Como testar:** unit em `permissionPrompt.test.ts` com interpretadores (`python`, `node`,
  `bash`, `sh`, `npx`) e `rm`: esperar a regra do comando exato. UI: conferir se o cartão do Feed
  mostra a regra antes do clique em "Sempre permitir".

### WF-06 — Sub-execuções não têm limite de quantidade e param o relógio do passo

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `workflowRunner.ts:986-992` (`delegations: 0`), `delegationRules.ts:84-99`
  (`limitRefusal(..., false)`), `workflowRunner.ts:746-762` (relógio parado na espera), `:394`
  (teto `null` quando `run_budget_usd` é 0).
- **Regra esperada:** "o limite de delegações conta a árvore da execução raiz".
- **Evidência:** `run_workflow` de membro só confere profundidade, `busy` e teto. Não conta no
  `max_delegations_per_run`. O tempo esperando a sub-run não conta no tempo limite do passo. Em
  time sem teto de gasto, um membro pode chamar `run_workflow` em sequência sem fim.
- **Cenário:** agente entra em laço "roda o workflow de revisão de novo"; a run não estoura tempo,
  não estoura delegações e gasta até alguém cancelar.
- **Como testar:** unit em `delegationRules.test.ts` (decidir a regra: contar sub-run no limite ou
  ter limite próprio); e2e com `RODAR_WORKFLOW` repetido.

### WF-07 — Run retomada usa time, agentes e opções de hoje com o grafo de ontem

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `workflowRunner.ts:364-397` (`prepare`), `:1339-1347` (`continueRun`);
  `teamQueries.ts:429-437` (`deleteMember` não olha run ativa).
- **Evidência:** a run guarda `graph_snapshot` e `team_snapshot`, mas `prepare` valida o grafo
  guardado contra os membros e agentes atuais (`workflowGraphError`) e lê permissão, pasta, modelo,
  tempo e `allowed_tools` do workflow atual. `continueRun` chama `prepare` de novo a cada resposta.
  Membro só é recusado na exclusão se estiver no grafo atual do workflow.
- **Cenário:** run esperando resposta há dias. O usuário tira o membro do grafo e o apaga, ou troca
  o workflow de restrito para total. Ao responder a pergunta, a run falha com "O workflow tem erro
  e não roda", ou segue com permissão total que não tinha quando começou. Com run viva, o membro
  apagado continua em `ctx.members`; `publishFeed` com `member_id` dele viola a FK de
  `feed_items` e o pedido de permissão volta negado sem aparecer no Feed.
- **Como testar:** e2e: parar em Pergunta, mudar `permission_mode` e apagar membro pelo MCP,
  responder, conferir estado e argv em `calls.jsonl`. Unit: `deleteMember` com run ativa do time.

### WF-08 — Restauração de backup deixa `workflow-runs/` e os logs se misturam

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `stepLog.ts:6-7` (`flags: 'a'`), `workflowRunner.ts:1632-1641` (`prune` só apaga pasta
  de run que está no banco), `backup.ts`/`backupPlan.ts` (sem menção a `workflow-runs`).
- **Regra esperada:** "Nada disso entra no backup."
- **Evidência:** o banco restaurado volta com o contador de ids antigo (`AUTOINCREMENT`); as pastas
  `workflow-runs/<run>/` de depois do snapshot ficam no disco. Uma run nova reusa o id e o passo
  novo abre `<passo>.jsonl` em modo append.
- **Cenário:** depois de restaurar, o log de um passo novo mostra a saída de uma execução antiga
  de outro workflow antes da dele. Pastas de ids que não voltam a existir nunca são podadas.
- **Como testar:** unit em `backupPlan` (plano de restauração inclui mover ou apagar
  `workflow-runs`); e2e: rodar, restaurar snapshot anterior, rodar de novo e ler `workflowRun:log`.

### WF-09 — Token de passo alcança mais do que a regra diz

- **Severidade:** médio · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `mcp/stepPolicy.ts:4-29`, `mcp/tools/workflows.ts:166-176`, `mcp/tools/feed.ts:133-139`,
  `mcp/tools/integrations.ts:35-47`.
- **Regra esperada:** com token de passo o MCP "esconde as tools de escrita do catálogo e recusa
  as destrutivas".
- **Evidência:** a recusa cobre o que pede `confirm_token` e a lista fixa. Ficam liberados para
  qualquer passo: `workflow_runs list/get` de todas as execuções (saídas de outros times),
  `feed list/get` (inclui respostas do usuário), `integrations backup` e `jira_import`,
  `integrations gcal_sync enabled=false` (apaga os eventos da task no Google, sem confirmação) e
  `update_task` em qualquer task.
- **Cenário:** agente de um time lê a saída de execuções de outro projeto, ou desliga a agenda de
  uma task e os eventos somem do Google.
- **Como testar:** unit em `stepPolicy.test.ts` com a tabela tool × action esperada; o teste deve
  falhar para tool nova sem classificação, como `toolAccess.test.ts` faz no modo código.

### WF-10 — `task:update` e `task:create` trocam o time antes do resto e não desfazem

- **Severidade:** baixo · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `index.ts:1083-1089`, `:1097-1112`.
- **Evidência:** `assignTaskToTeam` grava o time, cria as runs e chama `pump` antes de
  `applyStatusChange` e `updateTask`. Se um deles lança (task bloqueada indo para `executando`,
  pasta protegida), o IPC devolve erro com o time já trocado e a run já rodando. No `create`, a
  task é criada antes do `assign`.
- **Cenário:** o usuário muda time e status no mesmo salvar, vê erro, e o time já está trabalhando.
- **Como testar:** e2e pelo MCP (`update_task` com `team` e um campo inválido) e pela tela.

### WF-11 — Sub-execução pausada avisa "pausou" e é cancelada em seguida

- **Severidade:** baixo · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `workflowRunner.ts:1166-1179` (`afterChange` publica para `pausada`), `:1023-1024` e
  `:1059` (fecha como `cancelada`).
- **Cenário:** sub-run chega ao limite do laço: o Feed recebe "X pausou" e a notificação do
  sistema, mas ao abrir a execução ela já está cancelada, sem os botões de retomar.
- **Como testar:** e2e com workflow de membro que tem laço de limite 1.

### WF-12 — Arquivos do passo ficam no disco se o app sai com o passo vivo

- **Severidade:** baixo · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `workflowRunner.ts:600-604` (limpeza no `finally`), `:1773-1782` (saída com SIGKILL).
- **Evidência:** `<run>/<passo>.mcp.json` (com o token), `.agents.json` e `.plugin` só são
  apagados quando o `spawnClaude` resolve. Na saída o processo do app termina antes. O token morre
  com a memória, então o risco é só lixo; a pasta some na poda, 7 dias depois de a run encerrar, e
  nunca se a run ficar `aguardando`.
- **Como testar:** e2e do SIGKILL já existente: listar a pasta da run depois de reabrir.

### WF-13 — Processo em segundo plano do passo sobrevive ao fim normal

- **Severidade:** baixo · **Confiança:** PLAUSÍVEL
- **Onde:** `workflowRunner.ts:451-457` (`killGroup` só no abort), `:472-500` (`finish`).
- **Evidência:** o grupo do processo só recebe sinal em cancelamento ou tempo limite. Se o passo
  termina bem e deixou um `npm run dev &`, ninguém o mata. `killOrphanSteps` só olha passos
  `rodando`/`aguardando`.
- **Como testar:** e2e com fake que deixa um `sleep` em background e sai; conferir o grupo.

### WF-14 — Acesso ao banco depois de fechado, na saída e na restauração

- **Severidade:** baixo · **Confiança:** PLAUSÍVEL
- **Onde:** `workflowRunner.ts:1017-1022` (lê `getRun` antes de conferir `stopping`), `:441-449` e
  `:477` (`handle(parser.end())` grava `claude_session_id`); `index.ts:1739-1741`, `:2017-2021`.
- **Evidência:** `shutdownWorkflowRunner` é síncrono e o `closeDatabase` vem logo depois; os
  `close` dos processos mortos chegam depois e ainda tocam no banco. Em `stdout.on('data')` a
  exceção não tem `try` e vira erro não tratado do processo principal.
- **Cenário:** fechar o app (ou restaurar backup) no segundo em que um passo inicia.
- **Como testar:** e2e: SIGTERM logo após `run_workflow`; procurar erro no stderr do app.

### WF-15 — Falha ao encerrar a run só vai para o console

- **Severidade:** baixo · **Confiança:** PLAUSÍVEL
- **Onde:** `workflowRunner.ts:1205-1250` (`advance`), `:1199-1203` (`close`), `:1359`, `:1617`,
  `:1706` (`.catch(console.error)`); `workflowQueries.ts:753-761`.
- **Evidência:** `updateRun` lança em transição fora de `RUN_TRANSITIONS`. Se isso acontece dentro
  de `advance` ou `close`, a entrada fica em `live`, `afterChange` e `pump` não rodam e o usuário
  não recebe aviso. Caminho concreto: run cancelada no banco por `cancelTaskRuns` e o motor
  falhando em seguida (`close(…, 'falhou')` sobre `cancelada`).
- **Como testar:** unit depois de extrair `advance` com dependências injetadas.

### WF-16 — Apagar tarefa cancela a run sem o caminho normal de encerramento

- **Severidade:** baixo · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `workflowRunner.ts:1680-1689` (`stopRuns`), `workflowQueries.ts:906-915`.
- **Evidência:** as runs `fila`/`pausada`/`aguardando` são canceladas direto no banco, sem
  `afterChange`: sem `cancelSubRuns` (hoje coberto porque a sub-run herda o `task_id`) e sem aviso.
  Na run `aguardando` com processo vivo, o `advance` posterior regrava `error` com `null` e apaga o
  motivo "A tarefa foi apagada.".
- **Como testar:** e2e: apagar a task com run em Pergunta e com `ask_user` vivo; conferir estado,
  erro e perguntas do Feed.

### WF-17 — Reenviar ao time não confere recebimento em andamento

- **Severidade:** baixo · **Confiança:** PLAUSÍVEL (a tela pode esconder o botão)
- **Onde:** `workflowService.ts:619-634`, `teamIntake.ts:326-332`.
- **Evidência:** `resendToTeam` cria outro recebimento mesmo com o anterior na fila ou rodando. O
  status da task passa a seguir dois recebimentos (`intakeTaskStatus` é por recebimento): vai para
  `proximas` quando o primeiro acaba e volta para `executando` quando o segundo começa.
- **Como testar:** unit em `teamIntake.test.ts`; e2e pelo IPC `team:resend` duas vezes.

### WF-18 — Pergunta publicada pelo MCP com `run_id` de run encerrada não apaga

- **Severidade:** baixo · **Confiança:** CONFIRMADO (leitura)
- **Onde:** `mcp/tools/feed.ts:101-130`, `feedQueries.ts:226-237`.
- **Evidência:** `publish` aceita `run_id` de qualquer run. `settleQuestions` só roda quando a run
  encerra; pergunta criada depois fica `aguardando` com `run_id`, e a guarda do `DELETE` a recusa.
  A tela manda "responda ou cancele a execução", que já acabou. Só respondendo ela sai.
- **Como testar:** unit em `feedQueries.test.ts` / `feed.test.ts`.

### WF-19 — Documentação diverge do código

- **Severidade:** baixo · **Confiança:** CONFIRMADO
- CLAUDE.md diz que o plugin de skills fica em `<run>/plugin`; o código usa
  `<run>/<passo>.plugin` (`workflowRunPlan.ts:121-122`).
- CLAUDE.md não diz que `team_snapshot` é só para exibição; a execução usa o time atual (WF-07).

## 3. Criticidade das sub-áreas

| Sub-área | Criticidade | Justificativa |
| --- | --- | --- |
| Guard de comando destrutivo e permissões de passo (`dangerousCommand`, `permissionPrompt`, `claudeArgs`, `stepPolicy`) | **Crítica** | Falha apaga código ou dados do usuário sem volta. Tem unit, mas o WF-02 mostra formas comuns fora dos casos testados. |
| Runner: espera de resposta, `--resume`, sub-run (`askFromStep`, `holdStepWaiting`, `deliverToParent`, `continueRun`) | **Crítica** | Três formas de `aguardando` separadas por estado em memória; erro vira run presa que trava a fila do time. Cobertura unit 0%; e2e cobre os caminhos felizes. |
| Fila, vagas e cancelamento (`pump`, `runsToStart`, `cancelRun`, `stopRuns`, `resumeLoop`) | **Alta** | A regra pura é testada; a ligação no runner não. Cancelar e pausar não têm e2e. |
| Abertura, saída e restauração (`closeInterruptedRuns`, órfãos, `shutdownWorkflowRunner`) | **Alta** | Roda em toda sessão; o e2e cobre SIGKILL e app fechado. Faltam restauração de backup (WF-08) e saída no meio do lançamento (WF-14). |
| Recebimento do time (`teamIntake`, `assignTaskToTeam`) | **Alta** | Move status de task do usuário. Regra pura bem testada; o caminho serviço → runner → status não. |
| Delegação e teto de gasto (`delegateToMember`, `runMemberWorkflow`, `delegationRules`) | **Alta** | Custa dinheiro. Regras puras testadas; sem e2e de delegação; sub-run sem limite (WF-06). |
| Feed (`feedQueries`, `feedService`, tool `feed`) | **Média** | Queries atômicas e testadas. O risco está na ligação com o runner (WF-01, WF-03). |
| Agenda (`workflowSchedule`, `checkSchedules`) | **Média** | Regra pura testada; perder uma vez é recuperável. `checkSchedules` sem teste. |
| CRUD de agentes, skills, times, workflows e exclusões | **Média** | Recusas por uso testadas nas queries. Lacuna: mudança com run ativa (WF-07). |
| Tela (`components/workflow`, `components/teams`, hooks) | **Média** | 0% de cobertura nos hooks e páginas; o estado vem do main por evento, então erro é de exibição. |

## 4. Lacunas de teste mais valiosas

Ordem sugerida. Os três primeiros fecham os achados altos.

1. **`dangerousCommand.test.ts`: tabela de formas de shell** (WF-02). Unit puro, barato. Uma
   linha por palavra-chave (`do`, `then`, `else`, `!`), `find -exec`/`-delete`, opção com valor de
   cada wrapper, `stash` com opção antes do subcomando. Incluir os casos que devem passar sem
   pergunta, para não trocar escape por falso positivo.
2. **E2E "chamada caiu, processo vivo"** (WF-01). Comando novo no `fake-claude.mjs`. Três casos:
   resposta antes de o processo sair, prazo vencido antes de o processo sair, resposta depois. Em
   todos a run tem de sair de `aguardando`.
3. **Runner testável sem Electron.** `workflowRunner.ts` tem 630 linhas a 0%. Extrair para módulo
   puro, com `db` e `spawn` injetados, as decisões: estacionar ou seguir no fim do passo
   (`runStep`), `cancelRun` por estado × `live` × `paused`, `afterChange` (o que dispara em cada
   estado), `deliverToParent`. Testar a tabela estado × evento, incluindo transição inválida
   (WF-15). É o que leva a parte crítica perto de 80% sem teste de enfeite.
4. **E2E de fila e cancelamento.** Três workflows fora de time e dois do mesmo time: conferir no
   máximo 2 `rodando`, uma por faixa, e que cancelar ou falhar libera a vaga (`DORMIR` segura o
   passo). Cancelar em cada estado: `fila`, `rodando`, `pausada`, `aguardando` com e sem processo.
5. **E2E de pausa de laço**: `resume` continuar, sair e encerrar; recusa com as vagas cheias;
   pausa que vira `falhou` ao reabrir o app.
6. **E2E de delegação e sub-run**: profundidade máxima, limite de delegações, teto de gasto,
   `run_workflow` repetido (WF-06), sub-run pausada (WF-11).
7. **E2E do recebimento do time**: cadeia com falha no meio, sair do time com run em curso,
   reenviar com fila aberta (WF-17), apagar a task com run ativa (WF-16). Conferir status e
   histórico da task.
8. **`stepPolicy.test.ts`: matriz tool × action para token de passo** (WF-03, WF-09), com falha
   para tool nova não classificada.
9. **`permissionPrompt.test.ts`: regra do "Sempre permitir"** para interpretadores e `rm` (WF-05).
10. **Mudança com run ativa** (WF-07): apagar membro, trocar permissão e pasta com run em
    `aguardando`; decidir a regra e travar em teste.
11. **Restauração de backup com `workflow-runs/`** (WF-08).
12. **Tela (playwright ou validação manual do usuário)**: execução `aguardando` lista a pergunta e
    responde; run presa mostra ação de cancelar; contador da sidebar soma pausadas e aguardando;
    Feed desliga "Sempre permitir" em comando destrutivo e mostra a regra nos outros.

Não vale o esforço agora: testes de `workflowIpc.ts` (repasse fino para o serviço) e de
`claudeStatus`/`chooseClaudeBinary` (dependem do binário real).
