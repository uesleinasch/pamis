---
paths:
  - "src/main/notebook*.ts"
  - "src/main/projectMemory*.ts"
  - "src/main/notionNotebook*.ts"
  - "src/main/mcp/tools/notebooks.ts"
  - "src/shared/notebookTree.ts"
  - "src/renderer/src/components/notebooks/**/*"
  - "src/renderer/src/pages/NotebooksPage.tsx"
  - "src/renderer/src/hooks/useNotebooks.ts"
---

## Cadernos

Tela `/notebooks`: Caderno → Seção → Página (até 2 níveis de subpágina), cada página com as abas
Notas e Desenho da task. Decisões em `docs/adr/0001-cadernos.md`; tela em `docs/ui/17-cadernos.md`.

- Schema e queries em `notebookQueries.ts` (puro, `SqliteLike`, testado), chamado de
  `initDatabase()` por `ensureNotebookSchema`. Regras de árvore em `src/shared/notebookTree.ts`,
  usadas pelo renderer e revalidadas no main. IPC em `notebookIpc.ts` (`notebook:*`, `section:*`,
  `page:*`); mutações de estrutura emitem `notebooks:refresh`.
- Notas, imagens e desenho têm um **dono** (`NotesOwner = { kind: 'task' | 'page', id }`), não um
  `taskId`. Os editores recebem `owner`; `components/editor/notesOwner.ts` escolhe o canal.
  `note_assets` tem `task_id` **ou** `page_id` (CHECK); o PNG de página fica em
  `drawings/pages/<id>.png`. Código novo que grava nota/imagem/desenho deve receber o dono.
- Notion: hierarquia de páginas sob a raiz "Cadernos Pamis" (`notionNotebooks.ts`; decisões puras
  em `notionNotebookPlan.ts`). A busca da raiz aceita o título novo e o antigo ("Cadernos
  TickTask"), e `ensureRoot` renomeia no lugar a raiz que ainda tem o antigo (`rootNeedsRename`);
  título escolhido pelo usuário fica. Tudo passa por uma fila única com debounce (`debouncedSerialQueue.ts`)
  em `notebookIpc.ts` — em paralelo, duas páginas criariam a mesma seção duas vezes. O SDK v4 não
  move página: pai diferente = arquivar e recriar. `replacePageBody` (em `notion.ts`) reescreve o
  corpo de task e de página e preserva blocos `child_page`.
- `notebookService.ts` concentra o que IPC e MCP compartilham: refresh, fila do Notion, exclusão
  (apaga PNGs e arquiva no Notion). Escrita nova em caderno passa por ele, não direto pela query.
- Busca em SQL sobre `notebook_pages.search_text` (texto puro derivado do JSON em
  `updatePageNotes`, via `notesPlainText.ts`). A menção `@` sugere páginas; clicar numa menção abre
  task, projeto ou `/notebooks?page=<id>` (`mention/mentionRoute.ts`).
- Menção `@` a task, projeto ou página vira citação no grafo (`citationQueries.ts`, lida na hora, sem tabela). A página
  fica num projeto quando ela, as tasks e as páginas que cita apontam para um só; com vários ou nenhum, fica fora.
- MCP em `mcp/tools/notebooks.ts`; export local em `notebookExport.ts` (+ `notebookExportPlan.ts`,
  puro), reaproveitando `copyNoteAssets`/`writeDrawingFiles` de `localExport.ts`.
- As páginas do antigo caderno "Memória dos projetos" (`notebook_pages.memory_project_id`) são páginas comuns: os fatos
  foram para `memory_facts` (ver `banco.md`), e `projectMemory.ts` só as lê na importação.
- `notion.ts` não pode chamar `app.getPath` no escopo do módulo: as tools do MCP o importam e o
  `transport.test.ts` carrega todas elas sob o Node puro.
