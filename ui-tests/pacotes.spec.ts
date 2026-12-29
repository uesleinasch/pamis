import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { motionDone, setupPamis, type Json } from './app'
import { at, ecoGraph, edge, seedAgent, seedSkill, seedTeam, seedWorkflow } from './seeds'

// Agente instalado no Claude Code e nunca usado na Pamis: não tem registro no banco.
const pamis = setupPamis({
  beforeStart: (dir) => {
    const agents = join(dir, 'home', '.claude', 'agents')
    mkdirSync(agents, { recursive: true })
    writeFileSync(
      join(agents, 'auditor.md'),
      '---\nname: auditor\ntools: Read, Grep\n---\nAudite o código.\n'
    )
  }
})

// ===================== PACOTE DE TESTE =====================

const skill = (n: number, name: string, extra: Json = {}): Json => ({
  ref: `skill-${n}`,
  team: null,
  name,
  description: `Use ${name}.`,
  body: `Passos de ${name}.`,
  ...extra
})

const agent = (n: number, name: string, extra: Json = {}): Json => ({
  ref: `agent-${n}`,
  team: null,
  name,
  description: '',
  instructions: `Você é ${name}.`,
  model: null,
  allowed_tools: [],
  skills: [],
  ...extra
})

const workflow = (n: number, name: string, agents: string[], extra: Json = {}): Json => ({
  ref: `workflow-${n}`,
  team: null,
  name,
  description: '',
  graph: {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      ...agents.map((ref, i) => ({
        id: `p${i}`,
        type: 'agente',
        position: at(280 * (i + 1)),
        agent: ref,
        prompt: '{{entrada}}'
      })),
      { id: 'fim', type: 'fim', position: at(280 * (agents.length + 1)), result: 'ok' }
    ],
    edges: ['inicio', ...agents.map((_, i) => `p${i}`)].map((id, i, all) =>
      edge(id, all[i + 1] ?? 'fim')
    )
  },
  default_model: null,
  session_mode: 'unica',
  permission_mode: null,
  step_timeout_seconds: 1200,
  step_budget_usd: null,
  schedule: null,
  schedule_enabled: false,
  by_task: false,
  allowed_tools: [],
  ...extra
})

const pack = (root: string, items: Json): Json => ({
  format: 'pamis-package',
  version: 1,
  app_version: '1.0.0',
  exported_at: '2026-12-17T12:00:00.000Z',
  root,
  teams: [],
  workflows: [],
  agents: [],
  skills: [],
  ...items
})

function packageFile(name: string, content: Json | string): string {
  const path = join(pamis.dir, 'pacotes', `${name}.pamis.json`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}

// ===================== DIÁLOGOS E TELA =====================

const savePath = (file: string | null): Promise<void> =>
  pamis.app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: !path, filePath: path ?? '' })) as never
  }, file)

const cancelOpenDialog = (): Promise<void> =>
  pamis.app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never
  })

/** Segura a resposta do canal até o teste soltar com `releaseIpc`. */
const holdIpc = (channel: string): Promise<void> =>
  pamis.app.evaluate(({ ipcMain }, ch) => {
    const handlers = (ipcMain as unknown as Json)._invokeHandlers as Map<string, unknown>
    const original = handlers.get(ch) as (...args: unknown[]) => unknown
    const gate = new Promise<void>((open) => ((globalThis as Json).__openGate = open))
    handlers.set(ch, async (...args: unknown[]) => {
      handlers.set(ch, original)
      await gate
      return original(...args)
    })
  }, channel)
const releaseIpc = (): Promise<void> => pamis.app.evaluate(() => (globalThis as Json).__openGate())

const importDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Importar pacote' })
const exportDialog = (page: Page): Locator => page.getByRole('dialog', { name: /^Exportar / })
const choice = (dialog: Locator, name: string, label: string): Locator =>
  dialog.getByRole('radiogroup', { name: `O que fazer com ${name}` }).getByText(label)
const importButton = (dialog: Locator): Locator =>
  dialog.getByRole('button', { name: /^Importar( com permissões)?$/ })
const keepBox = (dialog: Locator): Locator =>
  dialog.getByRole('checkbox', { name: 'Manter estas permissões' })

async function openPreview(file: string, route = '/teams'): Promise<Locator> {
  const { page } = pamis
  await pamis.stubOpenDialog([file])
  await pamis.goto(route)
  await page.getByRole('button', { name: 'Importar pacote' }).first().click()
  const dialog = importDialog(page)
  await expect(dialog.getByRole('region', { name: 'Prévia do pacote' })).toBeVisible()
  return dialog
}

async function exportFrom(trigger: Locator): Promise<Locator> {
  await trigger.click()
  await pamis.page.getByRole('menuitem', { name: 'Exportar…' }).click()
  const dialog = exportDialog(pamis.page)
  await expect(dialog.getByRole('region', { name: 'O que vai no arquivo' })).toBeVisible()
  return dialog
}

