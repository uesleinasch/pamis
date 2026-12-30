import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { motionDone, setupPamis } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis({
  beforeStart: (dir) => {
    for (const [name, description] of [
      ['graphify', 'Perguntas sobre o código'],
      ['tdd', 'Correção guiada por testes']
    ]) {
      const folder = join(dir, 'home', '.claude', 'skills', name)
      mkdirSync(folder, { recursive: true })
      writeFileSync(
        join(folder, 'SKILL.md'),
        `---\nname: ${name}\ndescription: ${description}\n---\n`
      )
    }
  }
})
const stored = (table: 'tasks' | 'projects', id: number): unknown =>
  JSON.parse(
    (pamis.sql(`SELECT recommended_tools FROM ${table} WHERE id = ?`, id)[0]
      .recommended_tools as string) ?? 'null'
  )

test('o projeto recomenda, a tarefa herda, desliga uma, volta a herdar e remove com desfazer', async () => {
  const { page } = pamis
  const project = (
    await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Pamis' })
  ).created.id as number
  const id = await createTask(pamis, 'Trocar o motor', { project: 'Pamis' })
  const card = page.getByRole('list', { name: 'Ferramentas recomendadas' })
  const row = (name: string): ReturnType<typeof card.locator> =>
    card.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const dialog = page.getByRole('dialog', { name: 'Adicionar ferramentas' })

  await pamis.goto(`/project/${project}`, 'Projeto')
  await expect(row('pamis').getByRole('switch', { name: 'Global: pamis' })).toBeDisabled()
  await expect(row('pamis').getByRole('button', { name: /^Remover/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Adicionar ferramentas' }).click()
  await motionDone(page)
  await dialog.getByRole('textbox', { name: 'Buscar ferramentas' }).fill('CORRECAO')
  await expect(dialog.getByRole('checkbox', { name: 'graphify' })).toHaveCount(0)
  await dialog.getByRole('checkbox', { name: 'tdd' }).check()
  await dialog.getByRole('textbox', { name: 'Buscar ferramentas' }).fill('')
  await dialog.getByRole('checkbox', { name: 'graphify' }).check()
  await dialog.getByRole('button', { name: 'Adicionar 2' }).click()
  await expect(row('graphify')).toBeVisible()
  await row('graphify').getByRole('switch', { name: 'Global: graphify' }).click()
  const tdd = { id: 'skill:tdd', priority: 'media' }
  await expect
    .poll(() => stored('projects', project))
    .toEqual([tdd, { id: 'skill:graphify', priority: 'media', global: true }])

  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByText('Detalhes', { exact: true }).first().click()
  await expect(page.getByText('Herda a lista do projeto.')).toBeVisible()
  await expect(row('graphify').getByRole('switch', { name: 'Usar: graphify' })).toBeDisabled()
  await expect(row('graphify').getByRole('button', { name: /^Remover/ })).toHaveCount(0)
  await expect(row('pamis').getByRole('button', { name: /^Remover/ })).toHaveCount(0)
  const use = row('tdd').getByRole('switch', { name: 'Usar: tdd' })
  await use.click()
  await expect.poll(() => stored('tasks', id)).toEqual([{ ...tdd, off: true }])

  await pamis.goto(`/project/${project}`, 'Projeto')
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await page.getByText('Detalhes', { exact: true }).first().click()
  await expect(use).not.toBeChecked()
  await expect(page.getByText('Esta tarefa tem lista própria.')).toBeVisible()
  await page.getByRole('button', { name: 'Herdar', exact: true }).click()
  await expect.poll(() => stored('tasks', id)).toBeNull()
  await expect(use).toBeChecked()

  await row('tdd').getByRole('button', { name: 'Remover tdd' }).click()
  await expect.poll(() => stored('tasks', id)).toEqual([{ ...tdd, off: true }])
  await page.getByText('Desfazer').click()
  await expect.poll(() => stored('tasks', id)).toBeNull()

  await use.click()
  await row('tdd').getByRole('button', { name: 'Remover tdd' }).click()
  await expect(page.getByText('A tarefa voltou a herdar do projeto')).toBeVisible()
  expect(stored('tasks', id)).toBeNull()

  await pamis.mcp('update_task', { id, status: 'proximas' })
  pamis.sql('UPDATE projects SET recommended_tools = NULL WHERE id = ?', project)
  await pamis.mcp('update_task', { id, status: 'inbox' })
  await expect(row('tdd')).toHaveCount(0)
})
