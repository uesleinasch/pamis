# Cobertura: linha de base

Medida em 2026-12-12, sobre `production` em `a4c3517` mais a correção da medição (subtarefa #1265,
etapa 0). É o ponto de partida para as metas por área: crítica 80%, alta 70%, média 65%, baixa 60%.

```bash
node scripts/run-tests.mjs unit --coverage   # 2301 testes
node scripts/run-tests.mjs e2e --coverage    # 186 testes (1 achado aberto)
node scripts/run-tests.mjs ui --coverage     # 157 testes (4 achados abertos)
node scripts/coverage-report.mjs --files 4
node scripts/coverage-check.mjs
```

## Resultado final (2026-12-13, production 641ee51)

Todas as áreas na meta. Suítes: unit 2358, e2e 216, ui 235, todas verdes e `known-failures.json`
vazio. O CI soma as três coberturas no job `cobertura` e falha se uma área cair abaixo da meta
(`node scripts/coverage-report.mjs --check`). As seções abaixo são o histórico do caminho.

| Área | Nível | Cobertura | Meta |
| --- | --- | --- | --- |
| C1 Notas e desenho | crítica | 84,8% | 80% |
| C2 Timer e tempo | crítica | 84,7% | 80% |
| C3/C4 Workflows e Times | crítica | 94,2% | 80% |
| C5 Backup | crítica | 97,5% | 80% |
| C7 Regras de tarefa | crítica | 92,7% | 80% |
| C6 Ciclo do app (main) | alta | 80,7% | 70% |
| Integrações Notion/Jira | alta | 87,6% | 70% |
| Servidor MCP (demais) | alta | 93,5% | 70% |
| Feed | média | 98,1% | 65% |
| Google Calendar | média | 70,1% | 65% |
| Cadernos e export | média | 93,9% | 65% |
| Telas de Workflows/Times | média | 84,3% | 65% |
| Pasta, git e arquivos | baixa | 94,8% | 60% |
| Demais do main | baixa | 77,7% | 60% |
| Shared | baixa | 97,8% | 60% |
| Renderer e preload | baixa | 63,6% | 60% |
| **Total** | | **79,7%** (20 664/25 938) | |

## Como é medido

O número é de **linhas**: as linhas onde começa uma instrução, somadas das três fontes (unit,
main no e2e, renderer e preload no Playwright). As três convertem a cobertura V8 com o `ast-v8-to-istanbul`:
o vitest por dentro, e `scripts/v8-coverage.mjs` para e2e e UI, pelos sourcemaps de `out/`.

Antes desta medição, a UI usava o `v8-to-istanbul`, que marca **cada linha do arquivo** como
instrução (linha vazia, import e tipo incluídos): `WorkflowEditorPage.tsx` tinha 962 instruções
na UI contra 373 no unit, e 4997 instruções da UI caíam em linha que não é código. A soma das
fontes ficava com 73 729 linhas; agora são 25 863.

O `istanbul-lib-coverage` 3.2 soma por localização (`start`/`end` de cada instrução), não pela
chave. As instruções de um mesmo trecho podem diferir na coluna entre fontes (o unit mapeia o
código transformado pelo vite-node, e2e e UI o bundle do electron-vite), mas a linha de início é a
mesma, e o relatório conta linhas. `scripts/coverage-check.mjs`:

| Arquivo                                         | Fontes          | Instruções      | Linhas (iguais / soma)      |
| ----------------------------------------------- | --------------- | --------------- | --------------------------- |
| `src/renderer/src/pages/WorkflowEditorPage.tsx` | unit / ui       | 373 / 373       | 306 / 306 (303 / 309)       |
| `src/main/workflowService.ts`                   | unit / e2e      | 326 / 327       | 287 / 289 (286 / 290)       |
| `src/main/workflowRunner.ts`                    | unit / e2e      | 769 / 770       | 671 / 671 (669 / 673)       |
| `src/shared/workflowGraph.ts`                   | unit / e2e / ui | 252 / 233 / 221 | 201 / 186 / 177 (162 / 201) |

No shared, e2e e UI têm menos linhas porque o bundle deixa de fora as funções que o main ou o
renderer não importam; as linhas que sobram estão todas no unit (a soma é a do unit). Nenhuma das
três fontes põe instrução em linha vazia, comentário ou declaração de tipo.

## Por área

