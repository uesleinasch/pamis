---
paths:
  - "electron-builder.yml"
  - "package.json"
  - "scripts/ticktask-backup.sh"
  - "src/main/{brandGuard,packaging}.test.ts"
  - "src/main/{devUserData,index,mcpRegistration,gnomeKeybinding,tray,autostart}.ts"
  - "src/renderer/src/components/shell/{BrandNoticeModal,PamisLogo}.tsx"
---

## Marca: Pamis

O app se chama **Pamis** (Personal Action & Mind Inbox System), no feminino: "a Pamis". Antes foi
CrafyTask e, antes disso, TickTask.

- **Texto visível é sempre Pamis**: título das janelas, sidebar, bandeja, autostart, notificações,
  atalhos do GNOME, Configurações, mensagens e docs. O usuário nunca vê "CrafyTask" nem "TickTask".
  A exceção é o aviso de migração "CrafyTask agora é Pamis" (`components/shell/BrandNoticeModal.tsx`,
  aberto uma vez e de novo por Configurações → Sobre); docs podem citar o nome antigo só para
  explicar a migração.
- **Servidor MCP `pamis`**: nome no `McpServer`, no comando de registro (ponte stdio,
  `claude mcp add pamis … mcp-bridge.js`), no `server_info` e no `--mcp-config` dos passos de
  workflow. Os nomes `crafytask`/`ticktask` só aparecem na migração do registro
  (`mcpRegistration.ts`, Configurações → Servidor MCP) e na tradução das tools salvas nos agentes
  (`currentMcpTool` em `claudeArgs.ts`).
- **Pacote `pamis`**: `deb.packageName`, com `Replaces`/`Conflicts`/`Provides: ticktask` em
  `deb.fpm` (instalar o `pamis` remove o `ticktask`); arquivos `pamis-<versão>.*`; desktop entry
  `Name=Pamis` (`desktop.entry.Name`; o `Comment` vem de `linux.description`, que vence o
  `desktop.entry.Comment`, e é dela que o GNOME tira o remetente das notificações). O perfil AppArmor é
  `/etc/apparmor.d/pamis`: o `ticktask` substituído fica em estado `rc`, e o `postrm` dele apaga
  `/etc/apparmor.d/ticktask` num purge.
- **Logo**: só texto (`PamisLogo`, "P" com a sidebar recolhida), na fonte **Denk One**
  (`@fontsource/denk-one`, empacotada — o app é offline e a CSP não deixa buscar fonte remota),
  classe `font-brand` em `main.css` e cor `PALETTE[mode].brand` (`theme/tokens.ts`).
- **Integrações**: a agenda do Google e a raiz dos cadernos no Notion foram renomeadas no lugar para
  "Pamis" e "Cadernos Pamis" (mesmo id; ver "Google Calendar sync" e "Cadernos"). Eventos novos
  levam `Pamis #id`.
- **Guardas**: `src/main/brandGuard.test.ts` varre `src/renderer`, `src/main`, `src/preload`,
  `src/mcp-bridge` e `src/shared` e falha se "CrafyTask" ou "TickTask" aparecer fora da lista
  `ALLOWED` (o aviso de migração, `app.setName('TickTask App')`, o `User-Agent` do download do Handy,
  `LEGACY_CALENDAR_NAME` e `LEGACY_NOTEBOOKS_ROOT_TITLE`, que servem para achar o recurso antigo).
  `src/main/packaging.test.ts` guarda o `name: ticktask`, o pacote `pamis`, o perfil AppArmor e os
  nomes dos arquivos.
- **Recurso novo nasce Pamis**: texto, nome de arquivo, chave de preferência e identificador novos
  usam Pamis sempre que isso não quebra dados ou instalações existentes (ex.: a chave
  `pamis:brandNoticeSeen`). Não renomeie os identificadores antigos abaixo.

Ficam por compatibilidade com instalações e dados existentes, **não renomeie**:

- `name: ticktask` no package.json: define o executável `ticktask`, o `ticktask.desktop` e a pasta
  `~/.config/ticktask`, que o Electron cria (vazia) em todo boot. Não ponha `productName` no
  package.json. A pasta de dados não vem mais do `name`: `resolveUserDataOverride`
  (`devUserData.ts`, aplicado no topo de `index.ts`, antes da trava de instância única) a escolhe
  em todo boot. No app empacotado sem `TICKTASK_USER_DATA`, é `~/.config/ticktask` se ela tiver o
  `ticktask.db` (quem atualizou do CrafyTask/TickTask; nada é movido), senão `~/.config/pamis`.
  Por causa da pasta vazia que o Electron cria, a regra olha o banco, não a pasta.
- `productName: "TickTask App"` no `electron-builder.yml`: `/opt/TickTask App`, caminho a que o
  perfil AppArmor se prende e que fica gravado no autostart, nos atalhos do GNOME e no registro do MCP.
- `app.setName('TickTask App')` e `appId`/`AppUserModelId` `com.ticktask.app`.
- `ticktask.db`, `ticktask-dev`, `TICKTASK_USER_DATA` e o esquema `ticktask-asset://`.
- As chaves com prefixo `ticktask` do `localStorage` (`ticktask:*` e `ticktask.notebooks.*`: tema,
  densidade, visão das listas, último caderno…).
- `scripts/ticktask-backup.sh`, as variáveis `TICKTASK_DATA_DIR`/`TICKTASK_BACKUP_ROOT` dele e os
  rótulos do `MANIFEST.txt` do backup.
- Os caminhos `crafytask-capture`/`crafytask-dictation` dos atalhos do GNOME (`gnomeKeybinding.ts`).
- Os ids determinísticos `tick…` dos eventos do Google e o banco "GTD APP" do Notion.
- Identificadores de código em geral, e o nome da skill `design-crafytask`.
