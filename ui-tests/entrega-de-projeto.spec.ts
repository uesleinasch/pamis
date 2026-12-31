import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { choose, setupPamis, until, type Json } from './app'
import { confirmed } from './mcp-extra'
import { askGraph, ecoGraph, seedAgent, seedTeam, seedWorkflow } from './seeds'

const pamis = setupPamis()
const BY_NAME = '{{task.nome}}'
const ACTIVE = ['fila', 'rodando', 'pausada', 'aguardando']

let agent = 0
let workflow = 0
let team = 0
let seq = 0

const api = <T = Json>(call: string): Promise<T> =>
  pamis.page.evaluate(`window.api.${call}`) as Promise<T>

async function newProject(label: string, fields: Json = {}): Promise<{ id: number; name: string }> {
  const name = `${label} ${++seq}`
  const created = await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name,
    fields
  })
  return { id: created.created.id as number, name }
}

async function newTask(project: string, name: string, extra: Json = {}): Promise<number> {
  const created = await pamis.mcp('create_task', { name, project, status: 'proximas', ...extra })
  const id = created.created ?? created.task?.id ?? created.id
  return (typeof id === 'object' ? id.id : id) as number
}

const start = (projectId: number, target: Json, extra: Json = {}): Promise<Json> =>
  api(
    `startProjectDelivery(${JSON.stringify({
      project_id: projectId,
      target,
      plan_first: false,
      budget_usd: null,
      confirmed_dirs: [],
      ...extra
    })})`
  )

const deliveryOf = (projectId: number): Promise<Json | null> =>
  api(`getProjectDelivery(${projectId})`)

const waitDelivery = (
  projectId: number,
  what: string,
  ok: (delivery: Json) => boolean
): Promise<Json> =>
  until(
    `a entrega do projeto ${projectId} ${what}`,
    async () => {
      const delivery = await deliveryOf(projectId)
      return delivery && ok(delivery) ? delivery : null
    },
    40_000
  )

const failing: string[] = []
async function failIpc(channel: string, message: string): Promise<void> {
  await pamis.failIpc(channel, message)
  failing.push(channel)
}
async function restoreIpc(channel: string): Promise<void> {
  await pamis.restoreIpc(channel)
  failing.splice(failing.indexOf(channel), 1)
}

const card = (): Locator => pamis.page.locator('#ct-project-delivery')
const dialog = (): Locator => pamis.page.getByRole('dialog', { name: 'Entregar projeto' })
const chip = (label: string): Locator => card().getByRole('status').filter({ hasText: label })
const toast = (text: string | RegExp): Locator => pamis.page.locator('.ant-message').getByText(text)

async function openProject(project: { id: number; name: string }): Promise<void> {
  await pamis.goto(`/project/${project.id}`)
  await expect(pamis.page.getByRole('textbox', { name: 'Nome do projeto' })).toHaveValue(
    project.name
  )
  await expect(card().getByRole('heading', { name: 'Entrega' })).toBeVisible()
}

async function openModal(): Promise<void> {
  await pamis.page
    .getByRole('main')
    .getByRole('button', { name: 'Entregar projeto', exact: true })
    .first()
    .click()
  await expect(dialog()).toBeVisible()
}

async function pickTarget(kind: 'Time' | 'Workflow', name: string): Promise<void> {
  if (kind === 'Workflow') await dialog().locator('.ant-segmented').getByText('Workflow').click()
  await choose(pamis.page, dialog().getByRole('combobox', { name: kind }), name)
}

async function entryTeam(name: string, prompt = BY_NAME): Promise<number> {
  const t = await seedTeam(pamis, agent, name)
  const wf = await seedWorkflow(pamis, `Entrada ${name}`, ecoGraph(agent, prompt), {
    team_id: t.team
  })
  await pamis.mcp('manage_teams', {
    entity: 'entry',
    action: 'set',
    team_id: t.team,
    entries: [{ workflow_id: wf, mode: 'isolado', enabled: true }]
  })
  return t.team
}

test.beforeAll(async () => {
  agent = await seedAgent(pamis, 'Agente da entrega')
  workflow = await seedWorkflow(pamis, 'Fluxo por nome', ecoGraph(agent, BY_NAME), {
    by_task: true
  })
  await seedWorkflow(pamis, 'Fluxo sem tarefa', ecoGraph(agent, 'oi'))
  team = await entryTeam('Squad Entrega')
})

test.afterEach(async () => {
  await pamis.setSize(1440, 900)
  // o aviso do antd não some enquanto o mouse está em cima dele, e o texto se repete entre os casos
  await pamis.page.mouse.move(700, 600)
  await expect(pamis.page.locator('.ant-message-notice')).toHaveCount(0)
  for (const channel of failing.splice(0)) await pamis.restoreIpc(channel)
  for (const d of await api<Json[]>('listProjectDeliveries({ open: true })'))
    await api(`stopProjectDelivery(${d.id})`).catch(() => undefined)
  const { runs } = await pamis.mcp('workflow_runs', { action: 'list' })
  for (const r of runs as Json[])
    if (ACTIVE.includes(r.status))
      await pamis.mcp('workflow_runs', { action: 'cancel', run_id: r.id }).catch(() => undefined)
})

