# Cenários e2e das áreas críticas (fora de Workflows, Times, Agentes e Skills)

Meta: estabilidade e experiência fluida. Cada cenário abaixo descreve um caso de uso real, com dado
real e resultado conferível no banco, no disco ou na resposta do MCP. Nenhum cenário existe para
subir número: os que hoje devem falhar estão marcados e **não podem ser afrouxados para passar**; o
teste entra vermelho (ou `it.fails`, com o achado no nome) e fica verde quando o defeito é corrigido.

Fontes: `CLAUDE.md` (especificação), `docs/mcp-server.md`, `docs/estabilidade/analise/b-tarefas-dados-mcp.md`
(achados CORE-xx), `docs/estabilidade/analise/c-integracoes-ciclo-renderer.md` (achados APP-xx) e o
harness em `e2e/harness.ts`, `e2e/mcp.mjs`, `e2e/fake-claude.mjs`.

**Limite deste documento:** nada foi executado. A coluna "Previsão hoje" é dedução da leitura do
código e das análises, não resultado de teste. Os nomes de parâmetros das tools foram conferidos nos
schemas (`mcp/tools/tasks.ts`, `timer.ts`, `workSession.ts`, `notes.ts`, `drawing.ts`,
`integrations.ts`, `history.ts`); o formato exato de cada resposta não foi conferido, então os
resultados esperados usam o banco e o disco sempre que possível.

## Como ler

- **Prioridade:** P0 = perda de dado do usuário, tempo errado ou app que não abre; P1 = regra de
  negócio central ou recuperação; P2 = robustez de borda.
- **Previsão hoje:** `passa` ou `falha (expõe CORE-xx/APP-xx)`.
- **Harness:** `sim` = dá para escrever hoje com `e2eApp()`; `H<n>` = precisa do helper de mesmo
  número na seção "O que o harness precisa ganhar".
- **Convenções dos passos:** `mcp(tool, args)` é o helper do harness (lança erro quando a tool
  devolve `isError`; recusa se confere com `await expect(...).rejects.toThrow(/app_state/)`).
  `sql(...)` só roda com o app parado. `query(...)` é o H1 (leitura). `restart('SIGKILL')` simula
  crash; `restart()` (SIGTERM) simula "Sair" da bandeja (passa pelo `before-quit`).
- **Datas:** a suíte roda em qualquer dia; onde a data importa, o cenário usa datas fixas no futuro
  (semana de 14/12/2026, segunda) ou relativas (`hoje`, `hoje - 1`).

O que o harness já faz (`e2e/harness.ts`): app real com `--hidden` num `HOME` temporário e
`TICKTASK_USER_DATA` próprio, MCP ligado por `mcp-config.json` pré-gravado (`bulkThreshold: 5`),
sem D-Bus e sem GNOME; `mcp`, `classic`/`codeMode` (JSON-RPC cru), `listTools`, `start`/`stop`/
`restart` com `SIGTERM` ou `SIGKILL`, `sql` (uma instrução, app parado), `calls()` do Claude falso,
helpers de execução e de Feed. O que ele **não** faz: ler o banco, tocar no IPC/renderer, ver
janelas, subir o app sem esperar o MCP, lançar segunda instância, falar pela ponte stdio, simular
Notion/Google/Jira.

---

## 1. Tarefas, status e tempo

**Objetivo:** provar no app real que toda mudança de status passa pelas regras de
`applyStatusChange`/`startTaskTimer`, que o tempo registrado é o trabalhado e que o estado
sobrevive a fechamento e crash sem inconsistência (`is_running` × sessão aberta × `total_seconds`).

**Pré-condições:** app do harness no ar, banco vazio. Invariantes conferidos no fim de **todo**
cenário desta área (helper `assertTimeInvariants()`, H1):

- I1: `tasks.is_running = 1` ⇔ existe exatamente uma linha em `time_entries` com `end_time IS NULL`
  para a task; nunca duas abertas.
- I2: `tasks.total_seconds = SUM(duration_seconds)` das sessões fechadas da task.
- I3: task com `is_running = 1` tem `status = 'executando'`.
- I4: nenhuma task com `parent_task_id` apontando para id inexistente.

### E2E-TAR-01 — Task bloqueada não entra em execução e libera ao concluir a dependência

- **Regra:** "`executando` em task bloqueada por dependência é recusado (`app_state`)"; "ligar o
  timer passa pelas mesmas regras" (`docs/mcp-server.md`, Regras de status; CLAUDE.md, MCP server).
- **Passos:**
  1. `create_task {name: "Escrever notas da v3.17.0"}` → A; `create_task {name: "Publicar release v3.17.0"}` → B.
  2. `task_dependencies {action: "add", task_id: B, depends_on_id: A}`.
  3. `work_session {action: "start", task_id: B}`, `timer {action: "start", task_id: B}` e
     `update_task {id: B, status: "executando"}`: as três recusadas.
  4. `work_session {action: "start", task_id: A}` e depois `{action: "finish", task_id: A, summary: "notas prontas"}`.
  5. `work_session {action: "start", task_id: B}`.
- **Esperado:** depois do passo 3, B continua `inbox`, `is_running = 0`, zero linhas em
  `time_entries` para B e zero eventos novos em `task_status_events` de B. Depois do 4, `get_task B`
  traz `is_blocked: false`. Depois do 5, B em `executando` com uma sessão aberta. I1–I3.
- **P0 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-02 — Timer único: três pedidos de início abrem uma sessão só

- **Regra:** "`startTaskTimer` … never opens a second session" (CLAUDE.md, MCP server); CORE-18
  (não há índice único que impeça duas sessões abertas, só a guarda no código).
- **Passos:** `create_task {name: "Revisar PR #327 do guard de comandos"}` → T. Em sequência:
  `timer start T`, `work_session start T`, `timer start T`. Depois, em paralelo
  (`Promise.all`), mais dois `timer start T`. `restart()` e mais um `work_session start T`.
- **Esperado:** `SELECT COUNT(*) FROM time_entries WHERE task_id = T AND end_time IS NULL` = 1 em
  todos os pontos; o `start_time` dessa linha é o do primeiro pedido (não foi recriada). I1–I3.
- **P0 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-03 — Sair de `executando` por qualquer caminho para o timer e fecha a sessão

- **Regra:** "the timer only runs in `executando`: any other status stops it" (CLAUDE.md).
- **Passos:** três tasks com timer ligado: "Ligar para a contabilidade", "Estudar FTS5", "Arrumar
  o backup do NAS". Mover cada uma por um caminho diferente: `update_task {id, status: "aguardando", waiting_for: "Retorno do contador"}`;
  `bulk_update_tasks {ids: [id], status: "someday"}`; `work_session {action: "pause", task_id, summary: "parei no rsync"}`.
- **Esperado:** nas três, `is_running = 0`, nenhuma sessão aberta, `duration_seconds >= 0` e
  `end_time >= start_time` na sessão fechada; `timer {action: "status"}` não lista nenhuma. I1–I3.
- **P0 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-04 — Finalizar o pai fecha as subtarefas abertas; a última subtarefa não fecha o pai

- **Regra:** "finishing the last subtask does **not** close the parent"; "finishing the parent
  finishes its open subtasks too, each through the same rules" (CLAUDE.md, MCP server).
- **Passos:**
  1. `create_task {name: "Migrar o blog para Astro", subtasks: [{name: "Exportar posts"}, {name: "Montar layout"}, {name: "Configurar deploy"}]}` → P, S1, S2, S3.
  2. `work_session start S1` → `finish S1`; idem S2; idem S3.
  3. Conferir P. Depois `create_task {name: "Redirecionar URLs antigas", parent_task_id: P}` → S4 e `work_session start S4` (timer ligado).
  4. `update_task {id: P, status: "finalizada"}`.
- **Esperado:** no passo 3, P está `executando` (não `finalizada`), e a resposta do último `finish`
  traz o `hint` de pai sem subtarefa pendente. No 4: P e S4 `finalizada`, S4 com `is_running = 0` e
  sessão fechada; `task_status_events` tem uma linha `→ finalizada` para S4 (passou pelas regras,
  não por `UPDATE` direto). I1–I4.
- **P0 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-05 — Pai bloqueado: recusa total, sem gravação parcial

- **Regra:** "a blocked parent with open subtasks is refused"; "concluir subtarefa de pai bloqueado
  é recusado"; operação recusada não muda nada (CORE-11).
- **Passos:** "Assinar contrato do fornecedor" → D. "Implantar o ERP" → P com subtarefas
  "Importar cadastro" (S1) e "Treinar equipe" (S2). `task_dependencies add {task_id: P, depends_on_id: D}`.
  Tentar: `update_task {id: P, status: "finalizada"}`; `work_session start S1` seguido de
  `work_session {action: "finish", task_id: S1, summary: "cadastro importado"}`.
- **Esperado:** as duas finalizações são recusadas. P, S1 e S2 não estão `finalizada`; nenhuma
  linha `→ finalizada` em `task_status_events`. **Depois da recusa do `finish`, S1 continua
  `executando` com o timer ligado** (ver TAR-12 para o defeito conhecido). Finalizar D e repetir:
  as duas passam.
- **P1 · Previsão hoje: falha no trecho do timer (expõe CORE-14); o resto passa · Harness: sim + H1**

### E2E-TAR-06 — Pai que depende da própria subtarefa não pode travar as duas

- **Regra:** "dependência circular é recusada; sempre existe um jeito de destravar concluindo
  trabalho" (CORE-06).
- **Passos:** `create_task {name: "Épico: novo onboarding", subtasks: [{name: "Desenhar o fluxo"}]}`
  → P, S. `task_dependencies {action: "add", task_id: P, depends_on_id: S}`.
- **Esperado (um dos dois, a decidir na correção; o teste fixa o que valer):** (a) o `add` é
  recusado com `validation`; ou (b) o `add` passa e `work_session finish S` é aceito, deixando P
  desbloqueado. Em qualquer caso: existe uma sequência de `finish` que leva P e S a `finalizada`
  sem remover dependência.
- **P1 · Previsão hoje: falha (expõe CORE-06) · Harness: sim**

### E2E-TAR-07 — `create_task` com `status` segue as mesmas regras de `update_task`

- **Regra:** "Status changes never write the column directly" (CLAUDE.md); CORE-04.
- **Passos:**
  1. `create_task {name: "Pagar DAS", status: "finalizada", scheduled_date: "2026-12-14", recurrence: {type: "monthly", day_of_month: 20}}` → A.
  2. Reusar P bloqueado de TAR-05: `create_task {name: "Homologar integração", parent_task_id: P, status: "finalizada"}`.
  3. `create_task {name: "Subir hotfix do login", status: "executando"}` → C.
- **Esperado:** (1) existe exatamente uma task aberta com `recurrence_source_id = A` e
  `scheduled_date = 2026-12-20`; `task_status_events` de A tem `→ finalizada`. (2) recusada com a
  mensagem de pai bloqueado, e **nenhuma task criada** (`COUNT(*)` de `tasks` igual ao de antes).
  (3) C em `executando`, `is_running = 0`, e a resposta traz o `hint` de `work_session start`.
