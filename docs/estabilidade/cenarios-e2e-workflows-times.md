# Cenários e2e — Workflows, Times, Agentes e Skills

Base: branch `chore/estabilidade-analise`. Especificação: `CLAUDE.md` ("Workflows e Times", "Feed",
"MCP server"). Achados citados (`WF-xx`): `docs/estabilidade/analise/a-workflows-times.md`.

Este documento descreve cenários; nenhum foi executado. Os textos de erro e os nomes de campo vêm
da leitura do código. Onde o campo não foi conferido, o cenário diz "conferir".

Regra para quem implementar: o teste afirma a **regra de negócio**. Cenário marcado "Expõe WF-xx"
deve **falhar hoje**. Não afrouxe a asserção para passar; marque com `it.fails` (ou deixe vermelho)
até a correção entrar.

## 0. Convenções

### Já coberto (não repetir)

| Arquivo | Cobre |
| --- | --- |
| `e2e/pergunta.test.ts` | Pergunta de topo (confirmar + texto); sub-execução que para na Pergunta e devolve ao `run_workflow`; run de topo e sub-run `aguardando` com o app fechado (SIGTERM); sub-run que rodava ao fechar entregue à run pai na abertura |
| `e2e/pergunta-casos.test.ts` | `ask_user` com processo vivo e morto (`--resume`); `ask_user` só no `tools/list` do membro iterativo; `ask_permission` permitir/negar/sempre (regra em `workflows.allowed_tools` com `origin`, passo seguinte recebe); comando destrutivo pelo Feed sem "Sempre permitir" e hook no `--settings`; prazo vencido (confirmar → Não, texto → falha); SIGKILL com run `aguardando`; SIGKILL com passo rodando (run `falhou`, órfão morto) |
| `e2e/codeMode.test.ts` | Token de passo recebe 403 em `/mcp/code` |

### Blocos usados nos passos

- `mcp(tool, args)`, `classic('tools/call', …)` (para ler `isError` e o payload do erro sem
  exceção), `calls()`, `getRun`, `waitRun`, `question`, `answer`, `stop/start/restart`, `sql()`
  (só com o app parado), `at`, `edge`, `stepOf`, `isAlive` — todos de `e2e/harness.ts`.
- Pasta de dados do app no teste: `join(dir, 'user-data')`; logs e arquivos do passo em
  `user-data/workflow-runs/<run>/`. O teste lê com `fs` direto.
- **Grafo linear** `linear(prompt)`: `inicio → a (instrucao, prompt) → fim`.
- **Grafo de membro** `ofMember(id, prompt)`: `inicio → membro (membro, member_id) → fim`.
- **Grafo que falha** `failing()`: `inicio → a (instrucao 'x') → fim` com `result: 'falhou'` no Fim
  (a run termina `falhou` com "A execução terminou num Fim marcado como falha.").
- **Grafo de laço** `loop(n)`: `inicio → a (instrucao 'volta') → c (condicao regra contem 'ECO')`;
  `c -sim→ a` com `max_loops: n`; `c -nao→ fim`. O Claude falso responde `ECO: …`, então o laço
  sempre volta.
- Claude falso hoje: `RODAR_WORKFLOW <id> <input>`, `PERGUNTAR confirmar|texto <q>[ DESISTIR]`,
  `COMANDO_DESTRUTIVO`, `PERMISSAO`, `LISTAR_TOOLS`, `CODE_MODE`, `DORMIR` (60 s), senão
  `ECO: <prompt>`.
- Comandos **novos** citados nos passos estão na seção 6 (`CHAMAR`, `HOOK`, `FALHAR`, `CUSTO`,
  `PERMISSAO_CMD`, `PERMISSAO_DUPLA`, `ABANDONAR`, `FUNDO`; helpers `ipc`, `query`, `appLog`).

Viabilidade: **sim** = roda no harness atual; **precisa X** = depende do item X da seção 6.

---

## 1. Workflows (E2E-WF)

### 1.1 Grafo e gravação

#### E2E-WF-01 — Grafo com erro não grava nada, nem por cima de um workflow bom
- **Regra:** "`write_workflow` valida o grafo com `validateWorkflowGraph` antes de gravar e recusa
  com erro" (CLAUDE.md, MCP).
- **Passos:**
  1. `classic('tools/call', { name: 'write_workflow', arguments: { name: 'Ruim', graph } })` para
     cada grafo: sem Início; dois Inícios; ciclo `a → b → a` sem Condição; laço por Condição sem
     `max_loops`; Pergunta `confirmar` só com a saída `sim`; prompt com `{{no.fantasma.saida}}`; nó
     `membro` com `team_id` nulo; nó `agente` com `agent_id` inexistente; nó inalcançável.
  2. Gravar um workflow válido `W` (`linear('ok')`); depois `write_workflow { workflow_id: W, graph: <um dos inválidos> }`.
  3. `list_workflows {}` e `list_workflows { workflow_id: W }`.
- **Esperado:** cada chamada volta `isError` com código `validation`, texto "O grafo tem erro e
  não foi gravado: …" e `issues` com o `code` certo (`inicio_ausente`, `inicio_repetido`,
  `ciclo_sem_condicao`, `laco_sem_limite`, `pergunta_saida_solta`, `variavel_no_inexistente`,
  `membro_em_workflow_global`, `sem_agente`, `no_inalcancavel`). Nenhum workflow "Ruim" na lista.
  O grafo de `W` continua o `linear('ok')` e `run_workflow W` termina `ok`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-02 — Variáveis, Condição e Fim de falha de ponta a ponta
- **Regra:** `nextStep`, variáveis `{{entrada}}`, `{{anterior}}`, `{{no.<id>.saida}}`; Fim com
  `result: 'falhou'` fecha a run como `falhou` (`workflowEngine.ts`, `finish`).
- **Passos:**
  1. Grafo: `inicio → a (instrucao '{{entrada}}') → c (condicao regra contem 'BOM')`;
     `c -sim→ b (instrucao 'veio {{anterior}} e {{no.a.saida}}') → fim`; `c -nao→ fimRuim (fim, result 'falhou')`.
  2. `run_workflow { input: 'BOM dia' }` e `run_workflow { input: 'ruim' }`.
- **Esperado:** run 1 `ok`, `output` = `ECO: veio ECO: BOM dia e ECO: BOM dia`; `calls()` tem 2
  lançamentos para ela. Run 2 `falhou`, `error` = "A execução terminou num Fim marcado como
  falha.", 1 lançamento, passo `b` não existe em `steps`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-03 — Permissão total e pasta de trabalho só mudam com `confirm_token` da mesma operação
- **Regra:** "Passar a permissão total … mudar working_dir … exige confirm_token" (`write_workflow`,
  `confirmRisky`); token vale para a operação que o emitiu (`confirmStore.consume`).
- **Passos:**
  1. `write_workflow { name: 'T', graph: linear('x'), permission_mode: 'total', working_dir: <pasta temp> }` sem token.
  2. Repetir com o `confirm_token` devolvido, mas trocando `working_dir` para outra pasta.
  3. Repetir a chamada idêntica à 1 com um token novo.
  4. `write_workflow { workflow_id, description: 'só texto' }` sem token.
- **Esperado:** 1 → `needs_confirmation` com `preview.changes` citando "permissão total" e a
  pasta; nada gravado (`list_workflows` sem "T"). 2 → recusa do token, nada gravado. 3 → grava.
  4 → grava sem pedir token (nada arriscado mudou).
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-04 — Pasta protegida é recusada antes de pedir confirmação
- **Regra:** "Pasta protegida" (CLAUDE.md, Terminal embutido); "as tools MCP recusam antes … para
  não pedir `confirm_token` de uma gravação que falharia".
- **Passos:** `write_workflow` com `working_dir` = `/etc`, `/`, o `HOME` do teste exato,
  `<HOME>/.ssh`, `<HOME>/proj/../.config`, e um link simbólico criado no teste apontando para
  `/etc`. Repetir os mesmos valores em `manage_teams entity=team action=create fields.working_dir`.
- **Esperado:** todas voltam `validation` com o motivo da pasta e **sem** `confirm_token` no
  payload. Nenhum workflow/time criado. `working_dir = <HOME>/proj` (subpasta normal) passa para o
  pedido de confirmação.
- **Prioridade:** P0 · **Harness:** sim

### 1.2 Fila e vagas

#### E2E-WF-05 — No máximo 2 execuções rodando no app; a terceira espera e entra quando abre vaga
- **Regra:** `MAX_CONCURRENT_RUNS = 2`, `runsToStart` (CLAUDE.md, "Filas").
- **Passos:**
  1. Três workflows fora de time `A`, `B`, `C`, todos `linear('DORMIR')`.
  2. `run_workflow` nos três, nessa ordem.
  3. Esperar 2 entradas em `calls()`; `workflow_runs list status=['rodando']` e `status=['fila']`.
  4. `workflow_runs cancel` na run de `A`.
- **Esperado:** em 3: exatamente as runs de `A` e `B` `rodando`, a de `C` `fila`, e `calls()` sem
  entrada para a run de `C` depois de 2 s. Em 4: a de `A` vira `cancelada`, o pid dela morre
  (`isAlive` falso), e a de `C` passa a `rodando` com uma entrada nova em `calls()`. Nunca há 3
  `rodando` (sondar a lista em laço durante o teste).
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-06 — Um workflow fora de time roda uma execução por vez, por ordem de chegada
- **Regra:** "uma por workflow fora de time" (`lane` em `workflowRunPlan.ts`).
- **Passos:** workflow `A` = `linear('DORMIR')`; `run_workflow A` duas vezes (`r1`, `r2`); workflow
  `B` = `linear('eco')`; `run_workflow B`.
- **Esperado:** `r1` `rodando`, `r2` `fila` mesmo com uma vaga livre; a run de `B` termina `ok`
  enquanto `r2` espera. Cancelar `r1` → `r2` começa (`calls()` ganha a entrada dela).
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-07 — Um time roda uma execução por vez, mesmo com workflows diferentes
- **Regra:** "uma por time" (`runsToStart`).
- **Passos:** time `T` com um membro; workflows `T1` e `T2` do time (`ofMember(m, 'DORMIR')`) e
  um global `G` (`linear('DORMIR')`). `run_workflow T1`, `T2`, `G`.
- **Esperado:** `T1` e `G` `rodando`; `T2` `fila`. `workflow_runs list team_id=T status=['rodando']`
  tem 1 item. Cancelar `T1` → `T2` começa.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-08 — `aguardando` segura a faixa, não a vaga; a resposta retoma com as vagas cheias
- **Regra:** "Aguardando segura a vez do time/workflow … mas não ocupa vaga; a resposta retoma na
  hora, mesmo com as vagas cheias" (CLAUDE.md).
- **Passos:**
  1. `P` = `inicio → q (pergunta confirmar) -sim→ a (instrucao 'DORMIR') → fim; q -nao→ fim`.
  2. `run_workflow P` (`p1`); esperar `aguardando`. `run_workflow P` de novo (`p2`).
  3. `run_workflow` em dois globais `DORMIR` (`x`, `y`).
  4. Responder `sim` à pergunta de `p1`.
