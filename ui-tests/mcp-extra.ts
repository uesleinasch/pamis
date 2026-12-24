import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { rpc } from '../e2e/mcp.mjs'
import { until, type Json, type Pamis } from './app'

interface RawResult {
  isError: boolean
  body: Json
  image: boolean
}

function endpoint(pamis: Pamis, path = '/mcp'): { url: string; auth: string } {
  const config = JSON.parse(readFileSync(join(pamis.userData, 'mcp-config.json'), 'utf8'))
  return { url: `http://127.0.0.1:${config.port}${path}`, auth: `Bearer ${config.token}` }
}

/** Chamada de tool sem jogar erro: devolve o corpo de texto e se veio imagem (read_drawing). */
export async function rawTool(
  pamis: Pamis,
  name: string,
  args: Json,
  path = '/mcp'
): Promise<RawResult> {
  const { url, auth } = endpoint(pamis, path)
  const result = await rpc(url, auth, 'tools/call', { name, arguments: args })
  const content = (result.content ?? []) as Json[]
  const text = content.find((c) => c.type === 'text')?.text ?? '{}'
  return {
    isError: result.isError === true,
    body: JSON.parse(text),
    image: content.some((c) => c.type === 'image')
  }
}

/** Repete a chamada com o confirm_token, como o cliente faz depois de mostrar o preview. */
export async function confirmed(pamis: Pamis, name: string, args: Json): Promise<Json> {
  const first = await rawTool(pamis, name, args)
  if (!first.isError) return first.body
  if (first.body.code !== 'needs_confirmation') throw new Error(JSON.stringify(first.body))
  const second = await rawTool(pamis, name, { ...args, confirm_token: first.body.confirm_token })
  if (second.isError) throw new Error(JSON.stringify(second.body))
  return second.body
}

export async function createTask(pamis: Pamis, name: string, extra: Json = {}): Promise<number> {
  const created = await pamis.mcp('create_task', { name, ...extra })
  return (created.task?.id ?? created.id) as number
}

export const rect = (text: string, x = 0, y = 0): Json => ({
  type: 'rectangle',
  x,
  y,
  width: 200,
  height: 70,
  label: { text }
})

export const drawingPng = (pamis: Pamis, taskId: number): string =>
  join(pamis.userData, 'drawings', `${taskId}.png`)

export function noteAssetFiles(pamis: Pamis): string[] {
  try {
    return readdirSync(join(pamis.userData, 'notes-assets'), { recursive: true }).map(String)
  } catch {
    return []
  }
}

/** Elementos vivos do desenho gravado no banco. */
export function drawingElements(pamis: Pamis, taskId: number): Json[] {
  const [row] = pamis.sql('SELECT drawing FROM tasks WHERE id = ?', taskId)
  if (!row?.drawing) return []
  return (JSON.parse(row.drawing).elements as Json[]).filter((e) => !e.isDeleted)
}

/** Processo principal do app (sem `--type=`) que usa esta pasta de dados, fora do Playwright. */
export function appPids(userData: string): number[] {
  const pids: number[] = []
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const environ = readFileSync(`/proc/${entry}/environ`, 'utf8').split('\0')
      if (!environ.includes(`TICKTASK_USER_DATA=${userData}`)) continue
      const cmdline = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0')
      if (cmdline.some((arg) => arg.startsWith('--type='))) continue
      if (!cmdline[0]?.includes('electron')) continue
      pids.push(Number(entry))
    } catch {
      // processo saiu no meio da leitura
    }
  }
  return pids
}

export async function killApp(userData: string): Promise<void> {
  for (const pid of appPids(userData)) process.kill(pid, 'SIGTERM')
  await until('o app relançado sair', async () => appPids(userData).length === 0)
}

/** O pedaço de `window.api` (preload real) que estes testes chamam pela janela. */
export interface PreloadApi {
  saveDrawing: (id: number, drawing: string | null, preview: Uint8Array | null) => Promise<void>
  saveNoteImage: (
    owner: { kind: 'task' | 'page'; id: number },
    bytes: Uint8Array,
    filename: string,
    mime: string
  ) => Promise<{ assetId: string; src: string }>
  updateTaskNotes: (id: number, notes: string | null) => Promise<void>
  savePageNotes: (id: number, notes: string | null) => Promise<void>
  deleteTask: (id: number) => Promise<void>
  bulkDeleteTasks: (ids: number[]) => Promise<void>
  deleteProject: (id: number) => Promise<void>
  createSubtask: (data: { name: string; parent_task_id: number }) => Promise<{ id: number }>
  addDependency: (taskId: number, dependsOnId: number) => Promise<void>
  removeDependency: (taskId: number, dependsOnId: number) => Promise<void>
  onTasksRefresh: (callback: () => void) => () => void
  updateTag: (id: number, data: { name: string }) => Promise<void>
  mergeTags: (sourceId: number, targetId: number) => Promise<number>
  deleteTag: (id: number) => Promise<void>
  updateContext: (id: number, data: { name: string }) => Promise<void>
  mergeContexts: (sourceId: number, targetId: number) => Promise<number>
  deleteContext: (id: number) => Promise<void>
  getAppPrefs: () => Promise<Json>
  setCaptureShortcut: (accelerator: string) => Promise<Json>
  mcpGetStatus: () => Promise<Json>
  mcpSetEnabled: (enabled: boolean) => Promise<Json>
  mcpRegenerateToken: () => Promise<Json>
}