- **P1 · Previsão hoje: falha em (1), (2) e no hint de (3) (expõe CORE-04) · Harness: sim + H1**

### E2E-TAR-08 — Recorrência: próxima ocorrência na data certa e desfeita ao reabrir

- **Regra:** `docs/mcp-server.md`, Regras de status: semanal vai ao próximo `day_of_week`; mensal
  no último dia quando o mês é mais curto; reabrir apaga a próxima só se intocada.
- **Passos:**
  1. `create_task {name: "Revisão semanal", scheduled_date: "2026-12-14", recurrence: {type: "weekly"}}` → W. `work_session start W`, `finish W`.
  2. `create_task {name: "Fechar o mês", scheduled_date: "2027-01-31", recurrence: {type: "monthly"}}` → M. Finalizar M; finalizar a ocorrência gerada (M2).
  3. `update_task {id: W, status: "proximas"}` (reabre W com a próxima intocada).
- **Esperado:** (1) nasce W2 em `inbox`, `scheduled_date = 2026-12-21`, `recurrence_source_id = W`,
  mesmo nome. (2) M2 com `2027-02-28`; M3 com `2027-03-31`. (3) W2 não existe mais
  (`get_task W2` → `not_found`); W em `proximas` e ainda com a regra de recorrência.
- **P0 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-09 — Reabrir e finalizar de novo não duplica a série

- **Regra:** "recorrência não é criada duas vezes" (CORE-09). Invariante: no máximo uma task aberta
  por série (mesma raiz de `recurrence_source_id`, mesma regra).
