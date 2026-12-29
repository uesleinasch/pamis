import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis, type Pamis } from './app'
import { createTask } from './mcp-extra'
import { addSession, createStructure, daysAgo } from './sessoes'

async function pick(page: Page, select: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name: select, exact: true }).click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: new RegExp(`^${option}$`) })
    .click()
}

const names = (page: Page): Locator => page.locator('.ant-table-tbody a.ant-typography')
const row = (page: Page, name: string): Locator =>
  page.locator('.ant-table-tbody tr').filter({ hasText: name })

const archivedAt = (pamis: Pamis, name: string): string | null | undefined =>
  pamis.sql('SELECT archived_at FROM tasks WHERE name = ? AND is_archived = 1', name)[0]
    ?.archived_at

test.describe('arquivo', () => {
  const pamis = setupPamis()
  const ids: Record<string, number> = {}

  test.beforeAll(async () => {
    await createStructure(pamis, 'project', 'Cliente A', { color: '#ef4444' })
  })

  test.beforeEach(async () => {
    pamis.sql('DELETE FROM time_entries')
    pamis.sql('DELETE FROM tasks')
    const seed: [string, Record<string, unknown>, number][] = [
      ['Relatório Q1', { status: 'proximas', project: 'Cliente A' }, 800],
      ['Proposta antiga', { status: 'proximas', project: 'Cliente A' }, 400],
      ['Rascunho de post', { status: 'inbox' }, 10],
      ['Ideia de app', { status: 'someday' }, 60]
    ]
    for (const [name, extra] of seed) ids[name] = await createTask(pamis, name, extra)
    await addSession(pamis, ids['Relatório Q1'], daysAgo(820, 9), 120)
    await addSession(pamis, ids['Rascunho de post'], daysAgo(12, 9), 30)
    await pamis.mcp('update_task', { id: ids['Relatório Q1'], status: 'finalizada' })
    await createTask(pamis, 'Tarefa ativa', { status: 'proximas' })
    await pamis.mcp('bulk_update_tasks', { ids: Object.values(ids), archive: true })
    for (const [name, , days] of seed)
      pamis.sql(
        "UPDATE tasks SET archived_at = datetime('now', ?) WHERE id = ?",
        `-${days} days`,
        ids[name]
      )
    await pamis.goto('/', 'Tarefas')
    await pamis.goto('/archived', 'Arquivo')
  })

  test('topo soma o arquivo, avisa das de mais de um ano e a tabela agrupa por mês', async () => {
    const { page } = pamis
    await expect(page.getByText('4 tarefas · 2h 30min registradas')).toBeVisible()
    await expect(page.getByText('2 tarefas estão no arquivo há mais de um ano.')).toBeVisible()
    await expect(names(page)).toHaveText([
      'Rascunho de post',
      'Ideia de app',
      'Proposta antiga',
      'Relatório Q1'
    ])
    await expect(page.locator('.ct-table-grouprow')).toHaveCount(4)
    await expect(row(page, 'Relatório Q1')).toContainText('Finalizada')
    await expect(row(page, 'Relatório Q1')).toContainText('Cliente A')
    await expect(page.getByText('Tarefa ativa')).toHaveCount(0)

    await pick(page, 'Agrupar', 'Agrupar por projeto')
    const groups = page.locator('.ct-table-grouprow')
    await expect(groups).toHaveCount(2)
    await expect(groups.filter({ hasText: 'Cliente A' })).toContainText('2')
    await expect(groups.filter({ hasText: 'Sem projeto' })).toContainText('2')
  })

  test('busca por #id, projeto, status, data e ordem filtram no SQL; vazio oferece limpar', async () => {
    const { page } = pamis
    const search = page.getByLabel('Buscar no arquivo')
    await search.fill(`#${ids['Proposta antiga']}`)
    await expect(names(page)).toHaveText(['Proposta antiga'])
    await search.fill('')
    await expect(names(page)).toHaveCount(4)

    await pick(page, 'Projeto', 'Sem projeto')
    await expect(names(page)).toHaveText(['Rascunho de post', 'Ideia de app'])
    await pick(page, 'Arquivada em', 'Últimos 30 dias')
    await expect(names(page)).toHaveText(['Rascunho de post'])
    await pick(page, 'Status ao arquivar', 'Someday')
    await expect(page.getByText('Nenhuma tarefa arquivada com esses filtros.')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await expect(names(page)).toHaveCount(4)

    await pick(page, 'Status ao arquivar', 'Finalizada')
    await expect(names(page)).toHaveText(['Relatório Q1'])
    await pick(page, 'Status ao arquivar', 'Qualquer status')

    await pick(page, 'Agrupar', 'Sem agrupamento')
    await pick(page, 'Ordenar', 'Mais tempo registrado')
    await expect(names(page).nth(0)).toHaveText('Relatório Q1')
    await expect(names(page).nth(1)).toHaveText('Rascunho de post')
    await pick(page, 'Ordenar', 'Ordenar por nome')
    await expect(names(page)).toHaveText([
      'Ideia de app',
      'Proposta antiga',
      'Rascunho de post',
      'Relatório Q1'
    ])
  })

  test('desarquivar volta às listas e o desfazer devolve a data original', async () => {
    const { page } = pamis
    const original = archivedAt(pamis, 'Rascunho de post')
    await row(page, 'Rascunho de post').getByRole('button', { name: 'Desarquivar' }).click()
    await expect(page.getByText('1 tarefa voltou para as listas')).toBeVisible()
    await expect(row(page, 'Rascunho de post')).toHaveCount(0)
    await expect(page.getByText('3 tarefas · 2h registradas')).toBeVisible()
    expect(archivedAt(pamis, 'Rascunho de post')).toBeUndefined()

    await page.getByText('Desfazer', { exact: true }).click()
    await expect(row(page, 'Rascunho de post')).toBeVisible()
    expect(archivedAt(pamis, 'Rascunho de post')).toBe(original)

    await row(page, 'Ideia de app').getByRole('checkbox').check()
    await row(page, 'Proposta antiga').getByRole('checkbox').check()
    await expect(page.getByText('2 selecionadas')).toBeVisible()
    await page
      .getByRole('region', { name: 'Ações em massa' })
      .getByRole('button', { name: 'Desarquivar' })
      .click()
    await expect(page.getByText('2 tarefas voltaram para as listas')).toBeVisible()
    await expect(names(page)).toHaveText(['Rascunho de post', 'Relatório Q1'])
    const { tasks } = await pamis.mcp('search_tasks', { search: 'Ideia de app' })
    expect(tasks.map((t: { name: string }) => t.name)).toContain('Ideia de app')
  })

  test('excluir de vez confirma com o tempo que vai junto e apaga', async () => {
    const { page } = pamis
    await row(page, 'Relatório Q1').getByRole('button', { name: 'Mais ações' }).click()
    await page.getByRole('menuitem', { name: 'Excluir de vez…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Excluir "Relatório Q1" de vez?' })
    await expect(confirm).toContainText('Apaga a tarefa, 2h de sessões, notas e desenhos.')
    await confirm.getByRole('button', { name: 'Cancelar' }).click()
    await expect(row(page, 'Relatório Q1')).toBeVisible()

    await row(page, 'Relatório Q1').getByRole('button', { name: 'Mais ações' }).click()
    await page.getByRole('menuitem', { name: 'Excluir de vez…' }).click()
    await confirm.getByRole('button', { name: 'Excluir de vez' }).click()
    await expect(page.getByText('1 tarefa excluída', { exact: true })).toBeVisible()
    await expect(row(page, 'Relatório Q1')).toHaveCount(0)
    expect(pamis.sql('SELECT id FROM tasks WHERE id = ?', ids['Relatório Q1'])).toEqual([])
    expect(pamis.sql('SELECT id FROM time_entries WHERE task_id = ?', ids['Relatório Q1'])).toEqual(
      []
    )
  })

  test('limpar o arquivo apaga só as arquivadas antes do corte escolhido', async () => {
    const { page } = pamis
    await page.getByRole('button', { name: 'Revisar e limpar' }).click()
    const dialog = page.getByRole('dialog', { name: 'Limpar o arquivo' })
    await expect(dialog).toContainText('2 tarefas vão ser apagadas de vez')

    await dialog.getByRole('combobox').click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: 'mais de 2 anos' })
      .click()
    await expect(dialog).toContainText('1 tarefa vai ser apagada de vez')
    await dialog.getByRole('combobox').click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: 'mais de 3 meses' })
      .click()
    await expect(dialog).toContainText('2 tarefas vão ser apagadas de vez')
    await dialog.getByRole('button', { name: 'Excluir 2 tarefas' }).click()

    await expect(page.getByText('2 tarefas excluídas de vez')).toBeVisible()
    await expect(names(page)).toHaveText(['Rascunho de post', 'Ideia de app'])
    await expect(page.getByText(/no arquivo há mais de um ano\.$/)).toHaveCount(0)
    expect(pamis.sql("SELECT name FROM tasks WHERE name = 'Tarefa ativa'")).toHaveLength(1)
  })
})
