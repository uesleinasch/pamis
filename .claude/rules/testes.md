---
paths:
  - "**/*.test.ts"
  - "e2e/**/*"
  - "ui-tests/**/*"
  - "vitest*.config.ts"
  - "src/main/mcp/codeMode/**/*"
  - "scripts/run-tests.mjs"
---

## Testes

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
folder (`PAMIS_E2E_DIR`). Like the real one, its `total_cost_usd` on a `--resume` adds what the session had
already spent (`custos/<session>`). It fails a `--resume` whose session is neither the step's own (relaunch,
answered with `RETOMADA:` + prompt) nor one emitted before (the next step of a single session).
Prompt commands: `RODAR_WORKFLOW <id> <input>` (`run_workflow`), `PERGUNTAR confirmar|texto <q>`
(`ask_user`; with ` DESISTIR` it drops the call once the test creates the `desistir` file),
`PERMISSAO` (`ask_permission` for `Bash` `npm test`), `LISTAR_TOOLS` (`tools/list` with the step
token), `CHAMAR_JUNTOS [[tool, args], …]` (chamadas em paralelo), `REPETIR_TOOL <n>` (emite
n `tool_use` iguais de Bash com os `tool_result`), `LIMITE_DE_TURNOS` (sai com `error_max_turns`), `DORMIR` (sleeps 60 s); otherwise it echoes `ECO: <prompt>`. Everything is driven through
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
but only checks every ~10 000 steps, so a heavy native op per iteration would otherwise block. The total memory is capped by the
`maximum` of the wasm memory: `setMemoryLimit` alone only refuses a single block above the limit. Electron's workers
cannot read `app.asar`, so the worker is a self-contained bundle (the QuickJS packages are
devDependencies, `quickjs-emscripten-core` aliased to its CJS build in `electron.vite.config.ts`)
imported with `?modulePath`, read by the main and started with `eval: true`. `vitest.config.ts`
mimics `?modulePath` with an esbuild bundle.