- **Passos:**
  1. "Regar as plantas", diária, `scheduled_date: "2026-12-14"` → A. Finalizar A → A'.
  2. `work_session start A'` e `pause` (A' agora tem tempo: "trabalhada").
  3. `update_task {id: A, status: "proximas"}`; `update_task {id: A, status: "finalizada"}`.
  4. Variante: finalizar A → A'; finalizar A' → A''; reabrir A; finalizar A.
- **Esperado:** depois de 3 e de 4, `SELECT COUNT(*) FROM tasks WHERE name = 'Regar as plantas' AND status != 'finalizada' AND recurrence_rule IS NOT NULL`
  = 1.
- **P1 · Previsão hoje: falha, conta 2 (expõe CORE-09) · Harness: sim + H1**

### E2E-TAR-10 — Sessão aberta que atravessa crash ou "Sair" não vira horas fantasmas

- **Regra:** "nada fica em executando sem alguém trabalhando"; o tempo registrado é o trabalhado
  (CORE-02, APP-05).
- **Passos (variante A, crash):**
  1. `create_task {name: "Refatorar o módulo de cobrança"}` → T; `work_session start T`.
  2. `stop('SIGKILL')`. `sql("UPDATE time_entries SET start_time = strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 hours') WHERE task_id = T AND end_time IS NULL")`.
  3. `start()`. Ler `feed {action: "list"}`, `timer {action: "status"}`.
  4. `timer {action: "stop", task_id: T}`.
- **Variante B ("Sair"):** igual, com `stop('SIGTERM')` no passo 2.
- **Esperado (a política é decisão do usuário; o teste fixa o mínimo que qualquer política
  aceitável cumpre):** depois do passo 3, **ou** a sessão já está fechada com `duration_seconds`
  bem menor que 54 000 (cortada no último instante conhecido), **ou** existe um item no Feed sobre a
  sessão aberta de T pedindo decisão. Em nenhum caso o passo 4 soma ~54 000 s a `total_seconds` sem
  que o usuário tenha sido avisado. I1–I3.
- **P0 · Previsão hoje: falha, `total_seconds` ≈ 54 000 e Feed vazio (expõe CORE-02, APP-05) · Harness: sim + H1**

### E2E-TAR-11 — Crash de poucos segundos: o timer segue coerente (recuperação)

- **Regra:** I1–I3 depois de `SIGKILL`; "The renderer's timer store resyncs from the DB".
- **Passos:** duas tasks rodando ("Escrever o ADR 0006", "Responder e-mails"). `restart('SIGKILL')`
  sem mexer no relógio. `timer status`. `work_session {action: "pause", task_id: <a primeira>, summary: "rascunho pronto"}`.
- **Esperado:** depois do restart as duas aparecem em `timer status`, cada uma com a mesma sessão
  aberta de antes (mesmo `id` e `start_time`); depois do `pause`, só a segunda roda e a sessão
  fechada tem duração igual a `end_time - start_time` (tolerância 2 s). I1–I3.
- **P1 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-12 — `work_session finish` recusado não derruba o timer

- **Regra:** recusa não muda estado (CORE-14).
- **Passos:** cenário de TAR-05 isolado: P bloqueado por D, S1 com `work_session start`.
  `work_session {action: "finish", task_id: S1, summary: "feito"}` → recusa.
- **Esperado:** S1 `executando`, `is_running = 1`, a mesma sessão aberta de antes da chamada.
- **P1 · Previsão hoje: falha, timer parado e status `executando` (expõe CORE-14) · Harness: sim + H1**

### E2E-TAR-13 — Arquivar task com timer ligado

- **Regra:** arquivada sai do fluxo; o timer só roda em `executando` visível (CORE-13).
- **Passos:** seis tasks de limpeza de inbox ("Ver curso de Rust", "Trocar lâmpada", …), uma delas
  ("Trocar lâmpada") com `timer start`. `bulk_update_tasks {ids: [as 6], archive: true}` → pede
  confirmação (6 > `bulkThreshold` 5); repetir com o `confirm_token`.
- **Esperado:** as seis com `is_archived = 1`; nenhuma sessão aberta no banco; `timer status` vazio;
  `work_session {action: "status"}` não lista timer de task que ele não mostra. I1–I3.
- **P1 · Previsão hoje: falha, sessão segue aberta (expõe CORE-13) · Harness: sim + H1**

### E2E-TAR-14 — Sem neta órfã: subtarefa de subtarefa e exclusão em cascata

- **Regra:** "não existe subtarefa de subtarefa"; apagar o pai apaga a árvore (CORE-05).
- **Passos:**
  1. "Reformar o escritório" → P com subtarefa "Pintar paredes" → S.
  2. `create_task {name: "Comprar tinta", parent_task_id: S}`.
  3. Se o passo 2 for aceito (hoje é): `timer {action: "add_manual_time", task_id: <neta>, minutes: 30}`,
     depois `delete_tasks {ids: [P]}` com confirmação.
- **Esperado:** o passo 2 é recusado com `validation`. Se a correção escolher aceitar níveis: depois
  do passo 3, `SELECT COUNT(*) FROM tasks WHERE parent_task_id IS NOT NULL AND parent_task_id NOT IN (SELECT id FROM tasks)`
  = 0 e nenhuma `time_entries` sem task (I4).
- **P1 · Previsão hoje: falha, neta órfã com 30 min (expõe CORE-05) · Harness: sim + H1**

### E2E-TAR-15 — `update_task` recusado é atômico (time + status + nome)

- **Regra:** "multi-step writes use `db.transaction`"; operação recusada não muda nada (CORE-11,
  APP-15).
- **Pré-condição extra:** um time "Dev" com um membro e um workflow de entrada (montado pelas tools
  `manage_agents`/`manage_teams`/`write_workflow`, como os testes de pergunta já fazem).
- **Passos:** "Corrigir bug do checkout" (T) bloqueada por "Reproduzir bug do checkout" (D).
  `update_task {id: T, team: "Dev", status: "executando", name: "Corrigir bug do checkout (urgente)"}`.
- **Esperado:** erro `app_state`; `tasks.team_id` de T continua `NULL`; nome inalterado;
  `workflow_runs` sem nenhuma linha para T (`workflow_runs {action: "list", task_id: T}` vazio).
- **P1 · Previsão hoje: falha, time atribuído e execução na fila (expõe CORE-11, APP-15) · Harness: sim**

### E2E-TAR-16 — Correção de tempo mantém o total e pede confirmação

- **Regra:** `time_entries` `delete`/`reset` exigem `confirm_token`; I2 (CORE-18).
- **Passos:** "Consultoria cliente Acme" → T. `timer add_manual_time {minutes: 90}`; `timer start`,
  `timer stop`; `timer add_manual_time {minutes: 45}`. `time_report {scope: "task_entries", task_id: T}`
  para pegar os ids. `time_entries {action: "update", entry_id: <a de 90>, …}` reduzindo para 60 min
  (parâmetros de início/fim conforme o schema). `time_entries {action: "delete", entry_id: <a de 45>}`
  sem token e depois com. `time_entries {action: "reset", task_id: T}` com o token do `delete`
  (deve recusar) e depois com o próprio.
- **Esperado:** I2 depois de cada passo; sem token nada muda; token do `delete` no `reset` →
  `invalid_token`; no fim `total_seconds = 0`, zero `time_entries` e `is_running = 0`.
- **P1 · Previsão hoje: passa · Harness: sim + H1**

### E2E-TAR-17 — Histórico de status registra toda mudança, por todo caminho e depois de reabrir o app

- **Regra:** `status_changed_at` e `task_status_events` são mantidos por gatilhos, "so every writer
  is covered"; `ensureStatusChangedAt` recria os quatro (CLAUDE.md, Database).
- **Passos:** "Preparar palestra da TDC" → T. Mover por caminhos diferentes: `create_task` (inbox),
  `update_task` (proximas), `work_session start` (executando), `bulk_update_tasks` (aguardando),
  `restart()`, `work_session start`, `finish`.
- **Esperado:** `SELECT from_status, to_status FROM task_status_events WHERE task_id = T ORDER BY id`
  = `[null→inbox, inbox→proximas, proximas→executando, executando→aguardando, aguardando→executando, executando→finalizada]`,
  sem duplicata; `status_changed_at` igual ao `changed_at` do último evento; `task_history read`
  mostra as mudanças sem cópia delas em `task_history` (tabela só com entradas escritas).
- **P1 · Previsão hoje: passa · Harness: sim + H1**

---

## 2. Servidor MCP

**Objetivo:** provar a fronteira do servidor (autenticação, confirmação em duas fases, modo código,
ponte stdio) e que os efeitos de uma escrita pelo MCP são os mesmos da tela.

**Pré-condições:** as da área 1. O modo código `perguntar` já tem cobertura em
`e2e/codeMode.test.ts` (lista de tools, `execute` só lê, confirmação em outro `execute`, timeout,
403 para token de passo): **não repetir**; os cenários abaixo cobrem o que falta.

### E2E-MCP-01 — Sem token certo nada é lido nem escrito

- **Regra:** "authenticated with a Bearer token" em loopback (CLAUDE.md, MCP server).
- **Passos:** `fetch` cru em `/mcp` e `/mcp/code`: sem `Authorization`; com `Bearer <token errado>`;
  com o token certo em minúsculas trocadas. Corpo: `tools/call create_task {name: "Não devia existir"}`.
- **Esperado:** HTTP 401 nos três, nas duas rotas; `search_tasks {search: "Não devia existir"}` com
  o token certo devolve zero.
- **P0 · Previsão hoje: passa · Harness: sim**

### E2E-MCP-02 — `confirm_token` vale para a operação exata, uma vez

- **Regra:** `docs/mcp-server.md`, Guard de confirmação (hash de `kind` + payload, uso único).
- **Passos:** "Rascunho antigo 1" (A, com subtarefa "Anexo"), "Rascunho antigo 2" (B).
  1. `delete_tasks {ids: [A]}` → `needs_confirmation`, preview e token T1.
  2. `delete_tasks {ids: [A, B], confirm_token: T1}`.
  3. `delete_tasks {ids: [B], confirm_token: T1}`.
  4. `delete_tasks {ids: [A], confirm_token: T1}`.
  5. `delete_tasks {ids: [A], confirm_token: T1}` de novo.
- **Esperado:** (1) nada apagado; o preview cita A e a subtarefa. (2) e (3) `invalid_token`, A e B
  existem. (4) A e "Anexo" apagadas, B existe. (5) `invalid_token` ou `not_found`, B intacta.
- **P0 · Previsão hoje: passa · Harness: sim**

### E2E-MCP-03 — Mudança em massa: limite, confirmação e recusa parcial declarada

- **Regra:** "acima do `bulkThreshold` exige `confirm_token`"; "as tasks recusadas voltam em
  `status_refused`, e as demais mudam" (`docs/mcp-server.md`).
- **Passos:** sete tasks do projeto "Mudança de apartamento" ("Contratar frete", "Encaixotar
  cozinha", …); "Encaixotar cozinha" depende de "Comprar caixas" (aberta, fora da lista).
  `bulk_update_tasks {ids: [5 delas, sem a bloqueada], status: "proximas"}` (sem token);
  `bulk_update_tasks {ids: [as 7], status: "executando"}` sem token e depois com.
- **Esperado:** a primeira passa direto (5 = limite). A segunda pede confirmação e não muda nada.
  Com o token: seis em `executando`, a bloqueada no status anterior e listada em `status_refused`;
  nenhuma com timer ligado (I3 vale: `is_running = 0` nas sete).
- **P1 · Previsão hoje: passa · Harness: sim + H1**

### E2E-MCP-04 — Toda escrita do MCP deixa rastro no histórico da task

- **Regra:** "MCP tools that write to a task append an `operation` entry by themselves"; status não
  é copiado para `task_history` (CLAUDE.md, Database).
- **Passos:** "Planejar viagem a Floripa" → T. `update_task {id: T, due_date: "2026-12-20"}`;
  `write_notes {task_id: T, markdown: "## Roteiro\n- Praia Mole", mode: "append"}`;
  `create_task {name: "Reservar pousada", parent_task_id: T}`;
  `work_session start` com `session_id: "sessao-e2e-1"` e `git_branch: "feature/viagem"`;
  `task_history {action: "add", task_id: T, kind: "checkpoint", summary: "roteiro esboçado", …}`;
  `work_session pause`.
- **Esperado:** `task_history {action: "read", task_id: T}` traz, do mais novo ao mais antigo: o
  checkpoint do `pause`, o checkpoint manual, entradas `operation` de origem `mcp` para prazo,
  notas e subtarefa criada, intercaladas com as mudanças de status; nenhuma entrada duplicada.
  Novo `work_session start` devolve `previous_session` com `sessao-e2e-1`.
- **P1 · Previsão hoje: passa · Harness: sim**

### E2E-MCP-05 — Modo código `automatico`: uma tool só, escrita liberada, confirmação mantida

- **Regra:** "Em `automatico` só existe `execute`, que chama todas"; "O preview + `confirm_token`
  das tools destrutivas continua nos dois modos" (CLAUDE.md, Modo código).
- **Pré-condição:** `mcp-config.json` com `codeMode: true, codeModePermission: "automatico"` antes
  do `start` (H7).
- **Passos:** `tools/list` em `/mcp/code`. `execute` com script que cria "Comprar passagem",
  abre `work_session`, grava checkpoint e chama `pamis.delete_tasks({ids:[id]})`. Segundo `execute`
  repetindo o `delete_tasks` com o token devolvido.
- **Esperado:** lista = `api_search`, `execute` (sem `execute_write`). O primeiro `execute` cria e
  inicia (task existe, timer ligado) e para em `needs_confirmation`; a task ainda existe. O segundo
  apaga. O token usado dentro do mesmo `execute` em que foi emitido é recusado e consumido.
- **P1 · Previsão hoje: passa · Harness: H7**

### E2E-MCP-06 — Trocar a permissão vale na requisição seguinte, sem reiniciar o servidor

- **Regra:** "O servidor lê a permissão a cada requisição (`setCodeModePermission` …, chamado pelo
  IPC)" (CLAUDE.md).
- **Passos:** começar em `perguntar`. `execute` com `pamis.create_task` → `forbidden`. Chamar o IPC
  `mcp:setCodeModePermission('automatico')`. Mesmo `execute`.
- **Esperado:** segunda chamada cria a task; `mcp-config.json` no disco tem
  `codeModePermission: "automatico"` e mantém `token`, `port` e `codeMode` (o `writeMcpConfig`
  preserva as chaves).
- **P2 · Previsão hoje: passa · Harness: H5 (acesso ao IPC)**

### E2E-MCP-07 — Ponte stdio: rota fixada no `initialize` e nome do cliente no Feed

- **Regra:** "a ponte stdio lê a preferência só no frame `initialize` … e fica nessa rota até o
  processo dela morrer"; `X-Pamis-Client` vira `sub_origin` (CLAUDE.md, Feed e MCP server).
- **Passos:**
  1. Subir a ponte (`userData/mcp-bridge.js` sob `ELECTRON_RUN_AS_NODE=1`), `initialize` com
     `clientInfo.name = "claude-code"`, `tools/list`.
  2. `tools/call notify {title: "Build terminou", body: "3 min"}`.
  3. Regravar `mcp-config.json` com `codeMode: true`; `tools/list` na **mesma** ponte.
  4. Nova ponte, `initialize`, `tools/list`.
- **Esperado:** (1) lista clássica (contém `create_task`). (2) `feed list` traz o item com origem
  `mcp` e `sub_origin` "Claude Code". (3) continua clássica. (4) `api_search`, `execute`,
  `execute_write`.
- **P1 · Previsão hoje: passa · Harness: H4**

### E2E-MCP-08 — Ponte com o app fechado ou travado

- **Regra:** a ponte "abre o app quando ele está fechado"; "Só `ECONNREFUSED` reabre o app e repete,
  o que evita executar duas vezes"; `post` sem timeout (CORE-21).
- **Passos:**
  1. App parado. Pela ponte: `tools/call create_task {name: "Capturada com o app fechado"}`.
  2. App no ar, `process.kill(pid, 'SIGSTOP')` (app travado). Pela ponte: `tools/call server_info`.
     Esperar 30 s. `SIGCONT`.
- **Esperado:** (1) o app sobe com o mesmo `TICKTASK_USER_DATA`, a chamada responde e existe
  **uma** task com esse nome. (2) a ponte devolve erro JSON-RPC em tempo limitado (≤ 30 s), em vez
  de segurar o cliente para sempre.
- **P1 · Previsão hoje: (1) não roda fora do app empacotado; (2) falha (expõe CORE-21) · Harness: H4 + mudança no lançador da ponte (ver seção final)**

### E2E-MCP-09 — Pasta e comando perigosos são recusados antes de gravar

- **Regra:** CLAUDE.md, "Pasta protegida" e "Terminal embutido" (`start_command` destrutivo
  recusado no schema; `assertWorkingDir` recusa valor novo).
- **Passos:** `create_task {name: "Limpar repo", working_dir: "~/.ssh"}`;
  `create_task {name: "Limpar repo", working_dir: "/etc"}`; "Limpar repo" válida em
  `<dir>/home/projetos/site` → T; `update_task {id: T, working_dir: "<dir>/home/projetos/../.config"}`;
  `update_task {id: T, start_command: "git reset --hard && rm -rf node_modules"}`;
  `update_task {id: T, start_command: "npm run dev"}`.
- **Esperado:** as quatro perigosas recusadas com `validation`; só existe uma "Limpar repo";
  `working_dir` de T inalterado; `start_command` final = `npm run dev`.
- **P1 · Previsão hoje: passa · Harness: sim + H1**

### E2E-MCP-10 — Porta do MCP ocupada na abertura: tenta de novo e avisa

- **Regra:** "Bind que falha na abertura tenta de novo (1 s, 3 s e 10 s) e, se não sobe, vira item
  no Feed com a porta"; "Nenhuma falha do MCP pode impedir createWindow()".
- **Passos:**
  1. `stop()`. Abrir um `net.createServer` na porta do harness; soltar depois de 2 s; `start()`.
  2. `stop()`. Ocupar a porta por 20 s; subir o app sem esperar o MCP (H2); soltar a porta;
     esperar 5 s; `stop()`.
- **Esperado:** (1) o MCP responde em até ~5 s sem intervenção. (2) o processo ficou vivo o tempo
  todo; `SELECT COUNT(*) FROM feed_items WHERE body LIKE '%<porta>%'` = 1.
- **P1 · Previsão hoje: passa · Harness: (1) sim; (2) H1 + H2**

---

## 3. Notas e desenho concorrentes

**Objetivo:** provar que nenhuma escrita de nota ou desenho some em silêncio quando há dois
escritores (tela, MCP, importação do Jira), e que JSON e PNG do desenho nunca divergem.

**Pré-condições:** as da área 1. Os cenários com "tela" precisam do Playwright no Electron (H5): o
harness atual não digita num editor. O harness abre com `--hidden`; o `write_drawing` depende da
janela principal renderizar escondida (APP-16), então NOT-03 vem antes de qualquer outro cenário de
desenho.

### E2E-NOT-01 — Modos de escrita do MCP com a task fechada na tela

- **Regra:** `write_notes` `append`/`section`/`replace`; `replace` sobre nota não vazia exige
  confirmação; `tasks.notes_text` derivado em `updateTaskNotes` (CLAUDE.md, Task listings).
- **Passos:** "Decidir stack do app mobile" → T.
  1. `write_notes {task_id: T, markdown: "## Contexto\nApp offline-first.\n\n## Decisão\nA definir.", mode: "append"}`.
  2. `write_notes {task_id: T, mode: "section", heading: "Decisão", markdown: "React Native com SQLite (op-sqlite)."}`.
  3. `write_notes {task_id: T, mode: "replace", markdown: "apagar tudo"}` sem token.
  4. `restart('SIGKILL')`; `read_notes {task_id: T}`; `search {query: "op-sqlite"}`.
- **Esperado:** depois de 2, `read_notes` tem "App offline-first." **e** "React Native com SQLite
  (op-sqlite)." e não tem "A definir.". (3) `needs_confirmation`, nota igual. (4) nota igual depois
  do crash; `search` devolve T (prova que `notes_text` acompanhou).
- **P0 · Previsão hoje: passa · Harness: sim**

### E2E-NOT-02 — O que o agente grava com a task aberta não some quando o usuário digita

- **Regra:** o MCP é escritor de primeira classe das notas; "cross-screen freshness comes from the
  `tasks:refresh` event" (CORE-01, APP-01).
- **Passos:**
  1. "Planejar sprint 48" → T, com nota inicial "## Pauta\n- Revisar backlog".
  2. Na janela: navegar para `#/task/T`, aba Notas, esperar o editor mostrar "Revisar backlog".
  3. `write_notes {task_id: T, mode: "section", heading: "Decisões", markdown: "Adiar a migração do banco para a sprint 49."}`.
  4. Na janela: clicar no fim do editor e digitar " ok". Esperar 1 s (debounce de 400 ms).
  5. `read_notes {task_id: T}`.
- **Esperado:** a nota final contém "Adiar a migração do banco para a sprint 49." **e** " ok". (Se
  a correção escolher recusar o save em vez de fundir: o editor mostra o conflito e o banco mantém o
  texto do agente; o teste fixa a política adotada. Perder o trecho do agente em silêncio nunca é
  aceito.)
- **P0 · Previsão hoje: falha, o trecho do agente some (expõe CORE-01, APP-01) · Harness: H5**

### E2E-NOT-03 — `write_drawing` com a janela na bandeja grava JSON e PNG juntos

- **Regra:** "só então grava JSON e PNG juntos"; "as duas escritas não podem divergir" (CLAUDE.md,
  Desenho por task); APP-16.
- **Passos:** "Desenhar arquitetura do sync" → T. `write_drawing {task_id: T, elements: [retângulo "App", retângulo "Notion", seta entre os dois]}`
  (formato do `drawing_guide`). Logo depois da resposta, `restart('SIGKILL')`. `read_drawing {task_id: T}`.
- **Esperado:** a tool responde em menos de 20 s; `drawings/T.png` existe, começa com a assinatura
  PNG (`89 50 4E 47`) e tem mais de 1 KB; `tasks.drawing` não é nulo e contém os textos "App" e
  "Notion"; `read_drawing` devolve imagem e o resumo com os dois textos, também depois do crash.
- **P0 · Previsão hoje: incerta (APP-16 é plausível; se a renderização depender de pintura, falha por timeout) · Harness: sim + H1**

### E2E-NOT-04 — Dois agentes desenhando na mesma task ao mesmo tempo

- **Regra:** `mode=append` acrescenta; nenhuma escrita some (CORE-01: o MCP lê o desenho atual,
  espera a renderização assíncrona e grava por cima).
- **Passos:** T de NOT-03 (com 3 elementos). `Promise.all` de dois `write_drawing {task_id: T, mode: "append"}`:
  um com retângulo "Fila", outro com retângulo "Google".
- **Esperado:** `read_drawing` lista os textos "App", "Notion", "Fila" **e** "Google"; o PNG tem
  `mtime` igual ou posterior ao da última resposta.
- **P1 · Previsão hoje: provável falha, um dos dois some (expõe CORE-01, janela da renderização) · Harness: sim**

### E2E-NOT-05 — Aba Desenho aberta × `write_drawing` do MCP

- **Regra:** a mesma de NOT-02 para o desenho (CORE-01; limitação registrada em
  `docs/mcp-server.md`: "o próximo salvamento dela sobrescreve o que o MCP gravou").
- **Passos:** T com desenho. Na janela: abrir `#/task/T`, aba Desenho. `write_drawing append` com
  retângulo "Cache". Na janela: desenhar um traço (arrastar o mouse no canvas) e esperar o save.
  `read_drawing`.
- **Esperado:** o desenho final tem "Cache" e o traço do usuário (ou o conflito é mostrado e o que
  o agente gravou fica no banco).
- **P0 · Previsão hoje: falha (expõe CORE-01) · Harness: H5**

### E2E-NOT-06 — Esvaziar o desenho pela tela apaga o PNG; save atrasado não recria PNG de task apagada

- **Regra:** JSON e PNG não divergem (CORE-15).
- **Passos:**
  1. T com desenho e PNG. Pelo IPC da janela (`window.api`, canal `drawing:save`): salvar o
     desenho com zero elementos e `preview = null`.
  2. `delete_tasks {ids: [T]}` confirmado; em seguida, pelo IPC, `drawing:save` para T com um
     preview válido (o save com debounce que chega depois da exclusão).
- **Esperado:** (1) `drawings/T.png` não existe; `read_drawing` não serve imagem antiga. (2) o IPC
  recusa ou ignora; `drawings/T.png` não existe.
- **P1 · Previsão hoje: falha nos dois (expõe CORE-15) · Harness: H5**

### E2E-NOT-07 — Dois agentes anotando a mesma task em paralelo

- **Regra:** `mode=append` nunca perde conteúdo.
- **Passos:** "Retrospectiva do trimestre" → T. `Promise.all` de 10 `write_notes {mode: "append"}`,
  cada um com um parágrafo único ("Ponto 1: …" a "Ponto 10: …"). `read_notes`.
- **Esperado:** os dez parágrafos presentes, cada um uma vez; `task_history` com dez entradas
  `operation` de notas.
- **P1 · Previsão hoje: passa (a escrita é síncrona no main) · Harness: sim**

### E2E-NOT-08 — Página de caderno: notas, desenho e exclusão sem lixo

- **Regra:** "`notebookService.ts` concentra … exclusão (apaga PNGs…)"; PNG de página em
  `drawings/pages/<id>.png` (CLAUDE.md, Cadernos). Contraste com CORE-08 (task não apaga).
- **Passos:** `manage_notebooks` cria caderno "Estudos" e seção "Rust"; `create_page` "Ownership"
  com Markdown e subpágina "Borrow checker"; `write_drawing {page_id}` nas duas; `search_pages {query: "Ownership"}`;
  `delete_page` da página pai, sem token e com.
- **Esperado:** antes: dois PNG em `drawings/pages/`. Sem token: nada muda. Com token: as duas
  páginas somem do `list_notebooks`, os dois PNG não existem mais, `search_pages` devolve zero.
- **P1 · Previsão hoje: passa (depende de NOT-03) · Harness: sim + H1**

### E2E-NOT-09 — Apagar task apaga imagens das notas e o PNG do desenho

- **Regra:** "exclusão em cascata não deixa lixo; excluir apaga o conteúdo" (CORE-08).
- **Passos:** "Print do extrato bancário" → T. Pela janela (IPC de upload de imagem das notas, o
  caminho real do colar): anexar um PNG de 2 KB à nota. `write_drawing` em T.
  `delete_tasks {ids: [T]}` confirmado.
- **Esperado:** `notes-assets/` não tem mais o arquivo da imagem; `drawings/T.png` não existe;
  `note_assets` sem linha para T.
- **P1 · Previsão hoje: falha, os dois arquivos ficam (expõe CORE-08) · Harness: H5 para a imagem; só o PNG do desenho dá hoje (sim + H1)**

---

## 4. Backup e restauração

**Objetivo:** provar que o snapshot é completo e íntegro, que restaurar devolve exatamente o
estado do snapshot sem inventar tempo, e que falhas no meio não trocam dado bom por dado ruim.

**Pré-condições:** `backup-config.json` com `folder: <dir>/backups` gravado antes do `start` (H7;
a pasta escolhida pela tela usa diálogo nativo). Criar backup já é possível pelo MCP:
`integrations {action: "backup"}`. Restaurar **pelo app** só existe no IPC (`backup:restore`) e
termina em `relaunchApp()`, então precisa de H5 e H9. Restaurar pelo `scripts/ticktask-backup.sh`
(mesmo formato) roda com o app parado e cobre parte dos casos hoje (H10).

### E2E-BKP-01 — Snapshot completo com o app em uso

- **Regra:** CLAUDE.md, Backup: pasta `AAAA-MM-DD_HHMMSS/` com `ticktask.db` (via `db.backup()`),
  `notes-assets/`, `drawings/`, configs do Notion e do MCP, `MANIFEST.txt`; `gcal-config.json` fora
  (e `jira-config.json`, mesmo motivo).
- **Passos:** popular: 3 projetos, 20 tasks (uma com nota longa, uma com desenho via
  `write_drawing`, uma com timer ligado, uma recorrente), 1 página de caderno com desenho.
  Gravar `gcal-config.json` e `jira-config.json` fictícios em `userData`. `integrations {action: "backup"}`.
- **Esperado:** uma pasta nova com o padrão de nome; dentro, `ticktask.db` abre e
  `PRAGMA integrity_check` = `ok`, com 20 tasks e a nota longa byte a byte igual; `drawings/<id>.png`
  e `drawings/pages/<id>.png` idênticos aos originais (sha256); `MANIFEST.txt` presente e cada linha
  `sha256:` confere com o arquivo; `gcal-config.json` e `jira-config.json` ausentes; o app segue
  respondendo e o timer ligado continua com a mesma sessão aberta.
- **P0 · Previsão hoje: passa · Harness: H7 + H1 (ler o banco do snapshot)**

### E2E-BKP-02 — Restauração ponta a ponta pelo app

- **Regra:** "Restaurar fecha o banco, guarda os dados atuais em `userData/pre-restore-*/` e
  reinicia o app".
- **Passos:**
  1. Estado S1: "Declarar imposto de renda" (A, com nota "Recibos na pasta azul" e desenho),
     "Renovar CNH" (B). `integrations backup` → snapshot N.
  2. Estado S2: `delete_tasks [A]`; `update_task {id: B, name: "Renovar CNH (agendado)"}`;
     `create_task {name: "Trocar pneus"}` (C).
  3. Pelo IPC: `backup:restore(<pasta>/N)`. Esperar o app relançado responder no MCP.
- **Esperado:** A existe com a nota e `read_drawing` serve a imagem; B se chama "Renovar CNH"; C
  não existe; `userData/pre-restore-*/ticktask.db` existe e nele C existe e A não; o MCP voltou na
  mesma porta com o mesmo token; só um processo do app vivo.
- **P0 · Previsão hoje: passa · Harness: H5 + H9**

### E2E-BKP-03 — Restauração pelo script, com o app fechado (mesmo formato)

- **Regra:** "O formato é compartilhado com `scripts/ticktask-backup.sh`"; "mudar nomes ou rótulos
  do manifest exige mudar os dois".
- **Passos:** S1 e S2 de BKP-02. `stop()`.
  `TICKTASK_DATA_DIR=<userData> TICKTASK_BACKUP_ROOT=<dir>/backups scripts/ticktask-backup.sh restore <N>`
  (respondendo `s` à confirmação). `start()`. Depois o inverso: `stop()`, `ticktask-backup.sh` gera
  um snapshot, `start()`, e o app o aceita em `backup:inspect` (esta metade precisa de H5).
- **Esperado:** os mesmos de BKP-02 (A de volta com nota e desenho, B com o nome antigo, C fora,
  `pre-restore-*` com S2).
- **P0 · Previsão hoje: passa · Harness: H10 (primeira metade); H5 (segunda)**

### E2E-BKP-04 — Snapshot feito com timer ligado, restaurado dias depois

- **Regra:** o tempo registrado é o trabalhado (CORE-02, cenário A).
- **Passos:** "Escrever proposta comercial" → T, `work_session start`. `integrations backup` → N.
  `work_session pause`. `stop()`. No banco **do snapshot** N:
  `UPDATE time_entries SET start_time = <agora - 100 h> WHERE end_time IS NULL` (simula o snapshot de
  segunda restaurado na sexta; como o hash do `MANIFEST` muda, regravar a linha dele ou, depois da
  correção de CORE-10, usar relógio do sistema falso). Restaurar N (script ou IPC). `start()`.
  `timer status`; `feed list`; `timer stop T`.
- **Esperado:** mesmo critério de TAR-10: depois de restaurar, a sessão de 100 h não fica contando
  em silêncio; ou está fechada/cortada, ou há pergunta no Feed. `total_seconds` de T não ganha
  ~360 000 s sem aviso.
- **P0 · Previsão hoje: falha (expõe CORE-02) · Harness: H10 + H1**

### E2E-BKP-05 — Dois backups ao mesmo tempo

- **Regra:** "`createBackup` não roda duas vezes ao mesmo tempo".
- **Passos:** banco com volume (200 tasks com nota, 20 desenhos). `Promise.allSettled` de dois
  `integrations {action: "backup"}`. Em seguida um terceiro, sozinho.
- **Esperado:** exatamente um dos dois primeiros dá certo e o outro devolve "Um backup já está em
  andamento"; uma pasta nova só, íntegra (critérios de BKP-01); o terceiro dá certo (a trava foi
  solta).
