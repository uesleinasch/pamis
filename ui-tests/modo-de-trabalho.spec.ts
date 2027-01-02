import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { choose, setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()
const mode = (table: 'tasks' | 'projects', id: number): unknown =>
  JSON.parse(
    (pamis.sql(`SELECT work_mode FROM ${table} WHERE id = ?`, id)[0].work_mode as string) ?? 'null'
  )

test('o modo do projeto chega à tarefa, que troca, volta a herdar e define o modelo da subtarefa', async () => {
  const { page } = pamis
  const project = (
    await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Pamis' })
  ).created.id as number
  const id = await createTask(pamis, 'Trocar o motor', {
    project: 'Pamis',
    subtasks: [{ name: 'Medir a peça' }]
  })
  const pill = page.getByRole('button', { name: /^Modo de trabalho/ })
  const dialog = page.getByRole('dialog', { name: 'Modo de trabalho' })
  const model = dialog.getByRole('combobox', { name: 'Modelo de implementação' })

  await pamis.goto(`/project/${project}`, 'Projeto')
  await pill.click()
  await dialog.getByRole('switch', { name: 'Usar subagentes' }).click()
  await expect(dialog.getByRole('spinbutton')).toHaveValue('3')
  await choose(page, dialog.getByRole('combobox', { name: 'Método de trabalho' }), 'TDD')
  await expect.poll(() => mode('projects', project)).toEqual({ subagents: true, method: 'tdd' })
  await expect(dialog.getByRole('button', { name: /^Voltar a herdar/ })).toHaveCount(0)

  await pamis.goto(`/task/${id}`, 'Tarefa')
  await expect(pill).toHaveText(/TDD · 3 subagentes$/)
  await pill.click()
  await expect(dialog.getByText('do projeto')).toHaveCount(2)
  await dialog.getByRole('switch', { name: 'Usar subagentes' }).click()
  await expect.poll(() => mode('tasks', id)).toEqual({ subagents: false })
  await dialog.getByRole('button', { name: 'Voltar a herdar: Usar subagentes' }).click()
  await expect.poll(() => mode('tasks', id)).toBeNull()

  await model.fill('opus')
  await model.blur()
  await expect(page.getByText('Informe o modelo com a versão')).toBeVisible()
  await expect(model).toHaveValue('')
  expect(mode('tasks', id)).toBeNull()
  await model.fill('Opus 5.6')
  await model.blur()
  await expect.poll(() => mode('tasks', id)).toEqual({ model: 'claude-opus-5-6' })

  await model.fill('Opus 5.5')
  await dialog.getByRole('switch', { name: 'Trabalho paralelo' }).click()
  await expect.poll(() => mode('tasks', id)).toEqual({ model: 'claude-opus-5-5', parallel: true })
  await model.fill('')
  await model.blur()
  await expect.poll(() => mode('tasks', id)).toEqual({ parallel: true })
  await model.fill('Opus 5.6')
  await model.blur()
  await expect.poll(() => mode('tasks', id)).toEqual({ model: 'claude-opus-5-6', parallel: true })
  await page.keyboard.press('Escape')
  await page.getByRole('heading').first().click()

  await page.getByText('Relações').first().click()
  await page.getByRole('button', { name: 'Modelo de Medir a peça: Opus 5.6' }).click()
  await page.getByRole('menuitem', { name: 'Sonnet 5.6' }).click()
  await expect(
    page.getByRole('button', { name: 'Modelo de Medir a peça: Sonnet 5.6' })
  ).toBeVisible()
  const sub = pamis.sql('SELECT id FROM tasks WHERE parent_task_id = ?', id)[0].id as number
  expect(mode('tasks', sub)).toEqual({ model: 'claude-sonnet-5-6' })
})

test('o Portal ligado no projeto chega à tarefa junto do método, e a tarefa pode desligar', async () => {
  const { page } = pamis
  const project = (
    await pamis.mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Garagem',
      fields: { work_mode: { method: 'tdd' } }
    })
  ).created.id as number
  const id = await createTask(pamis, 'Trocar o pneu', { project: 'Garagem' })
  const pill = page.getByRole('button', { name: /^Modo de trabalho/ })
  const dialog = page.getByRole('dialog', { name: 'Modo de trabalho' })
  const portal = dialog.getByRole('switch', { name: 'Portal' })

  await pamis.goto(`/project/${project}`, 'Projeto')
  await pill.click()
  await expect(portal).not.toBeChecked()
  await portal.click()
  await expect.poll(() => mode('projects', project)).toEqual({ portal: true, method: 'tdd' })

  await pamis.goto(`/task/${id}`, 'Tarefa')
  await expect(pill).toHaveText(/TDD · Portal$/)
  await pill.click()
  await expect(portal).toBeChecked()
  await portal.click()
  await expect.poll(() => mode('tasks', id)).toEqual({ portal: false })
  await dialog.getByRole('button', { name: 'Voltar a herdar: Portal' }).click()
  await expect.poll(() => mode('tasks', id)).toBeNull()
  await expect(portal).toBeChecked()
})