test('UI-ENT-01 entregar a um workflow: resumo, listas, um clique só, Aguardando e Encerrar', async () => {
  const { page } = pamis
  const project = await newProject('Entrega Workflow')
  const a = await newTask(project.name, 'Tarefa A')
  const b = await newTask(project.name, 'Tarefa B')
  const presa = await newTask(project.name, 'Tarefa presa', { status: 'aguardando' })
  await newTask(project.name, 'Tarefa um dia', { status: 'someday' })

  await openProject(project)
  await expect(
    card().getByText(
      'Entregue o projeto a um time ou a um workflow. As tarefas rodam sozinhas, uma por vez.'
    )
  ).toBeVisible()
  await openModal()
  await expect(
    dialog().getByText(
      'As tarefas rodam uma por vez, na ordem do projeto. Você é avisado no fim, em falha e em pausa.'
    )
  ).toBeVisible()
  const primary = dialog().getByRole('button', { name: /^Entregar/ })
  await expect(primary).toBeDisabled()

  await dialog().locator('.ant-segmented').getByText('Workflow').click()
  await dialog().getByRole('combobox', { name: 'Workflow' }).click()
  const options = pamis.page.getByRole('listbox').locator('..')
  await expect(options.getByTitle('Fluxo por nome', { exact: true })).toBeVisible()
  await expect(options.getByTitle('Fluxo sem tarefa', { exact: true })).toHaveCount(0)
  await options.getByTitle('Fluxo por nome', { exact: true }).click()
  await expect(dialog().getByRole('status')).toHaveText(
    '2 tarefas entram · 1 espera ser liberada · 1 fica de fora'
  )
  await expect(dialog().getByText('Cada tarefa roda este workflow')).toBeVisible()
  const entram = dialog().getByRole('region', { name: 'Entram, nesta ordem' })
  await expect(entram.getByRole('listitem')).toHaveText([
    new RegExp(`^1#${a}Tarefa A$`),
    new RegExp(`^2#${b}Tarefa B$`)
  ])
  await expect(
    dialog().getByRole('region', { name: 'Esperam ser liberadas' }).getByRole('listitem')
  ).toHaveText([new RegExp(`#${presa}Tarefa presaem Aguardando$`)])
  await expect(
    dialog().getByRole('region', { name: 'Ficam de fora' }).getByRole('listitem')
  ).toHaveText([/Tarefa um diaem Someday$/])
  await expect(dialog().getByRole('checkbox', { name: 'Planejar antes' })).not.toBeChecked()
  await expect(dialog().getByText('Acesso total à máquina')).toHaveCount(0)

  await expect(primary).toHaveText('Entregar 2 tarefas')
  await primary.dblclick()
  await expect(toast('Projeto entregue ao workflow Fluxo por nome.')).toBeVisible()
  await expect(dialog()).toBeHidden()
  await expect(card()).toBeFocused()

  await waitDelivery(project.id, 'esperar a tarefa presa', (d) => d.status === 'aguardando')
  expect(await api<Json[]>(`listProjectDeliveries({ workflow_id: ${workflow} })`)).toHaveLength(1)
  await expect(chip('Aguardando')).toBeVisible()
  await expect(card().getByText('Esperando tarefas')).toBeVisible()
  await expect(card().getByText('Fluxo por nome')).toBeVisible()
  await expect(card().getByText('2 feitas')).toBeVisible()
  await expect(card().getByText('1 restante')).toBeVisible()
  await expect(card().getByText('US$ 0,02', { exact: true })).toBeVisible()
  await expect(card().getByText('sem teto', { exact: true })).toBeVisible()
  const rodaram = card().getByRole('region', { name: 'Tarefas que já rodaram' })
  await expect(rodaram.getByRole('listitem')).toHaveText([
    new RegExp(`^#${b} Tarefa BConcluída#\\d+$`),
    new RegExp(`^#${a} Tarefa AConcluída#\\d+$`)
  ])
  await expect(rodaram.getByRole('link', { name: /^Abrir execução #\d+$/ })).toHaveCount(2)
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Entregar projeto', exact: true })
  ).toBeDisabled()

  await card().getByRole('button', { name: 'Encerrar…' }).click()
  const confirm = page.getByRole('dialog', {
    name: `Encerrar a entrega do projeto ${project.name}?`
  })
  await expect(confirm).toContainText('1 tarefa restante fica no projeto, sem rodar.')
  await expect(confirm.getByRole('button', { name: 'Voltar' })).toBeFocused()
  await confirm.getByRole('button', { name: 'Encerrar entrega' }).click()
  await expect(toast('Entrega encerrada')).toBeVisible()
  await expect(chip('Encerrada')).toBeVisible()
  await expect(card().getByText('Encerrada em')).toBeVisible()
  await expect(card().getByRole('button', { name: 'Entregar projeto' })).toBeEnabled()
  await expect(card().getByRole('button', { name: 'Encerrar…' })).toHaveCount(0)
})

test('UI-ENT-02 entregar a um time pela lista: Ativa, Pausar e Continuar, origem na fila e na execução, exclusão recusada', async () => {
  const { page } = pamis
  const project = await newProject('Entrega Time')
  const lenta = await newTask(project.name, 'DORMIR 40')
  await newTask(project.name, 'Tarefa depois')
  const outro = await newProject('Entrega na espera')
  const espera = await newTask(outro.name, 'Tarefa que espera a vez')

  await pamis.goto('/projects', 'Projetos')
  await page.getByRole('button', { name: `Mais ações de ${project.name}` }).click()
  await page.getByRole('menuitem', { name: 'Entregar projeto…' }).click()
  await expect(dialog()).toContainText(project.name)
  await pickTarget('Time', 'Squad Entrega')
  await expect(dialog().getByRole('status')).toHaveText('2 tarefas entram')
  await expect(dialog().getByText('Entrada Squad Entrega')).toBeVisible()
  await dialog().getByRole('button', { name: 'Entregar 2 tarefas' }).click()
  await expect(toast('Projeto entregue ao time Squad Entrega.')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`#/project/${project.id}$`))
  await expect(card()).toBeFocused()

  const active = await waitDelivery(project.id, 'rodar a primeira tarefa', (d) =>
    (d.tasks as Json[]).some((t) => t.result === 'andando' && t.run_id !== null)
  )
  const runId = (active.tasks as Json[])[0].run_id as number
  await expect(chip('Ativa')).toBeVisible()
  await expect(card().getByText('Na vez')).toBeVisible()
  await expect(card().getByRole('link', { name: `#${lenta} DORMIR 40` })).toBeVisible()
  await expect(card().getByText('Rodando')).toBeVisible()
  await expect(card().getByRole('link', { name: `Abrir execução #${runId}` })).toBeVisible()
  await expect(card().getByText('Squad Entrega')).toBeVisible()
  const header = page.getByRole('main').getByRole('button', { name: 'Entregar projeto' }).first()
  await expect(header).toBeDisabled()
  await header.hover({ force: true })
  await expect(
    page.getByRole('tooltip', {
      name: 'Este projeto já tem uma entrega aberta. Encerre-a para entregar de novo.'
    })
  ).toBeVisible()

  await card().getByRole('button', { name: 'Pausar' }).click()
  await expect(toast('Entrega pausada. A tarefa em curso termina.')).toBeVisible()
  await expect(chip('Pausada')).toBeVisible()
  await expect(card().getByText('Pausada por você')).toBeVisible()
  await expect(
    card().getByText('A tarefa em curso termina. A próxima só começa quando você continuar.')
  ).toBeVisible()
  await expect(card().getByRole('button', { name: 'Pausar' })).toHaveCount(0)
  await card().getByRole('button', { name: 'Continuar' }).click()
  await expect(toast('A entrega continua')).toBeVisible()
  await expect(chip('Ativa')).toBeVisible()

  await start(outro.id, { kind: 'team', id: team })
  await pamis.goto(`/teams/${team}?tab=fila`, 'Time')
  const main = page.getByRole('main')
  await expect(main.getByText('Origem', { exact: true })).toBeVisible()
  await expect(main.getByRole('link', { name: `Projeto ${project.name}` })).toBeVisible()
  const waiting = main
    .locator('.ant-card')
    .filter({ hasText: 'Esperando a vez' })
    .filter({ hasText: `#${espera}` })
  await expect(waiting.getByRole('link', { name: `Projeto ${outro.name}` })).toBeVisible()
  const delivered = main.locator('.ant-card').filter({ hasText: 'Projetos entregues' })
  await expect(delivered.getByRole('listitem')).toHaveCount(2)
  const row = delivered.getByRole('listitem').filter({ hasText: project.name })
  await expect(row).toContainText(`Na vez: #${lenta} DORMIR 40`)
  await expect(row).toContainText('0 feitas · 1 restante · US$ 0,00')
  await expect(row).toContainText('Ativa')

  await main.getByRole('button', { name: 'Mais ações', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Excluir time…' }).click()
  const refusal = page.getByRole('dialog')
  await expect(refusal).toContainText('Não dá para excluir o time Squad Entrega')
  await expect(refusal).toContainText('2 entregas de projeto estão abertas (encerre no projeto)')
  await refusal.getByRole('button', { name: 'Entendi' }).click()

  await pamis.goto(`/workflows/runs/${runId}`)
  const origin = page.getByRole('main').getByRole('link', { name: `Projeto ${project.name}` })
  await expect(origin).toBeVisible()
  await origin.click()
  await expect(page).toHaveURL(new RegExp(`#/project/${project.id}$`))
  await expect(card()).toBeFocused()
})

test('UI-ENT-03 execução comum não mostra projeto; workflow com entrega aberta não é excluído', async () => {
  const { page } = pamis
  const comum = (await pamis.mcp('run_workflow', { workflow_id: workflow, input: 'oi' }))
    .run_id as number
  await pamis.goto(`/workflows/runs/${comum}`)
  await expect(page.getByRole('main').getByText(`Execução #${comum}`)).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: /^Projeto / })).toHaveCount(0)

  const project = await newProject('Entrega Excluir')
  await newTask(project.name, 'DORMIR 40')
  await start(project.id, { kind: 'workflow', id: workflow })
  await pamis.goto('/workflows', 'Workflows')
  await page.getByRole('button', { name: 'Mais ações de Fluxo por nome' }).click()
  await page.getByRole('menuitem', { name: 'Excluir…' }).click()
  const refusal = page.getByRole('dialog')
  await expect(refusal).toContainText('Não dá para excluir o workflow Fluxo por nome')
  await expect(refusal).toContainText('1 entrega de projeto está aberta (encerre no projeto).')
  await refusal.getByRole('button', { name: 'Entendi' }).click()
  expect(
    ((await pamis.mcp('list_workflows', {})).workflows as Json[]).some((w) => w.id === workflow)
  ).toBe(true)
})

