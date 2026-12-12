# Análise de estabilidade B: núcleo de tarefas, dados e servidor MCP

Escopo: `src/main/database.ts`, `taskStatusService.ts`, `timeEntryQueries.ts`, `backup.ts`/`backupPlan.ts`,
`notesAssets.ts`, handlers de task em `src/main/index.ts`, `src/main/mcp/` (menos workflows/teams/permission/
workflowCatalog), `src/mcp-bridge/`, `stores/timerStore.ts`, `hooks/useTaskDetail.ts`, `hooks/useTimer.ts`.
Método: leitura do código, seguindo cada caminho. Nada foi executado. Linhas conferidas na branch
`chore/estabilidade-analise` (commit `47ad9d8`).

Confiança: **CONFIRMADO** = caminho seguido no código até o efeito. **PLAUSÍVEL** = mecanismo lido, efeito final
depende de algo que não rodei.

## 1. Mapa curto da área

```
renderer (timerStore, useTaskDetail, editores)        cliente MCP (Claude Code)
        │ window.api                                         │ stdio
        ▼                                                    ▼
 ipcMain.handle (index.ts:1067+)                    mcp-bridge (lê mcp-config.json por frame)
        │                                                    │ HTTP 127.0.0.1 + Bearer
        │                                           transport.ts → /mcp (server.ts) | /mcp/code (codeMode)
        │                                                    │ tools/* → effects.ts (deps injetadas no boot)
        ├──────────── applyStatusChange / startTaskTimer (taskStatusService.ts, puro) ◄──┤
        ▼                                                    ▼
                 database.ts (better-sqlite3, WAL, FK ON, migração inline)
                 arquivos: notes-assets/, drawings/<id>.png, *-config.json
                 backup.ts: snapshot = db.backup() + cp das pastas + MANIFEST
```

- Status: um caminho só (`applyStatusChange`), com uma exceção (CORE-04).
- Timer: `tasks.is_running` + linha aberta em `time_entries` (`end_time IS NULL`) + `tasks.total_seconds`
  acumulado. Três fontes para o mesmo fato, mantidas à mão em 6 funções.
- Subtarefa: `tasks.parent_task_id` **sem FK**; exclusão em cascata é feita no código, um nível.
- Nota e desenho: documento inteiro gravado a cada save (último que grava vence), sem versão.
- Efeitos colaterais (Notion, Google, Jira, refresh, histórico) são chamados à mão em cada handler IPC e em
  cada tool MCP. Não há um ponto único: daí as diferenças de paridade.

## 2. Achados

### CORE-01: escrita do MCP (ou do Jira) nas notas/desenho some quando a task está aberta na tela

- **Severidade:** alto. **Confiança:** CONFIRMADO.
- **Onde:** `src/renderer/src/pages/SingleTaskPage.tsx:105-126` e `:487`;
  `components/editor/TaskNotesEditor.tsx:57-95`; `hooks/useTaskDetail.ts:21-39`;
  `src/main/mcp/tools/notes.ts:172,216`; `src/main/mcp/tools/drawing.ts:147-157`; `database.ts:1413`.
