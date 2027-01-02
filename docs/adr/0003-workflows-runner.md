# ADR 0003 — Workflows: como o runner chama o Claude Code

- Status: aceito
- Data: 2026-12-04

## Contexto

Cada passo de um workflow (e cada delegação entre membros de um time) roda o Claude Code headless
já instalado na máquina. Antes de escrever o runner, este spike conferiu no binário real
(Claude Code 2.1.337, modelo haiku, prompts mínimos) os pontos que o plano deixou em aberto. As
saídas reais, anonimizadas, ficam em `src/main/__fixtures__/claude-stream/` para testar o parser.

## Linha de comando base

```text
~/.local/bin/claude -p --output-format stream-json --verbose
  --model <modelo> --mcp-config <arquivo do passo> --strict-mcp-config
  [--resume <id> [--fork-session]] [--system-prompt-snapshot off]
  [--agents <json ou arquivo> --agent <nome>] [--plugin-dir <pasta>]
  [--append-system-prompt <identidade>] [--allowedTools …] [--disallowedTools …]
  [--max-budget-usd <valor>]
```

O processo nasce com `spawn` direto no binário (sem shell) e `MCP_TOOL_TIMEOUT` no ambiente. O
**prompt vai pelo stdin**, que é fechado logo depois de escrito: como argumento, o Linux recusa
qualquer um acima de 128 KB (`spawn E2BIG`), e `{{task.notas}}`, `{{anterior}}` e `{{entrada}}`
passam disso. Sem fechar o stdin, o CLI espera 3 s por dados e escreve `Warning: no stdin data
received in 3s` no stderr. Pelo mesmo limite, o JSON do `--agents` que passa de 128 KB vai para
`<passo>.agents.json` na pasta da execução (com `-p`, o CLI aceita o caminho), apagado ao fim do
passo; abaixo disso, segue inline. Conferido no 2.1.337 com haiku: prompt de 164 KB pelo stdin e
`--agents` de 175 KB por arquivo.

## Os oito pontos

| #   | Ponto                                                                                | Resultado                                                                                                                                                                                                                                                                                                                                                               | Decisão                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Linhas que não são JSON na saída                                                     | Não reproduzido nesta versão em `stream-json` nem em `json`; o aviso de login já foi visto antes na saída padrão, no teste do plano.                                                                                                                                                                                                                                    | Parser lê linha a linha e descarta o que não for JSON válido (fixture `linha-nao-json.jsonl`, com a linha reconstituída).                                                                                                    |
| 2   | `session_id`, custo e resultado no resume e no fork                                  | Funciona. Todo evento traz `session_id`; o `init` já traz o da sessão (no fork, o novo). O evento `result` traz `result`, `total_cost_usd`, `usage`, `modelUsage`, `num_turns`, `permission_denials`, `terminal_reason` e `credential_expires_at`. Resume mantém o id; fork gera outro e lembra o histórico.                                                            | Pegar o `session_id` do `init` (disponível antes do fim) e custo/resultado do `result`.                                                                                                                                      |
| 3   | `--mcp-config` com o mesmo nome `crafytask` do registro do usuário                   | O arquivo do passo vence: o servidor aparece com `source: "dynamic"` e o registro do usuário some. Sem `--strict-mcp-config` continuam os MCP de plugins e os conectores do claude.ai.                                                                                                                                                                                  | Usar `--mcp-config` **com** `--strict-mcp-config`: o passo só enxerga o MCP do passo.                                                                                                                                        |
| 4   | `--allowedTools` / `--disallowedTools` no `--resume`                                 | Funciona. Resume com `--disallowedTools` tirou uma tool liberada na chamada anterior; fork com `--allowedTools` liberou de novo.                                                                                                                                                                                                                                        | Passar as restrições em toda chamada, inclusive no resume.                                                                                                                                                                   |
| 5   | `MCP_TOOL_TIMEOUT` segura tool MCP HTTP longa                                        | Só em parte. `MCP_TOOL_TIMEOUT=5000` corta em 5 s, mas há um segundo limite, de **ociosidade**: 300 s sem resposta nem progresso aborta a tool, com ou sem `MCP_TOOL_TIMEOUT=900000`.                                                                                                                                                                                   | `timeout` por servidor no arquivo do passo **e** progresso na `delegate_to_member` (seção abaixo). Delegação síncrona continua de pé; plano B assíncrono não é preciso.                                                      |
| 6   | `--agents` + `--agent`, `--plugin-dir`, `--append-system-prompt`, `--max-budget-usd` | Todos funcionam. A skill do plugin aparece como `<plugin>:<skill>` (precisa de `.claude-plugin/plugin.json` com `name`). O `init` não diz qual agente está ativo. O teto de gasto é conferido **depois** do turno: o turno termina, passa do teto, e sai `subtype: "error_max_budget_usd"`, `is_error: true`, `terminal_reason: "budget_exhausted"`, código de saída 1. | Teto é aproximado: a soma de uma run pode passar do limite em até um turno. Para a delegação, repassar ao filho só o que sobra e tratar `error_max_budget_usd` como "parar com o que tem".                                   |
| 7   | Achar o binário sem shell                                                            | `env -i which claude` não acha nada (o PATH de um app aberto pelo atalho não tem `~/.local/bin`). `~/.local/bin/claude` (link para `~/.local/share/claude/versions/<versão>`) roda com o ambiente mínimo, só `HOME`, e autentica.                                                                                                                                       | Ordem: caminho escolhido pelo usuário ("Procurar o binário…") → lugares conhecidos (`~/.local/bin`, `~/.claude/local`, `~/.npm-global/bin`, `~/.bun/bin`, `~/.volta/bin`, `~/.nvm/versions/node/*/bin`) → `PATH` → `/usr/local/bin`, `/usr/bin` → `PATH` do shell de login (`$SHELL -lic`, 5 s, uma vez). O shell só informa o `PATH`; o binário roda sem shell. |
| 8   | Erro de login expirado                                                               | Código de saída 1, evento `assistant` sintético (`model: "<synthetic>"`, `error: "authentication_failed"`) e `result` com `is_error: true` mas `subtype: "success"`, `terminal_reason: "api_error"`, custo 0. Texto: `Failed to authenticate: OAuth session expired and could not be refreshed` (vencido) ou `Not logged in · Please run /login` (sem login).           | Detectar por `assistant.error === "authentication_failed"` e mostrar erro de login no nó, não falha genérica. Validade: `credential_expires_at` no `result` e `claude auth status` (JSON com `loggedIn` e `loginExpiresAt`). |

