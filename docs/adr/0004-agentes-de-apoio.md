# ADR 0004 — Agentes de apoio do membro do time

- Status: aceito
- Data: 2026-12-08

## Contexto

O membro do time (`team_members.agent_id`) aponta para um só agente. Um cargo com mais de uma
especialidade (ex.: Dev que programa, revisa e escreve teste) precisa virar vários membros no
organograma ou usar um agente genérico. Queremos que o membro escolha, durante o passo, qual
agente chamar para cada parte do trabalho.

O runner de hoje está descrito na [ADR 0003](0003-workflows-runner.md): cada passo é um
`claude -p` com o agente do membro em `--agents`/`--agent` e a identidade do membro em
`--append-system-prompt`. Antes de mudar isso, este spike conferiu no binário real os pontos que o
desenho assumia.

## Opções

| Opção | Como seria | Veredito |
| --- | --- | --- |
| A. Subagentes nativos | `--agents` com vários agentes + lista na identidade do membro | Escolhida: menos código, usa o que o Claude Code já faz, custo e teto já somam, o membro combina vários agentes no mesmo passo |
| B. Roteador antes do passo | Uma chamada barata escolhe um agente e o passo roda com `--agent` | Chamada a mais, um agente por passo, não combina especialidades |
| C. Tool MCP `call_agent` | A Pamis lança outro `claude -p` por chamada, como `delegate_to_member` | Repete o que o Claude Code faz nativo, mais processos e código; só vale se um dia quisermos custo por agente em linha própria |
| D. Um membro por agente | Já funciona hoje | Polui o organograma; é o limite que motivou a mudança |

## Decisão

O membro ganha **agentes de apoio**: uma lista de agentes do catálogo, cada um com o texto
**Quando usar**. O agente atual do membro continua e passa a se chamar **agente principal** (é
quem conduz o passo). No passo, os apoios viram subagentes nativos do Claude Code:

- Os locais entram no mesmo JSON de `--agents` do principal, como `crafytask-agent-<id>`, com
  `description` (o "quando usar", senão a descrição do agente), `prompt` (as instruções),
  `model` (se o agente tem) e `disallowedTools: ["Agent", "mcp__pamis__delegate_to_member",
  "mcp__pamis__run_workflow", "mcp__pamis__ask_user"]`: apoio não delega, não chama outro apoio
  e não pergunta ao usuário (no modo iterativo, só o principal pergunta).
- Os do Claude Code (`source = 'claude'`) já estão instalados e são chamados pelo
  `external_name`. Não entram no JSON, então não perdem essas tools: `--disallowedTools` vale
  para o processo todo e tiraria também as do principal.
- A identidade do membro lista cada apoio com o nome técnico e o "quando usar", e manda chamar
  pela tool `Agent` com `run_in_background false`. O modelo decide qual chamar.
- Sem acesso total, `--allowedTools` é a união das ferramentas do principal e dos apoios; as
  skills do plugin do passo são as do principal, dos apoios e do nó.
- **Lista fechada**: membro com apoio só chama os apoios. Os embutidos saem com
  `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` no ambiente do passo; os instalados (usuário,
  projeto, plugin) que não são apoio saem com `--disallowedTools "Agent(<nome>)"`. Membro sem
  apoio fica como hoje.

Nenhum processo novo, nenhuma chamada de roteamento, nada fora do `claude -p` já instalado.

## Spike: perguntas e respostas

Claude Code **2.1.339**, `--model haiku`, numa pasta vazia. Linha base de todos os testes (o
prompt vai pelo stdin):

```text
claude -p --output-format stream-json --verbose --model haiku
  --mcp-config mcp.json --strict-mcp-config --max-budget-usd 0.5
  --agents agents.json --permission-mode default
```

`mcp.json` é `{"mcpServers":{}}`. Os agentes de brinquedo respondem uma palavra-código
(`banana` → `BANANA-OK`, `carro` → `CARRO-OK`). Cada chamada aparece no `stream-json` como
`tool_use` de nome `Agent` com `input.subagent_type`; a resposta volta no `tool_result`.

