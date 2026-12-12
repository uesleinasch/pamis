import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { setupPamis, until, withTimeout, type Pamis } from './app'
import { createTask, rect } from './mcp-extra'

const procState = (pid: number): string => {
  try {
    const state = readFileSync(`/proc/${pid}/status`, 'utf8').match(/^State:.*$/m)?.[0]
    return `${state}, wchan ${readFileSync(`/proc/${pid}/wchan`, 'utf8')}`
  } catch {
    return 'não existe mais'
  }
}

async function crashMain(pamis: Pamis): Promise<void> {
  const pid = await pamis.app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !/#\/(float|quick-capture)/.test(w.webContents.getURL()))
        ?.webContents.getOSProcessId() ?? 0
  )
  const gone = pamis.app.evaluate(
    ({ BrowserWindow }) =>
      new Promise<void>((done) => {
        const win = BrowserWindow.getAllWindows().find(
          (w) => !/#\/(float|quick-capture)/.test(w.webContents.getURL())
        )
        if (!win) return done()
        win.webContents.once('render-process-gone', () => done())
        win.webContents.forcefullyCrashRenderer()
      })
  )
  await withTimeout(gone, 20_000, 'render-process-gone no main').catch(async (error) => {
    const mainAlive = await withTimeout(
      pamis.app.evaluate(() => true),
      2_000,
      'main'
    ).catch(() => false)
    const ps = execFileSync('ps', ['-eo', 'pid,ppid,stat,etime,wchan:24,comm'])
      .toString()
      .split('\n')
      .filter((l) => /core|apport|crash|electron|PID/i.test(l))
      .join(' ; ')
    throw new Error(
      `${error}; renderer ${pid}: ${procState(pid)}; main responde: ${mainAlive}; ps: ${ps}`
    )
  })
}

// Depois da queda o Page do Playwright fica inutilizável; a janela é conferida pelo main.
const mainShowsShell = (pamis: Pamis): Promise<boolean> =>
  pamis.app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(
      (w) => !/#\/(float|quick-capture)/.test(w.webContents.getURL())
    )
    if (!win || win.webContents.isCrashed() || win.webContents.isLoading()) return false
    return win.webContents
      .executeJavaScript(`!!document.querySelector('nav[aria-label="Navegação principal"]')`)
      .catch(() => false)
  })

const recovered = (pamis: Pamis): Promise<boolean> =>
  until('a janela recarregada', () => mainShowsShell(pamis), 5_000)

const openSession = (pamis: Pamis, taskId: number): number | undefined =>
  pamis.sql('SELECT id FROM time_entries WHERE task_id = ? AND end_time IS NULL', taskId)[0]?.id

test.describe('uma queda do renderer', () => {
  const pamis = setupPamis()

  test('E2E-APP-05 a janela recarrega, o MCP segue no ar e a sessão aberta é a mesma', async () => {
    const id = await createTask(pamis, 'Escrever relatório mensal', { status: 'proximas' })
    await pamis.mcp('timer', { action: 'start', task_id: id })
    const session = openSession(pamis, id)
    expect(session).toBeDefined()

    await crashMain(pamis)
    await recovered(pamis)

    expect(openSession(pamis, id)).toBe(session)
    const drawn = await createTask(pamis, 'Desenho depois da queda')
    await pamis.mcp('write_drawing', { task_id: drawn, elements: [rect('Depois')] })
    const { running } = await pamis.mcp('timer', { action: 'status' })
    expect(running.map((t: { id: number }) => t.id)).toContain(id)
  })
})

test.describe('quedas em série do renderer', () => {
  const pamis = setupPamis()

  test('E2E-APP-05 [APP-22] depois da quarta queda em 30 s o usuário é avisado e o MCP segue no ar', async () => {
    await pamis.app.evaluate(({ dialog }) => {
      const shown: string[] = ((globalThis as Record<string, unknown>).__dialogs = [])
      dialog.showErrorBox = (title, content) => void shown.push(`${title} ${content}`)
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const opts = args.at(-1) as { message?: string }
        shown.push(opts.message ?? '')
        return { response: 0, checkboxChecked: false }
      }) as never
    })

    const systemNotices = async (): Promise<unknown[]> =>
      (await pamis.mcp('feed', { action: 'list', origin: 'sistema' })).items
    expect(await systemNotices()).toEqual([])

    for (let i = 0; i < 3; i++) {
      await crashMain(pamis)
      await recovered(pamis)
    }
    await crashMain(pamis)

    const warned = await until(
      'um aviso de janela que não volta',
      async () => {
        const items = await systemNotices()
        const dialogs = await pamis.app.evaluate(
          () => (globalThis as Record<string, unknown>).__dialogs as string[]
        )
        return items.length > 0 || dialogs.length > 0
      },
      10_000
    ).catch(() => false)
    expect(warned).toBe(true)
    expect(await pamis.mcp('list_workflows', {})).toBeTruthy()
  })
})
