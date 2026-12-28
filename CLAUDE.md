# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Pamis (Personal Action & Mind Inbox System; antes CrafyTask e TickTask) is an Electron desktop app for personal task and time tracking, organized around GTD (Getting Things Done) concepts: an inbox, contexts, projects, areas, goals/horizons, weekly reviews, plus time tracking, recurring tasks, subtasks, and task dependencies. Local-first with SQLite; optional one-way+ sync to Notion. UI strings, task statuses, and categories are in Portuguese (e.g. status `inbox`/`aguardando`/`proximas`/`executando`/`finalizada`/`someday`).

## Marca: Pamis

O app se chama **Pamis** (Personal Action & Mind Inbox System), no feminino: "a Pamis". Antes foi
CrafyTask e, antes disso, TickTask.

- **Texto visível é sempre Pamis**: título das janelas, sidebar, bandeja, autostart, notificações,
  atalhos do GNOME, Configurações, mensagens e docs. O usuário nunca vê "CrafyTask" nem "TickTask".
  A exceção é o aviso de migração "CrafyTask agora é Pamis" (`components/shell/BrandNoticeModal.tsx`,
  aberto uma vez e de novo por Configurações → Sobre); docs podem citar o nome antigo só para
  explicar a migração.
- **Servidor MCP `pamis`**: nome no `McpServer`, no comando de registro (ponte stdio,
  `claude mcp add pamis … mcp-bridge.js`), no `server_info` e no `--mcp-config` dos passos de
  workflow. Os nomes `crafytask`/`ticktask` só aparecem na migração do registro
  (`mcpRegistration.ts`, Configurações → Servidor MCP) e na tradução das tools salvas nos agentes
  (`currentMcpTool` em `claudeArgs.ts`).
- **Pacote `pamis`**: `deb.packageName`, com `Replaces`/`Conflicts`/`Provides: ticktask` em
  `deb.fpm` (instalar o `pamis` remove o `ticktask`); arquivos `pamis-<versão>.*`; desktop entry
  `Name=Pamis` (`desktop.entry.Name`; o `Comment` vem de `linux.description`, que vence o
  `desktop.entry.Comment`, e é dela que o GNOME tira o remetente das notificações). O perfil AppArmor é
  `/etc/apparmor.d/pamis`: o `ticktask` substituído fica em estado `rc`, e o `postrm` dele apaga
  `/etc/apparmor.d/ticktask` num purge.
- **Logo**: só texto (`PamisLogo`, "P" com a sidebar recolhida), na fonte **Denk One**
  (`@fontsource/denk-one`, empacotada — o app é offline e a CSP não deixa buscar fonte remota),
  classe `font-brand` em `main.css` e cor `PALETTE[mode].brand` (`theme/tokens.ts`).
- **Integrações**: a agenda do Google e a raiz dos cadernos no Notion foram renomeadas no lugar para
  "Pamis" e "Cadernos Pamis" (mesmo id; ver "Google Calendar sync" e "Cadernos"). Eventos novos
  levam `Pamis #id`.
- **Guardas**: `src/main/brandGuard.test.ts` varre `src/renderer`, `src/main`, `src/preload`,
  `src/mcp-bridge` e `src/shared` e falha se "CrafyTask" ou "TickTask" aparecer fora da lista
  `ALLOWED` (o aviso de migração, `app.setName('TickTask App')`, o `User-Agent` do download do Handy,
  `LEGACY_CALENDAR_NAME` e `LEGACY_NOTEBOOKS_ROOT_TITLE`, que servem para achar o recurso antigo).
  `src/main/packaging.test.ts` guarda o `name: ticktask`, o pacote `pamis`, o perfil AppArmor e os
  nomes dos arquivos.
- **Recurso novo nasce Pamis**: texto, nome de arquivo, chave de preferência e identificador novos
  usam Pamis sempre que isso não quebra dados ou instalações existentes (ex.: a chave
  `pamis:brandNoticeSeen`). Não renomeie os identificadores antigos abaixo.

Ficam por compatibilidade com instalações e dados existentes, **não renomeie**:

- `name: ticktask` no package.json: define o executável `ticktask`, o `ticktask.desktop` e a pasta
  `~/.config/ticktask`, que o Electron cria (vazia) em todo boot. Não ponha `productName` no
  package.json. A pasta de dados não vem mais do `name`: `resolveUserDataOverride`
  (`devUserData.ts`, aplicado no topo de `index.ts`, antes da trava de instância única) a escolhe
  em todo boot. No app empacotado sem `TICKTASK_USER_DATA`, é `~/.config/ticktask` se ela tiver o
  `ticktask.db` (quem atualizou do CrafyTask/TickTask; nada é movido), senão `~/.config/pamis`.
  Por causa da pasta vazia que o Electron cria, a regra olha o banco, não a pasta.
- `productName: "TickTask App"` no `electron-builder.yml`: `/opt/TickTask App`, caminho a que o
  perfil AppArmor se prende e que fica gravado no autostart, nos atalhos do GNOME e no registro do MCP.
- `app.setName('TickTask App')` e `appId`/`AppUserModelId` `com.ticktask.app`.
- `ticktask.db`, `ticktask-dev`, `TICKTASK_USER_DATA` e o esquema `ticktask-asset://`.
- As chaves com prefixo `ticktask` do `localStorage` (`ticktask:*` e `ticktask.notebooks.*`: tema,
  densidade, visão das listas, último caderno…).
- `scripts/ticktask-backup.sh`, as variáveis `TICKTASK_DATA_DIR`/`TICKTASK_BACKUP_ROOT` dele e os
  rótulos do `MANIFEST.txt` do backup.
- Os caminhos `crafytask-capture`/`crafytask-dictation` dos atalhos do GNOME (`gnomeKeybinding.ts`).
- Os ids determinísticos `tick…` dos eventos do Google e o banco "GTD APP" do Notion.
- Identificadores de código em geral, e o nome da skill `design-crafytask`.

## Where the docs are

- **Site MkDocs** (`mkdocs.yml`, `docs/`) — publicado em https://uesleinasch.github.io/pamis/ :
  instalação, tutoriais, integrações, comandos, desenvolvimento e uma página por release em
  `docs/releases/`. Validar com `uvx --with mkdocs-material mkdocs build --strict -d /tmp/site`.

- **`docs/ui/`** — screen-by-screen map of the interface (written in pt-BR): every route, region and
  interactive element, plus the component library, the real design tokens and a catalogue of
  inconsistencies. Start at `docs/ui/README.md`. **Read the relevant screen doc before touching a
  page** — it records behaviour that isn't obvious from the JSX (persisted preferences, why the float
  appears).
- **Design review is mandatory.** Every change to a screen, visual component, theme, tokens or
  design docs loads the project skill `design-crafytask` before starting and runs the project
  agent `design-reviewer` (`.claude/agents/`) on the branch diff before opening the PR; fix what it
  reports or write down why not in the PR. A prototype feature that doesn't exist in the code and
  has no subtask becomes a new subtask of an **open** Pamis epic (the one the current work belongs
  to, or a new epic created for the leftovers); see "Subtarefas na Pamis" below.
- **Subtarefas na Pamis: nunca sob task finalizada.** Antes de criar uma subtarefa
  (`parent_task_id`), confira o status do pai: task ou épico em `finalizada` (ex.: #745, a
  refatoração visual) não recebe subtarefa nova. Achado que sobra de um trabalho vai para o épico
  aberto da vez ou para um épico novo criado para ele (ex.: #1140). Adiar um achado para fora da
  entrega atual é decisão do usuário: pergunte antes.
- **`docs/design/`** — the **target** interface of the visual refactor to Ant Design (pt-BR):
  `guia-de-design.md` (rules), `plano-de-refatoracao.md` (phases F0–F9, one subtask per PR, where the
  code lives), `prototipo/index.html` (the prototype the user approved) and `prototipo/checklist.json`,
  audited by `npm run design:audit`. Before touching any screen, load the project skill
  `design-crafytask` (`.claude/skills/`); it lists the sources of truth and the checks.
- **`docs/mcp-server.md`** — embedded MCP server: tool list and known limitations.
- **`ui-ux/`** — original (pre-antd) design system and mockups, superseded by `docs/design/`.

## Commands

```bash
npm run dev          # Run app with hot reload (electron-vite), com ELECTRON_DISABLE_SANDBOX=1
npm run build        # typecheck (node + web + tests) then build to out/
npm run typecheck    # tsc for tsconfig.node.json, tsconfig.web.json, e2e/ and ui-tests/
npm run lint         # eslint --cache
npm run format       # prettier --write
npm run start        # preview a built app
npm run test         # vitest run (config em vitest.config.ts, environment node)
npm run test:watch   # vitest in watch mode
npm run test:e2e     # build + e2e da Pergunta no app Electron real (vitest.e2e.config.ts, e2e/)
npm run build:linux  # package AppImage + .deb (Linux é o único alvo)
npm run build:unpack # build + electron-builder --dir (no installer)
```

O app empacotado usa `<appData>/pamis`, ou `<appData>/ticktask` quando ela tem o `ticktask.db`
(ver "Marca: Pamis"). `dev` e `start` (app não empacotado) usam uma pasta de dados própria — `<appData>/ticktask-dev`
(no Linux, `~/.config/ticktask-dev`) — em vez da do app instalado: banco vazio, e o dev roda ao lado
da instância instalada, já que a trava de instância única é por pasta. `TICKTASK_USER_DATA=<pasta>`
troca a pasta em qualquer build (`devUserData.ts`, aplicado no topo de `index.ts`, antes da trava).
Não copie `notion-config.json` nem `mcp-config.json` para a pasta de dev: o dev escreveria no mesmo
Notion e disputaria a porta do MCP (a porta padrão do dev é `39238`, `DEV_DEFAULT_PORT`; a do app
empacotado, `39237`). Bind que falha na abertura tenta de novo (`mcpStartSettled`, 1 s, 3 s e 10 s)
e, se não sobe, vira item no Feed com a porta.

Single test file / single case:

```bash
npx vitest run src/main/taskQuery.test.ts
npx vitest run src/main/taskQuery.test.ts -t "nome do caso"
npm run typecheck:node   # or typecheck:web / typecheck:tests — narrow the tsc run while iterating
```

Tests run on **vitest** (`vitest.config.ts`, `environment: 'node'`, include `src/**/*.test.ts`) and
cover the pure modules — query building (`taskQuery`), tag merge/rename (`tagQueries`),
ProseMirror↔Markdown (`notesMarkdown`), ProseMirror→Notion blocks (`notionBlocks`), note
format/layout math, the auxiliary-window guard (`timerWindow`), the Google Calendar plan/API/OAuth
modules, backup planning, due-date notices and most of `src/main/mcp/`. Anything that imports
`electron` or `better-sqlite3` is not testable as-is; extract the logic into a pure module next to
it (as `src/main/taskQuery.ts` does for `database.ts`, or `tagQueries.ts` does by taking an
injected `SqliteLike`) and test that.

The runner wiring that only exists inside Electron is covered by **`npm run test:e2e`**
(`e2e/*.test.ts` on the shared `e2e/harness.ts`, its own `vitest.e2e.config.ts`, files in sequence,
outside `npm run test`). It builds `out/`, starts the real app with `--hidden` in a temporary `HOME`
and `TICKTASK_USER_DATA` (a pre-written `mcp-config.json` turns the MCP on at a free port), without
the session D-Bus and with `XDG_SESSION_TYPE`/`XDG_CURRENT_DESKTOP` removed, so it never touches the
installed app, GNOME shortcuts or notifications. Claude Code is `e2e/fake-claude.mjs`, found as
`~/.local/bin/claude` of that `HOME`. It reads the prompt from stdin, emits `init`/`result` in
`stream-json` and logs each launch (run, step, pid, argv, prompt) to `calls.jsonl` in the temporary
folder (`PAMIS_E2E_DIR`). It fails a `--resume` whose session is neither the step's own (relaunch,
answered with `RETOMADA:` + prompt) nor one emitted before (the next step of a single session).
Prompt commands: `RODAR_WORKFLOW <id> <input>` (`run_workflow`), `PERGUNTAR confirmar|texto <q>`
(`ask_user`; with ` DESISTIR` it drops the call once the test creates the `desistir` file),
`PERMISSAO` (`ask_permission` for `Bash` `npm test`), `LISTAR_TOOLS` (`tools/list` with the step
token), `DORMIR` (sleeps 60 s); otherwise it echoes `ECO: <prompt>`. Everything is driven through
the MCP (`write_workflow`, `manage_*`, `run_workflow`, `workflow_runs`, `feed answer`). The harness
closes the app with `SIGTERM` (graceful `before-quit`) or `SIGKILL`, and edits the stopped app's
database with `sql()`, which runs the repo's `better-sqlite3` under `ELECTRON_RUN_AS_NODE`:
that is how the deadline case expires `expires_at` without waiting. The CI
runs it under `xvfb-run` (job `e2e` in `ci.yml`).
`e2e/sandbox-electron.test.ts` is the exception that skips the harness: it runs the vitest suite of
`src/main/mcp/codeMode/` (the QuickJS wasm sandbox of the future code mode) under the repo's
Electron binary with `ELECTRON_RUN_AS_NODE`, so the wasm is proven on Electron's V8, not only Node's.
The sandbox runs each script in a fresh `worker_threads` worker (`codeMode/worker.ts`); the main
side (`sandbox.ts`) keeps calls, logs and the clock, and `terminate`s the worker at the deadline or
when a CPU slice the worker reports runs past the limit plus `cpuGraceMs`: QuickJS cuts CPU itself
but only checks every ~10 000 steps, so a heavy native op per iteration would otherwise block. Electron's workers
cannot read `app.asar`, so the worker is a self-contained bundle (the QuickJS packages are
devDependencies, `quickjs-emscripten-core` aliased to its CJS build in `electron.vite.config.ts`)
imported with `?modulePath`, read by the main and started with `eval: true`. `vitest.config.ts`
mimics `?modulePath` with an esbuild bundle.

