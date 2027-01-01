---
paths:
  - "src/main/terminal*.ts"
  - "src/main/protectedPaths.ts"
  - "src/shared/dangerousCommand.ts"
  - "src/shared/{terminalTab,workingDir}.ts"
  - "src/renderer/src/components/terminal/**/*"
  - "src/renderer/src/lib/terminalPrefs.ts"
  - "src/renderer/src/stores/terminalStore.ts"
---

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