- **Esperado:** em 2: `p2` fica `fila` (a faixa de `P` está presa). Em 3: `x` e `y` `rodando`
  (a run aguardando não conta vaga). Em 4: `p1` vira `rodando` na hora, com 3 `rodando` no app, e
  `p2` segue `fila`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-09 — Falha antes de lançar libera vaga e faixa, sem processo
- **Regra:** `prepare` falha a execução antes de lançar (`runDirRefusal`, pasta inexistente);
  `close` → `pump`.
- **Passos:**
  1. Workflow `A` restrito com `working_dir` = pasta temp criada pelo teste (com token). Apagar a
     pasta com `rmSync`.
  2. `run_workflow A` duas vezes.
- **Esperado:** as duas runs terminam `falhou` com `error` "A pasta de trabalho não existe: <pasta>";
  `calls()` sem entrada para elas; nenhuma fica `fila`. Um item do Feed de origem `workflow` avisa
  a falha (conferir o título publicado por `afterChange`).
- **Prioridade:** P1 · **Harness:** sim

### 1.3 Cancelar

#### E2E-WF-10 — Cancelar em cada estado fecha a run, mata o processo e expira as perguntas
- **Regra:** "action=cancel cancela uma execução na fila, rodando, pausada ou aguardando (as
  perguntas dela no Feed expiram)"; `cancelRun`, `settleQuestions`.
- **Passos:** montar e cancelar por `workflow_runs cancel`:
  a) `fila` (segunda run do mesmo workflow `DORMIR`);
  b) `rodando` (`DORMIR`);
  c) `aguardando` no nó Pergunta (sem processo);
  d) `aguardando` com processo vivo (membro iterativo, `PERGUNTAR texto Qual?`);
  e) `pausada` (`loop(1)`, ver E2E-WF-12);
  f) run já `ok`.
- **Esperado:** a–e: status `cancelada`, `ended_at` preenchido. a) sem entrada em `calls()`.
  b) e d) o pid do passo morre e o passo fica `cancelada`. c) e d) o item do Feed vai para
  `ask_state = 'expirada'` com `expired_reason` "A execução foi cancelada." e `feed answer` nele
  é recusado. f) continua `ok`, sem erro. Depois de cada cancelamento, uma run nova do mesmo
  workflow começa (a faixa foi liberada).
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-11 — Cancelar a run pai cancela a sub-execução ativa e mata os dois processos
- **Regra:** "Run encerrada … cancela as sub-runs ativas dela (`cancelSubRuns`)".
- **Passos:** `Sub` = `linear('DORMIR')` na lista do membro; `Pai` = `ofMember(m, 'RODAR_WORKFLOW <Sub> x')`.
  `run_workflow Pai`; esperar 2 entradas em `calls()` (pai e sub); `workflow_runs cancel` no pai.
- **Esperado:** pai e sub `cancelada`; os dois pids mortos; `workflow_runs list status=['rodando','fila','aguardando']`
  vazio.
- **Prioridade:** P0 · **Harness:** sim

### 1.4 Pausa de laço

#### E2E-WF-12 — Laço no limite pausa; continuar dá mais voltas; sair segue pela saída do laço
- **Regra:** `pause` (`workflowEngine.ts`): "O laço chegou ao limite de N volta(s)."; `resume`
  `continuar`/`sair`/`encerrar` (`workflow_runs`).
- **Passos:**
  1. `L` = `loop(1)`. `run_workflow L`; `waitRun(id, 'pausada')`.
  2. `workflow_runs resume { resume: 'continuar', loops: 2 }`; `waitRun(id, 'pausada')` de novo.
  3. `workflow_runs resume { resume: 'sair' }`; `waitRun(id, 'ok')`.
- **Esperado:** 1 → `pause_reason` = "O laço chegou ao limite de 1 volta."; o passo `a` rodou 2
  vezes (`iteration` 0 e 1; 2 entradas em `calls()`); item no Feed de origem `workflow` avisando a
  pausa. 2 → mais 2 lançamentos de `a` (total 4) e pausa de novo. 3 → run `ok`, sem novo
  lançamento de `a`, `output` = saída da última volta.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-13 — Pausada segura a faixa; retomar com as vagas cheias é recusado; encerrar sempre pode
- **Regra:** `resumeRefusal`: "Já há 2 execuções rodando: retome quando uma terminar."; "encerrar
  sempre pode".
- **Passos:** run de `L` pausada; `run_workflow L` de novo (`l2`); dois globais `DORMIR` rodando;
  `resume continuar`; `resume encerrar`; em outra run sem pausa, `resume continuar`.
- **Esperado:** `l2` fica `fila`. `continuar` → erro com o texto acima e a run segue `pausada`.
  `encerrar` → `cancelada`, e `l2` segue na fila até abrir vaga (as duas vagas estão cheias);
  cancelar um `DORMIR` faz `l2` começar. Run não pausada → "A execução não está pausada.".
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-14 — Pausada não sobrevive ao reinício; a fila sobrevive
- **Regra:** "Ao abrir o app, execuções `rodando`/`pausada` viram `falhou` (o estado da pausa vive
  só na memória) … `before-quit` … as cancelam … a `fila` sobrevive".
- **Passos:**
  1. Run de `L` pausada (`p`) + segunda run de `L` na fila (`q`). `restart('SIGKILL')`.
  2. Repetir com `restart()` (SIGTERM).
- **Esperado:** 1 → `p` `falhou` com "O app fechou com a execução em andamento." (`APP_CLOSED`);
  o item de pausa do Feed não deixa pergunta aberta; `q` sai da fila sozinha depois da abertura e
  chega a `pausada`. 2 → `p` `cancelada`; `q` igual. `workflow_runs resume` em `p` → recusado.
- **Prioridade:** P0 · **Harness:** sim

### 1.5 Sub-execução

#### E2E-WF-15 — Sub-execução não passa pela fila nem ocupa vaga
- **Regra:** "Sub-execução (disparada por um passo) não passa pela fila" (`runsToStart` filtra
  `parent_step_id`).
- **Passos:** global `G` `DORMIR` rodando; `Pai` do time rodando com `RODAR_WORKFLOW <Sub> x`
  (`Sub` = `linear('DORMIR')`); depois `run_workflow` em outro global `H`.
- **Esperado:** com `G` e `Pai` `rodando` (2 vagas), a sub-run fica `rodando` (3 processos vivos em
  `calls()`), `origin = 'membro'`, `parent_step_id` = passo `membro` do pai. `H` fica `fila`
  (a sub-run não liberou nem ocupou vaga: são 2 de topo rodando).
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-16 — `run_workflow` do passo só roda workflow da lista do membro
- **Regra:** `subRunRefusal`: "O workflow N não está na sua lista. Seus workflows: …"; "Você não
  tem workflows na sua lista."; "Só um membro de time pode rodar um workflow.".
- **Passos:** membro `m1` com `workflow_ids: [S1]`; `m2` sem lista; nó `instrucao` sem membro.
  Em cada um: `CHAMAR run_workflow {"workflow_id": <S2>}`.
- **Esperado:** os três passos recebem `app_state` com o texto da regra; `workflow_runs list workflow_id=S2`
  vazio (nenhuma linha criada); a run pai termina `ok` (o passo recebeu o erro e seguiu).
- **Prioridade:** P0 · **Harness:** precisa `CHAMAR`. Hoje, com `RODAR_WORKFLOW`, o falso morre
  com exceção: dá para conferir só "nenhuma sub-run criada" e passo `falhou`.

#### E2E-WF-17 — Sub-execução que falha devolve estado, erro e custo ao passo pai
- **Regra:** `run_workflow` com token de passo: "devolve a saída final, o estado e o custo"; falha
  volta como `app_state` "O workflow terminou como falhou: …".
- **Passos:** `Sub` = `failing()` na lista do membro; pai com `CHAMAR run_workflow {"workflow_id": <Sub>, "input": "x"}`.
- **Esperado:** sub-run `falhou`; a saída do passo pai traz o erro com `status: 'falhou'` e
  `run_id` da sub; run pai `ok`; `cost_usd` do pai ≥ custo do passo + custo da sub (0,01 + 0,01).
- **Prioridade:** P1 · **Harness:** precisa `CHAMAR`

#### E2E-WF-18 — Sub-execuções repetidas contam no limite da execução raiz
- **Regra:** "o limite de delegações conta a árvore da execução raiz" (CLAUDE.md). Hoje
  `runMemberWorkflow` passa `delegations: 0` e `limitRefusal(..., false)`.
- **Passos:** time com `max_delegations_per_run: 1`; membro com `workflow_ids: [S]`
  (`S` = `linear('eco')`); passo com três `CHAMAR run_workflow {"workflow_id": <S>}` em sequência.
- **Esperado (regra):** a partir da segunda chamada, recusa "A execução chegou ao limite de
  delegações (1)." e só 1 sub-run criada.
- **Prioridade:** P1 · **Expõe WF-06** (hoje as 3 rodam) · **Harness:** precisa `CHAMAR`
  (várias por prompt). A regra exata (contar no mesmo limite ou limite próprio) é decisão do
  usuário: fixar antes de escrever a asserção.

#### E2E-WF-19 — Sub-execução que para no limite do laço não avisa "pausou"
- **Regra:** sub-run pausada é fechada como `cancelada` com "A sub-execução parou: O laço chegou
  ao limite de 1 volta." (`subRunPaused`); aviso de pausa é para run que o usuário pode retomar.
- **Passos:** `Sub` = `loop(1)` na lista do membro; pai com `RODAR_WORKFLOW <Sub> x`.
- **Esperado:** sub-run `cancelada` com o erro acima; `feed list origin=workflow` **sem** item de
  pausa ligado à sub-run (`run_id` dela); nenhuma notificação de "pausou".
- **Prioridade:** P2 · **Expõe WF-11** · **Harness:** sim

### 1.6 Token de passo e stepPolicy

#### E2E-WF-20 — Catálogo do token de passo: o que aparece e o que some
- **Regra:** "libera `my_team`/`delegate_to_member`, limita `run_workflow` aos workflows do membro,
  esconde as tools de escrita do catálogo" (CLAUDE.md, "Token do passo").
- **Passos:** `LISTAR_TOOLS` em: nó `membro` não iterativo, nó `membro` iterativo, nó `instrucao`
  de workflow global. Comparar com `listTools()` do token do usuário.
- **Esperado:** nos três: presentes `my_team`, `delegate_to_member`, `ask_permission`,
  `run_workflow`, `workflow_runs`, `list_workflows`, `workflow_guide`, `feed`; ausentes
  `manage_agents`, `manage_teams`, `write_workflow`. `ask_user` só no iterativo (já coberto).
  O esquema de `run_workflow` do passo não tem `confirm_token`. No token do usuário: ausentes
  `my_team`, `delegate_to_member`, `ask_user`, `ask_permission`.
- **Prioridade:** P0 · **Harness:** sim (o falso devolve só nomes; para o esquema, precisa
  `LISTAR_TOOLS` devolver o JSON inteiro)

#### E2E-WF-21 — O passo não apaga, não confirma e não entrega tarefa a time
- **Regra:** `stepRefusal` (`mcp/stepPolicy.ts`): `delete_tasks`, `delete_page`,
  `bulk_update_tasks`; `manage_structure delete|merge_tag`; `manage_notebooks delete`;
  `feed answer|delete`; `create_task`/`update_task` com `team`; qualquer `confirm_token`.
