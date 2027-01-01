import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis, until, type Json, type Pamis } from './app'
import { ecoGraph, seedAgent, seedTeam, seedWorkflow } from './seeds'

const instructionsEditor = (page: Page): Locator => page.locator('[contenteditable="true"]').first()

const agentByName = async (
  mcp: (n: string, a: Json) => Promise<Json>,
  name: string
): Promise<Json> => {
  const list = await mcp('list_workflows', {})
  const found = (list.agents as Json[]).find((a) => a.name === name)
  if (!found) throw new Error(`agente ${name} não existe`)
  return mcp('manage_agents', { kind: 'agent', action: 'get', id: found.id })
}

test.describe('catálogo vazio', () => {
  const pamis = setupPamis()

  test('UI-AG-01 catálogo vazio explica e oferece criar', async () => {
    const { page } = pamis
    await pamis.goto('/catalog', 'Agentes e Skills')
    await expect(page.getByText('Nenhum agente da Pamis ainda')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Novo agente' }).first()).toBeEnabled()
    await expect(page.getByRole('tab', { name: /Agentes\s*0/ })).toBeVisible()
    await page.getByRole('tab', { name: /Skills/ }).click()
    await expect(page.getByText('Nenhuma skill da Pamis ainda')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nova skill' }).first()).toBeEnabled()
    await expect(page.getByRole('tab', { name: /Skills\s*0/ })).toBeVisible()
    expect(page.url()).toContain('tab=skills')
  })

  test('UI-AG-02 criar agente pela tela grava tudo e volta para a aba', async () => {
    const { page } = pamis
    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    await page.getByRole('button', { name: 'Novo agente' }).first().click()
    await expect(page).toHaveURL(/#\/catalog\/agents\/novo/)
    const create = page.getByRole('button', { name: 'Criar agente' })
    await expect(create).toBeDisabled()

    await page.getByRole('textbox', { name: 'Nome do agente' }).fill('Revisor')
    await page.getByRole('textbox', { name: 'Descrição' }).fill('Revisa o diff antes do PR.')
    await instructionsEditor(page).click()
    await page.keyboard.type('Leia o diff e aponte bugs.')
    await page.getByRole('combobox', { name: 'Modelo' }).fill('Sonnet 5.6')
    await page.keyboard.press('Escape')
    await create.click()

    await expect(page.getByText('Agente criado: Revisor')).toBeVisible()
    await expect(page).toHaveURL(/#\/catalog\?tab=agents$/)
    const row = page.getByRole('row', { name: /Revisor/ })
    await expect(row).toContainText('Pamis')
    await expect(row).toContainText('Sonnet 5.6')

    const agent = await agentByName(pamis.mcp, 'Revisor')
    expect(JSON.stringify(agent)).toContain('Leia o diff e aponte bugs.')
    expect(JSON.stringify(agent)).toContain('Revisa o diff antes do PR.')
  })
})

test.describe('agentes', () => {
  const pamis = setupPamis()

  test('UI-AG-03 editar agente grava ao sair do campo e depois de digitar', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Editor E2E')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    const status = page.getByRole('status').filter({ hasText: /Salv/ })

    await page.getByRole('textbox', { name: 'Descrição' }).fill('Descrição nova')
    await page.getByRole('textbox', { name: 'Nome do agente' }).focus()
    await expect(status).toHaveText('Salvo')
    await until('a descrição no MCP', async () => {
      const a = await pamis.mcp('manage_agents', { kind: 'agent', action: 'get', id })
      return JSON.stringify(a).includes('Descrição nova')
    })

    await instructionsEditor(page).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Primeira frase.')
    await expect(status).toHaveText('Salvo')
    await page.keyboard.type(' Ultima')
    await page.getByRole('button', { name: 'Agentes', exact: true }).click()
    await expect(page).toHaveURL(/#\/catalog\?tab=agents$/)
    await until('as instruções com a última palavra', async () => {
      const a = await pamis.mcp('manage_agents', { kind: 'agent', action: 'get', id })
      return JSON.stringify(a).includes('Primeira frase. Ultima')
    })

    await expect(page.getByRole('row', { name: /Editor E2E/ })).toContainText('herda')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    await expect(page.getByRole('combobox', { name: 'Modelo' })).toHaveValue('')
    await expect(page.getByText('Herdar do workflow')).toBeVisible()
  })

  test('UI-AG-10 modelo sem versão é recusado, e o apelido antigo avisa sem travar', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Apelido E2E')
    const stored = (): Json => pamis.sql('SELECT model FROM agents WHERE id = ?', id)[0]
    const model = page.getByRole('combobox', { name: 'Modelo' })
    const warning = page.getByText('Sem versão, o Claude Code usa a que ele escolher.')

    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    await model.fill('opus')
    await model.blur()
    await expect(page.getByText('Informe o modelo com a versão').first()).toBeVisible()
    await expect(model).toHaveValue('')
    expect(stored()).toEqual({ model: null })

    pamis.sql('UPDATE agents SET model = ? WHERE id = ?', 'opus', id)
    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    await expect(warning).toBeVisible()
    await page.getByRole('textbox', { name: 'Descrição' }).fill('Outra descrição')
    await page.getByRole('textbox', { name: 'Nome do agente' }).focus()
    await expect(page.getByRole('status').filter({ hasText: /Salv/ })).toHaveText('Salvo')
    expect(stored()).toEqual({ model: 'opus' })

    await model.fill('Opus 5.6')
    await model.blur()
    await until('o modelo exato', async () => stored().model === 'claude-opus-5-6')
    await expect(warning).toHaveCount(0)
  })

  test('UI-AG-05 excluir agente em uso é recusado com a lista', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis, 'Revisor E2E')
    const other = await seedAgent(pamis, 'Outro E2E')
    const { team, engineer } = await seedTeam(pamis, agent)
    const wf = await seedWorkflow(pamis, 'Eco', ecoGraph(agent))
    const lead2 = (
      await pamis.mcp('manage_teams', {
        entity: 'member',
        action: 'create',
        team_id: team,
        fields: {
          role: 'Apoiado',
          responsibility: 'x',
          agent_id: other,
          reports_to_member_id: engineer
        },
        support_agents: [{ agent, when_to_use: 'Para revisar' }]
      })
    ).member.id as number
    expect(lead2).toBeGreaterThan(0)

    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    const row = page.getByRole('row', { name: /Revisor E2E/ })
    await expect(row).toContainText('1 workflow · 2 cargos · 1 apoio')
    await page.getByRole('button', { name: 'Mais ações de Revisor E2E' }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Não dá para excluir o agente Revisor E2E')
    await expect(dialog).toContainText('Eco')
    await expect(dialog).toContainText('Tech Lead (Squad E2E)')
    await expect(dialog).toContainText('Engenheiro (Squad E2E)')
    await expect(dialog).toContainText('apoio de Apoiado (Squad E2E)')
    await expect(dialog.getByRole('button')).toHaveText(['Entendi'])
    await dialog.getByRole('button', { name: 'Entendi' }).click()
    await expect(row).toBeVisible()

    await pamis.mcp('write_workflow', { workflow_id: wf, graph: ecoGraph(other) })
    for (const member of await membersOf(pamis.mcp, team))
      await pamis.mcp('manage_teams', {
        entity: 'member',
        action: 'update',
        id: member.id,
        fields: { agent_id: other },
        support_agents: []
      })
    await expect(row).not.toContainText('cargo')
    await page.getByRole('button', { name: 'Mais ações de Revisor E2E' }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    await expect(page.getByRole('dialog')).toContainText('Excluir o agente Revisor E2E?')
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Agente excluído.')).toBeVisible()
    await expect(row).toHaveCount(0)
  })
})

async function membersOf(
  mcp: (n: string, a: Json) => Promise<Json>,
  team: number
): Promise<Json[]> {
  const got = await mcp('manage_teams', { entity: 'team', action: 'get', id: team })
  return (got.members ?? got.team?.members) as Json[]
}

const getAgent = (pamis: Pamis, id: number): Promise<Json> =>
  pamis.mcp('manage_agents', { kind: 'agent', action: 'get', id })

test.describe('agentes: mudança de fora, cópia e catálogo ao vivo', () => {
  const pamis = setupPamis()

  const conflict = (page: Page): Locator =>
    page.getByText('Este agente mudou fora desta tela e você tem mudanças não salvas.')

  /** Digita nas Instruções e, no meio da digitação, o MCP grava outra versão. */
  async function typeWhileRemoteChanges(
    pamis: Pamis,
    id: number,
    remote: string
  ): Promise<Promise<void>> {
    const { page } = pamis
    await instructionsEditor(page).click()
    await page.keyboard.press('Control+End')
    const typing = page.keyboard.type(' local'.repeat(10), { delay: 120 })
    await pamis.mcp('manage_agents', {
      kind: 'agent',
      action: 'update',
      id,
      fields: { instructions: remote }
    })
    await expect(conflict(page)).toBeVisible()
    return typing
  }

  test('UI-AG-04 agente mudado de fora recarrega sozinho, pede a escolha e protege a saída', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Mudado E2E')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')

    await pamis.mcp('manage_agents', {
      kind: 'agent',
      action: 'update',
      id,
      fields: { description: 'Mudou pelo MCP' }
    })
    await expect(page.getByRole('textbox', { name: 'Descrição' })).toHaveValue('Mudou pelo MCP')

    await await typeWhileRemoteChanges(pamis, id, 'Outra do MCP.')
    await expect(page.getByRole('button', { name: 'Manter as minhas' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Carregar a versão nova' })).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('menuitem', { name: 'Workflows' })
      .click()
    const leave = page.getByRole('dialog').filter({ hasText: 'Sair sem salvar?' })
    await expect(leave).toBeVisible()
    await expect(leave.getByRole('button', { name: 'Ficar' })).toBeFocused()
    await leave.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible()
    expect(String((await getAgent(pamis, id)).instructions).trim()).toBe('Outra do MCP.')
  })

  test('[UI-301] Carregar a versão nova enquanto digita fica com a versão de fora', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Carregar E2E')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    const typing = await typeWhileRemoteChanges(pamis, id, 'Instrução nova do MCP.')
    await page.getByRole('button', { name: 'Carregar a versão nova' }).click()
    await typing
    await expect(conflict(page)).toHaveCount(0)
    await expect(instructionsEditor(page)).toHaveText('Instrução nova do MCP.')
    expect(String((await getAgent(pamis, id)).instructions).trim()).toBe('Instrução nova do MCP.')
  })

  test('UI-AG-06 duplicar e excluir pela tela do agente', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Solto E2E')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Duplicar' }).click()
    await expect(page.getByText('Cópia criada: Solto E2E (cópia)')).toBeVisible()
    await page.getByRole('button', { name: 'Agentes', exact: true }).click()
    await page.getByRole('link', { name: 'Solto E2E (cópia)' }).click()
    await expect(page.getByRole('textbox', { name: 'Nome do agente' })).toHaveValue(
      'Solto E2E (cópia)'
    )
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page).toHaveURL(/#\/catalog\?tab=agents$/)
    await expect(page.getByRole('row', { name: /Solto E2E \(cópia\)/ })).toHaveCount(0)
    await expect(page.getByRole('row', { name: /Solto E2E/ })).toHaveCount(1)
  })

  test('UI-AG-09 catálogo ao vivo: agente novo aparece sem recarregar', async () => {
    const { page } = pamis
    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    await seedAgent(pamis, 'Chegou Ao Vivo')
    await expect(page.getByRole('row', { name: /Chegou Ao Vivo/ })).toBeVisible()
  })

  test('[UI-302] falha ao ler skills fica na aba Skills e a aba Agentes segue', async () => {
    const { page } = pamis
    await seedAgent(pamis, 'Segue Vivo')
    await pamis.goto('/workflows', 'Workflows')
    await pamis.failIpc('skill:list')
    try {
      await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
      await expect(page.getByRole('button', { name: 'Tentar de novo' })).toBeVisible()
      await expect(page.getByRole('tab', { name: /Agentes/ })).toBeVisible()
      await page.getByRole('tab', { name: /Agentes/ }).click()
      await expect(page.getByRole('row', { name: /Segue Vivo/ })).toBeVisible()
    } finally {
      await pamis.restoreIpc('skill:list')
    }
  })

  test('[A11Y-30] editor de instruções do agente é uma caixa de texto com nome', async () => {
    const { page } = pamis
    const id = await seedAgent(pamis, 'Rótulo E2E')
    await pamis.goto(`/catalog/agents/${id}`, 'Agente')
    await expect(page.getByRole('textbox', { name: 'Instruções' })).toBeVisible()
  })
})

