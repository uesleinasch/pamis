---
paths:
  - "src/main/notion*.ts"
  - "src/main/{secretSeal,jsonConfigFile}.ts"
---

## Notion sync (src/main/notion.ts)

Config (API key, target page/database id, auto-sync flag) is persisted to `app.getPath('userData')/notion-config.json`, not the DB. A chave vai cifrada com `safeStorage` (`keyEncrypted: true`, `secretSeal.ts`); a config antiga em texto puro é cifrada na primeira leitura, sem perder a chave. Chave que não abre (backup de outra máquina, chaveiro trocado) lê como vazia, avisa uma vez no Feed (integração) e não é apagada por um save sem chave: o arquivo fica no backup pelos ids do banco "GTD APP" e das páginas, e o usuário só informa a chave de novo. On first sync the app provisions a "GTD APP" Notion database and maps local task fields to Notion properties (names are Portuguese: Nome, Status, etc.), translating the local status union to Notion status options. Sync progress is surfaced to the UI through the `notion:sync*` events above.

- **A chave só abre depois do `ready` do Electron**: `notion.ts` não lê a config no escopo do módulo; a primeira leitura é a do `getNotionConfig`, que tenta de novo enquanto a chave não abrir.
- **Ids da config** (`databaseId`, `notebooksRootPageId`, `lastSync`) são do main: a tela salva por `saveNotionSettings`, que ignora os ids da cópia dela; o main muda um campo por vez (`patchNotionConfig`).
- **Só 404/401 (`isNotionResourceGone`) contam como página ou banco perdido.** Qualquer outro erro (403, 429, 5xx, rede) sobe e o vínculo fica; tratá-lo como "não existe" recria a página e duplica a árvore.
- Raiz dos cadernos perdida na config é reencontrada pelo pai de um caderno já vinculado, antes da busca por título.
