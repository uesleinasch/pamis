import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis({ env: { SHELL: '/bin/sh' } })
let taskId = 0

const panel = (): Locator => pamis.page.getByRole('region', { name: 'Terminal', exact: true })
const zoom = (): Locator => panel().getByRole('group', { name: 'Tamanho da fonte' })
const bigger = (): Locator => zoom().getByRole('button', { name: 'Aumentar a fonte' })
const smaller = (): Locator => zoom().getByRole('button', { name: 'Diminuir a fonte' })
const percent = (): Locator => zoom().getByRole('button', { name: /^\d+%$/ })
const panes = (): Locator => panel().locator('.xterm-rows').filter({ visible: true })
const fontSizes = (): Promise<string[]> =>
  panes().evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize))
const rowCounts = (): Promise<number[]> =>
  panes().evaluateAll((els) => els.map((el) => el.childElementCount))

async function openTerminal(): Promise<void> {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  await pamis.page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(panes()).toHaveCount(1)
}

test.beforeAll(async () => {
  const dir = join(pamis.dir, 'projeto')
  mkdirSync(dir)
  taskId = await createTask(pamis, 'Subir o servidor', { working_dir: dir })
  await openTerminal()
})

test.beforeEach(async () => {
  if ((await percent().textContent()) !== '100%') await percent().click()
  await expect(percent()).toHaveText('100%')
})

test('aumentar muda a fonte dos dois painéis divididos e o foco segue no botão', async () => {
  await panel().getByRole('button', { name: 'Dividir: novo terminal ao lado' }).click()
  await expect(panes()).toHaveCount(2)
  await expect.poll(fontSizes).toEqual(['13px', '13px'])
  const before = await rowCounts()

  await bigger().click()
  await expect(percent()).toHaveText('110%')
  await expect.poll(fontSizes).toEqual(['14.3px', '14.3px'])
  await expect(bigger()).toBeFocused()

  for (let i = 0; i < 4; i++) await bigger().press('Enter')
  await expect(percent()).toHaveText('150%')
  await expect(bigger()).toBeFocused()
  await expect.poll(async () => (await rowCounts()).every((rows, i) => rows < before[i])).toBe(true)
})

test('clicar no número volta a 100%', async () => {
  await smaller().click()
  await expect(percent()).toHaveText('90%')
  await percent().click()
  await expect(percent()).toHaveText('100%')
  await expect.poll(async () => new Set(await fontSizes())).toEqual(new Set(['13px']))
})

test('os botões desligam em 70% e em 200%', async () => {
  for (let i = 0; i < 3; i++) await smaller().click()
  await expect(percent()).toHaveText('70%')
  await expect(smaller()).toBeDisabled()
  for (let i = 0; i < 13; i++) await bigger().click()
  await expect(percent()).toHaveText('200%')
  await expect(bigger()).toBeDisabled()
})

test('em 400px a barra não estoura', async () => {
  await pamis.setSize(400, 700)
  try {
    await bigger().click()
    const bar = panel().locator('.ct-term-bar')
    await expect.poll(() => bar.evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(400)
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    for (const button of await bar.getByRole('button').all())
      await expect(button).toBeInViewport({ ratio: 1 })
  } finally {
    await pamis.setSize(1440, 900)
  }
})

test('reabrir o app mantém o tamanho escolhido', async () => {
  await bigger().click()
  await bigger().click()
  await expect(percent()).toHaveText('120%')
  await pamis.restart()
  await openTerminal()
  await expect(percent()).toHaveText('120%')
  await expect.poll(fontSizes).toEqual(['15.6px'])
})