- **P1 · Previsão hoje: passa · Harness: H7 + H1**

### E2E-BKP-06 — Snapshot incompleto ou adulterado é recusado antes de mexer nos dados

- **Regra:** "restauração não troca dados bons por um snapshot incompleto" (CORE-10).
- **Passos:** snapshot N de um banco com imagem nas notas e desenho. Três cópias estragadas:
  (a) `ticktask.db` truncado em 4 KB; (b) `drawings/` removida; (c) um arquivo de `notes-assets/`
  com 1 byte trocado. Para cada uma: `backup:inspect` e `backup:restore`.
- **Esperado:** as três recusadas com mensagem que diz o que falta; nenhuma pasta `pre-restore-*`
  criada; o app continua no ar com os dados atuais (o MCP responde, mesma contagem de tasks); um
  `integrations backup` depois da recusa funciona (a trava de `lockBackups` foi solta).
- **P1 · Previsão hoje: (a) passa; (b) e (c) falham, restauram e somem com as pastas (expõe CORE-10) · Harness: H5 + H9**

### E2E-BKP-07 — Restaurar logo depois de editar: reinício limpo

- **Regra:** restauração não deixa trabalho assíncrono tocar o banco fechado (CORE-12, APP-17).
- **Passos:** task ligada ao Jira (`jira_key` gravado por `sql`, config do Jira apontando para o
  servidor falso) com a tela aberta; `write_notes` (dispara o push com debounce de 2 s);
  imediatamente `backup:restore(N)`.