`build` (and `dist`/`build:unpack`) runs `typecheck` first, so a type error fails it —
but `build:linux` calls `electron-vite build` directly and skips it. After meaningful changes run `npm run typecheck && npm run lint` to validate.

`npm run lint` reports pre-existing prettier warnings across the repo. Do **not** run
`prettier --write` on a whole legacy file to silence them — it rewrites hundreds of untouched lines
and buries the real diff. Format only the files you created.

## Architecture

Standard electron-vite three-context layout. Understanding the **data round-trip** matters more than any single file:

```
renderer (React)  →  preload (window.api)  →  main (ipcMain.handle)  →  database.ts (SQLite)
   src/renderer/src      src/preload/index.ts      src/main/index.ts        src/main/database.ts
```

- **src/main/** — Node side. `index.ts` (windows, lifecycle, ~130 `ipcMain.handle` registrations in `setupIpcHandlers()`, global shortcut, PDF export via `webContents.printToPDF`). `database.ts` owns the schema + every query as an exported function. `notion.ts` is the Notion client/sync. Around it sit the pure/leaf modules: `taskQuery.ts` (WHERE/ORDER builder), `tagQueries.ts` (tag CRUD/merge over an injected `SqliteLike`), `shared/notesMarkdown.ts` and `shared/markdownToProsemirror.ts` (ProseMirror JSON ↔ Markdown, also used by the renderer for agent and skill text), `notionBlocks.ts` (ProseMirror → Notion blocks), `notionFileUpload.ts` (image upload to Notion), `notesAssets.ts` (local image store + `ticktask-asset://` protocol), `localExport.ts` (task → Markdown file with YAML frontmatter + copied assets).
- **src/preload/index.ts** — exposes a single `api` object on `window.api` via `contextBridge` (and `@electron-toolkit/preload`'s `electron`). Every method is a thin `ipcRenderer.invoke('domain:action', …)` wrapper. `index.d.ts` types `window.api` for the renderer.
- **src/renderer/src/** — React 19 app. `main.tsx` → `App.tsx` (uses **`HashRouter`** — required because Electron loads the renderer over `file://`). Pages in `pages/`, reusable components in `components/` (antd is the component base; own pieces such as `chips/` and `shell/` sit on its tokens), data-fetching logic in `hooks/` (one hook per domain: `useTasks`, `useProjects`, `useLabels`, `useCalendar`, `useWeeklyReview`, `useTaskDetail`, `useNotification`, plus the UI-only `useLoadMoreSentinel` — IntersectionObserver that asks `useTasks` for the next SQL page — and `usePersistedState` for view preferences), Zustand `stores/timerStore.ts` for the live timer.
- **src/shared/types.ts** — the single source of truth for domain types (`Task`, `Project`, `Context`, `Area`, `Goal`, `TimeBlock`, `WeeklyReview`, the `Create*/Update*Input` variants, and the status/category/energy unions). Imported by all three contexts.

### IPC conventions

- Channels are named `domain:action` — e.g. `task:create`, `project:getTasks`, `schedule:getWeekly`, `notion:syncAllTasks`, `timeBlock:getForMonth`, `stats:period`. Adding a backend capability almost always means adding a matching channel in all three places.
- Renderer→main is request/response via `invoke`/`handle`. Main→renderer pushes are **events** sent with `webContents.send`: `tasks:refresh`, `float:update`, `float:clear`, `timer:stopped`, `task:unblocked`, and `notion:syncStart`/`syncSuccess`/`syncError` (`onNotionSync`). The renderer subscribes via `window.api.on*` listeners, each returning its own canceller (a function that crosses the `contextBridge` arrives as a new proxy, so `removeListener` by identity never matches) (e.g. the shell's `StatusBar`, which turns the Notion/Jira/Google sync events into per-integration state, and the float timer).
- Every channel of `index.ts` is registered through `handle`, which validates the arguments with
  the zod tuple of `IPC_ARGS` (`ipcSchemas.ts`) before the listener runs; a channel without schema
  throws. `ipcSchemas.test.ts` fails when a channel has no schema (or a schema has no channel) and
  when the preload sends more arguments than the tuple. Objects are `z.looseObject`: the known
  fields are typed and the unknown ones pass (the queries pick their own columns). The other IPC
  modules (`workflowIpc`, `filesIpc`, `gitIpc`, `notebookIpc`) validate on their own.
- Task mutation handlers in `index.ts` call `autoSyncTask(...)` after the DB write (Notion when auto-sync is enabled, Google for `gcal_sync` tasks, Jira description and worklog) — keep that side effect in mind when touching task handlers.

### Adding a feature (the cross-cutting path)

A typical new capability touches, in order: `src/shared/types.ts` → a query fn in `src/main/database.ts` → a `handle('domain:action', …)` in `src/main/index.ts` (inside `setupIpcHandlers`) plus its argument schema in `src/main/ipcSchemas.ts` → a wrapper in `src/preload/index.ts` **and** its type in `index.d.ts` → a hook in `src/renderer/src/hooks/` → page/component + (if a new screen) a `<Route>` in `App.tsx`.

A **new screen** needs two more touches: its `<Route>` nested under `<AppShell>` in `App.tsx`
(`/float` and `/quick-capture` stay outside the shell), and an entry in
`components/shell/navigation.ts` (`NAV_GROUPS`/`NAV_FOOTER`, plus `navKeyFor`/`screenTitle` if the
route has an id) with its lucide icon in `SiderNav.tsx`. `AppShell` (antd `Layout`) renders the
sidebar, the header (screen title + "Nova tarefa") and the route inside a `RegionBoundary`, on every
route. The page itself must use `h-full`, never `h-screen`: the `Content` already subtracted the
header, and the extra height can be scrolled by a programmatic `scrollIntoView` (see
`docs/ui/02-detalhe-da-tarefa.md`).

## Database

- File: `app.getPath('userData')/ticktask.db` (em dev, `ticktask-dev/` — ver **Commands**). Opened with `journal_mode = WAL` and `foreign_keys = ON`. `initDatabase()` runs at startup.
- 33 tables: `tasks`, `time_entries`, `tags`, `task_tags`, `projects`, `contexts`, `task_contexts`, `weekly_reviews`, `task_dependencies`, `areas`, `goals`, `time_blocks`, `note_assets`, `notebooks`, `notebook_sections`, `notebook_pages`, `task_status_events`, `task_history`, `app_prefs`, `project_milestones`, `drive_files`, plus Workflows e Times (`workflowQueries.ts`, `teamQueries.ts`): `agents`, `agent_skills`, `agent_skill_links`, `workflows`, `workflow_runs`, `workflow_run_steps`, `agent_teams`, `team_members`, `team_member_workflows`, `team_member_agents`, `team_entry_workflows`, e o Feed (`feedQueries.ts`): `feed_items`.
- **Migrations are imperative, inline in `initDatabase()`** — `CREATE TABLE IF NOT EXISTS` plus `ALTER TABLE`s through `alter()` (`runMigration` in `schemaMigration.ts`: only "duplicate column" is silent; any other failure is logged and returned by `initDatabase()`, and the boot posts it to the Feed). The schema version is `PRAGMA user_version` (`SCHEMA_VERSION`; bump it with every new migration): a newer database opened by an older app also goes to the Feed. Changing a `CHECK` constraint requires the create-new-table-and-copy dance (see `migrateTasksTableForSomedayStatus` in `src/main/database.ts`, used to widen the task `status` CHECK). There is no migration framework — follow the existing pattern.
- **Boot protegido.** If `initDatabase()` throws, `recoverFromDatabaseFailure` (`databaseFailure.ts`,
  texts in the pure `bootGuard.ts`) shows a native dialog with the reason and "Restaurar backup…"
  (`chooseSnapshotFolder` → `stageSnapshot` → `restoreSnapshot` → relaunch), "Abrir pasta de
  dados" and "Sair" (exit 1, which frees the single-instance lock); started with `--hidden`
  (autostart) it only notifies and exits 1. Every later boot step runs through `runGuarded`: one
  that throws does not stop the window, the tray or the rest, and becomes a `sistema` Feed item.
- All queries use better-sqlite3 prepared statements; multi-step writes use `db.transaction(...)`.
  Uma operação que junta vários serviços (time + status + campos em `task:update`/`update_task`,
  finalizar pai com as filhas) roda em `atomically` (`database.ts`, sobre `atomicWrite.ts`): tudo
  ou nada, e o que sai do banco (sync, fila do time, eventos, Feed) vai por `afterCommit`, que
  só roda depois do commit e é descartado no rollback.
- `tasks.status_changed_at` (when the status last changed, used by the health indicators in
  `healthQueries.ts`) is kept by two SQLite triggers, not by the handlers, so every writer (IPC, MCP,
  Jira import) is covered. Two more triggers append every status change (and the creation) to
  `task_status_events` (`from_status`, `to_status`, `changed_at`), the history behind the weekly
  Inbox rate; it only starts when the triggers are installed. A `tasks` rebuild drops triggers:
  `ensureStatusChangedAt` runs at the end of `initDatabase()` and recreates all four.
- Timer sessions are cut at the app's last sign of life (`timerSessions.ts`, pure, tested;
  `timerGuard.ts` is the Electron side). A heartbeat every 30 s (and on `powerMonitor`
  `suspend`/`resume`, and at quit/restore) writes `time_entries.alive_seconds`, the elapsed time the
  app saw. Opening the app closes every open session at `start_time + alive_seconds`; a heartbeat
  after more than 120 s of silence (suspension, hung process, clock jump) does the same. A task cut
  while in `executando` goes to `proximas` through `applyStatusChange`, and each cut publishes a
  `sistema` Feed item with the time not counted; only the seen time reaches `total_seconds` and the
  Jira worklog. A partial unique index allows one open session per task. Archiving a task stops its
  timer (`archiveTask`/`setTasksArchived`).
- `tasks.total_seconds` has one writer, `shiftTaskTotal` in `timeEntryQueries.ts` (pure, tested),
  which only adds or subtracts a delta: stop, manual time, reset, set total, session edit/delete and
  the cut all go through it, and totals are never recomputed from the sessions (old totals without
  sessions stay). `totalSecondsGuard.test.ts` fails if another file in `src/main` assigns it.
- Project milestones (`project_milestones`, `milestoneQueries.ts`, pure and tested): kind
  `inicio`/`desenvolvimento`/`fim` (a partial unique index allows one início and one fim per
  project), manual `done_at`. A task points to one through `tasks.milestone_id`; the trigger
  `tasks_milestone_follows_project` clears it when the task changes project, so every writer is
  covered. `ensureMilestoneSchema` runs last in `initDatabase()` and recreates it after a rebuild.
  IPC `milestone:*`; the task side goes through `task:update` (`milestone_id`); MCP tool
  `project_milestones` plus `milestone` on `create_task`/`update_task`.
- Execution order: `tasks.sequence` (`sequenceQueries.ts`, pure and tested; local, never synced),
  scoped to the siblings: top-level tasks of a project (opt-in, `NULL` = outside the sequence) or the
  subtasks of a task (`NULL` = after the numbered ones, by creation; `getSubtasks` orders by it).
  `setSequence` is the only writer and renumbers 1..n; a finished task keeps its place. The trigger
  `tasks_sequence_follows_owner` clears it when the task changes project or parent. The project's next
  action is the chosen `next_task_id`, then the first actionable of the sequence
  (`NEXT_IN_SEQUENCE`, shared with the health indicator; rule in `shared/sequence.ts`), then the latest
  `proximas`. IPC `project:setSequence`/`subtask:reorder`; MCP tool `task_sequence`.
- Work mode (`shared/workMode.ts`, pure and tested; ADR 0007): `work_mode` on `tasks` and `projects` is a
  partial JSON (`subagents`, `max_subagents`, `parallel`, `method`, `model`), local, never synced.
  `resolveWorkMode` resolves each option on its own: task, parent task, project, default, with the
  source of each value (`getTask` brings `parent_work_mode` and `project_work_mode`). Written by
  `task:update`/`project:update` as the whole partial object (`null` inherits everything) through
  `serializeWorkMode`, which stores the model as a full id (`claude-opus-5-6`) and refuses an alias.
  The MCP merges instead (`mergeWorkMode`: only the sent options change, `null` inherits) through
  `create_task`/`update_task` (`work_mode`) and `manage_structure` (`fields.work_mode`);
  `work_session start` and `get_task` answer `work_mode` (`mcp/workModeGuide.ts`: settings with source
  and instructions) only when something is set. `modelAgents.ts` keeps one agent per model in use in
  `~/.claude/agents/pamis-<model>.md` (on boot and on every `work_mode` write), touching only files
  with its marker; unpackaged runs do it only with `TICKTASK_USER_DATA` set.
  With `parallel`, the instructions guide the worktree (the agent creates it and records
  `tasks.worktree_dir`, local, through `update_task`; `matchByDirectory` finds the task from inside it)
  and `parallel_subtasks` splits the open subtasks, or siblings, into `free` and `waiting`.
  The read-only tool `parallel_guide` (`mcp/parallelGuide.ts`) holds the full guide.
  `repoNeighbors.ts` (over the pure `sameRepo.ts`, by `git-common-dir`) finds other `executando` tasks in
  the same repository: `work_session start` (`same_repo_tasks`) and the task screen (`git:neighbors`)
  warn, never block; tasks in parallel mode are left out.
- `task_history` holds the written entries of a task's history (`checkpoint`, `operation`, `note`;
  origin `app` or `mcp`), with the task status at that moment. `listTaskHistory`
  (`taskHistoryQueries.ts`, pure, tested) merges them with `task_status_events`, so status moves are
  never copied into it. MCP tools that write to a task append an `operation` entry by themselves
  (`recordOperation` in `mcp/effects.ts`, texts in `mcp/operationSummary.ts`); the table is not
  pruned. An entry may carry `session_id`, the client session that wrote it; `work_session start`
  returns the last one (`getLastSession`) so the agent can resume that conversation. The MCP tool
  `task_history` reads and appends; the task screen shows it in
  the Histórico tab (`TaskHistoryPanel`, IPC `task:history`/`task:addHistory`).
- Dashboard period stats (`stats:period`, `StatsPeriod` → `PeriodStats`) come from
  `statsQueries.ts` (pure, tested): sessions clipped to the period and to now, split per local day
  and hour, compared with the previous period of the same length, project filter in SQL.

### Task listings

- `listTasks(filters: TaskListFilters)` is the single listing entry point. **Filtering and sorting
  belong in SQL, never in the renderer** — the `WHERE` is assembled by `buildTaskListQuery` in
  `src/main/taskQuery.ts` (pure, unit-tested), which also accepts `limit`/`offset`.
- Listings project through `TASK_LIST_COLUMNS`, which **omits `notes`** (the Tiptap JSON) and
  truncates `description`. Anything needing the full body uses `getTask`, or `listTasksForSync` —
  the Notion sync serializes both fields whole.
- Never enrich rows one by one: `enrichTasks(rows)` resolves tags, contexts, subtask counts and
  `is_blocked` with four aggregate queries per batch.
- `tasks.notes_text` is the plain text of `notes`, derived in `updateTaskNotes` (the only writer
  of task notes: IPC, MCP and the Jira import go through it) with `notesPlainText.ts`, same design
  as `notebook_pages.search_text`. `searchQueries.ts` (pure, tested) owns the column's migration
  and `searchAll`, the text search over tasks, pages, history and projects behind the MCP tool
  `search`.
- **Exclusão de task** tem um caminho só: `deleteTasksWithEffects` (`taskDeletion.ts`, puro e
  testado; deps montadas em `index.ts`), usado por `task:delete`/`bulkDelete`/`deleteArchivedBefore`,
  pela recorrência e, pelo `effects.deleteTasksWithEffects`, pelo `delete_tasks` do MCP. Com as
  subtarefas, ele cancela as execuções (`cancelRunsOfTasks`), fecha os terminais, arquiva no
  Notion (`archiveInNotion`, mesmo com o auto-sync desligado), apaga as linhas, avisa a janela (`timer:stopped` das que tinham timer e `tasks:refresh`), apaga o PNG do desenho e as imagens das notas e manda ao Google. As imagens vão por
  lixeira: o trigger `note_assets_to_trash` (`noteAssetTrash.ts`) guarda o arquivo de toda linha
  apagada de `note_assets` (cascata de task ou página inclusive) e `purgeDeletedNoteAssets`
  (`notesAssets.ts`) apaga do disco, na exclusão e na abertura do app.
- Screens that need a slice ask for that slice: `task:listRunning` (timer store),
  `task:listActiveLight` (task pickers), `schedule:getForDate` (today's tasks). Pulling the whole
  list to `Array.filter` it in the renderer is the pattern this replaced.

## Rich notes (Tiptap)

Each task carries a `notes` column holding **ProseMirror JSON** (migrated away from an earlier
Editor.js format). The editor lives in `src/renderer/src/components/editor/`: `TaskNotesEditor.tsx`
mounts Tiptap with the extension set in `extensions.ts` (starter kit, tables, highlight, images,
file handler, drag handle, mention), plus a slash menu (`slash/`), `@` mentions of other tasks
(`mention/`, backed by `notes:searchMentions`), a bubble toolbar, and `FocusOverlay` for the
task detail's focus mode. `notesFormat.ts` holds the pure bits and is unit-tested.

The JSON is converted, never stored twice: `notesMarkdown.ts` for Markdown (local export),
`notionBlocks.ts` for Notion blocks. Pasted/dropped images go through `notesAssets.ts` — bytes land
in `userData/notes-assets`, a row in `note_assets`, and the document references them by the
privileged `ticktask-asset://` scheme registered in `index.ts` (`registerSchemesAsPrivileged` at
module scope, `registerAssetProtocol()` after `app.whenReady`). Pushing the same note to Notion
re-uploads those bytes via `notionFileUpload.ts`; `@notionhq/client` is pinned to v4 because the
upload API differs across majors.