test('UI-ENT-04 planejar antes: vem ligado sem tarefa, desligado não entrega, ligado roda o planejamento', async () => {
  const project = await newProject('Entrega Planejada')
  await openProject(project)
  await openModal()
  await pickTarget('Workflow', 'Fluxo por nome')
  await expect(dialog().getByRole('status')).toHaveText('0 tarefas entram')
  const plan = dialog().getByRole('checkbox', { name: 'Planejar antes' })
  await expect(plan).toBeChecked()
  await expect(
    dialog().getByText(
      `Primeiro roda a tarefa “Planejar o projeto ${project.name}”, que cria as tarefas que faltam. Elas entram nesta entrega.`
    )
  ).toBeVisible()
  const primary = dialog().getByRole('button', { name: 'Planejar e entregar' })
  await expect(primary).toBeEnabled()

  await plan.uncheck()
  await expect(dialog().getByText('Nenhuma tarefa pode entrar')).toBeVisible()
  await expect(
    dialog().getByText('Ligue Planejar antes ou crie tarefas em Próximas.')
  ).toBeVisible()
  await expect(dialog().getByRole('button', { name: 'Entregar projeto' })).toBeDisabled()

  await plan.check()
  await dialog().locator('.ct-pkg').press('Control+Enter')
  await expect(toast('Projeto entregue ao workflow Fluxo por nome.')).toBeVisible()
  const done = await waitDelivery(project.id, 'concluir', (d) => d.status === 'concluida')
  expect((done.tasks as Json[])[0].task_name).toBe(`Planejar o projeto ${project.name}`)
  await expect(chip('Concluída')).toBeVisible()
  await expect(
    card().getByText(
      'O status do projeto não mudou. Confira o resultado e conclua o projeto quando quiser.'
    )
  ).toBeVisible()
  await expect(card().getByText(`Planejar o projeto ${project.name}`)).toBeVisible()
  await expect(card().getByRole('button', { name: 'Entregar projeto' })).toBeEnabled()
})

