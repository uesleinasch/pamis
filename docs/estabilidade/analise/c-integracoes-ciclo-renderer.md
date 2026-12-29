# Análise de estabilidade C: ciclo de vida, integrações e renderer

Escopo: `src/main/index.ts` (boot, quit, janelas, bandeja, schedulers), integrações (Notion, Google
Calendar, Jira), git/arquivos/terminal, Handy, pasta de dados, preload e renderer.
Método: leitura do código contra o `CLAUDE.md` (tratado como especificação). Nada foi executado
(nem o app, nem o e2e). Confiança: **CONFIRMADO** = o caminho está no código lido;
**PLAUSÍVEL** = o caminho existe, mas o gatilho depende de tempo, rede ou comportamento do
Chromium/Electron que só um teste no app real prova.

## 1. Mapa curto da área

| Sub-área | Onde | Como funciona hoje |
| --- | --- | --- |
| Boot | `index.ts:344-368`, `1884-2001` | `setPath(userData)` → trava de instância → `whenReady`: `initDatabase`, efeitos do MCP, IPC, schedulers (prazo, backup, workflows, feed, Jira), só então `createWindow`, bandeja, atalho, Handy. Sem `try/catch` em volta, sem handler global de erro. |
| Quit | `index.ts:2005-2022` | `before-quit` síncrono: mata PTYs, Handy, runner, para timers e fecha o banco na hora. Não espera sync em andamento. Restauração de backup sai por `app.exit(0)` (não passa pelo `before-quit`). |
| Janelas | `index.ts:557-923` | `mainWindow` (esconde no close), `floatWindow` (mostrada só em `minimize`/`close` com timer), `quickCaptureWindow` (fecha no blur). O float é alimentado pelo tick do renderer da janela principal (`timerStore.pushFloat`). |
| Notion | `notion.ts`, `index.ts:402-420` | `autoSyncToNotion` a cada mutação, sem fila: procura a página por "ID Local", cria ou atualiza. Corpo (notas) por intervalo na tela da task. |
| Google | `googleCalendar.ts`, `gcalSyncQueue.ts` | Fila por task (`createKeyedQueue`), reconciliação por conjunto desejado. Sem nova tentativa depois de falha. |
| Jira | `jira.ts`, `jiraPlan.ts` | Importação por upsert; descrição↔notas com dois hashes e debounce de 2 s; worklog por fila por task. |
| Git / Arquivos | `git*.ts`, `files*.ts` | Fronteira validada com zod, `safeRepoPath`, `realpath` do pai, `O_NOFOLLOW`. Bem coberto por testes. |
| Terminal | `terminal.ts`, `terminalSessions.ts` | PTY sob demanda, sessões com dono, replay por `seq`. |
| Preload | `src/preload/index.ts` | 285 `invoke` × 285 `ipcMain.handle`: paridade exata (conferido por script). Todo evento enviado pelo main tem listener. |
| Renderer | `src/renderer/src` | Hooks por domínio que recarregam em `tasks:refresh`; exceção: o detalhe da tarefa (`useTaskDetail`). Timer em store Zustand, protegido contra as três janelas (`shouldBootstrapTimerStore`). |

Pontos que conferi e estão corretos (não são achados): paridade preload × handlers; listeners
`on*` novos devolvem a função de cancelamento; `useTasks` descarta resposta velha (`requestRef`);
`files.ts` recusa `.git`, `..`, caminho absoluto e link no meio do caminho; `git:*` e `files:*`
validam tudo com zod; exclusão filtra `filterGcalSyncedIds` antes de apagar; o Handy órfão é morto
no boot seguinte pelo arquivo de PID.

## 2. Achados

### APP-01. Detalhe da tarefa não reage a `tasks:refresh`: o editor sobrescreve notas gravadas pelo MCP ou pela importação do Jira

- **Severidade:** crítico. **Confiança:** CONFIRMADO.
- **Onde:** `src/renderer/src/hooks/useTaskDetail.ts:21-39`; `src/renderer/src/pages/SingleTaskPage.tsx:105-126`; `src/renderer/src/components/editor/TaskNotesEditor.tsx:57-95`.
- **Regra esperada:** "cross-screen freshness comes from the `tasks:refresh` event"; notas gravadas pelo MCP (`write_notes`) e a descrição importada do Jira ("se a descrição mudou no Jira, ela vence") não podem ser perdidas.
- **Evidência:** `useTaskDetail` só carrega no `useEffect` de montagem (nenhum `onTasksRefresh`; os outros 15 hooks/telas assinam). O editor nasce com `content: initialContent` e dependências `[kind, id]`, e a página usa `parseNotes(savedNotes ?? task?.notes)`: depois do primeiro save local, `savedNotes` vence para sempre. Cada tecla grava o documento inteiro (`JSON.stringify(editor.getJSON())`).
- **Cenário:** a task está aberta na Pamis; o agente grava uma decisão com `write_notes` (ou a importação do Jira troca as notas). A tela continua com o texto antigo. O usuário digita uma letra: 400 ms depois o documento antigo inteiro substitui o do agente, e em task Jira isso ainda é enviado para a descrição da issue. Status, nome e prazo mudados pelo MCP também ficam velhos na tela.
- **Como testar:** UI Playwright (abrir `/task/<id>`, gravar notas pelo MCP do harness, digitar, ler o banco com `sql()`); unit com jsdom para `useTaskDetail` recarregar em `tasks:refresh`.