## Desenho por task (Excalidraw)

Cada task tem um desenho, na aba **Desenho** do mesmo painel das notas. O JSON do Excalidraw vive
na coluna `drawing` de `tasks`; o PNG derivado vai para `userData/drawings/<taskId>.png`, gravado
no mesmo IPC (`drawing:save`) que grava o JSON — MCP, Notion e export local leem esse PNG, então
as duas escritas não podem divergir. Toda gravação (IPC de task e de página, `write_drawing`) passa
por `saveOwnerDrawing` (`drawingAssets.ts` sobre `drawingStore.ts`, puro e testado): fila por dono,
PNG num arquivo temporário renomeado depois do JSON (que volta ao anterior se o rename falhar), PNG
apagado quando não há preview, nada gravado se o dono sumiu e `expected` para recusar se o JSON
mudou. O editor (`components/editor/TaskDrawingEditor.tsx`) é carregado com `React.lazy`: o pacote
é grande e só a aba de desenho paga por ele; recarrega/avisa escrita de fora pela mesma regra das
notas (`notesSync.ts`).

O MCP também desenha (`write_drawing`): o main não tem como gerar o PNG, então pede à janela
principal (`drawingRenderBridge.ts`, puro e testado → evento `drawing:renderRequest` →
`renderer/src/lib/drawingRender.ts`, que usa `convertToExcalidrawElements` e `exportToBlob` →
`drawing:renderResult`) e só então grava JSON e PNG juntos, com `expected` = o desenho lido antes
de gerar; se mudou no meio, relê e gera de novo (até 5 vezes). A ponte espera a janela terminar de
carregar (`waitFor`, até 10 s) antes de recusar. O guia que o cliente lê está em
`mcp/drawingGuide.ts`.

