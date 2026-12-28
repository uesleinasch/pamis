---
paths:
  - "src/main/{index,tray,autostart,launchArgs,gnomeKeybinding,rendererGuard,rendererRecovery,syncDrain,dueNotifications,workflowPrefsStore,jsonConfigFile}.ts"
  - "src/shared/{accelerator,workflowPrefs,appPrefs}.ts"
  - "src/renderer/src/stores/**/*"
  - "src/renderer/src/pages/{FloatTimer,QuickCapture,Settings}Page.tsx"
  - "src/renderer/src/components/shell/**/*"
  - "src/renderer/src/lib/workflowPrefs.ts"
---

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
