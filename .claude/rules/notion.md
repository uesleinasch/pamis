---
paths:
  - "src/main/notion*.ts"
  - "src/main/{secretSeal,jsonConfigFile}.ts"
---

## Notion sync (src/main/notion.ts)

Config (API key, target page/database id, auto-sync flag) is persisted to `app.getPath('userData')/notion-config.json`, not the DB. A chave vai cifrada com `safeStorage` (`keyEncrypted: true`, `secretSeal.ts`); a config antiga em texto puro é cifrada na primeira leitura, sem perder a chave. Chave que não abre (backup de outra máquina, chaveiro trocado) lê como vazia, avisa uma vez no Feed (integração) e não é apagada por um save sem chave: o arquivo fica no backup pelos ids do banco "GTD APP" e das páginas, e o usuário só informa a chave de novo. On first sync the app provisions a "GTD APP" Notion database and maps local task fields to Notion properties (names are Portuguese: Nome, Status, etc.), translating the local status union to Notion status options. Sync progress is surfaced to the UI through the `notion:sync*` events above.