- **Passos:** criar pelo usuário uma task `K`, um projeto, uma página e uma pergunta no Feed.
  Num passo: `CHAMAR` cada tool/ação da lista, mais `workflow_runs cancel` de outra run e
  `update_task {"id": K, "team": "<time>"}`.
- **Esperado:** todas voltam `forbidden` (ou, no `workflow_runs`, "Um passo de workflow não
  cancela nem retoma execuções."). Depois: task, projeto e página existem; a pergunta segue
  `aguardando`; `K.team_id` nulo; a outra run segue no estado em que estava.
- **Prioridade:** P0 · **Harness:** precisa `CHAMAR`

#### E2E-WF-22 — O token do passo morre com o passo
- **Regra:** token "só em memória, gravado no `--mcp-config` do passo e revogado (arquivo apagado)
  quando ele termina".
- **Passos:** run `DORMIR`; ler o caminho do `--mcp-config` em `calls()[0].args`; ler o arquivo
  (URL e `Authorization`); chamar `tools/list` com esse token (funciona); cancelar a run; repetir a
  chamada; conferir o arquivo. Repetir com passo que termina `ok` (token guardado pelo falso) e
  depois de `restart()`.
- **Esperado:** com o passo vivo, `tools/list` responde. Depois do fim (cancelado ou `ok`): HTTP
  401 e o arquivo `<run>/<passo>.mcp.json` não existe. Depois do reinício: 401.
- **Prioridade:** P0 · **Harness:** sim para o caso cancelado; o caso `ok` precisa o falso gravar
  o token em `PAMIS_E2E_DIR` (ver `CHAMAR`/log de token na seção 6)

#### E2E-WF-23 — Um passo não lê execuções e respostas de outros times
- **Regra:** token de passo com alcance mínimo (CLAUDE.md, "Token do passo").
- **Passos:** time `A` roda um workflow com saída secreta (`linear('SEGREDO-A')`) e uma Pergunta
  respondida com "resposta-A". Passo de um membro do time `B`: `CHAMAR workflow_runs {"action":"get","run_id":<run de A>}`,
  `CHAMAR workflow_runs {"action":"list"}`, `CHAMAR feed {"action":"list"}`.
- **Esperado (regra):** o passo de `B` não recebe `SEGREDO-A` nem "resposta-A".
- **Prioridade:** P1 · **Expõe WF-09** · **Harness:** precisa `CHAMAR`. A regra de alcance é
  decisão do usuário; sem ela, registrar o comportamento atual como teste de caracterização.

#### E2E-WF-24 — Membro não iterativo não pergunta ao usuário pelo `feed`
- **Regra:** "só com ele [`iterative`] o MCP registra `ask_user`".
- **Passos:** membro não iterativo: `CHAMAR feed {"action":"publish","kind":"confirmar","title":"Posso?"}`.
- **Esperado (regra):** recusa; nenhum item `aguardando` com `step_id` do passo.
  `publish` informativo continua permitido.
- **Prioridade:** P1 · **Expõe WF-03** · **Harness:** precisa `CHAMAR`

### 1.7 Permissão de ferramenta

#### E2E-WF-25 — Argumentos de permissão do passo: restrito, total, regras somadas
- **Regra:** `buildClaudeArgs`: restrito = `--permission-mode default --allowedTools mcp__pamis …`
  com as regras do agente e as de `workflows.allowed_tools`; total =
  `--dangerously-skip-permissions`; todo passo leva `--permission-prompt-tool` e `--settings`.
- **Passos:**
  1. Agente com `allowed_tools: ['Read']`; workflow restrito com nó `agente` e
     `allowed_tools: ['Bash(npm test:*)']`. Rodar.
  2. Mesmo grafo, `permission_mode: 'total'` (com token e pasta própria). Rodar.
  3. `write_workflow` com `allowed_tools: ['-rm']`, depois com `['Read', 'Read']`.
- **Esperado:** 1 → argv tem `--allowedTools` seguido de `mcp__pamis`, `Read`,
  `Bash(npm test:*)`, e não tem `--dangerously-skip-permissions`. 2 → tem
  `--dangerously-skip-permissions`, não tem `--allowedTools`, e ainda tem
  `--permission-prompt-tool mcp__pamis__ask_permission` e `--settings` com o hook. Nos dois,
  `--strict-mcp-config` e o prompt fora do argv (`calls().prompt` vem do stdin). 3 → `validation`
  ("não pode começar com "-"", "Ferramenta permitida repetida.") e o workflow inalterado.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-26 — Processo morto com pedido de permissão aberto: a resposta relança o passo
- **Regra:** "Processo morto com o pedido aberto: o `--resume` usa `permissionReplyPrompt` e, se
  permitido, leva a regra só naquele relançamento (`resumeGrants`)".
- **Passos:** passo restrito pede permissão e o processo sai com o pedido aberto
  (`PERMISSAO DESISTIR`); run fica `aguardando`; responder `permitir`. Repetir respondendo `negar`.
- **Esperado:** `permitir` → novo lançamento do mesmo passo com `--resume <sessão do passo>`,
  `--allowedTools` contendo `Bash(npm test:*)` só nesse relançamento; `workflow.allowed_tools`
  segue `[]`; run `ok` com saída `RETOMADA: …`. `negar` → relançamento sem a regra, prompt dizendo
  que foi negado. Um passo seguinte do mesmo workflow não recebe a regra.
- **Prioridade:** P1 · **Harness:** precisa `PERMISSAO DESISTIR` (mesmo mecanismo do
  `PERGUNTAR … DESISTIR`)

#### E2E-WF-27 — Chamada caiu com o processo vivo: a run não fica presa em `aguardando`
- **Regra:** "Se o processo acabar com a pergunta aberta, o motor para em aguardando e a resposta
  relança o mesmo passo". Toda run `aguardando` tem uma pergunta aberta que a tira de lá.
- **Passos:** membro iterativo com `PERGUNTAR texto Qual? ABANDONAR 3` (aborta a chamada, segue
  vivo 3 s e termina com `ECO`). Três variantes:
  a) responder no Feed dentro dos 3 s;
  b) não responder; esperar o processo sair; responder depois;
  c) Pergunta com prazo vencido (`sql` em `expires_at`) antes de o processo sair.
- **Esperado:** em todas a run sai de `aguardando` (para `ok` ou `falhou`) em até `WAIT_MS`;
  nunca fica `aguardando` com `feed list state=aguardando` vazio para a run. Uma run nova do
  mesmo workflow começa depois (faixa livre).
- **Prioridade:** P0 · **Expõe WF-01** (a variante a) fica presa hoje) · **Harness:** precisa
  `ABANDONAR`

#### E2E-WF-28 — Duas permissões abertas no mesmo passo não se atropelam
- **Regra:** passo com pergunta aberta está `aguardando`; só volta a `rodando` quando não há mais
  pergunta aberta dele.
- **Passos:** `PERMISSAO_DUPLA` (dois `ask_permission` em paralelo, `tool_use_id` diferentes).
  Responder a primeira; ler run e passo; responder a segunda.
- **Esperado:** depois da primeira resposta, passo e run seguem `aguardando` e há 1 pergunta
  aberta. Depois da segunda, `rodando` → `ok`, com as duas decisões na saída.
- **Prioridade:** P1 · **Expõe WF-04** · **Harness:** precisa `PERMISSAO_DUPLA`

#### E2E-WF-29 — "Sempre permitir" grava a regra do comando, não a do interpretador
- **Regra:** `permissionRule` (`permissionPrompt.ts`); a regra vale para todo passo restrito do
  workflow, para sempre.
- **Passos:** `PERMISSAO_CMD` com `python3 tool.py`, `bash build.sh`, `rm notas.txt`,
  `npx cowsay oi`; ler `permission_rule` do item; responder `sempre`; ler `allowed_tools`.
- **Esperado (regra):** nenhuma regra gravada é `Bash(python3:*)`, `Bash(bash:*)`, `Bash(rm:*)`
  ou `Bash(npx:*)`; a regra cobre só o comando pedido. `origin` com `run_id` e `feed_item_id`.
- **Prioridade:** P1 · **Expõe WF-05** · **Harness:** precisa `PERMISSAO_CMD`

### 1.8 Guard de comando destrutivo

#### E2E-WF-30 — O hook real do passo pede permissão para o que apaga e deixa passar o resto
- **Regra:** "Comando destrutivo" (CLAUDE.md): hook `PreToolUse` do Bash devolve `ask`. O teste
  roda o comando do `--settings` como o Claude Code rodaria (bundle de `out/`, sob
  `ELECTRON_RUN_AS_NODE`), não o módulo isolado.
- **Passos:** passo com `HOOK <comando>` para cada linha:
  - destrutivos: `git push --force origin main`, `git push origin :feat`, `git push origin +main`,
    `git reset --hard HEAD~1`, `git clean -fd`, `git branch -D feat`, `git checkout -- .`,
    `git restore .`, `git stash drop`, `rm -rf build`, `sudo rm -r /tmp/x`,
    `env A=1 rm -rf x`, `rtk git reset --hard`, `git -C repo clean -f`, `sh -c "rm -rf x"`,
    `echo $(rm -rf x)`, `npm test && git reset --hard`;
  - inofensivos: `git status`, `git push origin feat`, `rm notas.txt`, `npm test`,
    `git stash`, `echo "git reset --hard"`.
- **Esperado:** destrutivos → saída do hook com decisão `ask`; inofensivos → sem `ask`. Entrada
  inválida (stdin vazio) → hook sai com erro (o `onFailure: "block"` recusa).
- **Prioridade:** P0 · **Harness:** precisa `HOOK`

#### E2E-WF-31 — Formas de shell comuns não escapam do guard
- **Regra:** a mesma; "compostos, `$()`, wrappers … e `sh -c` incluídos".
- **Passos:** `HOOK` para: `for f in *; do rm -rf "$f"; done`,
  `while read f; do git clean -fd; done`, `if [ -d x ]; then rm -rf x; fi`,
  `if true; then git reset --hard; fi`, `! rm -rf x`,
  `find . -name node_modules -exec rm -rf {} +`, `find . -delete`,
  `timeout -s KILL 5 rm -rf x`, `git stash -q drop`.
- **Esperado (regra):** `ask` em todas.
- **Prioridade:** P0 · **Expõe WF-02** (todas devolvem "sem ask" hoje) · **Harness:** precisa `HOOK`
- **Limite conhecido (não é asserção de `ask`):** `echo "rm -rf ." | sh`, `bash <<< "git reset --hard"`,
  `X="rm -rf"; $X dir`. Escrever como teste de caracterização, com o comportamento decidido pelo
  usuário (bloquear pipe para shell ou documentar).

#### E2E-WF-32 — Comando que escapa do detector não ganha "Sempre permitir" em workflow restrito
- **Regra:** comando destrutivo publica o item sem `permission_rule`: "pede toda vez".
- **Passos:** workflow restrito; `PERMISSAO_CMD if true; then git reset --hard; fi`; ler o item.
- **Esperado (regra):** `permission_rule` nulo e corpo citando que o comando apaga ou reescreve
  dados; responder `sempre` não grava nada em `allowed_tools`.
