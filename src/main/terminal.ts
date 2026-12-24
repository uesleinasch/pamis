import { BrowserWindow, dialog, ipcMain, shell as electronShell } from 'electron'
import { accessSync, constants, statSync } from 'fs'
import type { TerminalCreateResult, TerminalOwner, TerminalTabCustomization } from '@shared/types'
import { effectiveWorkingDir } from '@shared/workingDir'
import { getProject, getTask, setTaskWorkspace, updateProject } from './database'
import { TerminalManager, resolveShell, type SpawnPty } from './terminalSessions'
import { assertTaskDirConfirmed } from './workflowService'

let manager: TerminalManager | null = null
let loadError: string | null = null

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function badDirMessage(path: string): string {
  return `O diretório não existe ou não é uma pasta: ${path}`
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function processEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
}

// node-pty é nativo: carregá-lo no boot derrubaria o app inteiro se o binário estiver com a ABI
// errada. Carregado sob demanda, a falha fica restrita ao painel do terminal.
async function getManager(getWindow: () => BrowserWindow | null): Promise<TerminalManager | null> {
  if (manager) return manager
  if (loadError) return null
  try {
    const pty = await import('node-pty')
    const send = (channel: string, ...args: unknown[]): void => {
      const window = getWindow()
      if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
    }
    manager = new TerminalManager({
      spawn: pty.spawn as unknown as SpawnPty,
      env: processEnv(),
      events: {
        data: (id, chunk, seq) => send('terminal:data', id, chunk, seq),
        exit: (id, code) => send('terminal:exit', id, code),
        removed: (id) => send('terminal:removed', id)
      }
    })
    return manager
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error)
    console.error('[terminal] node-pty não carregou:', error)
    return null
  }
}

function resolveOwner(
  owner: TerminalOwner
): { cwd: string | null; name: string; startCommand: string | null } | null {
  if (owner?.kind === 'project') {
    const project = getProject(owner.id)
    if (!project) return null
    return { cwd: project.working_dir ?? null, name: project.name, startCommand: null }
  }
  if (owner?.kind !== 'task') return null
  const task = getTask(owner.id)
  if (!task) return null
  return {
    cwd: effectiveWorkingDir(task).dir,
    name: task.name,
    startCommand: task.start_command ?? null
  }
}

export function registerTerminalIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(
    'terminal:create',
    async (
      _,
      owner: TerminalOwner,
      options: { shell?: string | null; cols?: number; rows?: number }
    ): Promise<TerminalCreateResult> => {
      const target = resolveOwner(owner)
      if (!target) {
        return {
          ok: false,
          reason: 'not-found',
          error: owner?.kind === 'project' ? 'Projeto não encontrado.' : 'Task não encontrada.'
        }
      }
      const { cwd, name, startCommand } = target
      if (!cwd) {
        return {
          ok: false,
          reason: 'no-dir',
          error:
            owner.kind === 'project'
              ? 'Defina o diretório de trabalho do projeto.'
              : 'Defina o diretório de trabalho da task ou do projeto.'
        }
      }
      if (!isDirectory(cwd)) {
        return {
          ok: false,
          reason: 'bad-dir',
          error: badDirMessage(cwd)
        }
      }
      const terminals = await getManager(getWindow)
      if (!terminals) {
        return {
          ok: false,
          reason: 'pty-unavailable',
          error: `O terminal não pôde ser carregado (${loadError}). Rode "npm run postinstall" e reinicie o app.`
        }
      }
      const { shell, fellBack } = resolveShell(
        options.shell,
        process.platform,
        process.env,
        isExecutable
      )
      try {
        const session = terminals.create({
          owner: { kind: owner.kind, id: owner.id },
          ownerName: name,
          cwd,
          shell,
          startCommand,
          cols: options.cols,
          rows: options.rows
        })
        return { ok: true, session, shellFallback: fellBack }
      } catch (error) {
        return {
          ok: false,
          reason: 'pty-unavailable',
          error: `Não foi possível abrir o shell ${shell}: ${error instanceof Error ? error.message : error}`
        }
      }
    }
  )
  ipcMain.handle('terminal:write', (_, id: string, data: string) => manager?.write(id, data))
  ipcMain.handle('terminal:resize', (_, id: string, cols: number, rows: number) =>
    manager?.resize(id, cols, rows)
  )
  ipcMain.handle('terminal:dispose', (_, id: string) => manager?.dispose(id))
  ipcMain.handle('terminal:list', () => manager?.list() ?? [])
  ipcMain.handle('terminal:customize', (_, id: string, patch: TerminalTabCustomization) =>
    manager ? manager.customize(id, patch) : null
  )
  ipcMain.handle('terminal:getBuffer', (_, id: string) => manager?.getBuffer(id) ?? null)
  ipcMain.handle('terminal:openDirectory', (_, id: string): string => {
    const session = manager?.list().find((s) => s.id === id)
    if (!session) return 'Terminal não encontrado.'
    if (!isDirectory(session.cwd)) return badDirMessage(session.cwd)
    // Sem await: no Linux a promessa do openPath nunca resolve e prenderia o IPC.
    electronShell
      .openPath(session.cwd)
      .catch((error) => console.error('[terminal] openPath falhou:', error))
    return ''
  })
  const pickDirectory = async (
    title: string,
    defaultPath: string | null
  ): Promise<string | null> => {
    const window = getWindow()
    const options: Electron.OpenDialogOptions = {
      title,
      defaultPath: defaultPath ?? undefined,
      properties: ['openDirectory']
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  }
  ipcMain.handle('terminal:pickDirectory', async (_, taskId: number) => {
    const task = getTask(taskId)
    if (!task) return null
    const dir = await pickDirectory('Diretório de trabalho da task', effectiveWorkingDir(task).dir)
    if (!dir) return null
    assertTaskDirConfirmed(taskId, { working_dir: dir }, false)
    setTaskWorkspace(taskId, { working_dir: dir })
    return dir
  })
  ipcMain.handle('terminal:pickProjectDirectory', async (_, projectId: number) => {
    const project = getProject(projectId)
    if (!project) return null
    const dir = await pickDirectory('Diretório de trabalho do projeto', project.working_dir ?? null)
    if (dir) updateProject(projectId, { working_dir: dir })
    return dir
  })
  ipcMain.handle(
    'terminal:setTaskWorkspace',
    (
      _,
      taskId: number,
      workspace: { working_dir?: string | null; start_command?: string | null },
      options?: { confirmDir?: boolean }
    ) => {
      if (workspace.working_dir !== undefined) {
        assertTaskDirConfirmed(taskId, { working_dir: workspace.working_dir }, options?.confirmDir)
      }
      setTaskWorkspace(taskId, workspace)
    }
  )
}

export function disposeTerminalsForTasks(taskIds: number[]): void {
  manager?.disposeFor('task', taskIds)
}

export function disposeTerminalsForProjects(projectIds: number[]): void {
  manager?.disposeFor('project', projectIds)
}

export function killAllTerminals(): void {
  manager?.killAll()
}
