import { expect, test } from '@playwright/test'
import { setupPamis } from './app'
import { ecoGraph, line, runWorkflow, seedAgent, seedTeam, seedWorkflow } from './seeds'

const pamis = setupPamis()
const ids = { agent: 0, team: 0, workflow: 0, sleeper: 0, run: 0 }

const sidebar = (): ReturnType<typeof pamis.page.getByRole> => pamis.page.getByRole('complementary')
const heading = (): ReturnType<typeof pamis.page.getByRole> =>
  pamis.page.getByRole('heading', { level: 1 })

test.beforeAll(async () => {
  ids.agent = await seedAgent(pamis)
  ids.team = (await seedTeam(pamis, ids.agent)).team
  ids.workflow = await seedWorkflow(pamis, 'Eco', ecoGraph(ids.agent))
  ids.sleeper = await seedWorkflow(
    pamis,
    'Dormir',
    line({ type: 'agente', agent_id: ids.agent, title: 'Dormir', prompt: 'DORMIR' })
  )
})

test('UI-WF-01 sidebar leva às quatro telas, na ordem do grupo Automação', async () => {
  const items = (await sidebar().getByRole('menuitem').allInnerTexts()).map(
    (t) => t.trim().split('\n')[0]
  )
  const times = items.indexOf('Times')
  expect(items.slice(times, times + 3)).toEqual(['Times', 'Workflows', 'Agentes e Skills'])
  expect(items.indexOf('Feed')).toBeGreaterThan(times + 2)

  for (const label of ['Times', 'Workflows', 'Agentes e Skills', 'Feed']) {
    await sidebar().getByRole('menuitem', { name: label, exact: true }).click()
    await expect(heading()).toHaveText(label)
  }
  await pamis.goto(`/workflows/${ids.workflow}`, 'Workflow')
  await pamis.goto(`/teams/${ids.team}`, 'Time')
  await pamis.goto(`/catalog/agents/${ids.agent}`, 'Agente')
})

test('[A11Y-09] item da sidebar da tela atual é exposto como página atual', async () => {
  const cases: [string, string][] = [
    ['/workflows', 'Workflows'],
    [`/workflows/${ids.workflow}`, 'Workflows'],
    [`/teams/${ids.team}`, 'Times'],
    [`/catalog/agents/${ids.agent}`, 'Agentes e Skills'],
    ['/feed', 'Feed']
  ]
  for (const [route, item] of cases) {
    await pamis.goto(route)
    await expect(sidebar().getByRole('menuitem', { name: item, exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    )
  }
})

test('UI-WF-02 rota antiga de agente redireciona para o catálogo com a query', async () => {
  await pamis.goto(`/workflows/agents/${ids.agent}?team=global`, 'Agente')
  expect(await pamis.page.evaluate(() => location.hash)).toBe(
    `#/catalog/agents/${ids.agent}?team=global`
  )
  await expect(pamis.page.getByRole('textbox', { name: 'Nome' })).toHaveValue('Revisor E2E')
})

test('[APP-26] rota desconhecida mostra aviso com caminho de volta, não o miolo vazio', async () => {
  await pamis.goto('/nao-existe')
  await expect(heading()).toBeVisible()
  await expect(pamis.page.getByText(/não (existe|foi encontrad)/i)).toBeVisible()
})

test('UI-WF-03 execução com id inválido diz que não existe', async () => {
  await pamis.goto('/workflows/runs/abc')
  await expect(
    pamis.page.getByText('Esta execução não existe mais. Execuções terminadas ficam 7 dias.')
  ).toBeVisible()
})

test('UI-WF-04 paleta Ctrl+K abre telas, fila do time e execução só pelo teclado', async () => {
  const { page } = pamis
  ids.run = await runWorkflow(pamis, ids.sleeper, 'x')
  const search = page.getByPlaceholder('Buscar tarefas, projetos, páginas ou comandos…')
  const choose = async (term: string, option: string | RegExp): Promise<void> => {
    await pamis.goto('/')
    await page.keyboard.press('Control+K')
    await expect(search).toBeFocused()
    await search.fill(term)
    const target = page.getByRole('option', { name: option })
    await expect(target).toBeVisible()
    while ((await target.getAttribute('aria-selected')) !== 'true') {
      await page.keyboard.press('ArrowDown')
    }
    await page.keyboard.press('Enter')
    await expect(search).toBeHidden()
  }

  await choose('Workflows', /^Ir para Workflows/)
  await expect(heading()).toHaveText('Workflows')

  await choose('Squad', /Time Squad E2E · fila/)
  expect(await page.evaluate(() => location.hash)).toBe(`#/teams/${ids.team}?tab=fila`)

  await choose('Execução', new RegExp(`Execução #${ids.run} · Dormir`))
  expect(await page.evaluate(() => location.hash)).toBe(`#/workflows/runs/${ids.run}`)

  await pamis.mcp('workflow_runs', { action: 'cancel', run_id: ids.run })
})