- **Prioridade:** P0 · **Expõe WF-02** (hoje `askPermission` não detecta e oferece regra) ·
  **Harness:** precisa `PERMISSAO_CMD`

#### E2E-WF-33 — Comando destrutivo em workflow com permissão total: negar volta `deny`
- **Regra:** "o `ask` de um hook vence … o bypass"; o pedido vai ao Feed mesmo em `total`.
- **Passos:** workflow `total` (com token, pasta própria); `COMANDO_DESTRUTIVO`; responder `negar`.
  Outra run: cancelar com o pedido aberto.
- **Esperado:** item `permissao` com `permission_rule` nulo; `negar` → saída do passo com
  `behavior: 'deny'`; cancelada → item `expirada` e processo morto.
- **Prioridade:** P1 · **Harness:** sim

### 1.9 Agenda

#### E2E-WF-34 — Ligar a agenda não dispara nada atrasado; vez perdida roda uma vez ao abrir
- **Regra:** "perdidos rodam uma vez ao abrir; ligar, retomar ou mudar zera atrasos"
  (`scheduleTick`, `scheduleRestarts`).
- **Passos:**
  1. `write_workflow { name: 'Ag', graph: linear('agenda'), schedule: { type: 'intervalo', minutes: 60 }, schedule_enabled: true }`.
     Esperar 3 s; `workflow_runs list workflow_id`.
  2. `stop()`; `sql("UPDATE workflows SET last_scheduled_at = '2020-01-01T00:00:00.000Z' WHERE name = 'Ag'")`; `start()`.
  3. `restart()` de novo, sem mexer no banco.
- **Esperado:** 1 → nenhuma run. 2 → exatamente 1 run com `origin = 'agenda'`, que termina `ok`
  (anos de atraso contam uma vez). 3 → nenhuma run nova; total continua 1.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-35 — Execução ativa pula a vez; run aguardando avisa uma vez
- **Regra:** "execução ativa ou grafo com erro pula a vez (pausada na faixa avisa uma vez por
  pausa)".
- **Passos:** workflow com Pergunta e agenda de intervalo; `run_workflow` → `aguardando`;
  `stop()`; `sql` pondo `last_scheduled_at` antigo; `start()`; depois repetir `stop/sql/start`.
- **Esperado:** nenhuma run nova nas duas aberturas; item do Feed com título
  `Workflow "<nome>" não rodou na agenda` e corpo "Vez pulada: a execução #N está aguardando sua
  resposta…". **Um** item no total para a mesma run parada.
- **Prioridade:** P2 · **Harness:** sim · **Atenção:** o controle "uma vez por pausa"
  (`pauseNotified`) vive só na memória; a segunda abertura pode publicar de novo. Não está na
  análise: se falhar, é achado novo.

#### E2E-WF-36 — Grafo com erro e relógio para trás na agenda
- **Regra:** "grafo com erro pula a vez"; "marca no futuro (relógio para trás) recomeça a contagem".
- **Passos:**
  a) workflow de time com nó `membro` e agenda; `stop()`;
     `sql("UPDATE workflows SET team_id = NULL, last_scheduled_at = '2020-01-01T00:00:00.000Z' WHERE …")`; `start()`.
  b) workflow global com agenda; `stop()`; `sql` com `last_scheduled_at = '2099-01-01T00:00:00.000Z'`; `start()`.
- **Esperado:** a) nenhuma run; item do Feed "Vez pulada: … nó Membro só existe em workflow de
  time." b) nenhuma run; `last_scheduled_at` regravado para perto de agora (ler por
  `list_workflows workflow_id`).
- **Prioridade:** P2 · **Harness:** sim

### 1.10 Pasta da execução

#### E2E-WF-37 — Pasta real da execução segue a ordem task → workflow → projeto → time → home
- **Regra:** `runWorkingDir`; gravada em `workflow_runs.working_dir` quando a execução começa.
- **Passos:** criar 4 pastas temp. Time com `working_dir` D4; projeto com D3; workflow do time com
  `project_id` e `working_dir` D2 (tokens de confirmação); task com `working_dir` D1. Rodar: com a
  task; sem a task; sem `working_dir` no workflow; sem projeto; sem pasta no time (restrito).
- **Esperado:** `getRun(id).working_dir` = D1, D2, D3, D4, `HOME` do teste, nessa ordem; o `cwd`
  do processo é o mesmo.
- **Prioridade:** P1 · **Harness:** sim para `working_dir` da run; o `cwd` do processo precisa o
  falso gravar `cwd` em `calls.jsonl`

#### E2E-WF-38 — Permissão total sem pasta não roda na pasta pessoal
- **Regra:** `runDirRefusal`: "o fallback home só com permissão `total` [é recusado] (restrito na
  home segue rodando)".
- **Passos:** workflow global `total` sem pasta (token); `run_workflow`. Mesmo grafo restrito.
- **Esperado:** total → `falhou` com "Sem pasta de trabalho, o workflow rodaria com permissão
  total na sua pasta pessoal (…)" e `calls()` sem entrada. Restrito → `ok`, `working_dir` = `HOME`.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-39 — Pasta protegida já gravada não roda, e o workflow continua editável
- **Regra:** "`assertWorkingDir(nova, atual)` só recusa valor novo: pasta protegida já gravada
  continua lida e salva sem mudança"; `prepare` recusa "pasta explícita protegida em qualquer
  permissão".
- **Passos:** `stop()`; `sql("UPDATE workflows SET working_dir = '/etc' WHERE …")`; `start()`;
  `run_workflow`; `write_workflow { workflow_id, description: 'x' }`;
  `write_workflow { workflow_id, working_dir: '/usr' }`.
- **Esperado:** run `falhou` com o motivo da pasta protegida, sem processo. Editar a descrição
  grava. Trocar para `/usr` é recusado (`validation`).
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-40 — Rodar a partir da task com permissão total em pasta diferente pede confirmação
- **Regra:** `run_workflow`: "se o workflow tem permissão total e a pasta da task não é a dele,
  exige confirm_token".
- **Passos:** workflow `total` com pasta D2; task com `working_dir` D1;
  `run_workflow { workflow_id, task_id }` sem token; com token; e com task sem pasta própria.
- **Esperado:** sem token → `needs_confirmation` com "permissão total na pasta D1"; nenhuma run
  criada. Com token → run com `working_dir` D1 e histórico da task com
  `Workflow "<nome>" disparado: execução #N`. Task sem pasta → roda direto em D2.
  `run_workflow` com `task_id` inexistente → "Task N não existe." e nenhuma run.
- **Prioridade:** P1 · **Harness:** sim

### 1.11 Recuperação

#### E2E-WF-41 — Sair do app (SIGTERM) cancela o que roda, mata o processo e preserva a fila
- **Regra:** "`before-quit` … as cancelam"; `shutdownWorkflowRunner`; "a fila fica para a próxima
  abertura".
- **Passos:** workflow `DORMIR` com 2 runs (`r1` rodando, `r2` fila); `stop()`; conferir pid;
  `start()`.
- **Esperado:** com o app parado, o pid de `r1` está morto. Depois de abrir: `r1` `cancelada`,
  `r2` sai da fila e chega a `rodando` (nova entrada em `calls()`), sem intervenção.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-WF-42 — Poda de 7 dias apaga execução encerrada e a pasta dela, e só isso
- **Regra:** `prune()` / `prunableRuns`: encerradas há mais de `RUN_RETENTION_DAYS`.
- **Passos:** três runs `ok` (`a`, `b`, `c`) e uma `aguardando` (`w`). `stop()`;
  `sql` pondo `ended_at = datetime('now','-8 days')` em `a`, `-6 days` em `b`, e
  a data de início de `w` em `-30 days` (conferir o nome da coluna); `start()`.
- **Esperado:** `getRun(a)` → `not_found` e a pasta `workflow-runs/<a>/` não existe. `b`, `c` e
  `w` continuam, com pasta. `w` ainda responde à pergunta e termina `ok`. Itens do Feed ligados a
  `a` continuam, com `run_id` nulo.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-WF-43 — Depois de um crash, a pasta da run não guarda o token do passo
- **Regra:** arquivos do passo (`.mcp.json`, `.agents.json`, `.plugin`) são do passo vivo.
- **Passos:** run `DORMIR`; `restart('SIGKILL')`; listar `workflow-runs/<run>/`.
- **Esperado (regra):** sem `*.mcp.json` nem `*.plugin`; só os `.jsonl`.
- **Prioridade:** P2 · **Expõe WF-12** · **Harness:** sim

#### E2E-WF-44 — Fechar o app no instante em que o passo inicia não gera erro não tratado
- **Regra:** saída limpa (`shutdownWorkflowRunner` antes de `closeDatabase`).
- **Passos:** `run_workflow` (`DORMIR`) e, sem esperar, `stop()`. Repetir 10 vezes. `start()`.
- **Esperado:** o processo do app sai com código 0 em menos de 10 s (sem o SIGKILL de segurança
  do harness); o log do app não tem "Uncaught", "database connection is not open" nem
  "falha ao encerrar a run"; ao reabrir, a run está `cancelada` ou `fila` (nunca `rodando`), e
  nenhum pid do falso está vivo.
- **Prioridade:** P2 · **Expõe WF-14** (plausível) · **Harness:** precisa `appLog` e o código de
  saída do app

#### E2E-WF-45 — Passo que deixa processo em segundo plano
- **Regra:** o que o passo lançou não sobrevive ao fim dele (mesmo grupo de processo).
- **Passos:** `FUNDO` (lança `sleep 300` destacado no mesmo grupo, grava o pid e termina `ok`).
- **Esperado (regra):** depois da run `ok`, o pid do `sleep` está morto.
- **Prioridade:** P2 · **Expõe WF-13** (plausível) · **Harness:** precisa `FUNDO`. A regra
  (matar ou deixar) é decisão do usuário.

#### E2E-WF-46 — Mudar o workflow com uma run aguardando resposta
- **Regra:** a run guarda `graph_snapshot`; a retomada não ganha poder que não tinha.
- **Passos:**
  a) run restrita parada em Pergunta; `write_workflow` para `permission_mode: 'total'` (token) e
     pasta; responder `sim`; ler o argv do passo seguinte.
  b) run de time parada em Pergunta, com nó `membro` depois; regravar o grafo sem o membro; apagar
     o membro (`manage_teams member delete` com token); responder.
- **Esperado (regra):** a) o passo seguinte roda sem `--dangerously-skip-permissions`. b) a run
  termina de forma definida: ou a exclusão do membro é recusada por haver run ativa, ou a run
  falha com erro que cita o membro. Nunca fica `aguardando` nem falha com "O workflow tem erro e
  não roda" sem pergunta aberta.
- **Prioridade:** P1 · **Expõe WF-07** · **Harness:** sim

#### E2E-WF-47 — Restaurar backup não mistura logs de execuções antigas
- **Regra:** "Nada disso [workflow-runs] entra no backup".
- **Passos:** backup; rodar 2 workflows (runs 1 e 2, com logs); restaurar o backup; rodar outro
  workflow (reusa o id 1); ler `workflow-runs/1/<passo>.jsonl`.
