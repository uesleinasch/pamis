---
paths:
  - "src/main/backup*.ts"
  - "scripts/ticktask-backup.sh"
---

## Backup e restauração

`src/main/backup.ts` (lado Electron) + `backupPlan.ts` (puro, testado), expostos em Configurações →
Backup. Um snapshot é uma pasta `AAAA-MM-DD_HHMMSS/` com `ticktask.db` (via `db.backup()`),
`notes-assets/`, `drawings/`, as configs do Notion e do MCP e um `MANIFEST.txt`. O formato é
compartilhado com `scripts/ticktask-backup.sh`, que faz backup e restauração sem o app — mudar
nomes ou rótulos do manifest exige mudar os dois. Sem `TICKTASK_DATA_DIR`, o script escolhe a
pasta pela mesma regra do app (`~/.config/ticktask` com `ticktask.db`, senão `~/.config/pamis`,
também numa restauração sem nenhuma das duas). `gcal-config.json` fica de fora de propósito: o
token é cifrado com `safeStorage` e não abre em outra máquina. `notion-config.json` entra (os ids do banco
e das páginas valem em qualquer máquina), mas a chave também é cifrada: restaurado em outra máquina, o
Notion pede a chave de novo (ver "Notion sync").

Restaurar pelo app (`backupFiles.ts`, sem electron, testado com pasta real): `backup:inspect`
confere o `integrity_check` e o sha256 de cada arquivo do `MANIFEST.txt` (`verifySnapshot`;
faltou ou mudou, recusa dizendo quais). Snapshot sem `MANIFEST.txt` volta com `verified: false` e a
tela pergunta "Este backup não tem verificação de integridade. Restaurar mesmo assim?". Com o app ainda aberto, o snapshot é copiado para
`userData/restore-staging/` e a cópia é conferida de novo (`copyToStaging`). Só então o main para
o que toca o banco (bandeja, terminais, Handy, agendadores de prazo, backup, workflows, Jira e
Feed, runner, MCP), fecha o banco e troca item a item por `rename` (`swapInSnapshot`: `-wal`/`-shm`
antes do banco, os atuais para `userData/pre-restore-*/`); falha no meio devolve tudo. Ficam só as
3 `pre-restore-*` mais recentes (`planPreRestorePrune`). O script não confere o MANIFEST.

Backup automático (opt-in, `autoBackup` em `app_prefs`): o main confere a cada hora e cria um
snapshot quando a pasta não tem nenhum de hoje. Os nomes dos automáticos ficam em
`backup-config.json` (`autoSnapshots`) e só eles são podados (guarda 14); backup manual nunca é
apagado. `createBackup` não roda duas vezes ao mesmo tempo, e `backup:restore` recusa enquanto um
backup está em andamento.
