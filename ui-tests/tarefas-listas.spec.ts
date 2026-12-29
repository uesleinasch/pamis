import { expect, test, type Locator } from '@playwright/test'
import { choose, setupPamis, until, type Pamis } from './app'
import { createTask } from './mcp-extra'

const today = (): string => {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const tab = (pamis: Pamis, label: string): Locator =>
  pamis.page.getByRole('tab', { name: new RegExp(`^${label}`) })

const rowNames = (pamis: Pamis): Promise<string[]> =>
  pamis.page.locator('tbody tr a[href^="#/task/"]').allInnerTexts()

const statusOf = (pamis: Pamis, id: number): string =>
  pamis.sql('SELECT status FROM tasks WHERE id = ?', id)[0].status

test.describe('abas, busca e ações em massa', () => {
  const pamis = setupPamis()

  test('abas contam por status no SQL; a busca recalcula os contadores e o vazio oferece limpar', async () => {
    const { page } = pamis
    await createTask(pamis, 'Ligar para o contador', { status: 'inbox' })
    await createTask(pamis, 'Revisar contrato de aluguel', { status: 'inbox' })
    await createTask(pamis, 'Escrever relatório trimestral', { status: 'proximas' })
    await createTask(pamis, 'Enviar relatório ao financeiro', { status: 'proximas' })
    await createTask(pamis, 'Comprar toner', { status: 'proximas' })
    await createTask(pamis, 'Resposta do jurídico', {
      status: 'aguardando',
      waiting_for: 'Jurídico'
    })
    await createTask(pamis, 'Aprender violão', { status: 'someday' })

    await pamis.goto('/', 'Tarefas')
    await expect(tab(pamis, 'Inbox')).toHaveAttribute('aria-selected', 'true')
    await expect(tab(pamis, 'Inbox')).toHaveText(/2$/)
    await expect(tab(pamis, 'Próximas')).toHaveText(/3$/)
    await expect(tab(pamis, 'Aguardando')).toHaveText(/1$/)
    await expect(tab(pamis, 'Someday')).toHaveText(/1$/)
    await expect(tab(pamis, 'Todas')).toHaveText(/7$/)
    await expect(page.getByText('2 itens para processar.')).toBeVisible()
    expect((await rowNames(pamis)).sort()).toEqual([
      'Ligar para o contador',
      'Revisar contrato de aluguel'
    ])

    await page.getByRole('textbox', { name: 'Buscar tarefas' }).fill('relatório')
    await expect(tab(pamis, 'Próximas')).toHaveText(/2$/)
    await expect(tab(pamis, 'Inbox')).toHaveText(/0$/)
    await expect(page.getByText('Nenhuma tarefa com esses filtros.')).toBeVisible()

    await tab(pamis, 'Próximas').click()
    await until('só as duas com relatório', async () => (await rowNames(pamis)).length === 2)
    expect((await rowNames(pamis)).sort()).toEqual([
      'Enviar relatório ao financeiro',
      'Escrever relatório trimestral'
    ])

    await page.getByRole('textbox', { name: 'Buscar tarefas' }).fill('xyz inexistente')
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await expect(page.getByRole('textbox', { name: 'Buscar tarefas' })).toHaveValue('')
    await until('as três próximas de volta', async () => (await rowNames(pamis)).length === 3)
  })

  test('marcar como em massa move as tarefas e recusa Executando com uma bloqueada na seleção', async () => {
    const { page } = pamis
    const release = await createTask(pamis, 'Publicar a release 2.0', { status: 'proximas' })
    const regressao = await createTask(pamis, 'Rodar testes de regressão', {
      status: 'proximas'
    })
    await pamis.mcp('task_dependencies', {
      action: 'add',
      task_id: release,
      depends_on_id: regressao
    })

    await pamis.goto('/', 'Tarefas')
    await tab(pamis, 'Próximas').click()
    await page.getByRole('checkbox', { name: 'Selecionar Publicar a release 2.0' }).check()
    await page.getByRole('checkbox', { name: 'Selecionar Rodar testes de regressão' }).check()
    await expect(page.getByText('2 selecionadas')).toBeVisible()

    await page.getByRole('combobox', { name: 'Marcar como' }).click()
    const executando = page.locator('.ant-select-dropdown:visible .ant-select-item-option', {
      hasText: 'Executando'
    })
    await expect(executando).toHaveClass(/ant-select-item-option-disabled/)
    await page.keyboard.press('Escape')

    await choose(page, page.getByRole('combobox', { name: 'Marcar como' }), 'Aguardando')
    await expect(page.getByText('2 tarefas marcadas como Aguardando')).toBeVisible()
    expect(statusOf(pamis, release)).toBe('aguardando')
    expect(statusOf(pamis, regressao)).toBe('aguardando')
    await expect(page.getByText('2 selecionadas')).toBeHidden()
    await expect(tab(pamis, 'Aguardando')).toHaveText(/3$/)
  })

  test('botão Hoje põe e tira a tarefa do plano de hoje, e o plano mostra a tarefa', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Pagar o boleto do condomínio', { status: 'proximas' })
    await pamis.goto('/', 'Tarefas')
    await tab(pamis, 'Próximas').click()
    const row = page.getByRole('row').filter({ hasText: 'Pagar o boleto do condomínio' })
    await row.getByRole('button', { name: 'Hoje' }).click()
    await expect(page.getByText('No plano de hoje')).toBeVisible()
    expect(pamis.sql('SELECT scheduled_date FROM tasks WHERE id = ?', id)[0].scheduled_date).toBe(
      today()
    )
    await expect(row.getByRole('button', { name: 'Hoje' })).toHaveAttribute('aria-pressed', 'true')

    await pamis.goto('/today', 'Hoje')
    await expect(page.getByRole('link', { name: 'Pagar o boleto do condomínio' })).toBeVisible()

    await pamis.goto('/', 'Tarefas')
    await row.getByRole('button', { name: 'Hoje' }).click()
    await expect(page.getByText('Fora do plano de hoje')).toBeVisible()
    expect(
      pamis.sql('SELECT scheduled_date FROM tasks WHERE id = ?', id)[0].scheduled_date
    ).toBeNull()
  })
})

