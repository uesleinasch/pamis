import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { openedRunId, setupPamis, until, type Json } from './app'
import {
  askGraph,
  at,
  ecoGraph,
  edge,
  getRun,
  line,
  runWorkflow,
  seedAgent,
  seedTeam,
  seedWorkflow
} from './seeds'

const pamis = setupPamis()
let agent = 0
let seq = 0
const name = (base: string): string => `${base} ${++seq}`

test.beforeAll(async () => {
  agent = await seedAgent(pamis)
})

test.afterEach(async () => {
  const { runs } = await pamis.mcp('workflow_runs', { action: 'list', limit: 50 })
  for (const run of runs as Json[])
    if (['fila', 'rodando', 'pausada', 'aguardando'].includes(run.status))
      await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run.id })
})

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const waitRun = (id: number, status: string): Promise<Json> =>
  until(`a execução #${id} em ${status}`, async () => {
    const run = await getRun(pamis, id)
    return run.status === status && run
  })

async function openRun(id: number): Promise<Page> {
  await pamis.goto(`/workflows/runs/${id}`)
  const { page } = pamis
  await expect(page.getByText(`Execução #${id}`, { exact: true })).toBeVisible()
  return page
}

const runState = (page: Page, label: string): ReturnType<Page['getByText']> =>
  page.getByText(label, { exact: true }).first()

const steps = (page: Page): ReturnType<Page['getByRole']> =>
  page.getByRole('complementary', { name: 'Passos' })

const stepButton = (page: Page, title: string): ReturnType<Page['getByRole']> =>
  steps(page).getByRole('button', { name: new RegExp(`^${title}`) })

const tab = (page: Page, label: string): ReturnType<Page['getByRole']> =>
  page.getByRole('tab', { name: label, exact: true })

const graphWithPrompt = (prompt: string): Json => ecoGraph(agent, prompt)

const loopGraph = (): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    {
      id: 'a',
      type: 'agente',
      agent_id: agent,
      title: 'Revisar',
      prompt: 'volta',
      position: at(280)
    },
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
    edge('inicio', 'a'),
    edge('a', 'c'),
    edge('c', 'a', 'sim', { max_loops: 1 }),
    edge('c', 'fim', 'nao')
  ]
})

const textGraph = (): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'perg', type: 'pergunta', ask: 'texto', prompt: 'Qual o título?', position: at(280) },
    {
      id: 'a',
      type: 'agente',
      agent_id: agent,
      title: 'Revisar',
      prompt: '{{anterior}}',
      position: at(560)
    },
    { id: 'fim', type: 'fim', result: 'ok', position: at(840) }
  ],
  edges: [edge('inicio', 'perg'), edge('perg', 'a'), edge('a', 'fim')]
})

test('UI-WF-60 acompanhar uma execução simples até Concluída', async () => {
  const wf = name('Eco')
  await seedWorkflow(pamis, wf, graphWithPrompt('{{entrada}}'))
  const { page } = pamis
  await pamis.goto('/workflows', 'Workflows')
  await page.getByRole('button', { name: `Rodar ${wf}` }).click()
  const modal = page.getByRole('dialog', { name: `Rodar ${wf}` })
  await modal.getByRole('textbox', { name: 'Entrada' }).fill('olá')
  await modal.getByRole('button', { name: 'Rodar', exact: true }).click()
  const id = await openedRunId(page)
  await expect(page.getByText(`Execução #${id}`, { exact: true })).toBeVisible()
  await expect(page.getByText('Manual', { exact: true }).first()).toBeVisible()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await expect(stepButton(page, 'Revisar')).toHaveAccessibleName(/Revisar, Concluída/)
  await expect(
    page.getByRole('application', { name: `Canvas da execução #${id}, só leitura` })
  ).toBeVisible()

  await expect(page.getByLabel(/^Agente: Revisar/)).toContainText('Ok')
  await stepButton(page, 'Revisar').click()
  await expect(steps(page).getByText('Ok', { exact: true })).toBeVisible()
  await expect(page.getByRole('log')).toBeVisible()
  await tab(page, 'Prompt').click()
  await expect(page.getByRole('tabpanel')).toContainText('olá')
  await tab(page, 'Saída').click()
  await expect(page.getByRole('tabpanel')).toContainText('ECO: olá')
  await expect(page.getByRole('button', { name: 'Rodar de novo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Abrir workflow' })).toBeVisible()
})

test('UI-WF-96 consumo do passo e da execução inteira, com milhar', async () => {
  const wf = name('Consumo')
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, wf, graphWithPrompt('{{entrada}}')),
    'olá'
  )
  await waitRun(id, 'ok')
  const page = await openRun(id)
  await expect(page.getByText('1.540 tokens', { exact: true })).toBeVisible()

  await stepButton(page, 'Revisar').click()
  const usage = page.getByLabel('Consumo do passo', { exact: true })
  await expect(usage).toContainText('Tokens de entrada1.200')
  await expect(usage).toContainText('Tokens de saída340')
  await expect(usage).toContainText('Cache lido15.000')
  await expect(usage).toContainText('Cache gravado2.000')
  await expect(usage).toContainText('Turnos1')

  await steps(page).getByRole('button', { name: 'Consumo da execução inteira' }).click()
  await expect(page.getByLabel('Consumo da execução inteira', { exact: true })).toContainText(
    'Tokens de entrada1.200'
  )
})