Nunca usar `subtype` sozinho para decidir sucesso: o erro de login vem com `subtype: "success"`.
Sucesso é `is_error === false`.

## Agente e identidade no resume

O teste do plano mostrou que `--agent` diferente no `--resume` é ignorado. A causa é o
`--system-prompt-snapshot`, ligado por padrão: o system prompt da primeira chamada (com agente e
`--append-system-prompt`) é gravado e reenviado igual em todo resume. Com
`--system-prompt-snapshot off` no resume, o agente novo **e** a identidade nova valem (teste com
controle: `on` manteve agente e cargo antigos; `off` trocou os dois). A conversa continua lembrada.

Decisão: quando o nó usa agente ou identidade diferente da sessão que ele continua, o runner passa
`--system-prompt-snapshot off` naquela chamada. Isso substitui a ideia de injetar as instruções do
agente no prompt do passo. Mesmo agente e mesma identidade: só `--resume`, que aproveita o cache.

## MCP_TOOL_TIMEOUT e a delegação

Teste com um servidor MCP HTTP igual ao embutido (stateless, `StreamableHTTPServerTransport`) e
uma tool que espera 330 s:

| Configuração                                        | Resultado                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `MCP_TOOL_TIMEOUT=5000`, tool de 15 s               | Corta em 5 s: `tool "espera" timed out after 5s`.                                      |
| `MCP_TOOL_TIMEOUT=900000`, tool de 330 s            | Corta em 300 s: `sent no response or progress for 300s; aborting`.                     |
| Sem variável, tool de 330 s                         | Igual: corta em 300 s por ociosidade.                                                  |
| `"timeout": 400000` no servidor do `--mcp-config`   | Passa: a tool devolve depois de 330 s.                                                 |
| Tool que manda `notifications/progress` a cada 60 s | Passa: o Claude Code envia `progressToken` em `_meta` e o progresso zera a ociosidade. |

A mensagem do erro cita também `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` (global; `0` desliga). Quando o
cliente desiste, o servidor vê o `close` da resposta HTTP: dá para cancelar o subordinado em vez de
deixá-lo rodando à toa.

Decisão:

- O arquivo `--mcp-config` do passo põe `"timeout"` no servidor `pamis` (antes `crafytask`; o tempo que ainda
  resta da run, com um teto) e o runner passa `MCP_TOOL_TIMEOUT` com o mesmo valor.
- `delegate_to_member` manda `notifications/progress` enquanto o subordinado trabalha (por exemplo,
  a cada evento do stream dele ou a cada minuto), quando a chamada traz `progressToken`.
- Se a resposta HTTP da tool fechar antes do fim, o servidor cancela o passo filho.

## Configuração do usuário

Sem `--setting-sources`, o passo carrega hooks, plugins, skills e o `CLAUDE.md` do usuário (o custo
de um "OK" subiu de US$ 0,0017 para US$ 0,0078 no teste). `--setting-sources ""` tira tudo isso,
inclusive os MCP de escopo do usuário. `--bare` não serve: só aceita `ANTHROPIC_API_KEY`, e o login
do usuário é OAuth.

Decisão: o runner herda a configuração do usuário por padrão (os agentes e skills instalados dele
fazem parte do produto) e isola o MCP com `--strict-mcp-config`. Isolar o resto fica para quando
houver pedido.

### Passo enxuto (2027-01-01)

A medição do #1587/#1614 mostrou o custo da herança: com 18 plugins, ~100 skills, 20 agentes e
6 hooks pessoais, um "diga ok" no passo abriu com 44 mil tokens de entrada na primeira chamada, e o
hook do modo pessoal ainda fez o modelo carregar uma skill (3 turnos, US$ 0,28). Com
`--setting-sources project,local` (Claude Code 2.1.358), a mesma chamada abriu com 31,7 mil tokens,
1 turno e US$ 0,14: somem os plugins do usuário (ficam os gerenciados pela organização), as skills
e agentes de `~/.claude`, os hooks e o `settings.json` pessoais. Ficam o `CLAUDE.md` e as regras do
projeto, o `.claude/` do projeto (skills, agentes, settings), a memória automática e o login
OAuth. O `CLAUDE.md` global (`~/.claude/CLAUDE.md`) continua sendo lido: só o `--setting-sources ""`
o tira, e esse também tira o do projeto.

Conferido com o Claude Code real no mesmo modo: `--plugin-dir` (skills da Pamis), `--agents`,
`--settings` (o guarda de comando bloqueou o Bash) e `--permission-prompt-tool` continuam valendo,
porque vêm de flag, não de fonte de configuração.

Decisão:

- `workflows.lean_steps` (padrão ligado, inclusive nos workflows que já existiam): o passo de
  trabalho roda com `--setting-sources project,local`. Desligar volta à herança completa.
