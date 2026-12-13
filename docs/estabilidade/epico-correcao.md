# Épico de correção de estabilidade (Pamis #1244)

Cada linha é uma subtarefa e um PR. O PR corrige a causa, deixa verdes os testes com os ids dele
(e2e em `e2e/`, UI em `ui-tests/`), tira esses ids de `scripts/known-failures.json` e não afrouxa
teste nenhum. Regras escolhidas pelo usuário: [decisões](decisoes.md).

| Pamis | Subtarefa | Achados | PR |
| --- | --- | --- | --- |
| #1245 | C1 Notas: recarregar se limpo, aviso com edição pendente, erro de salvar visível, notas ao sair chegam ao Notion | APP-01, CORE-01, APP-12, APP-13 | #334 |
| #1246 | C1 Desenho: JSON + PNG atômicos, PNG antigo, `write_drawing` com janela escondida | APP-15, CORE-15, APP-16 | #341 |
| #1247 | Perda de dados na UI: conflito em agente/skill, voltar pelo histórico | UI-301, UI-103 | #337 |
| #1248 | C2 Timer: cortar + avisar, arquivar para o timer, `total_seconds`, float | CORE-02, APP-05, CORE-13, CORE-18, APP-14 | #335 (parte em #331) |
| #1249 | C4 Guard destrutivo e "Sempre permitir" exato | WF-02, WF-05 | #333 |
| #1250 | C4 Token de passo: própria árvore; pergunta só no modo iterativo | WF-09, WF-03 | #345 |
| #1251 | C3 Runner: run presa, perguntas paralelas, sub-run pausada | WF-01, WF-04, WF-11 | #336 |
| #1252 | C3 Runner: limite de sub-run, snapshot da run, grupo de processos, arquivos do passo | WF-06, WF-07, WF-13, WF-12 | #345 |
| #1253 | C3 Saída e agenda | WF-14, WF-15, WF-20, WF-18 | aberta |
| #1254 | C6 Boot protegido, migrações, `before-quit` | CORE-03, APP-06, CORE-16, APP-07 | #338 |
| #1255 | C5 Backup e restauração | CORE-10, CORE-12, APP-17, WF-08, CORE-08, CORE-19 | #331 |
| #1256 | C7 Status e subtarefas | CORE-04, CORE-05, CORE-06, CORE-14 | #332 |
| #1257 | C7 Gravação atômica e recorrência | CORE-11, WF-10, CORE-09, CORE-17 | #342 |
| #1258 | C7 Exclusão em cascata | CORE-07, CORE-08, APP-09, WF-16, WF-17 | #343 (parte em #331 e #342) |
| #1259 | Notion | APP-02, APP-03 (revisar), APP-10, APP-11, APP-20 | #340 |
| #1260 | Jira | APP-04, APP-08, APP-18 | #339 |
| #1261 | Telas de Workflows e Agentes/Skills | UI-101, UI-102, UI-302 | aberta |
| #1262 | Acessibilidade | A11Y-01 a 12, A11Y-20, A11Y-30 a 33 | #344 (A11Y-04 e a Entrada do Rodar, de A11Y-10, aguardam decisão) |
| #1263 | Renderer e IPC | APP-19, APP-21, APP-22, APP-23, APP-24, APP-25, APP-26, CORE-21 | #347 |
| #1264 | Docs × código; `e2e/` e `ui-tests/` no typecheck | WF-19, APP-27, CORE-20 | este PR (CORE-20 em parte; ver abaixo) |
| #1265 | Cobertura: críticas 80%, demais 60–70% | — | aberta |
| #1266 | CI com e2e e UI pelo runner; `known-failures.json` vazio no fim | — | #346 (parte) |

Ordem: #1245, #1247, #1248, #1249, #1254 (dado do usuário, destrutivo, app que não abre); depois
#1251–#1253, #1255–#1258; depois integrações, telas, acessibilidade, docs e cobertura.

## Achados novos

