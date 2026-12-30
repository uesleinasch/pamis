import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { motionDone, setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()
const KEY = 'pamis:filesTreeWidth'
let taskId = 0
let otherId = 0

const divider = (): Locator =>
  pamis.page.getByRole('separator', { name: 'Largura da lista de arquivos' })
const shown = (selector: string): Locator =>
  pamis.page.locator(selector).filter({ visible: true }).first()
const panel = (): Locator => shown('.ct-gitpane')
const list = (): Locator => shown('.ct-gitpane-list')
const viewer = (): Locator => shown('.ct-gitpane-main')
const widthOf = async (target: Locator): Promise<number> =>
  Math.round((await target.boundingBox())?.width ?? -1)
const saved = (): Promise<string | null> =>
  pamis.page.evaluate((key) => localStorage.getItem(key), KEY)

async function openFiles(id = taskId): Promise<void> {
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await pamis.page.getByRole('tab', { name: /^Arquivos/ }).click()
  await expect(panel().getByText('README.md', { exact: true })).toBeVisible()
}

async function openWith(value: string | null): Promise<void> {
  await pamis.goto('/')
  await pamis.page.evaluate(
    ([key, v]) => (v === null ? localStorage.removeItem(key) : localStorage.setItem(key, v)),
    [KEY, value] as [string, string | null]
  )
  await openFiles()
}

async function grab(): Promise<{ x: number; y: number }> {
  const box = await divider().boundingBox()
  if (!box) throw new Error('a divisória não está na tela')
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await pamis.page.mouse.move(at.x, at.y)
  await pamis.page.mouse.down()
  return at
}

async function drag(dx: number): Promise<void> {
  const from = await grab()
  await pamis.page.mouse.move(from.x + dx, from.y, { steps: 5 })
  await pamis.page.mouse.up()
}

const DRAWING = (): string => join(pamis.dir, 'projeto', 'quadro.excalidraw')
const scene = (elements: object[]): string =>
  JSON.stringify({ type: 'excalidraw', version: 2, elements, appState: {}, files: {} })
const box = (x: number, y: number): object => ({
  id: `caixa-${x}`,
  type: 'rectangle',
  x,
  y,
  width: 200,
  height: 120,
  strokeColor: '#1e1e1e',
  backgroundColor: '#ffc9c9',
  fillStyle: 'solid'
})

test.beforeAll(async () => {
  const dir = join(pamis.dir, 'projeto')
  mkdirSync(join(dir, 'docs'), { recursive: true })
  writeFileSync(join(dir, 'README.md'), '# Projeto\n')
  writeFileSync(join(dir, 'docs', 'fluxo.mmd'), 'graph TD\n  A --> B\n')
  writeFileSync(DRAWING(), scene([box(0, 0), box(3000, 1800)]))
  writeFileSync(join(dir, 'vazio.excalidraw'), scene([]))
  writeFileSync(join(dir, 'quebrado.excalidraw'), '{ "elements": [')
  execFileSync('git', ['init', '-q', dir])
  taskId = await createTask(pamis, 'Organizar o repositório', { working_dir: dir })
  otherId = await createTask(pamis, 'Revisar o repositório', { working_dir: dir })
})

test.beforeEach(async () => {
  await pamis.setSize(1800, 900)
  await openWith(null)
})

test('arrastar a divisória muda a largura da árvore com o ponteiro e só grava ao soltar', async () => {
  const { page } = pamis
  await expect.poll(() => widthOf(list())).toBe(280)
  const total = (await widthOf(list())) + (await widthOf(viewer()))

  const from = await grab()
  await page.mouse.move(from.x + 60, from.y, { steps: 5 })
  await expect.poll(() => widthOf(list())).toBe(340)
  await page.mouse.move(from.x + 100, from.y + 40, { steps: 5 })
  await expect.poll(() => widthOf(list())).toBe(380)
  expect((await widthOf(list())) + (await widthOf(viewer()))).toBe(total)
  expect(await saved()).toBeNull()

  await page.mouse.up()
  expect(await saved()).toBe('380')
  await page.mouse.move(from.x + 300, from.y)
  await expect(divider()).toHaveAttribute('aria-valuenow', '380')
  expect(await widthOf(list())).toBe(380)
})

test('a árvore para em 200px e em 600px, e o arquivo aberto nunca fica com menos de 360px', async () => {
  await drag(-250)
  await expect.poll(() => widthOf(list())).toBe(200)
  await drag(900)
  await expect.poll(() => widthOf(list())).toBe(600)
  await expect(divider()).toHaveAttribute('aria-valuemin', '200')
  await expect(divider()).toHaveAttribute('aria-valuemax', '600')

  await pamis.setSize(1500, 900)
  await expect.poll(() => widthOf(viewer())).toBe(360)
  const max = await widthOf(list())
  expect(max).toBeLessThan(600)
  await expect(divider()).toHaveAttribute('aria-valuemax', String(max))
  await drag(200)
  expect(await widthOf(viewer())).toBe(360)
})

test('a janela que encolhe ajusta a árvore sem mudar a largura escolhida, que volta ao alargar', async () => {
  await drag(320)
  await expect.poll(() => widthOf(list())).toBe(600)

  await pamis.setSize(1500, 900)
  await expect.poll(() => widthOf(list())).toBeLessThan(600)
  expect(await saved()).toBe('600')
  await divider().focus()
  await pamis.page.keyboard.press('ArrowRight')
  await drag(80)
  expect(await saved()).toBe('600')

  await pamis.setSize(1800, 900)
  await expect.poll(() => widthOf(list())).toBe(600)
})

test('a largura vale ao trocar de aba, em outra tarefa e depois de reabrir o app', async () => {
  const { page } = pamis
  await drag(100)
  await expect.poll(() => widthOf(list())).toBe(380)

  await page.getByRole('tab', { name: 'Notas' }).click()
  await expect(list()).toBeHidden()
  await page.getByRole('tab', { name: /^Arquivos/ }).click()
  await expect.poll(() => widthOf(list())).toBe(380)
  expect(await saved()).toBe('380')

  await openFiles(otherId)
  await expect.poll(() => widthOf(list())).toBe(380)

  await pamis.restart()
  await pamis.setSize(1800, 900)
  await openFiles()
  await expect.poll(() => widthOf(list())).toBe(380)
})

test('um clique não muda a largura e o duplo clique volta a 280px', async () => {
  await divider().click()
  expect(await saved()).toBeNull()
  await drag(150)
  await expect.poll(() => widthOf(list())).toBe(430)
  await divider().dblclick()
  await expect.poll(() => widthOf(list())).toBe(280)
  expect(await saved()).toBe('280')
})

test('a divisória recebe foco pelo Tab e as setas mudam 16px por vez', async () => {
  const { page } = pamis
  await expect(divider()).toHaveAttribute('aria-orientation', 'vertical')
  for (let i = 0; i < 40; i++) {
    if (await divider().evaluate((el) => el === document.activeElement)) break
    await page.keyboard.press('Tab')
  }
  await expect(divider()).toBeFocused()
  await expect(divider()).toHaveCSS('outline-style', 'solid')

  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(divider()).toHaveAttribute('aria-valuenow', '312')
  expect(await widthOf(list())).toBe(312)
  await page.keyboard.press('ArrowLeft')
  await expect(divider()).toHaveAttribute('aria-valuenow', '296')
  expect(await saved()).toBe('296')

  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft')
  await expect(divider()).toHaveAttribute('aria-valuenow', '200')
})

test('painel com menos de 720px mostra a lista e depois o arquivo, sem divisória', async () => {
  const { page } = pamis
  await drag(100)
  await pamis.setSize(800, 900)
  await expect(divider()).toHaveCount(0)
  await expect(viewer()).toHaveCount(0)
  const pane = await widthOf(panel())
  expect(pane).toBeLessThan(720)
  expect(await widthOf(list())).toBeGreaterThan(pane - 4)

  await panel().getByText('README.md', { exact: true }).click()
  await expect(list()).toHaveCount(0)
  await page.getByRole('button', { name: 'Arquivos', exact: true }).click()
  await expect(list()).toBeVisible()

  await pamis.setSize(1800, 900)
  await expect.poll(() => widthOf(list())).toBe(380)

  await pamis.setSize(600, 900)
  await expect(page.getByRole('tab', { name: 'Notas' })).toHaveCount(2)
  await motionDone(page)
  await page.getByRole('tab', { name: 'Arquivos', exact: true }).click()
  await expect(panel().getByText('README.md', { exact: true })).toBeVisible()
  await expect(divider()).toHaveCount(0)
  expect(await widthOf(list())).toBeGreaterThan((await widthOf(panel())) - 4)
})

test('a aba Git continua com a lista em 280px', async () => {
  const { page } = pamis
  await drag(150)
  await expect.poll(() => widthOf(list())).toBe(430)
  await page.getByRole('tab', { name: /^Git/ }).click()
  await expect(panel().getByText('Commit', { exact: true })).toBeVisible()
  expect(await widthOf(list())).toBe(280)
  await expect(divider()).toHaveCount(0)
})

test('arrastar mantém o rascunho do diagrama, a seleção e as pastas abertas', async () => {
  await panel().getByText('docs', { exact: true }).click()
  await panel().getByRole('tree').getByText('fluxo.mmd', { exact: true }).click()
  await panel().getByText('Código', { exact: true }).click()
  const code = panel().getByRole('textbox', { name: /Código de fluxo\.mmd/ })
  await code.fill('graph TD\n  A --> C\n')
  await expect(panel().getByText('Não salvo')).toBeVisible()

  await drag(120)
  await expect.poll(() => widthOf(list())).toBe(400)
  await expect(code).toHaveValue('graph TD\n  A --> C\n')
  await expect(panel().getByText('Não salvo')).toBeVisible()
  await expect(
    panel().getByRole('treeitem', { selected: true }).filter({ hasText: 'fluxo.mmd' })
  ).toBeVisible()
})

test('estreitar e alargar a janela mantém o rascunho do diagrama', async () => {
  await panel().getByText('docs', { exact: true }).click()
  await panel().getByRole('tree').getByText('fluxo.mmd', { exact: true }).click()
  await panel().getByText('Código', { exact: true }).click()
  const code = panel().getByRole('textbox', { name: /Código de fluxo\.mmd/ })
  await code.fill('graph TD\n  A --> D\n')
  const details = pamis.page.getByRole('tab', { name: 'Detalhes' })

  await pamis.setSize(1400, 900)
  for (const width of [600, 1400]) {
    await pamis.setSize(width, 900)
    await expect.poll(() => pamis.page.evaluate(() => window.innerWidth)).toBe(width)
    // Só o arranjo estreito tem a barra Notas/Tempo/Detalhes/Relações.
    if (width === 600) await expect(details).toHaveCount(1)
    await expect(pamis.page.getByRole('tab', { name: /^Arquivos/ })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(code).toHaveValue('graph TD\n  A --> D\n')
    await expect(panel().getByText('Não salvo')).toBeVisible()
  }
})

test('desenho do Excalidraw abre enquadrado, com zoom e só para leitura', async () => {
  const { page } = pamis
  const before = readFileSync(DRAWING(), 'utf8')
  await panel().getByRole('tree').getByText('quadro.excalidraw', { exact: true }).click()
  const drawing = panel().getByRole('region', { name: 'Desenho de quadro.excalidraw, só leitura' })
  await expect(drawing.locator('canvas.interactive')).toBeVisible()
  const percent = drawing.getByRole('button', { name: /%$/ })
  const zoom = async (): Promise<number> => parseInt((await percent.textContent()) ?? '', 10)

  // O desenho tem 3200px de largura: só cabe no painel reduzido.
  await expect.poll(zoom).toBeLessThan(60)
  const fitted = await zoom()
  await drawing.getByRole('button', { name: 'Aproximar' }).click()
  await expect.poll(zoom).toBeGreaterThan(fitted)
  await percent.click()
  await expect.poll(zoom).toBe(fitted)

  for (const width of [1800, 600]) {
    await pamis.setSize(width, 900)
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
    await expect(percent).toBeVisible()
    await expect(
      drawing.locator('.main-menu-trigger, .App-toolbar').filter({ visible: true })
    ).toHaveCount(0)
  }

  await drawing.locator('canvas.interactive').click()
  await page.keyboard.press('Shift+?')
  await page.keyboard.press('Control+Shift+E')
  await drawing.locator('canvas.interactive').click({ button: 'right' })
  await expect(page.locator('.excalidraw .Modal, .excalidraw .context-menu')).toHaveCount(0)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await panel().getByText('Raw', { exact: true }).click()
  await expect(panel().getByRole('region', { name: /Conteúdo de quadro/ })).toContainText(
    'caixa-3000'
  )
  expect(readFileSync(DRAWING(), 'utf8')).toBe(before)
})

test('desenho mudado no disco aparece ao atualizar', async () => {
  await panel().getByRole('tree').getByText('vazio.excalidraw', { exact: true }).click()
  await expect(panel().getByText('Desenho vazio.')).toBeVisible()
  writeFileSync(join(pamis.dir, 'projeto', 'vazio.excalidraw'), scene([box(0, 0)]))
  await panel().getByRole('button', { name: 'Atualizar' }).click()
  await expect(panel().getByRole('region', { name: /^Desenho de vazio/ })).toBeVisible()
})

test('arquivo .excalidraw inválido avisa e mostra o conteúdo em Raw', async () => {
  await panel().getByRole('tree').getByText('quebrado.excalidraw', { exact: true }).click()
  await expect(panel().getByText('Não dá para mostrar este desenho.')).toBeVisible()
  await panel().getByText('Raw', { exact: true }).click()
  await expect(panel().getByRole('region', { name: /Conteúdo de quebrado/ })).toHaveText(
    '{ "elements": ['
  )
})

for (const [value, width] of [
  ['"abc"', 280],
  ['null', 280],
  ['NaN', 280],
  ['1e999', 280],
  ['-40', 200],
  ['99999', 600]
] as const) {
  test(`largura salva ${value} abre a árvore em ${width}px`, async () => {
    await openWith(value)
    await expect.poll(() => widthOf(list())).toBe(width)
    await drag(value === '99999' ? -50 : 50)
    await expect.poll(() => widthOf(list())).toBe(value === '99999' ? 550 : width + 50)
  })
}