test('UI-ENT-05 recusas e erros do modal: projeto não ativo, time sem entrada, erro ao carregar e erro ao entregar', async () => {
  const { page } = pamis
  const parado = await newProject('Entrega Someday', { status: 'someday' })
  await openProject(parado)
  const blocked = 'Só dá para entregar projeto ativo. Mude o status para Ativo.'
  await expect(card().getByText(blocked)).toBeVisible()
  await expect(card().getByRole('button', { name: 'Entregar projeto' })).toBeDisabled()
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Entregar projeto' }).first()
  ).toBeDisabled()
  await pamis.goto('/projects', 'Projetos')
  await page.getByRole('tab', { name: /^Someday/ }).click()
  await page.getByRole('button', { name: `Mais ações de ${parado.name}` }).click()
  await expect(page.getByRole('menuitem', { name: 'Entregar projeto…' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await page.keyboard.press('Escape')

  const semEntrada = await seedTeam(pamis, agent, 'Squad sem entrada')
  const project = await newProject('Entrega Recusada')
  await newTask(project.name, 'Tarefa única')
  await openProject(project)
  await openModal()
  await pickTarget('Time', 'Squad sem entrada')
  await expect(dialog().getByText('Este projeto não pode ser entregue agora')).toBeVisible()
  await expect(dialog().getByText(/Squad sem entrada.*workflow de entrada/)).toBeVisible()
  await expect(dialog().getByRole('checkbox', { name: 'Planejar antes' })).toHaveCount(0)
  await expect(dialog().getByRole('button', { name: 'Entregar projeto' })).toBeDisabled()
  expect(semEntrada.team).toBeGreaterThan(0)

  await failIpc('projectDelivery:preview', 'prévia fora do ar')
  await pickTarget('Workflow', 'Fluxo por nome')
  await expect(dialog().getByText('Não deu para carregar as tarefas do projeto')).toBeVisible()
  await expect(dialog().getByText('prévia fora do ar')).toBeVisible()
  await expect(dialog().getByText('Este projeto não pode ser entregue agora')).toHaveCount(0)
  await restoreIpc('projectDelivery:preview')
  await dialog().getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(dialog().getByRole('status')).toHaveText('1 tarefa entra')

  await dialog().getByRole('spinbutton', { name: 'Teto de gasto da entrega, em dólares' }).fill('3')
  await failIpc('projectDelivery:start', 'o motor recusou a entrega')
  await dialog().getByRole('button', { name: 'Entregar 1 tarefa' }).click()
  await expect(dialog().getByRole('alert')).toContainText('Não deu para entregar o projeto')
  await expect(dialog().getByRole('alert')).toContainText('o motor recusou a entrega')
  await expect(dialog().getByRole('combobox', { name: 'Workflow' })).toBeVisible()
  await expect(dialog().getByText('Fluxo por nome').first()).toBeVisible()
  await expect(
    dialog().getByRole('spinbutton', { name: 'Teto de gasto da entrega, em dólares' })
  ).toHaveValue('3,00')
  expect(await deliveryOf(project.id)).toBeNull()

  await restoreIpc('projectDelivery:start')
  await dialog().getByRole('button', { name: 'Entregar 1 tarefa' }).click()
  await expect(toast('Projeto entregue ao workflow Fluxo por nome.')).toBeVisible()
  expect((await deliveryOf(project.id))?.budget_usd).toBe(3)
})

test('UI-ENT-06 acesso total: pastas e Auto mode no aviso, a caixa libera a entrega e a pasta nova pausa até confirmar', async () => {
  const dirA = mkdtempSync(join(pamis.dir, 'pasta-a-'))
  const dirB = mkdtempSync(join(pamis.dir, 'pasta-b-'))
  const total = (
    await confirmed(pamis, 'write_workflow', {
      name: 'Fluxo com acesso total',
      graph: ecoGraph(agent, BY_NAME),
      permission_mode: 'total',
      by_task: true
    })
  ).workflow.id as number
  const project = await newProject('Entrega Total')
  await api(`updateProject(${project.id}, ${JSON.stringify({ working_dir: dirA })})`)
  await newTask(project.name, 'DORMIR 4')
  const outra = await newTask(project.name, 'Tarefa em outra pasta')

  await openProject(project)
  await openModal()
  await pickTarget('Workflow', 'Fluxo com acesso total')
  const warning = dialog().getByRole('alert').filter({ hasText: 'Acesso total à máquina' })
  await expect(warning).toContainText(
    'O agente pode alterar e apagar arquivos e rodar comandos, sem perguntar.'
  )
  await expect(warning).toContainText(
    'As perguntas Confirmar são respondidas Sim sozinhas; comando destrutivo fora da pasta e perguntas de texto ainda esperam você.'
  )
  await expect(warning.getByRole('listitem')).toHaveText([dirA])
  const primary = dialog().getByRole('button', { name: 'Entregar 2 tarefas' })
  await expect(primary).toBeDisabled()
  await warning.getByRole('checkbox', { name: 'Entendo e quero entregar com acesso total' }).check()
  await primary.click()
  await expect(toast('Projeto entregue ao workflow Fluxo com acesso total.')).toBeVisible()
  expect(total).toBeGreaterThan(0)

  await api(`terminalSetTaskWorkspace(${outra}, ${JSON.stringify({ working_dir: dirB })})`)
  await waitDelivery(project.id, 'pausar pela pasta', (d) => d.pause_kind === 'pasta')
  await expect(chip('Pausada')).toBeVisible()
  const paused = card().getByRole('alert').filter({ hasText: 'Entrega pausada' })
  await expect(paused).toContainText('A tarefa roda nesta pasta:')
  await expect(paused.getByRole('listitem')).toHaveText([dirB])
  const resume = card().getByRole('button', { name: 'Continuar' })
  await expect(resume).toBeDisabled()
  await expect(card().getByText('Para continuar, confirme o acesso total.')).toBeVisible()
  await paused.getByRole('checkbox', { name: 'Entendo e quero continuar com acesso total' }).check()
  await expect(card().getByText('Para continuar, confirme o acesso total.')).toHaveCount(0)
  await resume.click()
  await expect(toast('A entrega continua')).toBeVisible()
  const done = await waitDelivery(project.id, 'concluir', (d) => d.status === 'concluida')
  expect((done.tasks as Json[]).map((t) => t.result)).toEqual(['ok', 'ok'])
  await expect(chip('Concluída')).toBeVisible()
})

test('UI-ENT-07 falha: Tentar de novo repete, tarefa apagada só pode ser pulada, e o aviso aparece em tela estreita', async () => {
  const { page } = pamis
  const project = await newProject('Entrega com falha')
  const ruim = await newTask(project.name, 'FALHAR de propósito')
  const boa = await newTask(project.name, 'Tarefa que segue')
  await openProject(project)
  await start(project.id, { kind: 'workflow', id: workflow })

  const failed = await waitDelivery(project.id, 'pausar na falha', (d) => d.pause_kind === 'falha')
  const firstRun = (failed.tasks as Json[])[0].run_id as number
  await expect(chip('Pausada')).toBeVisible()
  const alert = card().getByRole('alert')
  await expect(alert).toContainText(`A tarefa #${ruim} falhou`)
  await expect(alert).toContainText(`A execução #${firstRun} falhou`)
  await expect(card().getByRole('button', { name: 'Continuar' })).toHaveCount(0)
  await expect(card().getByRole('button', { name: 'Pular' })).toBeVisible()

  await card().getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(toast(`#${ruim} vai rodar de novo`)).toBeVisible()
  const again = await waitDelivery(
    project.id,
    'falhar de novo',
    (d) => d.pause_kind === 'falha' && (d.tasks as Json[])[0].run_id !== firstRun
  )
  expect(again.tasks).toHaveLength(1)
  await expect(alert).toContainText(`A execução #${(again.tasks as Json[])[0].run_id} falhou`)
  await expect(
    card().getByRole('region', { name: 'Tarefas que já rodaram' }).getByRole('listitem')
  ).toHaveText([new RegExp(`^#${ruim} FALHAR de propósitoFalhou#\\d+$`)])

  await pamis.setSize(600, 900)
  const notice = page.getByRole('main').getByRole('alert').filter({ hasText: 'Entrega pausada' })
  await expect(notice).toBeVisible()
  await page.getByRole('tab', { name: /^Tarefas/ }).click()
  await expect(page.getByRole('tab', { name: /^Tarefas/ })).toHaveAttribute('aria-selected', 'true')
  await notice.getByRole('button', { name: 'Ver' }).click()
  await expect(page.getByRole('tab', { name: 'Resumo' })).toHaveAttribute('aria-selected', 'true')
  await expect(card()).toBeFocused()
  expect(
    await card().evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'o cartão não vaza em 600px'
  ).toBe(true)
  await pamis.setSize(1440, 900)

  await confirmed(pamis, 'delete_tasks', { ids: [ruim] })
  await waitDelivery(project.id, 'perder a tarefa', (d) => (d.tasks as Json[])[0].task_id === null)
  await expect(card().getByText('(excluída)')).toBeVisible()
  await card().getByRole('button', { name: 'Tentar de novo' }).click()
  const refused = card().getByRole('alert').filter({ hasText: 'Não deu para tentar de novo' })
  await expect(refused).toContainText('A tarefa não está mais no projeto: pule para seguir.')
  await expect(chip('Pausada')).toBeVisible()

  await card().getByRole('button', { name: 'Pular' }).click()
  await expect(toast('A tarefa pulada. Ela fica no projeto, como está.')).toBeVisible()
  const done = await waitDelivery(project.id, 'concluir', (d) => d.status === 'concluida')
  expect((done.tasks as Json[]).map((t) => t.result)).toEqual(['pulada', 'ok'])
  await expect(chip('Concluída')).toBeVisible()
  await expect(
    card().getByRole('region', { name: 'Tarefas que já rodaram' }).getByRole('listitem')
  ).toHaveText([
    new RegExp(`^#${boa} Tarefa que segueConcluída#\\d+$`),
    /^FALHAR de propósito \(excluída\)Pulada#\d+$/
  ])
})

test('UI-ENT-08 teto de gasto: Continuar só com teto maior que o gasto ou sem teto', async () => {
  const project = await newProject('Entrega no teto')
  await newTask(project.name, 'CUSTO 0.6')
  await newTask(project.name, 'Tarefa depois do teto')
  await openProject(project)
  await openModal()
  await pickTarget('Workflow', 'Fluxo por nome')
  const field = (scope: Locator): Locator =>
    scope.getByRole('spinbutton', { name: 'Teto de gasto da entrega, em dólares' })
  await expect(
    dialog().getByText('Ao chegar no teto, a entrega pausa antes da próxima tarefa.')
  ).toBeVisible()
  await field(dialog()).fill('0,5')
  await dialog().getByRole('button', { name: 'Entregar 2 tarefas' }).click()

  await waitDelivery(project.id, 'pausar no teto', (d) => d.pause_kind === 'teto')
  await expect(chip('Pausada')).toBeVisible()
  await expect(card().getByRole('alert')).toContainText('Entrega pausada')
  await expect(card().getByText(/^US\$ 0,60 de US\$ 0,50$/)).toBeVisible()
  const resume = card().getByRole('button', { name: 'Continuar' })
  const stuck =
    'Para continuar, informe um teto maior que US$ 0,60 ou deixe vazio para seguir sem teto.'
  await expect(field(card())).toHaveValue('0,50')
  await expect(resume).toBeDisabled()
  await expect(card().getByText(stuck)).toBeVisible()
  await expect(field(card())).not.toHaveAttribute('aria-invalid', 'true')

  await field(card()).fill('0,55')
  await field(card()).blur()
  await expect(field(card())).toHaveAttribute('aria-invalid', 'true')
  await expect(field(card())).toHaveAttribute('aria-describedby', 'ct-delivery-stuck')
  await expect(resume).toBeDisabled()

  await field(card()).fill('')
  await field(card()).blur()
  await expect(card().getByText(stuck)).toHaveCount(0)
  await expect(resume).toBeEnabled()

  await field(card()).fill('5')
  await field(card()).blur()
  await resume.click()
  await expect(toast('A entrega continua')).toBeVisible()
  const done = await waitDelivery(project.id, 'concluir', (d) => d.status === 'concluida')
  expect(done.budget_usd).toBe(5)
  await expect(card().getByText(/^US\$ 0,61 de US\$ 5,00$/)).toBeVisible()
})

test('UI-ENT-09 limite de 50 tarefas: Continuar fica desabilitado com o motivo; a lista longa abre e fecha', async () => {
  const project = await newProject('Entrega no limite')
  for (let i = 1; i <= 7; i++) await newTask(project.name, `Tarefa ${i}`)
  await newTask(project.name, 'Tarefa presa no limite', { status: 'aguardando' })
  const started = await start(project.id, { kind: 'workflow', id: workflow })
  await waitDelivery(project.id, 'rodar as sete', (d) => d.status === 'aguardando')
  pamis.sql(
    `UPDATE project_deliveries SET status = 'pausada', pause_kind = 'limite', reason = ? WHERE id = ?`,
    'A entrega rodou 50 tarefas, o limite de cada entrega.',
    started.id
  )

  await openProject(project)
  await expect(chip('Pausada')).toBeVisible()
  await expect(card().getByRole('alert')).toContainText(
    'A entrega rodou 50 tarefas, o limite de cada entrega.'
  )
  await expect(card().getByRole('button', { name: 'Continuar' })).toBeDisabled()
  await expect(
    card().getByText(
      'Limite de 50 tarefas atingido. Para seguir, encerre e entregue de novo: as já entregues não rodam outra vez.'
    )
  ).toBeVisible()
  await expect(card().getByRole('button', { name: 'Encerrar…' })).toBeEnabled()

  const rows = card().getByRole('region', { name: 'Tarefas que já rodaram' }).getByRole('listitem')
  await expect(rows).toHaveCount(5)
  const more = card().getByRole('button', { name: 'Mostrar todas (7)' })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(rows).toHaveCount(7)
  await card().getByRole('button', { name: 'Mostrar só as últimas' }).click()
  await expect(rows).toHaveCount(5)
})

test('UI-ENT-10 execução que espera resposta avisa no cartão e leva à execução', async () => {
  const { page } = pamis
  const pergunta = await seedWorkflow(pamis, 'Fluxo que pergunta', askGraph('Publicar agora?'), {
    by_task: true
  })
  const project = await newProject('Entrega que pergunta')
  await newTask(project.name, 'Tarefa com pergunta')
  await openProject(project)
  await start(project.id, { kind: 'workflow', id: pergunta })

  const asking = await until('a execução esperar a resposta', async () => {
    const delivery = await deliveryOf(project.id)
    const runId = (delivery?.tasks as Json[] | undefined)?.[0]?.run_id as number | null
    if (!runId) return null
    const [run] = await api<Json[]>(`listWorkflowRuns({ ids: [${runId}] })`)
    return run?.status === 'aguardando' ? run : null
  })
  await expect(chip('Ativa')).toBeVisible()
  const alert = card().getByRole('alert')
  await expect(alert).toContainText(`A execução #${asking.id} espera sua resposta`)
  await expect(card().getByText('Aguardando você')).toBeVisible()

  await pamis.setSize(600, 900)
  await expect(
    page.getByRole('main').getByRole('alert').filter({ hasText: 'A entrega espera você' })
  ).toBeVisible()
  await pamis.setSize(1440, 900)

  await alert.getByRole('link', { name: 'Responder' }).click()
  await expect(page).toHaveURL(new RegExp(`#/workflows/runs/${asking.id}$`))
  await expect(
    page.getByRole('main').getByRole('link', { name: `Projeto ${project.name}` })
  ).toBeVisible()
})

test('UI-ENT-11 erro ao carregar a entrega fica no cartão, com Tentar de novo, e o resto da tela segue', async () => {
  const { page } = pamis
  const project = await newProject('Entrega com erro')
  await newTask(project.name, 'Tarefa visível')
  await failIpc('projectDelivery:get', 'banco ocupado')
  await openProject(project)
  await expect(card().getByText('Não deu para carregar a entrega')).toBeVisible()
  await expect(card().getByText('banco ocupado')).toBeVisible()
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Tarefa visível' }).first()
  ).toBeVisible()
  await expect(page.getByRole('main').getByText('Próxima ação').first()).toBeVisible()

  await restoreIpc('projectDelivery:get')
  await card().getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(
    card().getByText(
      'Entregue o projeto a um time ou a um workflow. As tarefas rodam sozinhas, uma por vez.'
    )
  ).toBeVisible()
  await expect(card().getByRole('button', { name: 'Entregar projeto' })).toBeEnabled()
})

test('UI-ENT-12 prévia lenta do destino anterior não sobrescreve a do novo; nome longo não vaza do modal', async () => {
  const long =
    'Projeto com um nome comprido de propósito para conferir que o título corta com reticências e não empurra o modal'
  const project = await newProject(long)
  await newTask(
    project.name,
    'Tarefa com um nome igualmente comprido, para a linha da lista cortar com reticências em vez de vazar do cartão'
  )
  await openProject(project)
  await openModal()

  await pamis.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as Record<string, unknown>)._invokeHandlers as Map<
      string,
      (event: unknown, projectId: unknown, target: { kind: string }) => unknown
    >
    const original = handlers.get('projectDelivery:preview')
    if (!original) throw new Error('canal projectDelivery:preview sem handler')
    ;(globalThis as Record<string, unknown>).__previewOriginal = original
    handlers.set('projectDelivery:preview', async (event, projectId, target) => {
      if (target.kind === 'team') await new Promise((done) => setTimeout(done, 1500))
      return original(event, projectId, target)
    })
  })
  await pickTarget('Time', 'Squad Entrega')
  await expect(
    dialog().getByRole('status', { name: 'Carregando as tarefas do projeto' })
  ).toBeVisible()
  await pickTarget('Workflow', 'Fluxo por nome')
  const flows = dialog().locator('section').filter({ hasText: 'Cada tarefa roda este workflow' })
  await expect(flows.getByRole('listitem')).toHaveText(['Fluxo por nome'])
  await pamis.page.waitForTimeout(2000)
  await expect(flows.getByRole('listitem')).toHaveText(['Fluxo por nome'])
  await expect(dialog().getByText('Entrada Squad Entrega')).toHaveCount(0)

  for (const width of [1440, 400]) {
    await pamis.setSize(width, 900)
    await expect
      .poll(() =>
        dialog()
          .locator('.ct-pkg')
          .evaluate((el) => el.scrollWidth - el.clientWidth)
      )
      .toBeLessThanOrEqual(1)
    expect(
      await dialog().evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1),
      `o modal cabe em ${width}px`
    ).toBe(true)
  }
  await dialog().getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog()).toBeHidden()
  await pamis.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as Record<string, unknown>)._invokeHandlers as Map<
      string,
      unknown
    >
    handlers.set(
      'projectDelivery:preview',
      (globalThis as Record<string, unknown>).__previewOriginal
    )
  })
})