test.describe('paginação, filtros, agrupamento e preferências', () => {
  const pamis = setupPamis()

  test('carregar mais busca a próxima página no SQL e selecionar todas arquiva as carregadas', async () => {
    const { page } = pamis
    const ids: number[] = []
    for (let i = 1; i <= 35; i++) {
      ids.push(
        await createTask(pamis, `Ideia ${String(i).padStart(2, '0')}`, { status: 'someday' })
      )
    }
    await pamis.goto('/', 'Tarefas')
    await tab(pamis, 'Someday').click()
    await until('a primeira página', async () => (await rowNames(pamis)).length === 30)
    const sentinel = page.getByText('Carregando mais 5 tarefas')
    await expect(sentinel).toBeAttached()

    await sentinel.scrollIntoViewIfNeeded()
    await until('a segunda página', async () => (await rowNames(pamis)).length === 35)
    await expect(sentinel).toBeHidden()

    await page.getByRole('checkbox', { name: 'Selecionar Ideia 01' }).check()
    await page.getByRole('button', { name: 'Selecionar todas (35)' }).click()
    await expect(page.getByText('35 selecionadas')).toBeVisible()
    await page.getByRole('button', { name: 'Arquivar', exact: true }).click()
    await expect(page.getByText('35 tarefas arquivadas')).toBeVisible()
    await expect(page.getByText('Nenhuma tarefa aqui.')).toBeVisible()
    const archived = pamis.sql(
      `SELECT COUNT(*) AS n FROM tasks WHERE is_archived = 1 AND id IN (${ids.join(',')})`
    )[0].n
    expect(archived).toBe(35)
  })

  test('projeto criado pelo MCP com a lista aberta entra no filtro; filtro e ordem por prazo vêm do SQL; agrupar por projeto mostra os grupos', async () => {
    const { page } = pamis
    await pamis.goto('/', 'Tarefas')
    await tab(pamis, 'Próximas').click()
    await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Site novo' })
    await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Mudança' })
    await createTask(pamis, 'Publicar o blog', {
      status: 'proximas',
      project: 'Site novo',
      due_date: '2031-05-20'
    })
    await createTask(pamis, 'Escolher o domínio', {
      status: 'proximas',
      project: 'Site novo',
      due_date: '2031-05-10'
    })
    await createTask(pamis, 'Escrever a página Sobre', { status: 'proximas', project: 'Site novo' })
    await createTask(pamis, 'Encaixotar os livros', { status: 'proximas', project: 'Mudança' })
    await until('as quatro na lista', async () => (await rowNames(pamis)).length === 4)

    await page.getByRole('button', { name: 'Filtros' }).click()
    await choose(page, page.getByRole('combobox', { name: 'Projeto' }), 'Site novo')
    await choose(page, page.getByRole('combobox', { name: 'Ordenar' }), 'Ordenar por prazo')
    await expect(page.getByText('Mostrando 3 de')).toBeVisible()
    await until(
      'a ordem por prazo',
      async () =>
        JSON.stringify(await rowNames(pamis)) ===
        JSON.stringify(['Escolher o domínio', 'Publicar o blog', 'Escrever a página Sobre'])
    )
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await page.keyboard.press('Escape')
    await until('as quatro de volta', async () => (await rowNames(pamis)).length === 4)

    await choose(page, page.getByRole('combobox', { name: 'Agrupar' }), 'Agrupar por projeto')
    const groups = page.locator('tr.ct-table-grouprow')
    await expect(groups.filter({ hasText: 'Site novo' })).toContainText('3')
    await expect(groups.filter({ hasText: 'Mudança' })).toContainText('1')
    await groups
      .filter({ hasText: 'Site novo' })
      .getByRole('button', { name: 'Selecionar grupo' })
      .click()
    await expect(page.getByText('3 selecionadas')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar', exact: true }).click()
    await choose(page, page.getByRole('combobox', { name: 'Agrupar' }), 'Sem agrupamento')
  })

  test('aba e visão escolhidas voltam depois de reabrir o app', async () => {
    const { page } = pamis
    await createTask(pamis, 'Organizar a garagem', { status: 'aguardando' })
    await pamis.goto('/', 'Tarefas')
    await tab(pamis, 'Aguardando').click()
    await page.getByRole('radiogroup', { name: 'Visão' }).getByText('Cards').click()
    await expect(page.getByRole('link', { name: 'Organizar a garagem' })).toBeVisible()
    expect(await page.locator('tbody tr').count()).toBe(0)

    await pamis.restart()
    await pamis.goto('/', 'Tarefas')
    await expect(tab(pamis, 'Aguardando')).toHaveAttribute('aria-selected', 'true')
    await expect(pamis.page.getByRole('link', { name: 'Organizar a garagem' })).toBeVisible()
    expect(await pamis.page.locator('tbody tr').count()).toBe(0)
  })
})