| Área                       | Nível   | Meta | Antes (UI linha a linha) | Agora      | Linhas      |
| -------------------------- | ------- | ---- | ------------------------ | ---------- | ----------- |
| C1 Notas e desenho         | crítica | 80%  | 69,9%                    | **59,5%**  | 725/1218    |
| C2 Timer e tempo           | crítica | 80%  | 83,7%                    | 82,3%      | 306/372     |
| C3/C4 Workflows e Times    | crítica | 80%  | 90,7%                    | 91,0%      | 2713/2981   |
| C5 Backup                  | crítica | 80%  | 77,9%                    | **77,9%**  | 187/240     |
| C7 Regras de tarefa        | crítica | 80%  | 69,8%                    | **69,8%**  | 935/1339    |
| C6/A Ciclo do app (main)   | alta    | 70%  | 56,8%                    | **56,6%**  | 559/987     |
| A Integrações Notion/Jira  | alta    | 70%  | 68,8%                    | **68,8%**  | 914/1329    |
| A Servidor MCP (demais)    | alta    | 70%  | 63,3%                    | **63,3%**  | 883/1394    |
| M Feed                     | média   | 65%  | 94,7%                    | 94,1%      | 239/254     |
| M Google Calendar          | média   | 65%  | 70,1%                    | 70,1%      | 241/344     |
| M Cadernos e export        | média   | 65%  | 57,6%                    | **57,6%**  | 272/472     |
| M Telas de Workflows/Times | média   | 65%  | 89,3%                    | 84,4%      | 3056/3620   |
| B Pasta, git e arquivos    | baixa   | 60%  | 94,3%                    | 94,3%      | 527/559     |
| B Demais do main           | baixa   | 60%  | 76,4%                    | 76,4%      | 987/1292    |
| B Shared                   | baixa   | 60%  | 94,8%                    | 97,8%      | 492/503     |
| B Renderer e preload       | baixa   | 60%  | 45,6%                    | **36,5%**  | 3266/8959   |
| **Total**                  |         |      | 63,67%                   | **63,03%** | 16302/25863 |

Em negrito, as áreas abaixo da meta.

## Maiores lacunas das áreas abaixo da meta

Linhas sem cobertura, as 4 maiores de cada área.

| Área                      | Arquivos                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1 Notas e desenho        | `SingleTaskPage.tsx` 55% (95), `editor/mention/MentionList.tsx` 1% (85), `editor/suggestionPopup.ts` 22% (32), `main/mcp/tools/notes.ts` 53% (31) |
| C5 Backup                 | `main/backup.ts` 55% (49), `main/backupFiles.ts` 94% (4); as demais estão em 100%                                                                 |
| C7 Regras de tarefa       | `main/database.ts` 52% (320), `main/mcp/tools/tasks.ts` 79% (70), `main/mcp/effects.ts` 79% (12), `main/milestoneQueries.ts` 97% (2)              |
| C6/A Ciclo do app         | `main/index.ts` 57% (403), `main/rendererGuard.ts` 24% (22), `main/tray.ts` 75% (3); `devUserData.ts` em 100%                                     |
| A Integrações Notion/Jira | `main/jira.ts` 52% (155), `main/notionNotebooks.ts` 3% (87), `main/notionBlocks.ts` 63% (75), `main/notion.ts` 80% (52)                           |
| A Servidor MCP            | `mcp/tools/structure.ts` 42% (162), `mcp/codeMode/worker.ts` 0% (93), `mcp-bridge/index.ts` 0% (80), `mcp/tools/planning.ts` 6% (78)              |
| M Cadernos e export       | `mcp/tools/notebooks.ts` 49% (64), `main/localExport.ts` 0% (50), `main/notebookIpc.ts` 41% (36), `main/notebookExport.ts` 0% (30)                |
| B Renderer e preload      | `preload/index.ts` 0% (389), `review/ReviewStepBody.tsx` 1% (203), `calendar/CalendarGrid.tsx` 1% (181), `files/TaskFilesPanel.tsx` 2% (176)      |

## Ciclo do app e Servidor MCP (#1265)

Três trechos de código rodavam nos testes e não entravam na medição:

- **Worker do modo código** (`mcp/codeMode/worker.ts`, 0%). O main lê o bundle e o roda com
  `new Worker(texto, { eval: true })`: o Node grava a cobertura do worker, mas com a URL
  `[worker eval]`, que a conversão descartava.
