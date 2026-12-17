import { randomUUID } from 'node:crypto'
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
  type ImportPreview,
  type ImportResult,
  type PackageFile,
  type PackageRef,
  type PackageResult
} from '@shared/packageTypes'
import { diskFs, discoverInstalledClaude } from './claudeDiscovery'
import { workflowDb } from './database'
import { buildPackage, packageFileName, type BuiltPackage } from './packageExport'
import { PACKAGE_REF, readPackage } from './packageFile'
import { importFailure, importPackage, previewImport } from './packageImport'
import { listClaudeProjectDirs } from './workflowQueries'
import { ID, parseInput } from './workflowSchemas'
import { refreshWorkflows } from './workflowService'

const TARGET = z.object({ kind: z.enum(PACKAGE_KINDS), id: ID }).strict()
const IMPORT = z
  .object({
    token: z.string().min(1).max(100),
    choices: z.record(PACKAGE_REF, z.enum(['criar', 'usar'])),
    keep_permissions: z.boolean()
  })
  .strict()

const FILTER_NAME = 'Pacote da Pamis'

interface OpenedPackage {
  token: string
  file: PackageFile
  matches: Map<PackageRef, number>
}

let opened: OpenedPackage | null = null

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
    filters: [{ name: FILTER_NAME, extensions: ['pamis.json'] }]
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

async function openPackage(
  win: BrowserWindow | null
): Promise<PackageResult<ImportPreview | null>> {
  const options: Electron.OpenDialogOptions = {
    title: 'Importar pacote',
    filters: [{ name: FILTER_NAME, extensions: ['pamis.json', 'json'] }],
    properties: ['openFile']
  }
  const chosen = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (chosen.canceled || !chosen.filePaths[0]) return { ok: true, data: null }
  const read = await readPackage(chosen.filePaths[0])
  if (!read.ok) return read
  const preview = previewImport(workflowDb(), read.data)
  const token = randomUUID()
  opened = {
    token,
    file: read.data,
    matches: new Map(preview.items.flatMap((i) => (i.match ? [[i.ref, i.match.id]] : [])))
  }
  return { ok: true, data: { token, ...preview } }
}

function importOpened(input: unknown): PackageResult<ImportResult> {
  const { token, ...options } = parseInput(IMPORT, input)
  if (opened?.token !== token) return importFailure('expired')
  const result = importPackage(workflowDb(), opened.file, opened.matches, options)
  if (result.ok) {
    opened = null
    refreshWorkflows()
  }
  return result
}

export function registerPackageIpc(): void {
  ipcMain.handle('package:preview', (_, target: unknown) => previewPackage(target))
  ipcMain.handle('package:export', (event, target: unknown) =>
    exportPackage(BrowserWindow.fromWebContents(event.sender), target)
  )
  ipcMain.handle('package:open', (event) =>
    openPackage(BrowserWindow.fromWebContents(event.sender))
  )
  ipcMain.handle('package:import', (_, input: unknown) => importOpened(input))
}
