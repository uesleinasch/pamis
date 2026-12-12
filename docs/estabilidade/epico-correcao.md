# Épico de correção de estabilidade (Pamis #1244)

Cada linha é uma subtarefa e um PR. O PR corrige a causa, deixa verdes os testes com os ids dele
(e2e em `e2e/`, UI em `ui-tests/`), tira esses ids de `scripts/known-failures.json` e não afrouxa
teste nenhum. Regras escolhidas pelo usuário: [decisões](decisoes.md).

| Pamis | Subtarefa | Achados |
| --- | --- | --- |
| #1245 | C1 Notas: recarregar se limpo, aviso com edição pendente, erro de salvar visível, notas ao sair chegam ao Notion | APP-01, CORE-01, APP-12, APP-13 |
| #1246 | C1 Desenho: JSON + PNG atômicos, PNG antigo, `write_drawing` com janela escondida | APP-15, CORE-15, APP-16 |
| #1247 | Perda de dados na UI: conflito em agente/skill, voltar pelo histórico | UI-301, UI-103 |
| #1248 | C2 Timer: cortar + avisar, arquivar para o timer, `total_seconds`, float | CORE-02, APP-05, CORE-13, CORE-18, APP-14 |
| #1249 | C4 Guard destrutivo e "Sempre permitir" exato | WF-02, WF-05 |
| #1250 | C4 Token de passo: própria árvore; pergunta só no modo iterativo | WF-09, WF-03 |
| #1251 | C3 Runner: run presa, perguntas paralelas, sub-run pausada | WF-01, WF-04, WF-11 |
| #1252 | C3 Runner: limite de sub-run, snapshot da run, grupo de processos, arquivos do passo | WF-06, WF-07, WF-13, WF-12 |
| #1253 | C3 Saída e agenda | WF-14, WF-15, WF-20, WF-18 |
| #1254 | C6 Boot protegido, migrações, `before-quit` | CORE-03, APP-06, CORE-16, APP-07 |
| #1255 | C5 Backup e restauração | CORE-10, CORE-12, APP-17, WF-08, CORE-08, CORE-19 |
| #1256 | C7 Status e subtarefas | CORE-04, CORE-05, CORE-06, CORE-14 |
| #1257 | C7 Gravação atômica e recorrência | CORE-11, WF-10, CORE-09, CORE-17 |
| #1258 | C7 Exclusão em cascata | CORE-07, CORE-08, APP-09, WF-16, WF-17 |
| #1259 | Notion | APP-02, APP-03 (revisar), APP-10, APP-11, APP-20 |
| #1260 | Jira | APP-04, APP-08, APP-18 |
| #1261 | Telas de Workflows e Agentes/Skills | UI-101, UI-102, UI-302 |
| #1262 | Acessibilidade | A11Y-01 a 12, A11Y-20, A11Y-30 a 33 |
| #1263 | Renderer e IPC | APP-19, APP-21, APP-22, APP-23, APP-24, APP-25, APP-26, CORE-21 |
| #1264 | Docs × código; `e2e/` e `ui-tests/` no typecheck | WF-19, APP-27, CORE-20 |
| #1265 | Cobertura: críticas 80%, demais 60–70% | — |
| #1266 | CI com e2e e UI pelo runner; `known-failures.json` vazio no fim | — |

Ordem: #1245, #1247, #1248, #1249, #1254 (dado do usuário, destrutivo, app que não abre); depois
#1251–#1253, #1255–#1258; depois integrações, telas, acessibilidade, docs e cobertura.

## Como rodar

```bash
npm run test:report                                   # unit + cobertura por área
node scripts/run-tests.mjs e2e [--coverage] [-- e2e/<arquivo>.test.ts]
node scripts/run-tests.mjs ui  [--coverage] [-- ui-tests/<arquivo>.spec.ts]
node scripts/coverage-report.mjs --files 3            # soma unit + e2e + ui
```
