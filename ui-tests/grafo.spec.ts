import { expect, test, type Locator } from '@playwright/test'
import { choose, setupPamis, type Json } from './app'
import { seedTask } from './seeds'

const pamis = setupPamis()
const FACT = 'Publicar só depois do merge'
const FILE = 'src/main/publicar.ts'
const PAGE = 'Como publicar uma versão'
let project = 0
let epic = 0
let child = 0
let far = 0
let fact = 0

const call = (method: string, ...args: unknown[]): Promise<Json> =>
  pamis.page.evaluate(
    ([name, params]) => (window as unknown as { api: Json }).api[name as string](...(params as [])),
    [method, args] as const
  )
const button = (name: string | RegExp): Locator =>
  pamis.page.getByRole('button', { name, exact: typeof name === 'string' })
const canvas = (): Locator => pamis.page.getByRole('group', { name: /^Grafo\./ })
const node = (name: string): Locator =>
  canvas().getByRole('button', {
    name: new RegExp(`^(Tarefa #\\d+|Fato|Página|Projeto|Arquivo) ${name}`)
  })
const panel = (): Locator => pamis.page.getByRole('complementary', { name: 'Nó escolhido' })
const segment = (group: string, name: string): Locator =>
  pamis.page.getByRole('radiogroup', { name: group }).locator('label', { hasText: name })
const viewport = (): Promise<string> =>
  canvas()
    .locator('.react-flow__viewport')
    .evaluate((el) => (el as HTMLElement).style.transform)
const place = (target: Locator): Promise<string> =>
  target.evaluate((el) => (el.closest('.react-flow__node') as HTMLElement).style.transform)
const openTasks = async (title = 'Grafo'): Promise<void> => {
  await pamis.goto('/')
  await pamis.goto('/graph', title)
  await segment('Nível', 'Tarefas').click()
  await expect(node('Épico da versão')).toBeVisible()
}
const mention = (entityType: string, id: number, label: string): string =>
  JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'mention', attrs: { entityType, id, label } }] }
    ]
  })

test.beforeAll(async () => {
  project = (await call('createProject', { name: 'Pamis E2E' })).id
  await call('createProject', { name: 'Site E2E' })
  epic = await seedTask(pamis, 'Épico da versão', { project: 'Pamis E2E' })
  child = await seedTask(pamis, 'Escrever as notas', { project: 'Pamis E2E' })
  far = await seedTask(pamis, 'Traduzir o site', { project: 'Site E2E' })
  const done = await seedTask(pamis, 'Preparar o ambiente', { project: 'Pamis E2E' })
  await seedTask(pamis, 'Tarefa solta', { project: 'Pamis E2E' })
  pamis.sql('UPDATE tasks SET parent_task_id = ? WHERE id = ?', epic, child)
  pamis.sql("UPDATE tasks SET status = 'finalizada', parent_task_id = ? WHERE id = ?", epic, done)
  pamis.sql('INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)', far, child)
  pamis.sql(
    "INSERT INTO task_history (task_id, kind, origin, summary, files) VALUES (?, 'checkpoint', 'mcp', 'fiz', ?)",
    child,
    JSON.stringify([{ path: FILE }])
  )
  pamis.sql(
    `INSERT INTO memory_facts (text, kind, source, scope, project_id, task_id, files)
     VALUES (?, 'regra', 'usuario', 'projeto', ?, ?, ?)`,
    FACT,
    project,
    epic,
    JSON.stringify([{ path: FILE }])
  )
  fact = pamis.sql('SELECT id FROM memory_facts')[0].id as number
  pamis.sql("INSERT INTO notebooks (id, name) VALUES (900, 'Guias')")
  pamis.sql("INSERT INTO notebook_sections (id, notebook_id, name) VALUES (900, 900, 'Uso')")
  pamis.sql(
    'INSERT INTO notebook_pages (id, section_id, title, notes) VALUES (900, 900, ?, ?)',
    PAGE,
    mention('task', epic, 'Épico da versão')
  )
})