- Agente do Claude Code que é do usuário ou de plugin não aparece mais sozinho no passo: com o
  campo ligado, o runner lê o arquivo dele (o mesmo da descoberta) e o entrega no `--agents`, tanto
  o principal (`--agent`) quanto os de apoio. O de apoio passa então a receber o mesmo
  `disallowedTools` dos apoios locais.
- A execução guarda o workflow no retrato: uma retomada de execução de antes do campo segue com a
  configuração do usuário.
- A Condição por IA continua com `--setting-sources ""` (sem `CLAUDE.md` nenhum).

### Chaves dos apoios do passo (2027-01-02)

O que o épico #1614 passou a pôr em todo passo de trabalho pode ser desligado por workflow. São três
colunas em `workflows`, ligadas por padrão também nos que já existiam, e cada uma tira só o que é dela:

- `helper_agents`: `HELPER_AGENTS` do `--agents` e a instrução deles.
- `step_toolset`: `bin/` e a skill `pamis-ferramentas` do plugin, o `bin/` no `PATH` e a instrução. O
  plugin das skills locais continua. **O nó Comando mantém o `bin/` com a chave desligada**: o grafo pode
  chamar `pamis-check`, e `validateWorkflowGraph` não recebe as opções do workflow para avisar.
- `short_output`: `outputInstruction`, `--add-dir` e as regras `Write`/`Edit` de `passos/`.

As três ficam no retrato da execução: a retomada usa o valor de quando ela começou, e retrato de antes
delas conta como ligado. Não há chave por nó.

## Agentes e skills da pasta do projeto

As abas Agentes e Skills mostram o que o Claude Code acha em `~/.claude`, nos plugins e em
`<pasta>/.claude` dos projetos. Decisão (2026-12-05):

- **De quais pastas**: a `working_dir` de cada projeto do CrafyTask em `active` ou `someday`
  (`listClaudeProjectDirs`). Projeto `done` ou `archived` fica de fora. A pasta do workflow e a do
  time não são lidas: a origem mostra o nome do projeto, e essas pastas costumam ser a de um
  projeto. Pasta repetida é lida uma vez (vale o primeiro projeto por nome); pasta igual à pessoal
  não é relida como projeto. Plugins de escopo de projeto entram quando o `projectPath` é uma
  dessas pastas.
- **Mesmo nome em dois lugares**: o catálogo identifica o item pelo nome, então fica o primeiro, na
  ordem `~/.claude` → projetos (por nome) → plugins. O de `~/.claude` vale em qualquer pasta.
- **Uso**: o Claude Code só acha o item do projeto quando o passo roda na pasta daquele projeto
  (ver a ordem de `cwd` abaixo). A tela diz isso no aviso de só leitura; o runner não muda.
- `claude:discover` não recebe mais pasta do renderer: o main lê os projetos do banco, e
  `claude:readItem`/`claude:showItem` aceitam só arquivo dessa mesma busca.

## Agente do Claude Code no membro e no nó Agente

Decisão (2026-12-05, W33): o membro do organograma e o nó Agente escolhem também os agentes
descobertos no Claude Code, não só os já guardados.

- **Referência**: o mesmo registro de `agents` que o catálogo já previa, com `source = 'claude'` e
  `external_name` = o nome que o Claude Code usa (`<plugin>:<agente>` nos de plugin). O membro e o
  nó continuam apontando `agent_id`. A origem (usuário, projeto, plugin) não é gravada: vem da
  descoberta a cada uso, porque o arquivo pode mudar de lugar.
- **Quando o registro nasce**: ao escolher o agente no seletor ou na paleta (organograma e editor
  de workflow). Antes disso ele aparece no grupo "Do Claude Code" sem registro; escolher cria o
  registro ou reaproveita o que já tem o mesmo `external_name`. A criação é idempotente no main:
  `createAgent` com `source = 'claude'` procura, na mesma transação, o registro com esse
  `external_name` e devolve ele em vez de inserir outro. Na tela, `useClaudeAgents` junta cliques
  repetidos na mesma criação e trava o seletor enquanto ela corre.
- **Na linha de comando**: `--agent <external_name>`, sem `--agents` (`claudeArgs`). Instruções,
  ferramentas e modelo ficam no arquivo do agente.
- **Agente que não está disponível**: o Claude Code 2.1 avisa `--agent '<nome>' not found` e roda
  sem o agente, com código 0. Por isso o runner confere antes de cada passo
  (`claudeAgentRefusal` em `shared/claudeAgents.ts`) e falha o passo com o motivo quando o agente
  sumiu da descoberta ou quando é de projeto e a pasta da run não é a pasta do projeto nem fica
  dentro dela. O Claude Code acha o agente de projeto também de uma subpasta (conferido com
  haiku em 2026-12-05).
- **Aviso antes de rodar**: agente de projeto ganha aviso no painel e em Problemas, no organograma
  (`orgIssues`) e no nó Agente (`projectAgentIssues`, código `agente_de_projeto`). É aviso, não erro:
  a pasta só se sabe na hora da run.
- **Limitação**: agente de plugin instalado com escopo de projeto é tratado como de plugin e vale
  em qualquer pasta: a descoberta não guarda o `projectPath` dele. Fora daquela pasta, o Claude
  Code não acha o agente, e o passo roda sem ele, sem aviso nem recusa.

## Pasta, teto por passo e modelo da Condição