Achados que os testes e2e e de UI acharam depois da análise (`analise/`). Descrição completa em
[cenários de UI](cenarios-ui-workflows-times.md) ("Achados novos desta rodada") e
[cenários e2e](cenarios-e2e-workflows-times.md).

| Achado | O que é | Subtarefa | PR |
| --- | --- | --- | --- |
| WF-20 | Execução aguardando pula a vez da agenda e o aviso se repete a cada abertura: `pauseNotified` vive só na memória (E2E-WF-35) | #1253 | aberta |
| UI-101 | Rodar pela central e pelo editor não abre `/workflows/runs/:id` | #1261 | aberta |
| UI-102 | Falha em `workflowRun:list` derruba a central de Workflows inteira | #1261 | aberta |
| UI-103 | Voltar pelo histórico com o aviso de conflito aberto sai do editor sem perguntar | #1247 | #337 |
| UI-301 | "Carregar a versão nova" no agente/skill gravava a edição pendente por cima da versão de fora | #1247 | #337 |
| UI-302 | Falha em `skill:list` derruba a tela Agentes e Skills inteira | #1261 | aberta |
| A11Y-09 | Item atual da sidebar sem `aria-current` | #1262 | #344 |
| A11Y-10 | Campos com o placeholder como nome (Entrada do Rodar, painel do nó, Opções) | #1262 | #344, menos a Entrada do Rodar (aguarda decisão) |
| A11Y-11, A11Y-20 | Opções com rótulo JSX lidas pelo valor (filtro Time, estado das Execuções, Origem e Status do Feed) | #1262 | #344 |
| A11Y-12, A11Y-31 | Nó do canvas e do organograma sem nome acessível | #1262 | #344 |
| A11Y-30 | Editor Tiptap sem papel de caixa de texto nem nome | #1262 | #344 |
| A11Y-32 | Campos do time sem rótulo | #1262 | #344 |
| A11Y-33 | Tarefa da Fila e workflow da Entrada sem `href`, fora do Tab | #1262 | #344 |
| UI-401 | Modo foco: com o cursor nas notas, Esc não saía (o ProseMirror faz `preventDefault` em todo Esc e o `FocusOverlay` o tomava como consumido); o menu `@`/`/` aberto agora é lido na captura | #1265 | #356 |
| UI-402 | Ao sair do modo foco o teclado não voltava ao botão Modo foco: o `FocusOverlay` guardava o `body` (o botão já tinha saído da tela) como quem abriu | #1265 | #356 |
| UI-701 | Revisão semanal: concluir com um passo só pulado (10/10) pedia confirmação "Concluir com 1 passo sem marcar?" e dizia que ele ficaria registrado como pulado; a confirmação passou a contar só os pendentes, como no protótipo (o aviso continua listando pulados e pendentes) | #1265 | #358 |
| Relógio do modo código | O sandbox do modo código media a fatia de CPU com `Date.now()` (relógio de parede): sob carga, script legítimo era cortado como "CPU esgotada". Agora mede com `process.threadCpuUsage()` no worker e `worker.cpuUsage()` no main | #1266 | #346 |
| E2E-APP-07 | O teste esperava o aviso "prazo hoje" a qualquer hora, mas ele só sai a partir das 9h (`DAY_NOTICE_HOUR`); no CI (UTC) falhava entre 21h e 6h de Brasília. O teste passou a seguir a regra | #1265 | #354 |
| Aviso do timer flutuante | O aviso de janela que caiu e não voltou dizia "O timer flutuante parou e não foi recarregada". Agora é "A janela do timer flutuante…" (`rendererGuard.test.ts`) | #1265 | este PR |
| A11Y-40 | Campos do painel Campos do Jira (texto, número, data, seleção, etiquetas, usuário) sem nome acessível: o rótulo ao lado não é ligado ao controle. Agora cada editor leva o nome do campo (`ui-tests/jira.spec.ts`) | #1265 | #359 |
| UI-601 | Projeto, tag ou contexto criado com a lista de tarefas aberta (pelo MCP, por outra janela) não aparecia nos filtros nem no "Mover para projeto" até sair da tela: `TaskListView` só lia as opções ao montar. Agora relê a cada `tasks:refresh` | #1265 | este PR |
| A11Y-60 | Campos sem nome acessível nos modais Novo projeto (Nome, Resultado desejado, Descrição, Área de foco, Meta) e Novo caderno/Nova seção (Nome): o `Form.Item` sem `name` não liga o rótulo ao campo. Agora com `htmlFor` + `id`, como o Novo time | #1265 | este PR |
| WF-14 (de novo) | Fechar o app logo depois de abrir ainda chegava ao banco fechado (`task:listRunning` depois do `db.close`): um pedido de IPC que a janela mandou antes de sair fica na fila do processo e é atendido no fim do `app.exit`, depois do `about:blank`. Agora o encerramento fecha o IPC (`ipcGate.ts`: todo `ipcMain.handle` recusa com "A Pamis está fechando.") antes de fechar o banco | #1266 | este PR |
| UI-602 | Kanban pelo teclado: a seta logo depois de pegar o card às vezes não mudava de coluna; o quadro rolava 40 px e o card ficava. O `KeyboardSensor` do dnd-kit só passa a ouvir o teclado num `setTimeout`, e o Chromium atende tecla antes de timer: sob carga, a seta chegava antes e ia para a rolagem do navegador (reproduzido com o registro dos eventos). Agora `ImmediateKeyboardSensor` (`lib/keyboardSensor.ts`) ouve desde a pega, no Kanban e na ordem das colunas (`SortableGroups`) | #1266 | este PR |
| UI-603 | Menção `@` nas notas: depois de ↑, o ↓↓ às vezes terminava no item errado. O mouse do teste fica parado no centro do editor, embaixo da lista; quando ela aparece ou rola, o Chromium manda `mouseover` ao ponteiro parado (sob carga, depois das setas) e o `onMouseEnter` da linha trocava a seleção. Agora a lista da menção e o menu `/` só seguem o mouse quando ele se move (`onMouseMove` com deslocamento) | #1266 | este PR |
| UI-604 | Notas: clicar no texto e logo apertar Home/Shift+End às vezes não selecionava nada (a barra flutuante não aparecia). O ProseMirror reescreve no DOM, num timer, a seleção do clique e do foco; sob carga o timer rodava depois das teclas e desfazia a seleção. Agora o editor lê a seleção no `keyup`, antes do timer (`TaskNotesEditor`) | #1266 | este PR |
| UI-605 | Menção `@`: a seta logo depois de a lista aparecer às vezes saía da menção e a lista sumia. O popup desenhava a lista de forma assíncrona (`root.render`) e registrava o handler das teclas num efeito depois da pintura; a seta, que chega pelo ProseMirror fora do React, achava o handler da busca anterior (a lista vazia do "buscando") e ia para o editor. Agora o popup desenha com `flushSync` (`suggestionPopup.ts`), e a tela e o handler mudam juntos | #1266 | este PR |

**CORE-20 (paridade IPC × MCP), o que ainda falta no código.** `task:scheduleForDate` já chama
`autoSyncTask`. Seguem sem o efeito que o MCP tem: `project:delete` (não ressincroniza as tasks que
perderam o projeto nem emite `tasks:refresh`), `task:delete`/`task:bulkDelete` (sem `tasks:refresh`
nem `timer:stopped`), `subtask:create` (sem `tasks:refresh` nem histórico no pai) e
`dependency:add`/`dependency:remove` (sem sync nem `tasks:refresh`). O achado diz que o código está
errado, então a documentação não foi mudada; o id saiu de `known-failures.json` porque nenhum teste
o carrega.

## Como rodar

```bash
npm run test:report                                   # unit + cobertura por área
node scripts/run-tests.mjs e2e [--coverage] [-- e2e/<arquivo>.test.ts]
node scripts/run-tests.mjs ui  [--coverage] [-- ui-tests/<arquivo>.spec.ts]
node scripts/coverage-report.mjs --files 3            # soma unit + e2e + ui
node scripts/coverage-check.mjs                       # as três fontes contam igual
```