test('a subtarefa criada pela tela herda do projeto da tarefa pai; apagar o modelo herdado o mantém', async () => {
  const { page } = pamis
  await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Oficina',
    fields: { work_mode: { model: 'Opus 5.5' } }
  })
  const id = await createTask(pamis, 'Trocar o óleo', { project: 'Oficina' })
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByText('Relações').first().click()
  await page.getByRole('button', { name: 'Nova subtarefa' }).click()
  await page.getByRole('textbox', { name: 'Nome da subtarefa' }).fill('Comprar o filtro')
  await page.getByRole('textbox', { name: 'Nome da subtarefa' }).press('Enter')
  await expect(
    page.getByRole('button', { name: 'Modelo de Comprar o filtro: Opus 5.5' })
  ).toBeVisible()
  await page.getByRole('link', { name: 'Comprar o filtro' }).click()

  const pill = page.getByRole('button', { name: /^Modo de trabalho/ })
  await expect(pill).toHaveText(/Opus 5\.5$/)
  await pill.click()
  const model = page.getByRole('combobox', { name: 'Modelo de implementação' })
  await model.fill('')
  await model.blur()
  await expect(model).toHaveValue('Opus 5.5')
})

test('o modelo de planejamento é gravado na tarefa e a pílula mostra os dois', async () => {
  const { page } = pamis
  await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Dois modelos',
    fields: { work_mode: { model: 'Opus 5.6' } }
  })
  const id = await createTask(pamis, 'Planejar e fazer', { project: 'Dois modelos' })
  await pamis.goto(`/task/${id}`, 'Tarefa')
  const pill = page.getByRole('button', { name: /^Modo de trabalho/ })
  await pill.click()
  const dialog = page.getByRole('dialog', { name: 'Modo de trabalho' })
  const plan = dialog.getByRole('combobox', { name: 'Modelo de planejamento' })
  await plan.fill('Fable 5.2')
  await plan.blur()
  await expect.poll(() => mode('tasks', id)).toEqual({ plan_model: 'claude-fable-5-2' })
  await expect(pill).toHaveText(/planeja em Fable 5\.2 · implementa em Opus 5\.6$/)
  await dialog.getByRole('button', { name: 'Voltar a herdar: Modelo de planejamento' }).click()
  await expect.poll(() => mode('tasks', id)).toBeNull()
  await expect(pill).toHaveText(/Opus 5\.6$/)
})

test('avisa da outra tarefa em andamento no mesmo diretório e liga o trabalho paralelo', async () => {
  const { page } = pamis
  const working_dir = join(pamis.dir, 'motor')
  mkdirSync(working_dir)
  const other = await createTask(pamis, 'Pintar o motor', { working_dir, status: 'executando' })
  const id = await createTask(pamis, 'Montar o motor', { working_dir })
  const started = await pamis.mcp('work_session', { action: 'start', task_id: id })
  expect(started.same_repo_tasks.tasks).toMatchObject([{ id: other, same_dir: true }])

  await pamis.goto(`/task/${id}`, 'Tarefa')
  const warning = page
    .getByRole('alert')
    .filter({ hasText: 'Outra tarefa está em andamento neste diretório' })
  await expect(warning).toContainText(`#${other} Pintar o motor`)
  await pamis.failIpc('task:update', 'Falha de teste')
  await warning.getByRole('button', { name: 'Trabalhar em paralelo' }).click()
  await expect(page.getByText('Falha de teste')).toBeVisible()
  await expect(page.getByText('Trabalho paralelo ligado nesta tarefa')).toHaveCount(0)
  await pamis.restoreIpc('task:update')
  await warning.getByRole('button', { name: 'Trabalhar em paralelo' }).click()
  await expect(warning).toBeHidden()
  expect(mode('tasks', id)).toEqual({ parallel: true })
  const again = await pamis.mcp('work_session', { action: 'start', task_id: id })
  expect(again).not.toHaveProperty('same_repo_tasks')
})

test('no trabalho paralelo, a subtarefa diz se está livre e o Ambiente mostra o worktree', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Reformar a garagem', {
    work_mode: { parallel: true },
    subtasks: [{ name: 'Pintar a parede' }, { name: 'Montar a estante' }]
  })
  const [first, second] = pamis
    .sql('SELECT id FROM tasks WHERE parent_task_id = ? ORDER BY id', id)
    .map((row) => row.id as number)
  await pamis.mcp('task_dependencies', { action: 'add', task_id: second, depends_on_id: first })

  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByText('Relações').first().click()
  await expect(page.getByText('Livre', { exact: true })).toHaveCount(1)
  await expect(page.getByText('Espera a 1', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Concluir Pintar a parede' }).click()
  await expect(page.getByText('Espera a 1', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Livre', { exact: true })).toHaveCount(1)

  await page.getByText('Detalhes', { exact: true }).first().click()
  await expect(page.getByText('Criado quando o trabalho começar')).toBeVisible()
  await pamis.mcp('update_task', {
    id,
    worktree_dir: join(pamis.dir, 'worktrees', 'garagem'),
    git_branch: 'feature/garagem'
  })
  await expect(page.getByText('…/worktrees/garagem')).toBeVisible()
  await expect(page.getByText('feature/garagem')).toBeVisible()
})

test('limpar um modelo herdado mantém o herdado no campo', async () => {
  const { page } = pamis
  await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Com modelo',
    fields: { work_mode: { model: 'Opus 5.6' } }
  })
  const id = await createTask(pamis, 'Herda o modelo', { project: 'Com modelo' })
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByRole('button', { name: /^Modo de trabalho/ }).click()
  const model = page
    .getByRole('dialog', { name: 'Modo de trabalho' })
    .getByRole('combobox', { name: 'Modelo de implementação' })
  await expect(model).toHaveValue('Opus 5.6')

  await model.hover()
  await page.locator('.ant-select-auto-complete .ant-select-clear').click()
  await expect(model).toBeFocused()
  await expect(model).toHaveValue('Opus 5.6')
  expect(mode('tasks', id)).toBeNull()
})