### APP-02. Notion sem fila por task: duas sincronizações seguidas da mesma task nova criam páginas duplicadas

- **Severidade:** alto. **Confiança:** CONFIRMADO (a corrida depende só de tempo).
- **Onde:** `src/main/notion.ts:482-589` (`findTaskInNotion` → `pages.create`); `src/main/index.ts:402-420`, `478-483`, `1083-1090`.
- **Regra esperada:** uma task = uma página no Notion (a busca por "ID Local" assume isso). O Google já tem fila por task (`gcalSyncQueue.ts`); o Notion não.
- **Evidência:** `syncTaskToNotion` faz 4 ou mais chamadas de rede antes de criar; `autoSyncToNotion` é disparado sem espera por toda mutação. `task:create` com time chama `assignTaskToTeam` (que muda o status e dispara `autoSync`) e logo depois `autoSyncTask(task.id)`: duas sincronizações simultâneas da mesma task que ainda não existe no Notion.
- **Cenário:** agente chama `create_task` e em seguida `work_session start` (fluxo padrão das instruções do MCP), ou o usuário cria a task e inicia o timer em 1 a 2 s. As duas buscas não acham nada, as duas criam. Depois `findTaskInNotion` usa `results[0]`: a outra página fica velha para sempre e a exclusão arquiva só uma. Mesma causa: a atualização com dados mais antigos pode chegar por último e deixar o Notion com status velho.
- **Como testar:** unit puro com cliente Notion falso e latência (extrair a sincronização para receber o cliente, como `googleCalendarApi.ts`); afirmar uma única `pages.create` para duas chamadas concorrentes.

### APP-03. Erro de validação do Notion apaga o `databaseId` e desliga o auto-sync de todas as tasks, em silêncio

- **Severidade:** alto. **Confiança:** CONFIRMADO o caminho; PLAUSÍVEL o gatilho.
- **Onde:** `src/main/notion.ts:590-609`; `src/main/index.ts:404`, `513`, `534`, `1167`.
- **Regra esperada:** falha de uma task não derruba a integração; erro de sync vira item no Feed.
- **Evidência:** `error.message.includes('validation_error')` → `saveNotionConfig({ apiKey, autoSync, pageId })` (sem `databaseId`). Todos os caminhos automáticos exigem `config.databaseId`: `if (config?.autoSync && config.databaseId)`. Depois disso nada mais sincroniza nem apaga, e não há aviso novo (o erro original aparece uma vez).
- **Cenário:** uma tag, contexto ou projeto com vírgula no nome (o Notion recusa vírgula em opção de `select`/`multi_select`), ou um link externo inválido, gera `validation_error` numa task. A partir daí o Notion para de receber qualquer task até o usuário rodar uma sincronização manual. As exclusões feitas nesse intervalo deixam páginas órfãs.
- **Como testar:** unit puro com cliente falso que lança `validation_error`; afirmar que a config mantém o `databaseId` e que a próxima task sincroniza.

### APP-04. Envio das notas ao Jira sobrescreve a descrição editada no Jira sem conferir

- **Severidade:** alto. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/jira.ts:459-473` (`pushDescription`); regra em `src/main/jiraPlan.ts:184-203`.
- **Regra esperada:** "Se a descrição mudou no Jira, ela vence."
- **Evidência:** `pushDescription` lê a descrição atual só para reaproveitar mídia (`collectAdfMedia(current)`) e faz `api.updateIssue(key, { description })`. Não compara `hashDescription(current)` com `state.jira_desc_hash`. Quem vence é quem sincroniza primeiro: a importação (Jira vence) ou o save das notas (local vence).
- **Cenário:** um colega edita a descrição da issue. Antes da próxima importação (intervalo de N minutos, ou desligada), o usuário mexe nas notas da task: 2 s depois a descrição do colega é substituída no Jira, um sistema compartilhado, sem aviso. O caminho inverso também perde dado sem aviso: edição local ainda não enviada é trocada pela do Jira (`replace` não olha `jira_notes_hash`).
- **Como testar:** unit puro: extrair a decisão do push para `jiraPlan.ts` (entrada: hash remoto atual, hash guardado, hash das notas) e cobrir "remoto mudou → não envia, importa".

### APP-05. Timer conta o tempo com o computador suspenso ou o app fechado, e esse tempo vai para o Jira

- **Severidade:** alto. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/database.ts:1797-1816` (`stopTask`); `src/renderer/src/stores/timerStore.ts:36-40`; `src/main/index.ts:2011-2022` (quit não mexe em sessão aberta); nenhum uso de `powerMonitor` em `src/main`.
- **Regra esperada:** "nada fica em executando sem alguém trabalhando"; o worklog do Jira deve refletir trabalho real.
- **Evidência:** `durationSeconds = now - start_time` no relógio de parede; a sessão aberta sobrevive ao quit e à suspensão sem nenhum ajuste nem pergunta.
- **Cenário:** o usuário fecha o notebook (ou sai da Pamis) com um timer rodando e para no dia seguinte: a sessão fica com 14 h, o total da task e o dashboard incham, e com worklog ligado (`scheduleJiraWorklogPush`) as 14 h são lançadas na issue.
- **Como testar:** unit puro de uma regra nova (sessão que atravessa suspensão/fechamento → cortar ou perguntar); e2e Electron: iniciar timer, `SIGKILL`, recuar `start_time` com `sql()`, reabrir e conferir o tratamento.

