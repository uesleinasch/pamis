# ADR 0010 — Workflow compartilhado entre times

- Status: aceito
- Data: 2027-01-02

## Contexto

O nó Membro guarda o id de um membro do time dono, então outro time só usava o workflow por cópia. Cada
correção de prompt ou de regra precisava ser repetida em todas as cópias. Os pares de cópias não batem por
cargo nem por agente, então nenhuma regra automática acha o membro equivalente com segurança.

## Decisões

1. **O vínculo é explícito.** `workflow_team_links (workflow_id, team_id, member_map)` diz, para cada membro
   do dono usado no grafo, quem faz o papel dele no outro time. O dono (`workflows.team_id`) nunca tem linha.
   `suggestMemberMap` só sugere (mesmo agente, depois mesmo cargo), e quem pede recebe o mapa gravado.
2. **A tradução acontece ao criar a execução.** `createRun` grava em `graph_snapshot` o grafo com os membros do
   time que roda. O motor continua lendo só o retrato e os membros de `run.team_id`.
3. **Sem vínculo completo, não roda.** `createRun` recusa com o nome do time e do workflow. Workflow sem nó
   Membro roda com qualquer time. Membro novo no grafo deixa o vínculo incompleto (`shared_with[].problem`).
   Agente que só o time dono enxerga também impede.
4. **Um membro dispara com o próprio time** quando ele está ligado ao workflow (`linkedTeam`). Sem vínculo, a
   sub-execução continua com o dono, como antes.
5. **Membro e entrada só recebem workflow que o time roda.** O que já estava gravado fica e aparece em
   `workflow_problems`.
6. **Permissão, regras de "Sempre permitir", modelo e pasta próprios são do workflow** e valem para todos os
   times. "Sempre permitir" respondido numa execução de um time vale para os outros. Ligar um time pede
   confirmação quando ele ganha permissão total, ou quando já a tem e passaria a usá-la na pasta do workflow.
7. **A agenda roda só para o dono.**
8. **Juntar uma cópia não perde histórico.** `mergeWorkflowInto` cria o vínculo, passa ao mantido tudo o que
   aponta para a cópia e só então a apaga, numa transação. É recusada com execução ativa ou entrega de projeto
   aberta num dos dois, e enquanto a cópia for usada por outros times.

## O que a junção repontoa

`workflow_runs`, `workflow_step_telemetry`, `tasks`, `feed_items`, `team_member_workflows`,
`team_entry_workflows` e `project_deliveries.target_id` (alvo workflow). As regras de `allowed_tools` somam,
com a `origin`. Tabela nova com `workflow_id` precisa entrar na junção; o teste de `workflowShare.test.ts`
falha enquanto isso não acontece.

## Consequências

- Tarefa que apontava para a cópia, rodada sem escolher o time, passa a usar o dono do mantido. A prévia avisa.
- A agenda da cópia some. A prévia avisa.
- Prompt que cita o id da cópia (`run_workflow`) não é reescrito.
- Skill que é só do time dono não vai no passo do outro time; `shared_with[].notice` diz qual.
