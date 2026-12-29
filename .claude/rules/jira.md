---
paths:
  - "src/main/jira*.ts"
  - "src/shared/externalUrl.ts"
  - "src/renderer/src/components/jira/**/*"
---

## Jira

Jira Cloud com e-mail + API token (Basic auth). Mesmo desenho do Google: `jiraApi.ts` (REST puro,
`fetch` injetado), `jiraPlan.ts` (mapeamento inicial, diff de importação e plano da descrição),
`jiraAdf.ts` (ADF ↔ ProseMirror), `jiraFields.ts` (editmeta → campos editáveis e valor do PUT) —
todos puros e testados — e `jira.ts` (lado Electron: `userData/jira-config.json`, token via
`safeStorage`, importação, transições, campos, envio da descrição e agendador).

- A importação traz as issues atribuídas ao usuário nos boards escolhidos, mais as das consultas
  JQL salvas (`jqlQueries`, para projetos sem board na API Agile), e faz upsert por
  `tasks.jira_key` (índice único). Ela escreve direto no banco, sem passar pelos handlers `task:*`.
- **Status do Jira e status da task são independentes.** O mapeamento só escolhe o status inicial
  de task nova; depois a importação atualiza só `tasks.jira_status` (e `tasks.jira_space`, o nome do
  espaço/projeto da issue). `spaceProjects` (config) leva cada espaço a um projeto local: vale para
  task nova e para task vinculada ainda sem projeto. O status no Jira muda apenas
  pelo seletor de transições (`jira:transition`), nunca ao mover a task na Pamis.
- Task importada e apagada na Pamis volta na próxima importação se a issue segue atribuída, com
  aviso no Feed (`importedKeys` na config guarda as chaves já importadas; `returnedIssueKeys`).
- A importação também grava o tipo da issue (`jira_issue_type`, e a classe em `jira_issue_kind`:
  epic/story/task/bug/subtask) e a issue pai (`jira_parent_key`/`jira_parent_summary`). A
  hierarquia do Jira **não** vira subtarefa local (`parent_task_id`): isso tiraria a issue da lista e
  a apagaria junto com o pai. O agrupamento "Pai Jira" da listagem (`lib/taskGrouping.ts`) cobre isso.
- **Worklog** (opt-in, `worklogSince` na config): `autoSyncTask` chama `scheduleJiraWorklogPush`,
  que envia cada sessão de tempo encerrada (≥ 1 min, posterior a ligar) e guarda o id em
  `time_entries.jira_worklog_id` — a coluna é o que impede envio duplo. `task:reset` captura esses
  ids **antes** de apagar as sessões e depois os apaga no Jira (`captureJiraWorklogs` →
  `deleteJiraWorklogs`). Editar ou excluir uma sessão (`timeEntry:update`/`timeEntry:delete`,
  `timeEntryQueries.ts`) atualiza ou apaga o worklog dela (`syncEditedTimeEntry`/
  `syncDeletedTimeEntry`). Exclusões de worklog passam por uma fila guardada em
  `jira-config.json` (`pendingWorklogDeletes`): um erro não para as outras, e as que falham por
  rede, 5xx, 401 ou 429 são refeitas na abertura e a cada minuto. Regras puras em `jiraWorklog.ts`.
- O painel lateral (`components/jira/JiraFieldsSheet.tsx`) lê `issue?expand=editmeta` e grava cada
  campo com PUT na issue (`jira:updateField`). Depois de transição ou edição, a task é relida do
  Jira (nome, prazo, status Jira).
- **Descrição ↔ notas**: a importação converte a descrição (ADF) em notas Tiptap; salvar as notas
  envia de volta (`scheduleJiraDescriptionPush`, com debounce, chamado por `task:updateNotes` e por
  `autoSyncTask`, então cobre o MCP). `jira_desc_hash`/`jira_notes_hash` guardam o último estado
  sincronizado dos dois lados e evitam laço. Se a descrição mudou no Jira, ela vence: o envio
  confere o hash remoto antes do PUT (`planDescriptionPush`) e, se mudou, aplica a do Jira e avisa
  no Feed com o texto local descartado. Imagens do
  Jira viram o marcador `🖼 jira-media:<id>` nas notas e voltam como o nó original no envio;
  imagens locais não vão ao Jira.
- Tasks com `jira_key` só vão ao Notion com o opt-in ligado: todo caminho que sincroniza com o
  Notion filtra com `jiraNotionFilter()`.
- `jira-config.json` fica fora do backup pelo mesmo motivo do `gcal-config.json`.

`tasks.external_url` é o link externo genérico da task (as importadas recebem o da issue). Abrir no
navegador passa por `app:openExternal`, que só aceita `http(s)` (`shared/externalUrl.ts`).