| # | Pergunta | Comando (além da linha base) | Resultado |
| --- | --- | --- | --- |
| 1 | Com acesso total, `--disallowedTools "Agent(nome)"` ainda recusa? | `--dangerously-skip-permissions --disallowedTools "Agent(banana)"` no lugar de `--permission-mode default` | **Sim.** `tool_result` com erro: `Agent type 'banana' has been denied by permission rule 'Agent(banana)' from cliArg.` O agente continua na lista `agents` do `init`, mas não é chamável. |
| 2 | `disallowedTools` na definição do subagente impede que ele chame outro? | `banana` com `"disallowedTools": ["Agent", "mcp__pamis__delegate_to_member"]` e instrução de chamar `carro` | **Sim.** O subagente não tem a tool `Agent` (procura com `ToolSearch` e não acha) e responde que não pode. Sem o campo (controle), o mesmo subagente chama outro subagente. |
| 3 | Que formato vale no campo `model` da definição? | `carro` com `model` = `haiku`, `sonnet`, `opus`, `claude-sonnet-5-5` e `inherit` | **Todos.** `modelUsage` do `result` traz o modelo do subagente ao lado do principal (`claude-sonnet-5-5`, `claude-opus-5-5`); `haiku` e `inherit` ficam no do principal. O `agents.model` da Pamis (texto livre, alias ou id) serve como está. |
| 4 | O subagente vê a skill de um `--plugin-dir`? Precisa do campo `skills`? | Plugin `crafytask` montado como `skillPluginFiles` gera, com a skill `senha-secreta`; `--plugin-dir <pasta>`; `carro` instruído a usar a skill. Três variantes: sem `skills`, `skills: ["crafytask:senha-secreta"]`, `skills: ["senha-secreta"]` | **Vê sem o campo.** Nas três o subagente chama `Skill` com `crafytask:senha-secreta` e devolve o conteúdo dela. O campo `skills` não é preciso: juntar as skills dos apoios no plugin do passo basta. |
| 5 | `--resume <id>` sem repetir `--agents`: o subagente ainda existe? | `--resume <id>` com e sem `--agents agents.json`; e `--resume <id> --fork-session --agents … --system-prompt-snapshot off` | **Não existe sem repetir:** `Agent type 'carro' not found`. Repetindo (com ou sem `--fork-session` e snapshot desligado), funciona. A Pamis já repete o JSON em todo passo. |
| 6 | Com `--agent X`, o principal chama outro agente do JSON, um agente de projeto e um de plugin? E um principal de plugin chama apoio do JSON? | `--agents` com `chefe` e `carro`, `--agent chefe`, agente de projeto em `<pasta>/.claude/agents/uva.md`, `--plugin-dir` com `agents/pera.md`; depois `--agent crafytask:pera` com o mesmo JSON | **Sim nos dois.** `chefe` chama `carro`, `uva` e `crafytask:pera` (nome do plugin inteiro). Com `--agent crafytask:pera` (principal instalado), o JSON entra só com os apoios e `carro`/`uva` são chamados. |
| 7 | `--max-budget-usd` baixo corta no meio do subagente? Que `subtype` vem? | `--max-budget-usd 0.03`, subagente `escritor` com `model: opus` e um texto longo | **Corta, mas entre respostas da API.** Último `result`: `subtype: error_max_budget_usd`, `is_error: true`, sem `result`, código de saída 1. O subagente terminou a resposta em curso: custo final 0,25 com teto 0,03. Um apoio num modelo caro pode passar do teto em uma resposta. |
| 8 | Com `--permission-mode default` sem TTY, o subagente que tenta `Bash` recebe recusa sem travar? `--allowedTools` vale para ele? | Subagente `shell` mandado rodar `touch spike.txt`; `--allowedTools mcp__pamis` e depois `--allowedTools mcp__pamis "Bash(touch *)"` | **Recusa sem travar** (`This command requires approval`, o processo segue e fecha com 0). Com `Bash(touch *)` a regra vale no subagente: só a parte do comando fora da regra pede aprovação. Comandos só de leitura dentro da pasta (`echo`) passam sem regra nenhuma, como na sessão principal. |
| 9 | Quais agentes somem do `init` com as variáveis de ambiente? | `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1`, `CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS=1` e as duas juntas | `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` tira os seis embutidos: `claude`, `Explore`, `general-purpose`, `Plan`, `statusline-setup`, `web-fetch`. `CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS=1` tira só `Explore` e `Plan`. Nenhuma tira os do `--agents`, do usuário, do projeto ou de plugin. |
| 10 | Mandar `run_in_background false` no system prompt basta? Com background, quantos `result` saem? | Prompt pedindo os dois códigos, duas rodadas sem instrução e duas com `--append-system-prompt "Ao chamar a tool Agent, passe sempre run_in_background false…"` | **Basta** (2 de 2 em primeiro plano, um `result`). Sem instrução, uma das duas rodadas lançou em background e saíram **três** `result`; o último traz o texto final e o custo total, e o processo fecha depois dele. O runner já fica com o último (`result = ev`). |

