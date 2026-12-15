import { expect, test } from '@playwright/test'
import { choose, setupPamis, type Json, type Pamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()

async function project(app: Pamis, name: string, fields: Json = {}): Promise<number> {
  const created = await app.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name,
    fields
  })
  return created.created.id as number
}

const tab = (label: string): ReturnType<Pamis['page']['getByRole']> =>
  pamis.page.getByRole('tab', { name: new RegExp(`^${label}`) })

test('lista conta por status, avisa do projeto ativo sem próxima ação e filtra só esses', async () => {
  const { page } = pamis
  await project(pamis, 'Reforma da cozinha', { outcome: 'Cozinha pronta para usar' })
  const feita = await createTask(pamis, 'Comprar os azulejos', {
    status: 'proximas',
    project: 'Reforma da cozinha'
  })
  await pamis.mcp('update_task', { id: feita, status: 'finalizada' })
  await createTask(pamis, 'Contratar o pedreiro', {
    status: 'proximas',
    project: 'Reforma da cozinha'
  })
  await project(pamis, 'Viagem ao Chile')
  await createTask(pamis, 'Pesquisar passagens', { status: 'inbox', project: 'Viagem ao Chile' })
  await project(pamis, 'Curso de piano', { status: 'someday' })

  await pamis.goto('/projects', 'Projetos')
  await expect(tab('Ativos')).toHaveAttribute('aria-selected', 'true')
  await expect(tab('Ativos')).toHaveText(/2$/)
  await expect(tab('Someday')).toHaveText(/1$/)
  await expect(tab('Todos')).toHaveText(/3$/)

  const cozinha = page.locator('.ant-card').filter({ hasText: 'Reforma da cozinha' })
  await expect(cozinha).toContainText('Cozinha pronta para usar')
  await expect(cozinha).toContainText('1/2')
  await expect(cozinha).toContainText('Contratar o pedreiro')
  await expect(page.locator('.ant-card').filter({ hasText: 'Viagem ao Chile' })).toContainText(
    'Sem próxima ação'
  )

  await expect(page.getByText('1 projeto ativo está sem próxima ação.')).toBeVisible()
  await page.getByRole('button', { name: 'Mostrar só esses' }).click()
  await expect(page.getByRole('link', { name: 'Viagem ao Chile' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Reforma da cozinha' })).toBeHidden()
  await page.getByRole('button', { name: 'Mostrar todos' }).click()

  await page.getByRole('textbox', { name: 'Buscar projetos' }).fill('cozinha')
  await expect(page.getByRole('link', { name: 'Reforma da cozinha' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Viagem ao Chile' })).toBeHidden()
  await page.getByRole('textbox', { name: 'Buscar projetos' }).fill('')
})

test('Novo projeto cria e abre o projeto; adicionar tarefa nele cria em Próximas', async () => {
  const { page } = pamis
  await pamis.goto('/projects', 'Projetos')
  await page.getByRole('button', { name: 'Novo projeto' }).click()
  const modal = page.getByRole('dialog', { name: 'Novo projeto' })
  await modal.getByRole('textbox', { name: 'Nome' }).fill('Lançar o podcast')
  await modal.getByRole('textbox', { name: 'Resultado desejado' }).fill('Primeiro episódio no ar')
  await modal.getByRole('button', { name: 'Criar projeto' }).click()

  await expect(page).toHaveURL(/#\/project\/\d+$/)
  const id = Number(/project\/(\d+)/.exec(page.url())?.[1])
  expect(pamis.sql('SELECT name, outcome, status FROM projects WHERE id = ?', id)).toEqual([
    { name: 'Lançar o podcast', outcome: 'Primeiro episódio no ar', status: 'active' }
  ])

  const add = page.getByRole('textbox', { name: 'Adicionar tarefa ao projeto' })
  await add.fill('Gravar o episódio piloto')
  await add.press('Enter')
  await expect(page.getByText('Tarefa criada em Lançar o podcast')).toBeVisible()
  await expect(add).toHaveValue('')
  expect(
    pamis.sql(
      'SELECT status FROM tasks WHERE project_id = ? AND name = ?',
      id,
      'Gravar o episódio piloto'
    )
  ).toEqual([{ status: 'proximas' }])
  await expect(page.getByRole('link', { name: 'Gravar o episódio piloto' }).first()).toBeVisible()
  await expect(page.getByText('0 de 1 tarefas')).toBeVisible()
})

test('marco criado pela tela conta as tarefas feitas/total e é concluído quando todas fecham', async () => {
  const { page } = pamis
  const id = await project(pamis, 'Mudança de apartamento')
  await pamis.goto(`/project/${id}`, 'Projeto')
  await page.getByRole('button', { name: 'Novo marco' }).first().click()
  const modal = page.getByRole('dialog', { name: 'Novo marco' })
  await modal.getByRole('textbox', { name: 'Nome' }).fill('Caixas prontas')
  await modal.getByRole('button', { name: 'Criar marco' }).click()
  await expect(page.getByText('Marco criado')).toBeVisible()
  await expect(page.getByText('Nenhuma tarefa neste marco')).toBeVisible()
  const [milestone] = pamis.sql('SELECT id, kind FROM project_milestones WHERE project_id = ?', id)
  expect(milestone.kind).toBe('desenvolvimento')

  const a = await createTask(pamis, 'Comprar caixas', {
    status: 'proximas',
    project: id,
    milestone: milestone.id
  })
  const b = await createTask(pamis, 'Embalar a louça', {
    status: 'proximas',
    project: id,
    milestone: milestone.id
  })
  await pamis.mcp('update_task', { id: a, status: 'finalizada' })
  await expect(page.getByRole('progressbar', { name: '1 de 2 tarefas' })).toBeVisible()
  await expect(page.getByText('1 de 2 tarefas', { exact: true })).toBeVisible()

  await pamis.mcp('update_task', { id: b, status: 'finalizada' })
  await expect(page.getByText('Todas as tarefas feitas.')).toBeVisible()
  await page.getByRole('button', { name: 'Concluir marco', exact: true }).last().click()
  await expect(page.getByText('Marco concluído')).toBeVisible()
  expect(
    pamis.sql('SELECT done_at FROM project_milestones WHERE id = ?', milestone.id)[0].done_at
  ).not.toBeNull()
  await expect(page.getByRole('button', { name: 'Reabrir marco' })).toBeVisible()
})

async function kanbanProject(name: string): Promise<{ livre: number; bloqueada: number }> {
  const id = await project(pamis, name)
  const livre = await createTask(pamis, 'Fotografar os pães', { status: 'inbox', project: id })
  const bloqueada = await createTask(pamis, 'Publicar o cardápio', {
    status: 'proximas',
    project: id
  })
  const antes = await createTask(pamis, 'Fechar os preços', { status: 'inbox', project: id })
  await pamis.mcp('task_dependencies', { action: 'add', task_id: bloqueada, depends_on_id: antes })
  await pamis.goto(`/project/${id}`, 'Projeto')
  await pamis.page.getByRole('radiogroup', { name: 'Visão' }).getByText('Kanban').click()
  await expect(
    pamis.page.getByText('Arraste um card para outra coluna para mudar o status.')
  ).toBeVisible()
  return { livre, bloqueada }
}

/** Espaço pega o card, seta → leva à próxima coluna, espaço solta (o leitor de tela anuncia cada passo). */
async function moveRight(name: string, from: string, to: string): Promise<void> {
  const { page } = pamis
  const announced = (text: string): Promise<void> =>
    expect(page.getByRole('status').filter({ hasText: text })).toBeAttached()
  await page.locator('[data-kanban-card]').filter({ hasText: name }).focus()
  await page.keyboard.press('Space')
  await announced(`Sobre a coluna ${from}.`)
  await page.keyboard.press('ArrowRight')
  await announced(`Sobre a coluna ${to}.`)
  await page.keyboard.press('Space')
}

test('[UI-602] Kanban do projeto: espaço, seta e espaço mudam o status; a bloqueada não entra em Executando', async () => {
  const { page } = pamis
  const { livre, bloqueada } = await kanbanProject('Site da padaria')

  await moveRight('Fotografar os pães', 'Inbox', 'Aguardando')
  await expect(page.getByText('Movida para Aguardando')).toBeVisible()
  expect(pamis.sql('SELECT status FROM tasks WHERE id = ?', livre)[0].status).toBe('aguardando')

  await moveRight('Publicar o cardápio', 'Próximas', 'Executando')
  await expect(page.locator('.ant-message-error')).toContainText(
    'Tarefa bloqueada por dependências não concluídas'
  )
  expect(pamis.sql('SELECT status FROM tasks WHERE id = ?', bloqueada)[0].status).toBe('proximas')
})

test('Sequência: adicionar, subir, arrastar pelo teclado e tirar gravam a ordem; a próxima ação acompanha', async () => {
  const { page } = pamis
  const id = await project(pamis, 'Horta no quintal')
  const epico = await createTask(pamis, 'Montar os canteiros', {
    project: id,
    subtasks: [{ name: 'Comprar tábuas' }, { name: 'Medir o terreno' }]
  })
  const plantar = await createTask(pamis, 'Plantar as mudas', { project: id })
  const regar = await createTask(pamis, 'Instalar a irrigação', { project: id })
  const order = (): number[] =>
    pamis
      .sql(
        'SELECT id FROM tasks WHERE project_id = ? AND parent_task_id IS NULL AND sequence IS NOT NULL ORDER BY sequence',
        id
      )
      .map((row) => row.id as number)
  const button = (name: string): ReturnType<typeof page.getByRole> =>
    page.getByRole('button', { name, exact: true })
  const announced = (text: string): Promise<void> =>
    expect(page.getByRole('status').filter({ hasText: text })).toBeAttached()

  await pamis.goto(`/project/${id}`, 'Projeto')
  await page.getByRole('radiogroup', { name: 'Visão' }).getByText('Sequência').click()
  await expect(page.getByText('Nenhuma tarefa na sequência.')).toBeVisible()
  await button('Adicionar Plantar as mudas ao fim da sequência').click()
  await expect.poll(order).toEqual([plantar])
  await expect(button('Tirar Plantar as mudas da sequência')).toBeVisible()
  await button('Adicionar Montar os canteiros ao fim da sequência').click()
  await expect.poll(order).toEqual([plantar, epico])
  await expect(button('Tirar Montar os canteiros da sequência')).toBeVisible()
  await button('Adicionar Instalar a irrigação ao fim da sequência').click()
  await expect.poll(order).toEqual([plantar, epico, regar])
  await expect(button('Tirar Instalar a irrigação da sequência')).toBeVisible()

  await button('Subir Montar os canteiros').click()
  await expect.poll(order).toEqual([epico, plantar, regar])
  const card = page.locator('.ant-card').filter({ hasText: 'Escolher outra tarefa como próxima' })
  await expect(card).toContainText('Montar os canteiros')
  await expect(card).toContainText('Passo 1/2')
  await expect(card).toContainText('Comprar tábuas')

  await button('Abrir os passos de Montar os canteiros').click()
  await button('Subir Medir o terreno').click()
  await expect(card).toContainText('Medir o terreno')

  await button('Arrastar Instalar a irrigação para reordenar').focus()
  await page.keyboard.press('Space')
  await announced('Sobre a posição 3 de 3.')
  await page.keyboard.press('ArrowUp')
  await announced('Sobre a posição 2 de 3.')
  await page.keyboard.press('Space')
  await expect.poll(order).toEqual([epico, regar, plantar])

  await button('Tirar Instalar a irrigação da sequência').click()
  await expect.poll(order).toEqual([epico, plantar])
  await pamis.mcp('update_task', { id: epico, status: 'finalizada' })
  await expect(card).toContainText('Plantar as mudas')
})

test('Relações: subtarefas numeradas mudam de ordem e a nova entra no fim', async () => {
  const { page } = pamis
  const epico = await createTask(pamis, 'Organizar a festa', {
    subtasks: [{ name: 'Enviar convites' }, { name: 'Fechar a lista' }]
  })
  const names = (): string[] =>
    pamis
      .sql(
        'SELECT name FROM tasks WHERE parent_task_id = ? ORDER BY sequence IS NULL, sequence, id',
        epico
      )
      .map((row) => row.name as string)
  await pamis.goto(`/task/${epico}`, 'Tarefa')
  await page.getByText('Relações').first().click()
  await page.getByRole('button', { name: 'Subir Fechar a lista' }).click()
  await expect.poll(names).toEqual(['Fechar a lista', 'Enviar convites'])
  await page.getByRole('button', { name: 'Nova subtarefa' }).click()
  await page.getByRole('textbox', { name: 'Nome da subtarefa' }).fill('Comprar o bolo')
  await page.getByRole('textbox', { name: 'Nome da subtarefa' }).press('Enter')
  const rows = page
    .getByRole('list', { name: 'Subtarefas na ordem de execução' })
    .getByRole('listitem')
  await expect(rows).toHaveText([/^1Fechar a lista/, /^2Enviar convites/, /^3Comprar o bolo/])
})

test('Relações: a subtarefa troca de tarefa pai, e a recusa do main aparece na tela', async () => {
  const { page } = pamis
  const antiga = await createTask(pamis, 'Reformar a cozinha de casa')
  const pia = await createTask(pamis, 'Trocar a pia', { parent_task_id: antiga })
  const nova = await createTask(pamis, 'Reformar o banheiro', {
    subtasks: [{ name: 'Trocar o chuveiro' }]
  })
  const compra = await createTask(pamis, 'Comprar o material da obra')
  const feita = await createTask(pamis, 'Reformar a varanda')
  await pamis.mcp('update_task', { id: feita, status: 'finalizada' })
  await pamis.mcp('task_dependencies', { action: 'add', task_id: pia, depends_on_id: compra })
  const parentId = (): number =>
    pamis.sql('SELECT parent_task_id FROM tasks WHERE id = ?', pia)[0].parent_task_id

  await pamis.goto(`/task/${pia}`, 'Tarefa')
  await page.getByText('Relações').first().click()
  const picker = page.getByRole('combobox', { name: 'Trocar a tarefa pai' })

  await picker.click()
  await picker.fill('Reformar')
  const options = page.getByRole('listbox').locator('..')
  await expect(options.getByTitle('Reformar o banheiro', { exact: true })).toBeVisible()
  await expect(options.getByTitle('Reformar a varanda', { exact: true })).toHaveCount(0)
  await expect(options.getByTitle('Reformar a cozinha de casa', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await choose(page, picker, 'Comprar o material da obra')
  await expect(page.getByText(/Há uma dependência entre a tarefa/)).toBeVisible()
  expect(parentId()).toBe(antiga)

  await choose(page, picker, 'Reformar o banheiro')
  await expect(page.getByText('Tarefa pai trocada')).toBeVisible()
  expect(parentId()).toBe(nova)
  await expect(page.locator(`a[href="#/task/${nova}"]`).first()).toBeVisible()
  await expect(page.locator(`a[href="#/task/${antiga}"]`)).toHaveCount(0)
})