- **Ponte stdio** (`src/mcp-bridge/index.ts`, 0%). Roda da cópia que o app grava no userData (que o
  e2e apaga antes da conversão) e o harness a matava com `SIGKILL`, e processo morto por sinal não
  grava o `NODE_V8_COVERAGE`. Agora `close()` fecha o stdin, como o cliente MCP, e a ponte sai sozinha.
- **Main na suíte de UI**. O Playwright só coletava a janela; os handlers IPC que as telas chamam
  ficavam de fora. `ui-tests/app.ts` passa o `NODE_V8_COVERAGE` ao app, e `writeCoverage` converte
  `out/renderer` e `out/main`.

`scripts/v8-coverage.mjs` liga o script sem URL de `out/` (o `[worker eval]` e a cópia da ponte,
pelo nome) ao arquivo de `out/` com o mesmo tamanho em caracteres, que é o fim do maior intervalo
da cobertura do script; sem um único arquivo com esse tamanho, o script fica de fora.

Testes novos: `rendererGuard.test.ts` e `tray.test.ts` (unit, Electron falso), `e2e/mcp-estrutura.test.ts`
(`manage_structure`, `plan_day`, `agenda`, `weekly_review`, `organize_overview`), `e2e/ponte.test.ts`
(configuração lida a cada chamada, resposta em voo entregue ao fechar o stdin, app fechado aberto
pela ponte), `ui-tests/configuracoes-ipc.spec.ts` (atalho da captura, MCP ligar/desligar e token
regenerado) e, em `paridade-ipc.spec.ts`, renomear, mesclar e excluir tag e contexto pela tela.

| Área                     | Antes  | Depois    | Linhas      |
| ------------------------ | ------ | --------- | ----------- |
| C6/A Ciclo do app (main) | 56,8%  | **70,6%** | 706/1000    |
| A Servidor MCP (demais)  | 63,3%  | **88,8%** | 1237/1393   |
| Total                    | 63,03% | 66,18%    | 17148/25913 |

Por arquivo: `index.ts` 57% → 69%, `rendererGuard.ts` 24% → 100%, `tray.ts` 75% → 100%,
`codeMode/worker.ts` 0% → 88%, `mcp-bridge/index.ts` 0% → 99%, `tools/structure.ts` 42% → 81%,
`tools/planning.ts` 6% → 100%. A coleta do main na UI também
sobe as áreas do main que as telas exercitam.

## Revisão semanal, Dashboard, Horizontes e Arquivo (#1265)

Specs novos em `ui-tests/`: `revisao-semanal.spec.ts` (os dez passos movendo tarefas de verdade,
pausar e retomar, descartar, concluir com pendentes), `dashboard.spec.ts` (períodos comparados,
agrupamentos, mapa de calor, filtro de projeto, falha isolada na seção), `horizontes.spec.ts`
(filtro por área, criar/editar/mover/excluir meta, concluir e reabrir, excluir área) e
`arquivo.spec.ts` (resumo, filtros no SQL, desarquivar com desfazer, excluir de vez, limpar por
corte). Sessões de tempo em datas passadas vêm de `ui-tests/sessoes.ts`. O fluxo da revisão achou o
UI-701 (`epico-correcao.md`).

| Área                 | Antes | Depois    | Linhas    |
| -------------------- | ----- | --------- | --------- |
| B Renderer e preload | 38,2% | **48,2%** | 4324/8968 |

Medido com unit + UI (o resto da suíte como "antes"). Por arquivo: `ReviewStepBody.tsx` 1% → 94%,
`ReviewFlow.tsx` 3% → 80%, `HorizonsPage.tsx` 1% → 80%, `ArchivePage.tsx` 3% → 88%,
`DashboardPeriod.tsx` 3% → 76%, `WeeklyReviewPage.tsx` 3% → 92%.

## Integrações Notion/Jira e Cadernos (#1265)

Testes novos, cada um sobre uma regra do app:

- `notionBlocks.test.ts`: marcas e listas do editor atual e as notas antigas do Editor.js viram
  blocos do Notion; nota ilegível manda corpo vazio sem quebrar o sync.
- `e2e/cadernos-notion.test.ts` (Notion falso, `PAMIS_E2E_NOTION_URL`): a raiz antiga "Cadernos
  TickTask" é renomeada no lugar; duas páginas numa seção nova criam a seção uma vez (fila única com
  debounce); reescrever o corpo preserva o bloco `child_page`; mover de seção arquiva e recria com a
  subpágina; o desenho sobe como imagem; apagar página ou seção e substituir as notas pedem
  `confirm_token`, e `mode=section` troca só a seção.