- **Esperado:** o app relança sozinho e responde no MCP; o log do app não tem
  "database connection is not open" nem diálogo de erro; o estado é o do snapshot; não sobrou
  processo antigo nem PTY/Handy órfão.
- **P1 · Previsão hoje: provável falha (expõe CORE-12, APP-17) · Harness: H5 + H6 + H9**

### E2E-BKP-08 — Backup automático: um por dia, poda só dos automáticos

- **Regra:** "cria um snapshot quando a pasta não tem nenhum de hoje"; "só eles são podados
  (guarda 14); backup manual nunca é apagado".
- **Passos:** pasta de backups com 14 pastas automáticas antigas (nomes de 14 dias atrás em
  diante, listadas em `autoSnapshots`) e 2 manuais mais antigas ainda. Ligar `autoBackup` em
  `app_prefs` (`sql`). `start()`; esperar a conferência; `restart()`.
- **Esperado:** nasce exatamente um snapshot de hoje; a automática mais antiga some; as 2 manuais
  ficam; `backup-config.json` lista 14 nomes; depois do `restart` não nasce um segundo de hoje.
- **P1 · Previsão hoje: passa · Harness: H7; se a conferência só roda na hora cheia e não na abertura, precisa de gatilho (H8)**

---

## 5. Ciclo do app

**Objetivo:** provar que o app abre, fecha e se recupera sem deixar o usuário sem saída: banco
inválido, saída com processos filhos, segunda instância, renderer morto.

**Pré-condições:** as da área 1. Vários cenários precisam subir o processo sem esperar o MCP (H2) e
olhar janelas (H5).

### E2E-APP-01 — Banco inválido na abertura: aviso e saída, nunca processo zumbi

- **Regra:** local-first: banco corrompido precisa de aviso e de caminho de recuperação (CORE-03,
  APP-06).
- **Passos:**
  1. App com 5 tasks; `stop()`. Gravar 64 KB de bytes aleatórios em `ticktask.db` (guardar o
     original). Subir o app sem esperar o MCP; observar por 15 s.
  2. Com esse processo ainda como estiver, lançar o app de novo (segunda tentativa do usuário).
  3. Matar o que sobrou, devolver o banco original, `start()`.
- **Esperado:** (1) em até 15 s, **ou** o processo saiu com código ≠ 0 e mensagem de banco inválido
  no stderr, **ou** existe uma janela visível de erro oferecendo restaurar backup (H5). Nunca:
  processo vivo sem janela e sem MCP. (2) a segunda tentativa tem o mesmo resultado visível, não
  sai calada. (3) o app abre com as 5 tasks.
- **P0 · Previsão hoje: falha em (1) e (2): processo vivo, sem janela, segurando a trava (expõe CORE-03, APP-06) · Harness: H2 (+ H5 para a janela)**

### E2E-APP-02 — Instância única: a segunda sai e a primeira continua dona do banco e da porta

- **Regra:** "Uma segunda instância abriria o mesmo SQLite e disputaria a porta do MCP"
  (`index.ts`); `secondInstanceAction`: `--quick-capture` → captura; `--hidden` → nada; sem flag →
  mostra a janela.
- **Passos:** app no ar com a task "Sessão em andamento" e timer ligado. Lançar três vezes o mesmo
  binário com o mesmo `TICKTASK_USER_DATA`: com `--hidden`; sem flag; com `--quick-capture`.
- **Esperado:** cada segunda instância termina em até 5 s com código 0; o PID da primeira não muda;
  o MCP responde na mesma porta durante e depois; a sessão aberta é a mesma (I1); `integrity_check`
  `ok`. Com H5: sem flag, a janela principal fica visível; com `--quick-capture`, existe uma janela
  em `#/quick-capture`; com `--hidden`, nenhuma janela nova.
- **P0 · Previsão hoje: passa · Harness: H3 (+ H5 para as janelas)**

### E2E-APP-03 — "Sair" mata os processos filhos e fecha o banco limpo

