---
paths:
  - "src/main/feed*.ts"
  - "src/main/mcp/clientLabel.ts"
  - "src/main/mcp/tools/{feed,app}.ts"
  - "src/shared/feed.ts"
  - "src/renderer/src/components/feed/**/*"
  - "src/renderer/src/pages/FeedPage.tsx"
  - "src/renderer/src/hooks/useFeed.ts"
  - "src/renderer/src/lib/feedView.ts"
---

## Feed

Tudo o que a Pamis conta ou pergunta ao usuário vira um item em `feed_items` (épico #1172; tela e
painel nas fases N do plano). Queries puras e testadas em `feedQueries.ts` (schema em
`ensureFeedSchema`, no fim de `initDatabase()`); regras compartilhadas em `shared/feed.ts`
(origens, estados, respostas válidas, 30 dias). Lado Electron em `feedService.ts`, IPC `feed:*` em
`feedIpc.ts`, evento `feed:refresh` para todas as janelas.

- **Origens** `workflow`, `time`, `prazo`, `integracao`, `mcp`, `sistema`; **tipos** `informativo`,
  `confirmar`, `texto`, `permissao`. Lido/não lido é `read_at`; pergunta tem `ask_state`
  (`aguardando`, `respondida`, `expirada`). O estado exibido (`state`) é derivado em SQL.
- **Todo aviso passa por `publishFeed`/`tellFeed`** (o `tell*` engole a falha, para quem só avisa
  de passagem): ele grava, emite `feed:refresh` e mostra a notificação do sistema se a origem
  estiver ligada em `workflowPrefs.feedSystemNotices` (padrão: todas). Não crie `new Notification`
  fora de `feedService.ts`; a única notificação sem item é a dica do ditado
  (`showSystemNotification`). Módulos que o MCP carrega sob Node puro (tools, `notebookService`)
  publicam por `publishFeed` de `mcp/effects.ts`, que é injetado no boot.
- `dedupe_key` (índice único) evita repetir: prazos levam a data do dia (o app reiniciado não
  avisa de novo) e erro de sync vale um por integração por hora (`syncErrorFeedInput`).
- **Apagar** (`feed:delete`, `deleteFeed` → `deleteFeedItems`): exclusão definitiva, sem lixeira.
  Pergunta em `aguardando` com `run_id` não apaga (responda ou cancele a execução): a guarda está
  no `DELETE`, então vale para IPC e MCP; `isFeedDeletable` (`shared/feed.ts`) é a mesma regra
  para a tela, que desliga o botão. Pergunta aguardando sem execução apaga; pergunta publicada com
  `run_id` de execução já encerrada nasce expirada (`publishFeedItem`), como as que a execução deixou.
- **Retenção:** lidos e respondidos somem 30 dias depois de lidos/respondidos (`pruneFeed`, na
  abertura e a cada 24 h); não lidos e perguntas aguardando ficam sempre.
- Vínculos (`task_id`, `workflow_id`, `run_id`, `step_id`, `team_id`, `member_id`) são
  `ON DELETE SET NULL`; `step_id` + `workflow_run_steps.claude_session_id` é o que a retomada por
  `--resume` usa. `route` é o destino do clique (padrão `/task/<id>` com tarefa).
- **MCP:** a tool `feed` (`mcp/tools/feed.ts`, `feedService` por import dinâmico) publica, lista,
  marca, espera, responde e apaga (`delete`, sempre com `confirm_token`); o token de passo não
  responde nem apaga (`stepPolicy.ts`). O `sub_origin` de
  `feed` (`publish`) e `notify` é o cliente: o servidor é stateless e não guarda o `initialize`,
  então a ponte stdio repete o `clientInfo.name` no header `X-Pamis-Client` e `mcp/clientLabel.ts`
  o traduz (`claude-code` → "Claude Code") em `ToolContext.client`. Ele vence o parâmetro
  `sub_origin`, que só vale sem a ponte (HTTP direto).
