import { expect, test } from '@playwright/test'
import { setupPamis, until } from './app'

const pamis = setupPamis()

const pages = (): { title: string; parent_page_id: number | null }[] =>
  pamis.sql('SELECT title, parent_page_id FROM notebook_pages ORDER BY id') as never

test('caderno novo nasce com a seção Geral; página e subpágina pela tela; excluir leva a subárvore', async () => {
  const { page } = pamis
  await pamis.goto('/notebooks', 'Cadernos')
  await expect(
    page.getByText(
      'Cadernos guardam anotações livres: caderno, seção e página, com notas e desenho.'
    )
  ).toBeVisible()

  await page.getByRole('button', { name: 'Novo caderno' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Novo caderno' })
  await expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Nome' }).fill('Trabalho')
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await expect(dialog).toBeHidden()
  expect(pamis.sql('SELECT name FROM notebook_sections')).toEqual([{ name: 'Geral' }])
  await expect(page.getByRole('tab', { name: 'Geral' })).toBeVisible()
  await expect(page.getByText('Esta seção ainda não tem páginas.')).toBeVisible()

  await page.getByRole('button', { name: 'Nova página' }).first().click()
  const title = page.getByRole('textbox', { name: 'Título da página' })
  await title.fill('Reunião de segunda')
  await until('o título gravado', async () => pages()[0]?.title === 'Reunião de segunda')

  await page.getByRole('button', { name: 'Nova subpágina em Reunião de segunda' }).click()
  await until('a subpágina', async () => pages().length === 2)
  const [parent, child] = pamis.sql('SELECT id, parent_page_id FROM notebook_pages ORDER BY id')
  expect(child.parent_page_id).toBe(parent.id)
  await title.fill('Pauta')
  await until('o título da subpágina', async () => pages()[1]?.title === 'Pauta')
  await expect(page.getByRole('treeitem', { name: /Pauta/ })).toBeVisible()

  await page.getByRole('button', { name: 'Ações de Reunião de segunda' }).click()
  await page.getByRole('menuitem', { name: 'Excluir página…' }).click()
  const confirm = page.getByRole('dialog', { name: 'Excluir "Reunião de segunda"?' })
  await expect(confirm).toContainText('Apaga a página e 1 subpágina')
  await confirm.getByRole('button', { name: 'Excluir' }).click()
  await expect(page.getByText('Página excluída')).toBeVisible()
  expect(pages()).toEqual([])
  await expect(page.getByText('Esta seção ainda não tem páginas.')).toBeVisible()
})

test('página criada pelo MCP aparece; a busca acha pelo texto das notas e abre a página', async () => {
  const { page } = pamis
  const notebook = await pamis.mcp('manage_notebooks', {
    entity: 'notebook',
    action: 'create',
    name: 'Pessoal'
  })
  const section = await pamis.mcp('manage_notebooks', {
    entity: 'section',
    action: 'create',
    notebook_id: notebook.created,
    name: 'Finanças'
  })
  await pamis.mcp('create_page', {
    section_id: section.created,
    title: 'Planejamento 2031',
    markdown: 'Reservar dinheiro para o **orçamento** da viagem.'
  })
  await pamis.mcp('create_page', { section_id: section.created, title: 'Investimentos' })

  await pamis.goto('/notebooks', 'Cadernos')
  await page.getByRole('menuitem', { name: /Pessoal/ }).click()
  await expect(page.getByRole('tab', { name: 'Geral', selected: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Finanças' }).click()
  await expect(page.getByRole('treeitem', { name: /Planejamento 2031/ })).toBeVisible()
  await expect(page.getByRole('treeitem', { name: /Investimentos/ })).toBeVisible()

  await page.getByRole('treeitem', { name: /Investimentos/ }).click()
  await expect(page.getByRole('textbox', { name: 'Título da página' })).toHaveValue('Investimentos')

  const search = page.getByRole('combobox', { name: 'Buscar nas páginas' })
  await search.fill('orçamento')
  const result = page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Planejamento 2031' })
  await expect(result).toContainText('Pessoal › Finanças')
  await expect(result).toContainText('orçamento')
  await result.click()
  await expect(page.getByRole('textbox', { name: 'Título da página' })).toHaveValue(
    'Planejamento 2031'
  )
  await expect(page.getByRole('textbox', { name: 'Notas' })).toContainText(
    'Reservar dinheiro para o orçamento da viagem.'
  )
})

test('a página aberta volta depois de reabrir o app', async () => {
  const { page } = pamis
  await expect(page.getByRole('textbox', { name: 'Título da página' })).toHaveValue(
    'Planejamento 2031'
  )
  await pamis.restart()
  await pamis.goto('/notebooks', 'Cadernos')
  await expect(pamis.page.getByRole('textbox', { name: 'Título da página' })).toHaveValue(
    'Planejamento 2031'
  )
  await expect(pamis.page.getByRole('tab', { name: 'Finanças', selected: true })).toBeVisible()
})

test('seção nova pela tela; excluir a seção diz quantas páginas vão junto', async () => {
  const { page } = pamis
  await page.getByRole('button', { name: 'Nova seção' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Nova seção' })
  await dialog.getByRole('textbox', { name: 'Nome' }).fill('Impostos')
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByRole('tab', { name: 'Impostos', selected: true })).toBeVisible()

  await page.getByRole('tab', { name: 'Finanças' }).click()
  await page.getByRole('button', { name: 'Ações da seção Finanças' }).click()
  await page.getByRole('menuitem', { name: 'Excluir seção…' }).click()
  const confirm = page.getByRole('dialog', { name: 'Excluir a seção "Finanças"?' })
  await expect(confirm).toContainText('Apaga 2 páginas')
  await confirm.getByRole('button', { name: 'Excluir' }).click()
  await expect(page.getByText('Seção excluída')).toBeVisible()
  expect(pamis.sql("SELECT name FROM notebook_sections WHERE name = 'Finanças'")).toEqual([])
  expect(
    pamis.sql(
      "SELECT COUNT(*) AS n FROM notebook_pages WHERE title IN ('Planejamento 2031', 'Investimentos')"
    )[0].n
  ).toBe(0)
  await expect(page.getByRole('tab', { name: 'Finanças' })).toBeHidden()
})