- **Regra:** `before-quit`: mata PTYs, Handy e runner, fecha o banco (CLAUDE.md; "As sessões morrem
  no `before-quit`").
- **Passos:** workflow de um passo com prompt `DORMIR` (Claude falso dorme 60 s); `run_workflow`;
  esperar o passo rodar e pegar o PID em `calls()`. Com H5: abrir um terminal embutido numa task
  (`window.api`) rodando `sleep 300` e pegar o PID do PTY. `stop('SIGTERM')`.
- **Esperado:** em até 5 s o processo do app saiu; `isAlive(pid)` falso para o Claude falso e para
  o `sleep`; não existem `ticktask.db-wal` com conteúdo pendente (ou, reabrindo, `integrity_check` =
  `ok`); no `start()` seguinte a execução está `falhou` e não há item duplicado no Feed.
- **P0 · Previsão hoje: passa · Harness: sim para o passo de workflow; H5 para o PTY**

### E2E-APP-04 — Crash no meio de uma rajada de escritas: o que foi confirmado está lá

- **Regra:** WAL + transações: resposta de sucesso significa dado gravado; nada pela metade.
- **Passos:** disparar em sequência 200 `create_task {name: "Item importado <n>", tags: ["importacao"], subtasks: [{name: "conferir"}]}`
  guardando os ids das que **responderam**. Aos ~300 ms, `stop('SIGKILL')`. `start()`.
- **Esperado:** `PRAGMA integrity_check` = `ok` e `PRAGMA foreign_key_check` vazio; toda task cujo
  `create_task` respondeu existe, com a tag e a subtarefa; nenhuma task sem a subtarefa dela
  (criação atômica) e nenhuma subtarefa com pai inexistente (I4); o app abre em tempo normal.
  Repetir com `SIGTERM`.
- **P1 · Previsão hoje: provável passa; a atomicidade task + subtarefa não foi conferida · Harness: sim + H1**

### E2E-APP-05 — Renderer morto: uma queda recupera; quedas em série avisam

- **Regra:** "`rendererGuard.ts` recarrega a janela cujo renderer morreu (até 3 vezes por minuto)…
  e avisa o renderer (`app:rendererRecovered`)"; desistir em silêncio é o achado APP-22.
- **Passos:**
  1. Timer ligado em "Escrever relatório mensal". No main: `webContents.forcefullyCrashRenderer()`
     da janela principal. Esperar recarregar. `write_drawing` numa task.
  2. Repetir a queda 4 vezes em 30 s.
- **Esperado:** (1) a janela recarrega em até 5 s; o MCP nunca parou; a sessão aberta é a mesma;
  `write_drawing` funciona (o renderer voltou de verdade). (2) depois da quarta queda existe um
  aviso ao usuário (item no Feed de origem `sistema` ou diálogo) e o MCP segue respondendo.
- **P1 · Previsão hoje: (1) passa; (2) falha, janela morta sem aviso (expõe APP-22) · Harness: H5**

### E2E-APP-06 — Timer iniciado pelo agente com a janela na bandeja mostra o float

- **Regra:** com timer rodando e a janela principal fechada, o float mostra o tempo (APP-14).
- **Passos:** app com `--hidden`. `work_session start` em "Deploy da sexta". Consultar no main as
  janelas.
- **Esperado:** existe uma janela em `#/float` com `isVisible() === true` e uma linha para a task;
  depois de `work_session pause`, ela some. (A contagem de segundo em segundo é validação visual do
  usuário, fora do teste.)
- **P1 · Previsão hoje: falha, float não aparece (expõe APP-14) · Harness: H5**

### E2E-APP-07 — Aviso de prazo não repete ao reabrir o app

- **Regra:** "`dedupe_key` … prazos levam a data do dia (o app reiniciado não avisa de novo)"
  (CLAUDE.md, Feed).
- **Passos:** `create_task {name: "Entregar declaração do MEI", due_date: <hoje>}`;
  `create_task {name: "Pagar boleto do condomínio", due_date: <amanhã>}`. `restart()` três vezes,
  esperando a varredura de cada abertura.
- **Esperado:** `feed {action: "list"}` tem exatamente um item de origem `prazo` para cada task (o
  do dia e o da véspera), com `task_id` certo; marcar um como lido e reiniciar não cria outro.
- **P1 · Previsão hoje: passa · Harness: sim**

### E2E-APP-08 — Schema: abertura repetida é idempotente e banco antigo migra

- **Regra:** migrações inline; `ensureStatusChangedAt`/`ensureMilestoneSchema` recriam gatilhos
  depois de um rebuild (CLAUDE.md, Database); CORE-16.
- **Passos:**
  1. Banco novo: `start()`, `restart()` duas vezes. Ler `sqlite_master`.
  2. Fixture: um `ticktask.db` de versão antiga (antes do status `someday` e de
     `note_assets.page_id`) com 10 tasks, 3 sessões de tempo e 2 dependências; pôr em `userData` e
     `start()`.
- **Esperado:** (1) o conjunto de tabelas, índices e gatilhos é idêntico nas três aberturas; os
  quatro gatilhos de status e `tasks_milestone_follows_project` existem; `foreign_key_check` vazio.
  (2) o app abre; as 10 tasks, as sessões e as dependências estão lá; `update_task {status: "someday"}`
  funciona (o CHECK foi alargado); os gatilhos existem (um `update_task` de status gera evento).
- **P1 · Previsão hoje: (1) passa; (2) sem previsão · Harness: H1; (2) precisa da fixture de banco antigo**

---

## 6. Integrações (Notion, Google Calendar, Jira) sem rede real

**Objetivo:** provar filas, ausência de laço, exclusões e o comportamento sob falha da API, sem
tocar em serviço real.

**Pré-condições e limite do código hoje:** não existe base de URL configurável.

- **Notion:** `notion.ts` cria `new Client({ auth })` (duas vezes). O SDK aceita `baseUrl`, mas o
  código não passa.
- **Jira:** `jiraApi.ts` monta `https://${deps.site}`. O `site` vem do `jira-config.json`, então dá
  para apontar para um host que recusa conexão (falha de rede), mas não para um servidor HTTP falso
  (o esquema `https` é fixo).
- **Google:** URLs fixas (`googleapis.com/calendar/v3`, `oauth2.googleapis.com/token`,
  `accounts.google.com`).

**Mudança necessária (H6):** três variáveis lidas só quando o app **não** está empacotado
(`!app.isPackaged`), para não virarem superfície de ataque na instalação real:
`PAMIS_E2E_NOTION_URL` (passada como `baseUrl` ao `Client`), `PAMIS_E2E_JIRA_URL` (substitui
`https://${site}` em `createJiraApi`) e `PAMIS_E2E_GOOGLE_URL` (prefixo da API do Calendar e do
endpoint de token). Com elas, o harness sobe um servidor HTTP local que grava cada requisição
(método, caminho, corpo, instante) e responde por roteiro (atraso, status, corpo).

**Credenciais:** dá para pré-gravar sem `safeStorage`: `jira-config.json` e `gcal-config.json`
aceitam token em texto com `tokenEncrypted: false`; `notion-config.json` já é texto puro (H7).

### E2E-INT-01 — Jira fora do ar: a importação falha com aviso único e o app segue inteiro

- **Regra:** erro de sync "vale um por integração por hora" (`syncErrorFeedInput`); falha de
  integração não trava o app.
- **Passos:** `jira-config.json` com `site: "127.0.0.1:9"` (conexão recusada), e-mail e token
  fictícios. Duas tasks locais com `jira_key` (`sql`: "CONN-101", "CONN-102").
  `integrations {action: "jira_import"}` três vezes seguidas. `update_task` numa das tasks.
- **Esperado:** cada import devolve erro em poucos segundos (não pendura); `feed list` tem
  exatamente **um** item de origem `integracao` sobre o Jira; as duas tasks inalteradas; o
  `update_task` funciona; uma quarta importação não devolve `null` mudo por causa de uma anterior
  presa.
- **P1 · Previsão hoje: passa · Harness: H7 (a conferir: se o campo `site` é validado antes de chamar)**

### E2E-INT-02 — Notion: criar a task e iniciar a sessão em seguida gera uma página só

- **Regra:** uma task = uma página no Notion (APP-02; o fluxo `create_task` → `work_session start`
  é o padrão das instruções do MCP).
- **Passos:** Notion falso com 300 ms de atraso por chamada, auto-sync ligado, `databaseId`
  gravado. `create_task {name: "Comprar presente da Ana"}` e, sem esperar, `work_session start`.
  Esperar o servidor ficar ocioso por 2 s.
- **Esperado:** exatamente um `POST /v1/pages` com "ID Local" = id da task; o estado final da página
  (última requisição) tem status correspondente a `executando`.
- **P0 · Previsão hoje: falha, dois `POST` (expõe APP-02) · Harness: H6 + H7**

### E2E-INT-03 — Notion: erro de validação de uma task não desliga a integração

- **Regra:** falha de uma task não derruba a integração (APP-03).
- **Passos:** o falso responde `400 validation_error` para a página da task "Contexto, com vírgula"
  e 200 para o resto. Criar essa task; depois `create_task {name: "Task saudável"}`.
- **Esperado:** `notion-config.json` ainda tem `databaseId`; a "Task saudável" gera `POST /v1/pages`;
  existe um item no Feed sobre o erro da primeira.
- **P0 · Previsão hoje: falha, `databaseId` apagado e nada mais sincroniza (expõe APP-03) · Harness: H6 + H7**

### E2E-INT-04 — Notion: limite de taxa na busca não vira página duplicada

- **Regra:** erro na busca não é "não existe" (APP-10).
- **Passos:** task já sincronizada (página P1 existe no falso). O falso passa a responder `429` na
  consulta do banco. `update_task {name: "Comprar presente da Ana (livro)"}`. Depois o falso volta
  ao normal e a task é alterada de novo.
- **Esperado:** durante o `429`: nenhum `POST /v1/pages`; erro no Feed. Depois: um `PATCH` em P1,
  nenhuma página nova.
- **P1 · Previsão hoje: falha, cria segunda página (expõe APP-10) · Harness: H6 + H7**

### E2E-INT-05 — Notion: apagar pelo MCP arquiva as páginas, como a tela faz

- **Regra:** paridade IPC × MCP na exclusão (CORE-07).
- **Passos:** três tasks sincronizadas, uma delas com subtarefa também sincronizada.
  `delete_tasks {ids: [as 3]}` confirmado. Em outro arquivo de teste, o mesmo pelo IPC
  (`task:bulkDelete`, H5) como referência.
- **Esperado:** o falso recebe o arquivamento (`PATCH` com `archived: true`) das quatro páginas nos
  dois caminhos.
- **P1 · Previsão hoje: falha pelo MCP, zero chamadas (expõe CORE-07) · Harness: H6 + H7 (H5 para a referência IPC)**

### E2E-INT-06 — Notion: task do Jira só vai com o opt-in

- **Regra:** "Tasks com `jira_key` só vão ao Notion com o opt-in ligado: todo caminho … filtra com
  `jiraNotionFilter()`".
- **Passos:** auto-sync do Notion ligado, opt-in do Jira desligado. Task "CONN-210 Ajustar
  telemetria" com `jira_key`; task local "Comprar café". Alterar as duas; `integrations notion_sync`
  na primeira; `bulk_update_tasks` com as duas. Ligar o opt-in e alterar de novo.
- **Esperado:** antes do opt-in, nenhuma requisição ao Notion cita o id da task do Jira; a local
  sincroniza. Depois, a do Jira gera um `POST /v1/pages`.
- **P1 · Previsão hoje: passa · Harness: H6 + H7**

### E2E-INT-07 — Google: eventos determinísticos, fila por task e exclusão

- **Regra:** ids `tick{taskId}s`/`tick{taskId}d`/`tick{taskId}b{blockId}`; "Task apagada ou
  desmarcada = conjunto vazio = eventos apagados"; `gcalSyncQueue.ts` serializa por task.
- **Passos:** `create_task {name: "Dentista", scheduled_date: "2026-12-15", scheduled_time: "14:00", scheduled_end_time: "15:00", due_date: "2026-12-16"}`
  → T; `integrations {action: "gcal_sync", task_id: T, enabled: true}`. Dez `update_task` seguidos
  trocando o horário (14:00 → 14:10 → …). `work_session finish`. `integrations gcal_sync enabled: false`.
  Religar e `delete_tasks [T]`.
- **Esperado:** o falso nunca tem duas requisições de T em voo ao mesmo tempo; o estado final dos
  eventos `tick<T>s` (com hora, no último horário enviado) e `tick<T>d` (dia inteiro)
  bate com a task; depois do `finish` o título começa com `✓ `; desligar apaga os dois eventos;
  apagar a task apaga os dois eventos; a descrição é `Pamis #<T>`.
- **P0 · Previsão hoje: passa · Harness: H6 + H7**

### E2E-INT-08 — Google: exclusão que falha não deixa evento órfão para sempre

- **Regra:** eventos de task apagada são apagados (APP-09).
- **Passos:** T sincronizada com dois eventos. O falso responde `500` aos `DELETE`.
  `delete_tasks [T]` confirmado. O falso volta ao normal. `restart()` e esperar 30 s.
- **Esperado:** a exclusão local acontece mesmo com o erro (não trava); depois que o serviço volta,
  os dois `DELETE` são refeitos (na abertura ou na próxima sincronização) e o falso fica sem
  eventos de T.
- **P1 · Previsão hoje: falha, eventos ficam (expõe APP-09) · Harness: H6 + H7**

### E2E-INT-09 — Jira: importação por upsert, status independente e hierarquia

- **Regra:** upsert por `tasks.jira_key`; "Status do Jira e status da task são independentes";
  hierarquia do Jira não vira `parent_task_id` (CLAUDE.md, Jira).
- **Passos:** o falso serve o épico CONN-300 e as stories CONN-301 e CONN-302 (pai CONN-300),
  atribuídas ao usuário. `jira_import` duas vezes. `work_session start` + `finish` na task da
  CONN-301. O falso muda CONN-301 para "In Review" e o resumo para "Ajustar retry (v2)".
  `jira_import`.
- **Esperado:** três tasks, não seis; nenhuma com `parent_task_id`; `jira_parent_key = 'CONN-300'`
  nas duas stories; depois da terceira importação a CONN-301 continua `finalizada` localmente, com
  `jira_status = 'In Review'` e nome novo; o falso não recebeu nenhuma transição.
- **P1 · Previsão hoje: passa · Harness: H6 + H7**

### E2E-INT-10 — Jira: descrição ↔ notas sem laço

- **Regra:** `jira_desc_hash`/`jira_notes_hash` "evitam laço"; salvar notas envia a descrição com
  debounce (cobre o MCP via `autoSyncTask`).
- **Passos:** importar CONN-400 com descrição "Critérios: A e B". Esperar 5 s. `write_notes {mode: "append", markdown: "Critério C acordado com o PO."}`.
  Esperar 5 s. `jira_import` duas vezes.
- **Esperado:** depois da importação: `read_notes` tem "Critérios: A e B" e o falso recebeu **zero**
  `PUT` de descrição. Depois do `write_notes`: exatamente **um** `PUT` na CONN-400 com A, B e C.
  Depois das duas importações: nenhum `PUT` novo e as notas não mudaram.
- **P0 · Previsão hoje: passa · Harness: H6 + H7**

### E2E-INT-11 — Jira: descrição editada por um colega não é sobrescrita pelas notas locais

- **Regra:** "Se a descrição mudou no Jira, ela vence" (APP-04).
- **Passos:** CONN-400 sincronizada. O falso troca a descrição para "Critérios: A, B e D (revisado
  pela Marina)". Antes de qualquer importação: `write_notes {mode: "append", markdown: "Nota local."}`.
  Esperar 5 s. `jira_import`.