### APP-06. Boot sem proteção: falha no banco ou em um scheduler deixa o app sem janela e segurando a trava

- **Severidade:** alto. **Confiança:** CONFIRMADO o caminho; PLAUSÍVEL o gatilho.
- **Onde:** `src/main/index.ts:1884-1970` (tudo antes de `createWindow()` na linha 1970); `1879-1882`; `2005`.
- **Regra esperada:** o próprio código diz "Nenhuma falha do MCP pode impedir createWindow()"; o mesmo vale para o resto.
- **Evidência:** `initDatabase()`, `setupIpcHandlers()`, `startNotificationScheduler()` (roda `checkDueDateNotifications()` na hora), `initWorkflowRunner`, `startWorkflowScheduler`, `startFeedRetention`, `startJiraScheduler` rodam em sequência, sem `try/catch`, antes de criar a janela e a bandeja. Não há `process.on('uncaughtException'/'unhandledRejection')` em `src/main`. `window-all-closed` é vazio.
- **Cenário:** banco corrompido, disco cheio ou uma migração que lança: a promise do `whenReady` rejeita, não aparece janela nem bandeja, o processo fica vivo com a trava de instância. Abrir de novo cai em `second-instance`, que nem foi registrado (linha 1992 fica depois). O usuário só resolve matando o processo. Em execução, uma exceção dentro dos `setInterval` do main (prazo a cada minuto) abre o diálogo de erro do Electron a cada tique.
- **Como testar:** e2e Electron: gravar lixo em `ticktask.db` na pasta temporária do harness, abrir e exigir uma janela/diálogo de erro e saída limpa do processo.

### APP-07. `before-quit` fecha o banco sem esperar sync em andamento: worklog duplicado e envios pendentes perdidos

- **Severidade:** médio. **Confiança:** CONFIRMADO para os envios perdidos; PLAUSÍVEL para o worklog duplicado.
- **Onde:** `src/main/index.ts:2011-2022`; `src/main/jira.ts:488-498` (timer de 2 s), `510-512`; `src/main/debouncedSerialQueue.ts`.
- **Regra esperada:** `time_entries.jira_worklog_id` "é o que impede envio duplo"; salvar notas envia a descrição ao Jira.
- **Evidência:** `setTimeEntryWorklogId(entry.id, await api.addWorklog(...))`: se o app sai entre a resposta do Jira e a gravação, o id não é salvo e o próximo boot envia de novo. Os `setTimeout` do push de descrição e da fila do Notion dos cadernos morrem com o processo, sem flush.
- **Cenário:** fim do dia: parar o timer e clicar "Sair" em seguida (janela de cerca de 1 s) → worklog em dobro na issue. Editar notas de task Jira e sair em menos de 2 s → a descrição não vai; se alguém editar a issue depois, a importação troca as notas locais (APP-04).
- **Como testar:** e2e Electron com servidor Jira falso lento + `SIGTERM`; unit do "drenar antes de fechar" com promessas falsas.

### APP-08. Exclusão de worklog no Jira não tem nova tentativa e para no primeiro erro

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/jira.ts:536-545` (`deleteJiraWorklogs`), `593-598` (`syncDeletedTimeEntry`); `src/main/index.ts:1046-1051`, `1060-1065`.
- **Regra esperada:** `task:reset` e excluir sessão apagam o worklog correspondente.
- **Evidência:** `for (const worklogId of ...) await api.deleteWorklog(...)` dentro de um único `catch`: um 404 (worklog já apagado no Jira) ou uma queda de rede interrompe o laço. Os ids já foram apagados do banco (`resetTaskTimer` roda antes), então nada tenta de novo.
- **Cenário:** resetar o tempo de uma task Jira sem rede, ou com um worklog removido à mão no Jira: as horas restantes ficam na issue para sempre; o usuário vê só um erro genérico no Feed.
- **Como testar:** unit puro com API falsa (404 no primeiro id → os outros ainda são apagados; falha de rede → pendência guardada para tentar depois).

### APP-09. Evento do Google fica órfão quando a exclusão da task não consegue sincronizar

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/index.ts:463-472`, `525-526`, `1179-1180`; `src/main/googleCalendar.ts:346-383`.
- **Regra esperada:** "Task apagada ou desmarcada = conjunto vazio = eventos apagados."
- **Evidência:** `pushToGoogle` chama `runGoogleSync(id).catch(() => undefined)` uma vez. O comentário do código reconhece que "nenhum 'Ressincronizar' alcança uma task que não existe mais", e `syncAllToGoogle` só percorre `listGcalSyncedTaskIds()`. Se `isGcalConnected()` for falso (token revogado → `SIGNED_OUT`), a exclusão nem tenta.
- **Cenário:** apagar tasks com agenda ligada estando offline, ou depois de o token expirar: os eventos ficam na agenda "Pamis" para sempre, e só saem à mão.
- **Como testar:** unit puro de uma fila de exclusões pendentes; hoje dá para provar a falha com `fetch` falso que rejeita e conferir que nada fica registrado para depois.

