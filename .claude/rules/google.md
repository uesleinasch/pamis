---
paths:
  - "src/main/google*.ts"
  - "src/main/gcal*.ts"
  - "src/main/drive*.ts"
  - "src/shared/taskTime.ts"
  - "src/renderer/src/components/drive/**/*"
---

## Google Calendar sync

Opt-in por task (`tasks.gcal_sync`), só app → Google, numa agenda secundária "Pamis" criada
pelo app com o escopo `calendar.app.created`. A agenda é achada só pelo id salvo (`calendarId`);
a que ainda se chama "TickTask" é renomeada no lugar (GET + PATCH `calendars/{id}`, que o escopo
permite para agenda criada pelo app) por `ensureCalendarName`, no primeiro sync e ao conectar, e
só se o nome for o antigo. `calendarNamed` na config guarda o id já conferido. A descrição dos
eventos é `Pamis #id`; os antigos (`TickTask #id`) viram update pelo diff no próximo sync da task. A conexão usa o cliente OAuth embutido no build
(`googleBuiltinClient.ts`, de `MAIN_VITE_GOOGLE_CLIENT_ID`/`_SECRET`: secrets do GitHub no
`release.yml`, `.env.local` no dev) ou, em "Avançado", um cliente próprio; `googleAccount.ts` (puro)
decide o cliente e lê os escopos concedidos. As permissões são incrementais (`include_granted_scopes`):
agenda e Drive (`drive.file`), guardadas em `scopes` no `gcal-config.json`; a agenda só sincroniza
com o escopo dela concedido. Time blocks viram eventos com hora; `scheduled_date` e
`due_date` viram eventos de dia inteiro; task finalizada ganha `✓ ` no título.

Não há tabela de vínculo: cada evento tem ID determinístico (`tick{taskId}b{blockId}`,
`tick{taskId}s`, `tick{taskId}d`) e `extendedProperties.private.taskId`. Com horário na task
(`scheduled_time`/`scheduled_end_time`, `due_time` — colunas `HH:MM` separadas das datas, regras em
`src/shared/taskTime.ts`), `s` e `d` viram eventos com hora em vez de dia inteiro. Sincronizar uma task é
recalcular o conjunto desejado (`gcalPlan.ts`, puro), listar o que existe no Google por essa
propriedade e aplicar a diferença (`googleCalendarApi.ts`, `fetch` injetado). Task apagada ou
desmarcada = conjunto vazio = eventos apagados. `gcalSyncQueue.ts` serializa por task.

`googleCalendar.ts` é o lado Electron: `userData/gcal-config.json` (refresh token via
`safeStorage`), OAuth loopback + PKCE (`googleOAuth.ts`). Em `index.ts`, `autoSyncTask(id)` dispara
Notion e Google; o Google só age em tasks com `gcal_sync = 1`, então **caminhos de exclusão filtram
os ids com `filterGcalSyncedIds` antes de apagar** e chamam `pushToGoogle` depois. A task apagada
fica em `pendingDeletes` (`gcal-config.json`, `queueGcalDeletes`) até um sync dela dar certo:
`retryGcalDeletes` tenta de novo na abertura, a cada `pushToGoogle`, ao conectar e no "Sincronizar
tudo". Handlers de time block também sincronizam. No MCP, use `afterCalendarChange(ids)`.

## Google Drive

Envio de notas (task, página, caderno inteiro) à pasta **Pamis** do Drive, com o escopo
`drive.file` do mesmo login do Google (`getGoogleAccessToken`/`hasDrivePermission` em
`googleCalendar.ts`). O pacote é o do export local: `googleDrive.ts` (lado Electron) exporta numa
pasta temporária com `exportTaskToLocal`, `exportPageInNotebookTree` ou `exportNotebookToDir` e
sobe a árvore. `googleDriveApi.ts` (REST, `fetch` injetado) e `driveSync.ts` (garante pastas, sobe
só o que mudou por md5, recria o que foi para a lixeira, `prune` manda para a lixeira o que saiu)
são puros e testados. A tabela `drive_files` (`driveFileQueries.ts`: `scope`
`app`/`task:<id>`/`notebook:<id>`, `rel_path`, `drive_id`, `md5`) é o vínculo; triggers a limpam
quando a task ou o caderno é apagado, e `ensureDriveSchema` roda no fim de `initDatabase()`.

- Task vinculada = linha raiz em `task:<id>`. `scheduleDriveTaskPush` (em `autoSyncTask`,
  `task:updateNotes` e `drawing:save`) reenvia com debounce numa fila única
  (`debouncedSerialQueue.ts`): em paralelo, duas tasks criariam a pasta Pamis duas vezes.
- Só o clique na tela (`interactive`) abre o navegador para pedir a permissão; o reenvio
  automático e o MCP falham com aviso. Estado de cada botão pelo evento `drive:status`.
- Reenvio automático que falha publica no Feed (`tellSyncError('Google')`, um por hora); sem a
  permissão, só o botão mostra a falha. `flushDrivePushes` roda no `before-quit`, antes do
  `drainSyncs`. Tempo limite: 30 s nas chamadas, 5 min no envio de arquivo (`UPLOAD_TIMEOUT_MS`).
- IPC `drive:status`/`send`/`unlink`/`sendNotebook`/`rootUrl`; MCP `integrations` com
  `export_task` + `destination: drive`, `export_page` e `export_notebook`.
