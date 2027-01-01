import { app, dialog, shell } from 'electron'
import path from 'path'
import {
  chooseSnapshotFolder,
  discardRestoreStaging,
  restoreSnapshot,
  stageSnapshot
} from './backup'
import { databaseFailureText } from './bootGuard'
import { closeDatabase } from './database'
import { showSystemNotification } from './feedService'

const NOTICE_GRACE_MS = 1500

async function restoreFromBackup(): Promise<boolean> {
  const dir = await chooseSnapshotFolder(null)
  if (!dir) return false
  try {
    await restoreSnapshot(await stageSnapshot(dir))
    return true
  } catch (error) {
    await discardRestoreStaging().catch(() => undefined)
    dialog.showErrorBox(
      'Não deu para restaurar o backup',
      `${error instanceof Error ? error.message : String(error)}\n\nOs dados atuais foram mantidos.`
    )
    return false
  }
}

// Sai com código 1 (soltando a trava de instância única) ou reinicia depois de restaurar.
export async function recoverFromDatabaseFailure(
  error: unknown,
  options: { background: boolean; relaunch: () => void }
): Promise<void> {
  const dataDir = app.getPath('userData')
  const dbPath = path.join(dataDir, 'ticktask.db')
  console.error(`[boot] o banco de dados ${dbPath} não abriu:`, error)
  try {
    closeDatabase()
  } catch {
    // O arquivo inválido pode nem ter chegado a abrir.
  }
  const text = databaseFailureText(error, dbPath)

  if (options.background) {
    showSystemNotification(text.message, 'Abra a Pamis para ver o motivo e restaurar um backup.')
    setTimeout(() => app.exit(1), NOTICE_GRACE_MS)
    return
  }

  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: 'Pamis',
      message: text.message,
      detail: text.detail,
      buttons: ['Restaurar backup…', 'Abrir pasta de dados', 'Sair'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    })
    if (response === 0) {
      if (await restoreFromBackup()) return options.relaunch()
    } else if (response === 1) {
      // Sem await: no Linux a promessa do openPath nunca resolve e o diálogo não voltaria.
      shell
        .openPath(dataDir)
        .catch((openError) => console.error('[boot] openPath falhou:', openError))
    } else {
      return app.exit(1)
    }
  }
}