- `e2e/jira.test.ts` (Jira falso): board e JQL na mesma importação sem duplicar (upsert por
  `jira_key`); transição pede confirmação, muda só `jira_status` e não reaproveita o token; sessão
  editada ou apagada atualiza ou apaga o worklog (sessão curta apaga e limpa o vínculo).
- `ui-tests/jira.spec.ts`: Configurações → Jira (salvar e testar, board marcado alimenta a
  importação, trocar o e-mail sem token recusa, desconectar mantém as tasks) e o painel Campos do
  Jira (editmeta lido, PUT por campo, nome relido, status muda só no Jira).
- `ui-tests/exportar.spec.ts`: exportar tarefa (frontmatter, imagem e desenho em `assets/`, o
  `export_task` do MCP reexporta no mesmo arquivo), página e caderno (pasta por seção, subpágina na
  pasta da mãe, nome repetido com " (2)", imagens num `assets/` comum).
- `ui-tests/cadernos.spec.ts`: criar, renomear, mover de seção e excluir caderno, seção e páginas
  pela tela.

| Área                      | Antes  | Depois    | Linhas      |
| ------------------------- | ------ | --------- | ----------- |
| A Integrações Notion/Jira | 69,5%  | **87,6%** | 1164/1329   |
| M Cadernos e export       | 67,2%  | **93,9%** | 443/472     |
| Total                     | 68,85% | 71,46%    | 18529/25930 |

Por arquivo: `jira.ts` 52% → 79%, `notionNotebooks.ts` 3% → 84%, `notionBlocks.ts` 64% → 98%,
`localExport.ts` 64% → 100%, `notebookExport.ts` 0% → 100%, `notebookIpc.ts` 41% → 85%,
`mcp/tools/notebooks.ts` 60% → 91%. O "antes" é a medição das três suítes sobre `a274f13` (#356).
Achado: A11Y-40 (campos do painel do Jira sem nome acessível), corrigido no #359.

## Telas de tarefas, calendário, projetos, cadernos e configurações (#1265)

O preload (`src/preload/index.ts`) roda em toda janela, mas ficava em 0%: o Playwright entrega o
script dele com o caminho do arquivo, sem `file://`, e `saveCoverage` só guardava URLs `file://`
de `out/renderer`. Agora guarda também `out/preload` (o caminho vira URL antes da conversão) e
`writeCoverage` converte as duas pastas. Só a medição: com os testes de antes, o preload sai de 0%
para 58% e a área de 38,2% para 40,7%.

Testes novos, com dados semeados pelo MCP e o que a tela mostra: `ui-tests/hoje.spec.ts` (ordem do
plano, carga dos blocos), `tarefas-listas.spec.ts` (contadores das abas, busca, ações em massa,
botão Hoje, carregar mais, filtro e ordem por prazo, agrupar por projeto, aba e visão depois de
reabrir), `calendario.spec.ts` (Novo bloco, A agendar, arrastar, Delete e Desfazer, Mês → Dia),
`projetos.spec.ts` (lista, Novo projeto, marcos, Kanban pelo teclado com a bloqueada recusada),
`cadernos-navegacao.spec.ts` (caderno, seção, página e subpágina, busca pelo texto das notas, página aberta
depois de reabrir) e `configuracoes.spec.ts` (jornada e início da semana em Hoje, aba Arquivos,
origens do Feed, tema escuro, busca). Acharam UI-601 e A11Y-60 (ver
[épico de correção](epico-correcao.md)).

| Área                 | Antes (preload medido) | Depois    | Linhas      |
| -------------------- | ---------------------- | --------- | ----------- |
| B Renderer e preload | 40,7%                  | **51,0%** | 4632/9079   |
| Total                | 65,21%                 | 69,41%    | 18065/26027 |

Por arquivo: `TodayPage.tsx` 0% → 100%, `CalendarPage.tsx` 1% → 68%, `CalendarGrid.tsx` 1% → 72%,
`ProjectsPage.tsx` 1% → 67%, `NotebooksPage.tsx` 35% → 69%, `TaskListView.tsx` 58% → 76%,
`preload/index.ts` 58% → 64%, `hooks/` 51% → 59%. O total soma unit e UI, sem o e2e.

As duas frentes juntas (esta e a da revisão semanal acima), medidas na mesma rodada: **B Renderer e
preload 60,6%** (5544/9148), acima da meta de 60%; total de unit + UI 73,21%.