async function saveAs(dialog: Locator, name: string): Promise<Json> {
  const path = join(pamis.dir, `${name}.pamis.json`)
  await savePath(path)
  await dialog.getByRole('button', { name: 'Salvar arquivo…' }).click()
  await expect(dialog).toBeHidden()
  await expect(pamis.page.getByText(`Arquivo salvo em ${path}`)).toBeVisible()
  return JSON.parse(readFileSync(path, 'utf8')) as Json
}

const rowMenu = (name: string): Locator =>
  pamis.page.getByRole('button', { name: `Mais ações de ${name}`, exact: true })
const headMenu = (): Locator =>
  pamis.page.getByRole('main').getByRole('button', { name: 'Mais ações', exact: true })

const catalog = (): Promise<Json> => pamis.mcp('list_workflows', {})
const named = (list: unknown, name: string): Json | undefined =>
  (list as Json[]).find((i) => i.name === name)
const count = (table: string): number =>
  pamis.sql(`SELECT COUNT(*) AS n FROM ${table}`)[0].n as number
const everything = (): number[] => ['agent_teams', 'workflows', 'agents', 'agent_skills'].map(count)

// ===================== EXPORTAR =====================

test.describe('exportar', () => {
  let team = 0
  let flow = 0
  let dev = 0
  let tdd = 0

  test.beforeAll(async () => {
    dev = await seedAgent(pamis, 'Dev do pacote')
    tdd = await seedSkill(pamis, 'tdd-do-pacote', dev)
    team = (await seedTeam(pamis, dev, 'Squad do pacote')).team
    flow = await seedWorkflow(pamis, 'Fluxo do pacote', ecoGraph(dev))
  })

  test('UI-PAC-01 Exportar… no menu da lista dos quatro tipos mostra a prévia e salva', async () => {
    const { page } = pamis
    await pamis.goto('/teams', 'Times')
    const ofTeam = await exportFrom(rowMenu('Squad do pacote'))
    await expect(ofTeam).toHaveAccessibleName('Exportar time')
    const heading = ofTeam.getByRole('heading', { name: 'Squad do pacote' })
    await expect(heading).toBeFocused()
    await expect(ofTeam).toContainText('Time · 2 membros')
    await expect(ofTeam).toContainText('Vão junto 1 agente e 1 skill.')
    await expect(ofTeam).toContainText('Revise o texto antes de publicar')
    await expect(ofTeam).toContainText('Não vão: pasta de trabalho, projeto, execuções')
    await expect(ofTeam.getByRole('list', { name: 'Agentes' })).toHaveText(/Dev do pacote/)
    await expect(ofTeam.getByRole('list', { name: 'Skills' })).toHaveText(/tdd-do-pacote/)
    expect((await saveAs(ofTeam, 'time')).root).toBe('team-1')

    await pamis.goto('/workflows', 'Workflows')
    const ofFlow = await exportFrom(rowMenu('Fluxo do pacote'))
    await expect(ofFlow).toHaveAccessibleName('Exportar workflow')
    expect((await saveAs(ofFlow, 'workflow')).root).toBe('workflow-1')

    await pamis.goto('/catalog', 'Agentes e Skills')
    const ofAgent = await exportFrom(rowMenu('Dev do pacote'))
    await expect(ofAgent).toHaveAccessibleName('Exportar agente')
    await expect(ofAgent).toContainText('Vai junto 1 skill.')
    await expect(ofAgent).not.toContainText('Não vão:')
    expect((await saveAs(ofAgent, 'agente')).root).toBe('agent-1')

    await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
    const ofSkill = await exportFrom(rowMenu('tdd-do-pacote'))
    await expect(ofSkill).toHaveAccessibleName('Exportar skill')
    await expect(ofSkill).toContainText('Vai só esta skill.')
    await expect(ofSkill).not.toContainText('O que vai junto')
    expect((await saveAs(ofSkill, 'skill')).skills).toHaveLength(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('UI-PAC-02 no cabeçalho dos quatro tipos, a edição pendente vai no arquivo', async () => {
    const { page } = pamis
    await pamis.goto(`/teams/${team}`, 'Time')
    await page.getByRole('textbox', { name: 'Nome do time' }).fill('Squad editado')
    expect((await saveAs(await exportFrom(headMenu()), 'time-tela')).teams[0].name).toBe(
      'Squad editado'
    )

    await pamis.goto(`/workflows/${flow}`)
    await page.getByRole('textbox', { name: 'Nome do workflow' }).fill('Fluxo editado')
    expect((await saveAs(await exportFrom(headMenu()), 'wf-tela')).workflows[0].name).toBe(
      'Fluxo editado'
    )

    await pamis.goto(`/catalog/agents/${dev}`, 'Agente')
    const body = page.getByRole('textbox', { name: 'Instruções' })
    await body.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' Texto novo do agente.')
    const ofAgent = await saveAs(await exportFrom(headMenu()), 'agente-tela')
    expect(ofAgent.agents[0].instructions).toContain('Texto novo do agente.')

    await pamis.goto(`/catalog/skills/${tdd}`, 'Skill')
    await page.getByRole('textbox', { name: 'Quando usar' }).fill('Antes de codar.')
    const ofSkill = await saveAs(await exportFrom(headMenu()), 'skill-tela')
    expect(ofSkill.skills[0].description).toBe('Antes de codar.')
  })

  test('UI-PAC-03 gravação da edição falhou: não exporta, e exporta depois que ela grava', async () => {
    const { page } = pamis
    for (const { route, channel, field } of [
      { route: `/teams/${team}`, channel: 'team:update', field: 'Nome do time' },
      { route: `/workflows/${flow}`, channel: 'workflow:update', field: 'Nome do workflow' },
      { route: `/catalog/agents/${dev}`, channel: 'agent:update', field: 'Nome do agente' },
      { route: `/catalog/skills/${tdd}`, channel: 'skill:update', field: 'Nome da skill' }
    ]) {
      await pamis.goto(route)
      await pamis.failIpc(channel)
      const name = `Só na tela ${channel.split(':')[0]}`
      await page.getByRole('textbox', { name: field }).fill(name)
      await headMenu().click()
      await page.getByRole('menuitem', { name: 'Exportar…' }).click()
      await expect(
        page
          .getByText('Não exportei: há mudança sem salvar nesta tela. Confira e tente de novo.')
          .last()
      ).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      await pamis.restoreIpc(channel)
      const dialog = await exportFrom(headMenu())
      await expect(dialog.getByRole('heading', { name, exact: true })).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog).toBeHidden()
    }
  })

  test('UI-PAC-09 time sem nome não grava, então não exporta', async () => {
    const { page } = pamis
    await pamis.goto(`/teams/${team}`, 'Time')
    const name = page.getByRole('textbox', { name: 'Nome do time' })
    await name.fill('')
    await headMenu().click()
    await page.getByRole('menuitem', { name: 'Exportar…' }).click()
    await expect(
      page
        .getByText('Não exportei: há mudança sem salvar nesta tela. Confira e tente de novo.')
        .last()
    ).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await name.fill('Squad com nome')
    expect((await saveAs(await exportFrom(headMenu()), 'com-nome')).teams[0].name).toBe(
      'Squad com nome'
    )
  })

  test('UI-PAC-04 corpo da skill que não gravou também segura a exportação', async () => {
    const { page } = pamis
    const id = await seedSkill(pamis, 'corpo-pendente')
    await pamis.goto(`/catalog/skills/${id}`, 'Skill')
    await pamis.failIpc('skill:update')
    await page.getByRole('textbox', { name: 'Corpo' }).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' Passo novo.')
    await headMenu().click()
    await page.getByRole('menuitem', { name: 'Exportar…' }).click()
    await expect(
      page
        .getByText('Não exportei: há mudança sem salvar nesta tela. Confira e tente de novo.')
        .last()
    ).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await pamis.restoreIpc('skill:update')
    const file = await saveAs(await exportFrom(headMenu()), 'corpo-pendente')
    expect(file.skills[0].body).toContain('Passo novo.')
  })

  test('UI-PAC-05 com o aviso de mudança externa aberto, Exportar… fica desligado', async () => {
    const { page } = pamis
    const id = await seedWorkflow(pamis, 'Mudado fora', ecoGraph(dev))
    await pamis.goto(`/workflows/${id}`)
    await pamis.failIpc('workflow:update')
    await page.getByRole('textbox', { name: 'Nome do workflow' }).fill('Minha versão')
    await pamis.mcp('write_workflow', { workflow_id: id, description: 'Veio do MCP' })
    await expect(page.getByText(/Este workflow mudou fora desta tela/)).toBeVisible()
    await headMenu().click()
    const item = page.getByRole('menuitem', { name: 'Exportar…' })
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await motionDone(page)
    await item.getByText('Exportar…').hover()
    await expect(
      page.getByRole('tooltip', { name: 'Resolva antes o aviso de mudança fora desta tela.' })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await pamis.restoreIpc('workflow:update')
    await page.getByRole('button', { name: 'Carregar a versão nova' }).click()
  })

  test('UI-PAC-06 agente do Claude Code: sem registro não exporta; em uso, vai como cópia', async () => {
    const { page } = pamis
    const hint = 'Ponha em uso num time ou workflow antes de exportar.'
    await pamis.goto('/catalog', 'Agentes e Skills')
    await rowMenu('auditor').click()
    const item = page.getByRole('menuitem', { name: 'Exportar…' })
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await motionDone(page)
    await item.getByText('Exportar…').hover()
    await expect(page.getByRole('tooltip', { name: hint })).toBeVisible()
    await page.keyboard.press('Escape')

    await pamis.goto('/catalog/agents/claude?name=auditor', 'Agente')
    await headMenu().click()
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('menuitem', { name: 'Excluir…' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    const copy = await page.evaluate(() =>
      (window as unknown as { api: Json }).api.createAgent({
        name: 'auditor',
        source: 'claude',
        external_name: 'auditor'
      })
    )
    const id = await seedWorkflow(pamis, 'Com auditor', {
      ...ecoGraph(copy.id),
      edges: ecoGraph(copy.id).edges
    })
    await pamis.goto(`/workflows/${id}`)
    const dialog = await exportFrom(headMenu())
    await expect(dialog.getByRole('list', { name: 'Avisos' })).toContainText(
      'Copiado do Claude Code. Quem importar recebe um agente da Pamis'
    )
    await expect(dialog.getByRole('list', { name: 'Avisos' })).toContainText('auditor')
    await expect(dialog.getByRole('img', { name: 'Tem aviso' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await pamis.goto(`/catalog/agents/${copy.id}`, 'Agente')
    expect(
      (await saveAs(await exportFrom(headMenu()), 'auditor')).agents[0].instructions
    ).toContain('Audite o código.')
  })

  test('UI-PAC-07 arquivo do Claude Code que sumiu: diz qual é e Tentar de novo volta à prévia', async () => {
    const { page } = pamis
    const file = join(pamis.dir, 'home', '.claude', 'agents', 'fugitivo.md')
    const text = '---\nname: fugitivo\n---\nSome e volta.\n'
    const created = await page.evaluate(() =>
      (window as unknown as { api: Json }).api.createAgent({
        name: 'fugitivo',
        source: 'claude',
        external_name: 'fugitivo'
      })
    )
    await pamis.goto(`/catalog/agents/${created.id}`, 'Agente')
    await headMenu().click()
    await page.getByRole('menuitem', { name: 'Exportar…' }).click()
    const dialog = exportDialog(page)
    await expect(dialog.getByRole('alert')).toContainText('Falta um arquivo do Claude Code')
    await expect(dialog.getByRole('alert')).toContainText('fugitivo')
    await expect(dialog.getByRole('button', { name: 'Salvar arquivo…' })).toHaveCount(0)
    writeFileSync(file, text)
    await dialog.getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(dialog.getByRole('heading', { name: 'fugitivo' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
  })

  test('UI-PAC-08 cancelar a pasta e falhar ao salvar mantêm a prévia; item excluído só fecha', async () => {
    const { page } = pamis
    const id = await seedSkill(pamis, 'vai-sumir')
    await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
    const dialog = await exportFrom(rowMenu('vai-sumir'))
    const save = dialog.getByRole('button', { name: 'Salvar arquivo…' })
    await savePath(null)
    await save.click()
    await expect(save).toBeEnabled()
    await expect(dialog.getByRole('heading', { name: 'vai-sumir' })).toBeVisible()

    const missing = join(pamis.dir, 'nao-existe')
    await savePath(join(missing, 'x.pamis.json'))
    await save.click()
    const error = dialog.getByRole('alert').filter({ hasText: 'Não deu para salvar o arquivo' })
    await expect(error).toContainText(`${missing}. Escolha outra pasta.`)
    await expect(dialog.getByRole('heading', { name: 'vai-sumir' })).toBeVisible()

    pamis.sql('DELETE FROM agent_skills WHERE id = ?', id)
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('Esta skill não existe mais')
    await expect(dialog.getByRole('alert')).toContainText('Ela pode ter sido excluída')
    await expect(dialog.getByRole('heading', { name: 'vai-sumir' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).last().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

// ===================== IMPORTAR =====================

test.describe('importar', () => {
  test('UI-PAC-10 os três botões abrem o mesmo modal; cancelar a escolha fecha sem gravar', async () => {
    const { page } = pamis
    const before = everything()
    await cancelOpenDialog()
    for (const route of ['/teams', '/workflows', '/catalog', '/catalog?tab=skills']) {
      await pamis.goto(route)
      const button = page.getByRole('button', { name: 'Importar pacote' }).first()
      await expect(button).toHaveText('Importar')
      await holdIpc('package:open')
      await button.click()
      await expect(importDialog(page).getByRole('status')).toContainText(
        'Escolha o arquivo do pacote. A prévia aparece aqui.'
      )
      await releaseIpc()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    expect(everything()).toEqual(before)
  })

  test('UI-PAC-11 a prévia não grava; Cancelar deixa tudo como estava e Importar abre o item', async () => {
    const { page } = pamis
    const file = packageFile(
      'novo',
      pack('workflow-1', {
        workflows: [
          workflow(1, 'Publicar toda sexta', ['agent-1'], {
            description: 'Confere e publica.',
            schedule: { type: 'semanal', days: [5], time: '17:00' },
            schedule_enabled: true
          })
        ],
        agents: [agent(1, 'Publicador', { skills: ['skill-1'] })],
        skills: [skill(1, 'versao-semantica')]
      })
    )
    const before = everything()
    let dialog = await openPreview(file)
    await expect(dialog.getByRole('heading', { name: 'Publicar toda sexta' })).toBeFocused()
    await expect(dialog).toContainText('Workflow · Confere e publica.')
    await expect(dialog).toContainText('Traz junto 1 agente e 1 skill.')
    await expect(
      dialog.getByRole('list', { name: 'Avisos' }).getByRole('listitem').first()
    ).toHaveText(
      /^A agenda entra desligada\. Ligue no workflow quando quiser\.Publicar toda sexta$/
    )
    await expect(dialog).toContainText('O que entra junto')
    await expect(keepBox(dialog)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    expect(everything()).toEqual(before)

    dialog = await openPreview(file)
    await importButton(dialog).click()
    await expect(
      page.getByText('Workflow Publicar toda sexta importado, com 1 agente e 1 skill.')
    ).toBeVisible()
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
    await expect(page.getByRole('textbox', { name: 'Nome do workflow' })).toHaveValue(
      'Publicar toda sexta'
    )
    expect(everything()).toEqual(before.map((n, i) => (i === 0 ? n : n + 1)))
    const [row] = pamis.sql(
      "SELECT schedule_enabled FROM workflows WHERE name = 'Publicar toda sexta'"
    )
    expect(row.schedule_enabled).toBe(0)
  })

  test('UI-PAC-12 importar time, agente e skill abre a tela de cada um', async () => {
    const { page } = pamis
    const squad = {
      ref: 'team-1',
      name: 'Squad importado',
      color: null,
      default_model: null,
      permission_mode: null,
      max_delegation_depth: 3,
      max_delegations_per_run: 10,
      run_budget_usd: 5,
      members: [],
      entry: []
    }
    for (const [name, content, route, text] of [
      [
        'time',
        pack('team-1', { teams: [squad] }),
        /#\/teams\/\d+$/,
        'Time Squad importado importado.'
      ],
      [
        'agente',
        pack('agent-1', { agents: [agent(1, 'Agente importado')] }),
        /#\/catalog\/agents\/\d+$/,
        'Agente Agente importado importado.'
      ],
      [
        'skill',
        pack('skill-1', { skills: [skill(1, 'skill-importada')] }),
        /#\/catalog\/skills\/\d+$/,
        'Skill skill-importada importada.'
      ]
    ] as const) {
      const dialog = await openPreview(packageFile(name, content), '/catalog')
      await importButton(dialog).click()
      await expect(page).toHaveURL(route)
      await expect(page.getByText(text)).toBeVisible()
    }
  })

  test('UI-PAC-13 nome repetido: igual começa em usar, diferente em criar, e o que é meu não muda', async () => {
    const { page } = pamis
    const mine = await page.evaluate(async () => {
      const { api } = window as unknown as { api: Json }
      await api.createSkill({
        name: 'repetida',
        description: 'Use repetida.',
        body: 'Passos de repetida.'
      })
      await api.createSkill({ name: 'mudada', description: 'Use mudada.', body: 'A minha versão.' })
      return api.createAgent({ name: 'Revisor repetido', instructions: 'O meu revisor.' })
    })
    const file = packageFile(
      'repetidos',
      pack('workflow-1', {
        workflows: [workflow(1, 'Fluxo com repetidos', ['agent-1', 'agent-2'])],
        agents: [
          agent(1, 'Revisor repetido', { skills: ['skill-3'] }),
          agent(2, 'Executor novo', { skills: ['skill-1', 'skill-2'] })
        ],
        skills: [skill(1, 'repetida'), skill(2, 'mudada'), skill(3, 'so-do-revisor')]
      })
    )
    const before = everything()
    const dialog = await openPreview(file)
    const repeated = dialog.getByRole('list', { name: 'Nomes que você já tem' })
    await expect(repeated.getByRole('listitem')).toHaveCount(3)
    await expect(repeated.getByRole('listitem').filter({ hasText: 'repetida' })).toContainText(
      'Skill · igual à sua'
    )
    await expect(repeated.getByRole('listitem').filter({ hasText: 'mudada' })).toContainText(
      'Skill · diferente da sua'
    )
    await expect(repeated.getByRole('listitem').filter({ hasText: 'Revisor' })).toContainText(
      'Agente · diferente do seu'
    )
    const checked = (name: string): Locator =>
      dialog.getByRole('radiogroup', { name: `O que fazer com ${name}` }).getByRole('radio', {
        checked: true
      })
    await expect(checked('repetida')).toHaveAccessibleName('Usar o que já existe')
    await expect(checked('mudada')).toHaveAccessibleName('Criar outro')
    await expect(dialog).toContainText('O que entra como novo')
    await expect(dialog).not.toContainText('Ao usar um agente seu')
    await choice(dialog, 'Revisor repetido', 'Usar o que já existe').click()
    await expect(dialog).toContainText('Ao usar um agente seu, as skills que só ele usava')

    await importButton(dialog).click()
    await expect(
      page.getByText(
        'Workflow Fluxo com repetidos importado, com 1 agente e 1 skill. 2 itens seus foram reaproveitados.'
      )
    ).toBeVisible()
    expect(everything()).toEqual([before[0], before[1] + 1, before[2] + 1, before[3] + 1])
    const list = await catalog()
    expect(named(list.skills, 'mudada-2')).toBeTruthy()
    expect(named(list.skills, 'so-do-revisor')).toBeUndefined()
    const kept = pamis.sql('SELECT instructions FROM agents WHERE id = ?', mine.id)
    expect(kept[0].instructions).toBe('O meu revisor.')
    expect(pamis.sql("SELECT body FROM agent_skills WHERE name = 'mudada'")[0].body).toBe(
      'A minha versão.'
    )
  })

  test('UI-PAC-14 reaproveitar a raiz não grava nada e abre a minha', async () => {
    const { page } = pamis
    await page.evaluate(() =>
      (window as unknown as { api: Json }).api.createSkill({
        name: 'ja-tenho',
        description: 'Use ja-tenho.',
        body: 'Passos de ja-tenho.'
      })
    )
    const before = everything()
    const dialog = await openPreview(
      packageFile('ja-tenho', pack('skill-1', { skills: [skill(1, 'ja-tenho')] }))
    )
    await expect(dialog).toContainText('O pacote traz só esta skill.')
    await importButton(dialog).click()
    await expect(page.getByText('Você já tinha a skill ja-tenho. Nada mudou.')).toBeVisible()
    await expect(page).toHaveURL(/#\/catalog\/skills\/\d+$/)
    expect(everything()).toEqual(before)
  })
})

test.describe('permissões', () => {
  const asking = (suffix: string): Json =>
    pack('workflow-1', {
      workflows: [workflow(1, `Solto ${suffix}`, ['agent-1'], { permission_mode: 'total' })],
      agents: [agent(1, `Ferramenteiro ${suffix}`, { allowed_tools: ['Bash(git tag:*)', 'Read'] })]
    })
  const stored = (suffix: string): Json => ({
    mode: pamis.sql('SELECT permission_mode FROM workflows WHERE name = ?', `Solto ${suffix}`)[0]
      .permission_mode,
    tools: JSON.parse(
      pamis.sql('SELECT allowed_tools FROM agents WHERE name = ?', `Ferramenteiro ${suffix}`)[0]
        .allowed_tools as string
    )
  })

  test('UI-PAC-15 desmarcada, tudo entra restrito', async () => {
    const { page } = pamis
    const dialog = await openPreview(packageFile('perm-a', asking('A')))
    await expect(dialog).toContainText('Este pacote pede acesso total e ferramentas liberadas')
    await expect(dialog).toContainText('Solto A roda sem limite')
    await expect(dialog.getByRole('list', { name: 'Ferramentas que o pacote pede' })).toHaveText(
      'Ferramenteiro ABash(git tag:*), Read'
    )
    await expect(keepBox(dialog)).not.toBeChecked()
    await expect(keepBox(dialog)).toHaveAccessibleDescription(
      'Desmarcado, tudo entra restrito e você libera depois o que precisar.'
    )
    await dialog.getByRole('button', { name: 'Importar', exact: true }).click()
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
    expect(stored('A')).toEqual({ mode: 'restrito', tools: [] })
  })

  test('UI-PAC-16 marcada, o botão diz o risco e as permissões entram', async () => {
    const { page } = pamis
    const dialog = await openPreview(packageFile('perm-b', asking('B')))
    await keepBox(dialog).check()
    await expect(keepBox(dialog)).toHaveAccessibleDescription(
      'Tudo entra com as permissões acima. Siga só se você confia em quem fez o pacote.'
    )
    await dialog.getByRole('button', { name: 'Importar com permissões' }).click()
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
    expect(stored('B')).toEqual({ mode: 'total', tools: ['Bash(git tag:*)', 'Read'] })
  })

  test('UI-PAC-17 usar o meu agente tira o pedido; sem pedido, a caixa some e volta desmarcada', async () => {
    const { page } = pamis
    await seedAgent(pamis, 'Ferramenteiro C')
    const dialog = await openPreview(
      packageFile(
        'perm-c',
        pack('workflow-1', {
          workflows: [workflow(1, 'Solto C', ['agent-1'])],
          agents: [agent(1, 'Ferramenteiro C', { allowed_tools: ['Bash'] })]
        })
      )
    )
    await expect(dialog).toContainText('Este pacote pede ferramentas liberadas')
    await keepBox(dialog).check()
    await choice(dialog, 'Ferramenteiro C', 'Usar o que já existe').click()
    await expect(dialog).not.toContainText('Este pacote pede')
    await expect(keepBox(dialog)).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Importar', exact: true })).toBeVisible()
    await choice(dialog, 'Ferramenteiro C', 'Criar outro').click()
    await expect(keepBox(dialog)).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Importar', exact: true }).click()
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
    expect(
      pamis.sql("SELECT allowed_tools FROM agents WHERE name = 'Ferramenteiro C-2'")[0]
        .allowed_tools
    ).toBe('[]')
  })

  test('UI-PAC-18 a partir de quatro itens, as ferramentas ficam recolhidas', async () => {
    const names = ['Um', 'Dois', 'Três', 'Quatro']
    const dialog = await openPreview(
      packageFile(
        'perm-d',
        pack('workflow-1', {
          workflows: [workflow(1, 'Solto D', ['agent-1', 'agent-2', 'agent-3', 'agent-4'])],
          agents: names.map((n, i) => agent(i + 1, n, { allowed_tools: ['Bash'] }))
        })
      )
    )
    const tools = dialog.getByRole('list', { name: 'Ferramentas que o pacote pede' })
    await expect(tools).toHaveCount(0)
    await dialog.getByText('Ver as ferramentas de 4 agentes').click()
    await expect(tools.getByRole('listitem')).toHaveCount(4)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
  })
})

test.describe('erros ao importar', () => {
  const one = (name: string): string =>
    packageFile(name, pack('skill-1', { skills: [skill(1, name)] }))

  test('UI-PAC-20 cada arquivo recusado diz o motivo, e Escolher arquivo… segue daí', async () => {
    const { page } = pamis
    const before = everything()
    await pamis.goto('/teams', 'Times')
    await pamis.stubOpenDialog([packageFile('quebrado', '{ nada')])
    await page.getByRole('button', { name: 'Importar pacote' }).first().click()
    const dialog = importDialog(page)
    const again = dialog.getByRole('button', { name: 'Escolher arquivo…' })
    const alert = dialog.getByRole('alert')
    await expect(alert).toContainText('Este arquivo não pode ser importado')
    await expect(importButton(dialog)).toHaveCount(0)

    await pamis.stubOpenDialog([packageFile('futuro', { ...pack('skill-1', {}), version: 99 })])
    await again.click()
    await expect(alert).toContainText('Este pacote é de uma Pamis mais nova')

    await pamis.stubOpenDialog([packageFile('enorme', ' '.repeat(10 * 1024 * 1024 + 1))])
    await again.click()
    await expect(alert).toContainText('O arquivo passa de 10 MB')

    await pamis.stubOpenDialog([join(pamis.dir, 'sumiu.pamis.json')])
    await again.click()
    await expect(alert).toContainText('Não deu para ler o arquivo')
    expect(everything()).toEqual(before)

    await pamis.stubOpenDialog([one('agora-sim')])
    await again.click()
    await expect(dialog.getByRole('heading', { name: 'agora-sim' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
  })

  test('UI-PAC-21 falha ao gravar mantém a prévia e as escolhas, e tentar de novo importa', async () => {
    const { page } = pamis
    await seedAgent(pamis, 'Agente da falha')
    const dialog = await openPreview(
      packageFile(
        'falha',
        pack('workflow-1', {
          workflows: [workflow(1, 'Fluxo da falha', ['agent-1'], { permission_mode: 'total' })],
          agents: [agent(1, 'Agente da falha')]
        })
      )
    )
    await choice(dialog, 'Agente da falha', 'Usar o que já existe').click()
    await keepBox(dialog).check()
    const before = everything()
    pamis.sql(
      "CREATE TRIGGER recusa BEFORE INSERT ON workflows BEGIN SELECT RAISE(ABORT, 'falha e2e'); END"
    )
    await importButton(dialog).click()
    const error = dialog.getByRole('alert').filter({ hasText: 'A importação falhou' })
    await expect(error).toContainText('Nada foi gravado. Tente de novo.')
    expect(everything()).toEqual(before)
    await expect(keepBox(dialog)).toBeChecked()
    await expect(
      dialog.getByRole('radiogroup').getByRole('radio', { checked: true })
    ).toHaveAccessibleName('Usar o que já existe')

    pamis.sql('DROP TRIGGER recusa')
    await importButton(dialog).click()
    await expect(
      page.getByText('Workflow Fluxo da falha importado. 1 item seu foi reaproveitado.')
    ).toBeVisible()
    expect(everything()).toEqual([before[0], before[1] + 1, before[2], before[3]])
  })

  test('UI-PAC-22 prévia vencida e item escolhido que sumiu pedem o arquivo de novo', async () => {
    const { page } = pamis
    const dialog = await openPreview(one('vence'))
    await page.evaluate(() => (window as unknown as { api: Json }).api.openPackage())
    await importButton(dialog).click()
    await expect(dialog.getByRole('alert')).toContainText('A prévia venceu')
    await expect(dialog.getByRole('heading', { name: 'vence' })).toHaveCount(0)

    const id = await seedAgent(pamis, 'Some no meio')
    await pamis.stubOpenDialog([
      packageFile('some', pack('agent-1', { agents: [agent(1, 'Some no meio')] }))
    ])
    await dialog.getByRole('button', { name: 'Escolher arquivo…' }).click()
    await choice(dialog, 'Some no meio', 'Usar o que já existe').click()
    pamis.sql('DELETE FROM agents WHERE id = ?', id)
    await importButton(dialog).click()
    await expect(dialog.getByRole('alert')).toContainText(
      'Um item que você escolheu usar não existe mais'
    )
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).last().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('UI-PAC-23 importando trava o modal; fechar antes da resposta descarta a prévia', async () => {
    const { page } = pamis
    await seedSkill(pamis, 'trava')
    const dialog = await openPreview(one('trava'))
    await holdIpc('package:import')
    await importButton(dialog).click()
    await expect(dialog.getByRole('button', { name: 'Importando…' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    await expect(dialog.getByRole('radio', { name: 'Criar outro' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.mouse.click(5, 300)
    await expect(dialog).toBeVisible()
    await releaseIpc()
    await expect(page).toHaveURL(/#\/catalog\/skills\/\d+$/)

    await pamis.goto('/teams', 'Times')
    await pamis.stubOpenDialog([one('atrasada')])
    await holdIpc('package:open')
    await page.getByRole('button', { name: 'Importar pacote' }).first().click()
    await importDialog(page).getByRole('button', { name: 'Cancelar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await releaseIpc()
    await page.evaluate(() => (window as unknown as { api: Json }).api.listTeams())
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

test.describe('teclado e largura', () => {
  test('UI-PAC-30 exportar e importar sem mouse', async () => {
    const { page } = pamis
    await seedSkill(pamis, 'so-teclado')
    const path = join(pamis.dir, 'so-teclado.pamis.json')
    await savePath(path)
    await pamis.goto('/catalog?tab=skills', 'Agentes e Skills')
    const more = rowMenu('so-teclado')
    await more.focus()
    await page.keyboard.press('Enter')
    const item = page.getByRole('menuitem', { name: 'Exportar…' })
    await expect(item).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('menuitem', { name: 'Editar' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(item).toBeFocused()
    await page.keyboard.press('Enter')
    const exporting = exportDialog(page)
    await expect(exporting.getByRole('heading', { name: 'so-teclado' })).toBeFocused()
    const save = exporting.getByRole('button', { name: 'Salvar arquivo…' })
    await tabTo(page, save)
    await page.keyboard.press('Enter')
    await expect(page.getByText(`Arquivo salvo em ${path}`)).toBeVisible()
    await expect(exporting).toBeHidden()

    await pamis.stubOpenDialog([
      packageFile(
        'teclado',
        pack('workflow-1', {
          workflows: [workflow(1, 'Fluxo do teclado', ['agent-1'], { permission_mode: 'total' })],
          agents: [agent(1, 'Agente do teclado', { skills: ['skill-1'] })],
          skills: [skill(1, 'so-teclado')]
        })
      )
    ])
    const trigger = page.getByRole('button', { name: 'Importar pacote' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = importDialog(page)
    await expect(dialog.getByRole('heading', { name: 'Fluxo do teclado' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('heading', { name: 'Fluxo do teclado' })).toBeFocused()
    await tabTo(page, keepBox(dialog))
    await page.keyboard.press('Space')
    await expect(keepBox(dialog)).toBeChecked()
    await page.keyboard.press('Space')
    await tabTo(page, dialog.getByRole('radio', { checked: true }))
    await page.keyboard.press('ArrowLeft')
    await expect(dialog.getByRole('radio', { name: 'Usar o que já existe' })).toBeChecked()
    await tabTo(page, importButton(dialog))
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
  })

  test('UI-PAC-31 pacote grande em 400px: nada vaza e o rodapé fica à vista', async () => {
    const long = 'Engenheiro de plataforma e observabilidade de todos os serviços do time'
    const agents = Array.from({ length: 8 }, (_, i) =>
      agent(i + 1, `${long} ${i + 1}`, {
        description: 'Uma descrição comprida o bastante para passar da largura da linha inteira.',
        allowed_tools: [`Bash(npx playwright test --project=chromium --reporter=line:${i})`]
      })
    )
    await seedAgent(pamis, `${long} 1`)
    const file = packageFile(
      'grande',
      pack('workflow-1', {
        workflows: [
          workflow(
            1,
            `Auditoria ${long}`,
            agents.map((a) => a.ref)
          )
        ],
        agents,
        skills: Array.from({ length: 16 }, (_, i) => skill(i + 1, `skill-com-nome-comprido-${i}`))
      })
    )
    await pamis.setSize(400, 700)
    try {
      const dialog = await openPreview(file)
      await dialog.getByText('Ver as ferramentas de 8 agentes').click()
      const region = dialog.getByRole('region', { name: 'Prévia do pacote' })
      const size = await region.evaluate((el) => ({
        overflowX: el.scrollWidth - el.clientWidth,
        overflowY: el.scrollHeight - el.clientHeight
      }))
      expect(size.overflowX).toBeLessThanOrEqual(0)
      expect(size.overflowY).toBeGreaterThan(0)
      await expect(importButton(dialog)).toBeInViewport({ ratio: 1 })
      await expect(dialog.getByText('Importar pacote')).toBeInViewport({ ratio: 1 })
      await region
        .getByRole('list', { name: 'Skills' })
        .getByRole('listitem')
        .last()
        .scrollIntoViewIfNeeded()
      await expect(importButton(dialog)).toBeInViewport({ ratio: 1 })
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog).toBeHidden()
    } finally {
      await pamis.setSize(1440, 900)
    }
  })
})

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 20; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}