## Ajustes ao desenho

- **Lista fechada (resposta 9):** os embutidos saem pela variável
  `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS=1` no `env` do `spawn` dos passos de membro com apoio,
  não por uma lista fixa no código. Os instalados que não são apoio continuam saindo por
  `--disallowedTools "Agent(<nome>)"`, com os nomes da descoberta que o runner já faz
  (`discoverInstalledClaude`). A resposta 1 mostra que isso vale também com acesso total, então
  não há aviso na tela para esse caso.
- **Teto (resposta 7):** os limites existentes valem sem código novo, mas o teto é conferido entre
  respostas: um apoio num modelo mais caro que o principal pode passar do teto do passo em uma
  resposta. Fica registrado; nada muda no runner.

## Como ficou

A decisão entrou como descrita, com a lista fechada dos ajustes acima. O que mudou ou foi além:

- **`agentHandle`** nasceu em `claudeArgs.ts` e foi para `src/shared/claudeAgents.ts`, para a
  tela mostrar o mesmo nome técnico que o runner usa. `claudeArgs.ts` o reexporta e monta a lista
  de `memberIdentity` com `supportHandles`, a mesma que o `my_team` devolve.
- **Recusa antes do passo:** `claudeAgentRefusal` vale também para cada apoio do Claude Code. Se
  um apoio sumiu ou é de um projeto fora da pasta da execução, o passo falha antes de rodar, como
  já acontecia com o principal.
- **Tela, além do painel do membro:** os apoios aparecem na prévia "O que o Claude Code recebe"
  (pelo nome técnico), na página do agente (seção "Apoio de"), no "Usado em" do catálogo de
  agentes e no nó Membro do editor de workflow (campo "Apoio" e as skills que vêm dos apoios).
- **Execução:** além da chamada, a tela mostra a resposta do apoio numa linha com `←` (vem no
  `tool_result`, não precisa de `--forward-subagent-text`) e a instrução que o membro mandou,
  recolhível em "Ver instrução". A recusa de agente fora da lista e a falha do apoio têm linhas
  próprias. A instrução recolhível não está no protótipo.
- A linha `$ claude -p …` do log simulado do protótipo é ilustrativa: não foi planejada nem
  implementada.

## Consequências

- O custo do passo (`total_cost_usd`) já soma os subagentes: a execução não mostra custo por apoio
  (opção C, fora do escopo).
- A tela da execução enxerga a chamada pelo `tool_use` `Agent` (`input.subagent_type`); o texto do
  subagente não vem no `stream-json` sem `--forward-subagent-text`, que fica fora do escopo.
- Membro sem apoio roda exatamente como antes: sem JSON extra, sem variável, sem `Agent(...)`
  negado. Hoje ele pode chamar qualquer subagente instalado, e continua podendo.
- Uma versão nova do Claude Code pode mudar o nome da variável ou a lista de embutidos; o
  `claudeArgs.test.ts` cobre a montagem, não o binário. Refazer o spike ao subir de versão maior.