test('UI-WF-61 cancelar uma execução rodando', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Dormir'), graphWithPrompt('DORMIR'))
  )
  const page = await openRun(id)
  await expect(runState(page, 'Rodando')).toBeVisible()
  const pid = await until(
    'o processo do passo',
    async () => pamis.calls().find((c) => c.run === id)?.pid
  )
  const status = page.getByRole('status', { name: 'Estado das integrações e das execuções' })
  await expect(status).toContainText('1 rodando')

  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  const confirm = page.getByRole('tooltip').filter({ hasText: `Cancelar a execução #${id}?` })
  await expect(confirm).toContainText(
    'O passo em andamento é interrompido. O que já foi feito fica.'
  )
  await confirm.getByRole('button', { name: 'Voltar' }).click()
  await expect(confirm).toBeHidden()
  expect((await getRun(pamis, id)).status).toBe('rodando')

  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByRole('button', { name: 'Cancelar execução' }).click()
  await expect(runState(page, 'Cancelada')).toBeVisible()
  await expect(page.getByText('Execução cancelada', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancelar', exact: true })).toHaveCount(0)
  await until('o processo do passo morrer', async () => !isAlive(pid))
  await expect(status).not.toContainText('rodando')
})

test('UI-WF-62 pausada no limite do laço: continuar, sair e encerrar', async () => {
  const wfId = await seedWorkflow(pamis, name('Laço'), loopGraph())
  const id = await runWorkflow(pamis, wfId)
  const page = await openRun(id)
  await expect(runState(page, 'Pausada')).toBeVisible()
  await expect(
    page.getByText('Pausada: o laço Deu certo? → Revisar chegou ao limite de 1 volta.')
  ).toBeVisible()

  const queued = await runWorkflow(pamis, wfId)
  expect((await getRun(pamis, queued)).status).toBe('fila')
  await openRun(queued)
  await expect(page.getByText('Esperando a vez deste workflow')).toBeVisible()
  await expect(page.getByText(`Começa quando a #${id} terminar.`)).toBeVisible()
  await pamis.mcp('workflow_runs', { action: 'cancel', run_id: queued })

  await openRun(id)
  await expect(stepButton(page, 'Revisar').filter({ hasText: 'volta 2' })).toBeVisible()
  await page.getByRole('spinbutton', { name: 'Voltas a mais' }).fill('2')
  await page.getByRole('button', { name: 'Continuar mais 2 voltas' }).click()
  await expect(stepButton(page, 'Revisar').filter({ hasText: 'volta 4' })).toBeVisible()
  await expect(runState(page, 'Pausada')).toBeVisible()
  await page.getByRole('button', { name: /^Seguir por Não/ }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()

  const other = await runWorkflow(pamis, wfId)
  await openRun(other)
  await expect(runState(page, 'Pausada')).toBeVisible()
  await page.getByRole('button', { name: 'Encerrar' }).click()
  await expect(page.getByRole('button', { name: 'Encerrar' })).toHaveCount(0)
  expect(['cancelada', 'falhou']).toContain((await getRun(pamis, other)).status)
})

test('UI-WF-63 nó Pergunta confirmar: responder pela execução', async () => {
  const wfId = await seedWorkflow(pamis, name('Pergunta'), askGraph('Publicar agora?'))
  const id = await runWorkflow(pamis, wfId)
  const page = await openRun(id)
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
  await expect(alert).toContainText(': Publicar agora?')
  await expect(alert).toContainText('Pode fechar o app')
  await stepButton(page, 'Pergunta').click()
  await expect(page.getByRole('log')).toContainText(
    /Pergunta enviada ao Feed às \d\d:\d\d, sem chamar o Claude Code\./
  )
  await expect(page.getByRole('log')).toContainText('Esperando sua resposta. O app pode fechar')

  await alert.getByRole('button', { name: 'Confirmar' }).click()
  await expect(page.getByText(`Resposta enviada: a execução #${id} segue.`)).toBeVisible()
  await expect(alert).toBeHidden()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await expect(stepButton(page, 'Pergunta')).toContainText('→ Sim')
  expect(pamis.calls().filter((c) => c.run === id)).toHaveLength(0)

  const denied = await runWorkflow(pamis, wfId)
  await openRun(denied)
  await page.getByRole('alert').getByRole('button', { name: 'Negar' }).click()
  await expect(runState(page, 'Falhou')).toBeVisible()
  expect((await getRun(pamis, denied)).status).toBe('falhou')
})

test('UI-WF-64 nó Pergunta texto: a resposta vira {{anterior}}', async () => {
  const id = await runWorkflow(pamis, await seedWorkflow(pamis, name('Texto'), textGraph()))
  const page = await openRun(id)
  const field = page.getByRole('textbox', { name: 'Responder: Qual o título?' })
  await expect(field).toBeVisible()
  await expect(page.getByRole('button', { name: 'Responder' })).toBeDisabled()
  await field.fill('x'.repeat(2100))
  await expect(field).toHaveValue('x'.repeat(2000))
  await field.fill('Relatório de julho')
  await field.press('Control+Enter')
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Revisar').click()
  await tab(page, 'Prompt').click()
  await expect(page.getByRole('tabpanel')).toContainText('Relatório de julho')
  await tab(page, 'Saída').click()
  await expect(page.getByRole('tabpanel')).toContainText('ECO: Relatório de julho')
})

test('UI-WF-65 pergunta sobrevive ao app fechado', async () => {
  const ask = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Sobrevive'), askGraph('Seguir depois?'))
  )
  const sleeping = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Dormir'), graphWithPrompt('DORMIR'))
  )
  await waitRun(ask, 'aguardando')
  await until('o passo do Dormir rodando', async () =>
    pamis.calls().some((c) => c.run === sleeping)
  )
  await pamis.restart()

  const { page } = pamis
  const nav = page.getByRole('navigation', { name: 'Navegação principal' })
  const workflows = nav.getByRole('menuitem', { name: /^Workflows/ })
  await expect(workflows).toHaveAccessibleName(/1 execução aguardando sua resposta/)
  await pamis.goto('/workflows?tab=runs', 'Workflows')
  await openRun(sleeping)
  await expect(runState(page, 'Cancelada')).toBeVisible()
  await openRun(ask)
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  await page.getByRole('alert').getByRole('button', { name: 'Confirmar' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await expect(workflows).toHaveAccessibleName('Workflows')
})

const permGraph = (prompt: string): Json =>
  line({ type: 'agente', agent_id: agent, title: 'Testar', prompt })

test('UI-WF-66 pedido de permissão: Permitir e Negar pela execução', async () => {
  const wfId = await seedWorkflow(pamis, name('Permissão'), permGraph('PERMISSAO'), {
    permission_mode: 'restrito'
  })
  const id = await runWorkflow(pamis, wfId)
  const page = await openRun(id)
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
  await expect(alert).toContainText('Testar quer usar Bash')
  await expect(alert).toContainText('npm test')
  const always = alert.getByRole('checkbox', { name: /^Sempre permitir .+ neste workflow$/ })
  await expect(always).not.toBeChecked()
  await alert.getByRole('button', { name: 'Permitir' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Testar').click()
  const log = page.getByRole('log')
  await expect(log).toContainText(
    /Bash está fora da lista do workflow: pediu sua permissão às \d\d:\d\d\. O tempo esperando não conta no limite de \d+ min do passo\./
  )
  await expect(log).toContainText('Você permitiu. O passo seguiu.')
  await tab(page, 'Saída').click()
  await expect(page.getByRole('tabpanel')).toContainText('"behavior":"allow"')

  const denied = await runWorkflow(pamis, wfId)
  await openRun(denied)
  await page.getByRole('alert').getByRole('button', { name: 'Negar' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Testar').click()
  await expect(page.getByRole('log')).toContainText('Você negou. O passo seguiu sem a ferramenta.')
  await tab(page, 'Saída').click()
  await expect(page.getByRole('tabpanel')).toContainText('"behavior":"deny"')
  const { workflows } = await pamis.mcp('list_workflows', {})
  const saved = (workflows as Json[]).find((w) => w.id === wfId)
  expect(saved?.allowed_tools ?? []).toEqual([])
})

async function seedConfirmed(wf: string, graph: Json, extra: Json): Promise<number> {
  try {
    return await seedWorkflow(pamis, wf, graph, extra)
  } catch (error) {
    const pending = JSON.parse(
      String((error as Error).message).replace(/^MCP write_workflow: /, '')
    )
    return seedWorkflow(pamis, wf, graph, { ...extra, confirm_token: pending.confirm_token })
  }
}

const allowedTools = async (wfId: number): Promise<Json[]> => {
  const { workflows } = await pamis.mcp('list_workflows', {})
  return ((workflows as Json[]).find((w) => w.id === wfId)?.allowed_tools ?? []) as Json[]
}

test('UI-WF-67 "Sempre permitir" grava a regra e ela aparece nas Opções', async () => {
  const wfId = await seedWorkflow(pamis, name('Sempre'), permGraph('PERMISSAO'), {
    permission_mode: 'restrito'
  })
  const id = await runWorkflow(pamis, wfId)
  const page = await openRun(id)
  const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
  const always = alert.getByRole('checkbox', { name: /^Sempre permitir .+ neste workflow$/ })
  await always.check()
  const rule = 'Bash(npm test *)'
  await expect(alert.getByText('npm test *', { exact: true })).toBeVisible()
  const commands = alert.getByRole('combobox', { name: 'Comandos liberados neste workflow' })
  const allow = alert.getByRole('button', { name: 'Permitir' })
  await commands.press('Backspace')
  await expect(allow).toBeDisabled()
  await commands.fill('npm test *')
  await commands.press('Enter')
  await commands.fill('git log *')
  await commands.press('Enter')
  await allow.click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Testar').click()
  await expect(page.getByRole('log')).toContainText(
    'Você permitiu (sempre neste workflow). O passo seguiu.'
  )

  const saved = await allowedTools(wfId)
  expect(saved.map((t) => t.rule)).toEqual([rule, 'Bash(git log *)'])
  expect(saved[0].origin?.run_id).toBe(id)
  const item = saved[0].origin?.feed_item_id as number

  await pamis.goto(`/workflows/${wfId}`, 'Workflow')
  await page.getByRole('button', { name: 'Opções do workflow' }).first().click()
  const rules = page.getByRole('list', { name: 'Ferramentas permitidas' })
  await expect(rules).toContainText(rule)
  await expect(rules).toContainText(
    new RegExp(`"Sempre permitir" na execução #${id}, hoje às \\d\\d:\\d\\d`, 'i')
  )
  await rules.getByText('Ver no Feed').first().click()
  await expect(page).toHaveURL(new RegExp(`#/feed\\?id=${item}$`))
  await expect(page.getByRole('dialog', { name: 'Item do Feed' })).toContainText('Você respondeu')

  // O falso não aplica --allowedTools (quem aplica é o Claude Code); o app só precisa passá-la.
  const again = await runWorkflow(pamis, wfId)
  const call = await until('o passo da segunda execução', async () =>
    pamis.calls().find((c) => c.run === again)
  )
  const from = call.args.indexOf('--allowedTools')
  const allowed = call.args.slice(
    from + 1,
    call.args.findIndex((a, i) => i > from && a.startsWith('--'))
  )
  expect(from).toBeGreaterThan(-1)
  expect(allowed).toContain(rule)
})

test('UI-WF-69 comando destrutivo pede toda vez, sem "Sempre permitir"', async () => {
  for (const mode of ['restrito', 'total']) {
    const dir = join(pamis.dir, 'projeto')
    mkdirSync(dir, { recursive: true })
    const wfId = await seedConfirmed(name(`Destrutivo ${mode}`), permGraph('COMANDO_DESTRUTIVO'), {
      permission_mode: mode,
      working_dir: dir
    })
    for (let round = 0; round < 2; round++) {
      const id = await runWorkflow(pamis, wfId)
      const page = await openRun(id)
      const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
      await expect(alert).toContainText('git push --force origin main')
      await expect(alert.getByRole('checkbox')).toHaveCount(0)
      if (round === 0) {
        const item = (await pamis.mcp('feed', { action: 'list', state: 'aguardando' })).items.find(
          (i: Json) => i.run_id === id
        )
        await pamis.goto(`/feed?id=${item.id}`, 'Feed')
        await expect(page.getByRole('dialog', { name: 'Item do Feed' })).toContainText(
          'Comando destrutivo pede a sua permissão a cada vez.'
        )
        await openRun(id)
      }
      await alert.getByRole('button', { name: 'Permitir' }).click()
      await expect(runState(page, 'Concluída')).toBeVisible()
    }
    expect(await allowedTools(wfId)).toEqual([])
  }
})

test('UI-WF-70 pergunta de membro iterativo e retomada por --resume', async () => {
  const { team, engineer } = await seedTeam(pamis, agent, name('Squad'))
  await pamis.mcp('manage_teams', {
    entity: 'member',
    action: 'update',
    id: engineer,
    fields: { iterative: true }
  })
  const graph = (prompt: string): Json => line({ type: 'membro', member_id: engineer, prompt })
  const live = await seedWorkflow(pamis, name('Iterativo'), graph('PERGUNTAR texto Qual pasta?'), {
    team_id: team
  })
  const id = await runWorkflow(pamis, live)
  const page = await openRun(id)
  const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
  await expect(alert).toContainText('O tempo esperando não conta no limite')
  await expect(alert).toContainText('--resume')
  await alert.getByRole('textbox', { name: 'Responder: Qual pasta?' }).fill('src')
  await alert.getByRole('button', { name: 'Responder' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Membro').click()
  const log = page.getByRole('log')
  await expect(log).toContainText(/Engenheiro perguntou às \d\d:\d\d: “Qual pasta\?”/)
  await expect(log).toContainText('Você respondeu: “src”. O passo seguiu.')

  const quitter = await seedWorkflow(
    pamis,
    name('Desiste'),
    graph('PERGUNTAR texto Qual pasta? DESISTIR'),
    { team_id: team }
  )
  const second = await runWorkflow(pamis, quitter)
  await openRun(second)
  await expect(alert).toBeVisible()
  const pid = (
    await until('o passo do membro', async () => pamis.calls().find((c) => c.run === second))
  ).pid
  writeFileSync(join(pamis.dir, 'desistir'), '')
  await until('o processo do passo sair', async () => !isAlive(pid))
  rmSync(join(pamis.dir, 'desistir'))
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  await expect(alert).toBeVisible()
  await alert.getByRole('textbox', { name: 'Responder: Qual pasta?' }).fill('lib')
  await alert.getByRole('button', { name: 'Responder' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await stepButton(page, 'Membro').click()
  await expect(page.getByRole('log')).toContainText(
    /O passo retomou pela sessão \S+ \(--resume\)\./
  )
  expect(pamis.calls().some((c) => c.run === second && c.resumed)).toBe(true)
})

test('[WF-01] UI-WF-71 execução nunca fica "Aguardando você" sem pergunta na tela', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Desiste vivo'), permGraph('PERMISSAO_VIVA'), {
      permission_mode: 'restrito'
    })
  )
  const page = await openRun(id)
  const alert = page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })
  await expect(alert).toBeVisible()
  writeFileSync(join(pamis.dir, `desistir-${id}`), '')
  await until('o passo desistir da chamada', async () =>
    existsSync(join(pamis.dir, `desistiu-${id}`))
  )
  await alert.getByRole('button', { name: 'Permitir' }).click()
  writeFileSync(join(pamis.dir, `sair-${id}`), '')
  const pid = pamis.calls().find((c) => c.run === id)?.pid ?? 0
  await until('o processo do passo sair', async () => !isAlive(pid))
  await expect(runState(page, 'Aguardando você')).toBeHidden()
})

test('UI-WF-80 contador da sidebar e barra de status', async () => {
  const sleeper = await seedWorkflow(pamis, name('Dormir'), graphWithPrompt('DORMIR'))
  await runWorkflow(pamis, await seedWorkflow(pamis, name('Laço'), loopGraph()))
  const first = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Pergunta A'), askGraph('A?'))
  )
  await runWorkflow(pamis, await seedWorkflow(pamis, name('Pergunta B'), askGraph('B?')))
  await runWorkflow(pamis, sleeper)
  await runWorkflow(pamis, sleeper)

  const { page } = pamis
  await pamis.goto('/', 'Tarefas')
  const workflows = page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('menuitem', { name: /^Workflows/ })
  const bar = page
    .getByRole('status', { name: 'Estado das integrações e das execuções' })
    .getByRole('link')
  await expect(workflows).toHaveAccessibleName(
    /^Workflows\s*3?\s*1 execução pausada e 2 aguardando sua resposta$/
  )
  await expect(workflows).toContainText('3')
  await expect(bar).toHaveText('1 rodando · 1 pausada · 2 aguardando você · 1 na fila')

  const item = (await pamis.mcp('feed', { action: 'list', state: 'aguardando' })).items.find(
    (i: Json) => i.run_id === first
  )
  await pamis.mcp('feed', { action: 'answer', id: item.id, answer: 'sim' })
  await expect(workflows).toHaveAccessibleName(
    /^Workflows\s*2?\s*1 execução pausada e 1 aguardando sua resposta$/
  )
  await expect(bar).toHaveText('1 rodando · 1 pausada · 1 aguardando você · 1 na fila')

  await bar.click()
  await expect(page).toHaveURL(/#\/workflows\?tab=runs$/)
  await pamis.goto('/', 'Tarefas')
  await bar.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/workflows\?tab=runs$/)

  const { runs } = await pamis.mcp('workflow_runs', { action: 'list', limit: 50 })
  for (const run of runs as Json[])
    if (['fila', 'rodando', 'pausada', 'aguardando'].includes(run.status))
      await pamis.mcp('workflow_runs', { action: 'cancel', run_id: run.id })
  await expect(bar).toBeHidden()
  await expect(workflows).toHaveAccessibleName('Workflows')
})

test('UI-WF-91 nada recarrega a janela em uso normal', async () => {
  const { page, app } = pamis
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await app.evaluate(({ ipcMain }) => {
    const handlers = (
      ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> }
    )._invokeHandlers
    const original = handlers.get('app:logRendererError')
    ;(globalThis as Record<string, unknown>).__rendererErrors = 0
    handlers.set('app:logRendererError', (...args: unknown[]) => {
      ;(globalThis as unknown as Record<string, number>).__rendererErrors++
      return original?.(...args)
    })
  })
  await page.evaluate(() => {
    ;(window as unknown as Record<string, number>).__e2e = 1
  })

  const { team, engineer } = await seedTeam(pamis, agent, name('Squad'))
  const ask = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Pergunta'), askGraph('Vai?'))
  )
  await openRun(ask)
  await page.getByRole('alert').getByRole('button', { name: 'Confirmar' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  const eco = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Eco'), graphWithPrompt('oi'))
  )
  await openRun(eco)
  await expect(runState(page, 'Concluída')).toBeVisible()

  await pamis.goto(`/teams/${team}`, 'Time')
  await pamis.mcp('manage_teams', {
    entity: 'member',
    action: 'update',
    id: engineer,
    fields: { role: 'Engenheira' }
  })
  await expect(page.getByText('Engenheira').first()).toBeVisible()
  await pamis.goto('/catalog', 'Agentes e Skills')
  await seedAgent(pamis, name('Agente ao vivo'))
  await expect(page.getByText(/^Agente ao vivo \d+$/).first()).toBeVisible()
  for (const [route, title] of [
    ['/workflows', 'Workflows'],
    ['/workflows?tab=runs', 'Workflows'],
    ['/teams', 'Times'],
    ['/feed', 'Feed'],
    ['/', 'Tarefas']
  ])
    await pamis.goto(route, title)

  expect(await page.evaluate(() => (window as unknown as Record<string, number>).__e2e)).toBe(1)
  expect(errors).toEqual([])
  expect(
    await app.evaluate(() => (globalThis as unknown as Record<string, number>).__rendererErrors)
  ).toBe(0)
})

test('UI-WF-93 carregamento não pisca vazio', async () => {
  await seedWorkflow(pamis, name('Eco'), graphWithPrompt('oi'))
  const { page, app } = pamis
  await pamis.goto('/', 'Tarefas')
  await app.evaluate(({ ipcMain }) => {
    const handlers = (
      ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> }
    )._invokeHandlers
    const original = handlers.get('workflow:list')
    ;(globalThis as Record<string, unknown>).__workflowList = original
    handlers.set('workflow:list', async (...args: unknown[]) => {
      await new Promise((done) => setTimeout(done, 1000))
      return original?.(...args)
    })
  })
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    w.__sawEmpty = false
    new MutationObserver(() => {
      if (document.body.innerText.includes('Nenhum workflow ainda')) w.__sawEmpty = true
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  try {
    await pamis.goto('/workflows', 'Workflows')
    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible()
    await expect(page.getByRole('tab', { name: /^Workflows \d+$/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Rodar Eco \d+$/ }).first()).toBeVisible()
    expect(
      await page.evaluate(() => (window as unknown as Record<string, unknown>).__sawEmpty)
    ).toBe(false)
  } finally {
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })
        ._invokeHandlers
      handlers.set('workflow:list', (globalThis as Record<string, unknown>).__workflowList)
    })
  }
})

