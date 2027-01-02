import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, setupPamis, type Json, type Pamis } from './app'
import { at, ecoGraph, edge, line, seedAgent, seedTeam, seedWorkflow } from './seeds'

const pamis = setupPamis()
let agent = 0

test.beforeAll(async () => {
  agent = await seedAgent(pamis)
})

const graphOf = async (app: Pamis, id: number): Promise<Json> =>
  (await app.mcp('list_workflows', { workflow_id: id })).workflow

const canvasOf = (page: Page): Locator =>
  page.getByRole('application', { name: 'Canvas do workflow' })
const propsOf = (page: Page): Locator => page.getByRole('complementary', { name: 'Propriedades' })
const nameField = (page: Page): Locator => page.getByRole('textbox', { name: 'Nome do workflow' })
const saved = (page: Page): Locator => page.getByRole('main').getByRole('status')
const runButton = (page: Page): Locator =>
  page.getByRole('main').getByRole('button', { name: 'Rodar', exact: true })
const nodeGroup = (page: Page, label: string): Locator =>
  canvasOf(page)
    .getByRole('group')
    .filter({ has: page.getByLabel(label, { exact: true }) })

async function openEditor(app: Pamis, id: number): Promise<Page> {
  await app.goto(`/workflows/${id}`, 'Workflow')
  await expect(canvasOf(app.page)).toBeVisible()
  await expect(saved(app.page)).toHaveText('Salvo')
  return app.page
}

async function openOptions(page: Page): Promise<Locator> {
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Opções do workflow', exact: true })
    .first()
    .click()
  const drawer = page.getByRole('dialog', { name: 'Opções do workflow' })
  await expect(drawer).toBeVisible()
  return drawer
}

async function closeOptions(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Opções do workflow' })).toHaveCount(0)
}

async function newWorkflow(app: Pamis, name: string): Promise<number> {
  return (await app.mcp('write_workflow', { name })).workflow.id as number
}

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 6; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

async function addFromPalette(page: Page, query: string, item: RegExp): Promise<void> {
  const search = page.getByRole('textbox', { name: 'Buscar na paleta' })
  await search.fill(query)
  const button = page
    .getByRole('complementary', { name: 'Paleta' })
    .getByRole('button', { name: item })
  await tabTo(page, button)
  await page.keyboard.press('Enter')
  await search.fill('')
}

const runsOf = async (app: Pamis, id: number): Promise<number> =>
  ((await app.mcp('workflow_runs', { action: 'list', workflow_id: id })).runs as Json[]).length

test('UI-WF-30 adicionar nó pela paleta com teclado e mouse', async () => {
  const id = await newWorkflow(pamis, 'Paleta')
  const page = await openEditor(pamis, id)
  await addFromPalette(page, 'Instrução', /^Instrução /)
  const canvas = canvasOf(page)
  await expect(canvas.getByLabel(/^Instrução: Instrução( · |$)/)).toBeVisible()
  await expect(propsOf(page)).toContainText('Instrução · Instrução')
  await expect(page.getByRole('main').getByText('Não salvo')).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')

  await page
    .getByRole('complementary', { name: 'Paleta' })
    .getByRole('button', { name: /^Revisor E2E / })
    .dragTo(canvas, { targetPosition: { x: 300, y: 320 } })
  const agentNode = canvas.getByLabel(/^Agente: /)
  await expect(agentNode).toHaveCount(1)
  await expect(agentNode).toContainText('Revisor E2E')
  await expect(saved(page)).toHaveText('Salvo')
  await expect
    .poll(async () => ((await graphOf(pamis, id)).graph.nodes as Json[]).map((n) => n.type).sort())
    .toEqual(['agente', 'inicio', 'instrucao'])
  const stored = ((await graphOf(pamis, id)).graph.nodes as Json[]).find((n) => n.type === 'agente')
  expect(stored?.agent_id).toBe(agent)
})

test('UI-WF-31 [A11Y-02] ligar nós pela alça e ver a recusa com o motivo', async () => {
  const id = await newWorkflow(pamis, 'Sem ligações')
  const page = await openEditor(pamis, id)
  await addFromPalette(page, 'Revisor', /^Revisor E2E /)
  await addFromPalette(page, 'Fim', /^Fim /)
  await expect(saved(page)).toHaveText('Salvo')
  const ids = Object.fromEntries(
    ((await graphOf(pamis, id)).graph.nodes as Json[]).map((n) => [n.type, n.id])
  )
  const drag = async (from: string, to: string): Promise<void> => {
    await page.getByTestId(from).hover()
    await page.mouse.down()
    await page.getByTestId(to).hover()
    await page.mouse.up()
  }
  await drag(`handle-${ids.inicio}-saida`, `handle-${ids.agente}-entrada`)
  await drag(`handle-${ids.agente}-saida`, `handle-${ids.fim}-entrada`)
  await drag(`handle-${ids.agente}-saida`, `handle-${ids.inicio}-entrada`)
  await expect(page.getByText('Nada liga no Início.')).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  expect(((await graphOf(pamis, id)).graph.edges as Json[]).length).toBe(2)
  await canvasOf(page)
    .getByLabel(/^Agente: /)
    .click()
  await propsOf(page).getByRole('textbox', { name: 'Prompt' }).fill('{{entrada}}')
  await expect(page.getByRole('button', { name: /^Problemas: / })).not.toHaveAccessibleName(/erro/)
})

