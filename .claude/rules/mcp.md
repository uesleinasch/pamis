---
paths:
  - "src/main/mcp/**/*"
  - "src/main/mcpRegistration.ts"
  - "src/main/contextHooks.ts"
  - "src/mcp-bridge/**/*"
  - "src/renderer/src/components/settings/McpSection.tsx"
---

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
text sent to the client on `initialize` with the task movement rules. `task_capsule`
(`mcp/capsule.ts`, pure) is the read-only summary, at most 6,000 characters, for resuming a task already
read; `read_first` asks for the full reading only when the session never opened it or notes changed. Checkpoint `files`,
`decisions` and `corrections` (what the user corrected, told by the agent) have their limits in `checkpointSchema.ts`; `filesToSave` refuses a bad path before any effect, and
the capsule marks files that are gone or changed. `task_findings` (`tools/findings.ts`) shares what agents of
the same parent task found; its index goes into the capsule and the subagent context, both with a ceiling.
`task_graph` (`tools/graph.ts` over the pure `taskGraphQueries.ts`) derives task links on read, with no table of its
own; a file links tasks only inside the same project or work folder. `@` mentions in task and page notes become citations
(`citationQueries.ts`, `TaskGraph.citations` and `pages`), read only from notes the SQL finds with a mention. The Grafo screen reads the same graph plus the facts through `graphView.ts` (IPC `graph:load`); a
same-project, same-milestone or sibling link never becomes a line there. `project_memory` (`tools/projectMemory.ts`
over `memoryService.ts`) keeps project-wide facts in `memory_facts`; it never writes source `usuario` nor changes a
fact that is valid for all projects (`ownOnly`), and the capsule gets the pinned facts and the ones linked to the task. Finishing a task suggests facts by itself: `work_session
finish` writes the status and the checkpoint in one `atomically`, so the suggestion already sees the checkpoint.
`action=words` (`fillWords`) only fills empty synonyms and must not touch `updated_at`: it is not an edit. `finish` asks for the
missing ones in `without_words`. See
`docs/mcp-server.md` for the tool list and known limitations. `recommendedToolsGuide.ts` (pure, tested) turns the resolved list
into `recommended_tools` (`work_session start`, `get_task`), the capsule line and the step text; `mcp:pamis` is in every answer.
`workModeSummary` (`workModeGuide.ts`, pure, tested) is the work mode in one line, model first. It comes from the same `modeRules` as
`work_mode.instructions`: a new option gets its `summary` and its `instructions` there. `plan_model` different from `model` gives one
rule per phase, each naming its own agent; otherwise the single-model text stays. It must stay the **first** field of
`work_session start` and `get_task` (agents cut long answers), and is also the second line of the capsule, under each task in the
`SessionStart` list and in `briefing` (`executando`). The subagent context never carries it: only the main session delegates. Every tool refuses an unknown parameter at one point
(`unknownParams.ts`, before any handler), so a new tool needs nothing for it. A list that can grow goes through
`capList` with `ctx.listMaxChars` (unset in code mode) and says the total and how to get the rest.

