import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const goTo = (owner: 'a task' | 'o projeto'): Locator =>
  bar().getByRole('button', { name: `Ir para ${owner}`, exact: true })
const openDir = (): Locator =>
  bar().getByRole('button', { name: 'Abrir o diretório de trabalho', exact: true })
const fontSizes = (): Promise<string[]> =>
  panes()
    .locator('.xterm-rows')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize))

async function stubOpenPath(): Promise<() => Promise<string[]>> {
  await pamis.app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { __openedPaths: opened })
    shell.openPath = (path) => {
      opened.push(path)
      return new Promise(() => undefined)
    }
  })
  return () =>
    pamis.app.evaluate(() => (globalThis as unknown as { __openedPaths: string[] }).__openedPaths)
}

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

async function expectScreen(route: string, title: string): Promise<void> {
  const { page } = pamis
  await expect(page.locator('main[data-route]')).toHaveAttribute('data-route', route)
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await expect(panel()).toBeVisible()
  await expect(panes().first()).toBeVisible()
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

test('o botão do cabeçalho leva ao dono do terminal focado: a task ou o projeto', async () => {
  await pamis.goto('/today', 'Hoje')
  await goTo('a task').click()
  await expectScreen(`/task/${taskId}`, 'Tarefa')

  const created = await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Servidores',
    fields: { working_dir: dir }
  })
  const projectId = created.created.id as number
  await pamis.goto(`/project/${projectId}`, 'Projeto')
  await pamis.page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(goTo('o projeto')).toBeVisible()
  await expect(goTo('a task')).toHaveCount(0)
  await pamis.goto('/today', 'Hoje')
  await goTo('o projeto').focus()
  await pamis.page.keyboard.press('Enter')
  await expectScreen(`/project/${projectId}`, 'Projeto')

  await items().first().click()
  await expect(goTo('o projeto')).toHaveCount(0)
  await goTo('a task').click()
  await expectScreen(`/task/${taskId}`, 'Tarefa')
})

test('em tela cheia o botão restaura o painel e, já na tela do dono, mantém a rota e a query', async () => {
  const { page } = pamis
  const fullscreen = panel().getByRole('button', { name: /^Tela cheia/ })
  const restore = panel().getByRole('button', { name: /^Restaurar/ })
  const route = `/task/${taskId}?origem=teste`
  await pamis.goto(route, 'Tarefa')
  const entries = await page.evaluate(() => history.length)
  await fullscreen.click()
  await expect(restore).toBeVisible()
  await goTo('a task').click()
  await expect(fullscreen).toBeVisible()
  await expectScreen(route, 'Tarefa')
  expect(await page.evaluate(() => history.length)).toBe(entries)

  await pamis.goto('/today', 'Hoje')
  await fullscreen.click()
  await expect(restore).toBeVisible()
  await goTo('a task').click()
  await expect(fullscreen).toBeVisible()
  await expectScreen(`/task/${taskId}`, 'Tarefa')
})

test('com diagrama não salvo, o botão pede confirmação: Ficar mantém o rascunho, Descartar leva ao dono', async () => {
  const { page } = pamis
  writeFileSync(join(dir, 'fluxo.mmd'), 'graph TD\n  A --> B\n')
  const otherId = await createTask(pamis, 'Desenhar o fluxo', { working_dir: dir })
  await pamis.goto(`/task/${otherId}`, 'Tarefa')
  await page.getByRole('tab', { name: /^Arquivos/ }).click()
  await page.getByRole('tree').getByText('fluxo.mmd', { exact: true }).click()
  await page.getByText('Código', { exact: true }).click()
  const code = page.getByRole('textbox', { name: /Código de fluxo\.mmd/ })
  const draft = 'graph TD\n  A --> C\n'
  await code.fill(draft)
  await expect(page.getByText('Não salvo')).toBeVisible()

  const dialog = page.getByRole('dialog', { name: 'Sair sem salvar o diagrama?' })
  await panel()
    .getByRole('button', { name: /^Tela cheia/ })
    .click()
  await goTo('a task').click()
  await dialog.getByRole('button', { name: 'Ficar' }).click()
  await expect(dialog).toBeHidden()
  await expectScreen(`/task/${otherId}`, 'Tarefa')
  await expect(code).toHaveValue(draft)
  await expect(page.getByText('Não salvo')).toBeVisible()

  await panel()
    .getByRole('button', { name: /^Tela cheia/ })
    .click()
  await goTo('a task').click()
  await dialog.getByRole('button', { name: 'Descartar' }).click()
  await expectScreen(`/task/${taskId}`, 'Tarefa')
  expect(readFileSync(join(dir, 'fluxo.mmd'), 'utf8')).toBe('graph TD\n  A --> B\n')
})