test('UI-ENT-13 Tentar de novo com pasta nova: mostra a falha e as pastas, e só repete com o acesso total confirmado', async () => {
  const dirA = mkdtempSync(join(pamis.dir, 'falha-a-'))
  const dirB = mkdtempSync(join(pamis.dir, 'falha-b-'))
  const total = (
    await confirmed(pamis, 'write_workflow', {
      name: 'Fluxo total que falha',
      graph: ecoGraph(agent, BY_NAME),
      permission_mode: 'total',
      by_task: true
    })
  ).workflow.id as number
  const project = await newProject('Entrega com pasta nova')
  await api(`updateProject(${project.id}, ${JSON.stringify({ working_dir: dirA })})`)
  const ruim = await newTask(project.name, 'FALHAR na pasta')
  await openProject(project)
  await start(project.id, { kind: 'workflow', id: total }, { confirmed_dirs: [dirA] })
  await waitDelivery(project.id, 'pausar na falha', (d) => d.pause_kind === 'falha')
  const alert = card()
    .getByRole('alert')
    .filter({ hasText: `A tarefa #${ruim} falhou` })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('checkbox')).toHaveCount(0)

  await api(`terminalSetTaskWorkspace(${ruim}, ${JSON.stringify({ working_dir: dirB })})`)
  const retry = card().getByRole('button', { name: 'Tentar de novo' })
  await retry.click()
  await expect(alert.getByRole('listitem')).toHaveText([dirB])
  await expect(alert).toContainText('A tarefa roda nesta pasta:')
  await expect(toast(/vai rodar de novo/)).toHaveCount(0)
  await expect(card().getByText('Não deu para tentar de novo')).toHaveCount(0)
  await expect(chip('Pausada')).toBeVisible()
  await expect(retry).toBeDisabled()
  await expect(card().getByText('Para tentar de novo, confirme o acesso total.')).toBeVisible()
  await expect(card().getByRole('button', { name: 'Pular' })).toBeEnabled()
  await expect(card().getByRole('button', { name: 'Encerrar…' })).toBeEnabled()
  const paused = await deliveryOf(project.id)
  expect(paused).toMatchObject({ pause_kind: 'falha', pending_dirs: [dirB] })
  const firstRun = (paused?.tasks as Json[])[0].run_id

  await alert.getByRole('checkbox', { name: 'Entendo e quero continuar com acesso total' }).check()
  await retry.click()
  await expect(toast(`#${ruim} vai rodar de novo`)).toBeVisible()
  await waitDelivery(
    project.id,
    'rodar de novo',
    (d) => (d.tasks as Json[])[0].run_id !== firstRun && (d.pending_dirs as Json[]).length === 0
  )
})

test('UI-ENT-14 lista de projetos: falha ao carregar as entregas aparece no aviso, com Tentar de novo', async () => {
  const { page } = pamis
  await failIpc('projectDelivery:list', 'entregas fora do ar')
  await pamis.goto('/projects')
  const notice = page.getByRole('main').getByRole('alert').filter({
    hasText: 'Não deu para carregar as entregas de projeto'
  })
  await expect(notice).toContainText('entregas fora do ar')
  await restoreIpc('projectDelivery:list')
  await notice.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(notice).toHaveCount(0)
})
