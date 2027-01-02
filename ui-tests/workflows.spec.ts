import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { openedRunId, setupPamis, until, type Json, type Pamis } from './app'
import {
  ecoGraph,
  getRun,
  line,
  runWorkflow,
  seedAgent,
  seedTask,
  seedTeam,
  seedWorkflow
} from './seeds'

const echo = (prompt = '{{entrada}}'): Json => line({ type: 'instrucao', title: 'Ecoar', prompt })
const sleeper = (): Json => line({ type: 'instrucao', title: 'Dormir', prompt: 'DORMIR' })

async function writeConfirmed(app: Pamis, args: Json): Promise<number> {
  const token = await app.mcp('write_workflow', args).then(
    () => null,
    (error: Error) => JSON.parse(error.message.replace(/^MCP write_workflow: /, '')).confirm_token
  )
  const done = await app.mcp('write_workflow', { ...args, confirm_token: token })
  return done.workflow.id as number
}

/** Escolhe a opção de um Select pelo teclado: pelo nome acessível ou, com `steps`, andando a partir da escolhida. */
async function pickOption(
  page: Page,
  name: string,
  label: string | { steps: number }
): Promise<void> {
  const box = page.getByRole('combobox', { name })
  await box.click()
  if (typeof label !== 'string') {
    const key = label.steps < 0 ? 'ArrowUp' : 'ArrowDown'
    for (let i = 0; i < Math.abs(label.steps); i++) await page.keyboard.press(key)
    return page.keyboard.press('Enter')
  }
  for (let i = 0; i < 30; i++) {
    const active = await box.getAttribute('aria-activedescendant')
    const current = active
      ? await page.locator(`[id="${active}"]`).getAttribute('aria-label')
      : null
    if (current === label) return page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
  }
  throw new Error(`Opção ${label} não achada em ${name}`)
}

async function openCentral(app: Pamis): Promise<void> {
  await app.goto('/workflows?tab=workflows', 'Workflows')
}

const runButton = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name: `Rodar ${name}`, exact: true })

const moreActions = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name: `Mais ações de ${name}`, exact: true })

const runDialog = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('dialog', { name: `Rodar ${name}` })

async function cancelRun(app: Pamis, runId: number): Promise<void> {
  const run = await getRun(app, runId)
  if (['fila', 'rodando', 'pausada', 'aguardando'].includes(run.status))
    await app.mcp('workflow_runs', { action: 'cancel', run_id: runId })
}

async function waitStatus(app: Pamis, runId: number, status: string): Promise<Json> {
  return until(`a execução #${runId} em ${status}`, async () => {
    const run = await getRun(app, runId)
    return run.status === status && run
  })
}

test.describe('central vazia', () => {
  const pamis = setupPamis()

  test('UI-WF-05 lista vazia convida a criar', async () => {
    const { page } = pamis
    await openCentral(pamis)
    await expect(page.getByText('Nenhum workflow ainda.')).toBeVisible()
    await expect(page.getByText(/peça ao Claude Code pelo MCP/)).toBeVisible()
    const create = page.getByRole('button', { name: 'Novo workflow' })
    await expect(create.first()).toBeEnabled()
    await expect(page.getByRole('table')).toHaveCount(0)
    await page.getByRole('tab', { name: /Execuções/ }).click()
    await expect(page.getByText('Nenhuma execução nos últimos 7 dias.')).toBeVisible()
  })

  test('UI-WF-11 novo workflow cria e abre o editor', async () => {
    const { page } = pamis
    await openCentral(pamis)
    await page.getByRole('button', { name: 'Novo workflow' }).first().click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Workflow', exact: true })
    ).toBeVisible()
    await expect(page).toHaveURL(/#\/workflows\/\d+$/)
    const id = Number(/#\/workflows\/(\d+)$/.exec(page.url())?.[1])
    const canvas = page.getByRole('application', { name: 'Canvas do workflow' })
    await expect(canvas.getByLabel(/^Início: /)).toHaveCount(1)
    await expect(
      canvas.getByLabel(/^(Agente|Instrução|Condição|Pergunta|Fim|Membro): /)
    ).toHaveCount(0)
    await expect(
      page.getByText('Arraste um nó da paleta para o canvas e ligue o Início a ele')
    ).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Nome do workflow' })).toHaveAttribute(
      'placeholder',
      'Workflow sem nome'
    )
    const { workflows } = await pamis.mcp('list_workflows', {})
    expect((workflows as Json[]).map((w) => w.id)).toContain(id)
  })
})