### APP-10. `findTaskInNotion` engole erro e devolve "não existe": cria duplicata ou deixa de arquivar

- **Severidade:** médio. **Confiança:** CONFIRMADO o caminho; PLAUSÍVEL o gatilho (erro transitório/429).
- **Onde:** `src/main/notion.ts:732-767`, `570-589`, `795-801`; `140-175` (`findExistingDatabase`, mesmo padrão).
- **Evidência:** `catch (error) { console.error(...) } return null`. Em `syncTaskToNotion`, `null` leva a `pages.create`; em `deleteTaskFromNotion`, a `return false` sem aviso; em `findExistingDatabase`, a criar outro banco "GTD APP".
- **Cenário:** operação em massa (`task:bulkSetArchived` com 50 tasks dispara 50 sincronizações paralelas, cada uma com 4+ chamadas; o Notion limita a ~3 por segundo). As buscas que levam 429 viram "página não existe" e as tasks são criadas de novo.
- **Como testar:** unit puro com cliente falso: `databases.query` rejeita → `syncTaskToNotion` deve falhar, não criar.

### APP-11. Caminhos de escrita que não seguem a regra de sync com o Notion

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/index.ts:1490-1502` (`quickCapture:capture`), `1449-1458` (`context:update`, `context:delete`, `context:setTaskContexts`), `1563-1566` (`task:scheduleForDate`), `1164-1181` e `512-523` (exclusão).
- **Regra esperada:** "Task mutation handlers call `autoSyncToNotion(...)` after the DB write"; renomear/mesclar/excluir rótulo ressincroniza as tasks (comentário em `index.ts:529-530`).
- **Evidência:** a captura rápida cria a task sem `autoSyncTask`; `tag:setTaskTags` sincroniza mas `context:setTaskContexts` não (a propriedade "Contextos" existe no Notion); `context:update`/`context:delete` não chamam `syncTasksAfterTagChange` (o `context:merge` chama); a exclusão só arquiva no Notion com `autoSync` ligado.
- **Cenário:** task capturada pelo atalho não aparece no Notion até ser editada; contexto renomeado continua com o nome antigo no Notion; com auto-sync desligado, toda task apagada deixa a página no Notion.
- **Como testar:** e2e Electron com servidor Notion falso (contar chamadas por canal IPC); ou extrair os handlers de `index.ts` para um módulo testável com dependências injetadas.

### APP-12. Falha ao salvar notas só vai para o console

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/renderer/src/components/editor/TaskNotesEditor.tsx:75-77`, `88-90`, `126-128`.
- **Regra esperada:** erro assíncrono de IPC chega ao usuário (`showBoundary` ou `message.error`).
- **Evidência:** `.catch((e) => console.error('Falha ao salvar notas:', e))` nos três caminhos (debounce, clique em menção, desmontagem). Não há indicador de "não salvo".
- **Cenário:** disco cheio, banco fechado durante a restauração de backup, ou payload recusado: o usuário segue escrevendo e perde tudo ao sair da tela, sem nenhum sinal. O mesmo vale para o save do desenho, se seguir o padrão.
- **Como testar:** unit com jsdom: `save` rejeita → espera aviso visível e estado "pendente" mantido.