test('o botão da pasta abre o diretório do terminal focado e avisa quando ele foi apagado', async () => {
  const opened = await stubOpenPath()
  const gone = join(pamis.dir, 'apagada')
  mkdirSync(gone)
  const goneId = await createTask(pamis, 'Limpar a pasta', { working_dir: gone })
  await pamis.goto(`/task/${goneId}`, 'Tarefa')
  await pamis.page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(bar()).toContainText('Limpar a pasta')
  await openDir().hover()
  await expect(
    pamis.page.getByRole('tooltip', { name: `Abrir o diretório de trabalho: ${gone}`, exact: true })
  ).toBeVisible()
  await openDir().click()
  await expect.poll(opened).toEqual([gone])

  rmSync(gone, { recursive: true })
  await openDir().click()
  await expect(
    pamis.page.getByText(`O diretório não existe ou não é uma pasta: ${gone}`)
  ).toBeVisible()
  expect(await opened()).toEqual([gone])

  await items().first().click()
  await openDir().click()
  await expect.poll(opened).toEqual([gone, dir])
})

test('em 400px a barra não estoura, nem com Reiniciar', async () => {
  await pamis.setSize(400, 700)
  try {
    await bigger().click()
    await expectBarFits()
    await newGroup()
    await run('exit')
    await expect(bar().getByRole('button', { name: 'Reiniciar' })).toBeVisible()
    await expect(goTo('a task')).toBeVisible()
    await expect(openDir()).toBeVisible()
    await expectBarFits()
    await expect(bar().getByRole('button', { name: 'Reiniciar' })).toHaveText('')
    const label = bar().locator('.ct-ellipsis')
    await expect(label).toHaveAttribute(
      'title',
      /^Subir o servidor.* \(clique duas vezes para renomear\)$/
    )
    const name = await label.boundingBox()
    expect(name?.width).toBeGreaterThanOrEqual(76)
  } finally {
    await pamis.setSize(1440, 900)
  }
  await expect(bar().getByRole('button', { name: 'Reiniciar' })).toHaveText('Reiniciar')
})

test('reabrir o app mantém o tamanho escolhido', async () => {
  await press(bigger(), 2, '120%')
  await pamis.restart()
  await openTerminal()
  await expect(percent()).toHaveText('120%')
  await expect.poll(fontSizes).toEqual(['15.6px'])
})

const GLYPHS = ['\u{e0b0}', '\u{f024b}']

async function drawnFont(glyph: string): Promise<{ familyName: string; isCustomFont: boolean }[]> {
  const cdp = await pamis.page.context().newCDPSession(pamis.page)
  try {
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    await cdp.send('DOM.getDocument')
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: `[...document.querySelectorAll('.xterm-rows span')].find(
        (el) => el.checkVisibility() && el.textContent.includes(${JSON.stringify(glyph)}))`
    })
    const { nodeId } = await cdp.send('DOM.requestNode', { objectId: result.objectId! })
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    return fonts.map(({ familyName, isCustomFont }) => ({ familyName, isCustomFont }))
  } finally {
    await cdp.detach()
  }
}

const barOffset = (line: string): Promise<number> =>
  panes()
    .locator('.xterm-rows > div')
    .filter({ hasText: new RegExp(`^${line}\\|\\s*$`, 'u') })
    .evaluate((row) => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const at = walker.currentNode.textContent!.indexOf('|')
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(walker.currentNode, at)
        range.setEnd(walker.currentNode, at + 1)
        return range.getBoundingClientRect().left - row.getBoundingClientRect().left
      }
      throw new Error('a linha não tem a barra')
    })

async function expectGlyphs(): Promise<void> {
  await expect(
    panes()
      .locator('.xterm-rows > div')
      .filter({ hasText: `${GLYPHS.join('')}|` })
  ).toBeVisible()
  for (const glyph of GLYPHS)
    await expect
      .poll(() => drawnFont(glyph).catch(() => []))
      .toEqual([{ familyName: expect.stringMatching(/^Symbols Nerd Font\b/), isCustomFont: true }])
  const { cols } = await ptySize()
  const cell =
    (await panes()
      .locator('.xterm-screen')
      .evaluate((el) => el.clientWidth)) / cols
  expect(Math.abs((await barOffset('WW')) - 2 * cell)).toBeLessThan(0.5)
  expect(Math.abs((await barOffset(GLYPHS.join(''))) - 2 * cell)).toBeLessThan(0.5)
}

test('os ícones Nerd Font saem da fonte empacotada, em uma célula cada, também com zoom e ao recarregar', async () => {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  await newGroup()
  await run(String.raw`clear; printf 'WW|\n\356\202\260\363\260\211\213|\n'`)
  await expectGlyphs()
  expect(
    await pamis.page.evaluate(() =>
      [...document.fonts].filter((f) => f.family.includes('Symbols')).map((f) => f.status)
    )
  ).toEqual(['loaded'])

  await press(bigger(), 5, '150%')
  await expectGlyphs()

  await pamis.page.reload()
  await openTerminal()
  await items().last().click()
  await expect(percent()).toHaveText('150%')
  await expectGlyphs()
})
