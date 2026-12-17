import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { z } from 'zod'
import {
  PACKAGE_FORMAT,
  PACKAGE_KINDS,
  PACKAGE_VERSION,
  type ExportedPackage,
  type ExportPreview,
  type PackageFile,
  type PackageResult
} from '@shared/packageTypes'
import { diskFs, discoverInstalledClaude } from './claudeDiscovery'
import { workflowDb } from './database'
import { buildPackage, packageFileName, type BuiltPackage } from './packageExport'
import { listClaudeProjectDirs } from './workflowQueries'
import { ID, parseInput } from './workflowSchemas'

const TARGET = z.object({ kind: z.enum(PACKAGE_KINDS), id: ID }).strict()

function build(target: unknown): PackageResult<BuiltPackage> {
  const db = workflowDb()
  const found = discoverInstalledClaude(listClaudeProjectDirs(db))
  return buildPackage(db, { found, fs: diskFs }, parseInput(TARGET, target))
}

function previewPackage(target: unknown): PackageResult<ExportPreview> {
  const built = build(target)
  return built.ok ? { ok: true, data: built.data.preview } : built
}

async function exportPackage(
  win: BrowserWindow | null,
  target: unknown
): Promise<PackageResult<ExportedPackage | null>> {
  const built = build(target)
  if (!built.ok) return built
  const { content, preview } = built.data
  const options: Electron.SaveDialogOptions = {
    title: 'Salvar pacote',
    defaultPath: packageFileName(preview.root.name),
    filters: [{ name: 'Pacote da Pamis', extensions: ['pamis.json'] }]
  }
  const chosen = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)
  if (chosen.canceled || !chosen.filePath) return { ok: true, data: null }

  const file: PackageFile = {
    format: PACKAGE_FORMAT,
    version: PACKAGE_VERSION,
    app_version: app.getVersion(),
    exported_at: new Date().toISOString(),
    ...content
  }
  try {
    await writeFile(chosen.filePath, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
  } catch (error) {
    console.error('[pacotes] falha ao gravar o arquivo:', error)
    const denied = ['EACCES', 'EPERM', 'EROFS'].includes(
      (error as NodeJS.ErrnoException).code ?? ''
    )
    return {
      ok: false,
      reason: 'io',
      message: `${denied ? 'Sem permissão para gravar' : 'Não foi possível gravar'} em ${dirname(chosen.filePath)}. Escolha outra pasta.`
    }
  }
  return { ok: true, data: { path: chosen.filePath } }
}

export function registerPackageIpc(): void {
  ipcMain.handle('package:preview', (_, target: unknown) => previewPackage(target))
  ipcMain.handle('package:export', (event, target: unknown) =>
    exportPackage(BrowserWindow.fromWebContents(event.sender), target)
  )
}