- **Esperado:** o falso não recebe `PUT` que remova "D (revisado pela Marina)"; depois da
  importação as notas locais têm o texto da Marina; a "Nota local." não some em silêncio (fica nas
  notas ou vira aviso no Feed, conforme a política da correção).
- **P0 · Previsão hoje: falha, o `PUT` sobrescreve a descrição da Marina (expõe APP-04) · Harness: H6 + H7**

### E2E-INT-12 — Jira: worklog enviado uma vez, mesmo fechando o app no meio

- **Regra:** "`time_entries.jira_worklog_id` é o que impede envio duplo"; sessão ≥ 1 min (APP-07).
- **Passos:**
  1. `worklogSince` no passado. Task CONN-500 com timer; `stop()`; `sql` recua o `start_time` em 25
     min; `start()`; `timer stop`. Esperar o `POST` do worklog. `restart()`.
  2. Outra sessão de 25 min; o falso atrasa 2 s a resposta do `POST`; 500 ms depois do `timer stop`,
     `stop('SIGTERM')`. `start()` e esperar 10 s.
- **Esperado:** (1) um `POST .../worklog` com ~1500 s; `jira_worklog_id` preenchido; nenhum segundo
  `POST` depois do `restart`. (2) no total, **um** worklog criado no falso para a segunda sessão
  (o falso conta os `POST` aceitos) e `jira_worklog_id` preenchido.
- **P0 · Previsão hoje: (1) passa; (2) provável falha, dois `POST` (expõe APP-07) · Harness: H6 + H7 + H1**

### E2E-INT-13 — Jira: zerar o tempo apaga todos os worklogs, mesmo com um erro no meio

- **Regra:** "`task:reset` captura esses ids antes de apagar as sessões e depois os apaga no Jira"
  (APP-08).
- **Passos:** CONN-500 com três sessões e `jira_worklog_id` 9001, 9002, 9003 (`sql`). O falso
  responde `404` ao `DELETE` do 9001. `time_entries {action: "reset", task_id}` confirmado. Variante:
  o falso recusa conexão em todos; depois volta; `restart()`.
- **Esperado:** o falso recebe os três `DELETE` (o 404 não interrompe). Na variante: depois que o
  serviço volta, os três `DELETE` são refeitos.
- **P1 · Previsão hoje: falha, para no primeiro erro e esquece os ids (expõe APP-08) · Harness: H6 + H7**

### E2E-INT-14 — Jira: task importada e apagada não volta sozinha

- **Regra:** exclusão do usuário é respeitada (APP-18).
- **Passos:** importar CONN-600 e CONN-601. `delete_tasks` da CONN-600, confirmado. `jira_import`
  duas vezes.
- **Esperado:** só a CONN-601 existe localmente (ou a CONN-600 volta **uma** vez com aviso
  explícito, se for essa a política; reaparecer calada a cada ciclo não é aceito).
- **P1 · Previsão hoje: falha, CONN-600 reaparece (expõe APP-18) · Harness: H6 + H7**

### E2E-INT-15 — Serviço que aceita a conexão e não responde não prende a fila

- **Regra:** chamadas de rede têm tempo limite; "Importar agora" nunca fica mudo (APP-19).
- **Passos:** o Jira falso aceita e nunca responde. `integrations jira_import`; 20 s depois, outro.
  Idem com o Google falso e um `update_task` de task com `gcal_sync`, seguido de outro `update_task`.
- **Esperado:** a primeira chamada falha com erro de tempo limite em prazo definido (≤ 30 s) e vira
  item no Feed; a segunda não devolve `null` calado; o segundo `update_task` responde na hora (a
  fila do Google não segura a escrita local).
- **P2 · Previsão hoje: falha no prazo (expõe APP-19) · Harness: H6 + H7**

---

## Rastreabilidade: achado → cenário

| Achado | Cenário(s) | Observação |
| --- | --- | --- |
| CORE-01 | NOT-02, NOT-04, NOT-05 | NOT-04 roda no harness atual |
| CORE-02 | TAR-10, BKP-04 | política (cortar × perguntar) a decidir |
| CORE-03 | APP-01 | |
| CORE-04 | TAR-07 | |
| CORE-05 | TAR-14 | |
| CORE-06 | TAR-06 | |
| CORE-07 | INT-05 | precisa do Notion falso |
| CORE-08 | NOT-09 | `pre-restore-*` sem poda: unit (`planPreRestorePrune`) |
| CORE-09 | TAR-09 | |
| CORE-10 | BKP-06 | |
| CORE-11 | TAR-15, TAR-05 | exceção no meio de "finalizar pai": unit com `node:sqlite` |
| CORE-12 | BKP-07 | |
| CORE-13 | TAR-13 | |
| CORE-14 | TAR-12, TAR-05 | reabrir pai finalizado ao abrir sessão na filha: unit de tool |
| CORE-15 | NOT-06 | |
| CORE-16 | APP-08 | erro engolido em `ALTER`: unit com `ensureCoreSchema` |
| CORE-17 | — | fora do e2e: a data no passado é comportamento documentado ("calendário fixo"); a lista de campos copiados é decisão do usuário, e depois vira unit |
| CORE-18 | TAR-02, TAR-16 e os invariantes I1–I3 | `task:addManualTime` sem validação: unit de schema |
| CORE-19 | — | fora do e2e (exige horas de relógio); unit do `dedupe_key` |
| CORE-20 | INT-05 (parte) | tabela de efeitos IPC × MCP: unit do serviço extraído |
| CORE-21 | MCP-08, MCP-01, MCP-02 | segredo em texto puro no backup: unit de `backupPlan` |
| APP-01 | NOT-02, NOT-05 | |
| APP-02 | INT-02 | |
| APP-03 | INT-03 | |
| APP-04 | INT-11 | |
| APP-05 | TAR-10 | suspensão do computador: unit da regra + `powerMonitor` |
| APP-06 | APP-01, MCP-10 | |
| APP-07 | INT-12 | |
| APP-08 | INT-13 | |
| APP-09 | INT-08 | |
| APP-10 | INT-04 | |
| APP-11 | — | captura rápida e contextos sem sync: Playwright + Notion falso, depois de H5 e H6; não escrito aqui |
| APP-12 | — | falha de save sem aviso: unit jsdom (não há como provocar a falha de forma honesta no e2e) |
| APP-13 | — | corpo do Notion ao sair da tela: Playwright + Notion falso, depois de H5 e H6 |
| APP-14 | APP-06 | contagem do float: validação visual do usuário |
| APP-15 | TAR-15, NOT-06 | |
| APP-16 | NOT-03 | |
| APP-17 | BKP-07, BKP-02 | falha no primeiro laço do `restoreSnapshot`: unit com `mkdtempSync` |
| APP-18 | INT-14 | |
| APP-19 | INT-15, INT-01 | |
| APP-20 | — | `replacePageBody`: unit com cliente falso |
| APP-21, 23–27 | — | unit, guarda estática ou Playwright de UI; fora deste documento |
| APP-22 | APP-05 | |

Cenários sem achado (protegem regra que hoje funciona): TAR-01, 02, 03, 04, 08, 11, 16, 17;
MCP-01 a 07, 09, 10; NOT-01, 07, 08; BKP-01, 02, 03, 05, 08; APP-02, 03, 04, 07; INT-01, 06, 07,
09, 10.

## O que o harness precisa ganhar

| # | Helper | Para quê | Tamanho | Mexe em `src/`? |
| --- | --- | --- | --- | --- |
| H1 | `query(sql): Json[]` — leitura do `ticktask.db` (ou de um banco de snapshot) pelo mesmo `better-sqlite3` sob `ELECTRON_RUN_AS_NODE`, em modo `readonly`, com o app no ar (WAL permite) | conferir valor exato no banco; `assertTimeInvariants()` (I1–I4) em cima dele | pequeno | não |
| H2 | `spawnRaw(args?)` — sobe o app sem esperar o MCP e devolve `{ pid, exited: Promise<code>, log() }` | APP-01, MCP-10 (2) | pequeno | não |
| H3 | `secondInstance(args)` — mesmo `env`, devolve o código de saída | APP-02 | pequeno | não |
| H4 | `bridge()` — sobe `userData/mcp-bridge.js` com `ELECTRON_RUN_AS_NODE=1`, fala JSON-RPC por stdin/stdout | MCP-07, MCP-08 | pequeno | **sim para MCP-08 (1):** `launchApp` da ponte roda `process.execPath --hidden`, que fora do app empacotado é o Electron sem a pasta do app; precisa aceitar os argumentos do app (ex.: `PAMIS_BRIDGE_APP_ARGS`, só fora do empacotado) ou o cenário roda só contra o `.deb` |
| H5 | Playwright no Electron (`_electron.launch` com o mesmo `env`): `mainPage()`, `goto(rota)` por hash, `ipc(fn)` = `page.evaluate` sobre `window.api`, `main(fn)` = `electronApp.evaluate` (janelas visíveis, `forcefullyCrashRenderer`, troca de `dialog.*`), opção `hidden: false` | NOT-02, 05, 06, 09; BKP-02, 06, 07; APP-01 (janela), 02 (janelas), 03 (PTY), 05, 06; MCP-06; INT-05 (referência) | grande (dependência nova, config própria; detalhes em `analise/c-integracoes-ciclo-renderer.md`, seção 4) | não, salvo `data-testid` no editor e nas abas |
| H6 | Servidores HTTP falsos de Notion, Jira e Google com gravação de requisições e respostas por roteiro (atraso, status, nunca responder) + variáveis `PAMIS_E2E_NOTION_URL`, `PAMIS_E2E_JIRA_URL`, `PAMIS_E2E_GOOGLE_URL` | INT-02 a INT-15, BKP-07 | médio | **sim:** `notion.ts` (passar `baseUrl` ao `Client`), `jiraApi.ts`/`jira.ts` (base no lugar de `https://${site}`), `googleCalendarApi.ts`/`googleOAuth.ts`/`googleCalendar.ts` (prefixo); todas lidas só com `!app.isPackaged` |
| H7 | `e2eApp({ files })` — arquivos de `userData` gravados antes do primeiro `start` (`backup-config.json`, `notion-config.json`, `jira-config.json` e `gcal-config.json` com `tokenEncrypted: false`) e chaves extras no `mcp-config.json` (`codeMode`, `codeModePermission`) | MCP-05; BKP-01, 05, 08; INT-* | pequeno | não |
| H8 | Gatilho do backup automático sem esperar a hora cheia, **se** a conferência não rodar na abertura (a conferir em `startAutoBackupScheduler`) | BKP-08 | pequeno | talvez (intervalo por variável, só fora do empacotado) |
| H9 | Seguir o `relaunchApp()`: depois de `backup:restore` o processo novo não é filho do harness; achar o PID (por `TICKTASK_USER_DATA` em `/proc/<pid>/environ`), adotar para o `stop()` e esperar o MCP | BKP-02, 06, 07 | médio | não |
| H10 | `backupScript(cmd, args)` — roda `scripts/ticktask-backup.sh` com `TICKTASK_DATA_DIR`/`TICKTASK_BACKUP_ROOT` e responde `s` ao prompt | BKP-03, BKP-04 | pequeno | não |
| — | Fixture `e2e/fixtures/ticktask-antigo.db` (banco de versão antiga) | APP-08 (2) | pequeno | não |

