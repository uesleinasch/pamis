import { expect, test, type Locator, type Page } from '@playwright/test'
import { choose, setupPamis, until, type Json, type Pamis } from './app'
import { at, edge, seedAgent, seedTask, seedTeam, seedWorkflow } from './seeds'

const canvas = (page: Page): Locator =>
  page.getByRole('application', { name: 'Organograma do time' })
const props = (page: Page): Locator => page.getByRole('complementary', { name: 'Propriedades' })
const saved = (page: Page): Locator => page.getByRole('status').filter({ hasText: /^Salvo$/ })
const memberCard = (page: Page, role: string): Locator =>
  canvas(page)
    .getByRole('group')
    .filter({ has: page.getByText(role, { exact: true }) })

async function members(pamis: Pamis, team: number): Promise<Json[]> {
  const got = await pamis.mcp('manage_teams', { entity: 'team', action: 'get', id: team })
  return got.members as Json[]
}

const memberGraph = (memberId: number, prompt: string): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'm', type: 'membro', position: at(280), member_id: memberId, prompt },
    { id: 'fim', type: 'fim', position: at(560), result: 'ok' }
  ],
  edges: [edge('inicio', 'm'), edge('m', 'fim')]
})

async function selectMember(page: Page, role: string): Promise<void> {
  await canvas(page).getByText(role, { exact: true }).click()
  await expect(props(page).getByRole('textbox', { name: 'Cargo' })).toHaveValue(role)
}