const waitingAlerts = (page: Page): ReturnType<Page['getByRole']> =>
  page.getByRole('alert').filter({ hasText: 'Aguardando sua resposta desde' })

test('[WF-05] UI-WF-68 regra do "Sempre permitir" não é mais larga que o comando', async () => {
  const wfId = await seedWorkflow(
    pamis,
    name('Script'),
    permGraph('PERMISSAO_CMD python3 tool.py'),
    { permission_mode: 'restrito' }
  )
  const page = await openRun(await runWorkflow(pamis, wfId))
  const alert = waitingAlerts(page)
  await alert.getByRole('checkbox', { name: /^Sempre permitir/ }).check()
  await expect(alert.getByText('python3 tool.py', { exact: true }).last()).toBeVisible()
  await alert.getByRole('button', { name: 'Permitir' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  expect((await allowedTools(wfId)).map((t) => t.rule)).toEqual(['Bash(python3 tool.py)'])
})

test('[WF-04] UI-WF-72 duas permissões abertas do mesmo passo', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Duas'), permGraph('DUAS_PERMISSOES'), {
      permission_mode: 'restrito'
    })
  )
  const page = await openRun(id)
  await expect(waitingAlerts(page)).toHaveCount(2)
  const test = waitingAlerts(page).filter({ hasText: 'npm test' })
  const lint = waitingAlerts(page).filter({ hasText: 'npm run lint' })
  await test.getByRole('button', { name: 'Permitir' }).click()
  await expect(test).toBeHidden()
  await stepButton(page, 'Testar').click()
  await expect(page.getByRole('log')).toContainText('Você permitiu. O passo seguiu.')
  await expect(lint).toBeVisible()
  expect((await getRun(pamis, id)).status).toBe('aguardando')
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  await lint.getByRole('button', { name: 'Permitir' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
})

