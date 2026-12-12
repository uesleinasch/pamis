import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, setupPamis, until, type Json, type Pamis } from './app'
import { line, seedAgent, seedSkill, seedWorkflow } from './seeds'

const bodyEditor = (page: Page): Locator => page.locator('[contenteditable="true"]').first()
const status = (page: Page): Locator => page.getByRole('status').filter({ hasText: /Salv/ })

const getSkill = (pamis: Pamis, id: number): Promise<Json> =>
  pamis.mcp('manage_agents', { kind: 'skill', action: 'get', id })

async function confirmed(pamis: Pamis, args: Json): Promise<Json> {
  const token = await pamis.mcp('manage_agents', args).then(
    () => null,
    (error: Error) => /"confirm_token":"([^"]+)"/.exec(error.message)?.[1]
  )
  if (!token) throw new Error('a exclusão não pediu confirmação')
  return pamis.mcp('manage_agents', { ...args, confirm_token: token })
}

const pamis = setupPamis()

test('UI-SK-01 criar skill grava o corpo em Markdown e volta para a aba', async () => {
  const { page } = pamis
  await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
  await page.getByRole('button', { name: 'Nova skill' }).first().click()
  await expect(page).toHaveURL(/#\/catalog\/skills\/novo/)
  const name = page.getByRole('textbox', { name: 'Nome da skill' })
  await expect(name).toHaveAttribute('placeholder', 'nome-da-skill')
  await expect(page.getByRole('button', { name: 'Criar skill' })).toBeDisabled()
  await name.fill('checar-lint')
  await page.getByRole('textbox', { name: 'Quando usar' }).fill('Antes de abrir o PR.')
  await bodyEditor(page).click()
  await page.keyboard.type('Rode o lint e corrija os avisos.')
  await page.getByRole('button', { name: 'Criar skill' }).click()

  await expect(page.getByText('Skill criada: checar-lint')).toBeVisible()
  await expect(page).toHaveURL(/#\/catalog\?tab=skills$/)
  await expect(page.getByRole('row', { name: /checar-lint/ })).toContainText('Antes de abrir o PR.')

  const list = await pamis.mcp('list_workflows', {})
  const id = ((list.skills as Json[]).find((s) => s.name === 'checar-lint') as Json).id as number
  const skill = await getSkill(pamis, id)
  const body = String(skill.body)
  expect(body).toContain('Rode o lint e corrija os avisos.')
  expect(body.match(/^---$/gm)?.length ?? 0).toBeLessThanOrEqual(2)
  expect(body.match(/name: checar-lint/g)?.length ?? 0).toBeLessThanOrEqual(1)
})

test('UI-SK-02 vincular e desvincular skill no agente aparece nos três lugares', async () => {
  const { page } = pamis
  const agent = await seedAgent(pamis, 'Vinculador E2E')
  const skill = await seedSkill(pamis, 'rodar-testes')
  await pamis.goto(`/catalog/agents/${agent}`, 'Agente')
  await expect(page.getByText('Nenhuma skill vinculada.')).toBeVisible()
  await choose(page, page.getByRole('combobox', { name: 'Vincular skill' }), 'rodar-testes')
  await expect(page.getByRole('link', { name: 'rodar-testes' })).toBeVisible()
  await expect(status(page)).toHaveText('Salvo')

  await page.getByRole('link', { name: 'rodar-testes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Skill' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Vinculador E2E' })).toBeVisible()
  await page.getByRole('button', { name: 'Skills', exact: true }).click()
  await expect(page.getByRole('row', { name: /rodar-testes/ })).toContainText('Vinculador E2E')

  await pamis.goto(`/catalog/agents/${agent}`, 'Agente')
  await page.getByRole('button', { name: 'Desvincular rodar-testes' }).click()
  await expect(page.getByText('Nenhuma skill vinculada.')).toBeVisible()
  await expect(status(page)).toHaveText('Salvo')
  await pamis.goto(`/catalog/skills/${skill}`, 'Skill')
  await expect(page.getByText('Nenhum agente usa esta skill.')).toBeVisible()
  await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
  await expect(page.getByRole('row', { name: /rodar-testes/ })).not.toContainText('Vinculador E2E')
})

test('UI-SK-03 excluir skill vinculada é recusado; desvinculada, exclui', async () => {
  const { page } = pamis
  const agent = await seedAgent(pamis, 'Dono da skill')
  const skill = await seedSkill(pamis, 'skill-presa', agent)
  await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
  const row = page.getByRole('row', { name: /skill-presa/ })
  await page.getByRole('button', { name: 'Mais ações de skill-presa' }).click()
  await page.getByRole('menuitem', { name: 'Excluir…' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Não dá para excluir a skill skill-presa')
  await expect(dialog).toContainText('Dono da skill')
  await expect(dialog.getByRole('button')).toHaveText(['Entendi'])
  await dialog.getByRole('button', { name: 'Entendi' }).click()
  await expect(row).toBeVisible()

  await pamis.mcp('manage_agents', {
    kind: 'agent',
    action: 'update',
    id: agent,
    fields: { skill_ids: [] }
  })
  await expect(row).not.toContainText('Dono da skill')
  await page.getByRole('button', { name: 'Mais ações de skill-presa' }).click()
  await page.getByRole('menuitem', { name: 'Excluir…' }).click()
  await expect(page.getByRole('dialog')).toContainText('Excluir a skill skill-presa?')
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
  await expect(page.getByText('Skill excluída.')).toBeVisible()
  await expect(row).toHaveCount(0)
  await expect(getSkill(pamis, skill)).rejects.toThrow()
})

test('UI-SK-04 skill usada só num passo: a recusa do main aparece no aviso', async () => {
  const { page } = pamis
  const agent = await seedAgent(pamis, 'Agente do passo')
  await seedSkill(pamis, 'so-no-passo')
  const list = await pamis.mcp('list_workflows', {})
  const skill = ((list.skills as Json[]).find((s) => s.name === 'so-no-passo') as Json).id
  await seedWorkflow(
    pamis,
    'Fluxo com extra',
    line({ type: 'agente', agent_id: agent, prompt: 'oi', skill_ids: [skill] })
  )
  await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
  await page.getByRole('button', { name: 'Mais ações de so-no-passo' }).click()
  await page.getByRole('menuitem', { name: 'Excluir…' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
  const warn = page
    .getByRole('dialog')
    .filter({ hasText: 'Não dá para excluir a skill so-no-passo' })
  await expect(warn).toContainText('Fluxo com extra')
  await warn.getByRole('button', { name: 'Entendi' }).click()
  await expect(page.getByRole('row', { name: /so-no-passo/ })).toBeVisible()
})

test('UI-SK-06 skill mudada de fora: manter as minhas e skill excluída com a tela aberta', async () => {
  const { page } = pamis
  const id = await seedSkill(pamis, 'mudada-fora')
  await pamis.goto(`/catalog/skills/${id}`, 'Skill')
  await bodyEditor(page).click()
  await page.keyboard.press('Control+End')
  const typing = page.keyboard.type(' local1 local2 local3', { delay: 120 })
  await pamis.mcp('manage_agents', {
    kind: 'skill',
    action: 'update',
    id,
    fields: { body: 'Texto vindo do MCP.' }
  })
  await typing
  await expect(
    page.getByText('Esta skill mudou fora desta tela e você tem mudanças não salvas.')
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Carregar a versão nova' })).toBeVisible()
  await page.getByRole('button', { name: 'Manter as minhas' }).click()
  await until('o texto local gravado por cima', async () => {
    const s = await getSkill(pamis, id)
    return String(s.body).includes('local3')
  })

  await confirmed(pamis, { kind: 'skill', action: 'delete', id })
  await expect(page.getByText('Skill não encontrada.')).toBeVisible()
  await page.getByRole('button', { name: 'Voltar para Skills' }).click()
  await expect(page).toHaveURL(/#\/catalog\?tab=skills$/)
})

test('[A11Y-30] editor do corpo da skill é uma caixa de texto com nome', async () => {
  const { page } = pamis
  const id = await seedSkill(pamis, 'rotulo-corpo')
  await pamis.goto(`/catalog/skills/${id}`, 'Skill')
  await expect(page.getByRole('textbox', { name: 'Corpo' })).toBeVisible()
})