// A tela lembra filtros e nó enquanto a janela vive: cada teste começa numa janela recarregada.
test.beforeEach(async () => {
  await pamis.goto('/')
  await pamis.page.reload()
})

test('UI-GRF-01 projetos: soma as ligações e abre as tarefas de um ou dos dois', async () => {
  await pamis.goto('/graph', 'Grafo')
  await expect(node('Pamis E2E')).toHaveAccessibleName(/3 tarefas abertas, 1 ligação$/)
  await node('Pamis E2E').click()
  await expect(panel()).toContainText('3 tarefas abertas, 1 fato')
  await expect(panel()).toContainText('Projetos ligados')
  await panel().getByRole('button', { name: 'Ver os dois juntos: Pamis E2E e Site E2E' }).click()
  await expect(node('Traduzir o site')).toBeVisible()
  await expect(node('Escrever as notas')).toBeVisible()

  await segment('Nível', 'Projetos').click()
  await node('Site E2E').dblclick()
  await expect(node('Traduzir o site')).toBeVisible()
  await expect(node('Escrever as notas')).toHaveCount(0)
})

test('UI-GRF-02 filtros: finalizadas, tipos de nó e de ligação, com a legenda junto', async () => {
  await openTasks()
  const legend = pamis.page.getByRole('group', { name: 'Legenda' })
  await expect(legend).toContainText('Dependência')
  await expect(legend).not.toContainText('Mesma branch ou PR')
  await expect(node('Preparar o ambiente')).toHaveCount(0)

  await button('Mostrar').click()
  await pamis.page.getByRole('switch', { name: 'Só tarefas abertas' }).click()
  await expect(node('Preparar o ambiente')).toBeVisible()
  await pamis.page.getByRole('checkbox', { name: 'Fatos' }).click()
  await expect(node(FACT)).toHaveCount(0)
  await pamis.page.getByRole('checkbox', { name: 'Dependência' }).click()
  await expect(legend).not.toContainText('Dependência')
})

test('UI-GRF-18 painel diz quantas finalizadas estão escondidas e as mostra', async () => {
  await openTasks()
  await node('Escrever as notas').click()
  await expect(button('Mostrar finalizadas')).toHaveCount(0)
  await node('Épico da versão').click()
  await expect(panel()).toContainText('1 tarefa finalizada escondida')
  await panel().getByRole('button', { name: 'Mostrar finalizadas' }).press('Enter')
  await expect(panel()).toBeFocused()
  await expect(node('Preparar o ambiente')).toBeVisible()
  await expect(node('Épico da versão')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel().getByRole('button', { name: /Preparar o ambiente/ })).toBeVisible()
  await expect(panel()).not.toContainText('escondida')
})