test.describe('agente do Claude Code', () => {
  const file = { path: '' }
  const pamis = setupPamis({
    beforeStart: (dir) => {
      const agents = join(dir, 'home', '.claude', 'agents')
      mkdirSync(agents, { recursive: true })
      file.path = join(agents, 'auditor.md')
      writeFileSync(
        file.path,
        '---\nname: auditor\ndescription: Audita o código.\n---\n\nTexto original do auditor.\n'
      )
    }
  })

  test('UI-AG-07 agente do Claude Code é só leitura e relê o arquivo no foco', async () => {
    const { page } = pamis
    const before = ((await pamis.mcp('list_workflows', {})).agents as Json[]).length
    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    await page.getByRole('button', { name: 'Procurar no Claude Code' }).click()
    await expect(page.getByText('1 agente do Claude Code encontrado')).toBeVisible()
    const row = page.getByRole('row', { name: /auditor/ })
    await expect(row).toContainText('Claude Code')
    await row.getByRole('link', { name: 'auditor' }).click()
    await expect(page).toHaveURL(/#\/catalog\/agents\/claude\?name=auditor/)
    await expect(page.getByText('Agente do Claude Code · só leitura')).toBeVisible()
    await expect(page.getByText(file.path).first()).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Modelo' })).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Nome do agente' })).toHaveCount(0)
    await expect(page.getByText('Texto original do auditor.')).toBeVisible()

    writeFileSync(
      file.path,
      '---\nname: auditor\ndescription: Audita o código.\n---\n\nTexto novo do auditor.\n'
    )
    // O gerenciador de janelas decide o foco real; o evento é o mesmo que a janela recebe ao voltar.
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')))
    await expect(page.getByText('Texto novo do auditor.')).toBeVisible()
    expect(((await pamis.mcp('list_workflows', {})).agents as Json[]).length).toBe(before)
  })

  test('UI-AG-08 filtros do catálogo e Limpar filtros', async () => {
    const { page } = pamis
    const team = (
      await pamis.mcp('manage_teams', {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name: 'Time Filtro' }
      })
    ).id as number
    await seedAgent(pamis, 'Global Filtro')
    await seedAgent(pamis, 'Do Time Filtro', { team_id: team })
    await pamis.goto('/catalog?tab=agents', 'Agentes e Skills')
    await page.getByRole('button', { name: 'Procurar no Claude Code' }).click()
    await expect(page.getByRole('row', { name: /auditor/ })).toBeVisible()

    const search = page.getByRole('textbox', { name: 'Buscar agentes' })
    await search.fill('nada-disso')
    await expect(page.getByText('Nenhum agente com esses filtros.')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await expect(search).toHaveValue('')
    await expect(page.getByRole('row', { name: /Global Filtro/ })).toBeVisible()

    await page.getByRole('radiogroup', { name: 'Origem' }).getByText('Claude Code').click()
    await expect(page.getByRole('row', { name: /auditor/ })).toBeVisible()
    await expect(page.getByRole('row', { name: /Global Filtro/ })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /Agentes\s*1/ })).toBeVisible()
    await page.getByRole('radiogroup', { name: 'Origem' }).getByText('Todos').click()

    await page.getByRole('combobox', { name: 'Time' }).click()
    await page.getByText('Time Filtro', { exact: true }).filter({ visible: true }).last().click()
    await expect(page.getByRole('row', { name: /Do Time Filtro/ })).toBeVisible()
    await expect(page.getByRole('row', { name: /Global Filtro/ })).toBeVisible()
  })
})