- **Esperado (regra):** o log do passo novo só tem a saída dele; `workflow-runs/2/` não existe.
- **Prioridade:** P2 · **Expõe WF-08** · **Harness:** precisa `ipc` (`backup:create`/`backup:restore`;
  conferir os nomes dos canais)

---

## 2. Times (E2E-TIME)

### 2.1 Organograma e membros

#### E2E-TIME-01 — Chefe, líder e ciclo no organograma
- **Regra:** `manage_teams` (descrição da tool); `checkReportsTo` (`shared/teamTree.ts`).
- **Passos:** time `T`; membro `L` (primeiro); `A` sem `reports_to_member_id`; `B` com
  `reports_to_member_id: A`; `update L { reports_to_member_id: B }`; time `U` com membro `X`;
  `update B { reports_to_member_id: X }`; `update B { reports_to_member_id: 99999 }`;
  `update A { reports_to_member_id: null }`.
- **Esperado:** `L.is_leader` verdadeiro; `A.reports_to_member_id = L`. `L → B` recusado
  ("Ligação recusada: fecharia um ciclo no organograma."). Chefe de outro time recusado ("O chefe
  precisa ser do mesmo time."). Inexistente: "Chefe não encontrado.". Depois do `null`, `A` vira
  líder do próprio ramo, com `B` abaixo; `manage_teams team get` mostra 2 líderes. Nenhuma recusa
  muda o organograma.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-TIME-02 — `make_leader` reorganiza o topo e muda quem pode delegar
- **Regra:** "make_leader põe o membro no topo com os líderes atuais abaixo".
- **Passos:** `L → A → B`; `make_leader B`; rodar `ofMember(B, 'LISTAR_TOOLS')` e
  `CHAMAR my_team {}` em `B` e em `L`.
- **Esperado:** `B` líder; `L` responde a `B`. `my_team` de `B`: `boss` nulo, `reports` com `L`,
  `can_delegate` verdadeiro. `my_team` de `L`: `boss` = `B`. O argv do passo de `B` não tem
  `--disallowedTools mcp__pamis__delegate_to_member`.
- **Prioridade:** P1 · **Harness:** precisa `CHAMAR` para `my_team`; o argv é conferível hoje

#### E2E-TIME-03 — Excluir membro: confirmação, uso em nó, líder com subordinados
- **Regra:** "membro usado em nó é recusado e apagar membro passa os subordinados ao chefe";
  `checkMemberRemoval`; `delete` sempre com `confirm_token`.
- **Passos:** `L → A → B`, `A → C`; workflow com nó `membro` de `B`.
  `member delete A` sem token; com token; `member delete B` (com token); `member delete L` (com token).
- **Esperado:** sem token → `needs_confirmation` com `preview.usage`, e `A` continua. Com token →
  `A` some; `B` e `C` passam a responder a `L`. `B` → "O membro está em uso nos workflows: <nome>."
  e `B` continua. `L` → "O líder tem subordinados: promova outro membro a líder antes de apagar.".
  O workflow com `B` ainda roda `ok`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-TIME-04 — Agentes de apoio: validação da lista
- **Regra:** `checkSupportAgents`: sem repetido, sem o principal, só agente visível ao time, no
  máximo `MAX_SUPPORT_AGENTS` (8).
- **Passos:** agentes `P` (principal), `S1`, `S2` globais e `O` com `team_id` de outro time.
  `member update` com `support_agents`: `[S1, S1]`; `[P]`; `[O]`; 9 agentes; `[S1, S2]`; `[]`.
- **Esperado:** "O agente já está na lista de apoio."; "O agente principal não entra como apoio.";
  "Agente de outro time não pode ser apoio."; a lista de 9 recusada no esquema. `[S1, S2]` grava
  nessa ordem com `when_to_use`. `[]` limpa. Recusa não altera a lista gravada.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-TIME-05 — Agentes de apoio viram subagentes do passo, com lista fechada
- **Regra:** `agentFlags`, `closedAgentList`, `deniedAgents` (`claudeArgs.ts`); ADR 0004.
- **Passos:** membro com principal `P` e apoios `S1` (local) e um agente do Claude Code `cc-x`
  (arquivo criado em `<HOME>/.claude/agents/cc-x.md`), mais um agente instalado fora da lista
  (`cc-fora.md`). Rodar `ofMember(m, 'eco')`. Rodar também um membro sem apoio.
- **Esperado:** argv do membro com apoio: `--agents` com JSON contendo `crafytask-agent-<P>` e
  `crafytask-agent-<S1>`; a entrada de `S1` tem `disallowedTools` =
  `['Agent', 'mcp__pamis__delegate_to_member', 'mcp__pamis__run_workflow', 'mcp__pamis__ask_user']`;
  `cc-x` não está no JSON; `--append-system-prompt` contém "Seus agentes de apoio";
  `--disallowedTools` contém `Agent(cc-fora)` e não contém `Agent(cc-x)`; o ambiente do processo
  tem `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1`. Membro sem apoio: sem `Agent(…)` e sem a
  variável.
- **Prioridade:** P1 · **Harness:** sim para o argv; a variável de ambiente precisa o falso
  gravar `env` em `calls.jsonl`

#### E2E-TIME-06 — Modo iterativo aparece só na identidade do membro iterativo
- **Regra:** "`memberIdentity` ganha `ITERATIVE_INSTRUCTION`".
- **Passos:** rodar membro iterativo e não iterativo; ler `--append-system-prompt`. Desligar
  `iterative` do membro e rodar de novo.
- **Esperado:** o texto de `ITERATIVE_INSTRUCTION` só no iterativo; depois de desligar, o passo
  novo não tem o texto nem `ask_user` no `LISTAR_TOOLS`.
- **Prioridade:** P2 · **Harness:** sim

### 2.2 Delegação

#### E2E-TIME-07 — Líder delega, o subordinado responde e a segunda delegação começa sessão nova com o resumo
- **Regra:** `delegate_to_member`: cada delegação começa uma sessão nova do membro, com o resumo do
  que ele já entregou na execução (`withMemberRecap`, `memberRecap.ts`); passo filho
  `node_type = 'delegacao'`.
- **Passos:** `L → A`; `ofMember(L, …)` com dois `CHAMAR delegate_to_member {"member":"<cargo de A>","instruction":"parte 1"}`
  e `"parte 2"`.
- **Esperado:** run `ok`. O passo `membro` tem 2 `children` com `node_type: 'delegacao'`,
  `member_id = A`, `status: 'ok'` e `instruction` (`parte 1`). `calls()`: 3
  lançamentos, nenhum com `--resume`; o terceiro recebe o bloco "O que você já entregou nesta
  execução" com `### Passo <id do primeiro filho>` e `ECO: parte 1`, e depois `parte 2`. `my_team` depois:
  `delegations.used = 2`. Custo da run = soma dos três.
- **Prioridade:** P0 · **Harness:** precisa `CHAMAR`

#### E2E-TIME-08 — Recusas de delegação ficam registradas e não lançam processo
- **Regra:** `delegationRefusal`/`limitRefusal`; `recordRefusedDelegation` (passo `recusada`).
- **Passos:** `L → A → B`, `C` em outro ramo; time com `max_delegations_per_run: 1` e
  `max_delegation_depth: 1`.
  a) `L` delega a `C` (não subordinado) e a `B` (subordinado indireto);
  b) `L` delega a `A` duas vezes;
  c) `A`, rodando por delegação, tenta delegar a `B`;
  d) nó `membro` com `can_delegate: false` tenta delegar.
- **Esperado:** a) "… não é subordinado direto seu. Você pode delegar a: A (membro N)."
  b) segunda: "A execução chegou ao limite de delegações (1)." c) o argv do passo de `A` tem
  `--disallowedTools mcp__pamis__delegate_to_member` e a chamada volta "O time permite no máximo
  1 saltos de delegação." ou "Este passo roda sem delegação." d) "Este passo roda sem delegação.".
  Cada recusa cria um filho `status: 'recusada'` com o motivo em `error`, e `calls()` não ganha
  lançamento. A run pai termina `ok`.
- **Prioridade:** P0 · **Harness:** precisa `CHAMAR` (o argv de c) e d) é conferível hoje)

#### E2E-TIME-09 — Teto de gasto da execução
- **Regra:** `run_budget_usd`; `--max-budget-usd` = o que resta; "O teto de gasto da execução
  acabou."; aviso de 80% (`warnBudget`).
- **Passos:** time com `run_budget_usd: 0.5`. `L` com `CUSTO 0.45` e depois
  `CHAMAR delegate_to_member …` (subordinado com `CUSTO 0.1`), e uma terceira delegação.
- **Esperado:** argv do passo de `L`: `--max-budget-usd 0.5`; o do subordinado: valor ≤ 0.05
  (o que resta). Depois de estourar: delegação recusada com "O teto de gasto da execução acabou."
  Item do Feed "<workflow> passou de 80% do teto de gasto", uma vez. `cost_usd` da run = soma.
- **Prioridade:** P1 · **Harness:** `--max-budget-usd` do primeiro passo é conferível hoje; o
  resto precisa `CUSTO` e `CHAMAR`. Atenção: o falso reporta o custo só no `result` final, então o
  custo do passo de `L` só entra depois que ele acaba; para o teto valer no meio, o custo do filho
  tem de bastar (`CUSTO 0.6` no subordinado).

#### E2E-TIME-10 — Cancelar a run com delegação em curso
- **Regra:** `tree.signal` aborta os filhos; "Delegação cancelada.".
- **Passos:** `L` delega a `A`, cujo prompt é `DORMIR`; com os 2 processos vivos, `workflow_runs cancel`.
- **Esperado:** run `cancelada`; passo filho `cancelada` com `error` "Delegação cancelada.";
  os dois pids mortos; nenhuma pergunta aberta.
- **Prioridade:** P1 · **Harness:** precisa `CHAMAR`

### 2.3 Recebimento de tarefa

#### E2E-TIME-11 — Entregar a tarefa ao time põe os workflows de entrada na fila, em cadeia
- **Regra:** `assignTeam`; "em cadeia (`{{entrada}}` = saída da anterior)"; `intakeTaskStatus`.
- **Passos:** time `T`; workflows do time `E1` = `linear('um {{entrada}}')` e
  `E2` = `linear('dois {{entrada}}')`;
  `manage_teams { entity: 'entry', action: 'set', team_id, entries: [{ workflow_id: E1, mode: 'cadeia' }, { workflow_id: E2, mode: 'cadeia' }] }`.
  Task `K` em `inbox`; `update_task { id: K, team: '<nome de T>' }`.
- **Esperado:** 2 runs com `task_id = K`, uma por vez. `E2` recebe a saída de `E1`: `output`
  final contém `ECO: dois ECO: um …`. Histórico de `K` (`task_history read`): "Recebida pelo time
  T: 2 workflows na fila." e uma linha por run encerrada ("Time T, workflow "E1" … US$ 0.01 …").
  Status de `K`: `executando` enquanto roda, `proximas` no fim. `get_task K` → `team` preenchido.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-12 — Cadeia interrompida: a falha cancela o resto da cadeia e a tarefa pede atenção