test('UI-WF-75 prazo vencido da Pergunta aparece na execução e no Feed', async () => {
  const confirmGraph = askGraph('Publicar no prazo?')
  confirmGraph.nodes[1].deadline_minutes = 60
  const text = textGraph()
  text.nodes[1].deadline_minutes = 60
  const confirm = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Prazo sim'), confirmGraph)
  )
  const typed = await runWorkflow(pamis, await seedWorkflow(pamis, name('Prazo texto'), text))
  await waitRun(confirm, 'aguardando')
  await waitRun(typed, 'aguardando')
  await pamis.stop()
  pamis.sql(
    "UPDATE feed_items SET expires_at = '2000-01-01 00:00:00' WHERE run_id IN (?, ?)",
    confirm,
    typed
  )
  await pamis.start()

  await waitRun(confirm, 'falhou')
  await waitRun(typed, 'falhou')
  const page = await openRun(confirm)
  await expect(runState(page, 'Falhou')).toBeVisible()
  await expect(stepButton(page, 'Pergunta')).toContainText('→ Não')
  await openRun(typed)
  await expect(runState(page, 'Falhou')).toBeVisible()
  await expect(waitingAlerts(page)).toHaveCount(0)

  const { items } = await pamis.mcp('feed', { action: 'list' })
  for (const runId of [confirm, typed]) {
    const item = (items as Json[]).find((i) => i.run_id === runId && i.kind !== 'informativo')
    await pamis.goto(`/feed?id=${item?.id}`, 'Feed')
    const drawer = page.getByRole('dialog', { name: 'Item do Feed' })
    await expect(drawer).toContainText('Expirada')
    await expect(drawer).toContainText('Expirou sem resposta.')
    await expect(drawer.getByRole('button', { name: /^(Confirmar|Responder)$/ })).toHaveCount(0)
  }
})

