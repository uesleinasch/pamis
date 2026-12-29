# Classificação de áreas críticas

Consolidação das três análises (`analise/a-workflows-times.md`, `analise/b-tarefas-dados-mcp.md`,
`analise/c-integracoes-ciclo-renderer.md`). Critério: **impacto ao usuário × probabilidade ×
cobertura atual**. A meta de cobertura vale por área e é medida por `npm run test:report` (unit) e
pelo relatório combinado com e2e e UI (`scripts/coverage-areas.json`).

| Nível | Meta de linhas | Quando |
| --- | --- | --- |
| Crítica | 80% | Perda ou corrupção de dado do usuário, ação destrutiva sem pedir, app inutilizável, número central (tempo) errado |
| Alta | 70% | Efeito errado em sistema externo compartilhado, estado preso recuperável, regra central com só parte coberta |
| Média | 65% | Erro de exibição ou de fluxo recuperável, com o dado certo no banco |
| Baixa | 60% | Fronteira já validada e testada, impacto restrito |

## Crítica

| # | Área | Por quê | Achados | Cobertura hoje |
| --- | --- | --- | --- | --- |
| C1 | **Notas e desenho: gravação concorrente** (editor aberto × MCP × Jira; JSON + PNG) | Perda silenciosa de texto no fluxo diário app + agente | APP-01 = CORE-01, APP-12, APP-13, APP-15, APP-16, CORE-15 | pages/hooks 0%; `notes.ts`/`drawing.ts` do MCP sem teste |
| C2 | **Timer e sessões de tempo** (incl. float e worklog) | Número central do produto; vai para relatório e para o Jira de outras pessoas | CORE-02 ≈ APP-05, CORE-13, CORE-18, APP-14 | funções em `database.ts` ~1%; `timerStore` 0% |
| C3 | **Runner de workflows: espera de resposta, `--resume`, sub-run, fila** | Run presa em `aguardando` trava a faixa do time; custo de API sem teto | WF-01, WF-04, WF-06, WF-07, WF-11 | `workflowRunner.ts` 0% no unit; e2e só caminhos felizes |
| C4 | **Segurança do passo** (guard destrutivo, permissões, token de passo) | Apaga código/dados sem perguntar; regra larga fica para sempre | WF-02, WF-03, WF-05, WF-09 | detector tem unit, mas formas comuns de shell escapam |
| C5 | **Backup e restauração** | Última linha de defesa; hoje restaura estado inconsistente | CORE-10, CORE-12 ≈ APP-17, WF-08, CORE-02 | `backup.ts` 0% |
| C6 | **Boot, migrações e saída** | Falha = app sem janela nem bandeja, segurando a trava | CORE-03 = APP-06, CORE-16, APP-07 | `index.ts` 0% |
| C7 | **Regras de tarefa: status, subtarefa, dependência, recorrência, exclusão em cascata** | Regras GTD centrais; dados órfãos invisíveis; série recorrente duplicada | CORE-04, CORE-05, CORE-06, CORE-09, CORE-11, CORE-14, CORE-17, WF-10, WF-16, CORE-07, CORE-08 | `taskStatusService` bem testado com fakes; queries em `database.ts` ~1%; `tools/tasks.ts` 43% |

## Alta

| # | Área | Achados | Cobertura hoje |
| --- | --- | --- | --- |
| A1 | Sync Notion (fila, duplicatas, desligamento silencioso) | APP-02, APP-03, APP-10, APP-11, APP-20 | `notion.ts` 5% |
| A2 | Jira: descrição ↔ notas, worklog, importação | APP-04, APP-07, APP-08, APP-18 | `jira.ts` 0% (planos puros testados) |
| A3 | Tools MCP de escrita (tarefas, timer, work_session) | CORE-04, CORE-11, CORE-14 | `tools/tasks.ts` 43%, `structure.ts` 28% |
| A4 | Recebimento pelo time, delegação e cancelamento | WF-06, WF-10, WF-16, WF-17 | `teamIntake` puro testado; ligação serviço → runner 0% |

## Média

| # | Área | Achados |
| --- | --- | --- |
| M1 | Feed (ligação com runner; queries já atômicas) | WF-01, WF-03 (lado runner) |
| M2 | Agenda de workflows | `checkSchedules` sem teste |
| M3 | CRUD de agentes, skills, times, workflows | WF-07 |
| M4 | Google Calendar | APP-09 |
| M5 | Preload / fronteira IPC | APP-23 (paridade 285 × 285 hoje, sem teste que a guarde) |
| M6 | Telas de Workflows/Times e recuperação do renderer | APP-22, APP-26 |
| M7 | Cadernos e export local | — |

## Baixa

Git e arquivos (90,9% e sem achado), terminal, Handy/atalhos, listagens/busca/estatísticas, MCP
auth/confirmGuard/modo código/ponte (desenho defensivo, CORE-21 só observações).

## Ordem de ataque

1. C1 e C2 (dado do usuário, uso diário).
2. C4 e C3 (destrutivo e travas do runner).
3. C6 e C5 (app que não abre, restauração).
4. C7, depois A1–A4.
