import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { app } from 'electron'
import { z } from 'zod'
import {
  PACKAGE_KINDS,
  type ExportedPackage,
  type ExportPreview,
  type ImportInput,
  type ImportPreview,
  type ImportResult,
  type PackageFile,
  type PackageRef,
  type PackageResult
} from '@shared/packageTypes'
import { diskFs, discoverInstalledClaude } from './claudeDiscovery'
import { workflowDb } from './database'
import { buildPackage, packageBytes } from './packageExport'
import { readPackage } from './packageFile'
import { importPackage, previewImport } from './packageImport'
import { listClaudeProjectDirs } from './workflowQueries'
import { ID, parseInput } from './workflowSchemas'
import { refreshWorkflows } from './workflowService'

const TARGET = z.object({ kind: z.enum(PACKAGE_KINDS), id: ID }).strict()

export interface BuiltPackage {
  preview: ExportPreview
  bytes: Uint8Array
}

export interface LoadedPackage {
  file: PackageFile
  preview: Omit<ImportPreview, 'token'>
  matches: Map<PackageRef, number>
}

export function build(target: unknown): PackageResult<BuiltPackage> {
  const db = workflowDb()
  const found = discoverInstalledClaude(listClaudeProjectDirs(db))
  const built = buildPackage(db, { found, fs: diskFs }, parseInput(TARGET, target))
  if (!built.ok) return built
  const bytes = packageBytes(built.data.content, app.getVersion())
  return bytes.ok ? { ok: true, data: { preview: built.data.preview, bytes: bytes.data } } : bytes
}

/** `overwrite` só quando a pessoa escolheu o arquivo no diálogo, que já avisa da troca. */
export async function savePackage(
  path: string,
  bytes: Uint8Array,
  overwrite: boolean
): Promise<PackageResult<ExportedPackage>> {
  try {
    await writeFile(path, bytes, { flag: overwrite ? 'w' : 'wx' })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (code === 'EEXIST') {
      return { ok: false, reason: 'io', message: `O arquivo já existe: ${path}. Use outro nome.` }
    }
    console.error('[pacotes] falha ao gravar o arquivo:', error)
    const denied = ['EACCES', 'EPERM', 'EROFS'].includes(code)
    return {
      ok: false,
      reason: 'io',
      message: `${denied ? 'Sem permissão para gravar' : 'Não foi possível gravar'} em ${dirname(path)}. Escolha outra pasta.`
    }
  }
  return { ok: true, data: { path } }
}

export async function loadPackage(path: string): Promise<PackageResult<LoadedPackage>> {
  const read = await readPackage(path)
  if (!read.ok) return read
  const preview = previewImport(workflowDb(), read.data)
  const matches = new Map(
    preview.items.flatMap((i): [PackageRef, number][] => (i.match ? [[i.ref, i.match.id]] : []))
  )
  return { ok: true, data: { file: read.data, preview, matches } }
}

export function importLoaded(
  { file, matches }: Pick<LoadedPackage, 'file' | 'matches'>,
  options: Pick<ImportInput, 'choices' | 'keep_permissions'>
): PackageResult<ImportResult> {
  const result = importPackage(workflowDb(), file, matches, options)
  if (result.ok) refreshWorkflows()
  return result
}
