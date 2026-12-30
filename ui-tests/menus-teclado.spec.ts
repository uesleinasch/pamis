import { expect, test } from '@playwright/test'
import { motionDone, setupPamis } from './app'
import { seedAgent, seedSkill, seedTask, seedWorkflow, ecoGraph } from './seeds'

const pamis = setupPamis()

test.afterEach(async () => {
  await pamis.page.keyboard.press('Escape')
  await expect(pamis.page.getByRole('dialog')).toHaveCount(0)
})

async function openDialogByKeyboard(trigger: string, item: RegExp): Promise<void> {
  const { page } = pamis
  await page.getByRole('button', { name: trigger, exact: true }).first().click()
  const option = page.getByRole('menuitem', { name: item })
  await expect(option).toBeVisible()
  await option.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // O defeito fecha o diálogo logo depois de abrir: com a saída animada ele ainda parece visível.
  await motionDone(page)
  await expect(dialog).toBeVisible()
}

test('UI-MENU-01 Enter em Excluir… de skill abre o diálogo e o mantém aberto', async () => {
  const { page } = pamis
  await seedSkill(pamis, 'skill-teclado')
  await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
  await openDialogByKeyboard('Mais ações de skill-teclado', /^Excluir…$/)
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).press('Enter')
  await expect(page.getByRole('row', { name: /skill-teclado/ })).toHaveCount(0)
})

test('UI-MENU-02 Enter em Excluir… de agente abre o diálogo e o mantém aberto', async () => {
  await seedAgent(pamis, 'Agente Teclado')
  await pamis.goto('/catalog', 'Agentes e Skills')
  await openDialogByKeyboard('Mais ações de Agente Teclado', /^Excluir…$/)
})

test('UI-MENU-03 Enter em Excluir… de workflow abre o diálogo e o mantém aberto', async () => {
  const agent = await seedAgent(pamis, 'Agente do fluxo')
  await seedWorkflow(pamis, 'Fluxo Teclado', ecoGraph(agent))
  await pamis.goto('/workflows', 'Workflows')
  await openDialogByKeyboard('Mais ações de Fluxo Teclado', /^Excluir…$/)
})

test('UI-MENU-04 Enter em Excluir… da tarefa abre o diálogo e não exclui', async () => {
  const id = await seedTask(pamis, 'Tarefa Teclado')
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await openDialogByKeyboard('Mais ações', /^Excluir/)
  expect((await pamis.mcp('get_task', { id })).task.name).toBe('Tarefa Teclado')
})
