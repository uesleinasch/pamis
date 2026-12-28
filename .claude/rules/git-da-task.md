---
paths:
  - "src/main/git*.ts"
  - "src/shared/gitTypes.ts"
  - "src/renderer/src/components/git/**/*"
  - "src/renderer/src/hooks/useGit*.ts"
---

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