test('UI-WF-76 falha do passo: aviso, Ver nó e Copiar comando', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Quebra'), permGraph('FALHAR'))
  )
  await waitRun(id, 'falhou')
  const page = await openRun(id)
  await expect(runState(page, 'Falhou')).toBeVisible()
  const alert = page.getByRole('alert').filter({ hasText: 'Problema no nó Testar' })
  await expect(alert).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retomar passo' })).toHaveCount(0)
  await alert.getByRole('button', { name: 'Ver nó' }).click()
  await expect(stepButton(page, 'Testar')).toHaveAttribute('aria-current', 'true')
  await alert.getByRole('button', { name: 'Copiar comando' }).click()
  await expect(page.getByText(/^Copiado: cd .+ && claude --resume \S+$/)).toBeVisible()
  expect(await pamis.clipboard()).toMatch(/^cd .+ && claude --resume \S+$/)
})

test('UI-WF-101 passo parado no limite de turnos: Retomar passo no aviso continua a execução', async () => {
  const graph = graphWithPrompt('LIMITE_DE_TURNOS')
  const work = (graph.nodes as Json[]).find((n) => n.title === 'Revisar') as Json
  work.max_turns = 40
  const id = await runWorkflow(pamis, await seedWorkflow(pamis, name('Limite'), graph))
  await waitRun(id, 'falhou')
  const page = await openRun(id)
  await expect(stepButton(page, 'Revisar')).toHaveAccessibleName(
    /Revisar, limite de turnos, Falhou/
  )
  await expect(steps(page).getByText('Parou no limite de 40 turnos', { exact: true })).toBeVisible()
  const alert = page.getByRole('alert').filter({ hasText: 'Revisar: parou no limite de 40 turnos' })
  await expect(alert.getByRole('button', { name: 'Copiar comando' })).toBeVisible()
  await expect(steps(page).getByRole('button', { name: 'Retomar passo' })).toHaveCount(0)
  await alert.getByRole('button', { name: 'Retomar passo' }).click()
  await expect(page.getByText('O passo Revisar continua de onde parou.')).toBeVisible()
  await waitRun(id, 'ok')
  await expect(runState(page, 'Concluída')).toBeVisible()
  await expect(alert).toHaveCount(0)
  await stepButton(page, 'Revisar').click()
  await tab(page, 'Log').click()
  await expect(page.getByRole('log')).toContainText(
    'Você retomou o passo. Ele continua a mesma conversa, com mais 40 turnos.'
  )
})