- **Regra:** `chainBroken` + `CHAIN_BROKEN`; `intakeTaskStatus` → `aguardando` quando há falha.
- **Passos:** entrada: `F` (`failing()`, cadeia), `E2` (cadeia), `I` (`linear('isolado')`, isolado).
  Entregar a task.
- **Esperado:** `F` `falhou`; `E2` `cancelada` com `error` "Cadeia interrompida: uma execução
  anterior da cadeia não terminou bem."; `I` roda e termina `ok`; `calls()` sem lançamento de `E2`.
  Task termina em `aguardando`. Histórico com o fim de cada run.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-13 — Tarefa bloqueada é recusada pelo time
- **Regra:** `teamAssignmentRefusal` → `BLOCKED_FOR_TEAM`.
- **Passos:** `K` depende de `D` aberta (`task_dependencies`); `update_task { id: K, team: T }`.
  Concluir `D`; repetir.
- **Esperado:** 1ª → erro "Tarefa bloqueada por dependências não concluídas: foi recusada e não
  entrou na fila do time."; `K.team_id` nulo; nenhuma run; sem linha "Recebida" no histórico.
  2ª → recebida normalmente.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-14 — Trocar de time cancela a fila do antigo; a execução em curso termina
- **Regra:** "Tirar a tarefa do time cancela a fila do time antigo (a execução em curso termina)".
- **Passos:** time `A` com entrada `[A1 (DORMIR, isolado), A2 (isolado)]`; time `B` com `[B1]`.
  Entregar `K` a `A`; com `A1` `rodando` e `A2` `fila`, `update_task { id: K, team: B }`.
  Depois `update_task { id: K, team: null }` com `B1` na fila (segurar a faixa de `B` com outra run).
- **Esperado:** `A2` `cancelada` (motivo "A tarefa saiu do time." — `LEFT_TEAM`); `A1` segue
  `rodando` (pid vivo) até ser cancelada pelo teste; `B1` entra na fila de `B`. Histórico: "Saiu
  do time A: 1 execução da fila cancelada." e "Recebida pelo time B: 1 workflow na fila.". Com
  `null`: `B1` cancelada, `team` nulo, "Saiu do time B: …". O fim tardio de `A1` não move mais o
  status de `K`.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-15 — Mesmo time não dispara de novo; time sem entrada só registra
- **Regra:** "Gravar o mesmo time não faz nada"; `receivedSummary` sem entrada.
- **Passos:** `K` já no time `T` com as runs encerradas; `update_task { id: K, team: T }`.
  Outra task em time `V` sem entrada, e em time com entrada `enabled: false`.
- **Esperado:** nenhuma run nova nem linha nova no histórico. Time sem entrada: `team_id`
  gravado, histórico "Recebida pelo time V: o time não tem workflow de entrada.", status da task
  inalterado.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-TIME-16 — Recebimento atravessa um crash
- **Regra:** `closeInterruptedRuns` "segue o recebimento (status da tarefa, cadeia interrompida,
  histórico) e a `fila` sobrevive".
- **Passos:** entrada `[C1 (DORMIR, cadeia), C2 (cadeia), I (isolado)]`; entregar `K`; com `C1`
  rodando, `restart('SIGKILL')`.
- **Esperado:** `C1` `falhou` ("O app fechou com a execução em andamento."); `C2` `cancelada`
  (`CHAIN_BROKEN`); `I` sai da fila e termina `ok` depois da abertura; `K` em `aguardando`;
  histórico com a falha de `C1`; pid de `C1` morto.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-17 — Apagar a tarefa cancela as execuções dela e guarda o histórico das encerradas
- **Regra:** "Apagar tarefa … passa antes por `cancelRunsOfTasks`, com as subtarefas … as
  encerradas ficam no histórico sem tarefa (`ON DELETE SET NULL`)"; o preview do `delete_tasks`
  diz quantas serão canceladas.
- **Passos:** `K` com subtarefa `S`. Runs: `r_ok` (encerrada, de `K`), `r_run` (`DORMIR`, de `K`),
  `r_fila` (de `K`), `r_q` (Pergunta `aguardando`, de `S`), `r_vivo` (`ask_user` com processo
  vivo, de `K`). `delete_tasks { ids: [K] }` sem token; com token.
- **Esperado:** preview com `workflow_runs` listando as 4 ativas. Depois: as 4 `cancelada` com
  `error` "A tarefa foi apagada."; pids de `r_run` e `r_vivo` mortos; as perguntas de `r_q` e
  `r_vivo` `expirada`; `r_ok` continua `ok` com `task_id` nulo; faixas liberadas (run nova começa).
- **Prioridade:** P0 · **Expõe WF-16** no ponto: `r_vivo` deve manter `error` "A tarefa foi
  apagada." (hoje o `advance` posterior regrava `null`) · **Harness:** sim

#### E2E-TIME-18 — Erro no mesmo salvar não deixa o time trocado
- **Regra:** uma chamada que volta erro não deixa efeito pela metade.
- **Passos:** pelo IPC `task:update` com `team_id` novo e um campo que falha (ex.: `working_dir`
  `/etc`, ou `status: 'executando'` numa task bloqueada… — escolher um que falhe depois do
  `assign`). Repetir por `update_task` do MCP.
- **Esperado (regra):** erro; `team_id` inalterado; nenhuma run criada; histórico sem "Recebida".
- **Prioridade:** P2 · **Expõe WF-10** (caminho do IPC) · **Harness:** precisa `ipc`; o caminho
  MCP roda hoje e deve passar (a tool valida antes)

#### E2E-TIME-19 — Reenviar ao time e cancelar a fila do time
- **Regra:** `resendToTeam`, `cancelTeamQueue` → `followQueueCancel` (status da tarefa segue).
- **Passos:** `K` no time com entrada `[DORMIR, eco]`; com a 1ª rodando: `team:resend` (`K`);
  depois `team:cancelQueue` (`T`, `K`).
