import { randomUUID } from 'node:crypto'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { z } from 'zod'
import type {
  ExportedPackage,
  ExportPreview,
  ImportPreview,
  ImportResult,
  PackageResult
} from '@shared/packageTypes'
import { packageFileName } from './packageExport'
import { PACKAGE_REF } from './packageFile'
import { importFailure } from './packageImport'
import { build, importLoaded, loadPackage, savePackage, type LoadedPackage } from './packageService'
import { parseInput } from './workflowSchemas'

const IMPORT = z
  .object({
    token: z.string().min(1).max(100),
    choices: z.record(PACKAGE_REF, z.enum(['criar', 'usar'])),
    keep_permissions: z.boolean()
  })
  .strict()

const FILTER_NAME = 'Pacote da Pamis'

let opened: (LoadedPackage & { token: string }) | null = null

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
  const { preview, bytes } = built.data
  const options: Electron.SaveDialogOptions = {
    title: 'Salvar pacote',
    defaultPath: packageFileName(preview.root.name),
    filters: [{ name: FILTER_NAME, extensions: ['pamis.json'] }]
  }
  const chosen = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)
  if (chosen.canceled || !chosen.filePath) return { ok: true, data: null }
  return savePackage(chosen.filePath, bytes, true)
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
  const loaded = await loadPackage(chosen.filePaths[0])
  if (!loaded.ok) return loaded
  const token = randomUUID()
  opened = { ...loaded.data, token }
  return { ok: true, data: { token, ...loaded.data.preview } }
}

function importOpened(input: unknown): PackageResult<ImportResult> {
  const { token, ...options } = parseInput(IMPORT, input)
  if (opened?.token !== token) return importFailure('expired')
  const result = importLoaded(opened, options)
  if (result.ok) opened = null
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
