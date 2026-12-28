---
paths:
  - "src/renderer/src/components/editor/**/*"
  - "src/renderer/src/lib/drawingRender.ts"
  - "src/main/{notesAssets,notesPlainText,notesSection,notionBlocks,notionFileUpload,localExport}.ts"
  - "src/main/drawing*.ts"
  - "src/main/mcp/drawingGuide.ts"
  - "src/main/mcp/tools/{notes,drawing}.ts"
  - "src/shared/{notesMarkdown,markdownToProsemirror,drawingRender,mentions}.ts"
  - "src/renderer/index.html"
---

## Rich notes (Tiptap)

Each task carries a `notes` column holding **ProseMirror JSON** (migrated away from an earlier
Editor.js format). The editor lives in `src/renderer/src/components/editor/`: `TaskNotesEditor.tsx`
mounts Tiptap with the extension set in `extensions.ts` (starter kit, tables, highlight, images,
file handler, drag handle, mention), plus a slash menu (`slash/`), `@` mentions of other tasks
(`mention/`, backed by `notes:searchMentions`), a bubble toolbar, and `FocusOverlay` for the
task detail's focus mode. `notesFormat.ts` holds the pure bits and is unit-tested.

The JSON is converted, never stored twice: `notesMarkdown.ts` for Markdown (local export),
`notionBlocks.ts` for Notion blocks. Pasted/dropped images go through `notesAssets.ts` — bytes land
in `userData/notes-assets`, a row in `note_assets`, and the document references them by the
privileged `ticktask-asset://` scheme registered in `index.ts` (`registerSchemesAsPrivileged` at
module scope, `registerAssetProtocol()` after `app.whenReady`). Pushing the same note to Notion
re-uploads those bytes via `notionFileUpload.ts`; `@notionhq/client` is pinned to v4 because the
upload API differs across majors.

## Desenho por task (Excalidraw)

Cada task tem um desenho, na aba **Desenho** do mesmo painel das notas. O JSON do Excalidraw vive
na coluna `drawing` de `tasks`; o PNG derivado vai para `userData/drawings/<taskId>.png`, gravado
no mesmo IPC (`drawing:save`) que grava o JSON — MCP, Notion e export local leem esse PNG, então
as duas escritas não podem divergir. Toda gravação (IPC de task e de página, `write_drawing`) passa
por `saveOwnerDrawing` (`drawingAssets.ts` sobre `drawingStore.ts`, puro e testado): fila por dono,
PNG num arquivo temporário renomeado depois do JSON (que volta ao anterior se o rename falhar), PNG
apagado quando não há preview, nada gravado se o dono sumiu e `expected` para recusar se o JSON
mudou. O editor (`components/editor/TaskDrawingEditor.tsx`) é carregado com `React.lazy`: o pacote
é grande e só a aba de desenho paga por ele; recarrega/avisa escrita de fora pela mesma regra das
notas (`notesSync.ts`).

O MCP também desenha (`write_drawing`): o main não tem como gerar o PNG, então pede à janela
principal (`drawingRenderBridge.ts`, puro e testado → evento `drawing:renderRequest` →
`renderer/src/lib/drawingRender.ts`, que usa `convertToExcalidrawElements` e `exportToBlob` →
`drawing:renderResult`) e só então grava JSON e PNG juntos, com `expected` = o desenho lido antes
de gerar; se mudou no meio, relê e gera de novo (até 5 vezes). A ponte espera a janela terminar de
carregar (`waitFor`, até 10 s) antes de recusar. O guia que o cliente lê está em
`mcp/drawingGuide.ts`.

As fontes do Excalidraw são servidas pelo protocolo `ticktask-asset://` (host `excalidraw`), não
por `file://` — o renderer roda em origem opaca em produção e o Chromium recusa carregar fontes
dali. A CSP em `src/renderer/index.html` precisa listar o esquema em `font-src` e `img-src`.