- **Pasta (`cwd`)**: a da task da run (ou a do projeto dela), depois a do workflow, a do projeto do
  workflow, a do time e por fim a pasta pessoal. A task vem primeiro porque quem roda pela task quer
  o repositório dela; é a ordem que o editor já anunciava ("Rodando pela task, vale a pasta da
  task"). Regra em `runWorkingDir` (`workflowRunPlan.ts`). O runner grava essa pasta em
  `workflow_runs.working_dir` ao começar, e todo `claude --resume` copiado ou aberto no terminal
  usa ela: o Claude Code guarda a sessão por pasta. Runs de antes da coluna caem na pasta do
  workflow ou na do time (`runResumeDir` em `runView.ts`).
- **Teto por passo**: coluna `workflows.step_budget_usd` (dado do workflow, não do nó). O passo
  recebe em `--max-budget-usd` o menor entre ele e o que sobra do teto do time; vazio, só vale o
  do time.
- **Modelo da Condição por IA**: `node.model` do nó Condição, no JSON do grafo; vazio usa haiku.
- **Condição por IA leve**: o passo de condição roda com `--setting-sources ""` (sem plugins,
  hooks e skills do usuário), `--tools ""`, `--disable-slash-commands`, `--max-turns 1`,
  `--effort low` e um `--mcp-config` sem servidores com `--strict-mcp-config` (o caminho fica só
  para `orphanStepGroups` achar o processo). `--bare` foi descartado: ele só aceita
  `ANTHROPIC_API_KEY` e ignora o login OAuth. Conferido no 2.1.358: contexto de ~4 mil tokens.
- **Limite de turnos**: `node.max_turns` (opcional) em agente, instrução e membro vira
  `--max-turns`. Ao chegar nele o Claude Code sai com `subtype: "error_max_turns"`,
  `terminal_reason: "max_turns"` e sem `result`; o passo falha (`failure: 'turns'`) como os outros.
  Campo no painel do nó (2027-01-01): Limite de turnos, vazio sem limite.
- **Limite de turnos do time e retomada** (2027-01-02): `agent_teams.max_step_turns` (nulo, sem limite)
  vale para o nó Membro sem `max_turns` e para a delegação (`resolveMaxTurns`). O passo guarda o limite com
  que rodou (`max_turns`) e `stop_reason = 'turns'`. Se a execução de topo falha nesse passo, o
  `EngineState` do começo do nó fica em `engine_state`, e **Retomar passo** relança o mesmo passo por
  `--resume`, com mais N turnos. A execução falha em vez de perguntar antes (decisão do usuário), não há
  limite padrão, e a delegação não é retomada pelo app: o chefe recebe o erro e decide.
- **Esforço** (2027-01-01): `node.effort` (`baixo`, `medio`, `alto`; vazio usa o padrão do modelo) em
  agente, instrução e membro vira `--effort low|medium|high`. A Condição segue com `--effort low`
  fixo. O painel sugere o modelo pelo tipo de trabalho (`suggestModel`), sem gravar sozinho.
- **Agentes de apoio da Pamis** (2027-01-01): todo passo de trabalho (não a Condição) leva no
  `--agents` `pamis-coletor` e `pamis-resumidor` (`HELPER_AGENTS` em `claudeArgs.ts`), em
  `claude-haiku-5-5`, com `effort: "low"` e só `Read`, `Grep` e `Glob`. O prompt de sistema diz
  quando delegar a eles (coleta e resumo) e quando não (decisão, código, revisão):
  `HELPER_AGENTS_INSTRUCTION` em `shared/teamTree.ts`, dentro do `memberIdentity` no membro e sozinho
  nos outros passos. Não precisa de configuração: a coleta e o resumo saem do modelo caro do passo.
  Eles não entram na lista fechada do membro com apoio (não são instalados, vêm pela flag).
- **Formato da saída** (2027-01-01): `node.output` (`{ kind: 'texto' }`, o padrão, ou
  `{ kind: 'json', fields }` com campos `texto`, `numero`, `booleano` e `lista`) em agente, instrução
  e membro. No JSON, o passo roda com `--json-schema` (`outputJsonSchema`: todos os campos
  obrigatórios, nada além deles); conferido no 2.1.358, o Claude Code responde pela ferramenta
  `StructuredOutput` (gasta turnos: conte com eles no limite) e o `result` do `stream-json` já é o
  JSON validado (também em `structured_output`), então a saída do passo é esse texto. Os próximos
  leem um campo por `{{no.<id>.saida.<campo>}}` (`outputField`: lista vira uma linha por item; campo
  que falta ou saída que não é JSON vira vazio), e a Condição por regra lê um campo com
  `condition.field` em `contem` e `regex`. Campo sem nome válido ou repetido é erro do grafo; variável
  de campo que o nó não devolve é aviso. Na Condição por regra `contem`/`regex`, `field` que o passo
  anterior não declara é erro (`condicao_campo_inexistente`: a saída "sim" nunca sairia e o laço iria
  até o limite), e regra sem `field` depois de passo com saída JSON é aviso (`condicao_sem_campo`).
- **Material longo em arquivo** (2027-01-01): todo passo de trabalho recebe no prompt de sistema
  (`outputInstruction`) que a resposta final vai ao próximo passo e traz o resultado ou o veredito que
  o prompt pede (inclusive a primeira linha, que a Condição por regra lê) mais um resumo curto, e que
  só o material longo de apoio vai para `<userData>/workflow-runs/<run>/passos/<nó>-<passo>.md`
  (`longOutputFile`, um arquivo por passo: delegação e volta do laço repetem o nó). A pasta entra
  por `--add-dir` e, no modo restrito, `Write(//<pasta>/**)` e `Edit(//<pasta>/**)` no
  `--allowedTools`: escrever ali não pede permissão, e o passo seguinte lê pelo caminho. Ela não é
  limpa no fim do passo (`stepLeftovers` a deixa) e vai embora com a execução na poda de 7 dias.

## Agenda

- **Onde roda**: uma varredura por minuto no main (`startWorkflowScheduler`, em
  `workflowService.ts`), no desenho de `startNotificationScheduler`. Só com o app aberto; a bandeja
  conta. A regra de quando vencer é pura (`workflowSchedule.ts`): diário, dias da semana + hora, ou
  intervalo em minutos (a tela usa horas).
- **App fechado na hora marcada**: `last_scheduled_at` guarda a última vez em que a agenda contou.
  Se uma ou mais horas marcadas caíram depois dela, o workflow roda **uma vez** e a marca vira
  agora; os atrasos acumulados não disparam em rajada. Reabrir o app às 10h depois de três dias
  fechado roda o diário das 06h uma vez, às 10h.
- **Ligar ou mudar a agenda recomeça a contagem** (`scheduleRestarts`): retomar uma agenda pausada
  ou trocar o horário não dispara o que ficou para trás.
- **Fila**: a run entra com origem `agenda` na fila do time ou do workflow, como as outras. Se o
  workflow já tem execução na fila, rodando ou pausada, a vez é pulada (e contada), para não
  empilhar runs de um intervalo curto. Quando quem segura a vez é uma execução pausada (dele ou do
  time), a primeira vez pulada avisa por notificação; as seguintes, da mesma pausa, não.
- **Relógio para trás**: `last_scheduled_at` no futuro recomeça a contagem de agora, sem rodar;
  antes a agenda congelava até o relógio passar da marca.
- **Workflow com erro** no canvas: a vez é pulada, contada e avisada por notificação do sistema,
  com a mensagem do erro (`workflowGraphError`, a mesma validação do runner).
- **Pasta**: a run agendada não tem task, então roda na pasta do workflow, do projeto dele, do time
  ou na pessoal (`runWorkingDir`). Agente de projeto do Claude Code fora dessa pasta falha o passo
  (`claudeAgentRefusal`), como em qualquer run.
- **Pela task** é escolha do workflow (`workflows.by_task`), não mais deduzida de `{{task.*}}` no
  prompt: decide se ele aparece no campo Workflow das tarefas e se o modal Rodar oferece a task. A
  migração liga a coluna nos workflows que já usavam `{{task.*}}`.

## Organograma: membro sem chefe é líder

Decisão do usuário (2026-12-05): o organograma pode **desligar** um membro do chefe, e quem fica
sem chefe passa a ser líder.

- **Subordinados do desligado** continuam com ele: o membro vira líder do próprio ramo e leva quem
  está abaixo. É o que desfazer a ligação no canvas mostra, e nada mais se mexe.
- **Dois ou mais membros sem chefe** são válidos: cada um é líder do seu ramo, com a coroa e o
  texto "Você é o líder do time" na identidade. `checkOrg` (`shared/teamTree.ts`) só exige ao
  menos um líder, chefe do mesmo time e nenhum ciclo; `saveOrg` e `updateMember` gravam o
  desligamento. A delegação continua só para quem está logo abaixo, então o ramo de um líder não
  recebe trabalho delegado pelo outro (Problemas avisa). Membro novo sem chefe escolhido nasce sob o
  primeiro líder (menor id).
- **Tornar líder** põe o escolhido no topo e todos os líderes atuais abaixo dele: o time volta a
  ter um líder só (`setTeamLeader`, `makeLeader`).
- Apagar continua recusado para líder com subordinados.

## Token do passo

Cada passo fala com o MCP do app por um token próprio (`stepTokens` em `mcp/auth.ts`), emitido ao
lançar o passo, gravado no arquivo do `--mcp-config` e revogado, com o arquivo apagado, quando o
passo termina. O token só existe na memória do app. Com ele, o servidor sabe a execução, o passo, o
membro, o time e a profundidade de quem chama: libera `my_team` e `delegate_to_member`, limita
`run_workflow` aos workflows do membro, deixa `workflow_runs` só leitura e esconde as tools que
escrevem workflows, agentes e times. Um passo não reescreve o que está rodando.

Como ninguém acompanha o passo, ele também não apaga nem mexe em lote: `mcp/stepPolicy.ts` recusa
`delete_tasks`, `delete_page`, `bulk_update_tasks`, as ações `delete`/`merge_tag` de
`manage_structure` e `delete` de `manage_notebooks`, a troca de `team` em `create_task`/`update_task`
(entregar a time passa pela delegação e pelos limites dela) e qualquer `confirm_token`, que serve
para o usuário confirmar, não o próprio passo. Do lado do usuário, `permission_mode` `total` e
mudança de `working_dir` pelo MCP pedem confirmação, e `allowed_tools` não aceita item começando
com `-`, para nenhum virar flag do Claude Code.

## Saída, crash e restauração

- **Saída limpa** (`before-quit`) e **restauração de backup** chamam `shutdownWorkflowRunner`: aborta
  as execuções vivas, mata o grupo de processo de cada passo e fecha `rodando`/`pausada` como
  `cancelada`. A restauração precisa disso porque reinicia com `app.exit`, que não emite
  `before-quit`.
- **Abertura** depois de crash: as mesmas execuções viram `falhou` (o estado da pausa vive só na
  memória). Antes disso, os passos que ficaram vivos são mortos: cada passo grava o PID
  (`workflow_run_steps.pid`, líder do grupo, já que o processo nasce `detached`), e só se mata o
  grupo cujo `/proc/<pid>/cmdline` ainda traz o `--mcp-config` daquele passo, para não acertar um
  PID reusado.
- Nos dois casos, cada execução fechada passa pela mesma reação do recebimento que uma execução que
  termina sozinha (`closeInterruptedRuns` → `followIntake`): status da tarefa por
  `changeTaskStatus`, cadeia interrompida e entrada no histórico. Na saída não há notificação.
- **A fila sobrevive** à saída limpa, como já sobrevivia ao crash: o que estava esperando a vez roda
  na próxima abertura. Antes, sair cancelava a fila inteira e o crash a preservava, sem decisão.
- **Na abertura, a fila só anda depois de o MCP subir** (ou de a subida falhar), quando ele está
  ligado nas configurações: `initWorkflowRunner` recebe a promise de `mcpStartSettled` e o `pump`
  espera por ela. Sem isso, a agenda atrasada e a fila que sobreviveu disputavam com o bind da porta
  e o nó Membro falhava com "precisa do servidor MCP ligado". A agenda carimba a vez e enfileira
  normalmente; a execução espera na fila.
- `stopMcpServer` fecha as conexões abertas (`closeAllConnections`): uma delegação esperando o
  subordinado segura a requisição por horas, e `http.Server.close()` esperaria por ela.

## Aguardando resposta (Feed)

- **Estado novo `aguardando`**, na run e no passo. Ao contrário da pausa do laço, o estado do motor
  (`EngineState`, JSON) vai para `workflow_runs.engine_state` e a run sobrevive ao app fechado: a
  abertura e a saída só fecham `rodando`/`pausada`. Sair de aguardando apaga a coluna.
- **Nó Pergunta**: não chama o Claude Code. O motor devolve `waiting` (nó, volta, pergunta com as
  variáveis já trocadas); o runner grava o passo `pergunta` em aguardando, publica o item no Feed e
  solta a execução sem processo vivo. A resposta (`onFeedAnswered`) ou o prazo vencido (varredura
  de minuto) chamam `answerRun`, que segue do nó com a resposta como saída.
- **Pergunta de um passo vivo** (permissão e modo iterativo): `askFromStep` publica, para o relógio
  do passo e espera. Se o processo morrer com a pergunta aberta (app fechado, tool que desistiu),
  o motor para em aguardando com a sessão do passo; a resposta relança o mesmo passo com
  `--resume <claude_session_id>` e a resposta como prompt. Por isso o runner grava a sessão no
  `init` do stream, não só no fim. Só o passo do grafo de uma run de topo retoma assim; delegação e
  sub-execução não guardam estado, e a pergunta delas expira quando o processo acaba.
- **Sub-execução na Pergunta** (#1188): a sub-execução (`run_workflow` de um membro) para em
  aguardando como uma run de topo e guarda no estado a profundidade e o teto com que começou, para
  seguir igual depois da resposta. O passo que a rodou fica em aguardando com o relógio parado
  (como na pergunta de passo vivo) e o `run_workflow` espera até ela terminar, sem passar pela fila
  nem contar delegação. Se o processo do passo pai acabar antes (tempo da tool, app fechado), vale a
  mesma regra do `--resume`: no passo do grafo de uma run de topo, a run pai fica em aguardando
  nesse passo e o fim da sub-execução a retoma com o resultado como prompt; em delegação ou dentro
  de outra sub-execução não há como retomar, e a sub-execução é cancelada quando a chamada cai. Na
  abertura e na saída, a sub-execução aguardando cuja run pai não espera no passo dela é fechada; a
  que já tinha resposta e rodava é fechada com as outras, e na abertura (depois do MCP subir) o
  resultado dela, falhou ou cancelada, retoma a run pai por `--resume` para o passo decidir.
  Run encerrada (cancelada inclusive) cancela as sub-execuções ativas e expira as perguntas delas.
- **Permissão de ferramenta**: passo restrito roda com `--permission-prompt-tool
  mcp__pamis__ask_permission`. Conferido no Claude Code 2.1.341 com um MCP de teste: a tool recebe
  `{ tool_name, input, tool_use_id }` só para ferramentas fora do `--allowedTools`, e a resposta é um
  único bloco de texto com `{"behavior":"allow","updatedInput":…}` ou
  `{"behavior":"deny","message":…}` (o deny entra em `permission_denials` do `result`). A regra
  `Bash(pwd:*)` libera o `pwd` sem argumento. "Sempre permitir" grava a regra do comando exato
  (`Bash(<comando>)`, nunca prefixo, que liberaria o interpretador inteiro) em
  `workflows.allowed_tools`, não no agente: o agente é compartilhado entre workflows e a escolha é
  "neste workflow". Vale para todos os passos restritos do workflow, delegação incluída.
- **Vaga**: aguardando segura a vez do time ou do workflow, mas não ocupa vaga no app. A resposta
  retoma na hora, mesmo com as vagas cheias: recusar depois de o usuário responder perderia a
  resposta.

## Skills do passo e cópia do organograma

- **Skills do passo**: o passo recebe só as skills locais do agente dele (vínculo N:N feito na
  edição do agente) mais as extras do nó (`skill_ids`), entre as que o time da execução enxerga
  (globais ou do time). `stepSkills` (`workflowRunPlan.ts`) escolhe; o runner grava o plugin numa
  pasta por passo (`skillPluginDir(runsDir, runId, stepId)` = `<execução>/<passo>.plugin`), apagada
  com a execução na poda. Delegação usa as skills do agente do membro; Instrução, sem agente, não
  leva skill local. Skill com origem `claude` vinculada não muda nada: o Claude Code já enxerga
  todas as instaladas e o runner não as esconde.
- **Toolset**: o mesmo plugin leva a todo passo (menos Condição) os scripts `pamis-check` e
  `pamis-diff` em `bin/` e a skill `pamis-ferramentas`; o runner põe `bin/` no `PATH` do passo. Assim
  o plugin existe mesmo sem skill local. Os scripts rodam o CLI embutido no app com o Electron como
  Node, sem depender de `node` instalado.
- **Organograma**: `createRun` grava `team_snapshot` (membros com cargo, chefe, "pode delegar",
  agente e instruções dele) em toda execução de time, inclusive sub-execução e recebimento. A tela
  da execução e o `workflow_runs` do MCP leem os cargos dessa cópia; execução antiga, sem cópia, cai
  nos membros de hoje. Apagar membro não zera mais `member_id` nos passos (o gatilho
  `team_members_clear_refs` saiu): o id não é reusado (`AUTOINCREMENT`) e a cópia ainda o resolve.
  É só exibição: para delegar e retomar, o runner usa o retrato `settings_snapshot` (workflow, time
  e membros gravados quando a execução começa, `runSettingsFor`).

## Sessão do membro: nova, com o resumo do que ele já entregou

Decisão (2027-01-01): o nó Membro no padrão (`session` vazio ou `padrao`) e toda
`delegate_to_member` começam uma sessão nova do Claude Code. Antes, os dois continuavam a sessão
do próprio membro (`--resume`). Medido nos logs da execução 6 (análise da task #1614): o passo
retomado começava com 107 a 357 mil tokens de contexto, lia de 2,8 a 21 milhões de tokens de
cache por passo e cada delegação custava US$ 15–23.

Para não perder a memória do que o membro fez (as rodadas de correção depois de revisão ou QA),
quando ele já tem passo `ok` na árvore da execução raiz o prompt abre com o bloco "O que você já
entregou nesta execução": a saída final dos últimos `MEMBER_RECAP_MAX_STEPS` (3) passos dele,
cada uma com o id do passo e cortada no começo para caber em `MEMBER_RECAP_CHARS` (4000)
caracteres, porque o relatório fica no fim (`memberRecap.ts`, `memberDeliveries` em
`workflowQueries.ts`). Sem passo anterior, o prompt fica igual.

- `continuar` e `bifurcar` escolhidos no nó Membro seguem partindo da sessão do membro, sem o
  resumo; `nova` escolhido no nó segue sem resumo. O `session_mode` do workflow nunca valeu para o
  nó Membro e continua sem valer, então nenhum workflow que pediu continuar no nó muda.
- Retomar o **mesmo** passo não muda: resposta a pergunta, permissão, `--resume` do passo
  (`resumeStepId`) e entrega de sub-run (`subRunReplyPrompt`, `deliverToParent`) continuam na
  sessão dele, sem resumo.
- A sessão de cada membro continua registrada no estado do motor, para um nó seguinte com
  `continuar`.
- O resumo entra só no prompt enviado ao Claude Code; `workflow_run_steps.instruction` guarda a
  instrução original.
- O workflow pode voltar ao comportamento antigo: `workflows.member_session_mode` (`nova`, o
  padrão em todos, inclusive nos que já existiam, ou `continuar`) troca o padrão do nó Membro
  por "continuar a sessão do membro, sem resumo". A escolha feita no nó vence; a
  `delegate_to_member` segue sempre em sessão nova.

## Delegação longa: o delegador estaciona e volta com o resultado

Decisão (2027-01-01): quando a espera de uma `delegate_to_member` passa de `DELEGATION_PARK_MS`
(50 min, `stepWaiting.ts`), a chamada volta ao delegador sem o resultado (`parked: true` e um
aviso para encerrar a vez) e o subordinado segue trabalhando. O processo do delegador termina
normalmente; quando ele acaba e **todas** as delegações estacionadas dele terminam, o mesmo passo é
relançado com `--resume <claude_session_id>` e `delegationReplyPrompt` (cargo, passo, saída ou erro
de cada uma) como prompt. Antes, o processo ficava vivo e bloqueado na chamada até a resposta.

Medido na execução 6 (análise da task #1614): quem delegou ficou 7.617 s com o processo parado na
chamada (o teto era o `MCP_TOOL_TIMEOUT` de 6 h), e a volta depois de 1 h regravou o contexto inteiro
no cache (358 mil tokens de `cache_creation` no passo 35). O cache do prompt dura 1 h e é renovado a
cada leitura.

- **Regra de disparo: limite de tempo, não "sempre".** Delegação curta (a maioria) continua igual:
  o delegador usa o resultado na mesma vez, sem processo novo nem chamada a mais. Estacionar sempre
  custaria, em toda delegação, uma chamada extra que relê o contexto do cache (o fim da vez) mais o
  relançamento. Aos 50 min o cache ainda está quente, então o fim da vez o lê barato e o renova:
  a volta antes de 110 min do começo ainda acha o cache; depois disso a regravação acontece nos dois
  jeitos, mas sem processo preso nem o teto de 6 h da chamada.
- **Sem sair da memória.** A delegação é um passo filho dentro da execução viva (`LiveRun`): o
  membro chama o MCP com o token dele (`liveTree`), e o cancelamento chega pelo sinal da árvore.
  Por isso o passo estacionado não usa o `aguardando` com estado no banco (`waitingStepId`,
  `continueRun`), que tira a execução da memória: o relançamento acontece dentro do próprio
  lançamento (`launchSettled`, no runner), como o `parksAtEnd` faz com a resposta que chegou com o
  processo vivo. O passo e a execução ficam `rodando`; as delegações estacionadas ficam em
  `tree.parked` e continuam em `tree.waitingFor` (o limite de 2 em paralelo vale até elas acabarem).
- **Vale em qualquer nível**: o nó Membro e o membro que delegou para baixo usam o mesmo
  `launchSettled`.
- **Relógio**: o tempo limite do delegador fica parado enquanto o filho roda, como antes. No tempo do
  passo (`stepTime`), o intervalo entre o `result` de um lançamento e o `init` do seguinte conta como
  equipe (ou usuário, se havia pergunta aberta), o mesmo que a chamada aberta contava.
- **Custo e telemetria**: cada rodada passa por `ownCostUsd` (o `--resume` conta a sessão inteira),
  e o custo do passo soma as rodadas; o log do passo é o mesmo arquivo, então a telemetria relida
  no fim soma os `result` de todas.
- **Processo que falha** (ou execução parada) com delegação estacionada: as delegações são canceladas
  e o passo fecha como antes, sem retomar. Cancelar a execução aborta a árvore: filhos e passo
  estacionado viram `cancelada`.
- **App fechado ou crash**: o passo estacionado vive só na memória, como o passo vivo. A saída limpa
  mata os processos e fecha a execução como `cancelada`; a abertura depois de um crash a fecha como
  `falhou` (`closeInterruptedRuns`), e os processos órfãos dos filhos são mortos pelo PID gravado.
- O e2e encurta o limite com `PAMIS_E2E_DELEGATION_PARK_MS`, lida só fora do app empacotado
  (`e2eOverride.ts`).

## Nó Comando: passo sem o Claude Code

Decisão (2027-01-01, #1627): o nó `comando` roda um comando de shell (`/bin/sh -c`) na pasta da
execução, sem modelo. Rodar testes, lint ou build num passo do Claude Code custava uma sessão
inteira para ler uma saída que não pede julgamento; o comando direto não gasta tokens.

- **Processo.** `stepCommand.ts` (testado com processos reais) lança o comando num grupo próprio,
  com o PATH do passo (`stepPath`, com o `bin` do plugin do passo na frente: `pamis-check` e
  `pamis-diff`, apagados no fim), `PAMIS_STEP=1` e a marca `PAMIS_COMMAND_STEP` no ambiente. A
  marca existe porque o `sh` faz `exec` no último comando e a linha de comando muda: é pelo
  `/proc/<pid>/environ` que `orphanStepGroups` reconhece o órfão. Cancelar e o tempo limite do nó
  (`timeout_minutes`, 1 a 120, padrão 10; o do workflow não vale aqui) matam o grupo, e o fim do
  comando também, para nada ficar em segundo plano.
- **Saída.** stdout e stderr juntos, só o fim (`COMMAND_OUTPUT_MAX_CHARS`, 20 mil caracteres): é
  onde ficam o resumo dos testes e o erro. Vira `{{anterior}}` e `{{no.<output_var>.saida}}`
  (sem `output_var`, o id do nó). O comando não aceita variáveis: substituir nome de task ou
  saída de modelo num comando de shell é injeção.
- **Código de saída.** Gravado em `workflow_run_steps.exit_code`. 0 é deu certo. Outro código com
  uma Condição logo depois (`commandFeedsCondition`) deixa a Condição decidir e o passo fica
  Concluído, com o código em tom neutro na tela; sem Condição depois, o passo e a execução falham.
  Tempo limite, negação e cancelamento não têm código: o passo fica Falhou (ou Cancelado), e uma
  Condição depois ainda recebe a falha.
- **Comando destrutivo.** O mesmo detector dos passos (`dangerousCommand.ts`, agora em
  `src/shared` para o editor avisar) decide; o runner chama `askPermission` com `Bash`, que
  publica o pedido no Feed sem "Sempre permitir" e respeita o auto mode da execução
  (`staysInProject`). Negar falha o passo. Se o app fechar com o pedido aberto, a resposta falha
  a execução: não há sessão para retomar e rodar de novo pediria outra vez.
- **Pacotes.** Os campos são opcionais, então o formato do pacote não muda de versão; a prévia da
  importação avisa o comando de cada workflow, porque ele roda sem perguntar.

## Laço do passo: aviso no Feed, sem parar

Decisão (2027-01-01, #1637): o runner percebe no `stream-json` o passo que não sai do lugar e avisa
no Feed. Antes, o único freio de um passo que repetia a mesma chamada era o teto de gasto.

- **Sinais** (`src/shared/stepLoop.ts`): a mesma ferramenta com a mesma entrada 5 vezes seguidas, ou 4
  recusas de permissão seguidas. Outra chamada no meio, ou um resultado que não é recusa, zera a conta.
- **Só avisa.** Repetir pode ser legítimo (esperar algo ficar pronto), então matar o passo perderia
  trabalho bom; cancelar é decisão do usuário. As ferramentas de espera da Pamis (`feed`,
  `workflow_runs`) não contam.
- **Uma vez por passo e por sinal**, também quando o passo é relançado (`dedupe_key` do Feed).
- A recusa é reconhecida pelo texto do `tool_result` com erro, porque o stream não traz um campo para
  isso. Saída de comando ("Exit code N") fica de fora: o texto dela pode citar "permission" à toa.

## Fixtures

`src/main/__fixtures__/claude-stream/`: `sucesso`, `tool-use` (ToolSearch + tool MCP), `resume`
(com `--disallowedTools`), `fork`, `resume-troca-agente` (`--system-prompt-snapshot off`),
`erro-orcamento`, `erro-login` e `linha-nao-json`. Caminhos trocados por `/work/spike` e
`/home/user`; no `init`, as listas de plugins, skills, agentes e MCP foram reduzidas ao que é
embutido ou do teste.

## Consequências

- `claudeArgs` (W05) monta a linha acima; `claudeStream` lê o JSON linha a linha e decide sucesso
  por `is_error`, login por `assistant.error`, orçamento por `subtype`.
- O runner passa o prompt pelo stdin e o fecha, não usa shell e acha o binário pela ordem do ponto 7.
- A tela do nó não precisa mais do aviso "agente diferente na mesma sessão: instruções vão no
  prompt".
