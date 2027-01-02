---
paths:
  - "src/main/{database,databaseFailure,bootGuard,schemaMigration,atomicWrite}.ts"
  - "src/main/*Queries.ts"
  - "src/main/memory*.ts"
  - "src/main/{taskQuery,taskDeletion,taskStatusService,timerSessions,timerGuard,noteAssetTrash,recurrence,dependencyRules}.ts"
  - "src/main/{modelAgents,workModeSchema,repoNeighbors,sameRepo,runWorktree}.ts"
  - "src/main/mcp/{workModeGuide,parallelGuide,subtaskPlan}.ts"
  - "src/shared/{types,sequence,workMode}.ts"
  - "src/renderer/src/components/tasks/**/*"
---

## Database

- File: `app.getPath('userData')/ticktask.db` (em dev, `ticktask-dev/` — ver **Commands**). Opened with `journal_mode = WAL` and `foreign_keys = ON`. `initDatabase()` runs at startup.
- 40 tables: `tasks`, `time_entries`, `tags`, `task_tags`, `projects`, `contexts`, `task_contexts`, `weekly_reviews`, `task_dependencies`, `areas`, `goals`, `time_blocks`, `note_assets`, `notebooks`, `notebook_sections`, `notebook_pages`, `task_status_events`, `task_history`, `task_findings`, `task_finding_checks`, `memory_facts`, `memory_fact_history`, `memory_fact_uses`, `memory_suggestions`, `app_prefs`, `project_milestones`, `drive_files`, plus Workflows e Times (`workflowQueries.ts`, `teamQueries.ts`): `agents`, `agent_skills`, `agent_skill_links`, `workflows`, `workflow_runs`, `workflow_run_steps`, `agent_teams`, `team_members`, `team_member_workflows`, `team_member_agents`, `team_entry_workflows`, `workflow_team_links`, e o Feed (`feedQueries.ts`): `feed_items`.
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
- Subtasks inherit project and contexts by copy (`parentInheritance.ts`, pure and tested): on creation and when
  linked to a parent, only what is empty and was not sent. When the parent changes project or contexts, the
  subtasks that still had the same value follow. A task with a run in `fila` keeps its project: the run's
  confirmed folder may come from it. Any new writer of `tasks.project_id` goes through `updateTask` or `moveTasksToProject`.
- Work mode (`shared/workMode.ts`, pure and tested; ADR 0007): `work_mode` on `tasks` and `projects` is a
  partial JSON (`subagents`, `max_subagents`, `portal`, `parallel`, `method`, `plan_model`, `model`), local, never synced.
  `resolveWorkMode` resolves each option on its own: task, parent task, project, default, with the
  source of each value (`getTask` brings `parent_work_mode` and `project_work_mode`). Written by
  `task:update`/`project:update` as the whole partial object (`null` inherits everything) through
  `serializeWorkMode`, which stores both models as a full id (`claude-opus-5-6`) and refuses an alias.
  `model` is the implementation model, the only one workflows and teams read; `plan_model` is the planning one.
  The MCP merges instead (`mergeWorkMode`: only the sent options change, `null` inherits) through
  `create_task`/`update_task` (`work_mode`) and `manage_structure` (`fields.work_mode`);
  `work_session start` and `get_task` answer `work_mode_summary` and `work_mode` (`mcp/workModeGuide.ts`: one line; settings with source
  and instructions) only when something is set. `modelAgents.ts` keeps one agent per model in use in
  `~/.claude/agents/pamis-<model>.md` (on boot and on every `work_mode` write), touching only files
  with its marker; unpackaged runs do it only with `TICKTASK_USER_DATA` set. With `portal` on in any task or
  project it also keeps `pamis-leitor.md` and `pamis-escritor.md` (Haiku; ADR 0008): any `pamis-*.md` with the
  marker that is not in its `wanted` map is deleted, so a new agent must enter it.
  With `parallel`, the instructions guide the worktree (the agent creates it and records
  `tasks.worktree_dir`, local, through `update_task`; `matchByDirectory` finds the task from inside it)
  and `parallel_subtasks` splits the open subtasks, or siblings, into `free` and `waiting`.
  The read-only tool `parallel_guide` (`mcp/parallelGuide.ts`) holds the full guide.
  `repoNeighbors.ts` (over the pure `sameRepo.ts`, by `git-common-dir`) finds other `executando` tasks in
  the same repository: `work_session start` (`same_repo_tasks`) and the task screen (`git:neighbors`)
  warn, never block; tasks in parallel mode are left out.