### APP-13. Notas editadas pouco antes de sair da task não chegam ao Notion

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/renderer/src/pages/SingleTaskPage.tsx:299-316`.
- **Evidência:** o envio do corpo ao Notion depende de `notesDirtyRef` e de um `setInterval(notesSyncInterval)`. A limpeza do efeito é só `clearInterval(interval)`: sair da tela com `notesDirtyRef.current === true` descarta a pendência. `task:updateNotes` no main não agenda sync de corpo.
- **Cenário:** intervalo de 60 s; o usuário escreve por 40 s e volta para a lista. O Notion fica com o corpo antigo até alguém editar a nota de novo naquela tela.
- **Como testar:** UI Playwright com Notion falso; ou mover a pendência para o main (fila por task) e testar puro.

### APP-14. Timer flutuante depende do renderer da janela escondida

- **Severidade:** médio. **Confiança:** CONFIRMADO (não aparece para timer iniciado pelo MCP); PLAUSÍVEL (contagem travando).
- **Onde:** `src/main/index.ts:638-649`, `887-902`; `src/renderer/src/stores/timerStore.ts:46-61`, `99-104`; `src/renderer/src/pages/FloatTimerPage.tsx:17-26`.
- **Regra esperada:** com timer rodando e a janela principal fechada/minimizada, o float mostra o tempo.
- **Evidência:** `updateFloatWindow` só envia se o float já está visível; quem o mostra são apenas os eventos `minimize` e `close`. O valor exibido vem pronto de `float:update`, emitido pelo `setInterval` de 1 s do renderer principal; `createWindow` não define `backgroundThrottling: false`.
- **Cenário 1 (confirmado):** janela na bandeja, o agente chama `work_session start`: o timer roda, mas o float não aparece. **Cenário 2 (plausível):** com a janela escondida há mais de 5 min, o Chromium reduz os timers de página oculta para 1 por minuto e o float passa a pular de minuto em minuto; os avisos de time leak atrasam junto.
- **Como testar:** e2e Electron (o harness já abre com `--hidden`): iniciar timer pelo MCP e checar `floatWindow` visível; validação visual do cenário 2 fica com o usuário.

### APP-15. Escritas em duas etapas sem transação: `task:update` e `drawing:save`

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/index.ts:1097-1113`, `1120-1132`.
- **Evidência:** `task:update` faz `assignTaskToTeam` → `applyStatusChange` → `updateTask(data)`. Se a mudança de status for recusada (task bloqueada, pai com subtarefa aberta), o time já foi trocado (e os workflows de entrada já foram para a fila) e os outros campos não foram gravados; o renderer mostra só o erro. `drawing:save` grava o PNG antes do JSON: se `updateTaskDrawing` falhar, MCP/Notion/export passam a servir um PNG que não corresponde ao JSON, o oposto do que o comentário do handler promete.
- **Cenário:** editar no inspetor status + time + prazo de uma task bloqueada: erro na tela, mas a task já foi entregue ao time.
- **Como testar:** e2e Electron pelo MCP/IPC; ou extrair o handler e testar puro com `applyStatusChange` que lança.

### APP-16. `write_drawing` do MCP depende de a janela principal renderizar enquanto está escondida

- **Severidade:** médio. **Confiança:** PLAUSÍVEL.
- **Onde:** `src/main/index.ts:970-974`; `src/renderer/src/main.tsx:19-25`.
- **Evidência:** o pedido só é recusado se a janela não existe ou está carregando; janela escondida na bandeja recebe o pedido. O renderer responde com `renderDrawingSkeleton(payload).then(...)` sem `catch`: se a renderização rejeitar, o main só percebe pelo tempo limite da ponte.
- **Cenário:** app na bandeja (o estado normal quando o agente trabalha) e o agente chama `write_drawing`: se o `exportToBlob` depender de pintura (`requestAnimationFrame` não roda em página oculta), a tool estoura o tempo e o desenho não é gravado.
- **Como testar:** e2e Electron: o harness abre com `--hidden`; chamar `write_drawing` e exigir PNG em `drawings/<id>.png`.

### APP-17. Restauração de backup: janela sem reversão, app vivo com banco fechado e risco de abrir a pasta errada

- **Severidade:** médio. **Confiança:** CONFIRMADO (trechos sem reversão e schedulers vivos); PLAUSÍVEL (troca de pasta).
- **Onde:** `src/main/index.ts:1725-1752`; `src/main/backup.ts:285-318`; `src/main/devUserData.ts:18-25`.
- **Evidência:** (a) o primeiro laço de `restoreSnapshot` (mover os itens atuais para `pre-restore-*`) está fora do `try`: falha no segundo `rename` deixa o `ticktask.db` movido e nada restaurado, e o diálogo afirma "Os dados anteriores foram mantidos". (b) Entre `closeDatabase()` e `relaunchApp()` ficam vivos os handlers IPC, o scheduler do Jira (o retorno de `startJiraScheduler` é descartado), a retenção do Feed e o Handy; `killAllTerminals()` e `shutdownHandy()` não são chamados e `app.exit(0)` pula o `before-quit`. (c) Em instalação antiga, a pasta de dados só é `~/.config/ticktask` se o `ticktask.db` existir: processo morto no meio da cópia → o boot seguinte escolhe `~/.config/pamis` e abre um app vazio. (d) As pastas `pre-restore-*` nunca são podadas.
- **Cenário:** queda de energia ou `kill` durante uma restauração grande: o usuário abre a Pamis e vê zero tasks; os dados estão em `~/.config/ticktask/pre-restore-*`, e nada na tela diz isso.
- **Como testar:** unit puro de `restoreSnapshot` com `fs` em `mkdtempSync` (falha injetada no primeiro laço); unit de `resolveUserDataOverride` com um marcador de restauração em andamento.

### APP-18. Task do Jira apagada na Pamis volta na próxima importação

