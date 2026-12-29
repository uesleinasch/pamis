---
paths:
  - "src/main/index.ts"
  - "src/main/*Ipc.ts"
  - "src/main/{ipcSchemas,ipcGate,database}.ts"
  - "src/preload/**/*"
  - "src/shared/types.ts"
  - "src/renderer/src/{App,main}.tsx"
  - "src/renderer/src/hooks/**/*"
  - "src/renderer/src/pages/**/*"
---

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