test('UI-GRF-03 nó escolhido: relações, só o que está perto e caminho', async () => {
  await openTasks()
  await node('Escrever as notas').click()
  await expect(node('Escrever as notas')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel().getByRole('heading', { name: 'Subtarefa de' })).toBeVisible()
  await expect(panel().getByRole('heading', { name: 'Libera' })).toBeVisible()

  await panel().getByRole('button', { name: 'Ver só o que está perto' }).click()
  await expect(node('Tarefa solta')).toHaveCount(0)
  await expect(node(PAGE)).toHaveCount(0)
  await panel().getByText('2 passos', { exact: true }).click()
  await expect(node(PAGE)).toBeVisible()
  await panel().getByRole('button', { name: 'Mostrar tudo' }).click()
  await expect(node('Tarefa solta')).toBeVisible()

  await choose(pamis.page, panel().getByRole('combobox', { name: 'Caminho até' }), PAGE)
  const steps = panel().getByRole('list', { name: 'Caminho' }).getByRole('listitem')
  await expect(steps).toHaveCount(3)
  await expect(steps.nth(2)).toContainText('Citada por')

  await panel().getByRole('button', { name: 'Fechar' }).click()
  await expect(panel()).toBeHidden()
  await node(PAGE).click()
  await expect(panel()).toContainText('Guias · Uso')
  await panel().getByRole('button', { name: 'Abrir página' }).click()
  await expect(pamis.page).toHaveURL(/#\/notebooks\?page=900$/)
})

test('UI-GRF-04 mover: arrastar não escolhe o nó, teclado muda a vista e o recarregar não', async () => {
  await openTasks()
  const task = node('Épico da versão')
  const before = await place(task)
  const box = (await task.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + 10]
  await pamis.page.mouse.move(x, y)
  await pamis.page.mouse.down()
  await pamis.page.mouse.move(x + 60, y + 40, { steps: 5 })
  await pamis.page.mouse.up()
  await expect.poll(() => place(task)).not.toBe(before)
  await expect(panel()).toBeHidden()

  const fitted = await viewport()
  await canvas().press('+')
  await expect.poll(viewport).not.toBe(fitted)
  const zoomed = await viewport()
  await canvas().press('ArrowLeft')
  await expect.poll(viewport).not.toBe(zoomed)

  await node('Tarefa solta').click()
  const [view, spot] = [await viewport(), await place(task)]
  pamis.sql("UPDATE tasks SET name = 'Tarefa solta mudou' WHERE name = 'Tarefa solta'")
  await pamis.mcp('update_task', { id: far, description: 'mexida' })
  await expect(node('Tarefa solta mudou')).toHaveAttribute('aria-pressed', 'true')
  expect([await viewport(), await place(task)]).toEqual([view, spot])
  pamis.sql("UPDATE tasks SET name = 'Tarefa solta' WHERE name = 'Tarefa solta mudou'")

  await canvas().press('Escape')
  await expect(panel()).toBeHidden()
  await canvas().press('Shift+Digit1')
  await expect.poll(viewport).not.toBe(view)
})

test('UI-GRF-05 lista: as mesmas ligações e os nós sem ligação, só pelo teclado', async () => {
  await openTasks()
  await segment('Visualização', 'Lista').click()
  const row = pamis.page.getByRole('row').filter({ hasText: 'Subtarefa de' })
  await expect(row).toContainText('Escrever as notas')
  await expect(row).toContainText('Épico da versão')
  await expect(pamis.page.getByRole('heading', { name: 'Sem ligação' })).toBeVisible()
  await button(/^#\d+ Tarefa solta$/).press('Enter')
  await expect(panel()).toContainText('Nenhuma ligação com os filtros atuais.')
  await row.getByRole('button', { name: /Escrever as notas/ }).press('Enter')
  await panel().getByRole('button', { name: 'Abrir tarefa' }).press('Enter')
  await expect(pamis.page).toHaveURL(new RegExp(`#/task/${child}$`))
})

test('UI-GRF-06 do fato ao grafo e de volta ao fato', async () => {
  await pamis.goto('/')
  await pamis.goto(`/memory?fact=${fact}`)
  const drawer = pamis.page.getByRole('dialog', { name: 'Fato' })
  await drawer.getByRole('button', { name: 'Ver no grafo' }).click()
  await expect(pamis.page.getByRole('heading', { level: 1, name: 'Grafo' })).toBeVisible()
  await expect(node(FACT)).toHaveAttribute('aria-pressed', 'true')
  await expect(node('Traduzir o site')).toHaveCount(0)
  await expect(panel()).toContainText('Épico da versão')
  await expect(panel()).toContainText('publicar.ts')
  await panel().getByRole('button', { name: 'Abrir fato' }).click()
  await expect(drawer).toContainText(FACT)
})

test('UI-GRF-07 falha ao carregar e tentar de novo', async () => {
  await pamis.goto('/')
  await pamis.failIpc('graph:load', 'banco ocupado')
  await pamis.goto('/graph', 'Grafo')
  await expect(pamis.page.getByText('banco ocupado')).toBeVisible()
  await pamis.restoreIpc('graph:load')
  await button('Tentar de novo').click()
  await expect(node('Pamis E2E')).toBeVisible()
})

test('UI-GRF-08 projeto grande: mostra as 150 mexidas por último e a busca acha as outras', async () => {
  const big = (await call('createProject', { name: 'Projeto grande' })).id
  pamis.sql(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 430)
     INSERT INTO tasks (name, status, project_id, updated_at)
     SELECT 'Item ' || i, 'proximas', ?, datetime('2026-01-01', '+' || i || ' hours') FROM n`,
    big
  )
  await pamis.goto('/')
  await pamis.goto(`/graph?node=none&project=${big}`, 'Grafo')
  await expect(
    pamis.page.getByText('Mostrando as 150 tarefas mexidas por último, de 430.')
  ).toBeVisible()
  await expect(node('Item 430,')).toHaveCount(1)
  await expect(node('Item 7,')).toHaveCount(0)
  const id = pamis.sql("SELECT id FROM tasks WHERE name = 'Item 7'")[0].id
  await choose(
    pamis.page,
    pamis.page.getByRole('combobox', { name: 'Achar no grafo' }),
    `#${id} Item 7`
  )
  await expect(node('Item 7,')).toHaveAttribute('aria-pressed', 'true')
  await expect(node('Item 7,')).toBeInViewport()

  await segment('Visualização', 'Lista').click()
  const loose = pamis.page.getByRole('main').getByRole('button', { name: /^#\d+ Item \d+$/ })
  await expect(loose).toHaveCount(100)
  await pamis.page.getByRole('listitem', { name: '2' }).click()
  await expect(loose).toHaveCount(50)
})

test('UI-GRF-09 janela estreita: painel em Drawer e nenhum texto vaza', async () => {
  const long = `Tarefa ${'muito_comprida_'.repeat(12)}`
  await seedTask(pamis, long, { project: 'Pamis E2E', parent_task_id: epic })
  const overflow = (): Promise<number> =>
    pamis.page.evaluate(() => {
      const main = document.querySelector('main[data-route] .overflow-y-auto') as HTMLElement
      return main.scrollWidth - main.clientWidth
    })
  try {
    await pamis.setSize(400, 700)
    await openTasks()
    expect(await overflow()).toBeLessThanOrEqual(0)
    await segment('Visualização', 'Lista').click()
    await expect(pamis.page.getByRole('columnheader')).toHaveCount(1)
    expect(await overflow()).toBeLessThanOrEqual(0)
    await button(new RegExp(`${long}$`))
      .first()
      .click()
    const drawer = pamis.page.getByRole('dialog', { name: 'Nó escolhido' })
    await expect(drawer).toContainText('Subtarefa de')
    const spill = await drawer.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('*')].some((item) => {
        const box = item.getBoundingClientRect()
        return box.width > 0 && box.right > window.innerWidth + 1
      })
    )
    expect(spill).toBe(false)
  } finally {
    await pamis.setSize(1440, 900)
  }
})

for (const width of [1440, 1000, 400]) {
  test(`UI-GRF-10 duplo clique e clique simples a ${width}px`, async () => {
    const drawer = pamis.page.getByRole('dialog', { name: 'Nó escolhido' })
    const chosen = width === 1440 ? panel() : drawer
    try {
      await pamis.setSize(width, 800)
      await pamis.goto('/')
      await pamis.goto('/graph')
      await node('Site E2E').click()
      await expect(chosen).toContainText('Projetos ligados')
      await chosen.getByRole('button', { name: /^(Fechar|Close)$/ }).click()
      await expect(chosen).toBeHidden()

      await node('Site E2E').dblclick()
      await expect(node('Traduzir o site')).toBeVisible()
      await expect(node('Escrever as notas')).toHaveCount(0)
      await expect(chosen).toBeHidden()

      await node('Traduzir o site').dblclick()
      await expect(chosen).toContainText('Traduzir o site')
      await pamis.page.waitForTimeout(400)
      await expect(chosen).toBeVisible()
    } finally {
      await pamis.setSize(1440, 900)
    }
  })
}

test('UI-GRF-11 teclado leva o foco ao painel e o devolve; o mouse não rouba o foco', async () => {
  await openTasks()
  await node('Escrever as notas').press('Enter')
  await expect(panel()).toBeFocused()
  await panel().getByRole('button', { name: 'Fechar' }).press('Enter')
  await expect(node('Escrever as notas')).toBeFocused()

  await node('Tarefa solta').click()
  await expect(panel()).toContainText('Tarefa solta')
  await expect(panel()).not.toBeFocused()
  await panel().getByRole('button', { name: 'Fechar' }).click()

  await segment('Visualização', 'Lista').click()
  const row = pamis.page.getByRole('row').filter({ hasText: 'Subtarefa de' }).first()
  const from = row.getByRole('button', { name: /Escrever as notas/ })
  await from.press('Enter')
  await expect(panel()).toBeFocused()
  await panel().getByRole('button', { name: 'Fechar' }).press('Enter')
  await expect(from).toBeFocused()

  await from.press('Enter')
  await panel()
    .getByRole('button', { name: /Épico da versão/ })
    .press('Enter')
  await expect(panel()).toBeFocused()
  await expect(panel().getByRole('heading', { level: 2 })).toHaveText('Épico da versão')
})

test('UI-GRF-12 branch com muitas tarefas: o painel diz que nenhuma é a principal', async () => {
  const id = (await call('createProject', { name: 'Ramo' })).id
  pamis.sql(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 13)
     INSERT INTO tasks (name, status, project_id, git_branch)
     SELECT 'Ramo ' || i, 'proximas', ?, 'feature/ramo' FROM n`,
    id
  )
  await pamis.goto('/')
  await pamis.goto(`/graph?node=none&project=${id}`, 'Grafo')
  await node('Ramo 5,').click()
  await expect(panel()).toContainText('13 tarefas dividem a mesma branch ou PR.')
  await expect(panel()).toContainText('ela não é a principal')
})

test('UI-GRF-13 sem nenhum dado não oferece limpar filtros', async () => {
  await pamis.goto('/')
  await pamis.failIpc('graph:load')
  await pamis.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('graph:load')
    ipcMain.handle('graph:load', () => ({ nodes: [], edges: [], projects: [] }))
  })
  try {
    await pamis.goto('/graph', 'Grafo')
    await segment('Nível', 'Tarefas').click()
    await expect(pamis.page.getByText('Ainda não há tarefas nem fatos.')).toBeVisible()
    await expect(button('Limpar filtros')).toHaveCount(0)
  } finally {
    await pamis.restoreIpc('graph:load')
  }
})

test('UI-GRF-14 a busca sai de "só o que está perto" e chega ao nó achado', async () => {
  await openTasks()
  const zoom = async (): Promise<number> => Number(/scale\(([\d.]+)\)/.exec(await viewport())?.[1])
  const find = async (name: string): Promise<void> => {
    await panel().getByRole('button', { name: 'Ver só o que está perto' }).click()
    const id = pamis.sql('SELECT id FROM tasks WHERE name = ?', name)[0].id
    await choose(
      pamis.page,
      pamis.page.getByRole('combobox', { name: 'Achar no grafo' }),
      `#${id} ${name}`
    )
    await expect(node(name)).toHaveAttribute('aria-pressed', 'true')
    await expect(panel().getByRole('button', { name: 'Ver só o que está perto' })).toBeVisible()
    await expect
      .poll(async () => {
        const [at, box] = [await node(name).boundingBox(), await canvas().boundingBox()]
        return Math.abs(at!.x + at!.width / 2 - box!.x - box!.width / 2)
      })
      .toBeLessThan(5)
    expect(await zoom()).toBeGreaterThanOrEqual(0.9)
  }
  await node('Escrever as notas').click()
  await find('Épico da versão')
  await find('Tarefa solta')
  await node('Escrever as notas').click()
  await find('Tarefa solta')
})

