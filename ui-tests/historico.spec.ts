import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()
const LONG_PATH = `src/${'a'.repeat(280)}.ts`
let taskId = 0

const card = (): Locator => pamis.page.locator('.ant-card').filter({ hasText: 'Onde parei' }).last()
const entry = (summary: string): Locator =>
  pamis.page.locator('.ant-timeline-item').filter({ hasText: summary })

async function openHistory(): Promise<void> {
  await pamis.goto(`/task/${taskId}`, 'Tarefa')
  // Enter, não clique: o clique do Playwright rola a faixa estreita e o antd a devolve no meio dele.
  await pamis.page.getByRole('tab', { name: /^Histórico/ }).press('Enter')
}

test.beforeAll(async () => {
  const dir = join(pamis.dir, 'projeto')
  mkdirSync(dir)
  taskId = await createTask(pamis, 'Exportar CSV', { working_dir: dir })
  const add = (args: object): Promise<unknown> =>
    pamis.mcp('task_history', { action: 'add', task_id: taskId, ...args })
  await add({ summary: 'Checkpoint antigo', done: 'Mapa pronto' })
  await add({ summary: 'Checkpoint curto', decisions: ['Uma por PR'], files: [{ path: 'x.ts' }] })
  await add({
    summary: 'Checkpoint corrigido',
    decisions: ['Uma por PR'],
    corrections: ['Lote vai de um em um'],
    files: [{ path: 'x.ts' }]
  })
  await add({
    summary: 'Checkpoint cheio',
    remaining: 'A tela',
    decisions: ['Só UTF-8', 'Separador é ponto e vírgula'],
    files: [
      { path: 'src/csv.ts', why: 'falta o teste' },
      { path: LONG_PATH },
      { path: 'c.ts' },
      { path: 'd.ts' },
      { path: 'e.ts' }
    ]
  })
  await openHistory()
})

test('Onde parei vem aberto, com 3 arquivos e Mostrar mais', async () => {
  await expect(card()).toContainText('Checkpoint cheio')
  await expect(card().getByRole('listitem')).toHaveText([
    'Só UTF-8',
    'Separador é ponto e vírgula',
    'src/csv.ts: falta o teste',
    LONG_PATH,
    'c.ts'
  ])
  const more = card().getByRole('button', { name: 'Mostrar mais 2' })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(card().getByRole('listitem')).toHaveCount(7)
  const less = card().getByRole('button', { name: 'Mostrar menos' })
  await expect(less).toHaveAttribute('aria-expanded', 'true')
  await less.click()
  await expect(card().getByRole('listitem')).toHaveCount(5)
})

test('na linha do tempo vem recolhido e abre pelo link', async () => {
  const full = entry('Checkpoint cheio')
  await expect(full.getByRole('listitem')).toHaveCount(0)
  const show = full.getByRole('button', { name: 'Ver 2 decisões e 5 arquivos' })
  await expect(show).toHaveAttribute('aria-expanded', 'false')
  await show.click()
  await expect(full.getByText('Só UTF-8')).toBeVisible()
  await expect(full.getByText('src/csv.ts')).toBeVisible()
  const hide = full.getByRole('button', { name: 'Ocultar 2 decisões e 5 arquivos' })
  await expect(hide).toHaveAttribute('aria-expanded', 'true')
  await hide.click()
  await expect(full.getByText('Só UTF-8')).toHaveCount(0)
  await expect(
    entry('Checkpoint curto').getByRole('button', { name: 'Ver 1 decisão e 1 arquivo' })
  ).toBeVisible()
})

test('a correção aparece como as decisões', async () => {
  const corrected = entry('Checkpoint corrigido')
  await corrected.getByRole('button', { name: 'Ver 1 decisão, 1 correção e 1 arquivo' }).click()
  await expect(corrected.getByRole('list', { name: 'Correções suas' })).toHaveText(
    'Lote vai de um em um'
  )
})

test('checkpoint sem os campos fica como antes', async () => {
  const old = entry('Checkpoint antigo')
  await expect(old).toContainText('Feito: Mapa pronto')
  await expect(old.getByRole('button')).toHaveCount(0)
  await expect(old).not.toContainText(/Decisões|Arquivos/)
})

test('caminho longo quebra a linha e não vaza do cartão nem da linha do tempo', async () => {
  for (const width of [1400, 400]) {
    await pamis.setSize(width, 900)
    await pamis.goto('/')
    await openHistory()
    const full = entry('Checkpoint cheio')
    await full.getByRole('button', { name: 'Ver 2 decisões e 5 arquivos' }).click()
    for (const box of [card(), full]) {
      const path = box.getByText(LONG_PATH)
      await expect(path).toBeVisible()
      const [inner, outer] = [await path.boundingBox(), await box.boundingBox()]
      expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width)
      expect(inner!.height).toBeGreaterThan(20)
    }
  }
})
