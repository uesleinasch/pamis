import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()
let taskId = 0

// A barra Notas/Tempo/Detalhes/Relações só existe no arranjo estreito.
const narrowBar = (): Promise<void> =>
  expect(pamis.page.getByRole('tab', { name: 'Detalhes' })).toHaveCount(1)

test.beforeAll(async () => {
  const dir = join(pamis.dir, 'projeto')
  mkdirSync(dir)
  taskId = await createTask(pamis, 'Exportar CSV', { working_dir: dir })
})

test.beforeEach(async () => {
  await pamis.setSize(1400, 900)
  await pamis.goto('/')
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
})

test('mudar a largura da janela mantém a aba aberta', async () => {
  const tab = pamis.page.getByRole('tab', { name: /^Histórico/ })
  await tab.click()
  await expect(pamis.page.getByRole('button', { name: 'Anotar' })).toBeVisible()
  for (const width of [600, 1400]) {
    await pamis.setSize(width, 900)
    await expect.poll(() => pamis.page.evaluate(() => window.innerWidth)).toBe(width)
    if (width === 600) await narrowBar()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(pamis.page.getByRole('button', { name: 'Anotar' })).toBeVisible()
  }
})

test('mudar a largura da janela mantém a anotação que está sendo escrita', async () => {
  await pamis.page.getByRole('tab', { name: /^Histórico/ }).click()
  await pamis.page.getByRole('button', { name: 'Anotar' }).click()
  await pamis.page.locator('.ProseMirror:visible').click()
  await pamis.page.keyboard.type('Rascunho ainda não gravado')
  for (const width of [600, 1400]) {
    await pamis.setSize(width, 900)
    await expect.poll(() => pamis.page.evaluate(() => window.innerWidth)).toBe(width)
    if (width === 600) await narrowBar()
    await expect(pamis.page.getByText('Rascunho ainda não gravado')).toBeVisible()
  }
})

test('mudar a largura logo depois de digitar não perde a nota', async () => {
  await pamis.page.locator('.ProseMirror:visible').click()
  await pamis.page.keyboard.type('Nota recém digitada')
  await pamis.setSize(600, 900)
  await narrowBar()
  await expect(pamis.page.getByText('Nota recém digitada')).toBeVisible()
  await expect
    .poll(async () => (await pamis.mcp('read_notes', { task_id: taskId })).markdown)
    .toContain('Nota recém digitada')
})
