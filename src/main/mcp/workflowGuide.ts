export const WORKFLOW_GUIDE = `# Como montar um workflow na Pamis (write_workflow)

Cada passo do workflow roda o Claude Code (claude -p) na máquina do usuário. O grafo é um JSON com "nodes" e "edges". write_workflow valida o grafo antes de gravar: com erro, nada é gravado e a resposta traz "issues". Avisos não impedem.

## Ordem para montar do zero
1. list_workflows: ids de times, membros, agentes, skills e workflows, e os agentes e skills já instalados no Claude Code (claude_code).
2. manage_agents: crie os agentes da Pamis (instruções em Markdown) ou referencie um agente do Claude Code pelo nome (claude_name).
3. manage_teams: crie o time e os membros (cargo, responsabilidade, agente principal, agentes de apoio, chefe). Membro sem chefe é líder.
4. write_workflow: grave o grafo (e, se quiser, a agenda).
5. run_workflow para rodar e workflow_runs para acompanhar.

## Nó
{ "id": "revisar", "type": "agente", "position": { "x": 280, "y": 0 }, "title": "Revisar", "prompt": "Revise: {{anterior}}", "agent_id": 3 }
- id curto e único; position em pixels (colunas a cada 280 px, linhas a cada 160 px).
- title é opcional (o canvas mostra o tipo quando falta).
- max_turns (opcional, inteiro maior que zero) limita os turnos do Claude Code em agente, instrucao e membro; vazio não limita, salvo no membro, que usa o max_step_turns do time. O passo que chega ao limite falha; se a execução falhar nele, workflow_runs action=resume com resume=continuar retoma o mesmo passo de onde parou, com mais max_turns turnos.
- output (opcional) é o formato da saída em agente, instrucao e membro: { "kind": "texto" } (padrão, resposta curta) ou { "kind": "json", "fields": [{ "name": "veredito", "type": "texto" }] }, com type "texto", "numero", "booleano" ou "lista" (de textos) e nome em letras minúsculas, números e _ (até 20 campos). No JSON, o Claude Code devolve exatamente esses campos (--json-schema) e os próximos passos leem cada um por {{no.<id>.saida.<campo>}}. Em todo passo, a resposta final continua trazendo o resultado ou o veredito que o prompt pede (inclusive a primeira linha, quando o prompt a define); só o material longo de apoio vai para um arquivo próprio do passo (passos/<nó>-<passo>.md, na pasta da execução), e a resposta traz o caminho (short_output do workflow desliga isso).
- effort (opcional: "baixo", "medio" ou "alto") vira o --effort do Claude Code em agente, instrucao e membro; vazio usa o padrão do modelo. Baixo serve para coleta e resumo; alto, para plano, código e revisão.
- model (opcional) troca o modelo só deste passo; vazio usa o do agente, da task, do workflow e do time, nesta ordem. Sempre com a versão: "Opus 5.6" ou "claude-opus-5-6"; apelido (opus) é recusado.
- Implementação grande: parta em nós menores em sequência, uma entrega por nó, que feche em cerca de 40 turnos; numa sessão longa o contexto cresce e cada turno custa mais.

| type | Faz | Campos |
| --- | --- | --- |
| inicio | Ponto de entrada; exatamente um por workflow. | nenhum |
| agente | Roda um agente com o prompt. | agent_id, prompt, skill_ids (skills locais extras deste passo, somadas às do agente), model, session, max_turns, effort, output |
| instrucao | Roda o Claude Code sem agente: uma instrução solta ("use a skill X"). | prompt, model, session, max_turns, effort, output |
| membro | Chama um membro do time (o agente dele, com cargo e responsabilidade). Só em workflow de time. | member_id, prompt, can_delegate (false impede este passo de delegar aos subordinados), model, session, max_turns, effort, output |
| condicao | Escolhe a saída sim ou nao olhando o passo anterior. | condition, model (só na condição por IA; vazio usa o Haiku 5.5). A condição por IA responde em um turno, sem ferramentas, MCP nem skills: só lê o critério e a saída anterior. |
| pergunta | Para a execução e pergunta ao usuário pelo Feed, sem chamar o Claude Code. | prompt (a pergunta; aceita variáveis), ask ("confirmar", padrão, ou "texto"), deadline_minutes (opcional, 1 a 43200) |
| comando | Roda um comando de shell (sh) na pasta da execução, sem o Claude Code: não gasta tokens. | command, timeout_minutes (1 a 120, padrão 10), output_var (nome da saída: letras minúsculas, números e hífen; padrão, o id do nó) |
| fim | Encerra a execução. | result: "ok" (padrão) ou "falhou" |

## Membro: agente principal e agentes de apoio
O membro tem um agente principal, que conduz o passo, e pode ter agentes de apoio, cada um com um "quando usar" (support_agents em manage_teams). O membro decide sozinho quando chamar cada apoio, no mesmo passo; isso não conta no limite de delegações. Além desses, todo passo de trabalho já recebe (a menos que helper_agents do workflow seja false) dois apoios da Pamis, em Haiku e só de leitura: pamis-coletor (busca e leitura com alvo claro) e pamis-resumidor (resumo de diff, log ou saída longa). Para trabalho que precisa de outro cargo, use um subordinado e delegate_to_member.
Modo iterativo (iterative em manage_teams, desligado por padrão): o membro ganha a tool ask_user e pergunta ao usuário pelo Feed (confirmar ou texto) quando faltar uma decisão que só ele pode tomar; o passo espera a resposta sem contar no limite de tempo. Desligado, o membro trabalha sozinho até o fim.

## Workflow usado por mais de um time
O workflow tem um time dono (team_id); outros times entram em shared_with de write_workflow: [{ "team": 7, "member_map": { "<id do membro do dono>": <id do membro do time 7> } }]. Ao rodar com esse time (run_workflow com team_id, workflow de entrada ou a lista de um membro), cada nó Membro vira o membro equivalente. Sem member_map, a Pamis sugere os pares e a resposta traz o mapa gravado: confira quem ficou em cada papel. Membro novo no grafo deixa o vínculo incompleto (problem em list_workflows) e o time não roda até completar. Permissão, regras de "Sempre permitir", modelo e pasta próprios são do workflow e valem para todos os times; a agenda roda só para o dono. Para juntar uma cópia no original sem perder execuções: write_workflow com workflow_id (o que fica) e merge_from (a cópia).

## Condição
- Por regra: { "type": "regra", "rule": "deu_certo" | "falhou" | "contem" | "regex", "value": "texto ou expressão" } (value em contem e regex).
- field (opcional, com "contem" e "regex"): lê só esse campo da saída JSON do passo anterior, em vez da saída inteira. Ex.: { "type": "regra", "rule": "contem", "value": "APROVADO", "field": "veredito" }. O passo anterior precisa declarar esse campo no output JSON (senão é erro do grafo); depois de um passo com saída JSON, regra sem field lê o JSON cru e gera aviso.
- Por IA: { "type": "ia", "criterion": "A revisão aprovou o código?" }.
- As duas saídas (sim e nao) precisam estar ligadas.

## Pergunta
- ask "confirmar": botões Confirmar e Negar; sai por "output": "sim" ou "nao" (as duas ligadas). A saída do nó é "Sim" ou "Não" e {{anterior}} continua sendo a do passo antes da Pergunta.
- ask "texto": o usuário escreve a resposta; uma saída só, sem output. A saída do nó e {{anterior}} viram o texto.
- Use {{no.<id>.saida}} para levar a resposta adiante. A execução fica "aguardando" (sem processo) até a resposta, mesmo com o app fechado; o tempo esperando não conta no limite do passo.
- Sem deadline_minutes, espera para sempre. Com prazo vencido, confirmar segue por "nao" e texto faz a execução falhar.
- Quem responde é o usuário, no Feed (ou feed action=answer quando ele pedir). Num workflow rodado por run_workflow de um membro, a sub-execução também espera a resposta e o run_workflow só devolve quando ela termina; o passo que a rodou fica aguardando, sem contar o tempo.

## Comando
- Roda com o PATH do shell do usuário, mais pamis-check e pamis-diff (ex.: "pamis-check npm run typecheck" deixa só as linhas de erro). A saída (stdout e stderr juntos, só o fim, até 20 mil caracteres) vira {{anterior}} e {{no.<output_var>.saida}}; o comando não aceita variáveis.
- Código 0 é deu certo. Outro código falha o passo e para a execução, a menos que a próxima ligação leve a uma Condição: aí o passo conta como concluído e a Condição decide (regra "deu_certo"/"falhou" lê o código; "contem", "regex" e IA leem a saída). Passou do tempo, o comando é interrompido e conta como falhou.
- Comando que apaga ou reescreve (rm -r, git reset --hard, push forçado e parecidos) para a execução e pede permissão no Feed a cada vez; o auto mode da execução responde como nos outros passos.
- workflow_runs get mostra exit_code e instruction (o comando) no passo.
- Gate sem modelo, para o workflow agendado terminar sem subir o Claude Code quando não há trabalho: inicio → comando → condicao por regra → passo de trabalho, com a saída "nao" direto num fim. O comando responde pelo código: git fetch -q && test -n "$(git log --oneline HEAD..@{u})", com a condição { "type": "regra", "rule": "deu_certo" } só segue por "sim" quando há commit novo; por "nao", a execução acaba como ok e sem gastar tokens.

## Ligação (edge)
{ "id": "e1", "source": "revisar", "target": "ok" }
- A Condição e a Pergunta de confirmar ligam com "output": "sim" ou "nao"; os outros nós não têm output.
- Cada saída leva a um só destino. Nada liga no Início; o Fim não tem saída.
- Laço: uma ligação que volta a um nó anterior precisa passar por uma Condição e ter "max_loops" (1 a 10). No limite, a execução pausa e pergunta (workflow_runs action=resume).

## Variáveis no prompt
{{entrada}} (texto da execução), {{anterior}} (saída do passo anterior), {{no.<id>.saida}} (saída de um nó), {{no.<id>.saida.<campo>}} (um campo da saída JSON do nó; lista vem uma por linha), {{task.nome}}, {{task.notas}} (rodando pela task), {{time.nome}}, {{membro.cargo}}.

## Sessão do Claude Code (session)
- padrao: o nó Membro começa uma sessão nova e o prompt dele abre com "O que você já entregou nesta execução" (o fim da saída dos últimos passos ok desse membro na execução, com o id de cada um), ou segue a sessão do membro sem o resumo quando o workflow tem member_session_mode "continuar"; Agente e Instrução seguem o workflow (session_mode "unica" continua a sessão do passo anterior, "nova" começa outra).
- continuar, nova ou bifurcar (retoma a anterior numa cópia) forçam a escolha; no nó Membro, continuar e bifurcar partem da sessão do próprio membro, e nova vem sem o resumo.

## Workflow
- team_id: o time dono (null = global, sem nó Membro). project_id e working_dir são opcionais; a pasta da execução é a da task, depois a do workflow, a do projeto, a do time e a pessoal.
- default_model (com a versão), permission_mode ("restrito" ou "total"), step_timeout_seconds (30 a 86400), step_budget_usd.
- Permissão restrita: o passo usa o MCP da Pamis, as ferramentas do agente e as do workflow (allowed_tools do workflow, regras do --allowedTools como "Bash(npm test:*)", somadas em todos os passos). Uma ferramenta fora da lista vira pedido de permissão no Feed (ask_permission); "Sempre permitir … neste workflow" grava a regra em allowed_tools do workflow. Cada item de allowed_tools é { rule, origin? } (origin = run_id, feed_item_id e at do pedido); em write_workflow a regra pode ir como string, e regra repetida ou começando com "-" é recusada.
- by_task: true faz o workflow aparecer no campo Workflow das tarefas e no Rodar pela task.
- lean_steps (padrão true): o passo roda sem a configuração pessoal do Claude Code do usuário (plugins, skills, agentes, hooks e settings de ~/.claude); ficam a configuração do projeto, os CLAUDE.md, as skills e os agentes que a Pamis entrega. false volta a carregar tudo.
- helper_agents (padrão true): os agentes pamis-coletor e pamis-resumidor e a instrução de usá-los. false tira os dois.
- step_toolset (padrão true): pamis-check e pamis-diff no PATH do passo, com a skill que os explica. false tira dos passos do Claude Code; o nó comando continua com os dois.
- short_output (padrão true): a instrução de resposta curta com o material longo em arquivo. false deixa a resposta inteira ir ao próximo passo, sem o arquivo.
- As três valem para todos os passos do workflow, também nas delegações. Execução já começada segue com os valores de quando começou.
- member_session_mode ("nova", o padrão, ou "continuar"): como o nó Membro no padrão abre a sessão. "nova" começa limpo, com um resumo do que o membro já entregou na execução; "continuar" segue a conversa do membro (lembra tudo, cada volta custa mais). O session do nó Membro vence.
- Agenda: schedule = { "type": "diario", "time": "08:00" } | { "type": "semanal", "days": [1, 3, 5], "time": "08:00" } (0 = domingo) | { "type": "intervalo", "minutes": 120 }, com schedule_enabled: true. Só roda com o app aberto; horários perdidos rodam uma vez ao abrir.
- Agente do Claude Code de um projeto só existe na pasta daquele projeto: fora dela o passo falha.

## Exemplo: executar e revisar com volta
{
  "nodes": [
    { "id": "inicio", "type": "inicio", "position": { "x": 0, "y": 0 } },
    { "id": "exec", "type": "membro", "position": { "x": 280, "y": 0 }, "title": "Executar", "member_id": 5, "prompt": "Faça: {{entrada}}" },
    { "id": "rev", "type": "agente", "position": { "x": 560, "y": 0 }, "title": "Revisar", "agent_id": 3, "prompt": "Revise o resultado: {{no.exec.saida}}. Responda APROVADO ou liste os problemas." },
    { "id": "ok", "type": "condicao", "position": { "x": 840, "y": 0 }, "condition": { "type": "regra", "rule": "contem", "value": "APROVADO" } },
    { "id": "fim", "type": "fim", "position": { "x": 1120, "y": 0 } }
  ],
  "edges": [
    { "id": "e1", "source": "inicio", "target": "exec" },
    { "id": "e2", "source": "exec", "target": "rev" },
    { "id": "e3", "source": "rev", "target": "ok" },
    { "id": "e4", "source": "ok", "target": "fim", "output": "sim" },
    { "id": "e5", "source": "ok", "target": "exec", "output": "nao", "max_loops": 3 }
  ]
}`
