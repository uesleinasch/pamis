import { expect, test, type Page } from '@playwright/test'
import { setupPamis, until, type Pamis } from './app'
import { createTask } from './mcp-extra'

const isAux = /#\/(float|quick-capture)/

async function mainWindow(pamis: Pamis, action: 'close' | 'show'): Promise<void> {
  await pamis.app.evaluate(
    ({ BrowserWindow }, [act, aux]) => {
      const win = BrowserWindow.getAllWindows().find(
        (w) => !new RegExp(aux).test(w.webContents.getURL())
      )
      if (act === 'close') win?.close()
      else {
        win?.show()
        win?.focus()
      }
    },
    [action, isAux.source] as const
  )
}

const floatVisible = (pamis: Pamis): Promise<boolean> =>
  pamis.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      (w) => w.webContents.getURL().includes('#/float') && w.isVisible()
    )
  )

const floatExists = (pamis: Pamis): Promise<boolean> =>
  pamis.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('#/float'))
  )

const floatPage = (pamis: Pamis): Promise<Page> =>
  until('a janela do float', async () =>
    pamis.app.windows().find((p) => p.url().includes('#/float'))
  )

test.describe('float do timer', () => {
  const pamis = setupPamis()

  test('timer iniciado na tela: fechar a janela mostra o float com a tarefa; voltar à janela o esconde', async () => {
    const id = await createTask(pamis, 'Escrever relatório mensal', { status: 'proximas' })
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await pamis.page.getByRole('button', { name: 'Iniciar', exact: true }).click()
    await expect(pamis.page.getByRole('button', { name: 'Pausar', exact: true })).toBeVisible()

    await mainWindow(pamis, 'close')
    await until('o float visível', () => floatVisible(pamis))
    await expect((await floatPage(pamis)).getByText('Escrever relatório mensal')).toBeVisible()

    await mainWindow(pamis, 'show')
    await until('o float escondido', async () => !(await floatVisible(pamis)))
    await pamis.mcp('timer', { action: 'stop', task_id: id })
    // o main só sabe do timer parado quando a janela principal relê o banco e desfaz o float
    await until('o float desfeito com o timer parado', async () => !(await floatExists(pamis)))
  })

  test('E2E-APP-06 [APP-14] timer iniciado pelo agente com a janela na bandeja mostra o float', async () => {
    const id = await createTask(pamis, 'Deploy da sexta', { status: 'proximas' })
    await mainWindow(pamis, 'close')
    expect(await floatVisible(pamis)).toBe(false)

    await pamis.mcp('work_session', { action: 'start', task_id: id })
    try {
      await until('o float visível', () => floatVisible(pamis), 10_000)
      await expect((await floatPage(pamis)).getByText('Deploy da sexta')).toBeVisible()
      await pamis.mcp('work_session', { action: 'pause', task_id: id, summary: 'Pausa do e2e.' })
      await until('o float escondido', async () => !(await floatVisible(pamis)))
    } finally {
      await pamis.mcp('timer', { action: 'stop', task_id: id }).catch(() => undefined)
      await mainWindow(pamis, 'show')
    }
  })
})

test.describe('timer com o app fechado à força', () => {
  const pamis = setupPamis()

  test('E2E-TAR-10 [APP-05] [CORE-02] sessão aberta fecha no último sinal de vida e o Feed avisa do tempo cortado', async () => {
    const id = await createTask(pamis, 'Escrever proposta comercial', { status: 'proximas' })
    await pamis.mcp('timer', { action: 'start', task_id: id })
    const [open] = pamis.sql(
      'SELECT id, start_time FROM time_entries WHERE task_id = ? AND end_time IS NULL',
      id
    )
    expect(open).toBeTruthy()

    await pamis.stop('SIGKILL')
    const killedAt = Date.now()
    await pamis.start()

    const [entry] = pamis.sql('SELECT end_time FROM time_entries WHERE id = ?', open.id)
    expect(entry.end_time).not.toBeNull()
    expect(Date.parse(entry.end_time)).toBeLessThanOrEqual(killedAt)
    const { items } = await pamis.mcp('feed', { action: 'list' })
    expect(items.some((item: { task_id: number | null }) => item.task_id === id)).toBe(true)

    await pamis.goto(`/task/${id}`, 'Tarefa')
    await expect(pamis.page.getByRole('button', { name: 'Iniciar', exact: true })).toBeVisible()
  })
})