As fontes do Excalidraw são servidas pelo protocolo `ticktask-asset://` (host `excalidraw`), não
por `file://` — o renderer roda em origem opaca em produção e o Chromium recusa carregar fontes
dali. A CSP em `src/renderer/index.html` precisa listar o esquema em `font-src` e `img-src`.

## Cadernos

Tela `/notebooks`: Caderno → Seção → Página (até 2 níveis de subpágina), cada página com as abas
Notas e Desenho da task. Decisões em `docs/adr/0001-cadernos.md`; tela em `docs/ui/17-cadernos.md`.

- Schema e queries em `notebookQueries.ts` (puro, `SqliteLike`, testado), chamado de
  `initDatabase()` por `ensureNotebookSchema`. Regras de árvore em `src/shared/notebookTree.ts`,
  usadas pelo renderer e revalidadas no main. IPC em `notebookIpc.ts` (`notebook:*`, `section:*`,
  `page:*`); mutações de estrutura emitem `notebooks:refresh`.
- Notas, imagens e desenho têm um **dono** (`NotesOwner = { kind: 'task' | 'page', id }`), não um
  `taskId`. Os editores recebem `owner`; `components/editor/notesOwner.ts` escolhe o canal.
  `note_assets` tem `task_id` **ou** `page_id` (CHECK); o PNG de página fica em
  `drawings/pages/<id>.png`. Código novo que grava nota/imagem/desenho deve receber o dono.
