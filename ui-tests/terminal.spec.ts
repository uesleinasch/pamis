import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis({ env: { SHELL: '/bin/sh' } })
let taskId = 0
let dir = ''

const panel = (): Locator => pamis.page.getByRole('region', { name: 'Terminal', exact: true })
const bar = (): Locator => panel().locator('.ct-term-bar')
const zoom = (): Locator => panel().getByRole('group', { name: 'Tamanho da fonte' })
const bigger = (): Locator => zoom().getByRole('button', { name: 'Aumentar a fonte' })
const smaller = (): Locator => zoom().getByRole('button', { name: 'Diminuir a fonte' })
const percent = (): Locator =>
  zoom().getByRole('button', { name: /^Tamanho da fonte \d+%, voltar a 100%$/ })
const panes = (): Locator => panel().locator('.xterm').filter({ visible: true })
const items = (): Locator =>
  panel().getByRole('navigation', { name: 'Terminais abertos' }).locator('.ct-term-item-main')
const fontSizes = (): Promise<string[]> =>
  panes()
    .locator('.xterm-rows')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize))

async function openTerminal(): Promise<void> {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  await pamis.page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(panes()).toHaveCount(1)
}

async function newGroup(): Promise<void> {
  const before = await panel().locator('.xterm').count()
  await panel().getByRole('button', { name: 'Novo terminal para esta task' }).click()
  await expect(panel().locator('.xterm')).toHaveCount(before + 1)
  await expect(panes()).toHaveCount(1)
}

async function run(command: string, pane = 0): Promise<void> {
  await panes().nth(pane).click()
  await pamis.page.keyboard.type(command)
  await pamis.page.keyboard.press('Enter')
}

async function ptySize(pane = 0): Promise<{ rows: number; cols: number }> {
  const file = join(dir, 'tamanho')
  rmSync(file, { force: true })
  await run('stty size > tamanho', pane)
  const read = (): string => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return ''
    }
  }
  await expect.poll(read).toMatch(/^\d+ \d+\n$/)
  const [rows, cols] = read().trim().split(' ').map(Number)
  return { rows, cols }
}

async function press(button: Locator, times: number, expected: string): Promise<void> {
  await button.focus()
  for (let i = 0; i < times; i++) await pamis.page.keyboard.press('Enter')
  await expect(percent()).toHaveText(expected)
}

async function expectBarFits(): Promise<void> {
  await expect.poll(() => bar().evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(400)
  expect(await bar().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  for (const button of await bar().getByRole('button').all())
    await expect(button).toBeInViewport({ ratio: 1 })
}

test.beforeAll(async () => {
  dir = join(pamis.dir, 'projeto')
  mkdirSync(dir)
  taskId = await createTask(pamis, 'Subir o servidor', { working_dir: dir })
  await pamis.page.evaluate(() => localStorage.setItem('terminal.autoTimer', 'false'))
  await openTerminal()
})

test.beforeEach(async () => {
  await percent().click()
  await expect(percent()).toHaveText('100%')
})

test('aumentar muda a fonte e o tamanho do PTY dos dois painéis divididos, com o foco no botão', async () => {
  await panel().getByRole('button', { name: 'Dividir: novo terminal ao lado' }).click()
  await expect(panes()).toHaveCount(2)
  await expect.poll(fontSizes).toEqual(['13px', '13px'])
  const before = [await ptySize(0), await ptySize(1)]

  await bigger().click()
  await expect(percent()).toHaveText('110%')
  await expect.poll(fontSizes).toEqual(['14.3px', '14.3px'])
  await expect(bigger()).toBeFocused()

  await press(bigger(), 4, '150%')
  await expect(bigger()).toBeFocused()
  for (const [pane, size] of before.entries()) {
    const after = await ptySize(pane)
    expect(after.rows).toBeLessThan(size.rows)
    expect(after.cols).toBeLessThan(size.cols)
  }
})

test('o terminal de outro grupo, escondido durante o zoom, volta com a fonte e o tamanho certos', async () => {
  await newGroup()
  const normal = await ptySize()
  await press(bigger(), 5, '150%')
  const zoomed = await ptySize()
  expect(zoomed.rows).toBeLessThan(normal.rows)
  expect(zoomed.cols).toBeLessThan(normal.cols)
  await percent().click()
  await expect(percent()).toHaveText('100%')
  expect(await ptySize()).toEqual(normal)

  await items().first().click()
  await expect(items().first()).toHaveAttribute('aria-current', 'true')
  await press(bigger(), 5, '150%')
  await items().last().click()
  await expect(items().last()).toHaveAttribute('aria-current', 'true')
  await expect(panes()).toHaveCount(1)
  await expect.poll(fontSizes).toEqual(['19.5px'])
  expect(await ptySize()).toEqual(zoomed)
})

test('clicar no número volta a 100%', async () => {
  await smaller().click()
  await expect(percent()).toHaveText('90%')
  await percent().click()
  await expect(percent()).toHaveText('100%')
  await expect.poll(async () => new Set(await fontSizes())).toEqual(new Set(['13px']))
})

test('em 70% e em 200% o botão desliga e o foco passa para o número', async () => {
  await press(smaller(), 3, '70%')
  await expect(smaller()).toBeDisabled()
  await expect(percent()).toBeFocused()
  await press(bigger(), 13, '200%')
  await expect(bigger()).toBeDisabled()
  await expect(percent()).toBeFocused()
})

test('em 400px a barra não estoura, nem com Reiniciar', async () => {
  await pamis.setSize(400, 700)
  try {
    await bigger().click()
    await expectBarFits()
    await newGroup()
    await run('exit')
    await expect(bar().getByRole('button', { name: 'Reiniciar' })).toBeVisible()
    await expectBarFits()
  } finally {
    await pamis.setSize(1440, 900)
  }
})

test('reabrir o app mantém o tamanho escolhido', async () => {
  await press(bigger(), 2, '120%')
  await pamis.restart()
  await openTerminal()
  await expect(percent()).toHaveText('120%')
  await expect.poll(fontSizes).toEqual(['15.6px'])
})
