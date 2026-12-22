import { expect, test, type Locator } from '@playwright/test'
import { motionDone, setupPamis, until, type Json } from './app'

const pamis = setupPamis()

const row = (sql: string, ...params: (string | number)[]): Json | undefined =>
  pamis.sql(sql, ...params)[0]

async function nameDialog(title: string, name: string): Promise<void> {
  const dialog = pamis.page.getByRole('dialog', { name: title })
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await expect(dialog).toBeHidden()
}

async function menu(button: Locator, item: string): Promise<void> {
  await button.click()
  await pamis.page.getByRole('menuitem', { name: item }).click()
}

async function confirmDelete(title: string, body: string, done: string): Promise<void> {
  const dialog = pamis.page.getByRole('dialog').filter({ hasText: title })
  await expect(dialog).toContainText(body)
  await dialog.getByRole('button', { name: 'Excluir' }).click()
  await expect(pamis.page.getByText(done)).toBeVisible()
}

test('caderno, seção e páginas criados, editados, movidos e excluídos pela tela chegam ao banco', async () => {
  const { page } = pamis
  await pamis.goto('/notebooks')

  await page.getByRole('button', { name: 'Novo caderno' }).first().click()
  await nameDialog('Novo caderno', 'Estudos')
  const notebook = await until('o caderno no banco', async () =>
    row("SELECT id FROM notebooks WHERE name = 'Estudos'")
  )
  const geral = row(
    "SELECT id FROM notebook_sections WHERE notebook_id = ? AND name = 'Geral'",
    notebook.id
  )
  expect(geral).toBeTruthy()

  await page.getByRole('button', { name: 'Nova seção' }).click()
  await nameDialog('Nova seção', 'Livros')
  const livros = await until('a seção no banco', async () =>
    row("SELECT id FROM notebook_sections WHERE name = 'Livros'")
  )

  await page.getByRole('button', { name: 'Nova página' }).first().click()
  await page.getByRole('textbox', { name: 'Título da página' }).fill('Resumo do livro')
  const resumo = await until('o título salvo', async () =>
    row("SELECT id, section_id FROM notebook_pages WHERE title = 'Resumo do livro'")
  )
  expect(resumo.section_id).toBe(livros.id)

  const actions = page.getByRole('button', { name: 'Ações de Resumo do livro' })
  await page.getByText('Resumo do livro', { exact: true }).hover()
  await menu(actions, 'Nova subpágina')
  await until('a subpágina no banco', async () =>
    row('SELECT id FROM notebook_pages WHERE parent_page_id = ?', resumo.id)
  )
  // o menu de ações é montado da árvore: aberto antes de ela ter a subpágina, ganha um item no
  // lugar do cursor quando ela chega
  await expect(page.getByRole('treeitem').filter({ hasText: 'Página sem título' })).toBeVisible()

  await page.getByText('Resumo do livro', { exact: true }).hover()
  await actions.click()
  const moveTo = page.getByRole('menuitem', { name: 'Mover para a seção' })
  await expect(moveTo).toBeVisible()
  await motionDone(page)
  await moveTo.hover()
  const geralItem = page.getByRole('menuitem', { name: 'Geral' })
  await expect(geralItem).toBeVisible()
  await motionDone(page)
  await geralItem.click()
  await expect(page.getByText('Página movida para Geral.')).toBeVisible()
  expect(
    pamis.sql(
      'SELECT section_id FROM notebook_pages WHERE id = ? OR parent_page_id = ?',
      resumo.id,
      resumo.id
    )
  ).toEqual([{ section_id: geral!.id }, { section_id: geral!.id }])

  await menu(page.getByRole('button', { name: 'Ações de Estudos' }).first(), 'Editar…')
  await nameDialog('Editar caderno', 'Leituras')
  await until('o caderno renomeado', async () =>
    row("SELECT id FROM notebooks WHERE id = ? AND name = 'Leituras'", notebook.id)
  )

  await page.getByText('Resumo do livro', { exact: true }).hover()
  await menu(actions, 'Excluir página…')
  await confirmDelete(
    'Excluir "Resumo do livro"?',
    'Apaga a página e 1 subpágina',
    'Página excluída'
  )
  expect(pamis.sql('SELECT id FROM notebook_pages WHERE section_id = ?', geral!.id)).toEqual([])

  await page.getByRole('tab', { name: 'Livros' }).click()
  await menu(page.getByRole('button', { name: 'Ações da seção Livros' }), 'Excluir seção…')
  await confirmDelete('Excluir a seção "Livros"?', 'Apaga 0 páginas', 'Seção excluída')
  expect(row('SELECT id FROM notebook_sections WHERE id = ?', livros.id)).toBeUndefined()

  await menu(page.getByRole('button', { name: 'Ações de Leituras' }).first(), 'Excluir caderno…')
  await confirmDelete(
    'Excluir o caderno "Leituras"?',
    'Apaga 1 seção e 0 páginas',
    'Caderno excluído'
  )
  expect(row('SELECT id FROM notebooks WHERE id = ?', notebook.id)).toBeUndefined()
})