test.describe('Claude Code ausente', () => {
  const pathWithoutClaude = (process.env.PATH ?? '')
    .split(':')
    .filter((d) => d && !existsSync(join(d, 'claude')))
    .join(':')
  const pamis = setupPamis({
    env: { PATH: pathWithoutClaude },
    beforeStart: (dir) => rmSync(join(dir, 'home', '.local', 'bin', 'claude'))
  })

  test('UI-WF-06 sem binário, Rodar fica desligado em toda a tela e diz o motivo', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis)
    const id = await seedWorkflow(pamis, 'Eco', ecoGraph(agent))
    await openCentral(pamis)
    const alert = page.getByRole('alert').filter({ hasText: 'Claude Code não encontrado' })
    await expect(alert).toBeVisible()
    await expect(alert.getByRole('button', { name: 'Como instalar' })).toBeVisible()
    await expect(alert.getByRole('button', { name: 'Procurar o binário…' })).toBeVisible()
    await expect(runButton(page, 'Eco')).toBeDisabled()
    await runButton(page, 'Eco').hover({ force: true })
    await expect(page.getByRole('tooltip')).toHaveText(
      'Claude Code não encontrado: instale e faça login para rodar.'
    )
    await moreActions(page, 'Eco').click()
    await expect(page.getByRole('menuitem', { name: 'Rodar…' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
    await page.keyboard.press('Escape')
    await alert.getByRole('button', { name: 'Procurar de novo' }).click()
    await expect(page.getByText('Claude Code ainda não encontrado.')).toBeVisible()
    await pamis.goto(`/workflows/${id}`, 'Workflow')
    await expect(
      page.getByRole('main').getByRole('button', { name: 'Rodar', exact: true })
    ).toBeDisabled()
  })

  test('[A11Y-03] o Rodar desligado do editor expõe o motivo ao leitor de tela', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis, 'Revisor A11Y')
    const id = await seedWorkflow(pamis, 'Eco A11Y', ecoGraph(agent))
    await pamis.goto(`/workflows/${id}`, 'Workflow')
    const run = page.getByRole('main').getByRole('button', { name: 'Rodar', exact: true })
    await expect(run).toBeDisabled()
    await expect(run).toHaveAccessibleDescription(
      'Claude Code não encontrado: instale e faça login para rodar.'
    )
  })
})

test.describe('Claude Code sem login', () => {
  const pamis = setupPamis({ beforeStart: (dir) => writeFileSync(join(dir, 'sem-login'), '') })

  test('UI-WF-07 sem login: alerta com comando para copiar e Verificar de novo libera', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis)
    await seedWorkflow(pamis, 'Eco', ecoGraph(agent))
    await openCentral(pamis)
    const alert = page.getByRole('alert').filter({ hasText: 'Claude Code sem login' })
    await expect(alert).toBeVisible()
    await expect(runButton(page, 'Eco')).toBeDisabled()
    await alert.getByRole('button', { name: 'Copiar comando' }).click()
    await expect(page.getByText('Copiado: claude auth login')).toBeVisible()
    expect(await pamis.clipboard()).toBe('claude auth login')

    const marker = await page.evaluate(() => ((window as unknown as Json).__doc = Math.random()))
    rmSync(join(pamis.dir, 'sem-login'))
    await page.getByRole('button', { name: /^Claude Code: / }).click()
    await page.getByRole('button', { name: 'Verificar de novo' }).click()
    await expect(alert).toHaveCount(0)
    await expect(runButton(page, 'Eco')).toBeEnabled()
    expect(await page.evaluate(() => (window as unknown as Json).__doc)).toBe(marker)
  })
})