for (const width of [1000, 400]) {
  test(`UI-GRF-15 teclado no Drawer a ${width}px: foco no conteúdo e de volta`, async () => {
    const drawer = pamis.page.getByRole('dialog', { name: 'Nó escolhido' })
    const content = drawer.getByRole('group', { name: 'Nó escolhido' })
    const close = drawer.getByRole('button', { name: /^(Fechar|Close)$/ })
    try {
      await pamis.setSize(width, 800)
      await openTasks('')
      await node('Escrever as notas').press('Enter')
      await expect(content).toBeFocused()
      await drawer.getByRole('button', { name: /Épico da versão/ }).press('Enter')
      await expect(drawer.getByRole('heading', { level: 2 })).toHaveText('Épico da versão')
      await expect(content).toBeFocused()
      if (width === 1000) {
        await node('Escrever as notas').press('Enter')
        await expect(drawer.getByRole('heading', { level: 2 })).toHaveText('Escrever as notas')
        await expect(content).toBeFocused()
      }
      await close.press('Enter')
      await expect(drawer).toBeHidden()
      await expect(node(width === 1000 ? 'Escrever as notas' : 'Épico da versão')).toBeFocused()

      await segment('Visualização', 'Lista').click()
      const row = pamis.page.getByRole('row').filter({ hasText: 'Subtarefa de' }).first()
      const from = row.getByRole('button', { name: /Escrever as notas/ })
      await from.press('Enter')
      await expect(content).toBeFocused()
      await pamis.page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await expect(from).toBeFocused()
    } finally {
      await pamis.setSize(1440, 900)
    }
  })
}