test('[A11Y-01] ligar nós pelo teclado com o campo Ligar a', async () => {
  const id = await newWorkflow(pamis, 'Teclado')
  const page = await openEditor(pamis, id)
  await addFromPalette(page, 'Revisor', /^Revisor E2E /)
  await expect(saved(page)).toHaveText('Salvo')
  const agentId = ((await graphOf(pamis, id)).graph.nodes as Json[]).find(
    (n) => n.type === 'agente'
  )?.id
  await canvasOf(page)
    .getByRole('group', { name: /^Início: / })
    .focus()
  await page.keyboard.press('Enter')
  await propsOf(page).getByRole('combobox', { name: 'Ligar a' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('option', { name: /^Agente · Revisor E2E/ }).first()).toBeAttached()
  await page.keyboard.press('Enter')
  await expect(saved(page)).toHaveText('Salvo')
  await expect
    .poll(async () => ((await graphOf(pamis, id)).graph.edges as Json[]).map((e) => e.target))
    .toEqual([agentId])
})

test('UI-WF-32 Problemas lista o erro, leva ao nó e impede rodar', async () => {
  const id = await newWorkflow(pamis, 'Com erro')
  const page = await openEditor(pamis, id)
  await addFromPalette(page, 'Agente', /^Agente Roda um agente/)
  await page.keyboard.press('Escape')
  await expect(saved(page)).toHaveText('Salvo')
  const problems = page.getByRole('button', { name: /^Problemas: \d+ erros?/ })
  await expect(problems).toBeVisible()
  await expect(runButton(page)).toBeDisabled()
  await problems.click()
  const popover = page.getByRole('tooltip').filter({ hasText: 'Problemas' })
  await expect(popover).toContainText('Erros impedem rodar.')
  await popover.getByRole('button').first().click()
  await expect(propsOf(page)).toContainText(/^Agente · /)
  await expect(canvasOf(page).getByRole('img', { name: 'Erro' }).first()).toBeVisible()

  const before = await runsOf(pamis, id)
  await page.keyboard.press('Control+Enter')
  await expect(
    page.getByText(/^Corrija \d+ erros? para rodar\. O workflow fica salvo como rascunho\.$/)
  ).toBeVisible()
  expect(await runsOf(pamis, id)).toBe(before)

  await pamis.mcp('write_workflow', { workflow_id: id, graph: ecoGraph(agent) })
  await expect(page.getByRole('button', { name: 'Problemas: Sem problemas' })).toBeVisible()
  await expect(runButton(page)).toBeEnabled()
})

test('UI-WF-33 salvar: automático, Ctrl+S e ao sair', async () => {
  const id = await seedWorkflow(pamis, 'Salvar', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const name = nameField(page)
  const storedName = async (): Promise<string> => (await graphOf(pamis, id)).name

  await name.fill('Salvar A')
  await expect(page.getByRole('main').getByText('Não salvo')).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  expect(await storedName()).toBe('Salvar A')

  await name.fill('Salvar B')
  await page.keyboard.press('Control+s')
  await expect.poll(storedName, { timeout: 1_000 }).toBe('Salvar B')
  await expect(saved(page)).toHaveText('Salvo')

  await name.fill('Salvar C')
  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('menuitem', { name: 'Times' })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: 'Times', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(storedName).toBe('Salvar C')
})

test('[A11Y-10] campos Título e Prompt do painel Propriedades têm rótulo', async () => {
  const id = await seedWorkflow(pamis, 'Rótulos', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  await canvasOf(page).getByLabel('Agente: Revisar', { exact: true }).click()
  await expect(propsOf(page).getByRole('textbox', { name: 'Título' })).toHaveValue('Revisar')
  await expect(propsOf(page).getByRole('textbox', { name: 'Prompt' })).toHaveValue('{{entrada}}')
})

test('UI-WF-34 falha ao salvar fica visível e tenta de novo', async () => {
  const id = await seedWorkflow(pamis, 'Falha ao salvar', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  await pamis.failIpc('workflow:update')
  try {
    await nameField(page).fill('Falha ao salvar 2')
    await expect(page.getByText(/^Não consegui salvar: .*falha e2e/).first()).toBeVisible()
    await expect(page.getByRole('main').getByText('Não salvo')).toBeVisible()
    await expect(saved(page)).toHaveText('Não salvo')
    const before = await runsOf(pamis, id)
    await runButton(page).click()
    await expect(page.getByText(/^Não consegui salvar: .*falha e2e/).first()).toBeVisible()
    await expect(page.getByRole('dialog', { name: /^Rodar / })).toHaveCount(0)
    expect(await runsOf(pamis, id)).toBe(before)
  } finally {
    await pamis.restoreIpc('workflow:update')
  }
  await addFromPalette(page, 'Instrução', /^Instrução /)
  await expect(saved(page)).toHaveText('Salvo')
  const stored = await graphOf(pamis, id)
  expect(stored.name).toBe('Falha ao salvar 2')
  expect((stored.graph.nodes as Json[]).some((n) => n.type === 'instrucao')).toBe(true)
})

test('UI-WF-34 [A11Y-04] "Não salvo" é anunciado como status', async () => {
  const id = await seedWorkflow(pamis, 'Anúncio', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  await pamis.failIpc('workflow:update')
  try {
    await nameField(page).fill('Anúncio 2')
    await expect(page.getByText(/^Não consegui salvar: /).first()).toBeVisible()
    await expect(saved(page)).toHaveText('Não salvo')
  } finally {
    await pamis.restoreIpc('workflow:update')
  }
})

test('UI-WF-35 pasta protegida mostra o erro do autosave', async () => {
  const id = await seedWorkflow(pamis, 'Pasta', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const drawer = await openOptions(page)
  const folder = drawer.getByPlaceholder('~ · padrão')
  await folder.fill('/etc')
  await folder.blur()
  await expect(page.getByText(/^Não consegui salvar: .*Pasta protegida/).first()).toBeVisible()
  await expect(page.getByRole('main').getByText('Não salvo')).toBeVisible()
  expect((await graphOf(pamis, id)).working_dir ?? null).toBeNull()

  const valid = join(pamis.dir, 'pasta-valida')
  mkdirSync(valid, { recursive: true })
  await folder.fill(valid)
  await expect(saved(page)).toHaveText('Salvo')
  expect((await graphOf(pamis, id)).working_dir).toBe(valid)
  await closeOptions(page)
})

test('UI-WF-36 mudança de fora sem edição pendente recarrega sozinha', async () => {
  const id = await seedWorkflow(pamis, 'Eco', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const marker = await page.evaluate(() => ((window as unknown as Json).__doc = Math.random()))
  const graph = line(
    { type: 'agente', agent_id: agent, title: 'Revisar', prompt: '{{entrada}}' },
    { type: 'instrucao', prompt: 'mais' }
  )
  await pamis.mcp('write_workflow', { workflow_id: id, name: 'Eco 2', graph })
  await expect(nameField(page)).toHaveValue('Eco 2')
  await expect(canvasOf(page).getByLabel(/^Instrução: Instrução( · |$)/)).toBeVisible()
  await expect(page.getByText(/mudou fora desta tela/)).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as Json).__doc)).toBe(marker)
})

test('UI-WF-37 mudança de fora com edição pendente pede a escolha', async () => {
  const id = await seedWorkflow(pamis, 'Conflito', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const alert = page.getByRole('alert').filter({
    hasText: 'Este workflow mudou fora desta tela e você tem mudanças não salvas.'
  })
  const remote = async (n: number): Promise<void> => {
    const graph = line(
      { type: 'agente', agent_id: agent, title: 'Revisar', prompt: '{{entrada}}' },
      { type: 'instrucao', prompt: `fora ${n}` }
    )
    await pamis.mcp('write_workflow', { workflow_id: id, name: `Conflito remoto ${n}`, graph })
  }

  await nameField(page).fill('Conflito local')
  await remote(1)
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('button', { name: 'Manter as minhas' })).toBeVisible()
  await expect(alert.getByRole('button', { name: 'Carregar a versão nova' })).toBeVisible()
  const before = await runsOf(pamis, id)
  await runButton(page).click()
  await expect(
    page.getByText('Escolha entre manter as suas mudanças ou carregar a nova.')
  ).toBeVisible()
  expect(await runsOf(pamis, id)).toBe(before)
  expect((await graphOf(pamis, id)).name).toBe('Conflito remoto 1')
  await alert.getByRole('button', { name: 'Manter as minhas' }).click()
  await expect(alert).toHaveCount(0)
  await expect.poll(async () => (await graphOf(pamis, id)).name).toBe('Conflito local')

  await nameField(page).fill('Conflito local 2')
  await remote(2)
  await expect(alert).toBeVisible()
  await alert.getByRole('button', { name: 'Carregar a versão nova' }).click()
  await expect(alert).toHaveCount(0)
  await expect(nameField(page)).toHaveValue('Conflito remoto 2')
  await expect(saved(page)).toHaveText('Salvo')
  expect((await graphOf(pamis, id)).name).toBe('Conflito remoto 2')
})

test('UI-WF-38 sair com o aviso aberto pergunta "Sair sem salvar?"', async () => {
  const id = await seedWorkflow(pamis, 'Sair', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const alert = page.getByRole('alert').filter({ hasText: /mudou fora desta tela/ })
  const leave = page.getByRole('dialog', { name: 'Sair sem salvar?' })
  const conflict = async (n: number): Promise<void> => {
    await nameField(page).fill(`Sair local ${n}`)
    await pamis.mcp('write_workflow', { workflow_id: id, description: `de fora ${n}` })
    await expect(alert).toBeVisible()
  }

  await conflict(1)
  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('menuitem', { name: 'Times' })
    .click()
  await expect(leave).toBeVisible()
  await expect(leave.getByRole('button', { name: 'Ficar' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(leave).toHaveCount(0)
  await expect(nameField(page)).toHaveValue('Sair local 1')

  await page.getByRole('main').getByRole('button', { name: 'Workflows', exact: true }).click()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: 'Descartar' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workflows', exact: true })
  ).toBeVisible()
  expect((await graphOf(pamis, id)).name).toBe('Sair')

  await page.getByRole('link', { name: 'Sair', exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await conflict(2)
  await alert.getByRole('button', { name: 'Carregar a versão nova' }).click()
  await page.getByRole('main').getByRole('button', { name: 'Workflows', exact: true }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workflows', exact: true })
  ).toBeVisible()
  await expect(leave).toHaveCount(0)
})

test('UI-WF-38 [UI-103] voltar pelo histórico com o aviso aberto pergunta "Sair sem salvar?"', async () => {
  const id = await seedWorkflow(pamis, 'Voltar', ecoGraph(agent))
  const { page } = pamis
  await pamis.goto('/teams', 'Times')
  await page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('menuitem', { name: 'Workflows' })
    .click()
  await page.getByRole('link', { name: 'Voltar', exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await nameField(page).fill('Voltar local')
  await pamis.mcp('write_workflow', { workflow_id: id, description: 'de fora' })
  await expect(page.getByRole('alert').filter({ hasText: /mudou fora desta tela/ })).toBeVisible()
  await page.evaluate(() => history.back())
  await expect(page.getByRole('dialog', { name: 'Sair sem salvar?' })).toBeVisible()
  await expect(nameField(page)).toHaveValue('Voltar local')
  await page
    .getByRole('dialog', { name: 'Sair sem salvar?' })
    .getByRole('button', { name: 'Descartar' })
    .click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workflows', exact: true })
  ).toBeVisible()
})

test('UI-WF-39 workflow excluído por fora e falha de leitura', async () => {
  const gone = await seedWorkflow(pamis, 'Some', ecoGraph(agent))
  const page = await openEditor(pamis, gone)
  await page.evaluate((wid) => (window as unknown as Json).api.deleteWorkflow(wid), gone)
  await expect(page.getByText('Este workflow não existe mais.')).toBeVisible()
  await expect(page.getByRole('main').getByRole('button', { name: 'Workflows' })).toBeVisible()

  const other = await seedWorkflow(pamis, 'Leitura', ecoGraph(agent))
  await pamis.failIpc('workflow:get')
  try {
    await pamis.goto(`/workflows/${other}`, 'Workflow')
    await expect(page.getByText('Não deu para carregar o workflow')).toBeVisible()
  } finally {
    await pamis.restoreIpc('workflow:get')
  }
  await page.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(nameField(page)).toHaveValue('Leitura')
})

test('UI-WF-40 desfazer e refazer só do canvas', async () => {
  const id = await seedWorkflow(pamis, 'Desfazer', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const undo = page.getByRole('button', { name: 'Desfazer' })
  const redo = page.getByRole('button', { name: 'Refazer' })
  const added = canvasOf(page).getByLabel(/^Instrução: Instrução( · |$)/)
  await expect(undo).toBeDisabled()
  await addFromPalette(page, 'Instrução', /^Instrução /)
  await expect(added).toBeVisible()
  await nameField(page).fill('Desfazer novo')
  await nameField(page).press('Control+z')
  await expect(nameField(page)).toHaveValue('Desfazer')
  await expect(added).toBeVisible()
  await nameField(page).fill('Desfazer novo')
  await nameField(page).blur()
  await page.keyboard.press('Control+z')
  await expect(added).toHaveCount(0)
  await expect(nameField(page)).toHaveValue('Desfazer novo')
  await expect(redo).toBeEnabled()
  await page.keyboard.press('Control+Shift+Z')
  await expect(added).toBeVisible()
  await expect(redo).toBeDisabled()
  await expect(undo).toBeEnabled()
  await expect(saved(page)).toHaveText('Salvo')
  await pamis.goto('/workflows', 'Workflows')
  await openEditor(pamis, id)
  await expect(undo).toBeDisabled()
})

test('UI-WF-41 atalhos de seleção, cópia e apagar; o Início fica', async () => {
  const graph = line(
    { type: 'agente', agent_id: agent, title: 'Um', prompt: 'a' },
    { type: 'agente', agent_id: agent, title: 'Dois', prompt: 'b' }
  )
  const id = await seedWorkflow(pamis, 'Atalhos', graph)
  const page = await openEditor(pamis, id)
  const canvas = canvasOf(page)
  await canvas.getByLabel('Agente: Um', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+a')
  await expect(propsOf(page)).toContainText('4 nós selecionados')
  await expect(propsOf(page).getByRole('button', { name: 'Duplicar' })).toBeVisible()
  await expect(propsOf(page).getByRole('button', { name: 'Apagar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(propsOf(page)).not.toContainText('selecionados')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await expect(page.getByText('3 nós copiados')).toBeVisible()
  await page.keyboard.press('Control+v')
  await expect(canvas.getByLabel(/^Agente: Um( · |$)/)).toHaveCount(2)
  await expect(saved(page)).toHaveText('Salvo')
  const pasted = (await graphOf(pamis, id)).graph
  expect((pasted.nodes as Json[]).length).toBe(7)
  expect(new Set((pasted.nodes as Json[]).map((n) => n.id)).size).toBe(7)
  expect((pasted.edges as Json[]).length).toBe(3 + 2)
  await page.keyboard.press('Control+d')
  await expect(canvas.getByLabel(/^Agente: Um \(cópia\)/)).toHaveCount(1)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect(canvas.getByLabel(/^(Agente|Fim): /)).toHaveCount(0)
  await expect(canvas.getByLabel(/^Início: /)).toHaveCount(1)
  await canvas.getByLabel(/^Início: /).click()
  await page.keyboard.press('Delete')
  await expect(
    page.getByText('O Início nasce com o workflow e não pode ser apagado.', { exact: true })
  ).toBeVisible()
  await expect(canvas.getByLabel(/^Início: /)).toHaveCount(1)
})

test('UI-WF-42 Enter seleciona o nó com foco e as setas o movem', async () => {
  const id = await seedWorkflow(pamis, 'Setas', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const node = nodeGroup(page, 'Agente: Revisar')
  await node.focus()
  await page.keyboard.press('Enter')
  await expect(propsOf(page)).toContainText('Agente · Revisar')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  await expect(saved(page)).toHaveText('Salvo')
  await expect
    .poll(
      async () =>
        ((await graphOf(pamis, id)).graph.nodes as Json[]).find((n) => n.id === 'p1')?.position.x
    )
    .toBeGreaterThan(280)
  await page.keyboard.press('Tab')
  await expect(node).not.toBeFocused()
})

test('UI-WF-42 [A11Y-12] nó do canvas com foco tem nome acessível "<Tipo>: <título>"', async () => {
  const id = await seedWorkflow(pamis, 'Nomes', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  await expect(
    canvasOf(page).getByRole('group', { name: 'Agente: Revisar', exact: true })
  ).toBeVisible()
})

test('UI-WF-43 nó Pergunta: tipo de resposta, prazo e saídas', async () => {
  const id = await seedWorkflow(pamis, 'Pergunta', {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'q', type: 'pergunta', position: at(280), prompt: 'Publicar?', ask: 'confirmar' },
      { id: 'ok', type: 'fim', position: at(560, -120), result: 'ok' },
      { id: 'nao', type: 'fim', position: at(560, 120), result: 'falhou' }
    ],
    edges: [edge('inicio', 'q'), edge('q', 'ok', 'sim'), edge('q', 'nao', 'nao')]
  })
  const page = await openEditor(pamis, id)
  const card = canvasOf(page).getByLabel('Pergunta: Pergunta', { exact: true })
  await expect(card).toContainText('Sim')
  await expect(card).toContainText('Não')
  await expect(card).toContainText('Sem prazo: espera você')
  await card.click()
  await expect(propsOf(page).getByText('A execução para e pergunta a você')).toBeVisible()
  const edges = async (): Promise<string[]> =>
    ((await graphOf(pamis, id)).graph.edges as Json[])
      .filter((e) => e.source === 'q')
      .map((e) => `${e.target}:${e.output ?? ''}`)
      .sort()

  await propsOf(page).getByText('Texto', { exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(edges).toEqual(['ok:'])
  await expect(card).not.toContainText('Não')
  await propsOf(page).getByText('Confirmar ou negar', { exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(edges).toEqual(['ok:sim'])

  const graph = (await graphOf(pamis, id)).graph
  ;(graph.nodes as Json[]).find((n) => n.id === 'q')!.deadline_minutes = 60
  graph.edges = [...(graph.edges as Json[]), edge('q', 'nao', 'nao')]
  await pamis.mcp('write_workflow', { workflow_id: id, graph })
  await expect(card).toContainText(/Expira em/)
})

test('UI-WF-97 nó de trabalho: esforço, limite de turnos e sugestão de modelo', async () => {
  const id = await seedWorkflow(
    pamis,
    'Esforço',
    line({ type: 'instrucao', title: 'Resumo', prompt: 'Resuma o diff da branch' })
  )
  const page = await openEditor(pamis, id)
  const node = async (): Promise<Json> =>
    ((await graphOf(pamis, id)).graph.nodes as Json[]).find((n) => n.id === 'p1')!
  const card = canvasOf(page).getByLabel('Instrução: Resumo', { exact: true })
  await card.click()
  const props = propsOf(page)

  await expect(props.getByText('Usa o esforço padrão do modelo.')).toBeVisible()
  await props
    .getByRole('radiogroup', { name: 'Esforço' })
    .getByText('Baixo', { exact: true })
    .click()
  await expect(
    props.getByText('Pensa pouco e responde rápido. Bom para coleta e resumo.')
  ).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(async () => (await node()).effort).toBe('baixo')

  const turns = props.getByRole('spinbutton', { name: 'Limite de turnos' })
  await expect(props.getByText('Vazio, sem limite.')).toBeVisible()
  await turns.fill('12')
  await turns.blur()
  await expect(props.getByText('No limite, o passo para e conta como falhou.')).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(async () => (await node()).max_turns).toBe(12)
  await expect(card).toContainText('Esforço baixo · até 12 turnos')

  await expect(props.getByText('Para coleta e resumo, sugerimos Haiku 5.5')).toBeVisible()
  await props.getByRole('button', { name: 'Usar Haiku 5.5', exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(async () => (await node()).model).toBe('claude-haiku-5-5')
  await expect(props.getByText('Para coleta e resumo, sugerimos Haiku 5.5')).toHaveCount(0)

  await props.getByText('Padrão', { exact: true }).click()
  await turns.fill('')
  await turns.blur()
  await expect(saved(page)).toHaveText('Salvo')
  await expect
    .poll(async () => [(await node()).effort, (await node()).max_turns])
    .toEqual([null, null])
  await expect(card).not.toContainText('Esforço')
})

test('UI-WF-98 nó de trabalho: formato da saída em texto curto ou JSON com campos', async () => {
  const id = await seedWorkflow(
    pamis,
    'Formato',
    line({ type: 'instrucao', title: 'Revisão', prompt: 'Revise a branch' })
  )
  const page = await openEditor(pamis, id)
  const output = async (): Promise<Json> =>
    ((await graphOf(pamis, id)).graph.nodes as Json[]).find((n) => n.id === 'p1')!.output
  const card = canvasOf(page).getByLabel('Instrução: Revisão', { exact: true })
  await card.click()
  const props = propsOf(page)
  const format = props.getByRole('radiogroup', { name: 'Formato da saída' })

  await expect(props.getByText('Uma resposta curta para o próximo passo.')).toBeVisible()
  await expect(props.getByText('passos/p1-<passo>.md', { exact: true })).toBeVisible()
  await format.getByText('JSON', { exact: true }).click()
  await expect(props.getByText('O próximo passo recebe só estes campos.')).toBeVisible()
  await expect(props.getByRole('textbox', { name: 'Nome do campo 1' })).toHaveValue('resumo')
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(output).toEqual({ kind: 'json', fields: [{ name: 'resumo', type: 'texto' }] })
  await expect(card).toContainText('Saída JSON')
  await expect(props.getByRole('button', { name: 'Tirar o campo resumo' })).toBeDisabled()

  await props.getByRole('button', { name: 'Adicionar campo' }).click()
  const second = props.getByRole('textbox', { name: 'Nome do campo 2' })
  await second.fill('Falhas')
  await expect(
    props.getByText('Nome de campo: letras minúsculas, números e _, sem começar por número.')
  ).toBeVisible()
  await second.fill('falhas')
  await expect(props.getByText(/^Nome de campo:/)).toHaveCount(0)
  await props.getByRole('combobox', { name: 'Tipo do campo falhas' }).click()
  await page.getByRole('option', { name: 'Número' }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(output).toEqual({
    kind: 'json',
    fields: [
      { name: 'resumo', type: 'texto' },
      { name: 'falhas', type: 'numero' }
    ]
  })

  await props.getByRole('button', { name: 'Tirar o campo resumo' }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(output).toEqual({ kind: 'json', fields: [{ name: 'falhas', type: 'numero' }] })
  await format.getByText('Texto curto', { exact: true }).click()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(async () => (await output()).kind).toBe('texto')
  await expect(card).not.toContainText('Saída JSON')
})

test('UI-WF-46 acesso total pede confirmação e mostra o selo', async () => {
  const id = await seedWorkflow(pamis, 'Permissão', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  const drawer = await openOptions(page)
  const perms = drawer.getByRole('radiogroup', { name: 'Permissões' })
  const confirm = page.getByRole('dialog').filter({ hasText: 'Dar acesso total a este workflow?' })

  await perms.getByRole('radio', { name: /^Acesso total/ }).click()
  await expect(confirm.getByRole('button', { name: 'Dar acesso total' })).toBeVisible()
  await confirm.getByRole('button', { name: 'Manter restrita' }).click()
  await expect(perms.getByRole('radio', { name: /^Restrita \(padrão\)/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )

  await perms.getByRole('radio', { name: /^Acesso total/ }).click()
  await confirm.getByRole('button', { name: 'Dar acesso total' }).click()
  await expect(drawer.getByText('Este workflow roda com acesso total')).toBeVisible()
  await expect(drawer.getByText(/^Com acesso total, o passo não pede permissão/)).toBeVisible()
  await expect(drawer.getByRole('textbox', { name: 'Nova regra' })).toHaveCount(0)
  await expect(
    page.getByRole('main').getByText('Acesso total', { exact: true }).first()
  ).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  expect((await graphOf(pamis, id)).permission_mode).toBe('total')
  await closeOptions(page)
})

test('UI-WF-94 passo enxuto mostra o que o workflow liga e salva ao desligar', async () => {
  const id = await seedWorkflow(pamis, 'Enxuto', ecoGraph(agent))
  const page = await openEditor(pamis, id)
  await expect(propsOf(page).getByText('Enxuto', { exact: true })).toBeVisible()
  const drawer = await openOptions(page)
  const lean = drawer.getByRole('switch', { name: 'Passo enxuto' })
  const list = drawer.getByLabel('O que este workflow liga')

  await expect(lean).toBeChecked()
  await expect(list.getByText('MCP da Pamis', { exact: true })).toBeVisible()
  await expect(list.getByText('Revisor E2E', { exact: true })).toBeVisible()
  await expect(drawer.getByRole('radiogroup', { name: 'Sessão dos membros' })).toHaveCount(0)

  await lean.click()
  await expect(list).toHaveCount(0)
  await expect(
    drawer.getByText('Desligado, o passo carrega tudo o que o seu Claude Code tem.')
  ).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  expect((await graphOf(pamis, id)).lean_steps).toBe(false)
  await closeOptions(page)
  await expect(propsOf(page).getByText('Com a sua configuração', { exact: true })).toBeVisible()
})

test('UI-WF-99 apoios do passo: ligados por padrão, desligar salva e fica ao reabrir', async () => {
  const id = await seedWorkflow(pamis, 'Apoios', ecoGraph(agent))
  const names = ['Agentes de apoio da Pamis', 'Ferramentas prontas', 'Saída curta']
  const page = await openEditor(pamis, id)
  const drawer = await openOptions(page)
  for (const name of names) {
    const option = drawer.getByRole('switch', { name })
    await expect(option).toBeChecked()
    await option.click()
    await expect(option).not.toBeChecked()
  }
  await expect(drawer.getByRole('switch', { name: 'Passo enxuto' })).toBeChecked()
  await expect(saved(page)).toHaveText('Salvo')
  expect(await graphOf(pamis, id)).toMatchObject({
    lean_steps: true,
    helper_agents: false,
    step_toolset: false,
    short_output: false
  })
  await closeOptions(page)

  const again = await openOptions(await openEditor(pamis, id))
  for (const name of names) {
    await expect(again.getByRole('switch', { name })).not.toBeChecked()
  }
  await closeOptions(page)
  await canvasOf(page).getByLabel('Agente: Revisar', { exact: true }).click()
  const props = propsOf(page)
  await expect(props.getByText('A resposta inteira vai para o próximo passo.')).toBeVisible()
  await expect(props.getByText(/O material longo vai para/)).toHaveCount(0)
})

test('UI-WF-95 sessão dos membros: nova com resumo por padrão, continuar salva', async () => {
  const { team, lead } = await seedTeam(pamis, agent, 'Squad Sessão')
  const id = await seedWorkflow(
    pamis,
    'Sessão dos membros',
    line({ type: 'membro', member_id: lead, title: 'Liderar', prompt: 'faça' }),
    { team_id: team }
  )
  const page = await openEditor(pamis, id)
  await expect(propsOf(page).getByText('Sessão nova, com resumo', { exact: true })).toBeVisible()
  const drawer = await openOptions(page)
  const group = drawer.getByRole('radiogroup', { name: 'Sessão dos membros' })

  await expect(
    group.getByRole('radio', { name: /^Nova, com resumo do que veio antes/ })
  ).toHaveAttribute('aria-checked', 'true')
  await group.getByRole('radio', { name: /^Continuar/ }).click()
  await expect(group.getByRole('radio', { name: /^Continuar/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(saved(page)).toHaveText('Salvo')
  expect((await graphOf(pamis, id)).member_session_mode).toBe('continuar')
  await closeOptions(page)
  await expect(propsOf(page).getByText('Continuam a própria sessão', { exact: true })).toBeVisible()
})

test('UI-WF-100 compartilhar com outro time: ligar, conferir quem faz, reabrir e tirar', async () => {
  const owner = await seedTeam(pamis, agent, 'Squad Dono')
  const other = await seedTeam(pamis, await seedAgent(pamis, 'Dev Plataforma'), 'Plataforma')
  const memberStep = (member_id: number, title: string, prompt = 'DORMIR'): Json => ({
    type: 'membro',
    member_id,
    title,
    prompt
  })
  const id = await seedWorkflow(
    pamis,
    'Implementar juntos',
    line(memberStep(owner.engineer, 'Construir')),
    { team_id: owner.team }
  )
  const shares = async (): Promise<Json[]> => (await graphOf(pamis, id)).shared_with as Json[]
  const page = await openEditor(pamis, id)
  let drawer = await openOptions(page)
  const list = (): Locator => drawer.getByRole('list', { name: 'Times que usam este workflow' })
  await expect(list().getByRole('listitem')).toHaveText([/Squad Dono\s*Dono/])

  await drawer.getByRole('button', { name: 'Adicionar time' }).click()
  await page.getByRole('menuitem', { name: 'Plataforma' }).click()
  const engineer = list().getByRole('combobox', {
    name: 'Construir · Engenheiro: quem faz no time Plataforma'
  })
  await expect(list()).toContainText('Engenheiro')
  expect(await shares()).toEqual([])
  await choose(page, engineer, 'Tech Lead')
  await list().getByRole('button', { name: 'Adicionar time' }).click()
  await expect(page.getByText('O time Plataforma agora usa este workflow.')).toBeVisible()
  await expect(list().getByText('Pronto para rodar')).toBeVisible()
  expect(await shares()).toMatchObject([
    { team_id: other.team, member_map: { [owner.engineer]: other.lead } }
  ])

  await pamis.mcp('write_workflow', {
    workflow_id: id,
    graph: line(memberStep(owner.engineer, 'Construir'), memberStep(owner.lead, 'Revisar'))
  })
  await expect(list().getByText('Falta escolher 1 membro')).toBeVisible()
  await closeOptions(page)
  await openEditor(pamis, id)
  drawer = await openOptions(page)
  await expect(list().getByText('Falta escolher 1 membro')).toBeVisible()
  await choose(
    page,
    list().getByRole('combobox', { name: 'Revisar · Tech Lead: quem faz no time Plataforma' }),
    'Engenheiro'
  )
  await expect(list().getByText('Pronto para rodar')).toBeVisible()
  await expect
    .poll(async () => (await shares())[0].member_map)
    .toEqual({ [owner.engineer]: other.lead, [owner.lead]: other.engineer })

  const run = (
    await pamis.mcp('run_workflow', { workflow_id: id, team_id: other.team, input: 'oi' })
  ).run_id as number
  const removeTeam = async (): Promise<void> => {
    await list().getByRole('button', { name: 'Tirar o time Plataforma' }).click()
    const confirm = page.getByRole('dialog', { name: 'Tirar o time Plataforma deste workflow?' })
    await confirm.getByRole('button', { name: 'Tirar time' }).click()
  }
  await removeTeam()
  const refused = page.getByRole('dialog', { name: 'Não dá para tirar o time Plataforma' })
  await expect(refused).toContainText('tem execução deste workflow na fila, rodando ou parada')
  await refused.getByRole('button', { name: 'Entendi' }).click()
  await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run })
  await removeTeam()
  await expect(page.getByText('O time Plataforma não usa mais este workflow.')).toBeVisible()
  await expect(list().getByRole('listitem')).toHaveCount(1)
  expect(await shares()).toEqual([])
})

test('UI-WF-101 ligar time restrito a workflow de acesso total confirma antes', async () => {
  const owner = await seedTeam(pamis, agent, 'Squad Total')
  await seedTeam(pamis, agent, 'Squad Restrito')
  const id = await seedWorkflow(pamis, 'Total juntos', ecoGraph(agent), { team_id: owner.team })
  const page = await openEditor(pamis, id)
  const drawer = await openOptions(page)
  await drawer.getByRole('radio', { name: /^Acesso total/ }).click()
  await page
    .getByRole('dialog')
    .filter({ hasText: 'Dar acesso total a este workflow?' })
    .getByRole('button', { name: 'Dar acesso total' })
    .click()
  const list = drawer.getByRole('list', { name: 'Times que usam este workflow' })
  await drawer.getByRole('button', { name: 'Adicionar time' }).click()
  await page.getByRole('menuitem', { name: 'Squad Restrito' }).click()
  await expect(list.getByText(/^Este workflow não chama membros/)).toBeVisible()
  const ask = page.getByRole('dialog', { name: 'Dar acesso total ao time Squad Restrito?' })
  await list.getByRole('button', { name: 'Adicionar time' }).click()
  await ask.getByRole('button', { name: 'Voltar' }).click()
  await expect(ask).toHaveCount(0)
  expect((await graphOf(pamis, id)).shared_with).toEqual([])
  await list.getByRole('button', { name: 'Adicionar time' }).click()
  await ask.getByRole('button', { name: 'Dar acesso total' }).click()
  await expect(list.getByText('Pronto para rodar')).toBeVisible()
})

test('UI-WF-47 ferramentas permitidas: adicionar, erro e remover', async () => {
  const id = await seedWorkflow(pamis, 'Regras', line({ type: 'instrucao', prompt: 'PERMISSAO' }), {
    permission_mode: 'restrito'
  })
  const page = await openEditor(pamis, id)
  const drawer = await openOptions(page)
  await expect(drawer.getByText(/^Nenhuma ainda\./)).toBeVisible()
  const rule = drawer.getByRole('combobox', { name: 'Nova regra' })
  const rules = async (): Promise<string[]> =>
    ((await graphOf(pamis, id)).allowed_tools as Json[]).map((t) => t.rule)

  await rule.fill('Bash(npm run lint:*)')
  await rule.press('Enter')
  const list = drawer.getByRole('list', { name: 'Ferramentas permitidas' })
  await expect(list.getByText('Bash(npm run lint:*)')).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(rules).toEqual(['Bash(npm run lint:*)'])

  await rule.fill('Bash(npm run lint:*)')
  await expect(drawer.getByRole('alert')).toBeVisible()
  await rule.press('Enter')
  await rule.fill('-Bash')
  await expect(drawer.getByRole('alert')).toBeVisible()
  await rule.press('Enter')
  await expect(list.getByRole('listitem')).toHaveCount(1)

  await drawer.getByRole('button', { name: 'Remover Bash(npm run lint:*)' }).click()
  await expect(
    page.getByText('Regra removida. Se um passo precisar dela, ele pede de novo no Feed.')
  ).toBeVisible()
  await expect(saved(page)).toHaveText('Salvo')
  await expect.poll(rules).toEqual([])
  await closeOptions(page)
})

test('UI-WF-48 nó Comando: paleta, cartão e painel com comando, tempo limite e saída', async () => {
  const id = await newWorkflow(pamis, 'Comando')
  const page = await openEditor(pamis, id)
  await addFromPalette(page, 'Comando', /^Comando /)
  const card = canvasOf(page).getByLabel(/^Comando: Comando( · |$)/)
  await expect(card).toContainText('Sem comando')
  await expect(card).toContainText('Até 10 min · sem modelo')
  await expect(card).toContainText(/\{\{no\.n\d+\.saida\}\}/)
  const props = propsOf(page)
  await expect(props.getByText('Roda sem modelo: não gasta tokens.')).toBeVisible()
  await expect(props.getByText('Roda na pasta da execução:')).toBeVisible()
  await expect(props.getByText('Comando que apaga pede confirmação')).toBeVisible()

  await props.getByRole('textbox', { name: 'Comando' }).fill('rm -rf dist && npm run build')
  await expect(props.getByText('Este comando apaga ou reescreve')).toBeVisible()
  await props.getByRole('spinbutton', { name: 'Tempo limite em minutos' }).fill('15')
  const output = props.getByRole('textbox', { name: 'Nome da variável que recebe a saída' })
  await output.fill('Build X')
  await expect(props.getByText('Use só letras minúsculas, números e hífen.')).toBeVisible()
  await output.fill('build')
  await expect(card).toContainText('{{no.build.saida}}')
  await expect(card).toContainText('Até 15 min · sem modelo')
  await expect(saved(page)).toHaveText('Salvo')
  await expect
    .poll(async () =>
      ((await graphOf(pamis, id)).graph.nodes as Json[]).find((n) => n.type === 'comando')
    )
    .toMatchObject({
      command: 'rm -rf dist && npm run build',
      timeout_minutes: 15,
      output_var: 'build'
    })
})