- **Esperado (regra):** reenviar com recebimento em andamento é recusado, ou não cria um segundo
  recebimento concorrente. Cancelar a fila: runs `fila` de `K` viram `cancelada` ("Fila
  cancelada."), a que roda termina, e a task não volta a `executando` depois.
- **Prioridade:** P2 · **Expõe WF-17** (plausível) · **Harness:** precisa `ipc`

### 2.4 Configuração e exclusão do time

#### E2E-TIME-20 — Permissão total e pasta do time pedem confirmação; limites são validados
- **Regra:** `manage_teams`: "Passar a permission_mode total ou mudar working_dir exige
  confirm_token"; `CREATE_TEAM` (profundidade 1–5, delegações 1–50, teto 0,5–100).
- **Passos:** `team update { permission_mode: 'total' }` sem token, depois com; workflow do time
  sem `permission_mode` próprio: rodar antes e depois. `team update` com
  `max_delegation_depth: 0`, `6`, `run_budget_usd: 0.1`.
- **Esperado:** sem token → `needs_confirmation`, time inalterado, e o argv do workflow segue
  restrito. Com token → o workflow herda: argv com `--dangerously-skip-permissions` (com pasta
  definida; sem pasta, falha como em E2E-WF-38). Limites fora da faixa → `validation`.
- **Prioridade:** P0 · **Harness:** sim

#### E2E-TIME-21 — Excluir time: recusado com tarefa, workflow ou execução ativa
- **Regra:** "time com tarefas, workflows ou execução ativa é recusado".
- **Passos:** time com 1 task atrelada → `team delete` (com token). Tirar a task; time com 1
  workflow → delete. Apagar o vínculo; time com run `aguardando` → delete. Time limpo → delete.
- **Esperado:** "O time tem 1 tarefa(s) atrelada(s)."; "O time é usado pelos workflows: <nome>.";
  "O time tem execução na fila, rodando ou parada."; no fim `deleted`, e `list_workflows` sem o
  time nem os membros. Em toda recusa, time, membros e entrada intactos.
- **Prioridade:** P1 · **Harness:** sim, exceto "apagar o vínculo do workflow": não há exclusão de
  workflow pelo MCP (ver seção 6, `ipc`); dá para contornar com `write_workflow { team_id: null }`
  num grafo sem nó `membro`.

#### E2E-TIME-22 — Excluir workflow com execução ativa
- **Regra:** "Workflow com execução ativa é recusado (apagar leva as execuções e os logs)".
- **Passos:** workflow com run `fila`, depois `rodando`, `pausada`, `aguardando`: `workflow:delete`
  em cada. Depois com todas encerradas.
- **Esperado:** "O workflow tem execução na fila, rodando ou parada." nas quatro; o workflow e a
  run seguem. Encerradas: apaga, `workflow_runs list workflow_id` vazio e as pastas
  `workflow-runs/<run>/` somem.
- **Prioridade:** P1 · **Harness:** precisa `ipc` (`workflow:delete` não existe no MCP)

---

## 3. Agentes (E2E-AG)

#### E2E-AG-01 — Agente local chega ao passo e a edição vale no passo seguinte
- **Regra:** `agentFlags`: `--agents` com `crafytask-agent-<id>` (`prompt` = instruções) e
  `--agent`; `resolveModel` (nó > agente > workflow > time).
- **Passos:** agente `G` (`instructions: 'v1'`, `model: 'm-agente'`); workflow com
  `default_model: 'm-wf'` e dois nós `agente` de `G`, o segundo com `model: 'm-no'`, separados por
  uma Pergunta. Rodar; na Pergunta, `manage_agents update` com `instructions: 'v2'`; responder.
- **Esperado:** 1º passo: `--agent crafytask-agent-<G>`, JSON de `--agents` com `prompt: 'v1'`,
  `--model m-agente`. 2º passo: `prompt: 'v2'`, `--model m-no`. `list_workflows` não devolve
  `instructions`; `manage_agents get` devolve.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-AG-02 — Excluir agente em uso é recusado, e o preview mostra onde
- **Regra:** "agente usado por membro ou nó … são recusados"; `delete` sempre com `confirm_token`;
  preview com `usage` e `support=true`.
- **Passos:** agente `N` em nó de workflow; `M` principal de membro; `S` apoio de membro; `L` livre.
  `manage_agents delete` em cada: sem token; com token; com o token emitido para outro id.
- **Esperado:** sem token → `needs_confirmation` com `preview.usage` (para `S`, `support: true`).
  Com token: `N` → "O agente está em uso nos workflows: …"; `M` e `S` → "O agente está em uso
  pelos membros: …"; `L` → apagado. Token de outro id → recusado, nada apagado. Workflows e
  membros seguem rodando com os agentes recusados.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-AG-03 — Agente de um time não entra em workflow de outro time nem em workflow global
- **Regra:** `visibleAgentIds`; issue `sem_agente`.
- **Passos:** agente `A` com `team_id: T1`. `write_workflow` com nó `agente` de `A`: em workflow
  de `T1`, de `T2`, e global. Depois mover um workflow válido de `T1` para `T2`
  (`write_workflow { workflow_id, team_id: T2 }`).
- **Esperado:** `T1` grava. `T2` e global → `validation` com `sem_agente`. A mudança de time é
  recusada pelo mesmo motivo e o workflow continua em `T1`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-AG-04 — Agente do Claude Code: referência, só leitura e sumiço do arquivo
- **Regra:** "O Claude Code roda sem o agente quando não o acha (código 0), então
  `claudeAgentRefusal` falha o passo antes".
- **Passos:**
  1. Escrever `<HOME>/.claude/agents/revisor.md` (frontmatter `name`, `description`).
  2. `list_workflows` → `claude_code.agents`. `manage_agents create { kind: 'agent', claude_name: 'revisor' }` duas vezes; `claude_name: 'nao-existe'`.
  3. `manage_agents update` no agente criado.
  4. Membro com esse agente; rodar `ofMember`. Apagar o arquivo; rodar de novo.
- **Esperado:** 2 → aparece com `agent_id` nulo e depois preenchido; as duas criações devolvem o
  mesmo id; inexistente → "Agente nao-existe não encontrado no Claude Code…". 3 → "… vem do
  Claude Code e é só leitura aqui…". 4 → 1ª run: argv com `--agent revisor` e sem definição dele
  em `--agents`. 2ª run: `falhou` com o motivo do agente ausente e **sem** lançamento em `calls()`.
- **Prioridade:** P1 · **Harness:** sim (o `HOME` do teste é gravável)

#### E2E-AG-05 — Agente de projeto fora da pasta da execução
- **Regra:** `claudeAgentRefusal`: agente "de um projeto fora da pasta da execução" falha o passo;
  issue `agente_de_projeto`.
- **Passos:** projeto ativo com `working_dir` P e `P/.claude/agents/local.md`; referência por
  `claude_name`; workflow com pasta P → rodar; workflow com outra pasta → gravar e rodar.
- **Esperado:** na pasta P: `ok`. Em outra pasta: aviso/erro `agente_de_projeto` no
  `write_workflow` (conferir o nível) e a run `falhou` antes de lançar.
- **Prioridade:** P2 · **Harness:** sim

---

## 4. Skills (E2E-SK)

#### E2E-SK-01 — Plugin de skills do passo: existe enquanto o passo vive e some depois
- **Regra:** `writeSkillPlugin`, `skillPluginFiles`, `skillPluginDir`
  (`<runs>/<run>/<passo>.plugin`); limpeza no fim do passo.
- **Passos:** skill local `Revisão de Código` (`description`, `body: 'corpo v1'`); agente com
  `skill_ids: [skill]`; workflow com nó `agente` e prompt `DORMIR`. Rodar; com o passo vivo, ler
  o caminho de `--plugin-dir` no argv e os arquivos; cancelar; listar de novo.
- **Esperado:** `--plugin-dir` = `…/workflow-runs/<run>/<passo>.plugin`. Dentro:
  `.claude-plugin/plugin.json` com `name: 'crafytask'`; `skills/revisao-de-codigo/SKILL.md` com
  frontmatter `name: revisao-de-codigo`, `description` e o corpo `corpo v1`. Depois do fim do
  passo, a pasta `.plugin` não existe.
- **Prioridade:** P1 · **Expõe WF-19** só na documentação (CLAUDE.md diz `<run>/plugin`) ·
  **Harness:** sim

#### E2E-SK-02 — Quais skills entram no plugin
- **Regra:** `stepSkills` (agente + extras do nó, só as que o time enxerga), `withSupportSkills`,
  só `source = 'local'`; slug repetido ganha o id.
- **Passos:** skills: `G` global, `T1s` do time `T1`, `T2s` do time `T2`, `Dup` com o mesmo nome
  de `G`, e uma referência do Claude Code `cc-skill` (arquivo em `<HOME>/.claude/skills/`).
  Membro de `T1` com agente (`skill_ids: [G, T2s, cc-skill]`), apoio com `skill_ids: [T1s]`, nó
  com `skill_ids: [Dup]`. Rodar com `DORMIR` e listar o plugin. Rodar um nó sem nenhuma skill.
- **Esperado:** pastas em `skills/`: a de `G`, a de `T1s`, a de `Dup` com sufixo `-<id>`. Fora:
  `T2s` (outro time) e `cc-skill` (não é local). Nó sem skill: argv sem `--plugin-dir` e nenhuma
  pasta `.plugin`.
- **Prioridade:** P1 · **Harness:** sim

#### E2E-SK-03 — Editar a skill entre dois passos da mesma execução
- **Regra:** uma pasta de plugin por passo, escrita no lançamento.
- **Passos:** workflow `agente(DORMIR curto) → pergunta → agente(DORMIR)`; na Pergunta,
  `manage_agents update { kind: 'skill', fields: { body: 'corpo v2' } }`; responder; ler o plugin
  do 2º passo.
- **Esperado:** `SKILL.md` do 2º passo com `corpo v2`; o `--plugin-dir` do 2º passo é outro
  caminho (id de passo diferente).
- **Prioridade:** P2 · **Harness:** sim (com `DORMIR <s>` fica mais rápido)

#### E2E-SK-04 — Excluir skill em uso; skill do Claude Code é referência única
- **Regra:** "skill em uso são recusados"; `manage_agents` reaproveita a referência de skill do
  Claude Code.
- **Passos:** skill usada em `skill_ids` de um nó; skill ligada só a um agente; skill livre.
  `delete` com token em cada. `create { kind: 'skill', claude_name: 'cc-skill' }` duas vezes;
  `update` nela.
- **Esperado:** usada em nó → "A skill está em uso nos workflows: …". Ligada a agente → recusada
  ou o vínculo some junto (conferir a regra em `deleteSkill`; a asserção é: nenhum agente fica com
  `skill_ids` apontando para skill inexistente, e o passo seguinte desse agente roda `ok`). Livre
  → apagada. As duas criações da referência devolvem o mesmo id; `update` → "só leitura".
- **Prioridade:** P2 · **Harness:** sim

---

## 5. Achado → cenário

| Achado | Severidade | Cenário e2e | Falha hoje? |
| --- | --- | --- | --- |
| WF-01 run presa em `aguardando` | alto | E2E-WF-27 | sim (variante a) |
| WF-02 destrutivo escapa do guard | alto | E2E-WF-31, E2E-WF-32 | sim |
| WF-03 passo pergunta pelo `feed` | médio | E2E-WF-24 | sim |
| WF-04 duas perguntas no mesmo passo | médio | E2E-WF-28 | sim (plausível) |
| WF-05 "Sempre permitir" largo demais | médio | E2E-WF-29 | sim |
| WF-06 sub-execuções sem limite | médio | E2E-WF-18 | sim |
| WF-07 run retomada com config de hoje | médio | E2E-WF-46 | sim |
| WF-08 restauração mistura logs | médio | E2E-WF-47 | sim |
| WF-09 alcance do token de passo | médio | E2E-WF-23 (e E2E-WF-21 trava o que já é recusado) | sim |
| WF-10 time trocado antes do erro | baixo | E2E-TIME-18 | sim (IPC) |
| WF-11 sub-run "pausou" e cancelada | baixo | E2E-WF-19 | sim |
| WF-12 arquivos do passo ficam | baixo | E2E-WF-43 | sim |
| WF-13 processo de fundo sobrevive | baixo | E2E-WF-45 | plausível |
| WF-14 banco fechado na saída | baixo | E2E-WF-44 | plausível |
| WF-15 falha ao encerrar só no console | baixo | sem e2e direto: unit depois de extrair `advance`. E2E-WF-44 e E2E-TIME-17 procuram o sintoma no log | — |
| WF-16 apagar task sem caminho normal | baixo | E2E-TIME-17 | sim (campo `error`) |
| WF-17 reenviar com recebimento aberto | baixo | E2E-TIME-19 | plausível |
| WF-18 pergunta com `run_id` de run encerrada | baixo | sem e2e: unit em `feedQueries`/`feed.test.ts` (é regra do Feed, sem runner) | — |
| WF-19 doc diverge do código | baixo | E2E-SK-01 trava o caminho real; corrigir o CLAUDE.md | — |

Fora deste documento, por serem de tela (validação do usuário) ou de unit: a exibição da execução
`aguardando`, o contador da sidebar, o campo "Ferramentas permitidas", `by_task` no campo Workflow
da tarefa, `resolveClaudeBinary` (o `PATH` da máquina de quem roda pode ter um `claude` real) e
"workflow com nó Membro precisa do MCP ligado" (o harness depende do MCP para tudo).

## 6. O que o harness e o Claude falso precisam ganhar

### `e2e/fake-claude.mjs`

| Item | O que faz | Cenários |
| --- | --- | --- |
| `CHAMAR <tool> <json>` | Chama qualquer tool com o token do passo; várias linhas por prompt, em ordem. Não morre no erro: devolve `TOOL <json>` ou `ERRO <código>: <texto>` por linha | WF-16, 17, 18, 21, 23, 24; TIME-02, 07, 08, 09, 10 |
| `HOOK <comando>` | Lê o `--settings` do argv, roda `hooks.PreToolUse[0].hooks[0].command` com `sh -c`, manda `{"tool_name":"Bash","tool_input":{"command":…}}` no stdin e devolve stdout e código de saída | WF-30, 31 |
| `PERMISSAO_CMD <comando>` | `ask_permission` com o comando dado (hoje é fixo `npm test`) | WF-29, 32 |
| `PERMISSAO DESISTIR` | Como `PERGUNTAR … DESISTIR`: larga o pedido e sai quando o arquivo `desistir` aparece | WF-26 |
| `PERMISSAO_DUPLA` | Dois `ask_permission` em paralelo, com `tool_use_id` diferentes | WF-28 |
| `… ABANDONAR <s>` | Aborta a chamada (`ask_user`/`ask_permission`), segue vivo `<s>` segundos e termina com `ECO` | WF-27 |
| `FALHAR [texto]` | Termina com `is_error` (passo `falhou` sem depender de Fim de falha) | variações de WF-09, TIME-12 |
| `CUSTO <usd>` | Valor de `total_cost_usd` do `result` | TIME-09, WF-17 |
| `DORMIR <s>` | Tempo configurável (hoje 60 s fixos) | SK-03 e tempo total da suíte |
| `FUNDO` | Lança `sleep` destacado no mesmo grupo, grava o pid em `PAMIS_E2E_DIR` e termina | WF-45 |
| `calls.jsonl` com `cwd` e `env` filtrado | Gravar `process.cwd()` e as variáveis `CLAUDE_*` | WF-37, TIME-05 |
| `LISTAR_TOOLS` com esquema | Opção para devolver o JSON das tools, não só os nomes | WF-20 |
| Token do passo em arquivo | Gravar a `Authorization` em `PAMIS_E2E_DIR/tokens.jsonl` | WF-22 (caso `ok`) |

Cuidado ao acrescentar comandos: o falso casa por `prompt.includes`. `PERMISSAO_CMD` e
`PERMISSAO_DUPLA` contêm `PERMISSAO`; `COMANDO_DESTRUTIVO` já depende da ordem dos `if`. Trocar
para um único interpretador de linhas (`^COMANDO args`) antes de crescer a lista.

### `e2e/harness.ts`

| Item | O que faz | Cenários |
| --- | --- | --- |
| `ipc(canal, ...args)` | Chamar um handler `ipcMain` no app de teste. Não existe hoje: exige uma porta só de teste (ex.: variável `PAMIS_E2E` que registra uma rota local) **ou** expor a ação no MCP. É decisão do usuário; sem isso ficam sem e2e `workflow:delete`, `team:resend`, `team:cancelQueue`, `task:update` do IPC e a restauração de backup | WF-47; TIME-18, 19, 22 |
| `query(sql)` | Leitura do banco com o app parado (o `sql()` atual só executa). Para conferir `workflow_runs.working_dir`, `workflow_run_steps.pid`, `engine_state`, `task_history` sem depender do formato das tools | vários (opcional) |
| `appLog()` e código de saída | Expor o log capturado (hoje só sai no teste que falha) e o `exitCode`/`signalCode` do app no `stop()` | WF-44 |
| `fail(tool, args)` | Atalho sobre `classic('tools/call')` que devolve `{ code, message, …payload }` de uma resposta `isError` (hoje `mcp()` lança só o texto) | WF-01, 03, 04 e todas as recusas |
| `runFiles(runId)` | Lista `user-data/workflow-runs/<run>/` | WF-22, 42, 43; SK-01, 02 |
| `waitTask(id, status)` | Espera o status de uma task | TIME-11 a 17 |
| `WAIT_MS` por chamada | 20 s fixos; cenários com `restart` + fila precisam de folga | WF-14, 41; TIME-16 |
| Fixtures | `linear`, `ofMember`, `failing`, `loop`, `confirmed(tool, args)` (faz as duas chamadas do `confirm_token`) e `tempDir()` num módulo comum | todos |

### Ordem sugerida

1. Sem mudar nada (harness atual): WF-05, 06, 07, 10, 11, 12, 14, 38, 41 e TIME-11, 12, 13, 14,
   16, 17, 20 — fecham fila, cancelamento, pausa, recebimento e recuperação, que hoje não têm e2e.
2. `HOOK` + `PERMISSAO_CMD`: WF-30, 31, 32 (achado alto WF-02).
3. `ABANDONAR`: WF-27 (achado alto WF-01).
4. `CHAMAR`: WF-16, 21 e TIME-07, 08 (delegação e stepPolicy), depois os que expõem WF-03, 06, 09.
5. `ipc`: depois da decisão do usuário sobre a porta de teste.

## Implementação

Branch `chore/estabilidade-e2e-workflows`. Rodar com `node scripts/run-tests.mjs e2e -- e2e/<arquivo>`.
Vermelho = teste que afirma a regra e falha hoje pelo achado entre colchetes (lista em
`scripts/known-failures.json`). Decisões do usuário aplicadas: WF-06 (sub-execução conta no limite
de delegações da run raiz), WF-09 (passo vê só a própria run, sub-runs e Feed delas; integrações
recusadas), WF-13 (fim normal do passo mata o grupo de processos), pipe para `sh`/`bash`/`zsh` pede
permissão.

Arquivos: `e2e/workflows-grafo.test.ts` (grafo), `e2e/workflows-fila.test.ts` (fila),
`e2e/workflows-passo.test.ts` (passo), `e2e/workflows-permissao.test.ts` (permissão),
`e2e/workflows-recuperacao.test.ts` (recuperação), `e2e/times.test.ts` (times),
`e2e/agentes-skills.test.ts` (agentes). Comandos novos do Claude falso e helpers do harness: seção 6
(tudo, exceto `ipc` e `query`); os grafos comuns ficam em `e2e/fixtures.ts`.

| Cenário | Arquivo › teste | Estado |
| --- | --- | --- |
| E2E-WF-01 | grafo › grafo com erro não grava nada, nem por cima de um workflow bom | verde |
| E2E-WF-02 | grafo › variáveis, Condição e Fim de falha de ponta a ponta | verde |
| E2E-WF-03 | grafo › permissão total e pasta só mudam com o confirm_token da mesma operação | verde |
| E2E-WF-04 | grafo › pasta protegida é recusada antes de pedir confirmação | verde |
| E2E-WF-05 | fila › no máximo 2 execuções rodam no app… | verde |
| E2E-WF-06 | fila › um workflow fora de time roda uma execução por vez… | verde |
| E2E-WF-07 | fila › um time roda uma execução por vez… | verde |
| E2E-WF-08 | fila › aguardando segura a faixa, não a vaga… | verde |
| E2E-WF-09 | fila › falha antes de lançar libera vaga e faixa, sem processo | verde |
| E2E-WF-10 | fila › cancelar › (fila, rodando, Pergunta, processo vivo, pausada, já encerrada) | verde |
| E2E-WF-11 | fila › cancelar a run pai cancela a sub-execução e mata os dois processos | verde |
| E2E-WF-12 | fila › o limite pausa; continuar dá mais voltas; sair segue pela saída do laço | verde (o `pause_reason` soma as voltas: 1 + 2 = "limite de 3 voltas") |
| E2E-WF-13 | fila › pausada segura a faixa; retomar com as vagas cheias é recusado… | verde |
| E2E-WF-14 | recuperação › pausada vira falhou (SIGKILL) ou cancelada (SIGTERM)… | verde |
| E2E-WF-15 | fila › sub-execução › não passa pela fila nem ocupa vaga | verde |
| E2E-WF-16 | passo › só roda workflow da lista do membro… | verde |
| E2E-WF-17 | passo › sub-execução que falha devolve estado, erro e custo ao passo pai | verde |
| E2E-WF-18 | passo › [WF-06] sub-execuções repetidas contam no limite… | vermelho [WF-06] |
| E2E-WF-19 | passo › [WF-11] sub-execução parada no limite do laço não avisa que pausou | vermelho [WF-11] |
| E2E-WF-20 | passo › o catálogo do passo mostra as tools de time e esconde as de escrita | verde |
| E2E-WF-21 | passo › o passo não apaga, não confirma, não responde e não entrega tarefa a time | verde |
| E2E-WF-22 | passo › o token morre com o passo, cancelado ou encerrado, e no reinício | verde |
| E2E-WF-23 | passo › [WF-09] um passo não lê execuções e respostas de outro time nem usa integrações | vermelho [WF-09] |
| E2E-WF-24 | passo › [WF-03] membro não iterativo não pergunta ao usuário pelo feed | vermelho [WF-03] |
| E2E-WF-25 | permissão › restrito soma as regras do agente e do workflow… | verde (regra com `-` e repetida são recusadas pelo esquema: `invalid_params`) |
| E2E-WF-26 | permissão › permitir relança o passo com a regra só nesse relançamento; negar… | verde |
| E2E-WF-27 a) | permissão › [WF-01] resposta dada com o processo ainda vivo… | vermelho [WF-01] |
| E2E-WF-27 b) | permissão › resposta dada depois de o processo sair relança o passo e libera a faixa | verde |
| E2E-WF-27 c) | — | não implementado: vencer o prazo exige editar `expires_at` com o app parado, o que mata o processo vivo do passo, e `ask_user` não tem prazo |
| E2E-WF-28 | permissão › [WF-04] a primeira resposta não tira o passo de aguardando… | vermelho [WF-04] |
| E2E-WF-29 | permissão › [WF-05] python3/bash/rm grava a regra do comando… (3 casos); npx com pacote… | vermelho [WF-05] (3); npx verde |
| E2E-WF-30 | permissão › pede permissão para o que apaga e deixa passar o resto; entrada inválida… | verde |
| E2E-WF-31 | permissão › [WF-02] <forma de shell> pede permissão (9 casos); [WF-02] pipe para shell (3 casos) | vermelho [WF-02] (12) |
| E2E-WF-32 | permissão › [WF-02] comando que escapa do detector não ganha "Sempre permitir" | vermelho [WF-02] |
| E2E-WF-33 | permissão › em permissão total, negar volta deny; cancelar expira o pedido… | verde |
| E2E-WF-34 | recuperação › agenda › ligar não dispara nada atrasado; a vez perdida roda uma vez ao abrir | verde |
| E2E-WF-35 | recuperação › agenda › [WF-20] execução aguardando pula a vez e avisa uma vez só… | vermelho [WF-20]: `pauseNotified` vive só na memória e o aviso se repete a cada abertura |
| E2E-WF-36 | recuperação › agenda › grafo com erro pula a vez; marca no futuro recomeça a contagem | verde |
| E2E-WF-37 | grafo › pasta da execução › segue a ordem task → workflow → projeto → time → home | verde |
| E2E-WF-38 | grafo › permissão total sem pasta não roda na pasta pessoal; restrito roda | verde |
| E2E-WF-39 | grafo › pasta protegida já gravada não roda, e o workflow continua editável | verde |
| E2E-WF-40 | grafo › rodar a partir da task com permissão total em pasta diferente pede confirmação | verde |
| E2E-WF-41 | recuperação › sair do app cancela o que roda, mata o processo e a fila entra na abertura | verde |
| E2E-WF-42 | recuperação › poda › apaga a execução encerrada há mais de 7 dias e a pasta dela… | verde |
| E2E-WF-43 | recuperação › [WF-12] depois de um crash, a pasta da run não guarda o token… | vermelho [WF-12] |
| E2E-WF-44 | recuperação › [WF-14] fechar o app no instante em que o passo inicia sai limpo | vermelho [WF-14], intermitente: falhou 1 vez em 6 (numa suíte inteira), com `database connection is not open` vindo do IPC `task:count` depois de fechar o banco; isolado, passa |
| E2E-WF-45 | recuperação › [WF-13] processo em segundo plano do passo não sobrevive ao fim normal | vermelho [WF-13] |
| E2E-WF-46 | recuperação › [WF-07] a retomada não ganha a permissão total…; [WF-07] apagar o membro… | vermelho [WF-07] (2) |
| E2E-WF-47 | — | não implementado: precisa de `backup:create`/`backup:restore` por IPC (suíte Playwright) |
| E2E-TIME-01 a 06 | times › organograma › (6 testes) | verde |
| E2E-TIME-07 a 10 | times › delegação › (4 testes) | verde |
| E2E-TIME-11 a 16 | times › recebimento de tarefa › (7 testes, com "a tarefa fica executando enquanto a entrada roda") | verde |
| E2E-TIME-17 | times › apagar a tarefa › cancela as execuções ativas…; [WF-16] as execuções com processo vivo guardam o motivo… | verde; vermelho [WF-16] (a run `rodando` também perde o motivo, não só a de pergunta viva) |
| E2E-TIME-18 | times › pelo MCP, erro no mesmo salvar não deixa o time trocado | verde (caminho MCP); caminho IPC não implementado (Playwright) |
| E2E-TIME-19 | — | não implementado: `team:resend`/`team:cancelQueue` só existem por IPC (Playwright) |
| E2E-TIME-20 | times › permissão total do time pede confirmação e o workflow herda… | verde |
| E2E-TIME-21 | times › excluir time é recusado com tarefa, workflow ou execução ativa | verde |
| E2E-TIME-22 | — | não implementado: `workflow:delete` só existe por IPC (Playwright) |
| E2E-AG-01 a 05 | agentes-skills › agentes › (5 testes) | verde |
| E2E-SK-01 | agentes-skills › o plugin de skills do passo existe enquanto o passo vive | verde; "some no fim do passo" não afirmado: o CLAUDE.md diz que o plugin sai na poda da execução e o código não o apaga no fim do passo (divergência a decidir; o caminho real é `<run>/<passo>.plugin`, WF-19) |
| E2E-SK-02 a 04 | agentes-skills › skills › (3 testes) | verde |