- **Severidade:** médio. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/jira.ts:284-304` (upsert por `jira_key`, sem registro de exclusão).
- **Evidência:** `linked` vem de `listJiraLinkedTasks()`; issue atribuída sem task local vira `create`. Não há lista de chaves ignoradas.
- **Cenário:** o usuário apaga uma task importada que não quer acompanhar; no próximo ciclo ela reaparece (status do mapeamento, sem as notas e o tempo locais) e, com a importação automática, isso se repete para sempre.
- **Como testar:** unit puro em `planImport` com um conjunto de chaves dispensadas.

### APP-19. Chamadas de rede sem tempo limite próprio seguram filas e a importação

- **Severidade:** baixo. **Confiança:** PLAUSÍVEL.
- **Onde:** `src/main/jiraApi.ts` e `src/main/googleCalendarApi.ts` (nenhum `AbortSignal`/timeout); `src/main/index.ts:422-446`; `src/main/gcalSyncQueue.ts:7-12`.
- **Evidência:** `jiraImporting` só volta a `false` no `finally`; `runJiraImport` devolve `null` se já há uma importação. A fila por chave devolve a mesma promise enquanto a anterior não termina.
- **Cenário:** conexão que aceita e não responde: "Importar agora" não faz nada (retorno `null`, sem mensagem) e o indicador de sync gira por até 5 min (limite padrão do `fetch` do Node).
- **Como testar:** unit puro com `fetch` falso que nunca resolve + relógio falso.

### APP-20. `replacePageBody` apaga o corpo antes de escrever o novo

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/notion.ts:669-713`.
- **Evidência:** apaga todos os blocos, depois resolve imagens (upload) e só então faz `append` em lotes de 100. Erro no meio deixa a página vazia ou pela metade até a próxima sincronização.
- **Como testar:** unit puro com cliente falso que falha no segundo `append`.

### APP-21. `onSync*`/`offSync*` do Notion não removem o listener pela ponte de contexto

- **Severidade:** baixo. **Confiança:** PLAUSÍVEL.
- **Onde:** `src/preload/index.ts:713-730`; `src/renderer/src/components/shell/useIntegrationStatus.ts:81-90`.
- **Evidência:** é o único grupo que registra a função do renderer direto em `ipcRenderer.on` e tenta removê-la por identidade em outra chamada; funções que cruzam o `contextBridge` chegam como proxies novos, então o `removeListener` não casa. Os outros listeners devolvem um cancelador fechado sobre o handler. Também repassam o `event` cru ao renderer.
- **Cenário:** cada remontagem do shell (StrictMode em dev, reset do boundary raiz) soma um listener: a barra de status processa o mesmo evento várias vezes.
- **Como testar:** UI Playwright: remontar o shell e contar `ipcRenderer.listenerCount('notion:syncStart')` por `evaluate` no preload.

### APP-22. Recuperação do renderer desiste em silêncio; float pode não voltar

- **Severidade:** baixo. **Confiança:** CONFIRMADO (desistência); PLAUSÍVEL (float).
- **Onde:** `src/main/rendererGuard.ts:9-18`; `src/main/index.ts:597-622`.
- **Evidência:** depois de 3 recargas em 1 min, `shouldReloadRenderer` devolve falso e o handler só retorna: a janela fica morta, sem mensagem. `showFloatWindow` espera `ready-to-show` quando `isLoading()`; esse evento só dispara na primeira pintura, então um float recarregado pelo guard enquanto escondido pode nunca ser mostrado. Com o renderer principal morto, o timer store para e o float congela (APP-14).
- **Como testar:** unit de `rendererRecovery` já existe; falta e2e Electron com `forcefullyCrashRenderer` repetido e checagem de aviso.

