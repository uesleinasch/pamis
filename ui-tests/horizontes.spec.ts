import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'
import { createStructure } from './sessoes'

const level = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true })

const goalRow = (page: Page, name: string): Locator =>
  page.locator('.ct-hzgoal').filter({ hasText: name })

// O menu do antd entra deslizando: até a animação acabar, o item sob o mouse parado muda sozinho.
const motionDone = (page: Page): Promise<unknown> =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined))
    )
  )

async function menu(page: Page, of: string, item: string): Promise<void> {
  await page.getByRole('button', { name: `Mais ações de ${of}`, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test.describe('horizontes', () => {
  const pamis = setupPamis()
  const ids = { lead: 0 }

  test.beforeAll(async () => {
    const career = await createStructure(pamis, 'area', 'Carreira', { icon: '💼' })
    const health = await createStructure(pamis, 'area', 'Saúde', { icon: '🏋️' })
    ids.lead = await createStructure(pamis, 'goal', 'Liderar o time técnico', {
      horizon: 3,
      area_id: career,
      description: 'Conduzir as decisões de arquitetura\nFormar dois devs plenos'
    })
    const run = await createStructure(pamis, 'goal', 'Correr meia maratona', {
      horizon: 3,
      area_id: health
    })
    await createStructure(pamis, 'goal', 'Ser referência em GTD', { horizon: 4 })
    await createStructure(pamis, 'goal', 'Viver com calma', { horizon: 5 })
    await createStructure(pamis, 'project', 'Mentoria', { area_id: career, goal_id: ids.lead })
    await createStructure(pamis, 'project', 'Treinos', { area_id: health, goal_id: run })

    const today = new Date()
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    await createTask(pamis, 'Preparar 1:1', {
      project: 'Mentoria',
      status: 'proximas',
      scheduled_date: date
    })
    await createTask(pamis, 'Alongar', {
      project: 'Treinos',
      status: 'proximas',
      scheduled_date: date
    })
  })

  test('filtrar por área recorta todos os níveis; metas sem área continuam', async () => {
    const { page } = pamis
    await pamis.goto('/horizons', 'Horizontes')

    await expect(level(page, 'Metas')).toContainText('Liderar o time técnico')
    await expect(level(page, 'Metas')).toContainText('Correr meia maratona')
    await expect(goalRow(page, 'Liderar o time técnico')).toContainText(
      'Conduzir as decisões de arquitetura\nFormar dois devs plenos'
    )
    await expect(goalRow(page, 'Liderar o time técnico')).toContainText('1 projeto')
    await expect(goalRow(page, 'Viver com calma')).toContainText('Nenhum projeto')
    await expect(level(page, 'Áreas de foco')).toContainText('Carreira1 projeto · 1 meta')
    await expect(level(page, 'Próximas ações')).toContainText('Alongar')

    await page.getByTitle('Filtrar os horizontes por Carreira').click()
    await expect(page.getByText(/^Mostrando ações, projetos e metas de Carreira\./)).toBeVisible()
    await expect(level(page, 'Próximas ações')).toContainText('Preparar 1:1')
    await expect(level(page, 'Próximas ações')).not.toContainText('Alongar')
    await expect(level(page, 'Projetos')).toContainText('Mentoria')
    await expect(level(page, 'Projetos')).not.toContainText('Treinos')
    await expect(level(page, 'Metas')).not.toContainText('Correr meia maratona')
    await expect(level(page, 'Visão')).toContainText('Ser referência em GTD')
    await expect(level(page, 'Áreas de foco')).not.toContainText('Saúde')

    await page.getByTitle('Filtrar os horizontes por Carreira').click()
    await expect(level(page, 'Metas')).toContainText('Correr meia maratona')

    await page.getByRole('button', { name: 'Liderar o time técnico', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#/projects\\?meta=${ids.lead}$`))
  })

  test('criar área e meta, editar, mover de nível e excluir', async () => {
    const { page } = pamis
    await pamis.goto('/horizons', 'Horizontes')

    await page.getByRole('button', { name: 'Nova área' }).click()
    const areaDialog = page.getByRole('dialog', { name: 'Nova área de foco' })
    await areaDialog.getByRole('button', { name: 'Salvar' }).click()
    await expect(page.getByText('Dê um nome à área.')).toBeVisible()
    await expect(areaDialog).toBeVisible()
    await areaDialog.getByRole('button', { name: 'Ícone 🧠' }).click()
    await areaDialog.getByLabel('Nome').fill('Estudos')
    await areaDialog.getByLabel('Descrição').fill('Cursos e leituras')
    await areaDialog.getByRole('button', { name: 'Salvar' }).click()
    await expect(page.getByText('Área criada')).toBeVisible()
    await expect(level(page, 'Áreas de foco')).toContainText('Cursos e leituras')
    const [area] = pamis.sql("SELECT icon, description FROM areas WHERE name = 'Estudos'")
    expect(area).toEqual({ icon: '🧠', description: 'Cursos e leituras' })

    await level(page, 'Visão').getByRole('button', { name: 'Adicionar' }).click()
    const goalDialog = page.getByRole('dialog', { name: 'Nova meta, visão ou propósito' })
    await goalDialog.getByLabel('Nome').fill('Publicar um livro')
    await goalDialog.getByRole('combobox', { name: 'Área de foco' }).click()
    await page.locator('.ant-select-item-option', { hasText: 'Estudos' }).click()
    await goalDialog.getByRole('button', { name: 'Salvar' }).click()
    await expect(page.getByText('Criada em H4')).toBeVisible()
    await expect(goalRow(page, 'Publicar um livro')).toContainText('Estudos')
    await expect(level(page, 'Visão')).toContainText('Publicar um livro')

    await menu(page, 'Publicar um livro', 'Editar')
    const edit = page.getByRole('dialog', { name: 'Editar' })
    await expect(edit.getByLabel('Nome')).toHaveValue('Publicar um livro')
    await edit.getByLabel('Nome').fill('Publicar dois livros')
    await edit.getByRole('button', { name: 'Salvar' }).click()
    await expect(page.getByText('Atualizada')).toBeVisible()

    await page.getByRole('button', { name: 'Mais ações de Publicar dois livros' }).click()
    const moveTo = page.getByRole('menuitem', { name: 'Mover para' })
    const target = page.getByRole('menuitem', { name: 'H5 — Propósito' })
    await expect(moveTo).toBeVisible()
    await motionDone(page)
    await moveTo.hover()
    await expect(target).toBeVisible()
    await motionDone(page)
    await target.click()
    await expect(page.getByText('Movida para H5')).toBeVisible()
    await expect(level(page, 'Propósito')).toContainText('Publicar dois livros')
    await expect(level(page, 'Visão')).not.toContainText('Publicar dois livros')
    const [goal] = pamis.sql("SELECT horizon FROM goals WHERE name = 'Publicar dois livros'")
    expect(goal.horizon).toBe(5)

    await menu(page, 'Publicar dois livros', 'Excluir…')
    const confirm = page.getByRole('dialog', { name: 'Excluir "Publicar dois livros"?' })
    await expect(confirm).toContainText('Nenhum projeto serve a esta meta.')
    await confirm.getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Meta excluída')).toBeVisible()
    expect(pamis.sql("SELECT id FROM goals WHERE name = 'Publicar dois livros'")).toEqual([])
  })

  test('concluir meta com projeto ativo confirma, some da lista e reabre pelas concluídas', async () => {
    const { page } = pamis
    await pamis.goto('/horizons', 'Horizontes')

    await page.getByRole('button', { name: 'Concluir Liderar o time técnico' }).click()
    const confirm = page.getByRole('dialog', { name: 'Concluir "Liderar o time técnico"?' })
    await expect(confirm).toContainText('1 projeto ativo ainda serve a esta meta.')
    await confirm.getByRole('button', { name: 'Concluir' }).click()

    const goals = level(page, 'Metas')
    await expect(goals.locator('.ct-hzgoal')).toHaveCount(1)
    await expect(level(page, 'Áreas de foco')).toContainText('Carreira1 projeto · 0 metas')
    const [row] = pamis.sql('SELECT done_at FROM goals WHERE id = ?', ids.lead)
    expect(row.done_at).not.toBeNull()

    await goals.getByRole('button', { name: 'Mostrar concluídas (1)' }).click()
    const done = goalRow(page, 'Liderar o time técnico')
    const now = new Date()
    const day = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`
    await expect(done).toContainText(`Concluída em ${day}`)
    await expect(done).not.toContainText('Conduzir as decisões')
    await page.getByRole('button', { name: 'Reabrir Liderar o time técnico' }).click()
    await expect(page.getByText('Meta reaberta')).toBeVisible()
    await expect(goals.locator('.ct-hzgoal')).toHaveCount(2)
    expect(pamis.sql('SELECT done_at FROM goals WHERE id = ?', ids.lead)[0].done_at).toBeNull()
  })

  test('excluir área diz o que fica sem área e não apaga projetos nem metas', async () => {
    const { page } = pamis
    await pamis.goto('/horizons', 'Horizontes')

    await menu(page, 'Saúde', 'Excluir…')
    const confirm = page.getByRole('dialog', { name: 'Excluir a área Saúde?' })
    await expect(confirm).toContainText('1 projeto e 1 meta ficam sem área. Nada mais é apagado.')
    await confirm.getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Área excluída')).toBeVisible()
    await expect(level(page, 'Áreas de foco')).not.toContainText('Saúde')

    const [project] = pamis.sql("SELECT area_id FROM projects WHERE name = 'Treinos'")
    expect(project.area_id).toBeNull()
    const [goal] = pamis.sql("SELECT area_id FROM goals WHERE name = 'Correr meia maratona'")
    expect(goal.area_id).toBeNull()
    await expect(goalRow(page, 'Correr meia maratona')).toContainText('todas as áreas')
  })
})