Ordem sugerida: H1 e H7 primeiro (destravam quase todos os cenários das áreas 1 e 2 e o backup pelo MCP);
depois H2/H3/H10 (ciclo e restauração pelo script); H6 (toda a área 6); H5 e H9 por último, porque
são os mais caros e cobrem os cenários de tela e a restauração pelo app.

## Resumo

| Área | Cenários | P0 | P1 | P2 | Devem falhar hoje | Rodam com o harness atual (com H1) |
| --- | --- | --- | --- | --- | --- | --- |
| 1. Tarefas, status e tempo | 17 | 6 | 11 | 0 | 9 (TAR-05, 06, 07, 09, 10, 12, 13, 14, 15) | 17 |
| 2. Servidor MCP | 10 | 2 | 7 | 1 | 1 (MCP-08, parte 2) | 6 (MCP-01, 02, 03, 04, 09, 10 parte 1) |
| 3. Notas e desenho | 9 | 4 | 5 | 0 | 5 (NOT-02, 04, 05, 06, 09) | 5 (NOT-01, 03, 04, 07, 08) |
| 4. Backup e restauração | 8 | 4 | 4 | 0 | 3 (BKP-04, 06, 07) | 0 (todos pedem ao menos H7) |
| 5. Ciclo do app | 8 | 3 | 5 | 0 | 3 (APP-01, 05 parte 2, 06) | 4 (APP-03 parcial, 04, 07, 08 parte 1) |
| 6. Integrações | 15 | 6 | 8 | 1 | 10 (INT-02, 03, 04, 05, 08, 11, 12 parte 2, 13, 14, 15) | 0 (INT-01 pede H7; o resto, H6) |
| **Total** | **67** | **25** | **40** | **2** | **31** | **32** |

## Implementação

Rodar: `node scripts/run-tests.mjs e2e -- e2e/<arquivo>.test.ts` (com `--coverage`, a cobertura V8
do processo main vai para `coverage/e2e/coverage-final.json`). Teste vermelho leva o achado entre
colchetes e fica vermelho até a correção; onde o usuário decidiu a política
(`docs/estabilidade/decisoes.md`), o teste afirma a regra escolhida.

Helpers novos em `e2e/harness.ts`: `query` (H1), `e2eApp({ files, mcpConfig, env })` (H7),
`spawnRaw` (H2), `secondInstance` (H3), `bridge` (H4, cliente em `e2e/bridge.ts`), `backupScript`
(H10), `call` (resposta sem lançar), `timeInvariantViolations` (I1–I4) e `drawingWindowReady`.
Servidor HTTP falso em `e2e/fakeHttp.ts` (H6); `src/main/e2eOverride.ts` lê
`PAMIS_E2E_NOTION_URL`, `PAMIS_E2E_JIRA_URL` e `PAMIS_E2E_GOOGLE_URL` só com `app.isPackaged === false`.

| Cenário | Arquivo › teste | Estado |
| --- | --- | --- |
| TAR-01 | `tarefas.test.ts` › E2E-TAR-01 | verde |
| TAR-02 | `tarefas.test.ts` › E2E-TAR-02 | verde (início repetido recusado com `app_state` conta como certo; depois do restart só exige uma sessão aberta, pela decisão de CORE-02) |
| TAR-03 | `tarefas.test.ts` › E2E-TAR-03 | verde |
| TAR-04 | `tarefas.test.ts` › E2E-TAR-04 | verde |
| TAR-05 | `tarefas.test.ts` › E2E-TAR-05 | verde (o trecho do timer está em TAR-12) |
| TAR-06 | `tarefas.test.ts` › [CORE-06] E2E-TAR-06 | vermelho [CORE-06] (decisão: dependência pai↔filha recusada) |
| TAR-07 | `tarefas.test.ts` › E2E-TAR-07 (três casos) | vermelho [CORE-04] nos três |
| TAR-08 | `tarefas.test.ts` › E2E-TAR-08 | verde |
| TAR-09 | `tarefas.test.ts` › E2E-TAR-09 (duas variantes) | vermelho [CORE-09] nas duas |
| TAR-10 | `tarefas.test.ts` › E2E-TAR-10 (crash e Sair) | vermelho [CORE-02] nos dois (decisão: cortar no último sinal de vida + aviso no Feed) |
| TAR-11 | `tarefas.test.ts` › E2E-TAR-11 | verde (não exige a sessão aberta depois do crash: a decisão de CORE-02 pode fechá-la) |
| TAR-12 | `tarefas.test.ts` › [CORE-14] E2E-TAR-12 | vermelho [CORE-14] |
| TAR-13 | `tarefas.test.ts` › [CORE-13] E2E-TAR-13 | vermelho [CORE-13] |
| TAR-14 | `tarefas.test.ts` › [CORE-05] E2E-TAR-14 | vermelho [CORE-05] (decisão: subtarefa de subtarefa recusada) |
| TAR-15 | `tarefas.test.ts` › E2E-TAR-15 (dois casos) | task bloqueada: verde (o time já recusa task bloqueada); [CORE-11] subtarefa com pai bloqueado: vermelho, o time fica gravado |
| TAR-16 | `tarefas.test.ts` › E2E-TAR-16 | verde |
| TAR-17 | `tarefas.test.ts` › E2E-TAR-17 | verde |
| TAR-18 a TAR-25 | `regras-tarefa.test.ts` (retrato GTD, filtros e ordem do `search_tasks`, campos do `update_task`, marcos, área/meta/projeto, contextos e tags, `plan_day`/`agenda`, migração do banco sem `someday`) | verde |
| MCP-01 | `mcp.test.ts` › E2E-MCP-01 | verde |
| MCP-02 | `mcp.test.ts` › E2E-MCP-02 | verde (ajustado: o token é descartado já na primeira tentativa com outra operação, como diz `docs/mcp-server.md`; o passo 4 do roteiro pede token novo) |
| MCP-03 | `mcp.test.ts` › E2E-MCP-03 | verde |
| MCP-04 | `mcp.test.ts` › E2E-MCP-04 | verde |
| MCP-05 | `mcp-automatico.test.ts` (dois casos) | verde |
| MCP-06 | — | não implementado: precisa do IPC da janela (H5) |
| MCP-07 | `mcp.test.ts` › E2E-MCP-07 | verde |
| MCP-08 | `mcp.test.ts` › [CORE-21] E2E-MCP-08 | parte 2 vermelha [CORE-21]; parte 1 não implementada: `launchApp` da ponte roda `process.execPath --hidden`, que fora do empacotado não acha o app (mudança em `src/mcp-bridge`) |
| MCP-09 | `mcp.test.ts` › E2E-MCP-09 | verde |
| MCP-10 | `mcp.test.ts` › E2E-MCP-10 (dois casos) | verde |
| NOT-01 | `notas.test.ts` › E2E-NOT-01 | verde |
| NOT-02, 05, 06 | — | não implementados: digitar/desenhar na tela e IPC da janela (H5) |
| NOT-03 | `notas.test.ts` › E2E-NOT-03 | verde, depois de esperar a janela atender (ver nota abaixo) |
| NOT-04 | `notas.test.ts` › [CORE-01] E2E-NOT-04 | vermelho [CORE-01]: um dos dois `append` some |
| NOT-07 | `notas.test.ts` › E2E-NOT-07 | verde |
| NOT-08 | `notas.test.ts` › E2E-NOT-08 | verde |
| NOT-09 | `notas.test.ts` › [CORE-08] E2E-NOT-09 | vermelho [CORE-08] (só o PNG do desenho; a imagem colada nas notas precisa de H5) |
| BKP-01 | `backup.test.ts` › E2E-BKP-01 | verde |
| BKP-02, 06, 07 | — | não implementados: restauração pelo app (IPC + relançamento, H5 + H9) |
| BKP-03 | `backup.test.ts` › E2E-BKP-03 | verde (primeira metade; `backup:inspect` do snapshot do script precisa de H5) |
| BKP-04 | `backup.test.ts` › [CORE-02] E2E-BKP-04 | vermelho [CORE-02] |
| BKP-05 | `backup.test.ts` › E2E-BKP-05 | verde |
| BKP-08 | `src/main/backup.test.ts` › runAutoBackupIfDue (unit) | verde: a regra roda no `runAutoBackupIfDue` com pasta e SQLite reais (node:sqlite no lugar do better-sqlite3); a conferência de hora em hora do `index.ts` segue sem e2e (H8) |
| APP-01 | `ciclo.test.ts` › [CORE-03] [APP-06] E2E-APP-01 | vermelho [CORE-03]/[APP-06] (só vê a saída do processo; se a correção abrir janela de erro, precisa de H5) |
| APP-02 | `ciclo.test.ts` › E2E-APP-02 | verde (sem conferir as janelas: H5) |
| APP-03 | `ciclo.test.ts` › E2E-APP-03 | verde (passo de workflow; o PTY precisa de H5) |
| APP-04 | `ciclo.test.ts` › E2E-APP-04 (SIGKILL e SIGTERM) | verde |
| APP-05, 06 | — | não implementados: janela e renderer (H5) |
| APP-07 | `ciclo.test.ts` › E2E-APP-07 | verde |
| APP-08 | `ciclo.test.ts` › E2E-APP-08 | parte 1 verde; parte 2 não implementada (sem fixture de banco antigo) |
| INT-01 | `notion.test.ts` › E2E-INT-01 | verde (no arquivo do Notion: lá a URL do Jira não é desviada e `127.0.0.1:9` recusa a conexão) |
| INT-02 | `notion.test.ts` › [APP-02] E2E-INT-02 | vermelho [APP-02]: três `POST /v1/pages` |
| INT-03 | `notion.test.ts` › E2E-INT-03 | verde: o SDK v4 põe em `message` o texto do Notion, não o código `validation_error`, então o gatilho de APP-03 não acontece com a resposta real de vírgula em opção; o achado precisa de revisão |
| INT-04, 05, 06, 08, 13, 15 | — | não implementados nesta rodada (P1/P2; o servidor falso já cobre o que precisam) |
| INT-07 | `google.test.ts` › E2E-INT-07 | verde |
| INT-09 | `jira.test.ts` › E2E-INT-09 | verde |
| INT-10 | `jira.test.ts` › E2E-INT-10 | verde |
| INT-11 | `jira.test.ts` › [APP-04] E2E-INT-11 | vermelho [APP-04] |
| INT-12 | `jira.test.ts` › E2E-INT-12 (dois casos) | parte 1 verde; parte 2 vermelha [APP-07] (worklog criado no Jira e `jira_worklog_id` vazio) |
| INT-14 | `jira.test.ts` › [APP-18] E2E-INT-14 | vermelho [APP-18] (decisão: volta com aviso no Feed; hoje volta sem aviso) |

Nota (possível achado novo, sem id): logo depois de abrir o app, o MCP já responde mas a janela
principal ainda carrega, e `write_drawing` recusa com `app_state` ("janela não disponível") em vez de
esperar. Os testes de desenho esperam a janela atender (`drawingWindowReady`) antes de começar.