### APP-23. Canais de `index.ts` sem validação na fronteira

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/index.ts:1083-1802` (cerca de 180 handlers com tipos só em TypeScript); contraste com `gitIpc.ts`, `filesIpc.ts`, `workflowSchemas.ts`.
- **Evidência:** `task:update`, `timeEntry:update`, `task:addManualTime`, `jira:saveBoards`, `gcal:setAutoSync` etc. recebem o payload direto (`area:create` nem tem tipo). Valor errado chega ao SQLite: `seconds` negativo, `NaN` ou string em `task:setTotalTime` só é barrado se a query barrar.
- **Como testar:** unit puro de schemas zod por domínio, no padrão de `workflowSchemas.ts`; um teste que falha quando um canal novo não tem schema (igual ao `toolAccess.test.ts`).

### APP-24. Chave do Notion em texto puro, e dentro dos backups

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- **Onde:** `src/main/notion.ts:86-98` (grava o JSON inteiro); CLAUDE.md, seção Backup ("as configs do Notion e do MCP").
- **Evidência:** Jira e Google usam `safeStorage`; `notion-config.json` guarda `apiKey` em claro e é copiado para cada snapshot (inclusive pasta sincronizada na nuvem), junto do token do MCP.
- **Como testar:** unit de `backupPlan` (itens do snapshot) e de um `sealToken` compartilhado.

### APP-25. Configs JSON gravadas sem troca atômica; leitura corrompida vira "desconectado"

- **Severidade:** baixo. **Confiança:** CONFIRMADO o caminho; PLAUSÍVEL o gatilho.
- **Onde:** `src/main/jira.ts:17-28`; `src/main/googleCalendar.ts:48-66`; `src/main/notion.ts:73-98`.
- **Evidência:** `fs.writeFileSync(configPath(), ...)` direto; `readConfig` devolve `{}` no `catch`. O `updateConfig` seguinte regrava só o patch por cima do vazio e a config antiga some (mapeamento de status, boards, `worklogSince`, `calendarId`). Perder o `calendarId` faz o app criar outra agenda "Pamis". As configs são relidas do disco em toda mutação de task (`jiraNotionFilter`, `scheduleJiraWorklogPush`, `isGcalConnected`).
- **Como testar:** unit puro de um `writeJsonAtomic` (arquivo temporário + `rename`) e de "leitura inválida não é sobrescrita".

### APP-26. Renderer: pontos menores de robustez e acessibilidade

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- `src/renderer/src/App.tsx:36-68`: não há rota `*`; hash desconhecido (por exemplo um `route` de item do Feed ou de `open_in_app`) mostra o shell com o miolo vazio.
- `src/renderer/src/components/shell/AppShell.tsx:136`: `<TerminalPanel />` fora de `RegionBoundary`; um erro de render nele derruba a tela inteira no boundary raiz.
- `src/renderer/src/main.tsx`: sem `unhandledrejection`/`error` globais; rejeição fora do React (handlers, stores) não vai para `app:logRendererError`.
- `src/renderer/src/hooks/usePersistedState.ts:9-16`: `JSON.parse(stored) as T` sem validar; preferência com formato antigo quebra a tela que a usa e o boundary não limpa a chave.
- `src/renderer/src/pages/HorizonsPage.tsx:536`: `<div className="ct-hzgoal" onClick=...>` sem `role`/`tabIndex`/tecla: inalcançável pelo teclado.
- `src/renderer/src/hooks/useTimer.ts`: hook antigo com contagem própria (`prev + 1`) e `console.log` a cada segundo; não tem chamador (só `useTimerStore` é usado). Código morto que diverge do store.
- `src/renderer/src/pages/QuickCapturePage.tsx` + `index.ts:694-698`: a captura fecha no `blur`; texto digitado e não enviado se perde ao clicar fora (sem rascunho).
- **Como testar:** UI Playwright (rota inválida, navegação por Tab em Horizontes); unit jsdom para `usePersistedState`.

### APP-27. Divergências entre o CLAUDE.md e o código

- **Severidade:** baixo. **Confiança:** CONFIRMADO.
- "rota atual em `App.tsx` com reset por `pathname + search`" e "painel [do terminal] montado em `App.tsx`": os dois ficam em `components/shell/AppShell.tsx`; `App.tsx` só tem as rotas.
- "`before-quit` e a restauração de backup as cancelam" / "As sessões morrem no `before-quit`": a restauração não chama `killAllTerminals()` nem `shutdownHandy()` (APP-17).
- "Se a descrição mudou no Jira, ela vence": só vale na importação (APP-04).
- "Task mutation handlers call `autoSyncToNotion`": há exceções (APP-11).

## 3. Criticidade das sub-áreas

| Sub-área | Criticidade | Justificativa (impacto × probabilidade × cobertura) |
| --- | --- | --- |
| Detalhe da tarefa + editor de notas (renderer) | **Crítica** | Perda de texto silenciosa no fluxo principal (app + agente). Gatilho diário. `pages` e `hooks` com 0% de cobertura. APP-01, 12, 13. |
| Sync Notion (`notion.ts`, `autoSyncToNotion`) | **Alta** | Duplicatas e desligamento silencioso num sistema externo; sem fila; `notion.ts` em 4,6%. APP-02, 03, 10, 11, 20. |
| Jira descrição/worklog (`jira.ts`) | **Alta** | Escreve em sistema compartilhado com outras pessoas (descrição, horas). `jira.ts` em 0%; só os planos puros têm teste. APP-04, 07, 08, 18. |
| Timer e float (`timerStore`, `stopTask`, janelas) | **Alta** | O número central do produto (tempo) pode estar errado e vaza para o Jira. `stores` em 19%. APP-05, 14. |
| Boot, quit e restauração (`index.ts`) | **Alta** | Baixa probabilidade, impacto total (app não abre, ou abre vazio). `index.ts` em 0%; o e2e atual só cobre workflows. APP-06, 07, 17. |
| Google Calendar | **Média** | Fila por task e plano puro testados; resta a falta de nova tentativa e os órfãos. APP-09, 19. |
| Preload / fronteira IPC | **Média** | Paridade perfeita hoje, mas sem teste que a guarde e sem validação em `index.ts`. APP-21, 23. |
| Recuperação do renderer, boundaries | **Média** | Regras puras testadas; o lado Electron não. APP-22, 26. |
| Git / Arquivos | **Baixa** | Fronteira validada, guardas de caminho e link corretas, testes com repo e pasta reais. Nenhum achado. |
| Terminal | **Baixa** | Sessões puras testadas, falha do `node-pty` isolada, descarte por dono coberto. Só o `TerminalPanel` fora de boundary (APP-26). |
| Handy / atalhos | **Baixa** | Órfão tratado por PID, assinatura conferida; `handy.ts` em 0%, mas o impacto é restrito ao ditado. |

## 4. Lacunas de teste e o que falta para Playwright no Electron

### Lacunas mais valiosas (ordem de retorno)

1. **Detalhe da tarefa × `tasks:refresh`** (APP-01): o teste que mais protege dado do usuário. UI Playwright, ou jsdom em `useTaskDetail` + `TaskNotesEditor`.
2. **Sincronização do Notion com cliente injetado** (APP-02, 03, 10, 20): hoje `notion.ts` usa um cliente de módulo. Extrair `syncTask(client, task, config)` como `googleCalendarApi.ts` faz e cobrir concorrência, 429 e `validation_error`.
3. **Decisão de push da descrição do Jira** (APP-04) e **exclusão de worklog** (APP-08): regras puras em `jiraPlan.ts`/`jiraWorklog.ts`.
4. **Regra de sessão longa/suspensão** (APP-05): módulo puro novo + caso no e2e com `sql()` recuando `start_time`.
5. **Boot com banco inválido e quit com sync em andamento** (APP-06, 07): dois casos no harness atual; não precisam de UI.
6. **Guarda de paridade preload × handlers × eventos**: transformar o script desta análise num teste vitest (regex sobre `src/preload/index.ts` e `src/main/**`), no espírito do `brandGuard.test.ts`. Barato e trava regressão.
7. **Handlers de `index.ts`**: extrair `setupIpcHandlers` em módulos por domínio com dependências injetadas (o padrão `StatusChangeDeps` já existe) para testar APP-11 e APP-15 sem Electron.
8. **Float e `write_drawing` com janela escondida** (APP-14, 16): e2e Electron, o harness já abre com `--hidden`.

### O que o harness precisa para UI com Playwright

Hoje `e2e/harness.ts` faz `spawn(ELECTRON, [ROOT, '--hidden', '--no-sandbox'])` e dirige tudo pelo MCP. Não há Playwright no `package.json`. Para UI:

- **Dependência e lançamento:** `@playwright/test` (ou `playwright-core`) como devDependency e `_electron.launch({ args: [ROOT, '--no-sandbox'], env, cwd })` no lugar do `spawn`. Reaproveitar o mesmo `env` do harness (HOME temporário, `TICKTASK_USER_DATA`, `XDG_*` removidos, D-Bus inexistente, `mcp-config.json` pré-gravado): é o que impede tocar no app instalado, nos atalhos do GNOME e nas notificações.
- **Modo visível:** uma opção `e2eApp({ hidden: false })`. Com `--hidden` a janela principal nunca dá `show()` e o Playwright não consegue checar visibilidade/foco. No CI, continua sob `xvfb-run` (job `e2e`).
- **Três janelas, mesmo bundle:** identificar cada `Page` pelo hash, não pela ordem: `app.windows().find(p => p.url().includes('#/float'))`, `#/quick-capture`, e a principal é a que sobra. Helper `mainPage()`, `floatPage()`, `capturePage()` com `app.waitForEvent('window')`, porque float e captura são criadas sob demanda.
- **HashRouter:** navegar com `page.evaluate(r => { location.hash = r }, '/task/12')` ou pelo evento real `app:navigate` (via MCP `open_in_app`); nunca `page.goto` com caminho, porque o bundle é `file://…/index.html#/rota`. Helper `goto(route)` que espera o título do shell.
- **Semear dados:** manter o caminho atual (MCP do harness e `sql()` com o app parado). Para dados com o app aberto, `page.evaluate(() => window.api.createTask({...}))` usa o preload real, e exercita a fronteira IPC de verdade.
- **Acesso ao main:** `electronApp.evaluate(({ BrowserWindow }) => ...)` para checar `isVisible()` do float, minimizar/fechar a principal, e disparar `render-process-gone`. Para acionar a captura sem atalho global: relançar com `--quick-capture` (cai em `second-instance`) ou `window.api.openQuickCapture()`.
- **Serviços externos falsos:** um servidor HTTP local para Notion/Jira/Google exige base de URL configurável. Hoje `@notionhq/client` e as URLs do Jira/Google são fixas: falta uma variável só de teste (ex.: `PAMIS_E2E_NOTION_URL`, lida só quando `PAMIS_E2E_DIR` existe) ou injetar `fetch` no boot. Sem isso, os achados de integração só são testáveis em unit.
- **Diálogos nativos:** `dialog.showSaveDialog/showOpenDialog/showMessageBox` travam o teste; substituir por `electronApp.evaluate` que troca `dialog.*` por respostas fixas antes da ação.
- **Estabilidade dos seletores:** os componentes são antd; preferir `getByRole`/`getByLabel` (os `aria-label` já existem no float e na captura) e criar `data-testid` só onde não houver papel acessível (linhas da lista, abas do detalhe, editor Tiptap).
- **Encerramento:** `electronApp.close()` passa pelo `before-quit`; manter o `SIGKILL` do harness para os casos de crash e a limpeza da pasta temporária.
- **Config separada:** `vitest.e2e.config.ts` pode continuar dono dos casos sem UI; os de UI em `playwright.config.ts` próprio (workers: 1, porque a porta do MCP e a trava de instância são por pasta), fora de `npm run test`.
- **Limite a registrar:** confirmação visual (layout, contagem do float de segundo em segundo) continua sendo validação do usuário; o Playwright cobre comportamento e estado, não aparência.
