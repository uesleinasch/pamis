---
paths:
  - "src/main/files*.ts"
  - "src/shared/filesTypes.ts"
  - "src/renderer/src/components/files/**/*"
  - "src/renderer/src/hooks/useTaskFiles.ts"
---

## Arquivos da task

Aba Arquivos do detalhe da tarefa: explorador da pasta efetiva da task (`effectiveWorkingDir`),
ligado por `WorkflowPrefs.showFilesTab` (padrão `true`, Configurações → Arquivos). Tela em
`docs/ui/02-detalhe-da-tarefa.md`.

- `files.ts` (sem electron, testado com pasta real em `mkdtempSync`) e IPC em `filesIpc.ts`:
  `files:list`, `files:read`, `files:write`, `files:create`, `files:rename`, `files:count`,
  `files:delete` e `files:show` (`shell.showItemInFolder`). O renderer manda só o `taskId` e o
  caminho relativo; o main resolve a pasta com `resolveRepo` (`gitIpc.ts`) e valida com zod
  `.strict()`. Erro esperado volta `{ ok: false, reason }` (`shared/filesTypes.ts`).
- `resolveInside`: caminho passa por `safeRepoPath` e o `realpath` da pasta pai tem de ser igual ao
  caminho pedido, então todo symlink no meio do caminho é recusado. O alvo é lido por `lstat` e
  nunca seguido: link é folha, ler devolve o destino, excluir apaga só o link, e ler/gravar abrem
  com `O_NOFOLLOW` (`O_NONBLOCK` na leitura, para um FIFO não travar).
- Limites: 2000 itens por pasta (`truncated`), 1 MB para ler e gravar, contagem da exclusão até
  5000. Só `.git` fica oculto. Texto é UTF-8 sem NUL; o resto é binário.
- Só `.mmd` é gravável, conferido no main (`writeMermaid`); Markdown e outros textos são só
  leitura. O save manda o `mtimeMs` lido (`base`): arquivo mudado ou apagado no disco recusa
  (`changed`/`missing`); `base: null` (depois de Manter as minhas) grava ou recria.
- Exclusão é definitiva, sem lixeira (`rm` recursivo, que não segue links).
- Sem watcher: o renderer (`useTaskFiles`) relê as pastas abertas e o arquivo aberto ao abrir a
  aba, no foco, em `tasks:refresh` com a aba ativa, no Atualizar e depois de cada escrita.
- Mermaid é dependência declarada (a mesma versão que o `@excalidraw/mermaid-to-excalidraw` já
  trazia), importada sob demanda com `securityLevel: 'strict'` e `parse` antes de `render`.
- `.excalidraw` é só leitura (`FileDrawingView`, sob demanda): `parseDrawingFile` (`filesView.ts`)
  aproveita do arquivo os elementos, as imagens e a cor de fundo, nunca o resto do `appState`. A
  interface do Excalidraw some por CSS (`.ct-files-drawing`); abaixo de 730px ela troca de layout e
  perderia o zoom, por isso o controle é da Pamis. `validateEmbeddable={false}`: nada remoto carrega.
- `setWindowOpenHandler` da janela principal só repassa ao `shell.openExternal` URL `http(s)`
  (`isSafeHttpUrl`); o resto é negado sem abrir nada. O visualizador de Markdown desliga o
  `openOnClick` do Tiptap e abre só `http(s)` por `app:openExternal`.