test('UI-WF-77 rodar de novo com a mesma entrada', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Eco'), graphWithPrompt('{{entrada}}')),
    'olá'
  )
  await waitRun(id, 'ok')
  const page = await openRun(id)
  await page.getByRole('button', { name: 'Rodar de novo' }).click()
  const started = page.getByText(/^Execução #\d+ começou com a mesma entrada\.$/)
  await expect(started).toBeVisible()
  const again = Number(/#(\d+)/.exec((await started.textContent()) ?? '')?.[1])
  await expect(page).toHaveURL(new RegExp(`#/workflows/runs/${again}$`))
  expect((await getRun(pamis, again)).input).toBe('olá')

  const dir = join(pamis.dir, 'projeto')
  mkdirSync(dir, { recursive: true })
  const total = await seedConfirmed(name('Total'), graphWithPrompt('oi'), {
    permission_mode: 'total',
    working_dir: dir
  })
  const done = await runWorkflow(pamis, total)
  await waitRun(done, 'ok')
  await openRun(done)
  const count = async (): Promise<number> =>
    (await pamis.mcp('workflow_runs', { action: 'list', workflow_id: total, limit: 100 })).runs
      .length
  const before = await count()
  await page.getByRole('button', { name: 'Rodar de novo' }).click()
  const confirm = page.getByRole('dialog', { name: 'Rodar de novo com acesso total?' })
  await expect(confirm.getByRole('button', { name: 'Rodar com acesso total' })).toBeVisible()
  await confirm.getByRole('button', { name: 'Voltar' }).click()
  await expect(confirm).toBeHidden()
  expect(await count()).toBe(before)
})