`mcp-bridge.js hook` (`mcp-bridge/hook.ts`) é o comando dos hooks `SessionStart`, `SubagentStart` e `PostToolUse` do Claude
Code: faz `POST /hook` (`mcp/hook.ts`, escolha da task e textos em `mcp/hookContext.ts`, puro) e imprime
o contexto. Só grava a contagem dos fatos entregues; toda falha é silêncio com exit 0 em até 1,8 s, e ele nunca abre a Pamis.
Token de passo recebe 403, e com `PAMIS_STEP` no ambiente a ponte sai na hora.
No `PostToolUse` (Read, Edit, Write, NotebookEdit) o prazo é 500 ms desde o início do processo e só o caminho do
arquivo é enviado, nunca o conteúdo. `mcp/agentNotices.ts` (puro, relógio injetado) guarda em memória quem
edita cada arquivo (vence em 10 min) e que achados cada agente (`session_id` + `agent_id`) já recebeu: cada
aviso sai uma vez, e resposta depois do prazo (`expires_at`) não conta como entregue. Compactar zera a principal.
Os fatos da memória saem pelos mesmos hooks e pela cápsula (`mcp/memoryDelivery.ts`, puro: escolha, texto e tetos por
canal), uma vez por agente em qualquer canal. Fato de origem `agente` nunca sai sozinho (`deliverableFacts`). O hash dos
arquivos só é calculado para o fato que está entrando no texto. A contagem (`countDelivery`) roda depois da
resposta e sem `broadcastRefresh`. `task_capsule` só filtra o já entregue quando `notices.knows` a sessão: sem hook
ninguém avisa que a conversa foi compactada.
O esquecido (`isIdle`) vai para o fim, marcado "a conferir". O que não cabe inteiro sai numa linha curta e depois só como id; nenhum dos dois conta como entrega.
Fato de task vizinha (dependência ou menção) sai de `neighborTasks` (`citationQueries.ts`), nunca do grafo inteiro, que é caro.
`PAMIS_MEMORY_OFF` no ambiente da Pamis (`arquivo`, `inicio`, `subagente`, `capsula`, `vizinha`, por vírgula) desliga partes para a medição.
`mcp-bridge.js finding` (`mcp-bridge/finding.ts`) grava um achado pela rota `/mcp`; nele a falha aparece
(stderr e exit 1, também com `PAMIS_STEP`).
O Switch **Contexto automático** (`McpSection.tsx`, IPC `mcp:setContextHooks`, `McpStatus.contextHooks`)
põe e tira esses hooks do `~/.claude/settings.json` por `contextHooks.ts` (testado, sem electron). A
instalação é reconhecida pelo caminho da ponte, então dev e app instalado não mexem um no outro; o estado
vem sempre do arquivo, e arquivo inválido nunca é gravado. Na abertura, `repairContextHooks` só troca o
comando de quem já estava ligado. Mudou evento, matcher ou timeout: `EVENTS` e o trecho de `docs/mcp-server.md` andam juntos.

O servidor se chama `pamis`. O cliente é registrado pela ponte stdio (`src/mcp-bridge/`, copiada para
`userData/mcp-bridge.js`), que lê porta e token do `mcp-config.json` da própria pasta (o
userData, seja `ticktask`, `pamis` ou dev) a cada chamada e abre o app quando ele está fechado. Enquanto espera uma resposta, a ponte sonda o app (`GET /ping` a cada 10 s, `LIVENESS` em `connection.ts`): app que aceita a conexão mas não responde (travado, `SIGSTOP`) vira erro JSON-RPC em vez de prender o cliente, sem repetir a chamada; o comando sai de `registrationCommand` em `mcpRegistration.ts`. Esse
módulo (puro, executor injetado) também detecta os registros antigos `crafytask`/`ticktask` com
`claude mcp get` e migra (adiciona `pamis` antes de remover o antigo), pelo IPC
`mcp:legacyRegistration`/`mcp:migrateRegistration`; Configurações → Servidor MCP e o
`BrandNoticeModal` compartilham o estado em `stores/mcpRegistrationStore.ts`.

Workflows pelo MCP: `tools/workflows.ts` (rodar e acompanhar), `tools/teams.ts` (só com token de
passo), `tools/teamQueue.ts` (`team_queue`), `tools/packages.ts` (`workflow_packages`; as duas recusadas ao passo) e `tools/workflowCatalog.ts` (`list_workflows`, `workflow_guide` em `mcp/workflowGuide.ts`,
`manage_agents`, `manage_teams`, `write_workflow`). Todas chamam `workflowService.ts` por import
dinâmico (ele importa electron e o runner) e ele emite `workflows:refresh`. `write_workflow` valida o
grafo com `validateWorkflowGraph` antes de gravar e recusa com erro; membro passa por
`checkReportsTo`/`checkMemberRemoval` nas queries. As tools de escrita não aparecem para o token de
um passo.
Cliente de passo: `initialize` leva `STEP_INSTRUCTIONS` (curtas, sem o ritual da sessão interativa) e o
`tools/list` esconde `STEP_HIDDEN_TOOLS` (recusadas inteiras + `timer`; `hideStepTools` antes do primeiro
`registerTool`); `work_session` só aceita `finish`, que a entrega de projeto usa.

Entrega de projeto pelo MCP: `tools/projectDelivery.ts` (`project_delivery`), sobre
`projectDeliveryService.ts` por import dinâmico. O token de um passo é recusado na tool inteira,
também na leitura (`STEP_BLOCKED_TOOLS`). **O cliente nunca informa `confirmed_dirs`**: com acesso
total, `start` e `resume` com pasta pendente devolvem `needs_confirmation` (`confirmRisky`, com as
pastas em `preview.dirs`), e as pastas confirmadas são as da prévia refeita na chamada com o token;
elas entram no hash da operação, então pasta que muda entre as duas chamadas invalida o token.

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