- Notion: hierarquia de páginas sob a raiz "Cadernos Pamis" (`notionNotebooks.ts`; decisões puras
  em `notionNotebookPlan.ts`). A busca da raiz aceita o título novo e o antigo ("Cadernos
  TickTask"), e `ensureRoot` renomeia no lugar a raiz que ainda tem o antigo (`rootNeedsRename`);
  título escolhido pelo usuário fica. Tudo passa por uma fila única com debounce (`debouncedSerialQueue.ts`)
  em `notebookIpc.ts` — em paralelo, duas páginas criariam a mesma seção duas vezes. O SDK v4 não
  move página: pai diferente = arquivar e recriar. `replacePageBody` (em `notion.ts`) reescreve o
  corpo de task e de página e preserva blocos `child_page`.
- `notebookService.ts` concentra o que IPC e MCP compartilham: refresh, fila do Notion, exclusão
  (apaga PNGs e arquiva no Notion). Escrita nova em caderno passa por ele, não direto pela query.
- Busca em SQL sobre `notebook_pages.search_text` (texto puro derivado do JSON em
  `updatePageNotes`, via `notesPlainText.ts`). A menção `@` sugere páginas; clicar numa menção abre
  task, projeto ou `/notebooks?page=<id>` (`mention/mentionRoute.ts`).
- MCP em `mcp/tools/notebooks.ts`; export local em `notebookExport.ts` (+ `notebookExportPlan.ts`,
  puro), reaproveitando `copyNoteAssets`/`writeDrawingFiles` de `localExport.ts`.
- `notion.ts` não pode chamar `app.getPath` no escopo do módulo: as tools do MCP o importam e o
  `transport.test.ts` carrega todas elas sob o Node puro.

## Terminal embutido

Cada task pode ter `working_dir` e `start_command` (colunas locais: não vão ao Notion nem ao Jira;
`git_branch` e `pr_url`, gravadas pelo MCP com `setTaskGitLink`, seguem a mesma regra); sem
`working_dir`, a task herda `projects.working_dir` (`effectiveWorkingDir` em `shared/workingDir.ts`). O
painel (`components/terminal/`, montado em `components/shell/AppShell.tsx`) usa `@xterm/xterm`; o PTY é `node-pty`, só no
main. `terminalSessions.ts` é puro e testado (sessões, ring buffer de ~200 KB, coalescência de
output a cada 10 ms, `seq` por envio para o replay não duplicar); `terminal.ts` é o lado Electron e
importa `node-pty` sob demanda, para um binário com ABI errada degradar só o painel. As sessões
morrem no `before-quit`, na restauração de backup e quando o dono é apagado. A sessão tem um dono (`TerminalOwner`: task ou
projeto; a de projeto abre em `projects.working_dir`, pelo botão no cabeçalho do projeto):
a exclusão de task (`deleteTasksWithEffects`, ver "Task listings") chama
`disposeTerminalsForTasks`; `project:delete` e o `manage_structure` do MCP (`deleteProjectWithEffects`)
chamam `disposeTerminalsForProjects`. Shell e "timer no
primeiro comando" ficam em `localStorage`. `start_command` com comando git/rm destrutivo
(`dangerousCommand.ts`) é recusado no schema do `create_task`/`update_task` do MCP ("configure pela
tela"); pela tela, que é a permissão direta do usuário, vale qualquer comando. Ver
`docs/ui/16-terminal.md`.

**Pasta protegida.** `protectedPaths.ts` (puro no núcleo `protectedDirReason`, com `path`, home e
`realpath` injetados; testado com `path.posix` e `path.win32`) recusa como pasta de trabalho as
pastas do sistema (`/`, `/etc`, `/usr`, `/lib*`, `/var`, `/opt`, `/root`…; no Windows a raiz do
disco, `Windows`, `Program Files*`, `ProgramData`), a pasta pessoal exata e `~/.ssh`, `~/.gnupg`,
`~/.config` (Windows: `~\.ssh`, `~\AppData`), depois de normalizar `~`, `..`, barra final e
seguir links (também de subpasta que ainda não existe, pelo ancestral). `assertWorkingDir(nova,
atual)` só recusa valor novo: pasta protegida já gravada continua lida e salva sem mudança. Fica em
`createProject`/`updateProject`/`setTaskWorkspace` (`database.ts`), em
`createWorkflow`/`updateWorkflow`/`createTeam`/`updateTeam`/`taskDirChanges` (`workflowService.ts`),
o que cobre IPC e MCP; as tools MCP recusam antes, no schema ou na validação, para não pedir
`confirm_token` de uma gravação que falharia. A tela mostra o erro do IPC por `message.error`.

## Git da task

Status, diff e escrita (stage, commit, push, pull) da pasta efetiva da task
(`effectiveWorkingDir`). Pasta dentro de um repo mostra o repo inteiro, com caminhos relativos à
raiz. Chama o git do sistema por `execFile` (sem shell, sem biblioteca): `runGit` em `git.ts` (sem
electron, nunca rejeita; `timeoutMs` e `env` por chamada, `undefined` apaga a variável) passa
`--no-optional-locks -c core.fsmonitor=false -c core.quotepath=false -C <dir>`, com
`GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`, `GIT_LITERAL_PATHSPECS=1` e sem `GIT_DIR`/`GIT_WORK_TREE`/
`GIT_INDEX_FILE`; timeout de 10 s. `readStatus`/`readDiff` recebem o executor (testados com um
falso e com repo real em `mkdtempSync`). Parsers puros em `gitParse.ts` (porcelain v2, numstat,
diff unificado, `safeRepoPath`, `countText`), testados com saídas reais em
`src/main/__fixtures__/git/`. Tipos em `shared/gitTypes.ts`.

- IPC `git:status`/`git:diff` em `gitIpc.ts`: o renderer manda só o `taskId`, nunca caminho
  (`resolveRepo`). Caminho de arquivo do diff passa por `safeRepoPath` e vai sempre depois de `--`.
- Cada lado do XY vira uma entrada (`staged` + `path` é a chave). Conflito entra em Changes como
  `M` com `conflicted: true`; o diff de Changes usa `--ours`, porque o combinado (`@@@`) não é lido.
- Diff de untracked: `realpath` da pasta confere que não sai do repo, `lstat` antes; link mostra o
  alvo sem segui-lo, arquivo não regular vem sem hunks, o resto vai por `diff --no-index`.
- Limites: 2000 arquivos no status; diff de 2 MB, 5000 linhas e 2000 caracteres por linha
  (`truncated`). Linhas de untracked contadas pelo `fs` até 200 arquivos de 1 MB.
- Renderer: `useGitStatus(taskId)` (recarrega em `tasks:refresh` e no foco da janela).

Escrita em `gitWrite.ts` (testado com remoto bare e dois clones), IPC `git:stage`/`git:unstage`
(caminhos ou `null` = todos), `git:commit`, `git:push`, `git:publish`, `git:pull`, `git:fetch`
(`{ auto }`), hook `useGitActions(taskId, mutate)`. Toda resposta é `GitOpResult` com o status
relido, para o `mutate`; a falha tem `kind` (`offline`, `auth`, `diverged`, `rejected`,
`local-changes` com `files`, `hook-failed`, `locked`, `nothing`, `no-upstream`, `no-remote`…) e
`output` cortado em 20 000 caracteres. A classificação é pura (`gitParse.ts`, fixtures `err-*.txt`
tiradas do git real).

- Nunca pergunta nada: `GIT_EDITOR=:`, `GCM_INTERACTIVE=never`, `SSH_ASKPASS_REQUIRE=never`, sem
  `GIT_ASKPASS`, `-c core.askPass=`; o ssh roda com `-o BatchMode=yes -o ConnectTimeout=15`
  somado ao `GIT_SSH_COMMAND`/`core.sshCommand` do usuário. Chave com senha fora do agent, host
  desconhecido ou credencial ausente viram `auth` (resolver no terminal). Os credential helpers
  do usuário continuam valendo.
- Commit roda com `-c commit.gpgsign=false` (decisão do usuário: o pinentry nunca abre), sem
  `--amend` e sem `--no-verify`; hooks rodam, sem `GIT_LITERAL_PATHSPECS` (stage/unstage usam).
- Unstage é sempre `reset -q -- <caminhos>` (todos = `-- .`): sem pathspec apagaria o
  `MERGE_HEAD`. Pull é `fetch` + `merge --ff-only --no-autostash @{u}`; divergiu, recusa. Push
  rejeitado por divergência busca na mesma vez, para o status mostrar o atraso. Publish é
  `push -u -- <remoto> refs/heads/<b>:refs/heads/<b>`, remoto = `remote.pushDefault` → `origin` →
  o único; com vários e nenhum `origin`, recusa (`no-remote`) e manda ao terminal.
- Duas filas por repo (local e rede), por ordem de chamada; `index.lock` ocupado tenta 3 vezes a
  cada 250 ms e vira `locked` (o lock nunca é apagado). `git:fetch({ auto: true })` pula se o
  `FETCH_HEAD` tem menos de 5 min ou se o último automático deu `offline` há menos de 5 min.
  Timeouts: 10 s local, 60 s rede, 120 s commit e merge (hooks).

Tela: aba **Git** do detalhe da task (`components/git/`, `TaskGitPanel`; doc em
`docs/ui/02-detalhe-da-tarefa.md`). A `SingleTaskPage` chama `useGitStatus` (o número de alterados
vai no rótulo da aba) e o `TaskWorkspace` monta o painel na primeira abertura. Textos dos avisos e
regras puras (seleção por `staged + path` com `nextSelection`, avisos por `kind`) ficam em
`gitView.ts`, testado. O fetch automático ao abrir a aba chama `gitFetch(id, { auto: true })`
direto, mudo, sem passar pelo `busy` do `useGitActions`; a barra usa um estado `op` próprio.
"Abrir terminal" usa `showFor` do `terminalStore` (abre, nunca fecha) e "Escolher pasta",
`useTaskDirPick`. Fundo do diff: `diffLineBg` em `theme/semantic.ts`.

## Arquivos da task

Aba Arquivos do detalhe da tarefa: explorador da pasta efetiva da task (`effectiveWorkingDir`),
ligado por `WorkflowPrefs.showFilesTab` (padrão `true`, Configurações → Arquivos). Tela em
`docs/ui/02-detalhe-da-tarefa.md`.

- `files.ts` (sem electron, testado com pasta real em `mkdtempSync`) e IPC em `filesIpc.ts`:
  `files:list`, `files:read`, `files:write`, `files:create`, `files:rename`, `files:count`,
  `files:delete` e `files:show` (`shell.showItemInFolder`). O renderer manda só o `taskId` e o
  caminho relativo; o main resolve a pasta com `resolveRepo` (`gitIpc.ts`) e valida com zod
  `.strict()`. Erro esperado volta `{ ok: false, reason }` (`shared/filesTypes.ts`).
- `resolveInside`: caminho passa por `safeRepoPath` e o `realpath` da pasta pai tem de ser igual ao
  caminho pedido, então todo symlink no meio do caminho é recusado. O alvo é lido por `lstat` e
  nunca seguido: link é folha, ler devolve o destino, excluir apaga só o link, e ler/gravar abrem
  com `O_NOFOLLOW` (`O_NONBLOCK` na leitura, para um FIFO não travar).
- Limites: 2000 itens por pasta (`truncated`), 1 MB para ler e gravar, contagem da exclusão até
  5000. Só `.git` fica oculto. Texto é UTF-8 sem NUL; o resto é binário.
- Só `.mmd` é gravável, conferido no main (`writeMermaid`); Markdown e outros textos são só
  leitura. O save manda o `mtimeMs` lido (`base`): arquivo mudado ou apagado no disco recusa
  (`changed`/`missing`); `base: null` (depois de Manter as minhas) grava ou recria.
- Exclusão é definitiva, sem lixeira (`rm` recursivo, que não segue links).
- Sem watcher: o renderer (`useTaskFiles`) relê as pastas abertas e o arquivo aberto ao abrir a
  aba, no foco, em `tasks:refresh` com a aba ativa, no Atualizar e depois de cada escrita.
- Mermaid é dependência declarada (a mesma versão que o `@excalidraw/mermaid-to-excalidraw` já
  trazia), importada sob demanda com `securityLevel: 'strict'` e `parse` antes de `render`.
- `setWindowOpenHandler` da janela principal só repassa ao `shell.openExternal` URL `http(s)`
  (`isSafeHttpUrl`); o resto é negado sem abrir nada. O visualizador de Markdown desliga o
  `openOnClick` do Tiptap e abre só `http(s)` por `app:openExternal`.

## Notion sync (src/main/notion.ts)

Config (API key, target page/database id, auto-sync flag) is persisted to `app.getPath('userData')/notion-config.json`, not the DB. A chave vai cifrada com `safeStorage` (`keyEncrypted: true`, `secretSeal.ts`); a config antiga em texto puro é cifrada na primeira leitura, sem perder a chave. Chave que não abre (backup de outra máquina, chaveiro trocado) lê como vazia, avisa uma vez no Feed (integração) e não é apagada por um save sem chave: o arquivo fica no backup pelos ids do banco "GTD APP" e das páginas, e o usuário só informa a chave de novo. On first sync the app provisions a "GTD APP" Notion database and maps local task fields to Notion properties (names are Portuguese: Nome, Status, etc.), translating the local status union to Notion status options. Sync progress is surfaced to the UI through the `notion:sync*` events above.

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

## Jira

Jira Cloud com e-mail + API token (Basic auth). Mesmo desenho do Google: `jiraApi.ts` (REST puro,
`fetch` injetado), `jiraPlan.ts` (mapeamento inicial, diff de importação e plano da descrição),
`jiraAdf.ts` (ADF ↔ ProseMirror), `jiraFields.ts` (editmeta → campos editáveis e valor do PUT) —
todos puros e testados — e `jira.ts` (lado Electron: `userData/jira-config.json`, token via
`safeStorage`, importação, transições, campos, envio da descrição e agendador).

- A importação traz as issues atribuídas ao usuário nos boards escolhidos, mais as das consultas
  JQL salvas (`jqlQueries`, para projetos sem board na API Agile), e faz upsert por
  `tasks.jira_key` (índice único). Ela escreve direto no banco, sem passar pelos handlers `task:*`.
- **Status do Jira e status da task são independentes.** O mapeamento só escolhe o status inicial
  de task nova; depois a importação atualiza só `tasks.jira_status` (e `tasks.jira_space`, o nome do
  espaço/projeto da issue). `spaceProjects` (config) leva cada espaço a um projeto local: vale para
  task nova e para task vinculada ainda sem projeto. O status no Jira muda apenas
  pelo seletor de transições (`jira:transition`), nunca ao mover a task na Pamis.
- Task importada e apagada na Pamis volta na próxima importação se a issue segue atribuída, com
  aviso no Feed (`importedKeys` na config guarda as chaves já importadas; `returnedIssueKeys`).
- A importação também grava o tipo da issue (`jira_issue_type`, e a classe em `jira_issue_kind`:
  epic/story/task/bug/subtask) e a issue pai (`jira_parent_key`/`jira_parent_summary`). A
  hierarquia do Jira **não** vira subtarefa local (`parent_task_id`): isso tiraria a issue da lista e
  a apagaria junto com o pai. O agrupamento "Pai Jira" da listagem (`lib/taskGrouping.ts`) cobre isso.
- **Worklog** (opt-in, `worklogSince` na config): `autoSyncTask` chama `scheduleJiraWorklogPush`,
  que envia cada sessão de tempo encerrada (≥ 1 min, posterior a ligar) e guarda o id em
  `time_entries.jira_worklog_id` — a coluna é o que impede envio duplo. `task:reset` captura esses
  ids **antes** de apagar as sessões e depois os apaga no Jira (`captureJiraWorklogs` →
  `deleteJiraWorklogs`). Editar ou excluir uma sessão (`timeEntry:update`/`timeEntry:delete`,
  `timeEntryQueries.ts`) atualiza ou apaga o worklog dela (`syncEditedTimeEntry`/
  `syncDeletedTimeEntry`). Exclusões de worklog passam por uma fila guardada em
  `jira-config.json` (`pendingWorklogDeletes`): um erro não para as outras, e as que falham por
  rede, 5xx, 401 ou 429 são refeitas na abertura e a cada minuto. Regras puras em `jiraWorklog.ts`.
- O painel lateral (`components/jira/JiraFieldsSheet.tsx`) lê `issue?expand=editmeta` e grava cada
  campo com PUT na issue (`jira:updateField`). Depois de transição ou edição, a task é relida do
  Jira (nome, prazo, status Jira).
- **Descrição ↔ notas**: a importação converte a descrição (ADF) em notas Tiptap; salvar as notas
  envia de volta (`scheduleJiraDescriptionPush`, com debounce, chamado por `task:updateNotes` e por
  `autoSyncTask`, então cobre o MCP). `jira_desc_hash`/`jira_notes_hash` guardam o último estado
  sincronizado dos dois lados e evitam laço. Se a descrição mudou no Jira, ela vence: o envio
  confere o hash remoto antes do PUT (`planDescriptionPush`) e, se mudou, aplica a do Jira e avisa
  no Feed com o texto local descartado. Imagens do
  Jira viram o marcador `🖼 jira-media:<id>` nas notas e voltam como o nó original no envio;
  imagens locais não vão ao Jira.
- Tasks com `jira_key` só vão ao Notion com o opt-in ligado: todo caminho que sincroniza com o
  Notion filtra com `jiraNotionFilter()`.
- `jira-config.json` fica fora do backup pelo mesmo motivo do `gcal-config.json`.

`tasks.external_url` é o link externo genérico da task (as importadas recebem o da issue). Abrir no
navegador passa por `app:openExternal`, que só aceita `http(s)` (`shared/externalUrl.ts`).

## Ditado (Handy)

A Pamis embrulha o [Handy](https://github.com/cjpais/Handy) sem fork: usa o AppImage oficial da
última release e só as interfaces públicas dele (CLI `--start-hidden`/`--toggle-transcription`,
instância única, `settings_store.json`). `handy.ts` é o lado Electron (`userData/handy-config.json`,
download, extração com `--appimage-extract` em `userData/handy/app`, processo filho em grupo próprio,
morto no `before-quit` e na restauração de backup); `handyPlan.ts` e `minisign.ts` são puros e testados.

- O download só é extraído depois de `verifyMinisign` conferir a assinatura `.sig` da release com
  `HANDY_PUBLIC_KEY` (a chave do updater do Handy). Se o upstream trocar a chave, atualizar a constante.
  O BLAKE2b vem de `@noble/hashes`: o BoringSSL do Electron não tem `blake2b512` (o vitest roda no
  Node com OpenSSL e não pega isso).
- O texto chega pelo método de colar `external_script` do Handy: `patchHandySettings` força isso
  (e `auto_submit`, `autostart_enabled`, `update_checks_enabled` desligados) antes de cada início;
  o script `entregar.sh` grava em `userData/handy/inbox/`, o main observa a pasta e
  `deliverDictation` (em `index.ts`) faz `webContents.insertText` na janela focada, ou clipboard +
  aviso. Não dependemos de `wtype`/`ydotool`, que o GNOME Wayland não tem.
- Atalho: no GNOME Wayland, atalho do sistema no slot `DICTATION_SLOT` de `gnomeKeybinding.ts`
  rodando `AppRun --toggle-transcription`; fora dele, vai para o binding `transcribe` do Handy. O
  atalho da captura e o do ditado se recusam mutuamente. IPC `handy:*`, evento `handy:status`.

## Backup e restauração

`src/main/backup.ts` (lado Electron) + `backupPlan.ts` (puro, testado), expostos em Configurações →
Backup. Um snapshot é uma pasta `AAAA-MM-DD_HHMMSS/` com `ticktask.db` (via `db.backup()`),
`notes-assets/`, `drawings/`, as configs do Notion e do MCP e um `MANIFEST.txt`. O formato é
compartilhado com `scripts/ticktask-backup.sh`, que faz backup e restauração sem o app — mudar
nomes ou rótulos do manifest exige mudar os dois. Sem `TICKTASK_DATA_DIR`, o script escolhe a
pasta pela mesma regra do app (`~/.config/ticktask` com `ticktask.db`, senão `~/.config/pamis`,
também numa restauração sem nenhuma das duas). `gcal-config.json` fica de fora de propósito: o
token é cifrado com `safeStorage` e não abre em outra máquina. `notion-config.json` entra (os ids do banco
e das páginas valem em qualquer máquina), mas a chave também é cifrada: restaurado em outra máquina, o
Notion pede a chave de novo (ver "Notion sync").

Restaurar pelo app (`backupFiles.ts`, sem electron, testado com pasta real): `backup:inspect`
confere o `integrity_check` e o sha256 de cada arquivo do `MANIFEST.txt` (`verifySnapshot`;
faltou ou mudou, recusa dizendo quais). Snapshot sem `MANIFEST.txt` volta com `verified: false` e a
tela pergunta "Este backup não tem verificação de integridade. Restaurar mesmo assim?". Com o app ainda aberto, o snapshot é copiado para
`userData/restore-staging/` e a cópia é conferida de novo (`copyToStaging`). Só então o main para
o que toca o banco (bandeja, terminais, Handy, agendadores de prazo, backup, workflows, Jira e
Feed, runner, MCP), fecha o banco e troca item a item por `rename` (`swapInSnapshot`: `-wal`/`-shm`
antes do banco, os atuais para `userData/pre-restore-*/`); falha no meio devolve tudo. Ficam só as
3 `pre-restore-*` mais recentes (`planPreRestorePrune`). O script não confere o MANIFEST.

Backup automático (opt-in, `autoBackup` em `app_prefs`): o main confere a cada hora e cria um
snapshot quando a pasta não tem nenhum de hoje. Os nomes dos automáticos ficam em
`backup-config.json` (`autoSnapshots`) e só eles são podados (guarda 14); backup manual nunca é
apagado. `createBackup` não roda duas vezes ao mesmo tempo, e `backup:restore` recusa enquanto um
backup está em andamento.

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
  `workflow_runs.engine_state` (`saveEngineState`, apagado ao sair de aguardando). Por isso a run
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
  (`mcp/stepPolicy.ts`). O passo só vê a árvore da execução raiz dele (`runTreeIds`): a run, as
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
  `autoModeAnswer` (`shared/feed.ts`) aceita: permissão com regra → `permitir`, Confirmar → `sim`;
  permissão sem regra (o comando destrutivo) e Texto esperam o usuário. Roda ao ligar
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
  A regra do "Sempre permitir" de Bash é o comando exato (`permissionRule`: `Bash(<comando>)`,
  nunca prefixo; `*` do comando fica na regra como o curinga do Claude Code).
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
  com tarefas, workflows ou execução ativa é recusado; membro usado em nó, ou de time com execução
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
  `ask_user` (só o principal pergunta ao usuário); os do Claude Code não entram no JSON e não há
  como tirar uma tool só deles (`--disallowedTools` vale para o principal também). `memberIdentity` ganha o bloco "Seus agentes de apoio" e manda
  chamar pela tool `Agent` com `run_in_background false`. **Lista fechada** (`closedAgentList`,
  `deniedAgents` em `claudeArgs.ts`): membro com apoio roda com
  `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` no `env` do passo (tira os embutidos) mais
  `--disallowedTools "Agent(<nome>)"` para cada instalado fora da lista (`discoverInstalledClaude`);
  membro sem apoio fica como antes. Subagente em background gera vários `result` no `stream-json`:
  o runner fica com o último, que traz o texto final e o custo total.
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
  transação). `packageIpc.ts` é o lado Electron: `package:preview`, `package:export`, `package:open`,
  `package:import`; o renderer nunca manda caminho, só o `token` do pacote aberto. Renderer:
  `components/packages/` e `usePackages`. Regras: referências internas no lugar de ids; grava na ordem
  do arquivo (a ida e volta depende disso); item existente nunca muda; sem `keep_permissions`, nada
  entra com acesso total nem ferramenta; agenda entra desligada; pasta, projeto e regra com `origin`
  não saem. **Campo novo em time, workflow, agente ou skill precisa entrar em `packageTypes.ts`,
  `packageExport.ts`, `packageImport.ts` e no schema de `packageFile.ts`** (que deriva do
  `workflowSchemas.ts` e recusa campo desconhecido ou faltando), com `PACKAGE_VERSION` maior se já
  houve release com pacotes e a versão antiga ainda lida.

## Feed

Tudo o que a Pamis conta ou pergunta ao usuário vira um item em `feed_items` (épico #1172; tela e
painel nas fases N do plano). Queries puras e testadas em `feedQueries.ts` (schema em
`ensureFeedSchema`, no fim de `initDatabase()`); regras compartilhadas em `shared/feed.ts`
(origens, estados, respostas válidas, 30 dias). Lado Electron em `feedService.ts`, IPC `feed:*` em
`feedIpc.ts`, evento `feed:refresh` para todas as janelas.

- **Origens** `workflow`, `time`, `prazo`, `integracao`, `mcp`, `sistema`; **tipos** `informativo`,
  `confirmar`, `texto`, `permissao`. Lido/não lido é `read_at`; pergunta tem `ask_state`
  (`aguardando`, `respondida`, `expirada`). O estado exibido (`state`) é derivado em SQL.
- **Todo aviso passa por `publishFeed`/`tellFeed`** (o `tell*` engole a falha, para quem só avisa
  de passagem): ele grava, emite `feed:refresh` e mostra a notificação do sistema se a origem
  estiver ligada em `workflowPrefs.feedSystemNotices` (padrão: todas). Não crie `new Notification`
  fora de `feedService.ts`; a única notificação sem item é a dica do ditado
  (`showSystemNotification`). Módulos que o MCP carrega sob Node puro (tools, `notebookService`)
  publicam por `publishFeed` de `mcp/effects.ts`, que é injetado no boot.
- `dedupe_key` (índice único) evita repetir: prazos levam a data do dia (o app reiniciado não
  avisa de novo) e erro de sync vale um por integração por hora (`syncErrorFeedInput`).
- **Apagar** (`feed:delete`, `deleteFeed` → `deleteFeedItems`): exclusão definitiva, sem lixeira.
  Pergunta em `aguardando` com `run_id` não apaga (responda ou cancele a execução): a guarda está
  no `DELETE`, então vale para IPC e MCP; `isFeedDeletable` (`shared/feed.ts`) é a mesma regra
  para a tela, que desliga o botão. Pergunta aguardando sem execução apaga; pergunta publicada com
  `run_id` de execução já encerrada nasce expirada (`publishFeedItem`), como as que a execução deixou.
- **Retenção:** lidos e respondidos somem 30 dias depois de lidos/respondidos (`pruneFeed`, na
  abertura e a cada 24 h); não lidos e perguntas aguardando ficam sempre.
- Vínculos (`task_id`, `workflow_id`, `run_id`, `step_id`, `team_id`, `member_id`) são
  `ON DELETE SET NULL`; `step_id` + `workflow_run_steps.claude_session_id` é o que a retomada por
  `--resume` usa. `route` é o destino do clique (padrão `/task/<id>` com tarefa).
- **MCP:** a tool `feed` (`mcp/tools/feed.ts`, `feedService` por import dinâmico) publica, lista,
  marca, espera, responde e apaga (`delete`, sempre com `confirm_token`); o token de passo não
  responde nem apaga (`stepPolicy.ts`). O `sub_origin` de
  `feed` (`publish`) e `notify` é o cliente: o servidor é stateless e não guarda o `initialize`,
  então a ponte stdio repete o `clientInfo.name` no header `X-Pamis-Client` e `mcp/clientLabel.ts`
  o traduz (`claude-code` → "Claude Code") em `ToolContext.client`. Ele vence o parâmetro
  `sub_origin`, que só vale sem a ponte (HTTP direto).

## MCP server

Lives in `src/main/mcp/`, embedded in the main process. It speaks MCP over HTTP on loopback
(`127.0.0.1`), authenticated with a Bearer token, toggled from Settings. Tools are thin adapters
reusing `database.ts` directly — task-write tools call `afterTaskWrite(id)`, non-task-specific
writes call `broadcastRefresh()`. Destructive or bulk operations go through the two-phase
confirmation guard in `confirmGuard.ts` (preview + `confirm_token`, then repeat the call). Status
changes never write the column directly: IPC and MCP both go through `applyStatusChange` in
`taskStatusService.ts` (pure, tested; MCP reaches it via `changeTaskStatus` in `effects.ts`), which
holds the blocking, recurrence, unblock and timer rules (the timer only runs in `executando`:
any other status stops it; `task:update` with a `status` goes through it too; finishing the last subtask does **not** close the
parent: more subtasks may come; finishing the parent finishes its open subtasks too, each through
the same rules, and a blocked parent with open subtasks is refused). Starting a timer is the same rule: IPC `task:start` and the MCP
(`timer start`, `work_session start`) go through `startTaskTimer` (same module; MCP via `effects.ts`),
which moves the status by `applyStatusChange` and never opens a second session. The renderer's timer store resyncs from the DB on every
`tasks:refresh`, so timers started or stopped by the MCP show up without a `timer:stopped` event.
`mcp/instructions.ts` is the
text sent to the client on `initialize` with the task movement rules. See
`docs/mcp-server.md` for the tool list and known limitations.

O servidor se chama `pamis`. O cliente é registrado pela ponte stdio (`src/mcp-bridge/`, copiada para
`userData/mcp-bridge.js`), que lê porta e token do `mcp-config.json` da própria pasta (o
userData, seja `ticktask`, `pamis` ou dev) a cada chamada e abre o app quando ele está fechado. Enquanto espera uma resposta, a ponte sonda o app (`GET /ping` a cada 10 s, `LIVENESS` em `connection.ts`): app que aceita a conexão mas não responde (travado, `SIGSTOP`) vira erro JSON-RPC em vez de prender o cliente, sem repetir a chamada; o comando sai de `registrationCommand` em `mcpRegistration.ts`. Esse
módulo (puro, executor injetado) também detecta os registros antigos `crafytask`/`ticktask` com
`claude mcp get` e migra (adiciona `pamis` antes de remover o antigo), pelo IPC
`mcp:legacyRegistration`/`mcp:migrateRegistration`; Configurações → Servidor MCP e o
`BrandNoticeModal` compartilham o estado em `stores/mcpRegistrationStore.ts`.

Workflows pelo MCP: `tools/workflows.ts` (rodar e acompanhar), `tools/teams.ts` (só com token de
passo) e `tools/workflowCatalog.ts` (`list_workflows`, `workflow_guide` em `mcp/workflowGuide.ts`,
`manage_agents`, `manage_teams`, `write_workflow`). Todas chamam `workflowService.ts` por import
dinâmico (ele importa electron e o runner) e ele emite `workflows:refresh`. `write_workflow` valida o
grafo com `validateWorkflowGraph` antes de gravar e recusa com erro; membro passa por
`checkReportsTo`/`checkMemberRemoval` nas queries. As tools de escrita não aparecem para o token de
um passo.

Modo código (épico #1221, decisões em `docs/adr/0005-code-mode-mcp.md`): a rota
`/mcp/code` do mesmo servidor (mesmo Bearer, `confirmStore` e `X-Pamis-Client`) expõe
`api_search`, `execute` e, no modo de permissão `perguntar`, `execute_write`
(`mcp/codeMode/server.ts`). `execute` roda JavaScript no QuickJS
(`sandbox.ts`, num `worker_threads` por execução) com `pamis.<tool>` ligado ao servidor clássico
por `bridge.ts` (InMemoryTransport, mesmo caller), então stepPolicy, confirmação e efeitos são os
de sempre. Imagem (`okImage`: `read_drawing`, `read_page`) não entra no sandbox: o script recebe
`image: "pamis-image:<n>"`, e só as referências presentes no `return` são anexadas como conteúdo
`image` da resposta do `execute` (até `LIMITS.maxImages`, 3). `confirmScope.ts` recusa (e consome) o `confirm_token` emitido na mesma execução:
confirmar é sempre outro `execute`. Token de passo recebe 403 na rota; `/mcp` não muda.
O `initialize` da rota é `codeModeInstructions(permissão)` (`codeMode/instructions.ts`:
preâmbulo + o `MCP_INSTRUCTIONS` inteiro) e os cinco prompts levam `codeModePromptSuffix(permissão)`
(`registerPrompts(server, suffix)`); `instructions.test.ts` confere que os textos só citam tools,
parâmetros e métodos `pamis.*` que existem.
Modo de permissão: `codeModePermission` no `mcp-config.json` (`perguntar`, o padrão, ou
`automatico`; IPC `mcp:setCodeModePermission`, `McpStatus.codeModePermission`; na tela, linha
"Mudanças feitas pelo assistente" do `McpSection.tsx`, só com o Modo código ligado). Em `perguntar`,
`execute` só chama tools de leitura (`readOnlyApi`: escrita lança `forbidden` mandando ao
`execute_write`) e `execute_write` chama todas; o usuário libera `execute` no cliente e aprova cada
`execute_write`. Em `automatico` só existe `execute`, que chama todas. A classificação fica em
`codeMode/toolAccess.ts` (`TOOL_ACCESS`: `read`, `write` ou `readActions` por `action`; tool
desconhecida é escrita) e `toolAccess.test.ts` falha se uma tool registrada não estiver nela: **tool
nova entra em `TOOL_ACCESS`**. O índice do `api_search` mostra leitura/escrita de cada uma. O
servidor lê a permissão a cada requisição (`setCodeModePermission` em `transport.ts`, chamado pelo
IPC; `performStart` parte da config), mas o cliente guarda o `tools/list` da sessão: a lista nova
vale na próxima sessão. O preview + `confirm_token` das tools destrutivas continua nos dois modos
(no `automatico`, é o modelo quem repete a chamada). As travas de pasta e de git valem nos dois.
Quem escolhe a rota é `codeMode` no `mcp-config.json` (padrão `false`; IPC `mcp:setCodeMode`,
`McpStatus.codeMode`): a ponte stdio lê a preferência só no frame `initialize` (`routeFor` em
`mcp-bridge/protocol.ts`) e fica nessa rota até o processo dela morrer, então mudar vale na próxima
sessão do cliente. O registro `pamis` não muda, e os passos de workflow continuam em `/mcp` (a URL
deles é montada em `workflowRunner.ts`, sem a ponte).
Liga pelo Switch Modo código em Configurações → Servidor MCP (`McpSection.tsx`), que grava
`codeMode` no arquivo; `writeMcpConfig` relê o disco antes de gravar e preserva a chave.

## Windows & shortcuts

`index.ts` manages three `BrowserWindow`s: `mainWindow`, an always-on-top `floatWindow` (the floating timer, route `/float`), and `quickCaptureWindow` (route `/quick-capture`). Global shortcut **`CommandOrControl+Shift+Space`** (default; user-editable in Settings → Geral, stored as `captureShortcut` in `app_prefs`, validated by `shared/accelerator.ts`, re-registered by `changeCaptureShortcut`, which rolls back if the OS refuses) toggles quick capture. On GNOME Wayland Electron 38 cannot register global shortcuts at all (not even with the GlobalShortcuts portal), so the same action writes a GNOME custom keybinding via `gsettings` (`gnomeKeybinding.ts`) whose command launches the app with `--quick-capture` (`launchArgs.ts`; handled on first launch and in `second-instance`). The float and quick-capture windows are `frame: false`; the main window keeps its OS frame with `autoHideMenuBar` and renders its own in-app `TitleBar`. The `window:minimize`/`maximize`/`close` channels exist in the preload but no button in the current UI is wired to them.

The float is driven by `mainWindow` events, not by the renderer: `minimize` **and `close`** show it
**only when a timer is running**, `show`, `restore` and `focus` hide it; a timer list that arrives
(`float:updateTimer`) while the main window is hidden or minimized shows it too (timer started by
the MCP with the app in the tray). The main window runs with `backgroundThrottling: false`: its
timer store feeds the float and the time-leak notices while hidden. Its size is derived from the timer
count (`FLOAT_WIDTH = 300`, 44px per row, max 5 rows) and only re-set when that count changes.
A due-date notification sweep (`startNotificationScheduler`) runs every minute from the main process; which notices fire (day-of, eve, 15 min before and at `due_time`) is decided by the pure `dueNotifications.ts`, each one switchable in Settings → Fluxo de trabalho.

Workflow preferences (workday, week start, time-leak levels and repeat, calendar hour range, due
notices, notes sync interval, `showFilesTab` for the task's Arquivos tab) are one JSON row in the `app_prefs` table: rules and defaults in
`src/shared/workflowPrefs.ts` (pure, tested), storage in `src/main/workflowPrefsStore.ts`, IPC
`prefs:getWorkflow`/`prefs:setWorkflow` plus the `prefs:workflowChanged` event to every window. The
renderer reads them through `lib/workflowPrefs.ts` (`useWorkflowPrefs`, `useCalendarPrefs`,
`useTimeLeakThresholds`; `getWorkflowPrefs()` outside React, e.g. the timer store).

Closing the main window **hides** it — the app lives on in a tray icon (`src/main/tray.ts`: Abrir
Pamis / Captura rápida / Sair); only "Sair" actually quits. `before-quit` first asks the main window to save
the notes still in the editor's debounce (`app:flushBeforeQuit` → `flushPendingSaves` in
`components/editor/pendingSaves.ts`, up to 2 s), then flushes the debounced pushes (Jira
description, notebooks) and waits up to 5 s for the sync jobs tracked by `syncDrain.ts`
(`trackSync`: the keyed and debounced queues and the Notion auto-sync), then shuts down and ends with
`app.exit(0)`. `shutDown` (shared with the backup restore) stops the schedulers, hides every window and
loads `about:blank` in it (no more IPC), waits for the MCP server and the killed step processes (`shutdownWorkflowRunner`
resolves when they close, capped at 3 s), and only then closes the database: nothing touches it after. A sync job that must finish before the database closes goes through `trackSync`. Autostart is toggled from Settings
(`app:getAutostart` / `app:setAutostart`) and launches the app straight into the tray.

Falhas: `RegionBoundary` (`components/shell/`, sobre `react-error-boundary` + `Result` do antd)
isola regiões — raiz em `main.tsx`, rota atual em `components/shell/AppShell.tsx` com reset por `pathname + search`. Erro
assíncrono (IPC) chega ao boundary por `useErrorBoundary().showBoundary`. `createRoot` manda todo
erro ao main (`app:logRendererError`). `rendererGuard.ts` recarrega a janela cujo renderer morreu
(até 3 vezes por minuto, regra em `rendererRecovery.ts`), oferece recarregar quando ela trava e
avisa o renderer (`app:rendererRecovered`). Quando desiste (a quarta queda em um minuto, ou motivo
que não recarrega), publica um aviso de erro no Feed (origem `sistema`, `rendererGaveUpNotice`) e
abre um diálogo com Recarregar. O float escondido espera `did-finish-load` (o `ready-to-show` só
dispara na primeira pintura, não depois de um reload). Configs JSON das integrações (`jira-`,
`gcal-`, `notion-config.json`) gravam por troca atômica e arquivo inválido vira `.corrupt-*` em vez
de ser sobrescrito (`jsonConfigFile.ts`); as chamadas REST do Jira e do Google têm tempo limite de
30 s (`REQUEST_TIMEOUT_MS`). Rota desconhecida cai em `NotFoundPage`; o terminal tem
`RegionBoundary` próprio; `error`/`unhandledrejection` globais vão para `app:logRendererError`.

All three windows load the **same renderer bundle**, so anything that runs at module scope runs
three times. `stores/timerWindow.ts` (`shouldBootstrapTimerStore`) is the guard: the auxiliary
routes must not boot their own copy of the timer store, or each window fights over the float. Keep
new global side effects behind the same check.

## Path aliases

Defined in `electron.vite.config.ts` and the tsconfigs:

- `@shared/*` → `src/shared/*` (available in main, preload, and renderer)
- `@renderer/*` → `src/renderer/src/*` (renderer only)

## Conventions

- Pages: `*Page.tsx`; hooks: `useX.ts`; stores: `xStore.ts`. Components come from Ant Design; icons from `lucide-react`. shadcn, Radix and sonner were removed in F9-a: feedback goes through `App.useApp()` (`message`, `modal`).
- No global app store beyond the timer — screen data is fetched on demand inside hooks via `window.api`; cross-screen freshness comes from the `tasks:refresh` event, not shared state.
- Visual language: new UI work follows **`docs/design/guia-de-design.md`** and the prototype (skill
  `design-crafytask`); no hex or Tailwind color classes (Tailwind stays for layout only).
  `docs/ui/14-design-tokens.md` maps where each token lives in `theme/`.
  `ui-ux/TickTask - Design System & Guia de Estilo.md` is the pre-antd intent, superseded by
  `docs/design/`.
  Fonts are Geist and Geist Mono from `@fontsource-variable/*` (`--font-sans`/`--font-mono`).
  The exception is Symbols Nerd Font (`assets/fonts/`, `@font-face` in `main.css`, licenses in
  `resources/licenses/nerd-fonts.txt`), used only by the terminal through `FONT_FAMILY_TERMINAL`.
  `main.css` declares `@layer theme, base, antd, components, utilities` and `main.tsx` wraps the app
  in `StyleProvider layer`, so antd styles sit in their own layer above Tailwind's preflight.
- New colors live in `src/renderer/src/theme/`: `tokens.ts` (palette + antd seed tokens) and
  `semantic.ts` (status, category, time leak, energy, charts, horizons), with a WCAG contrast test.
  `ThemeProvider` (mounted in `main.tsx`) wraps the app in antd's `ConfigProvider` + `App`, built by
  `buildTheme(mode, density)`. Preferences `ticktask:theme` (default `system`; Settings →
  Aparência, the header's appearance menu and the command palette) and `ticktask:density` live
  in `localStorage`; the main window sends the theme to `app:setThemeSource` (`nativeTheme.themeSource`). Use `App.useApp()` for message/modal.
  Status, category and energy render through `components/chips/` (`StatusChip`, `CategoryChip`,
  `EnergyMeter`: icon + text, never color alone). The dashboard
  (`components/dashboard/`) draws bars, columns and heatmaps in HTML with `CHART_COLORS`.
- Carried over from `.github/copilot-instructions.md`: change only what the task requires, keep the
  code simple over clever, and reserve inline comments for genuinely non-obvious constraints.

## Release

Só Linux: `.deb` e `AppImage` (`electron-builder.yml` não tem mais alvo Windows/macOS). Entrega
por tag (`.github/workflows/release.yml`): uma tag anotada `vX.Y.Z` que esteja em `production`
roda o CI, gera os pacotes no ubuntu, atesta a proveniência e publica a GitHub Release.

- O título da release é **sempre a tag** (`vX.Y.Z`), nunca nome de branch ou de commit.
- O corpo vem de `docs/releases/vX.Y.Z.md` (tudo depois do `# vX.Y.Z`), mais a tabela de
  downloads e o changelog do `git-cliff` (`cliff.toml`), que o workflow acrescenta. O workflow
  **falha** se a página da versão não existir no commit da tag. Essa página é Markdown que o GitHub
  entende: sem admonitions, abas ou links relativos.
- A versão vem da tag (`npm version <tag> --no-git-tag-version` no CI): **não mude
  `package.json` à mão**. A próxima versão sai dos Conventional Commits: `git cliff --bumped-version`.
- `docs.yml` publica o site MkDocs (`mkdocs.yml`, `docs/`, `requirements-docs.txt`) no GitHub Pages
  a cada push em `production` que mexa na documentação. `ci.yml` (typecheck, testes e
  `mkdocs build --strict`) roda em todo PR. `pr-checks.yml` valida origem × destino, título do PR e
  ausência de coautoria de IA.

## Git Context

Release branch strategy com duas branches fixas. **O agente executa o fluxo inteiro com `git` e
`gh`**, inclusive merge em `production` e tag de release.

- `production`: branch padrão. Todo trabalho sai dela e volta para ela por PR (squash).
- `main`: espelho estável. Só recebe PR `production → main` (merge commit) depois de uma release.
  O agente abre esse PR e **para**: o usuário aprova e faz o merge.
- Nunca commitar direto em `main` ou `production` (o hook `pre-commit` recusa).
- Nomes de branch seguem https://conventionalbranch.org: `feature/`, `bugfix/`, `hotfix/`,
  `chore/` + descrição em minúsculas, números e hífens (ex.: `feature/issue-42-export-csv`);
  `release/vX.Y.Z` para preparar uma versão. Ponto só na versão do release.
- Commits granulares em Conventional Commits 1.0.0: `<tipo>(escopo)!: descrição` imperativa,
  minúscula, sem ponto final. Tipos: feat, fix, perf, refactor, docs, test, build, ci, style, chore,
  revert. O título do PR vira o commit em `production`, então segue o mesmo formato.
- **Sem coautoria de IA**: nenhum trailer `Co-Authored-By` de Claude/IA nem "Generated with Claude
  Code" em commit ou descrição de PR (o squash copia o corpo). Os hooks em `.githooks/`
  (`commit-msg`, `pre-push`) e o `pr-checks.yml` recusam. Os hooks são ativados pelo script
  `prepare` do `npm install` (`core.hooksPath=.githooks`); num clone novo rode `npm install` ou
  `git config core.hooksPath .githooks`.

### Fluxo de uma task

```bash
git switch production && git pull --ff-only
git switch -c feature/<descricao>
# ... commits em Conventional Commits ...
git push -u origin feature/<descricao>
gh pr create --base production --title "feat(escopo): descrição" --body "..."
gh pr checks --watch
gh pr merge --squash --delete-branch
```

O GitHub não deixa o autor aprovar o próprio PR, e o agente usa a conta do usuário; por isso a
regra de `production` exige PR e checks verdes, sem aprovação obrigatória. "Aprovar" aqui é
conferir os checks antes do merge.

### Fluxo de release

```bash
git switch production && git pull --ff-only
V=$(git cliff --bumped-version)            # ex.: v3.16.0
git switch -c release/$V
# criar docs/releases/$V.md (modelo: a página da versão anterior) e listar em docs/releases/index.md e no nav do mkdocs.yml
git commit -m "docs(release): adiciona notas da $V"
git push -u origin release/$V
gh pr create --base production --title "docs(release): notas da $V" --body "..."
gh pr checks --watch && gh pr merge --squash --delete-branch
git switch production && git pull --ff-only
git tag -a "$V" -m "$V" && git push origin "$V"
gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh pr create --base main --head production --title "chore(release): leva $V para main" --body "..."
# parar aqui: o usuário aprova e faz o merge do PR para main
```

- Nunca `git push --force` (use `--force-with-lease` só em branch de trabalho), nunca `--all`,
  `--mirror`, `--tags`. Nunca mover nem apagar tag `v*` publicada. Não desabilitar rulesets ou
  checks para destravar algo.

<!-- rtk-instructions v2 -->

# RTK (Rust Token Killer) - Token-Optimized Commands

## Golden Rule

**Always prefix commands with `rtk`**. If RTK has a dedicated filter, it uses it. If not, it passes through unchanged. This means RTK is always safe to use.

**Important**: Even in command chains with `&&`, use `rtk`:

```bash
# ❌ Wrong
git add . && git commit -m "msg" && git push

# ✅ Correct
rtk git add . && rtk git commit -m "msg" && rtk git push
```

## RTK Commands by Workflow

### Build & Compile (80-90% savings)

```bash
rtk cargo build         # Cargo build output
rtk cargo check         # Cargo check output
rtk cargo clippy        # Clippy warnings grouped by file (80%)
rtk tsc                 # TypeScript errors grouped by file/code (83%)
rtk lint                # ESLint/Biome violations grouped (84%)
rtk prettier --check    # Files needing format only (70%)
rtk next build          # Next.js build with route metrics (87%)
```

### Test (60-99% savings)

```bash
rtk cargo test          # Cargo test failures only (90%)
rtk go test             # Go test failures only (90%)
rtk jest                # Jest failures only (99.5%)
rtk vitest              # Vitest failures only (99.5%)
rtk playwright test     # Playwright failures only (94%)
rtk pytest              # Python test failures only (90%)
rtk rake test           # Ruby test failures only (90%)
rtk rspec               # RSpec test failures only (60%)
rtk test <cmd>          # Generic test wrapper - failures only
```

### Git (59-80% savings)

```bash
rtk git status          # Compact status
rtk git log             # Compact log (works with all git flags)
rtk git diff            # Compact diff (80%)
rtk git show            # Compact show (80%)
rtk git add             # Ultra-compact confirmations (59%)
rtk git commit          # Ultra-compact confirmations (59%)
rtk git push            # Ultra-compact confirmations
rtk git pull            # Ultra-compact confirmations
rtk git branch          # Compact branch list
rtk git fetch           # Compact fetch
rtk git stash           # Compact stash
rtk git worktree        # Compact worktree
```

Note: Git passthrough works for ALL subcommands, even those not explicitly listed.

### GitHub (26-87% savings)

```bash
rtk gh pr view <num>    # Compact PR view (87%)
rtk gh pr checks        # Compact PR checks (79%)
rtk gh run list         # Compact workflow runs (82%)
rtk gh issue list       # Compact issue list (80%)
rtk gh api              # Compact API responses (26%)
```

### JavaScript/TypeScript Tooling (70-90% savings)

```bash
rtk pnpm list           # Compact dependency tree (70%)
rtk pnpm outdated       # Compact outdated packages (80%)
rtk pnpm install        # Compact install output (90%)
rtk npm run <script>    # Compact npm script output
rtk npx <cmd>           # Compact npx command output
rtk prisma              # Prisma without ASCII art (88%)
```

### Files & Search (60-75% savings)

```bash
rtk ls <path>           # Tree format, compact (65%)
rtk read <file>         # Code reading with filtering (60%)
rtk grep <pattern>      # Search grouped by file (75%). Format flags (-c, -l, -L, -o, -Z) run raw.
rtk find <pattern>      # Find grouped by directory (70%)
```

### Analysis & Debug (70-90% savings)

```bash
rtk err <cmd>           # Filter errors only from any command
rtk log <file>          # Deduplicated logs with counts
rtk json <file>         # JSON structure without values
rtk deps                # Dependency overview
rtk env                 # Environment variables compact
rtk summary <cmd>       # Smart summary of command output
rtk diff                # Ultra-compact diffs
```

### Infrastructure (85% savings)

```bash
rtk docker ps           # Compact container list
rtk docker images       # Compact image list
rtk docker logs <c>     # Deduplicated logs
rtk kubectl get         # Compact resource list
rtk kubectl logs        # Deduplicated pod logs
```

### Network (65-70% savings)

```bash
rtk curl <url>          # Compact HTTP responses (70%)
rtk wget <url>          # Compact download output (65%)
```

### Meta Commands

```bash
rtk gain                # View token savings statistics
rtk gain --history      # View command history with savings
rtk discover            # Analyze Claude Code sessions for missed RTK usage
rtk proxy <cmd>         # Run command without filtering (for debugging)
rtk init                # Add RTK instructions to CLAUDE.md
rtk init --global       # Add RTK to ~/.claude/CLAUDE.md
```

## Token Savings Overview

| Category         | Commands                       | Typical Savings |
| ---------------- | ------------------------------ | --------------- |
| Tests            | vitest, playwright, cargo test | 90-99%          |
| Build            | next, tsc, lint, prettier      | 70-87%          |
| Git              | status, log, diff, add, commit | 59-80%          |
| GitHub           | gh pr, gh run, gh issue        | 26-87%          |
| Package Managers | pnpm, npm, npx                 | 70-90%          |
| Files            | ls, read, grep, find           | 60-75%          |
| Infrastructure   | docker, kubectl                | 85%             |
| Network          | curl, wget                     | 65-70%          |

Overall average: **60-90% token reduction** on common development operations.

<!-- /rtk-instructions -->

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