test.describe('lista vazia', () => {
  const pamis = setupPamis()

  test('UI-TIME-01 lista vazia convida e Novo time cria e abre o organograma', async () => {
    const { page } = pamis
    await pamis.goto('/teams', 'Times')
    await expect(page.getByText('Nenhum time ainda.')).toBeVisible()
    await expect(page.getByText(/Monte cargos como Tech Lead, Engenheiro e Revisor/)).toBeVisible()
    await page.getByRole('button', { name: 'Novo time' }).first().click()

    const dialog = page.getByRole('dialog', { name: 'Novo time' })
    const save = dialog.getByRole('button', { name: 'Salvar' })
    const name = dialog.getByPlaceholder('Ex.: Squad do app')
    await expect(save).toBeDisabled()
    await name.press('Enter')
    await expect(dialog).toBeVisible()

    await name.fill('Squad do app')
    await expect(save).toBeDisabled()
    await dialog.getByRole('combobox', { name: 'Modelo padrão' }).fill('Haiku 5.5')
    await name.click()
    await expect(save).toBeEnabled()
    await dialog.getByRole('radio', { name: 'Cor violeta' }).click()
    await save.click()
    await expect(page.getByText('Time criado: Squad do app. Monte o organograma.')).toBeVisible()
    await expect(page).toHaveURL(/#\/teams\/\d+$/)
    await expect(page.getByRole('tab', { name: /Organograma/, selected: true })).toBeVisible()
  })

  test('[A11Y-32] campo Nome do modal Novo time tem nome acessível', async () => {
    const { page } = pamis
    await pamis.goto('/teams', 'Times')
    await page.getByRole('button', { name: 'Novo time' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Novo time' })
    await expect(dialog.getByRole('textbox', { name: 'Nome' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
  })
})

test.describe('organograma', () => {
  const pamis = setupPamis()
  let agent = 0

  test.beforeAll(async () => {
    agent = await seedAgent(pamis, 'Revisor E2E')
  })

  test('UI-TIME-03 montar o organograma pela paleta: líder, membros e chefe', async () => {
    const { page } = pamis
    const team = (
      await pamis.mcp('manage_teams', {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name: 'Org' }
      })
    ).id as number
    await pamis.goto(`/teams/${team}`, 'Time')
    const paletteAgent = page
      .getByRole('complementary', { name: 'Paleta' })
      .getByRole('button', { name: /^Revisor E2E/ })
    const cargo = props(page).getByRole('textbox', { name: 'Cargo' })

    for (const role of ['Tech Lead', 'Engenheiro', 'Revisor']) {
      await paletteAgent.dblclick()
      await expect(cargo).toHaveValue('Revisor E2E')
      await cargo.fill(role)
    }
    await expect(memberCard(page, 'Tech Lead')).toContainText('Líder')
    await expect(memberCard(page, 'Engenheiro')).toContainText('Membro')

    await choose(page, props(page).getByRole('combobox', { name: 'Reporta a' }), 'Engenheiro')
    await expect(
      page.getByText('Revisor agora responde a Engenheiro (antes: Tech Lead).')
    ).toBeVisible()
    // Membro novo nasce sem poder delegar: o cartão diz "Não delega" em vez de "Delega a 1 subordinado".
    await expect(memberCard(page, 'Engenheiro')).toContainText(/Delega a 1 subordinado|Não delega/)
    await expect(memberCard(page, 'Revisor')).toContainText('Ninguém abaixo')
    await expect(memberCard(page, 'Tech Lead')).toContainText(/Delega a 1 subordinado|Não delega/)
    await expect(saved(page)).toBeVisible()

    const list = await until('os três membros gravados', async () => {
      const got = await members(pamis, team)
      return got.length === 3 && got.every((m) => !String(m.role).startsWith('Revisor E2E')) && got
    })
    const byRole = new Map(list.map((m) => [m.role as string, m]))
    const idOf = (r: string): unknown => byRole.get(r)?.id
    const bossOf = (r: string): unknown => byRole.get(r)?.reports_to_member_id ?? null
    expect(bossOf('Tech Lead')).toBeNull()
    expect(bossOf('Engenheiro')).toBe(idOf('Tech Lead'))
    expect(bossOf('Revisor')).toBe(idOf('Engenheiro'))
  })

  test('UI-TIME-06 agentes de apoio: quando usar, aviso e limite de oito', async () => {
    const { page } = pamis
    const { team, engineer } = await seedTeam(pamis, agent, 'Apoio E2E')
    const extras: string[] = []
    for (let i = 1; i <= 9; i++) {
      extras.push(`Apoio ${i}`)
      await seedAgent(pamis, `Apoio ${i}`)
    }
    await pamis.goto(`/teams/${team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    const add = props(page).getByRole('button', { name: 'Adicionar agente de apoio' })

    await add.click()
    await page.getByRole('menuitem', { name: 'Apoio 1' }).click()
    await expect(props(page).getByText('1 de 8')).toBeVisible()
    const when = props(page).getByRole('textbox', { name: 'Quando usar' }).first()
    await expect(when).toHaveValue('')
    await page.getByRole('button', { name: /^Problemas/ }).click()
    await expect(page.getByText(/Diga quando usar Apoio 1/).first()).toBeVisible()
    await expect(saved(page)).toBeVisible()
    await expect(memberCard(page, 'Engenheiro')).toContainText('+1 de apoio')
    await when.fill('Para revisar o diff')

    for (let i = 2; i <= 8; i++) {
      await add.click()
      await page.getByRole('menuitem', { name: `Apoio ${i}`, exact: true }).click()
      await expect(props(page).getByText(`${i} de 8`)).toBeVisible()
    }
    await expect(add).toBeDisabled()
    await expect(
      props(page).getByText('Limite de 8 agentes de apoio por membro. Tire um para pôr outro.')
    ).toBeVisible()

    await props(page).getByRole('combobox', { name: 'Agente de apoio 1' }).click()
    const listbox = page.getByRole('listbox')
    await expect(listbox.getByRole('option', { name: 'Apoio 9' })).toHaveCount(1)
    await expect(listbox.getByRole('option', { name: 'Revisor E2E' })).toHaveCount(0)
    await expect(listbox.getByRole('option', { name: 'Apoio 2' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await when.fill('x'.repeat(320))
    await expect(when).toHaveValue('x'.repeat(300))
    await when.fill('Para revisar o diff')

    await until('os oito apoios na ordem da tela', async () => {
      const m = (await members(pamis, team)).find((x) => x.id === engineer) as Json
      const support = (m.support_agents ?? []) as Json[]
      const names = support.map((s) => s.name ?? s.agent_name)
      return (
        support.length === 8 &&
        JSON.stringify(names) === JSON.stringify(extras.slice(0, 8)) &&
        support[0].when_to_use === 'Para revisar o diff'
      )
    })
  })

  test('UI-TIME-08 modo iterativo aparece no cartão e chega ao passo', async () => {
    const { page } = pamis
    const { team, engineer } = await seedTeam(pamis, agent, 'Iterativo E2E')
    const wf = await seedWorkflow(pamis, 'Listar tools', memberGraph(engineer, 'LISTAR_TOOLS'), {
      team_id: team
    })
    await pamis.goto(`/teams/${team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    const toggle = props(page).getByRole('switch', { name: 'Modo iterativo' })
    await expect(props(page).getByText(/Desligado \(padrão\)/)).toBeVisible()
    await toggle.click()
    await expect(props(page).getByText(/Ligado: quando faltar uma decisão sua/)).toBeVisible()
    await expect(memberCard(page, 'Engenheiro')).toContainText('Modo iterativo: pergunta a você')
    await props(page)
      .getByRole('button', { name: /O que o Claude Code recebe/ })
      .click()
    await expect(
      props(page)
        .getByText(/ask_user/)
        .first()
    ).toBeVisible()
    await expect(saved(page)).toBeVisible()

    const output = async (): Promise<string> => {
      const run = (await pamis.mcp('run_workflow', { workflow_id: wf, input: 'x' })).run_id
      const done = await until('a execução terminar', async () => {
        const r = await pamis.mcp('workflow_runs', { action: 'get', run_id: run })
        return r.status === 'ok' && r
      })
      return JSON.stringify(done)
    }
    expect(await output()).toMatch(/TOOLS [^"]*ask_user/)

    await toggle.click()
    await expect(memberCard(page, 'Engenheiro')).not.toContainText('Modo iterativo')
    await expect(saved(page)).toBeVisible()
    const off = await output()
    expect(off).toContain('TOOLS ')
    expect(off).not.toMatch(/TOOLS [^"]*ask_user/)
  })

  test('UI-TIME-10 apagar membro usado em workflow é recusado', async () => {
    const { page } = pamis
    const { team, engineer } = await seedTeam(pamis, agent, 'Uso E2E')
    await seedWorkflow(pamis, 'Fluxo do engenheiro', memberGraph(engineer, 'oi'), { team_id: team })
    await pamis.goto(`/teams/${team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('button', { name: 'Apagar membro' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Não dá para apagar Engenheiro')
    await expect(dialog).toContainText('Fluxo do engenheiro')
    await dialog.getByRole('button', { name: 'Entendi' }).click()
    await expect(canvas(page).getByText('Engenheiro', { exact: true })).toBeVisible()
    expect((await members(pamis, team)).some((m) => m.id === engineer)).toBe(true)
  })

  test('UI-TIME-11 apagar o líder com subordinados é recusado; o do meio passa os dele ao chefe', async () => {
    const { page } = pamis
    const { team, lead, engineer } = await seedTeam(pamis, agent, 'Meio E2E')
    const reviewer = (
      await pamis.mcp('manage_teams', {
        entity: 'member',
        action: 'create',
        team_id: team,
        fields: {
          role: 'Revisor',
          responsibility: 'x',
          agent_id: agent,
          reports_to_member_id: engineer
        }
      })
    ).member.id as number
    await pamis.goto(`/teams/${team}`, 'Time')

    await selectMember(page, 'Tech Lead')
    await props(page).getByRole('button', { name: 'Apagar membro' }).click()
    const warn = page.getByRole('dialog')
    await expect(warn).toContainText('Escolha outro líder antes')
    await expect(warn).toContainText(
      'Tech Lead é o líder e tem subordinados. Use Tornar líder em outro membro e apague depois.'
    )
    await warn.getByRole('button', { name: 'Entendi' }).click()

    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('button', { name: 'Apagar membro' }).click()
    const confirm = page.getByRole('dialog')
    await expect(confirm).toContainText('Apagar o membro Engenheiro?')
    await confirm.getByRole('button', { name: 'Apagar' }).click()
    await expect(page.getByText('Membro apagado')).toBeVisible()
    await expect(canvas(page).getByText('Engenheiro', { exact: true })).toHaveCount(0)
    await expect(saved(page)).toBeVisible()
    await until('o Revisor sob o Tech Lead', async () => {
      const list = await members(pamis, team)
      const r = list.find((m) => m.id === reviewer)
      return list.length === 2 && r?.reports_to_member_id === lead
    })

    await canvas(page).click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+z')
    await expect(canvas(page).getByText('Engenheiro', { exact: true })).toBeVisible()
    await expect(saved(page)).toBeVisible()
    await until('o Engenheiro de volta com o mesmo id', async () => {
      const list = await members(pamis, team)
      const r = list.find((m) => m.id === reviewer)
      return list.some((m) => m.id === engineer) && r?.reports_to_member_id === engineer
    })
  })

  test('UI-TIME-12 excluir time com tarefas ou workflows é recusado nos três caminhos', async () => {
    const { page } = pamis
    const { team, engineer } = await seedTeam(pamis, agent, 'Squad Excluir')
    await seedWorkflow(pamis, 'Fluxo do time', memberGraph(engineer, 'oi'), { team_id: team })
    const task = await seedTask(pamis, 'Tarefa do time')
    await pamis.mcp('update_task', { id: task, team: team })

    const refused = async (): Promise<void> => {
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Não dá para excluir o time Squad Excluir')
      await expect(dialog).toContainText('1 tarefa está com este time')
      await expect(dialog).toContainText('1 workflow é do time')
      await dialog.getByRole('button', { name: 'Entendi' }).click()
      await expect(dialog).toHaveCount(0)
    }

    await pamis.goto('/teams', 'Times')
    await page.getByRole('button', { name: 'Mais ações de Squad Excluir' }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    await refused()

    await pamis.goto(`/teams/${team}`, 'Time')
    await page.getByRole('main').getByRole('button', { name: 'Mais ações', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Excluir time…' }).click()
    await refused()

    await page.getByRole('tab', { name: 'Configuração' }).click()
    await page.getByRole('button', { name: 'Excluir time' }).click()
    await refused()
    expect((await pamis.mcp('manage_teams', { entity: 'team', action: 'get', id: team })).id).toBe(
      team
    )

    const empty = (
      await pamis.mcp('manage_teams', {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name: 'Time Vazio' }
      })
    ).id as number
    await pamis.goto('/teams', 'Times')
    await page.getByRole('button', { name: 'Mais ações de Time Vazio' }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    const confirm = page.getByRole('dialog')
    await expect(confirm).toContainText('Excluir o time Time Vazio?')
    await expect(confirm).toContainText(
      'O organograma sai junto. Agentes e skills continuam no catálogo.'
    )
    await confirm.getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Time excluído')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Time Vazio' })).toHaveCount(0)
    await expect(
      pamis.mcp('manage_teams', { entity: 'team', action: 'get', id: empty })
    ).rejects.toThrow()
    const list = await pamis.mcp('list_workflows', {})
    expect((list.agents as Json[]).some((a) => a.id === agent)).toBe(true)
  })
})

test.describe('trabalho do time', () => {
  const pamis = setupPamis()
  let agent = 0

  test.beforeAll(async () => {
    agent = await seedAgent(pamis, 'Revisor E2E')
  })

  test.afterEach(async () => {
    const { runs } = await pamis.mcp('workflow_runs', { action: 'list' })
    for (const r of runs as Json[])
      if (['fila', 'rodando', 'pausada', 'aguardando'].includes(r.status))
        await pamis.mcp('workflow_runs', { action: 'cancel', run_id: r.id }).catch(() => undefined)
  })

  async function teamWithEntry(name: string, prompt = 'DORMIR'): Promise<Json> {
    const t = await seedTeam(pamis, agent, name)
    const wf = await seedWorkflow(pamis, `Entrada ${name}`, memberGraph(t.engineer, prompt), {
      team_id: t.team
    })
    await pamis.mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: t.team,
      entries: [{ workflow_id: wf, mode: 'cadeia', enabled: true }]
    })
    return { ...t, wf }
  }

  async function deliverByTaskScreen(page: Page, task: number, team: string): Promise<void> {
    await pamis.goto(`/task/${task}`, 'Tarefa')
    await page.getByRole('tab', { name: 'Detalhes' }).click()
    await choose(page, page.getByRole('combobox', { name: 'Time da tarefa' }), team)
  }

  test('UI-TIME-16 entregar tarefa ao time pela tarefa confirma só na primeira vez', async () => {
    const { page } = pamis
    const t = await teamWithEntry('Squad Fila')
    const first = await seedTask(pamis, 'Primeira E2E')
    const second = await seedTask(pamis, 'Segunda E2E')

    await deliverByTaskScreen(page, first, 'Squad Fila')
    const dialog = page
      .getByRole('dialog')
      .filter({ hasText: 'Entregar a tarefa ao time Squad Fila?' })
    await expect(dialog).toContainText('Entrada Squad Fila')
    await dialog.getByRole('button', { name: 'Entregar ao time' }).click()
    await expect(page.getByText('Entregue ao time Squad Fila: 1 workflow na fila.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Time Squad Fila: Trabalhando/ })).toBeVisible()
    await until('a tarefa em executando', async () => {
      const got = await pamis.mcp('get_task', { id: first })
      return (got.task ?? got).status === 'executando'
    })

    await deliverByTaskScreen(page, second, 'Squad Fila')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Time Squad Fila: Na fila/ })).toBeVisible()

    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByText('Agora', { exact: true })).toBeVisible()
    await expect(main.getByText('Primeira E2E')).toBeVisible()
    await expect(main.getByText('Engenheiro').first()).toBeVisible()
    await expect(
      main.getByRole('button', { name: /^1 de 1, Entrada Squad Fila, em cadeia: Rodando/ })
    ).toBeVisible()
    await expect(main.getByText('Esperando a vez', { exact: true })).toBeVisible()
    await expect(main.getByText('Segunda E2E')).toBeVisible()
  })

  test('[A11Y-33] tarefa da fila do time é um link alcançável pelo teclado', async () => {
    const { page } = pamis
    const t = await teamWithEntry('Squad Link')
    const task = await seedTask(pamis, 'Tarefa Linkada')
    await pamis.mcp('update_task', { id: task, team: t.team })
    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    await expect(page.getByText('Tarefa Linkada')).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: /Tarefa Linkada/ })).toBeVisible()
  })

  test('UI-TIME-17 tarefa bloqueada não entra no time', async () => {
    const { page } = pamis
    await teamWithEntry('Squad Bloqueio')
    const blocker = await seedTask(pamis, 'Antes E2E')
    const task = await seedTask(pamis, 'Bloqueada E2E')
    await pamis.mcp('task_dependencies', { action: 'add', task_id: task, depends_on_id: blocker })
    const runsBefore = ((await pamis.mcp('workflow_runs', { action: 'list' })).runs as Json[])
      .length

    await deliverByTaskScreen(page, task, 'Squad Bloqueio')
    await expect(
      page.getByText(
        'Tarefa bloqueada por dependências não concluídas: foi recusada e não entrou na fila do time.'
      )
    ).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Time da tarefa' })).toHaveValue('')
    await expect(
      page.getByRole('button', { name: 'Time: nenhum. Entregar a um time' })
    ).toBeVisible()
    const got = await pamis.mcp('get_task', { id: task })
    expect((got.task ?? got).team_id ?? null).toBeNull()
    expect(((await pamis.mcp('workflow_runs', { action: 'list' })).runs as Json[]).length).toBe(
      runsBefore
    )
  })
})

test.describe('lista, organograma e configuração', () => {
  const pamis = setupPamis()
  let agent = 0

  test.beforeAll(async () => {
    agent = await seedAgent(pamis, 'Revisor E2E')
  })

  async function richTeam(name: string): Promise<Json> {
    const t = await seedTeam(pamis, agent, name)
    const wf = await seedWorkflow(pamis, `Entrada ${name}`, memberGraph(t.engineer, 'oi'), {
      team_id: t.team
    })
    await pamis.mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: t.team,
      entries: [{ workflow_id: wf, mode: 'cadeia', enabled: true }]
    })
    const task = await seedTask(pamis, `Tarefa ${name}`)
    await pamis.mcp('update_task', { id: task, team: t.team })
    return { ...t, wf, task }
  }

  const reviewerUnder = async (team: number, boss: number): Promise<number> =>
    (
      await pamis.mcp('manage_teams', {
        entity: 'member',
        action: 'create',
        team_id: team,
        fields: {
          role: 'Revisor',
          responsibility: 'x',
          agent_id: agent,
          reports_to_member_id: boss
        }
      })
    ).member.id as number

  test('UI-TIME-02 lista cheia: card, tabela, menu e visão lembrada', async () => {
    const { page } = pamis
    const t = await richTeam('Squad Lista')
    await pamis.mcp('manage_teams', {
      entity: 'team',
      action: 'create',
      fields: { default_model: 'Haiku 5.5', name: 'Sem Gente' }
    })
    await pamis.goto('/teams', 'Times')
    const main = page.getByRole('main')
    await expect(main).toContainText('Tech Lead · Revisor E2E')
    await expect(main).toContainText('Sem organograma')
    await expect(main).toContainText('Nenhum workflow')
    await expect(main).toContainText('Entrada Squad Lista')

    await page.getByRole('button', { name: 'Mais ações de Squad Lista' }).click()
    const menu = page.getByRole('menu').filter({ hasText: 'Ver workflows do time' })
    for (const item of [
      'Abrir organograma',
      'Tarefas',
      'Entrada',
      'Fila',
      'Ver workflows do time',
      'Excluir…'
    ])
      await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Ver workflows do time' }).click()
    await expect(page).toHaveURL(new RegExp(`#/workflows\\?team=${t.team}`))
    await expect(page.getByRole('row', { name: /Entrada Squad Lista/ })).toBeVisible()

    await pamis.goto('/teams', 'Times')
    await page.getByRole('radiogroup', { name: 'Visualização' }).getByText('Tabela').click()
    await expect(page.getByRole('row', { name: /Squad Lista/ })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('row', { name: /Squad Lista/ })).toBeVisible()
    await page.getByRole('row', { name: /Squad Lista/ }).click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Ver workflows do time' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('radiogroup', { name: 'Visualização' }).getByText('Cards').click()
  })

  test('[A11Y-06] link das tarefas do card trata o singular', async () => {
    const { page } = pamis
    await richTeam('Squad Singular')
    await pamis.goto('/teams', 'Times')
    await expect(page.getByRole('link', { name: 'Ver a 1 tarefa do time' })).toBeVisible()
  })

  test('UI-TIME-25 nome do card pelo teclado: dica com o nome e Enter abre o time', async () => {
    const { page } = pamis
    const name = 'Squad do Teclado com Nome Bem Comprido'
    const team = (
      await pamis.mcp('manage_teams', {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name }
      })
    ).id as number
    await pamis.goto('/teams', 'Times')
    const link = page.getByRole('link', { name, exact: true })
    await link.focus()
    await expect(page.getByRole('tooltip').filter({ hasText: name })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`#/teams/${team}$`))
  })

  test('UI-TIME-04 Reporta a não oferece quem está abaixo e o líder único fica no topo', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Ciclo')
    await reviewerUnder(t.team, t.engineer)
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('combobox', { name: 'Reporta a' }).click()
    const listbox = page.getByRole('listbox')
    await expect(listbox.getByRole('option', { name: 'Tech Lead', exact: true })).toHaveCount(1)
    await expect(listbox.getByRole('option', { name: 'Revisor', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(props(page)).toContainText('Quem está abaixo dele não aparece: fecharia um ciclo.')

    await selectMember(page, 'Tech Lead')
    await expect(props(page)).toContainText('Líder do time: fica no topo e não responde a ninguém.')
    await expect(props(page).getByRole('combobox', { name: 'Reporta a' })).toHaveCount(0)
    const list = await members(pamis, t.team)
    expect(list.find((m) => m.role === 'Tech Lead')?.reports_to_member_id).toBeNull()
  })

  test('UI-TIME-05 cargo vazio não é gravado e a tela avisa', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Cargo')
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('textbox', { name: 'Cargo' }).fill('')
    await expect(page.getByText('Não salvo')).toBeVisible()
    await expect(canvas(page).getByRole('img', { name: 'Erro' })).toBeVisible()
    await page.getByRole('button', { name: /^Problemas/ }).click()
    await expect(page.getByText('O cargo está vazio.').first()).toBeVisible()
    await page.keyboard.press('Escape')
    expect((await members(pamis, t.team)).some((m) => m.role === 'Engenheiro')).toBe(true)

    await page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('menuitem', { name: 'Workflows' })
      .click()
    await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible()
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await expect(canvas(page).getByText('Engenheiro', { exact: true })).toBeVisible()
    expect((await members(pamis, t.team)).some((m) => m.role === 'Engenheiro')).toBe(true)
  })

  test('UI-TIME-07 trocar o principal por um apoio tira o apoio da lista', async () => {
    const { page } = pamis
    const other = await seedAgent(pamis, 'Apoio Troca')
    const t = await seedTeam(pamis, agent, 'Squad Troca')
    await pamis.mcp('manage_teams', {
      entity: 'member',
      action: 'update',
      id: t.engineer,
      support_agents: [{ agent: other, when_to_use: 'Para revisar' }]
    })
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await expect(props(page).getByText('1 de 8')).toBeVisible()
    await choose(
      page,
      props(page).getByRole('combobox', { name: 'Agente principal' }),
      'Apoio Troca'
    )
    await expect(props(page).getByText('0 de 8')).toBeVisible()
    await expect(saved(page)).toBeVisible()
    await until('o MCP com o principal trocado e sem apoio', async () => {
      const m = (await members(pamis, t.team)).find((x) => x.id === t.engineer) as Json
      return m.agent_id === other && (m.support_agents as Json[]).length === 0
    })
  })

  test('UI-TIME-09 desligar do chefe, desfazer e tornar líder', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Ramos')
    await reviewerUnder(t.team, t.engineer)
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('button', { name: 'Desligar do chefe' }).click()
    await expect(
      page.getByText(
        'Engenheiro saiu de baixo de Tech Lead e agora lidera o próprio ramo, com 1 membro abaixo dele.'
      )
    ).toBeVisible()
    await expect(memberCard(page, 'Engenheiro')).toContainText('Líder')
    await page.getByRole('button', { name: /^Problemas/ }).click()
    await expect(page.getByText(/O time tem 2 líderes/).first()).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Desfazer' }).click()
    await expect(memberCard(page, 'Engenheiro')).toContainText('Membro')
    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('button', { name: 'Tornar líder' }).click()
    await expect(
      page.getByText('Engenheiro é o novo líder. Tech Lead passa a responder a ele.')
    ).toBeVisible()
    await expect(saved(page)).toBeVisible()
    await until('um líder só, o Engenheiro', async () => {
      const list = await members(pamis, t.team)
      const leaders = list.filter((m) => m.reports_to_member_id === null)
      return leaders.length === 1 && leaders[0].id === t.engineer
    })
  })

  test('UI-TIME-14 time mudado de fora, saída com aviso e time excluído', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Fora')
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await pamis.mcp('manage_teams', {
      entity: 'team',
      action: 'update',
      id: t.team,
      fields: { name: 'Squad Renomeado' }
    })
    await expect(page.getByRole('textbox', { name: 'Nome do time' })).toHaveValue('Squad Renomeado')

    await selectMember(page, 'Engenheiro')
    await props(page).getByRole('textbox', { name: 'Cargo' }).fill('Engenheira')
    await pamis.mcp('manage_teams', {
      entity: 'member',
      action: 'update',
      id: t.lead,
      fields: { role: 'Chefe' }
    })
    await expect(page.getByRole('button', { name: 'Manter as minhas' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Carregar a versão nova' })).toBeVisible()
    await page.getByRole('tab', { name: /Fila/ }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('menuitem', { name: 'Workflows' })
      .click()
    const leave = page.getByRole('dialog').filter({ hasText: 'Sair sem salvar?' })
    await expect(leave).toBeVisible()
    await leave.getByRole('button', { name: 'Ficar' }).click()
    await page.getByRole('button', { name: 'Carregar a versão nova' }).click()

    const first = await pamis
      .mcp('manage_teams', { entity: 'team', action: 'delete', id: t.team })
      .then(
        () => null,
        (error: Error) => /"confirm_token":"([^"]+)"/.exec(error.message)?.[1]
      )
    await pamis.mcp('manage_teams', {
      entity: 'team',
      action: 'delete',
      id: t.team,
      confirm_token: first
    })
    await expect(page.getByText('Time não encontrado')).toBeVisible()
    await expect(page.getByRole('button', { name: /Times/ }).first()).toBeVisible()
  })

  test('UI-TIME-15 aba Entrada grava na hora: adicionar, ordenar, modo, ligar e tirar', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Entrada')
    await seedWorkflow(pamis, 'Primeiro WF', memberGraph(t.engineer, 'a'), { team_id: t.team })
    await seedWorkflow(pamis, 'Segundo WF', memberGraph(t.engineer, 'b'), { team_id: t.team })
    const entry = async (): Promise<Json[]> =>
      (await pamis.mcp('manage_teams', { entity: 'team', action: 'get', id: t.team }))
        .entry as Json[]
    await pamis.goto(`/teams/${t.team}?tab=entrada`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByText('Sem workflow de entrada')).toBeVisible()
    const add = main.getByRole('combobox', { name: 'Adicionar workflow de entrada' })
    await choose(page, add, 'Primeiro WF')
    await choose(page, add, 'Segundo WF')
    await expect(main.getByText('Ao receber uma tarefa')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Subir Primeiro WF' })).toBeDisabled()
    await expect(main.getByRole('button', { name: 'Descer Segundo WF' })).toBeDisabled()

    await main.getByRole('button', { name: 'Descer Primeiro WF' }).click()
    await until(
      'a ordem nova no MCP',
      async () => (await entry()).map((e) => e.workflow_name).join() === 'Segundo WF,Primeiro WF'
    )
    const row = (name: string): Locator =>
      main.locator('[draggable="true"]').filter({ hasText: name })
    await row('Primeiro WF').getByText('Isolado').click()
    await main.getByRole('switch', { name: 'Ligar Segundo WF' }).click()
    await until('modo e ligado gravados', async () => {
      const list = await entry()
      return (
        list.find((e) => e.workflow_name === 'Primeiro WF')?.mode === 'isolado' &&
        list.find((e) => e.workflow_name === 'Segundo WF')?.enabled === false
      )
    })

    await pamis.goto(`/workflows?team=${t.team}`, 'Workflows')
    await expect(page.getByRole('row', { name: /Primeiro WF/ })).toContainText('Entrada do time')
    await expect(page.getByRole('row', { name: /Primeiro WF/ })).toContainText('Tarefa recebida')

    await pamis.goto(`/teams/${t.team}?tab=entrada`, 'Time')
    await main.getByRole('button', { name: 'Tirar Segundo WF da entrada' }).click()
    await until('só um na entrada', async () => (await entry()).length === 1)
  })

  test('UI-TIME-31 workflow compartilhado: nos dois times, na entrada, no membro e ao excluir', async () => {
    const { page } = pamis
    const owner = await seedTeam(pamis, agent, 'Dono do fluxo')
    const guest = await seedTeam(pamis, agent, 'Convidado')
    const share = { team: guest.team, member_map: { [owner.engineer]: guest.engineer } }
    await seedWorkflow(pamis, 'Fluxo comum', memberGraph(owner.engineer, 'oi'), {
      team_id: owner.team,
      shared_with: [share]
    })
    const half = await seedWorkflow(pamis, 'Fluxo pela metade', memberGraph(owner.engineer, 'x'), {
      team_id: owner.team,
      shared_with: [share]
    })
    await pamis.mcp('write_workflow', { workflow_id: half, graph: memberGraph(owner.lead, 'x') })

    for (const team of [owner.team, guest.team]) {
      await pamis.goto(`/workflows?team=${team}`, 'Workflows')
      await expect(page.getByRole('row', { name: /Fluxo comum/ })).toContainText(
        'Compartilhado · de Dono do fluxo'
      )
    }

    await pamis.goto(`/teams/${guest.team}?tab=entrada`, 'Time')
    const main = page.getByRole('main')
    const add = main.getByRole('combobox', { name: 'Adicionar workflow de entrada' })
    await choose(page, add, 'Fluxo comum')
    await expect(
      main.locator('[draggable="true"]').filter({ hasText: 'Fluxo comum' })
    ).toContainText('Compartilhado · de Dono do fluxo')
    await add.click()
    await expect(
      page.getByTitle('Fluxo pela metade · falta escolher membros', { exact: true })
    ).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')

    await pamis.goto(`/teams/${guest.team}`, 'Time')
    await selectMember(page, 'Engenheiro')
    await choose(
      page,
      props(page).getByRole('combobox', { name: 'Workflows que dispara' }),
      'Fluxo comum'
    )
    await page.keyboard.press('Escape')
    await until('o membro dispara o compartilhado', async () =>
      (await members(pamis, guest.team)).some(
        (m) => m.id === guest.engineer && (m.workflow_ids as number[]).length === 1
      )
    )

    await pamis.goto('/teams', 'Times')
    await page.getByRole('button', { name: 'Mais ações de Convidado' }).click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('ele usa Fluxo comum, Fluxo pela metade, de outro time')
    await dialog.getByRole('button', { name: 'Entendi' }).click()
  })

  test('UI-TIME-22 configuração: acesso total, limites de fábrica e pasta protegida', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Config')
    await pamis.goto(`/teams/${t.team}?tab=config`, 'Time')
    const main = page.getByRole('main')
    const total = main
      .getByRole('radiogroup', { name: 'Permissões' })
      .getByText('Acesso total', { exact: true })
    await total.click()
    const ask = page.getByRole('dialog').filter({ hasText: 'Dar acesso total ao time?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Manter restrita' }).click()
    await expect(main.getByRole('radio', { name: /^Restrita/ })).toBeChecked()
    await total.click()
    await page
      .getByRole('dialog')
      .filter({ hasText: 'Dar acesso total ao time?' })
      .getByRole('button', { name: 'Dar acesso total' })
      .click()
    await expect(main.getByText('Este time roda com acesso total')).toBeVisible()
    const stored = (): Promise<Json> =>
      pamis.mcp('manage_teams', { entity: 'team', action: 'get', id: t.team })
    await until('acesso total gravado', async () => (await stored()).permission_mode === 'total')

    const spins = main.getByRole('spinbutton')
    await spins.nth(1).fill('5')
    await spins.nth(1).blur()
    await expect(main.getByRole('button', { name: 'Voltar aos de fábrica' })).toBeVisible()
    await until('delegações 5 gravadas', async () => (await stored()).max_delegations_per_run === 5)
    await main.getByRole('button', { name: 'Voltar aos de fábrica' }).click()
    await expect(main.getByText('Valores de fábrica')).toBeVisible()
    await expect(spins.nth(1)).toHaveValue('10')
    await until(
      'delegações de fábrica',
      async () => (await stored()).max_delegations_per_run === 10
    )

    const dir = main.getByPlaceholder('~/Code/…')
    await dir.fill('/etc')
    await dir.blur()
    await expect(page.getByText(/Pasta protegida: \/etc/).first()).toBeVisible()
    expect((await stored()).working_dir).toBeNull()
  })

  test('[A11Y-32] campos da Configuração do time têm nome acessível', async () => {
    const { page } = pamis
    const t = await seedTeam(pamis, agent, 'Squad Rótulos')
    await pamis.goto(`/teams/${t.team}?tab=config`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByRole('textbox', { name: 'Nome', exact: true })).toBeVisible()
    await expect(main.getByRole('combobox', { name: 'Modelo padrão' })).toBeVisible()
    await expect(main.getByRole('spinbutton', { name: /Profundidade máxima/ })).toBeVisible()
    await expect(main.getByRole('spinbutton', { name: /Delegações/ })).toBeVisible()
  })

  test('UI-TIME-30 time sem modelo avisa, não roda e volta a rodar com o modelo escolhido', async () => {
    const { page } = pamis
    const t = await richTeam('Squad Modelo')
    const stored = (): unknown =>
      pamis.sql('SELECT default_model FROM agent_teams WHERE id = ?', t.team)
    const wf = await seedWorkflow(pamis, 'Do time sem modelo', memberGraph(t.lead, 'oi'), {
      team_id: t.team
    })
    pamis.sql('UPDATE agent_teams SET default_model = NULL WHERE id = ?', t.team)
    await expect(pamis.mcp('run_workflow', { workflow_id: wf })).rejects.toThrow(/está sem modelo/)

    await pamis.goto(`/teams/${t.team}?tab=entrada`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByText('Este time está sem modelo')).toBeVisible()
    await main.getByRole('button', { name: 'Escolher modelo' }).click()
    await expect(main.getByText('Sem modelo, o time não começa execução nova.')).toBeVisible()
    const field = main.getByRole('combobox', { name: 'Modelo padrão' })
    await field.fill('Haiku 5.5')
    await field.blur()
    await until('modelo gravado', async () => JSON.stringify(stored()).includes('claude-haiku-5-5'))

    await field.fill('')
    await field.blur()
    await expect(
      page.getByText('O time precisa de um modelo. Escolha outro no lugar.')
    ).toBeVisible()
    await expect(field).toHaveValue('Haiku 5.5')
    expect(JSON.stringify(stored())).toContain('claude-haiku-5-5')
  })

  test('UI-TIME-24 abas do time pela URL e falha isolada na Fila', async () => {
    const { page } = pamis
    const t = await richTeam('Squad Abas')
    const tabs: [string, RegExp][] = [
      ['tarefas', /Tarefas\s*1/],
      ['entrada', /Entrada\s*1/],
      ['config', /Configuração/],
      ['fila', /Fila/]
    ]
    for (const [tab, name] of tabs) {
      await pamis.goto('/teams', 'Times')
      await pamis.goto(`/teams/${t.team}?tab=${tab}`, 'Time')
      await expect(page.getByRole('tab', { name, selected: true })).toBeVisible()
    }
    await pamis.goto('/teams', 'Times')
    await pamis.goto(`/teams/${t.team}?member=${t.engineer}`, 'Time')
    await expect(page.getByRole('tab', { name: /Organograma/, selected: true })).toBeVisible()
    await expect(props(page).getByRole('textbox', { name: 'Cargo' })).toHaveValue('Engenheiro')

    await pamis.failIpc('team:queue')
    try {
      await pamis.goto('/teams', 'Times')
      await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
      await expect(page.getByRole('button', { name: /Tentar de novo/ })).toBeVisible()
      await page.getByRole('tab', { name: /Entrada/ }).click()
      await expect(page.getByRole('main').getByText(`Entrada Squad Abas`).first()).toBeVisible()
    } finally {
      await pamis.restoreIpc('team:queue')
    }
  })
})

test.describe('fila do time', () => {
  const pamis = setupPamis()
  let agent = 0

  test.beforeAll(async () => {
    agent = await seedAgent(pamis, 'Revisor E2E')
  })

  test.afterEach(async () => {
    const { runs } = await pamis.mcp('workflow_runs', { action: 'list' })
    for (const r of runs as Json[])
      if (['fila', 'rodando', 'pausada', 'aguardando'].includes(r.status))
        await pamis.mcp('workflow_runs', { action: 'cancel', run_id: r.id }).catch(() => undefined)
  })

  async function teamWith(name: string, graph: (engineer: number) => Json): Promise<Json> {
    const t = await seedTeam(pamis, agent, name)
    const wf = await seedWorkflow(pamis, `Entrada ${name}`, graph(t.engineer), { team_id: t.team })
    await pamis.mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: t.team,
      entries: [{ workflow_id: wf, mode: 'cadeia', enabled: true }]
    })
    return { ...t, wf }
  }

  const runsOf = async (task: number): Promise<Json[]> =>
    ((await pamis.mcp('workflow_runs', { action: 'list' })).runs as Json[]).filter(
      (r) => r.task_id === task
    )

  const deliver = async (team: number, name: string): Promise<number> => {
    const task = await seedTask(pamis, name)
    await pamis.mcp('update_task', { id: task, team })
    return task
  }

  test('UI-TIME-18 fila ao vivo: cancelar a execução atual passa a vez sem tocar na tela', async () => {
    const { page } = pamis
    const t = await teamWith('Squad Vivo', (m) => memberGraph(m, 'DORMIR'))
    const first = await deliver(t.team, 'Vivo Um')
    await deliver(t.team, 'Vivo Dois')
    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    const main = page.getByRole('main')
    const now = main.getByRole('button', {
      name: /^1 de 1, Entrada Squad Vivo, em cadeia: Rodando/
    })
    await expect(now).toBeVisible()
    await expect(main.getByText('Esperando a vez', { exact: true })).toBeVisible()
    const [running] = await until('a execução da primeira', async () => {
      const r = (await runsOf(first)).filter((x) => x.status === 'rodando')
      return r.length ? r : null
    })
    await pamis.mcp('workflow_runs', { action: 'cancel', run_id: running.id })
    await expect(main.getByText('Recebimentos recentes')).toBeVisible()
    await expect(main.getByText('Ninguém esperando.')).toBeVisible()
    await expect(main.getByText(/#\d+ Vivo Dois/).first()).toBeVisible()
    await expect(
      main.getByRole('button', { name: new RegExp(`Abrir a execução #${running.id}$`) })
    ).toHaveCount(0)
  })

  test('UI-TIME-19 tirar da fila e tirar do time', async () => {
    const { page } = pamis
    const t = await teamWith('Squad Tirar', (m) => memberGraph(m, 'DORMIR'))
    const running = await deliver(t.team, 'Tirar Rodando')
    const waiting = await deliver(t.team, 'Tirar Esperando')
    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    const main = page.getByRole('main')
    await main.getByRole('button', { name: 'Tirar da fila' }).click()
    const pop = page.getByRole('tooltip').filter({ hasText: 'Tirar esta tarefa da fila?' })
    await expect(pop).toContainText(
      'Ela continua no time, sem rodar. Use Enviar de novo ao time na tarefa para pôr de volta.'
    )
    await expect(pop.getByRole('button', { name: 'Voltar' })).toBeVisible()
    await pop.getByRole('button', { name: 'Tirar da fila' }).click()
    await expect(
      page.getByText('Tarefa fora da fila. Ela continua no time, sem rodar.')
    ).toBeVisible()

    await page.getByRole('tab', { name: /Tarefas/ }).click()
    await expect(main.getByRole('row', { name: /Tirar Esperando/ })).toContainText('Só marcada')
    await main.getByRole('button', { name: `Mais ações de #${running}` }).click()
    await page.getByRole('menuitem', { name: 'Tirar do time…' }).click()
    const confirm = page.getByRole('dialog').filter({ hasText: 'Tirar a tarefa do time?' })
    await expect(confirm.getByRole('button', { name: 'Manter' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Tirar do time' }).click()
    await expect(page.getByText('Tarefa fora do time')).toBeVisible()
    await expect(main.getByRole('row', { name: /Tirar Rodando/ })).toHaveCount(0)
    expect((await runsOf(running)).some((r) => r.status === 'rodando')).toBe(true)
    expect((await runsOf(waiting)).every((r) => r.status === 'cancelada')).toBe(true)
  })

  test('UI-TIME-20 Enviar de novo ao time só com a fila concluída ou só marcada', async () => {
    const { page } = pamis
    const t = await teamWith('Squad Reenvio', (m) => memberGraph(m, 'oi'))
    const done = await deliver(t.team, 'Reenvio Concluída')
    await until('a primeira concluída', async () =>
      (await runsOf(done)).some((r) => r.status === 'ok')
    )
    await pamis.mcp('write_workflow', {
      workflow_id: t.wf,
      graph: memberGraph(t.engineer, 'DORMIR')
    })
    const running = await deliver(t.team, 'Reenvio Rodando')
    const marked = await deliver(t.team, 'Reenvio Marcada')
    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    await page.getByRole('main').getByRole('button', { name: 'Tirar da fila' }).click()
    await page
      .getByRole('tooltip')
      .filter({ hasText: 'Tirar esta tarefa da fila?' })
      .getByRole('button', { name: 'Tirar da fila' })
      .click()

    await pamis.goto(`/teams/${t.team}?tab=tarefas`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByRole('row', { name: /Reenvio Marcada/ })).toContainText('Só marcada')
    const again = page
      .getByRole('menuitem', { name: 'Enviar de novo ao time' })
      .filter({ visible: true })
    const more = (task: number): Locator =>
      main.getByRole('button', { name: `Mais ações de #${task}` })
    const menuOf = async (task: number): Promise<void> => {
      await more(task).click()
      await expect(again).toBeVisible()
    }
    const close = async (task: number): Promise<void> => {
      await more(task).click()
      await expect(again).toHaveCount(0)
    }
    await menuOf(running)
    await expect(again).toBeDisabled()
    await close(running)
    await menuOf(done)
    await expect(again).toBeEnabled()
    await close(done)

    const before = (await runsOf(marked)).length
    await menuOf(marked)
    await expect(again).toBeEnabled()
    await again.click()
    await expect(page.getByText(`#${marked} entrou de novo na fila do time`)).toBeVisible()
    await until('um recebimento novo só', async () => (await runsOf(marked)).length === before + 1)
  })

  test('UI-TIME-21 fila parada: aviso, Resolver abre a execução pausada', async () => {
    const { page } = pamis
    const loop = (member: number): Json => ({
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        { id: 'm', type: 'membro', member_id: member, prompt: 'volta', position: at(280) },
        {
          id: 'c',
          type: 'condicao',
          title: 'Deu certo?',
          condition: { type: 'regra', rule: 'deu_certo' },
          position: at(560)
        },
        { id: 'fim', type: 'fim', result: 'ok', position: at(840) }
      ],
      edges: [
        edge('inicio', 'm'),
        edge('m', 'c'),
        edge('c', 'm', 'sim', { max_loops: 1 }),
        edge('c', 'fim', 'nao')
      ]
    })
    const t = await teamWith('Squad Parada', loop)
    const task = await deliver(t.team, 'Tarefa Parada')
    const [paused] = await until('a execução pausada', async () => {
      const r = (await runsOf(task)).filter((x) => x.status === 'pausada')
      return r.length ? r : null
    })
    await pamis.goto('/teams', 'Times')
    await expect(page.getByRole('main')).toContainText('Fila parada')
    await pamis.goto(`/teams/${t.team}?tab=fila`, 'Time')
    const main = page.getByRole('main')
    await expect(main.getByText(`Fila parada: a execução #${paused.id} pausou.`)).toBeVisible()
    await expect(main.getByText('Ninguém: a execução espera você')).toBeVisible()
    await main.getByRole('button', { name: 'Resolver' }).click()
    await expect(page).toHaveURL(new RegExp(`#/workflows/runs/${paused.id}$`))
  })
})

test.describe('acessibilidade do organograma', () => {
  const pamis = setupPamis()

  test('[A11Y-31] membro do organograma é anunciado como Líder ou Membro com o cargo', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis, 'Revisor E2E')
    const t = await seedTeam(pamis, agent, 'Squad Nomes')
    await pamis.goto(`/teams/${t.team}`, 'Time')
    await expect(canvas(page).getByText('Engenheiro', { exact: true })).toBeVisible()
    await expect(canvas(page).getByRole('group', { name: 'Líder: Tech Lead' })).toBeVisible()
    await expect(canvas(page).getByRole('group', { name: /^Membro: Engenheiro/ })).toBeVisible()
  })
})