test('UI-WF-78 execução excluída por fora e falha de leitura', async () => {
  const wfId = await seedWorkflow(pamis, name('Some'), graphWithPrompt('oi'))
  const id = await runWorkflow(pamis, wfId)
  await waitRun(id, 'ok')
  const page = await openRun(id)
  await page.evaluate(async (w) => {
    await (
      window as unknown as { api: { deleteWorkflow: (id: number) => Promise<void> } }
    ).api.deleteWorkflow(w)
  }, wfId)
  await expect(
    page.getByText('Esta execução não existe mais. Execuções terminadas ficam 7 dias.')
  ).toBeVisible()

  const other = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Leitura'), graphWithPrompt('oi'))
  )
  await waitRun(other, 'ok')
  await pamis.goto('/', 'Tarefas')
  await pamis.failIpc('workflowRun:get')
  try {
    await pamis.goto(`/workflows/runs/${other}`)
    await expect(page.getByText('Não deu para carregar a execução')).toBeVisible()
  } finally {
    await pamis.restoreIpc('workflowRun:get')
  }
  await page.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(page.getByText(`Execução #${other}`, { exact: true })).toBeVisible()
})

test('UI-WF-79 aba Execuções: filtros no main, ao vivo e vazio', async () => {
  const okWf = name('Filtro ok')
  const badWf = name('Filtro falha')
  const okId = await seedWorkflow(pamis, okWf, graphWithPrompt('oi'))
  const badId = await seedWorkflow(pamis, badWf, permGraph('FALHAR'))
  const good = await runWorkflow(pamis, okId)
  const bad = await runWorkflow(pamis, badId)
  await waitRun(good, 'ok')
  await waitRun(bad, 'falhou')

  const { page } = pamis
  await pamis.goto('/workflows?tab=runs', 'Workflows')
  await expect(page.getByText('Execuções e transcrições ficam 7 dias')).toBeVisible()
  const row = (id: number): ReturnType<Page['getByRole']> =>
    page.getByRole('row').filter({ has: page.getByRole('link', { name: `#${id}`, exact: true }) })
  const pickState = async (steps: number): Promise<void> => {
    await page.getByRole('combobox', { name: 'Filtrar por estado' }).focus()
    for (let i = 0; i <= steps; i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  }
  await expect(row(good)).toBeVisible()
  await expect(row(bad)).toContainText('Falhou')

  await pickState(5)
  await expect(row(bad)).toBeVisible()
  await expect(row(good)).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Filtrar por workflow' }).fill(okWf)
  await page.keyboard.press('Enter')
  await expect(page.getByText('Nenhuma execução com esses filtros.')).toBeVisible()
  await page.getByRole('button', { name: 'Limpar filtros' }).click()
  await expect(row(good)).toBeVisible()
  await expect(row(bad)).toBeVisible()

  const live = await runWorkflow(pamis, okId)
  await expect(page.getByRole('row').nth(1)).toContainText(`#${live}`)
  await expect(row(live)).toContainText('MCP')
  await expect(row(live)).toContainText('Concluída')
})

test('UI-WF-81 fila do app: no máximo duas rodando', async () => {
  const ids: number[] = []
  for (let i = 0; i < 3; i++)
    ids.push(
      await runWorkflow(pamis, await seedWorkflow(pamis, name('Dormir'), graphWithPrompt('DORMIR')))
    )
  await waitRun(ids[0], 'rodando')
  await waitRun(ids[1], 'rodando')
  expect((await getRun(pamis, ids[2])).status).toBe('fila')

  const page = await openRun(ids[2])
  await expect(runState(page, 'Na fila')).toBeVisible()
  await expect(page.getByText('Esperando vaga')).toBeVisible()
  await expect(page.getByText(/^No máximo 2 execuções ao mesmo tempo\./)).toBeVisible()
  await pamis.goto('/workflows?tab=runs', 'Workflows')
  const queued = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: `#${ids[2]}`, exact: true }) })
  await expect(queued).toContainText('Na fila')
  await expect(queued).toContainText('—')

  await openRun(ids[0])
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByRole('button', { name: 'Cancelar execução' }).click()
  await openRun(ids[2])
  await expect(runState(page, 'Rodando')).toBeVisible()
})

test('[WF-07] UI-WF-82 execução com permissão trocada depois de começar', async () => {
  const dir = join(pamis.dir, 'projeto')
  mkdirSync(dir, { recursive: true })
  const graph: Json = {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'perg', type: 'pergunta', ask: 'confirmar', prompt: 'Seguir?', position: at(280) },
      {
        id: 'a',
        type: 'agente',
        agent_id: agent,
        title: 'Depois',
        prompt: 'oi',
        position: at(560)
      },
      { id: 'fim', type: 'fim', result: 'ok', position: at(840) },
      { id: 'nao', type: 'fim', result: 'falhou', position: at(560, 200) }
    ],
    edges: [
      edge('inicio', 'perg'),
      edge('perg', 'a', 'sim'),
      edge('perg', 'nao', 'nao'),
      edge('a', 'fim')
    ]
  }
  const wfId = await seedConfirmed(name('Troca'), graph, {
    permission_mode: 'restrito',
    working_dir: dir
  })
  const id = await runWorkflow(pamis, wfId)
  await waitRun(id, 'aguardando')
  await seedConfirmed(name('Troca'), graph, { workflow_id: wfId, permission_mode: 'total' })

  const page = await openRun(id)
  await waitingAlerts(page).getByRole('button', { name: 'Confirmar' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  const call = pamis.calls().find((c) => c.run === id)
  expect(call?.args).not.toContain('--dangerously-skip-permissions')
})

test('[A11Y-20] filtro de estado das Execuções anuncia o rótulo, não o código', async () => {
  const { page } = pamis
  await pamis.goto('/workflows?tab=runs', 'Workflows')
  await page.getByRole('combobox', { name: 'Filtrar por estado' }).focus()
  await page.keyboard.press('ArrowDown')
  const options = page.getByRole('option')
  await expect(options.first()).toBeAttached()
  const labels = /^(Rodando|Aguardando você|Pausada|Na fila|Concluída|Falhou|Cancelada)$/
  for (const option of await options.all()) await expect(option).toHaveAccessibleName(labels)
  await page.keyboard.press('Escape')
})

