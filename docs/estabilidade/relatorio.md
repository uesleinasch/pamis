# Relatório de estabilidade — dezembro de 2026

Épico na Pamis: #1234. Análise feita por leitura do código, em três fatias, contra as regras do
`CLAUDE.md`. Detalhe de cada achado (arquivo:linha, evidência, cenário, como testar):

- [Workflows, Times, Agentes, Skills, Feed](analise/a-workflows-times.md) — WF-xx
- [Tarefas, dados e servidor MCP](analise/b-tarefas-dados-mcp.md) — CORE-xx
- [Integrações, ciclo do app e renderer](analise/c-integracoes-ciclo-renderer.md) — APP-xx

Classificação por área e metas: [áreas críticas](areas-criticas.md).

## Resultado (2026-12-13)

- Todos os achados da análise e os que os testes acharam (WF-20, UI-1xx a UI-7xx, A11Y-01 a
  A11Y-60) foram corrigidos nos PRs #331–#360; `scripts/known-failures.json` está vazio. Lista e PR
  de cada um em [épico de correção](epico-correcao.md); decisões em [decisões](decisoes.md).
- Testes: unit 2358, e2e 216 (app real isolado), UI 235 (Playwright), todos verdes.
- Cobertura real somada (unit + e2e + ui, por AST): **79,7%**, de 31,6%; todas as áreas na meta
  (críticas ≥ 80%, altas ≥ 70%, médias ≥ 65%, baixas ≥ 60%). Tabela em [cobertura](cobertura.md).
- CI: jobs `test`, `e2e`, `ui` com cobertura e o portão `cobertura` por área.

## Números

| | Crítico | Alto | Médio | Baixo | Total |
| --- | --- | --- | --- | --- | --- |
| WF | 0 | 2 | 7 | 10 | 19 |
| CORE | 0 | 3 | 8 | 10 | 21 |
| APP | 1 | 5 | 12 | 9 | 27 |

Achados repetidos entre fatias (mesmo defeito visto por dois lados): APP-01 = CORE-01,
APP-06 = CORE-03, APP-05 ≈ CORE-02, APP-15 ≈ CORE-11, APP-17 ≈ CORE-12 ≈ WF-08. Sem repetidos,
são **62 defeitos distintos**.

Testes hoje: 193 arquivos, 2057 casos unit, todos verdes; 4 arquivos e2e (Pergunta, modo código,
sandbox). Cobertura unit: **31,6% das linhas**. `index.ts`, `database.ts`, `workflowRunner.ts`,
`workflowService.ts`, `backup.ts`, `jira.ts`, páginas e hooks do renderer estão perto de 0%: são
justamente as camadas que ligam as regras puras (bem testadas) ao app.

## O que mais ameaça o usuário

1. **Notas somem** (APP-01, crítico). Com a task aberta, o editor não recarrega em `tasks:refresh`;
   a próxima tecla regrava o documento inteiro por cima do que o MCP (agente) ou o Jira escreveu.
   Acontece no uso diário app + agente, sem aviso.
2. **Tempo errado** (CORE-02/APP-05). O timer usa relógio de parede: suspensão, app fechado ou
   restauração de backup com timer ligado viram uma sessão de horas ou dias, e com worklog ligado
   isso vai para o Jira.
3. **Comando destrutivo sem perguntar** (WF-02). O guard não reconhece `for … do rm -rf`,
   `if … then git reset --hard`, `find -exec rm -rf`, `timeout … rm -rf`, `git stash -q drop`.
   Em permissão total, roda direto.
4. **Run presa** (WF-01). Se a chamada MCP do passo cai com o processo vivo, a resposta do Feed se
   perde e a run fica em `aguardando` para sempre, segurando a vez do time.
5. **App que não abre** (APP-06/CORE-03). `initDatabase()` e os schedulers rodam sem proteção antes
   da janela: banco inválido deixa um processo sem janela nem bandeja, segurando a trava de
   instância única, sem caminho para restaurar backup.
6. **Sistemas externos** (APP-02/03/04). Notion sem fila por task cria página duplicada; um
   `validation_error` apaga o `databaseId` e desliga o auto-sync em silêncio; o envio das notas
   sobrescreve a descrição editada por um colega no Jira.

## Regras de negócio que o código não cumpre (além de bug)

- "Status muda só por `applyStatusChange`": `create_task` com `status` grava direto (CORE-04).
- "Finalizar o pai finaliza as subtarefas" e "apagar leva as subtarefas": valem só para um nível,
  mas o app aceita subtarefa de subtarefa (CORE-05); pai que depende da própria filha trava as duas
  (CORE-06).
- Recorrência: reabrir e finalizar de novo duplica a série; a próxima ocorrência perde campos
  (CORE-09, CORE-17).
- "Exclusão apaga no Notion": pela tela sim, pelo `delete_tasks` do MCP não (CORE-07).
- "Só o principal pergunta ao usuário" (modo iterativo): um passo contorna publicando pergunta pelo
  `feed` (WF-03); o token de passo lê runs e Feed de todos (WF-09).
- "Sempre permitir" grava regra mais larga que o pedido (`rm a.txt` vira `Bash(rm:*)`, WF-05).
- Limite de delegações não conta `run_workflow` de membro (WF-06).
- Arquivar não para o timer (CORE-13), contra "nada fica executando sem alguém trabalhando".

## Estratégia de teste

| Camada | Ferramenta | Cobre |
| --- | --- | --- |
| Unit | vitest (`npm run test`) | regras puras; módulos extraídos de `database.ts`/`index.ts` |
| E2E | vitest + `e2e/harness.ts` (app real isolado, Claude falso, MCP) | runner, fila, recuperação, boot/quit, backup, paridade MCP × regras |
| UI | Playwright `_electron` sobre o build em `out/` | telas de Workflows/Times/Feed e detalhe da tarefa (notas concorrentes, timer) |

Cobertura real das camadas que o unit não alcança: o main é medido no e2e (`NODE_V8_COVERAGE` +
sourcemap) e o renderer no Playwright (cobertura JS do Chromium); os três relatórios são somados
por área. As três fontes passam pelo `ast-v8-to-istanbul` (a do vitest, e `scripts/v8-coverage.mjs`
para e2e e UI), então contam as mesmas instruções por arquivo; `scripts/coverage-check.mjs` confere.
Linha de base em [cobertura.md](cobertura.md).

**Teste que expõe achado aberto.** O teste afirma o comportamento certo e tem o id do achado no
nome (ex.: `[WF-02] for … do rm -rf pede permissão`). Ele fica vermelho até a correção. Nada de
`it.fails`, `skip` ou asserção afrouxada: a única concessão é a lista `known-failures.json` da
suíte, que o script de execução usa para separar "falha esperada (achado aberto)" de "regressão".
A correção do achado tira o id da lista no mesmo PR; um teste da lista que passa também é
apontado, para a lista nunca esconder nada.

Cenários: [e2e de Workflows/Times](cenarios-e2e-workflows-times.md),
[UI de Workflows/Times](cenarios-ui-workflows-times.md),
[e2e das outras áreas críticas](cenarios-e2e-areas-criticas.md).

## Como rodar

```bash
npm run test:report        # unit + tabela de cobertura por área (saída curta)
npm run test:e2e           # app real isolado
```