- **Regra esperada:** o MCP é escritor de primeira classe das notas ("Decisão nova vai para as notas com
  write_notes"); o que ele grava não pode ser desfeito sem aviso.
- **Evidência:** o editor nasce com `content: initialContent` e só é recriado quando muda `[kind, id]`.
  `SingleTaskPage` e `useTaskDetail` não assinam `tasks:refresh`. O save do editor manda o documento inteiro:
  `writeNotes(JSON.stringify(editor.getJSON()))` → `UPDATE tasks SET notes = ?`. Não há versão nem
  comparação com o que está no banco.
- **Cenário:** usuário com a task #X aberta. O agente chama `write_notes mode=section` (ou `append`) na #X: a
  resposta diz que gravou e o histórico ganha "notas escritas". O editor continua com o texto antigo. O
  usuário digita uma letra; 400 ms depois o save regrava a nota antiga + a letra. O texto do agente sumiu,
  sem erro em nenhum dos lados. O mesmo vale para `write_drawing` (pior: o MCP lê `current`, espera o
  `renderDrawing` assíncrono e grava por cima do que o usuário desenhou nesse intervalo) e para a
  importação do Jira quando a descrição "vence" (`saveJiraDescriptionSync`).
- **Como testar:** e2e com o harness (app real + `e2e/mcp.mjs`): abrir `/task/<id>`, `write_notes` pelo MCP,
  digitar no editor, ler `read_notes` e exigir o trecho do MCP. UI Playwright para a parte de digitar. Unit
  puro depois da correção: função `mergeOrRefuse(baseHash, atual, novo)`.

### CORE-02: timer aberto atravessa app fechado e restauração de backup, gerando sessão gigante

- **Severidade:** alto. **Confiança:** CONFIRMADO (mecanismo); PLAUSÍVEL (envio ao Jira).
- **Onde:** `database.ts:1777-1837` (`startTask`/`stopTask`); `index.ts:2011-2021` (`before-quit` não para
  timer); `index.ts:1884-1957` (boot não confere sessão aberta); `backup.ts:224-229` (`db.backup()` copia a
  linha aberta); `index.ts:1725-1752` (restauração).
- **Regra esperada:** "nada fica em executando sem alguém trabalhando"; o tempo registrado é o trabalhado.
- **Evidência:** a duração é `now - start_time` no momento do stop. Nenhum código fecha ou marca sessões
  abertas ao sair, ao abrir ou ao restaurar. O backup automático roda de hora em hora com o app aberto, ou
  seja, quase sempre com timer ligado.
- **Cenário A (restauração):** backup automático de segunda, 10h, com timer da #X ligado. Na sexta o
  usuário restaura esse snapshot. A #X volta com `is_running = 1` e sessão aberta desde segunda. O timer
  aparece contando ~100 h; ao parar, `total_seconds` ganha 100 h e, com worklog do Jira ligado, a sessão
  encerrada segue para `scheduleJiraWorklogPush`.
- **Cenário B (saída/crash):** "Sair" na bandeja, queda de energia ou `kill` às 18h com timer ligado; ao
  abrir às 9h a sessão tem 15 h.
- **Como testar:** unit puro: extrair `openSessionsAt(db, now)` e a política (fechar no `before-quit`;
  na abertura/restauração, encerrar no último instante conhecido ou perguntar pelo Feed). e2e: harness
  `SIGKILL` com timer ligado, `sql()` recuando `start_time`, reabrir e conferir `time_report`. e2e de
  restauração de snapshot com `end_time IS NULL`.

### CORE-03: falha em `initDatabase()` deixa o app vivo sem janela, sem bandeja e sem mensagem

- **Severidade:** alto (impacto total, probabilidade baixa). **Confiança:** CONFIRMADO (sem tratamento);
  PLAUSÍVEL (processo zumbi).
- **Onde:** `index.ts:1884-1887`; `database.ts:154-159`.
- **Regra esperada:** local-first: banco corrompido, disco cheio ou arquivo travado precisa de aviso e de
  caminho de recuperação (o backup existe para isso).
- **Evidência:** `app.whenReady().then(() => { ... initDatabase() ...` sem `try/catch` e sem `.catch`.
  Se lançar, nada depois roda: nem `createWindow`, nem `createTray`, nem o handler de `second-instance`.
  `window-all-closed` é vazio e a trava de instância única já foi tomada (`index.ts:365`).
- **Cenário:** `ticktask.db` corrompe (queda de energia no meio de um checkpoint) ou o disco enche. O
  usuário abre a Pamis: nada aparece. Abre de novo: a segunda instância sai calada. Não há como chegar a
  Configurações → Backup para restaurar; só matando o processo e usando `scripts/ticktask-backup.sh`.
- **Como testar:** e2e com o harness: gravar lixo em `ticktask.db` do `TICKTASK_USER_DATA` e exigir janela
  de erro com "restaurar backup" (ou saída com código ≠ 0). Unit: extrair `openDatabase(path)` que devolve
  `{ ok: false, reason }`.

### CORE-04: `create_task` com `status` grava a coluna direto, fora de `applyStatusChange`

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/mcp/tools/tasks.ts:530-532`; `database.ts:1315-1318` (`updateTask` aceita `status`).
- **Regra esperada (CLAUDE.md):** "Status changes never write the column directly: IPC and MCP both go
  through `applyStatusChange`".
- **Evidência:** `if (args.status !== undefined) { updateTask(task.id, { status: args.status }) }`. As
  subtarefas da mesma chamada usam `changeTaskStatus` (linha 552); só a task principal escapa.
- **Cenário:** `create_task(parent_task_id = filha de pai bloqueado, status = finalizada)` passa (a regra
  `BLOCKED_PARENT_MESSAGE` não roda). `create_task(status = finalizada, recurrence = …)` não cria a próxima
  ocorrência. `create_task(status = executando)` não devolve a dica "sem timer".
- **Como testar:** teste de tool (InMemoryTransport, como `codeMode/bridge.test.ts`) com `effects`
  registrado por fakes: exigir que `changeStatus` seja chamado. Guarda estática: teste que falha se
  `updateTask(` receber `status` em `src/main/mcp/tools/`; melhor ainda, tirar `status` de `updateTask`.

### CORE-05: subtarefa de subtarefa é aceita, mas exclusão e liberação só descem um nível

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `mcp/tools/tasks.ts:413-421` (só confere se o pai existe); `index.ts:1537-1538`
  (`subtask:create` sem validação); `database.ts:1000-1059` (`createTask` não valida `parent_task_id`);
  `database.ts:328` (coluna sem FK); `database.ts:1534-1556`; `index.ts:497-499` (`withSubtasks`);
  `taskQuery.ts:20`.
- **Regra esperada:** a própria tool diz "não existe subtarefa de subtarefa"; apagar o pai apaga a árvore.
- **Evidência:** `deleteTask` roda `DELETE FROM tasks WHERE parent_task_id = ?` e depois o pai. Uma neta
  fica com `parent_task_id` apontando para id inexistente. As listagens filtram `t.parent_task_id IS NULL`,
  então ela some de todas as telas, mas continua no banco com tempo, blocos, eventos no Google e execuções
  de workflow (o `cancelRunsOfTasks` e o `disposeTerminalsForTasks` também só recebem um nível).
- **Cenário:** o agente cria #10 → #11 (filha) → #12 (`parent_task_id: 11`). O usuário apaga a #10. A #12
  vira órfã invisível: conta nas estatísticas de tempo, mantém evento na agenda e, se dependia dela, bloqueia
  outra task para sempre.
- **Como testar:** unit puro com `node:sqlite` depois de extrair as escritas de task (ver seção 4):
  criar 3 níveis, apagar a raiz, exigir zero linhas órfãs (`parent_task_id NOT IN (SELECT id …)`). Teste de
  tool: `create_task` com pai que já é subtarefa devolve `validation`.

### CORE-06: pai que depende da própria subtarefa trava as duas para sempre

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `taskStatusService.ts:73-75`; `dependencyRules.ts` (só recusa a si mesma e ciclo de dependência);
  `mcp/tools/tasks.ts:1011-1018`; `index.ts:1548-1556`.
- **Regra esperada:** dependência circular é recusada; sempre existe um jeito de destravar concluindo trabalho.
- **Evidência:** `if (status === 'finalizada' && task.parent_task_id) { if (deps.getTask(parent)?.is_blocked)
  return BLOCKED_PARENT_MESSAGE }`. Se o bloqueio do pai é a própria filha, a filha não pode ser finalizada
  e o pai nunca desbloqueia. `dependencyRefusal` não olha o vínculo pai/filha.
- **Cenário:** "o épico depende da subtarefa 3" (modelagem natural para um agente). A subtarefa 3 recusa
  `finalizada` com "A tarefa pai possui dependências não concluídas"; o épico recusa por subtarefas abertas
  bloqueadas. Só removendo a dependência à mão.
- **Como testar:** unit puro em `dependencyRules.test.ts` (passar `parentOf`) e em
  `taskStatusService.test.ts` (pai bloqueado só por descendentes).

### CORE-07: `delete_tasks` do MCP não apaga as páginas no Notion; a exclusão pela tela apaga

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `mcp/tools/tasks.ts:930-943` × `index.ts:1164-1181` e `index.ts:506-527`.
- **Regra esperada:** paridade IPC × MCP nos efeitos de exclusão.
- **Evidência:** o caminho IPC chama `deleteTaskFromNotion(id)` para a task e as filhas. O MCP chama
  `afterTasksDeleted`, `deleteTasks`, `broadcastRefresh`, `afterCalendarChange`; o comentário diz "sincronizar
  no Notion não faz sentido".
- **Cenário:** com auto-sync do Notion ligado, o agente limpa 20 tasks do Inbox. Elas somem da Pamis e
  ficam para sempre no banco "GTD APP" do Notion, sem vínculo local para apagar depois.
- **Como testar:** teste de tool com `effects` falso: exigir chamada de exclusão remota por id. Melhor:
  mover `deleteTasksWithEffects` para um serviço único usado por IPC e MCP e testar o serviço.

### CORE-08: imagens das notas e PNG de desenho nunca são apagados; `pre-restore-*` também não

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `database.ts:1534-1556`; `notesAssets.ts` (não há nenhum `unlink`/`rm`); `drawingAssets.ts:32`
  (só chamado por `drawing:save` com `null`, páginas e `write_drawing`); `backup.ts:286-295`.
- **Regra esperada:** exclusão em cascata não deixa lixo; "excluir" apaga o conteúdo.
- **Evidência:** apagar task remove as linhas de `note_assets` por FK, mas o arquivo em `notes-assets/` e o
  `drawings/<taskId>.png` ficam. Imagem tirada de uma nota também fica. Cada restauração cria
  `userData/pre-restore-<carimbo>/` com banco e pastas inteiros e nada os poda.
- **Cenário:** o usuário cola prints com dado sensível numa task e a exclui: os arquivos continuam no disco
  e entram em todo backup (14 automáticos + manuais, cada um com a pasta inteira). O uso de disco só cresce.
- **Como testar:** unit puro: `orphanAssetFiles(arquivosNoDisco, linhasNoBanco, notasReferenciadas)` e
  `planPreRestorePrune`. e2e: criar task com imagem pelo IPC, apagar, listar `notes-assets/`.

### CORE-09: reabrir e finalizar de novo uma task recorrente duplica a série

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `taskStatusService.ts:55-61` e `:106-118`; `database.ts:2294-2315`.
- **Regra esperada:** recorrência não é criada duas vezes.
- **Evidência:** ao finalizar, `createNextRecurrence` roda sempre que `previousStatus !== 'finalizada'`, sem
  conferir se já existe ocorrência seguinte. Ao reabrir, `undoNextRecurrence` só olha ocorrências não
  finalizadas; a "trabalhada" é só desvinculada (`recurrence_source_id = NULL`) e **mantém**
  `recurrence_rule`.
- **Cenário 1:** finaliza A → nasce A'. Usuário começa A' (timer ou nota). Percebe o engano, reabre A (A' é
  desvinculada) e finaliza A de novo → nasce A''. Agora A' e A'' recorrem, cada uma gerando a sua série.
- **Cenário 2:** finaliza A → A'; finaliza A' → A''. Reabre A (nenhuma ocorrência aberta de A, nada é
  desfeito) e finaliza A → nasce outra A'. Duas séries.
- **Como testar:** `taskStatusService.test.ts` com deps reais sobre `node:sqlite` (hoje só há fakes):
  invariante "no máximo uma task aberta por série" depois de qualquer sequência finalizar/reabrir.

### CORE-10: restauração confere só o banco; o MANIFEST com sha256 nunca é verificado

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `backup.ts:245-258` (grava hashes), `backup.ts:276-281` (`inspectSnapshot`), `:285-318`.
- **Regra esperada:** restauração não troca dados bons por um snapshot incompleto.
- **Evidência:** `inspectSnapshot` exige só `ticktask.db` e roda `integrity_check`. `notes-assets/` e
  `drawings/` ausentes ou truncados passam: as pastas atuais vão para `pre-restore-*` e o que vier do
  snapshot (até nada) entra no lugar. Nenhum código lê as linhas `sha256:` do manifest.
- **Cenário:** pasta de backup num disco/sincronizador que perdeu parte de `notes-assets/`. A restauração
  termina "com sucesso" e as notas ficam com imagens quebradas; a cópia boa está em `pre-restore-*`, que o
  app não mostra em lugar nenhum.
- **Como testar:** extrair `verifySnapshot(dir, manifestText)` puro + teste com pasta real em
  `mkdtempSync` (arquivo faltando, hash diferente). Teste de `restoreSnapshot` com `cp` falhando no meio:
  exigir volta dos itens movidos.

### CORE-11: escrita de vários passos sem transação e com gravação parcial em caso de recusa

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `index.ts:1097-1113` (`task:update`); `mcp/tools/tasks.ts:717-767` (`update_task`);
  `taskStatusService.ts:98-120`; `index.ts:980-983`.
- **Regra esperada:** "multi-step writes use `db.transaction(...)`"; operação recusada não muda nada.
- **Evidência:** `task:update` faz `assignTaskToTeam` → `applyStatusChange` → `updateTask`. Se o status for
  recusado (task bloqueada), o time já foi trocado (workflows de entrada na fila) e o resto do patch não é
  gravado. `update_task` do MCP tem a mesma ordem e devolve `app_state` depois de já ter atribuído o time.
  Finalizar um pai percorre as filhas com um `UPDATE` cada, cria a recorrência e notifica, tudo fora de
  transação; `stopTimer` chama `mainWindow?.webContents.send` sem `isDestroyed()` (o `broadcastRefresh` do MCP
  confere) e uma exceção ali deixa metade das filhas finalizadas e o pai aberto.
- **Cenário:** agente manda `update_task(id, team: "Dev", status: "executando", name: "…")` numa task
  bloqueada: resposta de erro, mas o time recebeu a task e disparou workflow; o nome não mudou.
- **Como testar:** unit depois de extrair os handlers para um módulo com deps injetadas (seção 4):
  recusa de status ⇒ nenhuma chamada a `assignTaskToTeam`/`updateTask`. Com `node:sqlite`: exceção no meio
  de "finalizar pai" ⇒ rollback.

### CORE-12: restauração mantém agendadores e IPC ativos com o banco fechado

- **Severidade:** baixo. **Confiança:** PLAUSÍVEL.
- **Onde:** `index.ts:1734-1751`; `database.ts:2333-2337`.
- **Evidência:** antes de `closeDatabase()` param o aviso de prazo, o backup automático, o agendador de
  workflows, o runner e o MCP. Continuam vivos: `startFeedRetention`, `startJiraScheduler`, filas com debounce
  (Notion dos cadernos, descrição/worklog do Jira, Google) e todos os handlers IPC. `restoreSnapshot` copia
  pastas inteiras (segundos). Qualquer um deles que toque `db` nesse intervalo lança "database connection is
  not open" num timer, sem `uncaughtException` tratado em `index.ts`.
- **Cenário:** restaurar logo depois de editar uma nota de task ligada ao Jira: o push com debounce dispara
  com o banco fechado e aparece o diálogo de erro do Electron no meio da restauração.
- **Como testar:** e2e: disparar `task:updateNotes` e `backup:restore` em seguida; exigir reinício limpo.

### CORE-13: arquivar não para o timer

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `database.ts:1558-1588`; `index.ts:1228-1260`; `mcp/tools/tasks.ts:876`.
- **Regra esperada:** "the timer only runs in `executando`: any other status stops it"; arquivada sai do fluxo.
- **Evidência:** `archiveTask`/`setTasksArchived` só mudam `is_archived`/`archived_at`. A task arquivada
  mantém `is_running = 1`, sessão aberta e status `executando`; `listRunningTasks` não filtra arquivadas e
  `listTasksInProgress` filtra, então `work_session status` mostra o timer mas não a task.
- **Cenário:** seleção em massa → Arquivar com uma task rodando no meio. O timer segue contando por dias.
- **Como testar:** unit com `node:sqlite` (após extração): arquivar ⇒ nenhuma sessão aberta.

### CORE-14: `work_session` deixa estado torto quando a mudança de status é recusada

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `mcp/tools/workSession.ts:183-187`, `:224-230`.
- **Evidência:** `finish` chama `stopTimerIfRunning` antes de `moveTo('finalizada')`; se recusar (pai
  bloqueado), a task fica em `executando` sem timer e a tool devolve erro. Em `start`, a recusa ao mover o
  pai é descartada (`moveTo(parent.id, 'executando')` sem olhar o retorno). Se o pai estava `finalizada`,
  abrir sessão numa filha reabre o pai em silêncio e, se ele recorre, dispara `undoNextRecurrence` (apaga a
  próxima ocorrência intocada).
- **Como testar:** teste de tool com fakes de `effects`: recusa em `finish` ⇒ timer intacto; `start` em
  filha de pai finalizado ⇒ pai não muda ou a resposta avisa.

### CORE-15: desenho esvaziado pela tela deixa o PNG antigo no disco

- **Severidade:** baixo. **Confiança:** CONFIRMADO (PNG fica); PLAUSÍVEL (quem lê serve o PNG velho).
- **Onde:** `index.ts:1120-1132`; `components/editor/TaskDrawingEditor.tsx:72-84`.
- **Regra esperada (CLAUDE.md):** JSON e PNG gravados juntos, "as duas escritas não podem divergir".
- **Evidência:** com zero elementos o renderer manda `drawing` não nulo e `preview = null`; o handler faz
  `if (preview) await saveDrawingPreview(...)` e grava o JSON. O `write_drawing` do MCP trata o caso
  (`else await deleteDrawingPreview(owner)`); o IPC não. Além disso `drawing:save` não confere se a task
  ainda existe: um save com debounce depois da exclusão recria o PNG órfão.
- **Como testar:** extrair `saveDrawing(owner, drawing, preview, deps)` usado por IPC e MCP; unit com fs
  falso.

### CORE-16: migrações engolem qualquer erro e não há versão de schema

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `database.ts:181-491` (cerca de 25 blocos `try { ALTER TABLE … } catch { /* já existe */ }`);
  `database.ts:328,333` (`parent_task_id` e `recurrence_source_id` sem `REFERENCES`); `database.ts:542-612`.
- **Evidência:** o `catch` vazio trata "coluna já existe" igual a disco cheio, banco travado ou SQL
  inválido. Uma coluna que não foi criada só aparece depois, como erro em cada query que a usa. Não há
  `PRAGMA user_version`: um banco de versão mais nova aberto por versão antiga (downgrade do `.deb`,
  restauração de backup novo em app antigo) roda sem aviso. As migrações novas (`ensure*`) já conferem
  `PRAGMA table_info`; as antigas não. Divergência de doc: o CLAUDE.md aponta o rebuild `tasks_new` em
  `database.ts:375`; está em `:542`.
- **Como testar:** extrair o SQL de `initDatabase` para `ensureCoreSchema(db: SqliteLike)` e testar com
  `node:sqlite`: rodar duas vezes (idempotente), partir de fixtures de bancos antigos (antes de `someday`,
  antes de `note_assets.page_id`), conferir que os 5 gatilhos existem no fim e que
  `PRAGMA foreign_key_check` vem vazio.

### CORE-17: a próxima ocorrência da recorrência perde campos e pode nascer no passado

- **Severidade:** baixo. **Confiança:** CONFIRMADO (campos); PLAUSÍVEL (ser defeito e não decisão).
- **Onde:** `database.ts:2261-2292`; `recurrence.ts:29-53`.
- **Evidência:** `createNextRecurrence` copia nome, descrição, limite, categoria, projeto, tags, contextos,
  agenda e link. Não copia `due_date`/`due_time`, `energy_level`, `working_dir`, `start_command`,
  `workflow_id`, `milestone_id`, `waiting_for` nem subtarefas, e a nova nasce em `inbox`. A data parte de
  `scheduled_date`, não de hoje: tarefa diária finalizada com 5 dias de atraso gera a ocorrência de 4 dias
  atrás.
- **Como testar:** unit puro: extrair `nextOccurrenceInput(source, now)` e fixar a lista de campos num teste.

### CORE-18: `total_seconds` é mantido em seis lugares e uma entrada IPC não valida o valor

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `database.ts:1797-1900`; `timeEntryQueries.ts:39-109`; `index.ts:1272-1275`.
- **Evidência:** `task:addManualTime` repassa `seconds` sem checar (negativo, fração, `NaN`); o
  `setTaskTotal` valida, o `addManualTimeEntry` não. Não existe rotina que reconcilie
  `total_seconds` com `SUM(duration_seconds)`, nem índice único parcial que impeça duas sessões abertas na
  mesma task (hoje só a guarda `hasOpenEntry` em `startTaskTimer`; `stopTask` fecha só a mais recente).
- **Como testar:** teste de propriedade com `node:sqlite`: sequência aleatória de start/stop/manual/editar/
  excluir/reset/setTotal ⇒ `total_seconds == Σ sessões fechadas` e no máximo uma sessão aberta por task.

### CORE-19: falha do backup automático repete o aviso a cada hora

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `index.ts:1817-1845`.
- **Evidência:** `tellFeed({ … title: 'O backup automático falhou' … })` sem `dedupe_key`, chamado pelo
  `setInterval` de 1 h. Pasta de backup desmontada = 24 itens e 24 notificações por dia.
- **Como testar:** unit: extrair a montagem do item (como `syncErrorFeedInput`) e exigir `dedupe_key` por dia.

### CORE-20: diferenças menores de paridade IPC × MCP

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- `task:scheduleForDate` (`index.ts:1563-1566`) chama só `autoSyncToGoogle`; Notion e Jira não recebem a data.
- `project:delete` (`index.ts:1414-1417`) não ressincroniza as tasks que perderam o projeto nem emite
  `tasks:refresh`; o `manage_structure` do MCP emite.
- `task:delete` (`index.ts:1164-1181`) não emite `tasks:refresh` nem `timer:stopped`: se a task tinha timer,
  o `timerStore` e o float seguem mostrando-a até a próxima sincronização.
- `subtask:create` (`index.ts:1537-1544`) não emite `tasks:refresh` e não grava histórico; o MCP grava
  "subtarefas criadas" no pai.
- `dependency:add/remove` pelo IPC não sincroniza nem atualiza a lista; o MCP chama `afterTaskWrite`.
- **Como testar:** tabela de efeitos (operação × {Notion, Google, Jira, refresh, histórico}) como teste
  único sobre o serviço extraído, com um caso por canal.

### CORE-21: observações sobre o MCP (auth, confirmação, modo código, ponte)

- **Severidade:** baixo. **Confiança:** CONFIRMADO (leitura).
- A confirmação em duas fases prende o token à operação exata (hash de `kind + payload`), uso único, 5 min:
  não achei contorno. No modo código, `scopeConfirmStore` recusa e consome o token emitido na mesma
  execução; `readOnlyApi` trata tool desconhecida e `action` ausente como escrita. Token de passo recebe 403
  em `/mcp/code`. Tudo coberto por teste.
- Limite de desenho: na rota clássica e no modo `automatico` quem "confirma" é o próprio modelo, repetindo a
  chamada; o servidor não tem como saber se o usuário viu o preview. É o comportamento documentado, mas
  nenhuma exclusão pelo MCP passa por aprovação humana fora do `perguntar`.
- `notion-config.json` (chave da API) e `mcp-config.json` (token) vão em texto puro para cada snapshot
  (`backupPlan.ts:7`); a pasta de backup costuma ser sincronizada com nuvem.
- Ponte: `post` não tem timeout (`mcp-bridge/connection.ts:28-68`); app travado = cliente esperando para
  sempre. Só `ECONNREFUSED` reabre o app e repete, o que evita executar duas vezes.
- `hooks/useTimer.ts` não é importado por ninguém (código morto, com `console.log` a cada tick).

## 3. Criticidade das sub-áreas

| Sub-área | Criticidade | Justificativa (impacto × probabilidade × cobertura) |
| --- | --- | --- |
| Notas e desenho (gravação concorrente tela × MCP × Jira) | **crítica** | Perda silenciosa de conteúdo; acontece no uso normal com agente (CORE-01); zero teste do caminho de save |
| Timer e sessões de tempo (`startTask`/`stopTask`/reset/manual) | **crítica** | Dado de tempo errado vai para relatório e worklog do Jira (CORE-02, 13, 18); funções em `database.ts` com 0,6% |
| Backup e restauração | **crítica** | Última linha de defesa; restaura estado inconsistente (CORE-02, 10, 12); só `backupPlan` é testado, `backup.ts` 0% |
| Boot e migrações (`initDatabase`) | **alta** | Falha = app inutilizável (CORE-03, 16); roda em todo boot; 0% |
| Regras de status, subtarefa, dependência, recorrência | **alta** | Regras centrais; `taskStatusService` é bem testado com fakes, mas as queries que o alimentam não (CORE-05, 06, 09) |
| Exclusão em cascata e efeitos externos | **alta** | Lixo permanente local e no Notion (CORE-05, 07, 08); 0% |
| Tools MCP de task/timer/work_session/notas/desenho | **alta** | Escritor mais ativo do sistema; `tools/tasks.ts`, `timer.ts`, `workSession.ts`, `notes.ts`, `drawing.ts` sem nenhum teste (CORE-04, 11, 14) |
| Handlers IPC de task em `index.ts` | **média** | Lógica fina, mas com ordem e efeitos à mão (CORE-11, 20); 0% |
| `timerStore` (renderer) | **média** | Ressincroniza a cada `tasks:refresh`, com guarda `syncSeq`; diverge só em caminhos sem refresh; 19% |
| MCP: auth, confirmGuard, modo código, ponte | **baixa** | Desenho defensivo e bem testado (53% em `mcp/`, sandbox e escopo cobertos) |
| Listagens, busca, estatísticas, tags, marcos, histórico | **baixa** | Módulos puros já testados; filtro e ordenação em SQL |

## 4. Lacunas de teste mais valiosas (rumo a 80% real nas partes críticas)

Ordem por retorno. Nenhuma depende de mock de `electron`: todas pedem extração no padrão que o repo já usa
(`SqliteLike` + `node:sqlite`, como `tagQueries.test.ts`).

1. **Extrair `taskWrites.ts` de `database.ts`** (puro, `SqliteLike`): `createTask`, `updateTask`,
   `deleteTask(s)`, `archive*`, `startTask`, `stopTask`, `resetTaskTimer`, `addManualTimeEntry`,
   `createNextRecurrence`, `getNextOccurrences`, `unlinkRecurrence`, dependências. `database.ts` vira
   repasse. Testes: cascata sem órfãos (CORE-05), invariantes de tempo por propriedade (CORE-18), arquivar
   com timer (CORE-13), campos da recorrência (CORE-17).
2. **`taskStatusService` com deps reais** sobre `node:sqlite` (além dos fakes atuais): finalizar pai com
   filhas rodando timer, série recorrente sob finalizar/reabrir (CORE-09), pai bloqueado por descendente
   (CORE-06), e os gatilhos `status_changed_at`/`task_status_events` disparando em cada caminho.
3. **Extrair `ensureCoreSchema(db)` de `initDatabase`** e testar: idempotência, fixtures de bancos antigos,
   gatilhos e índices depois do rebuild, `foreign_key_check` (CORE-16). É o teste que protege todo boot.
4. **Serviço único de escrita de task** (`taskService.ts`, deps injetadas como `StatusChangeDeps`) usado por
   IPC e MCP: `updateTaskWithRules`, `deleteTasksWithEffects`, `saveDrawing`. Testes de ordem e atomicidade
   (CORE-11), paridade de efeitos em tabela (CORE-07, 15, 20). Tira lógica de `index.ts` sem precisar
   cobrir `index.ts`.
5. **Testes de tool MCP** para `tools/tasks.ts`, `timer.ts`, `workSession.ts`, `notes.ts`, `drawing.ts` via
   `InMemoryTransport` (padrão de `codeMode/bridge.test.ts`), com o serviço do item 4 sobre `node:sqlite` e
   `effects` registrado por fakes: confirmação (token de outra operação, repetido, expirado), CORE-04,
   CORE-14, `needs_confirmation` em `replace`.
6. **Backup com disco real em `mkdtempSync`**: extrair `writeSnapshotTo(dataDir, folder, backupDb)` e
   `restoreSnapshotInto(dataDir, dir)` (hoje presos a `app.getPath`). Casos: `cp` falha no meio ⇒ dados
   voltam; snapshot sem pasta de assets; verificação do manifest (CORE-10); sessão aberta no snapshot
   (CORE-02); dois `createBackup` simultâneos; poda só dos automáticos.
7. **e2e com `e2e/harness.ts`** (poucos, os que só existem no Electron): banco corrompido no boot
   (CORE-03); `SIGKILL` com timer ligado e reabertura (CORE-02); restauração ponta a ponta; `write_notes`
   pelo MCP com a task aberta (CORE-01); `delete_tasks` com imagem e desenho, conferindo as pastas (CORE-08).
8. **`timerStore`** com `window.api` falso: corrida `syncWithDatabase` × `startTimer` (guarda `syncSeq`),
   `startTask` que lança (task bloqueada), task apagada com timer, e o segundo cálculo por `start_time`.
9. **UI Playwright** só para o contrato de CORE-01 depois da correção (editor mostra ou funde a escrita
   externa) e para o diálogo de erro de boot.

Não vale escrever: testes dos repasses de uma linha de `database.ts` (`getProjectMilestone` etc.), dos
`ipcMain.handle` triviais de leitura, nem snapshot de SQL gerado: sobem o número e não pegam nenhum dos
achados acima.
