# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Pamis (Personal Action & Mind Inbox System; antes CrafyTask e TickTask) is an Electron desktop app for personal task and time tracking, organized around GTD (Getting Things Done) concepts: an inbox, contexts, projects, areas, goals/horizons, weekly reviews, plus time tracking, recurring tasks, subtasks, and task dependencies. Local-first with SQLite; optional one-way+ sync to Notion. UI strings, task statuses, and categories are in Portuguese (e.g. status `inbox`/`aguardando`/`proximas`/`executando`/`finalizada`/`someday`).

## Regras por área (`.claude/rules/`)

O detalhe de cada área fica em `.claude/rules/<nome>.md` e carrega sozinho quando você lê ou edita um
arquivo dela. Leia o arquivo da regra você mesmo antes de **planejar** uma mudança na área, ao mudar
arquivos por comando de shell e ao trabalhar como subagente num worktree: nesses casos ela não
carrega. Ao delegar, diga ao subagente quais regras ler. Regra nova de uma área entra no arquivo
dela, não aqui; esta página só guarda o que vale sempre.

| Regra | Área |
| --- | --- |
| `marca.md` | Marca e nomes antigos |
| `testes.md` | Testes e e2e |
| `arquitetura.md` | Camadas, IPC e como criar um recurso |
| `banco.md` | Banco, timer, tarefas, modo de trabalho |
| `notas-e-desenho.md` | Notas (Tiptap) e desenho (Excalidraw) |
| `cadernos.md` | Cadernos |
| `terminal.md` | Terminal e pasta protegida |
| `git-da-task.md` | Aba Git da tarefa |
| `arquivos-da-task.md` | Aba Arquivos da tarefa |
| `notion.md` | Sincronização com o Notion |
| `google.md` | Google Calendar e Drive |
| `jira.md` | Jira |
| `ditado.md` | Ditado (Handy) |
| `backup.md` | Backup e restauração |
| `workflows-e-times.md` | Workflows, times e pacotes |
| `feed.md` | Feed e notificações |
| `mcp.md` | Servidor MCP e modo código |
| `janelas-e-ciclo.md` | Janelas, atalhos, saída do app e falhas do renderer |
| `interface.md` | Convenções do renderer, tema e cores |

## Marca: Pamis

O app se chama **Pamis**, no feminino: "a Pamis". Antes foi CrafyTask e, antes disso, TickTask.

- Texto visível e recurso novo (arquivo, chave, identificador) usam sempre Pamis. O usuário nunca vê
  "CrafyTask" nem "TickTask"; a exceção é o aviso de migração.
- **Não renomeie os identificadores antigos** que ficaram por compatibilidade: `name: ticktask`,
  `productName: "TickTask App"`, `com.ticktask.app`, `ticktask.db`, `ticktask-dev`,
  `TICKTASK_USER_DATA`, `ticktask-asset://`, as chaves `ticktask*` do `localStorage`. A lista inteira
  e o motivo de cada um estão em `.claude/rules/marca.md`.
- `src/main/brandGuard.test.ts` e `packaging.test.ts` guardam essas regras.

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
  design docs loads the project skill `design-pamis` before starting and runs the project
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
  audited by `npm run design:audit`; `npm run design:review` checks the design rules on the lines the
  branch adds (both run in `pr-checks.yml`). Before touching any screen, load the project skill
  `design-pamis` (`.claude/skills/`); it lists the sources of truth and the checks.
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

`build` (and `dist`/`build:unpack`) runs `typecheck` first, so a type error fails it —
but `build:linux` calls `electron-vite build` directly and skips it. After meaningful changes run `npm run typecheck && npm run lint` to validate.

`npm run lint` reports pre-existing prettier warnings across the repo. Do **not** run
`prettier --write` on a whole legacy file to silence them — it rewrites hundreds of untouched lines
and buries the real diff. Format only the files you created.

## Arquitetura em resumo

```
renderer (React)  →  preload (window.api)  →  main (ipcMain.handle)  →  database.ts (SQLite)
```

- Recurso novo passa por: `src/shared/types.ts` → query em `src/main/database.ts` (ou `*Queries.ts`) →
  `handle('domain:action', …)` em `src/main/index.ts` e o schema em `ipcSchemas.ts` → wrapper em
  `src/preload/index.ts` **e** `index.d.ts` → hook em `hooks/` → página ou componente. Os detalhes estão em
  `arquitetura.md`.
- Filtro e ordenação de listagem ficam no SQL, nunca no renderer.
- Status de task muda só por `applyStatusChange`; escrita com efeito (sync, Feed, exclusão) usa o
  serviço da área, não a query direta.
- Lógica testável fica em módulo puro, sem `electron` nem `better-sqlite3`.
- Mude só o que a tarefa pede, prefira o simples ao esperto e comente só a restrição que o código não
  mostra.

## Path aliases

Defined in `electron.vite.config.ts` and the tsconfigs:

- `@shared/*` → `src/shared/*` (available in main, preload, and renderer)
- `@renderer/*` → `src/renderer/src/*` (renderer only)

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

## RTK

Prefixe comandos de shell com `rtk` (ex.: `rtk git status`), também dentro de cadeias com `&&`. Sem
filtro próprio, ele repassa o comando igual.

## Grafo de código (codebase-memory-mcp)

Perguntas estruturais sobre o código (quem chama, o que uma função chama, impacto de uma mudança,
arquitetura) começam pelo MCP `codebase-memory-mcp`, antes de grep e leitura: `search_graph`,
`trace_path`, `detect_changes`, `get_architecture`, `get_code_snippet`. O projeto se chama
`home-uesleinac-Code-pessoal-crafytask` (`list_projects`).

- O índice se atualiza sozinho com as mudanças dos arquivos. Se parecer velho, reindexe com
  `codebase-memory-mcp cli index_repository --repo-path "$PWD"`.
- Chamada por import com alias dentro de callback (ex.: `atomically(() => applyTaskStatusChange(...))`
  em `src/main/index.ts`) pode não virar aresta. Antes de afirmar que só X chama Y, confira com grep.
- O graphify foi removido; não o reinstale.