test.describe('central com workflows', () => {
  const pamis = setupPamis()
  const ids = { agent: 0, eco: 0, team: 0, engineer: 0, teamWf: 0, project: 0 }

  test.beforeAll(async () => {
    ids.agent = await seedAgent(pamis)
    ids.eco = await seedWorkflow(pamis, 'Eco', ecoGraph(ids.agent))
    const team = await seedTeam(pamis, ids.agent)
    ids.team = team.team
    ids.engineer = team.engineer
    ids.teamWf = await seedWorkflow(
      pamis,
      'Do Squad',
      line({ type: 'membro', member_id: team.engineer, prompt: '{{entrada}}' }),
      { team_id: team.team }
    )
    const project = await pamis.mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Projeto E2E'
    })
    ids.project = project.created.id as number
    await seedWorkflow(pamis, 'Com projeto', echo(), { project_id: ids.project })
  })

  test('UI-WF-20 Rodar pela central dispara com a entrada digitada', async () => {
    const { page } = pamis
    await openCentral(pamis)
    await runButton(page, 'Eco').click()
    const dialog = runDialog(page, 'Eco')
    await expect(dialog).toBeVisible()
    for (const row of ['Pasta', 'Modelo', 'Permissão', 'Limites'])
      await expect(dialog.getByRole('rowheader', { name: row })).toBeVisible()
    await expect(dialog.getByText('Task', { exact: true })).toHaveCount(0)
    await dialog.getByPlaceholder('Ex.: foque no caso de lista vazia').fill('olá')
    await dialog.getByRole('button', { name: 'Rodar', exact: true }).click()
    const runId = await openedRunId(page)
    const run = await waitStatus(pamis, runId, 'ok')
    expect(run.input).toBe('olá')
    expect(run.origin).toBe('manual')
    expect(pamis.calls().some((c) => c.run === runId && c.prompt.includes('olá'))).toBe(true)
  })

  test('[UI-101] Rodar pela central abre a execução criada', async () => {
    const { page } = pamis
    const ecoRuns = async (): Promise<number[]> =>
      (
        (await pamis.mcp('workflow_runs', { action: 'list', workflow_id: ids.eco, limit: 100 }))
          .runs as Json[]
      ).map((r) => r.id as number)
    const before = await ecoRuns()
    await openCentral(pamis)
    await runButton(page, 'Eco').click()
    await runDialog(page, 'Eco').getByRole('button', { name: 'Rodar', exact: true }).click()
    const runId = await openedRunId(page)
    expect(before).not.toContain(runId)
    expect(await ecoRuns()).toContain(runId)
    await expect(page.getByText(`Execução #${runId}`, { exact: true })).toBeVisible()
  })

  test('[A11Y-10] o campo Entrada do modal Rodar tem o rótulo Entrada', async () => {
    const { page } = pamis
    await openCentral(pamis)
    await runButton(page, 'Eco').click()
    const dialog = runDialog(page, 'Eco')
    await expect(dialog.getByRole('textbox', { name: 'Entrada' })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('UI-WF-21 foco começa na Entrada, Ctrl+Enter roda e Esc devolve o foco', async () => {
    const { page } = pamis
    await openCentral(pamis)
    const origin = runButton(page, 'Eco')
    await origin.focus()
    await page.keyboard.press('Enter')
    const dialog = runDialog(page, 'Eco')
    const input = dialog.getByPlaceholder('Ex.: foque no caso de lista vazia')
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(origin).toBeFocused()

    const before = (await pamis.mcp('workflow_runs', { action: 'list', workflow_id: ids.eco })).runs
      .length
    await page.keyboard.press('Enter')
    await expect(input).toBeFocused()
    await page.keyboard.type('pelo teclado')
    await page.keyboard.press('Control+Enter')
    await openedRunId(page)
    const after = (await pamis.mcp('workflow_runs', { action: 'list', workflow_id: ids.eco })).runs
    expect(after.length).toBe(before + 1)
  })

  test('UI-WF-22 segunda execução entra na fila e começa quando a primeira acaba', async () => {
    const { page } = pamis
    const id = await seedWorkflow(pamis, 'Dormir', sleeper())
    const first = await runWorkflow(pamis, id)
    try {
      await waitStatus(pamis, first, 'rodando')
      await openCentral(pamis)
      await runButton(page, 'Dormir').click()
      const dialog = runDialog(page, 'Dormir')
      await expect(
        dialog.getByText(`Já há uma execução de Dormir em andamento (#${first}, rodando).`)
      ).toBeVisible()
      await expect(
        dialog.getByText(
          'Uma execução por workflow de cada vez: esta entra na fila e começa quando a outra terminar.'
        )
      ).toBeVisible()
      await dialog.getByRole('button', { name: 'Pôr na fila' }).click()
      const toast = page.getByText(/^Execução #\d+ na fila: Dormir já tem uma em andamento\.$/)
      await expect(toast).toBeVisible()
      const second = Number(/#(\d+)/.exec((await toast.textContent()) ?? '')?.[1])
      try {
        await pamis.goto(`/workflows/runs/${second}`)
        const main = page.getByRole('main')
        await expect(main.getByText('Na fila').first()).toBeVisible()
        await pamis.mcp('workflow_runs', { action: 'cancel', run_id: first })
        await expect(main.getByText('Rodando').first()).toBeVisible()
      } finally {
        await cancelRun(pamis, second)
      }
    } finally {
      await cancelRun(pamis, first)
    }
  })

  test('UI-WF-13 excluir workflow com execução ativa é recusado na tela', async () => {
    const { page } = pamis
    const id = await seedWorkflow(pamis, 'Sono longo', sleeper())
    const runId = await runWorkflow(pamis, id)
    try {
      await waitStatus(pamis, runId, 'rodando')
      await openCentral(pamis)
      await moreActions(page, 'Sono longo').click()
      await page.getByRole('menuitem', { name: 'Excluir…' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Excluir', exact: true }).click()
      await expect(page.getByText(/^Não consegui excluir: .+/)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Sono longo', exact: true })).toBeVisible()
      expect((await getRun(pamis, runId)).status).toBe('rodando')
    } finally {
      await cancelRun(pamis, runId)
    }
  })

  test('UI-WF-12 duplicar, pausar agenda e excluir pelo menu', async () => {
    const { page } = pamis
    const hour = String((new Date().getHours() + 12) % 24).padStart(2, '0')
    const id = await seedWorkflow(pamis, 'Diário', echo(), {
      schedule: { type: 'diario', time: `${hour}:00` },
      schedule_enabled: true,
      by_task: true
    })
    const runId = await runWorkflow(pamis, id, 'histórico')
    await waitStatus(pamis, runId, 'ok')
    const task = await seedTask(pamis, 'Tarefa do Diário')
    await pamis.mcp('update_task', { id: task, workflow: id })

    await openCentral(pamis)
    await moreActions(page, 'Diário').click()
    await page.getByRole('menuitem', { name: 'Duplicar' }).click()
    const copied = page.getByText(/^Cópia criada: /)
    await expect(copied).toBeVisible()
    const copyName = ((await copied.textContent()) ?? '').replace('Cópia criada: ', '')
    const { workflows } = await pamis.mcp('list_workflows', {})
    const copy = (workflows as Json[]).find((w) => w.name === copyName)
    expect(copy?.schedule_enabled).toBe(false)

    await moreActions(page, 'Diário').click()
    await page.getByRole('menuitem', { name: 'Pausar agenda' }).click()
    await expect(page.getByText('Agenda pausada. O workflow ainda roda à mão.')).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: /^Diário\s/ })).toContainText('· pausada')

    await moreActions(page, 'Diário').click()
    await page.getByRole('menuitem', { name: 'Excluir…' }).click()
    const confirm = page.getByRole('dialog').filter({ hasText: 'Excluir o workflow Diário?' })
    await expect(confirm).toContainText('O histórico de execuções dele também sai.')
    await expect(confirm).toContainText('Tasks que usam este workflow ficam sem workflow.')
    await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Excluir', exact: true }).click()
    await expect(page.getByText('Workflow excluído.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Diário', exact: true })).toHaveCount(0)
    await page.getByRole('tab', { name: /Execuções/ }).click()
    await expect(page.getByRole('link', { name: `Abrir execução #${runId}` })).toHaveCount(0)
    expect((await pamis.mcp('get_task', { id: task })).workflow ?? null).toBeNull()
  })

  test('UI-WF-09 busca, filtros de time e visão Cards persistida', async () => {
    const { page } = pamis
    await openCentral(pamis)
    const search = page.getByRole('textbox', { name: 'Buscar workflows' })
    await search.fill('eco')
    await expect(page.getByRole('link', { name: 'Eco', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Do Squad', exact: true })).toHaveCount(0)
    await search.fill('xyz-nada')
    await expect(page.getByText('Nenhum workflow com essa busca.')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar busca' }).click()
    await expect(page.getByRole('link', { name: 'Eco', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Projeto' })).toBeVisible()

    await pickOption(page, 'Time', { steps: 2 })
    await expect(page.getByRole('link', { name: 'Do Squad', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Eco', exact: true })).toBeVisible()
    await pickOption(page, 'Time', { steps: -1 })
    await expect(page.getByRole('link', { name: 'Eco', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Do Squad', exact: true })).toHaveCount(0)

    const view = page.getByRole('radiogroup', { name: 'Visualização' })
    await view.getByText('Cards', { exact: true }).click()
    await expect(page.getByRole('table')).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('radio', { name: 'Cards' })).toBeChecked()
    await view.getByText('Tabela', { exact: true }).click()
    await expect(page.getByRole('table')).toBeVisible()
  })

  test('UI-WF-94 nome do workflow pelo teclado: dica com o nome e Enter abre o editor', async () => {
    const { page } = pamis
    await openCentral(pamis)
    const view = page.getByRole('radiogroup', { name: 'Visualização' })
    for (const mode of ['Cards', 'Tabela']) {
      await view.getByText(mode, { exact: true }).click()
      await page.getByRole('link', { name: 'Eco', exact: true }).focus()
      await expect(page.getByRole('tooltip').filter({ hasText: /^Eco$/ })).toBeVisible()
    }
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`#/workflows/${ids.eco}$`))
  })

  test('[A11Y-11] opções do filtro Time têm o nome do time', async () => {
    const { page } = pamis
    await openCentral(pamis)
    await page.getByRole('combobox', { name: 'Time' }).click()
    const listbox = page.getByRole('listbox')
    await page.keyboard.press('ArrowDown')
    await expect(listbox.getByRole('option', { name: 'Global', exact: true })).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await expect(listbox.getByRole('option', { name: 'Squad E2E', exact: true })).toHaveCount(1)
    await page.keyboard.press('Escape')
  })

  test('UI-WF-10 gatilho com ícone e texto e selo Entrada do time', async () => {
    const { page } = pamis
    await pamis.mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: ids.team,
      entries: [{ workflow_id: ids.teamWf, mode: 'cadeia', enabled: true }]
    })
    await seedWorkflow(pamis, 'Por tarefa', echo('{{task.nome}}'), { by_task: true })
    await openCentral(pamis)
    await pickOption(page, 'Time', 'Todos os times')
    const row = (name: string): ReturnType<Page['getByRole']> =>
      page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
    await expect(row('Eco').getByRole('cell').nth(1)).toHaveText('Manual')
    await expect(row('Do Squad')).toContainText('Tarefa recebida')
    await expect(row('Por tarefa')).toContainText('Pela task')
    const seal = row('Do Squad').getByText('Entrada do time')
    await seal.hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      /^1º na entrada do time Squad E2E, .+\. Roda quando o time recebe uma tarefa\.$/
    )
  })

  test('UI-WF-15 [UI-102] falha ao listar execuções não derruba a central', async () => {
    const { page } = pamis
    await waitStatus(pamis, await runWorkflow(pamis, ids.eco), 'ok')
    await pamis.goto('/catalog', 'Agentes e Skills')
    await pamis.failIpc('workflowRun:list')
    try {
      await pamis.goto('/workflows?tab=runs', 'Workflows')
      await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible()
      await expect(
        page.getByRole('tabpanel').getByRole('button', { name: 'Tentar de novo' })
      ).toBeVisible()
      await page.getByRole('tab', { name: /Workflows/ }).click()
      await expect(page.getByRole('link', { name: 'Eco', exact: true })).toBeVisible()
      await page.getByRole('tab', { name: /Execuções/ }).click()
    } finally {
      await pamis.restoreIpc('workflowRun:list')
    }
    await page
      .getByRole('main')
      .getByRole('button', { name: /Tentar de novo/ })
      .click()
    await expect(page.getByRole('link', { name: /^Abrir execução #\d+$/ }).first()).toBeVisible()
  })

  test('UI-WF-23 acesso total exige marcar a caixa a cada vez', async () => {
    const { page } = pamis
    const folder = join(pamis.dir, 'pasta-total')
    mkdirSync(folder, { recursive: true })
    await writeConfirmed(pamis, {
      name: 'Total',
      graph: echo(),
      permission_mode: 'total',
      working_dir: folder
    })
    await openCentral(pamis)
    await runButton(page, 'Total').click()
    const dialog = runDialog(page, 'Total')
    await expect(dialog.getByText('Acesso total à máquina')).toBeVisible()
    const run = dialog.getByRole('button', { name: 'Rodar', exact: true })
    await expect(run).toBeDisabled()
    const ack = dialog.getByRole('checkbox', { name: 'Entendo e quero rodar com acesso total' })
    await ack.check()
    await expect(run).toBeEnabled()
    await run.click()
    const runId = await openedRunId(page)
    await waitStatus(pamis, runId, 'ok')
    expect(
      pamis
        .calls()
        .filter((c) => c.run === runId)
        .every((c) => c.args.includes('--dangerously-skip-permissions'))
    ).toBe(true)
    await openCentral(pamis)
    await runButton(page, 'Total').click()
    await expect(
      runDialog(page, 'Total').getByRole('checkbox', {
        name: 'Entendo e quero rodar com acesso total'
      })
    ).not.toBeChecked()
    await page.keyboard.press('Escape')
  })

  test('UI-WF-24 sem pasta e com acesso total, a execução falha antes de lançar', async () => {
    const { page } = pamis
    const id = await writeConfirmed(pamis, {
      name: 'Sem pasta',
      graph: echo(),
      permission_mode: 'total'
    })
    const launches = pamis.calls().length
    await openCentral(pamis)
    await runButton(page, 'Sem pasta').click()
    const dialog = runDialog(page, 'Sem pasta')
    await dialog.getByRole('checkbox', { name: 'Entendo e quero rodar com acesso total' }).check()
    await dialog.getByRole('button', { name: 'Rodar', exact: true }).click()
    const runId = await openedRunId(page)
    await waitStatus(pamis, runId, 'falhou')
    await pamis.goto(`/workflows/runs/${runId}`)
    await expect(page.getByRole('main').getByText('Falhou').first()).toBeVisible()
    await expect(
      page
        .getByRole('main')
        .getByText(/Sem pasta de trabalho/)
        .first()
    ).toBeVisible()
    expect(pamis.calls().length).toBe(launches)

    await pamis.mcp('write_workflow', { workflow_id: id, permission_mode: 'restrito' })
    const again = await runWorkflow(pamis, id, 'agora restrito')
    await waitStatus(pamis, again, 'ok')
  })

  test('UI-WF-25 workflow de time só libera Rodar depois de carregar o time', async () => {
    const { page } = pamis
    await pamis.mcp('manage_teams', {
      entity: 'team',
      action: 'update',
      id: ids.team,
      fields: { default_model: 'Sonnet 5.6' }
    })
    await openCentral(pamis)
    await pamis.failIpc('team:get')
    try {
      await runButton(page, 'Do Squad').click()
      const dialog = runDialog(page, 'Do Squad')
      await expect(
        dialog.getByText('Não foi possível carregar o time deste workflow')
      ).toBeVisible()
      await expect(
        dialog.getByText('Sem ele não dá para saber a permissão herdada. Feche e abra de novo.')
      ).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Rodar', exact: true })).toBeDisabled()
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
    } finally {
      await pamis.restoreIpc('team:get')
    }
    await runButton(page, 'Do Squad').click()
    const dialog = runDialog(page, 'Do Squad')
    await expect(dialog.getByRole('button', { name: 'Rodar', exact: true })).toBeEnabled()
    await expect(dialog.getByRole('row', { name: /^Modelo/ })).toContainText('Sonnet 5.6')
    await expect(dialog.getByRole('row', { name: /^Permissão/ })).toContainText('Restrita')
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
  })

  test('UI-WF-102 Rodar com o time: filtro escolhe, incompleto trava e a execução usa o time', async () => {
    const { page } = pamis
    const agent = await seedAgent(pamis, 'Dev dos times')
    const owner = await seedTeam(pamis, agent, 'Time A')
    const guest = await seedTeam(pamis, agent, 'Time B')
    const step = (member_id: number, title: string): Json => ({
      type: 'membro',
      member_id,
      title,
      prompt: '{{entrada}}'
    })
    const id = await seedWorkflow(pamis, 'De dois times', line(step(owner.engineer, 'Fazer')), {
      team_id: owner.team,
      shared_with: [{ team: guest.team, member_map: { [owner.engineer]: guest.engineer } }]
    })
    await openCentral(pamis)
    await runButton(page, 'De dois times').click()
    const dialog = runDialog(page, 'De dois times')
    await expect(dialog.getByText('Time A', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()

    await pamis.goto(`/workflows?team=${guest.team}`, 'Workflows')
    await page.reload()
    await runButton(page, 'De dois times').click()
    await expect(dialog.getByText('Time B', { exact: true })).toBeVisible()
    await dialog.getByPlaceholder('Ex.: foque no caso de lista vazia').fill('pelo B')
    await dialog.getByRole('button', { name: 'Rodar', exact: true }).click()
    const runId = await openedRunId(page)
    const run = await waitStatus(pamis, runId, 'ok')
    expect(run.team_id).toBe(guest.team)

    await page.getByRole('main').getByRole('button', { name: 'Rodar de novo' }).click()
    await expect(page).not.toHaveURL(new RegExp(`/runs/${runId}$`))
    const again = await waitStatus(pamis, await openedRunId(page), 'ok')
    expect(again.team_id).toBe(guest.team)

    await pamis.mcp('write_workflow', {
      workflow_id: id,
      graph: line(step(owner.lead, 'Planejar'))
    })
    await pamis.goto(`/workflows?team=${guest.team}`, 'Workflows')
    await runButton(page, 'De dois times').click()
    await expect(dialog.getByText('Time A', { exact: true })).toBeVisible()
    await dialog.getByRole('combobox', { name: 'Rodar com o time' }).click()
    await expect(
      page.getByTitle('Time B · falta escolher membros', { exact: true })
    ).toHaveAttribute('aria-disabled', 'true')
  })

  test('UI-WF-26 Rodar pela tarefa leva a task escolhida', async () => {
    const { page } = pamis
    const byTask = await seedWorkflow(pamis, 'Pela tarefa', echo('{{task.nome}}'), {
      by_task: true
    })
    await seedWorkflow(pamis, 'Só manual', echo())
    const task = await seedTask(pamis, 'Tarefa E2E')
    await pamis.goto(`/task/${task}`, 'Tarefa')
    await page.getByRole('button', { name: 'Escolher o workflow' }).click()
    const menu = page.getByRole('menu').filter({ hasText: 'Rodar com esta tarefa' })
    await expect(menu.getByRole('menuitem', { name: 'Pela tarefa' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Só manual' })).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: 'Eco' })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Pela tarefa' }).click()
    const dialog = runDialog(page, 'Pela tarefa')
    await expect(dialog.getByText(`#${task} Tarefa E2E`)).toBeVisible()
    await dialog.getByRole('button', { name: 'Rodar', exact: true }).click()
    await expect(page).toHaveURL(/#\/workflows\/runs\/\d+$/)
    const runId = Number(/runs\/(\d+)$/.exec(page.url())?.[1])
    const main = page.getByRole('main')
    await expect(main.getByRole('link', { name: `Task #${task}` })).toBeVisible()
    const run = await getRun(pamis, runId)
    expect(run.task_id).toBe(task)
    expect(run.workflow_id).toBe(byTask)

    await pamis.mcp('bulk_update_tasks', { ids: [task], archive: true })
    await pamis.goto(`/task/${task}`, 'Tarefa')
    await expect(page.getByRole('button', { name: 'Rodar workflow' }).first()).toBeDisabled()
  })

  test('UI-WF-27 campo Workflow da tarefa só oferece os "Pela task"', async () => {
    const { page } = pamis
    const byTask = await seedWorkflow(pamis, 'Pela tarefa 2', echo('{{task.nome}}'), {
      by_task: true
    })
    const task = await seedTask(pamis, 'Tarefa do campo')
    await pamis.goto(`/task/${task}`, 'Tarefa')
    await page.getByRole('tab', { name: 'Detalhes' }).click()
    const field = page.getByRole('combobox', { name: 'Workflow da tarefa' })
    await field.click()
    await expect(page.getByTitle('Pela tarefa 2', { exact: true })).toHaveCount(1)
    await expect(page.getByTitle('Só manual', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await pickOption(page, 'Workflow da tarefa', 'Pela tarefa 2')
    await expect
      .poll(async () => (await pamis.mcp('get_task', { id: task })).workflow?.id)
      .toBe(byTask)
    await page.getByRole('button', { name: 'Rodar workflow' }).first().click()
    const dialog = runDialog(page, 'Pela tarefa 2')
    await expect(dialog.getByText(`#${task} Tarefa do campo`)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()

    const other = await seedWorkflow(pamis, 'Outra pela task', echo('{{task.nome}}'), {
      by_task: true
    })
    const chooser = page.getByRole('button', { name: 'Escolher o workflow' })
    await chooser.click()
    await expect(page.getByRole('menuitem', { name: 'Outra pela task' })).toBeVisible()
    await page.keyboard.press('Escape')
    await pamis.mcp('write_workflow', { workflow_id: other, by_task: false })
    await chooser.click()
    await expect(page.getByRole('menuitem', { name: /Pela tarefa 2/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Outra pela task' })).toHaveCount(0)
  })
})