- Recommended tools (`shared/recommendedTools.ts`, pure and tested): `recommended_tools` on `tasks` and
  `projects` is a JSON list of `{ id: 'tipo:nome', priority }`, plus `global` (project) or `off` (task);
  local, never synced, not in the listings. `NULL` or an empty list inherits: parent task, then the
  project's non-global tools. An own list replaces them whole; the project's globals always apply and win
  over the same id. `PAMIS_TOOLS` lives only in the code: `serializeRecommendedTools` drops it on write and
  `resolveRecommendedTools` puts it first on read. What goes to the agent comes from `toolsForAgent`.
- `task_history` holds the written entries of a task's history (`checkpoint`, `operation`, `note`;
  origin `app` or `mcp`), with the task status at that moment. `listTaskHistory`
  (`taskHistoryQueries.ts`, pure, tested) merges them with `task_status_events`, so status moves are
  never copied into it. MCP tools that write to a task append an `operation` entry by themselves
  (`recordOperation` in `mcp/effects.ts`, texts in `mcp/operationSummary.ts`); the table is not
  pruned. An entry may carry `session_id`, the client session that wrote it; `work_session start`
  returns the last one (`getLastSession`) so the agent can resume that conversation. `files`, `decisions` and
  `corrections` are JSON columns (bad JSON reads as absent; `getLastCheckpoint` takes `having` for the last one that has
  the field); paths and versions come from `workFiles.ts` (relative to the work folder, git blob hash). The MCP tool
  `task_history` reads and appends; the task screen shows it in
  the Histórico tab (`TaskHistoryPanel`, IPC `task:history`/`task:addHistory`).
- `task_findings` (one row per finding, on the parent task, with `source_task_id`) and
  `task_finding_checks` (proved, checked, contradicted) are insert-only (`findingQueries.ts`). Status and
  score are never stored: `findingRules.ts` (pure, tested) derives them on read. `listFindings` also
  matches by origin, so changing a task's parent hides nothing.
- `notebook_pages.memory_project_id` marks the old memory page of a project. It is only read by the import
  (`listMemoryPages`): each page is copied once at boot, gets a notice on top and is never read again.
- `memory_facts` (`memoryFactQueries.ts` over the pure `memoryRules.ts`, types in `shared/memory.ts`) holds the project
  memory. IPC (`memory:*`) and MCP write only through `memoryService.ts`, over `memoryActions.ts` (injected
  `SqliteLike`, tested). Every write goes through `cleanFact` (limits, folder inside the project, no password or token).
  Replacing the text keeps the old one in `memory_fact_history`; `memory_fact_uses` has one row per delivery (`via` says the channel)
  or rating (one per session and fact; `via` is null); `neighbor = 1` is a delivery made only because the fact was born in a linked task.
  `updated_at` is the last sign of life, not the last write: only new text, `keepFact` and `confirmFact` move it (`renew`), never a pin or
  another field. `isIdle` (`shared/memory.ts`, 90 days) is the only rule for a forgotten fact, used by the delivery and the screen.
  A deleted project leaves its facts with `scope = 'projeto'` and no project, which match nobody: never treat a null
  `project_id` alone as "all projects". Stored file versions survive an edit that keeps the text; the file state is
  derived on read (`fileState`), and a missing project folder means `desconhecido`, never `sumiu`.
- `memory_suggestions` is the review queue: a fact waiting for the user, with `origin`, `concluded_id` (the task whose
  conclusion suggested it) and `expires_at`. Accepting, replacing or refusing only expires the row: never delete it, it
  is what keeps the same text from being suggested again. `suggestFromTask` (`memorySuggestionService.ts`, over the pure
  `memorySuggestions.ts`) fills it from `applyStatusChange` (`suggestMemory`), after the commit, and never throws. Here a null `project_id` does mean all projects (a deleted project
  takes its suggestions along).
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
- `tasks.notes_changed_at` (local) is kept by the trigger `tasks_notes_changed_at`
  (`ensureNotesChangedAt` in `taskHistoryQueries.ts`) when the value of `notes` changes; `NULL` means no
  known change. `task_capsule` compares it with the session's last `work_session start`.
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