test('[A11Y-05] toda linha das Execuções tem o #id como link', async () => {
  await runWorkflow(pamis, await seedWorkflow(pamis, name('Linha'), graphWithPrompt('oi')))
  const { page } = pamis
  await pamis.goto('/workflows?tab=runs', 'Workflows')
  const rows = page
    .getByRole('main')
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
  await expect(rows.first()).toBeVisible()
  for (const row of await rows.all())
    await expect(row.getByRole('link', { name: /^#\d+$/ })).toHaveCount(1)
})

test('[A11Y-08] estado da execução é anunciado como status', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Anúncio'), graphWithPrompt('oi'))
  )
  const page = await openRun(id)
  await expect(
    page.getByRole('main').getByRole('status').filter({ hasText: 'Concluída' })
  ).toBeVisible()
})

async function subRunSetup(subGraph: Json): Promise<{ parent: number; subWf: string }> {
  const { team, engineer } = await seedTeam(pamis, agent, name('Squad'))
  const subWf = name('Sub')
  const subId = await seedWorkflow(pamis, subWf, subGraph, { team_id: team })
  await pamis.mcp('manage_teams', {
    entity: 'member',
    action: 'update',
    id: engineer,
    fields: { workflow_ids: [subId] }
  })
  const parentWf = await seedWorkflow(
    pamis,
    name('Pai'),
    line({ type: 'membro', member_id: engineer, prompt: `RODAR_WORKFLOW ${subId} x` }),
    { team_id: team }
  )
  return { parent: await runWorkflow(pamis, parentWf), subWf }
}

test('UI-WF-73 sub-execução na Pergunta: pai espera, item leva à tela certa', async () => {
  const { parent, subWf } = await subRunSetup(askGraph('Publicar a sub?'))
  const page = await openRun(parent)
  const sub = steps(page).getByRole('button', {
    name: new RegExp(`^Sub-execução #\\d+, ${subWf}: Aguardando você\\. Abrir$`)
  })
  await expect(sub).toBeVisible()
  await expect(runState(page, 'Aguardando você')).toBeVisible()
  expect((await getRun(pamis, parent)).status).toBe('aguardando')
  await sub.click()
  await expect(page.getByText(/^Sub-execução de/)).toBeVisible()
  await expect(page.getByRole('link', { name: `#${parent}` })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Rodar de novo' })).toHaveCount(0)
  await waitingAlerts(page).getByRole('button', { name: 'Confirmar' }).click()
  await expect(runState(page, 'Concluída')).toBeVisible()
  await page.getByRole('link', { name: `#${parent}` }).click()
  await expect(page.getByText(`Execução #${parent}`, { exact: true })).toBeVisible()
  await expect(runState(page, 'Concluída')).toBeVisible()
})

test('[WF-11] UI-WF-74 sub-execução que pausa no laço não avisa "pausou" para depois sumir', async () => {
  const { parent, subWf } = await subRunSetup(loopGraph())
  await until('a execução pai terminar', async () => {
    const run = await getRun(pamis, parent)
    return ['ok', 'falhou', 'cancelada'].includes(run.status)
  })
  const { page } = pamis
  await pamis.goto('/feed', 'Feed')
  const parentName = (await getRun(pamis, parent)).workflow_name as string
  await expect(
    page.getByRole('button', { name: new RegExp(`^${parentName} (terminou|falhou)$`) })
  ).toBeVisible()
  const paused = page.getByRole('button', { name: `${subWf} pausou`, exact: true })
  if ((await paused.count()) === 0) return
  await paused.first().click()
  await page
    .getByRole('dialog', { name: 'Item do Feed' })
    .getByRole('button', { name: /^Abrir execução #/ })
    .click()
  await expect(page).toHaveURL(/#\/workflows\/runs\/\d+$/)
  await expect(runState(page, 'Pausada')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Encerrar' })).toBeVisible()
})

test('UI-WF-83 passo Comando: comando, código, duração e fim da saída', async () => {
  const id = await runWorkflow(
    pamis,
    await seedWorkflow(pamis, name('Comando'), {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        {
          id: 'testes',
          type: 'comando',
          title: 'Rodar testes',
          command: 'echo "1 failed"; exit 2',
          timeout_minutes: 5,
          position: at(280)
        },
        {
          id: 'c',
          type: 'condicao',
          title: 'Passou?',
          condition: { type: 'regra', rule: 'deu_certo' },
          position: at(560)
        },
        {
          id: 'a',
          type: 'agente',
          agent_id: agent,
          title: 'Corrigir',
          prompt: '{{no.testes.saida}}',
          position: at(840)
        },
        { id: 'fim', type: 'fim', result: 'ok', position: at(1120) }
      ],
      edges: [
        edge('inicio', 'testes'),
        edge('testes', 'c'),
        edge('c', 'fim', 'sim'),
        edge('c', 'a', 'nao'),
        edge('a', 'fim')
      ]
    })
  )
  await waitRun(id, 'ok')
  const page = await openRun(id)
  await expect(stepButton(page, 'Rodar testes')).toHaveAccessibleName(/Rodar testes, Concluída/)
  await expect(stepButton(page, 'Rodar testes')).toContainText('código 2')
  await expect(page.getByLabel(/^Comando: Rodar testes/)).toContainText('Código 2 · falhou')

  await stepButton(page, 'Rodar testes').click()
  await expect(page.getByText('falhou; a Condição seguiu por Não', { exact: true })).toBeVisible()
  await expect(page.getByText('de até 5 min')).toBeVisible()
  await expect(page.getByText('Sem modelo, sem tokens', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('alert').filter({ hasText: 'O comando saiu com o código 2.' })
  ).toHaveCount(0)
  await expect(tab(page, 'Prompt')).toHaveCount(0)
  await expect(page.getByRole('log')).toContainText('$ echo "1 failed"; exit 2')
  await expect(page.getByRole('log')).toContainText('1 failed')
  await tab(page, '{{no.testes.saida}}').click()
  await expect(page.getByRole('tabpanel')).toHaveText('1 failed\n')
})