test('UI-GRF-16 voltar ao Grafo traz filtros, visão e nó; "Ver no grafo" vence', async () => {
  await openTasks()
  const doneSwitch = pamis.page.getByRole('switch', { name: 'Só tarefas abertas' })
  await button('Mostrar').click()
  await doneSwitch.click()
  await pamis.page.getByRole('checkbox', { name: 'Páginas' }).click()
  await pamis.page.getByRole('checkbox', { name: 'Dependência' }).click()
  await button('Mostrar').click()
  await choose(
    pamis.page,
    pamis.page.getByRole('combobox', { name: 'Projetos', exact: true }),
    'Pamis E2E'
  )
  await pamis.page.keyboard.press('Escape')
  await segment('Visualização', 'Lista').click()
  await button(/Preparar o ambiente$/)
    .first()
    .click()
  await panel().getByRole('button', { name: 'Abrir tarefa' }).click()
  await expect(pamis.page).toHaveURL(/#\/task\/\d+$/)

  await pamis.page.getByRole('menuitem', { name: 'Grafo', exact: true }).click()
  await expect(panel().getByRole('heading', { level: 2 })).toHaveText('Preparar o ambiente')
  await expect(pamis.page.getByRole('columnheader', { name: 'Para' })).toBeVisible()
  await expect(pamis.page.getByText('Traduzir o site')).toHaveCount(0)
  await expect(pamis.page.getByText(PAGE)).toHaveCount(0)
  await button('Mostrar').click()
  await expect(doneSwitch).not.toBeChecked()
  await expect(pamis.page.getByRole('checkbox', { name: 'Dependência' })).not.toBeChecked()

  await pamis.goto(`/memory?fact=${fact}`)
  await pamis.page
    .getByRole('dialog', { name: 'Fato' })
    .getByRole('button', { name: 'Ver no grafo' })
    .click()
  await expect(node(FACT)).toHaveAttribute('aria-pressed', 'true')
  await expect(node('Preparar o ambiente')).toHaveCount(0)
  await expect(node(PAGE)).toBeVisible()
})

test('UI-GRF-17 projeto e nó que sumiram saem do que foi guardado', async () => {
  const gone = (await call('createProject', { name: 'Vai sumir' })).id
  const task = await seedTask(pamis, 'Some também', { project: 'Vai sumir' })
  await pamis.goto('/')
  await pamis.goto(`/graph?node=t${task}&project=${gone}`)
  await expect(panel()).toContainText('Some também')
  await pamis.goto('/')
  await call('deleteTask', task)
  await call('deleteProject', gone)
  await pamis.goto('/graph', 'Grafo')
  await expect(node('Escrever as notas')).toBeVisible()
  await expect(panel()).toBeHidden()
  await expect(pamis.page.getByTitle(String(gone), { exact: true })).toHaveCount(0)
})
