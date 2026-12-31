import { afterEach, describe, expect, it } from 'vitest'
import { api as workflowApi, linear, tempDir } from './fixtures'
import { until, type Json } from './harness'
import { inspectedApp } from './inspector'

const app = inspectedApp()
const { mcp, fail, api, calls, getRun, query, waitRun } = app
const wf = workflowApi(mcp, fail)
const RESTART_WAIT = 40_000

let seq = 0
const BY_NAME = linear('{{task.nome}}')

type Target = { kind: 'team' | 'workflow'; id: number }

async function newProject(fields: Json = {}): Promise<{ id: number; name: string }> {
  const name = `Projeto de entrega ${++seq}`
  await mcp('manage_structure', { entity: 'project', action: 'create', name })
  const [{ id }] = query('SELECT id FROM projects WHERE name = ?', [name])
  if (Object.keys(fields).length) await api(`updateProject(${id}, ${JSON.stringify(fields)})`)
  return { id, name }
}

const newTask = async (project: string, name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, project, status: 'proximas', ...extra })).created

const input = (projectId: number, target: Target, extra: Json = {}): string =>
  JSON.stringify({
    project_id: projectId,
    target,
    plan_first: false,
    budget_usd: null,
    confirmed_dirs: [],
    ...extra
  })
const start = (projectId: number, target: Target, extra: Json = {}): Promise<Json> =>
  api(`startProjectDelivery(${input(projectId, target, extra)})`)
/** A mensagem da exceção que a tela receberia. */
const refused = (call: string): Promise<string> =>
  api<string>(`${call}.then(() => 'não recusou', (e) => e.message)`)
const deliveryOf = (projectId: number): Promise<Json> => api(`getProjectDelivery(${projectId})`)
const waitDelivery = (projectId: number, what: string, ok: (d: Json) => boolean): Promise<Json> =>
  until(
    `a entrega do projeto ${projectId} ${what}`,
    async () => {
      const delivery = await deliveryOf(projectId)
      if (ok(delivery)) return delivery
      throw new Error(`Última leitura: ${JSON.stringify(delivery)}`)
    },
    RESTART_WAIT
  )
const waitStatus = (projectId: number, status: string): Promise<Json> =>
  waitDelivery(projectId, `ficar ${status}`, (d) => d.status === status)
const resume = (id: number, action: string, options?: Json): Promise<Json> =>
  api(`resumeProjectDelivery(${id}, "${action}"${options ? `, ${JSON.stringify(options)}` : ''})`)
const results = (delivery: Json): [number | null, string][] =>
  (delivery.tasks as Json[]).map((t) => [t.task_id, t.result])
const runsOf = (deliveryId: number): Json[] =>
  query(
    `SELECT id, task_id, status, created_at, ended_at FROM workflow_runs
     WHERE delivery_id = ? ORDER BY id`,
    [deliveryId]
  )
const systemPrompt = (runId: number): string => {
  const { args } = calls().find((c) => c.run === runId) as Json
  const at = args.indexOf('--append-system-prompt')
  return at < 0 ? '' : args[at + 1]
}
/** A tarefa cujo passo a conclui pelo MCP, com a chamada que o contexto do projeto manda fazer. */
async function selfFinishing(project: string): Promise<number> {
  const id = await newTask(project, 'Conclui a si mesma')
  const call = { action: 'finish', task_id: id, summary: 'Entregue por completo.' }
  await mcp('update_task', { id, name: `CHAMAR work_session ${JSON.stringify(call)}` })
  return id
}
async function teamWithEntry(): Promise<number> {
  const team = await wf.team(`Time de entrega ${++seq}`)
  const entry = await wf.write(`Entrada ${seq}`, BY_NAME, { team_id: team })
  await mcp('manage_teams', {
    entity: 'entry',
    action: 'set',
    team_id: team,
    entries: [{ workflow_id: entry, mode: 'isolado' }]
  })
  return team
}
const dependsOn = (task_id: number, depends_on_id: number): Promise<Json> =>
  mcp('task_dependencies', { action: 'add', task_id, depends_on_id })
const SWEEP_WAIT = 90_000
const stopOpen = async (): Promise<void> => {
  for (const d of await api<Json[]>('listProjectDeliveries({ open: true })')) {
    await api(`stopProjectDelivery(${d.id})`)
  }
}

afterEach(async () => {
  await stopOpen()
  await wf.cancelAll()
})

describe('Entrega de projeto', () => {
  it('E2E-ENT-01 time: A, B e C na ordem da sequência, uma por vez, com o contexto do projeto', async () => {
    const project = await newProject()
    const team = await wf.team(`Time de entrega ${++seq}`)
    const entries: number[] = []
    for (const n of [1, 2]) {
      entries.push(await wf.write(`Entrada ${n} ${seq}`, BY_NAME, { team_id: team }))
    }
    await mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: team,
      entries: entries.map((workflow_id) => ({ workflow_id, mode: 'isolado' }))
    })
    const c = await newTask(project.name, 'Tarefa C')
    const a = await newTask(project.name, 'Tarefa A')
    const b = await newTask(project.name, 'Tarefa B')
    await mcp('task_sequence', { action: 'set', project: project.name, task_ids: [a, b] })
    const target: Target = { kind: 'team', id: team }

    const preview = await api(`previewProjectDelivery(${project.id}, ${JSON.stringify(target)})`)
    expect(preview.refusal).toBeNull()
    expect(preview.tasks.map((t: Json) => t.id)).toEqual([a, b, c])
    expect(preview.workflows.map((w: Json) => w.id)).toEqual(entries)

    const started = await start(project.id, target)
    expect(started).toMatchObject({ status: 'ativa', project_name: project.name })
    expect(started.target).toMatchObject({ kind: 'team', id: team })
    expect(await refused(`startProjectDelivery(${input(project.id, target)})`)).toContain(
      'Este projeto já tem uma entrega aberta. Encerre-a para entregar de novo.'
    )

    const queue = await api<Json[]>(`teamQueue(${team})`)
    expect(queue.length).toBeGreaterThan(0)
    for (const item of queue) {
      expect(item.delivery_project).toEqual({ id: project.id, name: project.name })
    }

    const done = await waitStatus(project.id, 'concluida')
    expect(results(done)).toEqual([
      [a, 'ok'],
      [b, 'ok'],
      [c, 'ok']
    ])
    expect(done.remaining).toBe(0)
    expect(done.cost_usd).toBeCloseTo(0.06)
    const runs = runsOf(done.id)
    expect(runs.map((r) => r.task_id)).toEqual([a, a, b, b, c, c])
    expect(runs.every((r) => r.status === 'ok')).toBe(true)
    for (const [first, next] of [
      [0, 2],
      [2, 4]
    ]) {
      const ended = [runs[first].ended_at, runs[first + 1].ended_at].sort().at(-1)
      expect(runs[next].created_at >= ended).toBe(true)
    }
    expect(await getRun(runs[0].id)).toMatchObject({
      delivery_id: done.id,
      delivery_project: { id: project.id, name: project.name }
    })

    const prompt = systemPrompt(runs[2].id)
    expect(prompt).toContain(`Projeto: ${project.name} (#${project.id})`)
    expect(prompt).toContain(`Tarefa da vez: #${b} Tarefa B`)
    expect(prompt).toContain(`- #${c} [proximas] Tarefa C`)
    expect(prompt.length).toBeLessThanOrEqual(6000)
    const team_list = await api<Json[]>(`listProjectDeliveries({ team_id: ${team} })`)
    expect(team_list.map((d) => d.id)).toEqual([done.id])
    const feed = (await mcp('feed', { action: 'list', search: project.name })).items as Json[]
    expect(feed.map((i) => i.title)).toContain(`Entrega do projeto ${project.name} concluída`)
  })

  it('E2E-ENT-02 workflow avulso: a tarefa criada no meio roda na mesma entrega; fora dela nada muda', async () => {
    const project = await newProject()
    const w = await wf.write(`Avulso ${++seq}`, BY_NAME)
    const criadora = await newTask(
      project.name,
      `CHAMAR create_task ${JSON.stringify({ name: 'Criada no meio', project: project.id })}`
    )

    const started = await start(project.id, { kind: 'workflow', id: w })
    const done = await waitStatus(project.id, 'concluida')
    expect(done.id).toBe(started.id)
    expect(done.tasks.map((t: Json) => [t.task_name, t.result])).toEqual([
      [expect.stringContaining('CHAMAR create_task'), 'ok'],
      ['Criada no meio', 'ok']
    ])
    const [first, second] = runsOf(done.id)
    expect(first.task_id).toBe(criadora)
    expect(systemPrompt(second.id)).toContain(`Tarefa da vez: #${second.task_id} Criada no meio`)
    expect((await getRun(first.id)).auto_mode).toBe(false)

    const sozinha = await newTask(project.name, 'Tarefa sozinha')
    const solo = await waitRun(await wf.run(w, undefined, { task_id: sozinha }), 'ok')
    expect(solo.delivery_id).toBeNull()
    expect(solo.delivery_project).toBeNull()
    expect(systemPrompt(solo.id)).not.toContain('projeto-pamis')
  })

  it('E2E-ENT-03 planejar antes cria a tarefa de planejamento, roda primeiro e segue; o teto pausa', async () => {
    const project = await newProject()
    const create = `CHAMAR create_task ${JSON.stringify({ name: 'Feita pelo plano', project: project.name, status: 'proximas' })}`
    const w = await wf.write(`Planeja ${++seq}`, linear(create))
    const target: Target = { kind: 'workflow', id: w }

    expect(await refused(`startProjectDelivery(${input(project.id, target)})`)).toContain(
      'Nenhuma tarefa pode entrar. Ligue Planejar antes ou crie tarefas em Próximas.'
    )
    await start(project.id, target, { plan_first: true, budget_usd: 0.02 })

    const paused = await waitStatus(project.id, 'pausada')
    expect(paused.pause_kind).toBe('teto')
    expect(paused.reason).toBe('O gasto chegou a US$ 0.02, no teto de US$ 0.02.')
    expect(paused.tasks.map((t: Json) => [t.task_name, t.result])).toEqual([
      [`Planejar o projeto ${project.name}`, 'ok'],
      ['Feita pelo plano', 'ok']
    ])
    expect(paused.remaining).toBe(1)
    const plan = await mcp('get_task', { id: paused.tasks[0].task_id })
    expect(plan.task.project_id).toBe(project.id)
    expect(JSON.stringify(plan)).toContain('Esta tarefa só planeja o projeto')

    expect(await refused(`resumeProjectDelivery(${paused.id}, "continuar")`)).toContain(
      'Para continuar, informe um teto maior que US$ 0.02 ou deixe sem teto.'
    )
    const resumed = await resume(paused.id, 'continuar', { budget_usd: 0.03 })
    expect(resumed).toMatchObject({ status: 'ativa', budget_usd: 0.03 })
    const again = await waitDelivery(
      project.id,
      'pausar de novo no teto',
      (d) => d.tasks.length === 3 && d.status === 'pausada'
    )
    expect(again.pause_kind).toBe('teto')
  })

  it('E2E-ENT-04 falha pausa e avisa; Tentar de novo repete a mesma linha e Pular segue', async () => {
    const project = await newProject()
    const w = await wf.write(`Falha ${++seq}`, BY_NAME)
    const ruim = await newTask(project.name, 'FALHAR de propósito')
    const boa = await newTask(project.name, 'Tarefa boa')

    await start(project.id, { kind: 'workflow', id: w })
    const paused = await waitStatus(project.id, 'pausada')
    expect(paused.pause_kind).toBe('falha')
    expect(paused.reason).toContain('falhou')
    expect(results(paused)).toEqual([[ruim, 'falhou']])
    expect(paused.remaining).toBe(1)
    const feed = (await mcp('feed', { action: 'list', search: project.name })).items as Json[]
    expect(feed[0]).toMatchObject({
      title: `Entrega do projeto ${project.name} pausada`,
      tone: 'erro',
      task_id: ruim
    })
    expect(await refused(`resumeProjectDelivery(${paused.id}, "continuar")`)).toContain(
      'A tarefa falhou: escolha tentar de novo ou pular.'
    )

    const firstRun = paused.tasks[0].run_id
    expect((await resume(paused.id, 'repetir')).status).toBe('ativa')
    const again = await waitStatus(project.id, 'pausada')
    expect(results(again)).toEqual([[ruim, 'falhou']])
    expect(again.tasks[0].run_id).toBeGreaterThan(firstRun)
    expect(runsOf(paused.id).map((r) => r.task_id)).toEqual([ruim, ruim])
    expect(again.cost_usd).toBeCloseTo(0.02)

    await resume(paused.id, 'pular')
    const done = await waitStatus(project.id, 'concluida')
    expect(results(done)).toEqual([
      [ruim, 'pulada'],
      [boa, 'ok']
    ])
    expect(runsOf(done.id).map((r) => r.task_id)).toEqual([ruim, ruim, boa])
  })

  it('E2E-ENT-05 acesso total: confirma as pastas, nasce com auto mode e a pasta nova pausa antes de rodar', async () => {
    const dirA = tempDir()
    const dirB = tempDir()
    const project = await newProject({ working_dir: dirA })
    const w = await wf.write(`Total ${++seq}`, BY_NAME, { permission_mode: 'total' })
    const lenta = await newTask(project.name, 'DORMIR 5')
    const outra = await newTask(project.name, 'Tarefa em outra pasta')
    const target: Target = { kind: 'workflow', id: w }

    const preview = await api(`previewProjectDelivery(${project.id}, ${JSON.stringify(target)})`)
    expect(preview.full_access_dirs).toEqual([dirA])
    expect(await refused(`startProjectDelivery(${input(project.id, target)})`)).toContain(
      `Confirme o acesso total antes de entregar: ${dirA}.`
    )
    expect(await deliveryOf(project.id)).toBeNull()

    const started = await start(project.id, target, { confirmed_dirs: [`${dirA}/`] })
    const [{ id: firstRun }] = runsOf(started.id)
    const first = await until('a execução da primeira tarefa', async () =>
      calls().find((c) => c.run === firstRun)
    )
    expect(first.cwd).toBe(dirA)
    expect(first.args).toContain('--dangerously-skip-permissions')
    expect((await getRun(first.run)).auto_mode).toBe(true)
    await api(`terminalSetTaskWorkspace(${outra}, ${JSON.stringify({ working_dir: dirB })})`)

    const paused = await waitStatus(project.id, 'pausada')
    expect(paused).toMatchObject({ pause_kind: 'pasta', pending_dirs: [dirB] })
    expect(results(paused)).toEqual([[lenta, 'ok']])
    expect(runsOf(paused.id)).toHaveLength(1)
    expect(await refused(`resumeProjectDelivery(${paused.id}, "continuar")`)).toContain(
      `Para continuar, confirme o acesso total em: ${dirB}.`
    )

    const resumed = await resume(paused.id, 'continuar', { confirmed_dirs: [dirB] })
    expect(resumed).toMatchObject({ status: 'ativa', pending_dirs: [], pause_kind: null })
    const done = await waitStatus(project.id, 'concluida')
    expect(results(done)).toEqual([
      [lenta, 'ok'],
      [outra, 'ok']
    ])
    const second = calls().find((c) => c.run === runsOf(done.id)[1].id) as Json
    expect(second.cwd).toBe(dirB)
    expect((await getRun(second.run)).auto_mode).toBe(true)
  })

  it('E2E-ENT-06 exclusões: time e workflow com entrega aberta são recusados; apagar o projeto encerra', async () => {
    const project = await newProject()
    const team = await wf.team(`Time preso ${++seq}`)
    const entry = await wf.write(`Entrada presa ${seq}`, BY_NAME, { team_id: team })
    const entry2 = await wf.write(`Segunda entrada presa ${seq}`, BY_NAME, { team_id: team })
    const target: Target = { kind: 'team', id: team }
    expect(
      await refused(`startProjectDelivery(${input(project.id, target, { plan_first: true })})`)
    ).toContain('O time não tem workflow de entrada ligado.')
    await mcp('manage_teams', {
      entity: 'entry',
      action: 'set',
      team_id: team,
      entries: [entry, entry2].map((workflow_id) => ({ workflow_id, mode: 'isolado' }))
    })
    await api(`updateProject(${project.id}, { status: "someday" })`)
    expect(
      await refused(`startProjectDelivery(${input(project.id, target, { plan_first: true })})`)
    ).toContain('Só dá para entregar projeto ativo. Mude o status para Ativo.')
    await api(`updateProject(${project.id}, { status: "active" })`)
    await newTask(project.name, 'DORMIR 60')
    const fila = await newTask(project.name, 'Fica para depois')

    const started = await start(project.id, target)
    await until('a primeira tarefa rodando', async () =>
      runsOf(started.id).some((r) => r.status === 'rodando')
    )
    expect(await refused(`deleteTeam(${team})`)).toContain(
      'Não dá para excluir: 1 entrega de projeto está aberta (encerre no projeto).'
    )

    const solo = await newProject()
    const w = await wf.write(`Preso ${++seq}`, BY_NAME)
    await newTask(solo.name, 'DORMIR 60')
    const second = await start(solo.id, { kind: 'workflow', id: w })
    expect(await refused(`deleteWorkflow(${w})`)).toContain(
      'Não dá para excluir: 1 entrega de projeto está aberta (encerre no projeto).'
    )

    await api(`deleteProject(${project.id})`)
    expect(query('SELECT id FROM project_deliveries WHERE id = ?', [started.id])).toEqual([])
    expect(
      query('SELECT status, error FROM workflow_runs WHERE delivery_id = ? ORDER BY id', [
        started.id
      ])
    ).toEqual([
      { status: 'rodando', error: null },
      { status: 'cancelada', error: 'O projeto foi apagado.' }
    ])
    await wf.cancelAll()
    expect(query('SELECT id FROM workflow_runs WHERE task_id = ?', [fila])).toEqual([])
    expect((await mcp('get_task', { id: fila })).task.status).toBe('proximas')

    const paused = await waitStatus(solo.id, 'pausada')
    expect(paused.id).toBe(second.id)
    expect(paused.pause_kind).toBe('falha')
    expect(paused.tasks[0].result).toBe('cancelada')
    const stopped = await api(`stopProjectDelivery(${second.id})`)
    expect(stopped.status).toBe('encerrada')
    await api(`deleteWorkflow(${w})`)
  })

  it('E2E-ENT-08 o passo conclui a tarefa pelo MCP e a que depende dela roda na mesma entrega', async () => {
    const project = await newProject()
    const team = await teamWithEntry()
    const a = await selfFinishing(project.name)
    const b = await newTask(project.name, 'Depende da primeira')
    await dependsOn(b, a)

    await start(project.id, { kind: 'team', id: team })

    const done = await waitStatus(project.id, 'concluida')
    expect(results(done)).toEqual([
      [a, 'ok'],
      [b, 'ok']
    ])
    const [first] = runsOf(done.id)
    expect((await getRun(first.id)).output).toContain('TOOL')
    expect(systemPrompt(first.id)).toContain(
      `work_session com action=finish, task_id ${a} e summary`
    )
    expect((await mcp('get_task', { id: a })).task.status).toBe('finalizada')
  })

  it(
    'E2E-ENT-09 tarefa que não foi concluída deixa a entrega aguardando; concluída depois, a entrega retoma',
    async () => {
      const project = await newProject()
      const team = await teamWithEntry()
      const a = await newTask(project.name, 'Fica aberta')
      const b = await newTask(project.name, 'Espera a primeira')
      await dependsOn(b, a)

      await start(project.id, { kind: 'team', id: team })

      const waiting = await waitStatus(project.id, 'aguardando')
      expect(results(waiting)).toEqual([[a, 'ok']])
      expect(waiting.reason).toBe(
        `1 tarefa espera ser liberada: #${b} Espera a primeira (bloqueada).`
      )
      expect((await mcp('get_task', { id: a })).task.status).toBe('proximas')

      await mcp('work_session', { action: 'finish', task_id: a, summary: 'Conferida.' })

      const done = await until(
        'a entrega retomar na varredura',
        async () => {
          const delivery = await deliveryOf(project.id)
          if (delivery.status !== 'concluida') throw new Error(JSON.stringify(delivery))
          return delivery
        },
        SWEEP_WAIT
      )
      expect(results(done)).toEqual([
        [a, 'ok'],
        [b, 'ok']
      ])
    },
    SWEEP_WAIT + 30_000
  )

  it(
    'E2E-ENT-07 reabrir o app: a execução interrompida deixa a entrega pausada e a que estava na fila segue',
    async () => {
      const parada = await newProject()
      const w = await wf.write(`Reabre ${++seq}`, BY_NAME)
      const lenta = await newTask(parada.name, 'DORMIR 60')
      const depois = await newTask(parada.name, 'Depois da reabertura')
      const first = await start(parada.id, { kind: 'workflow', id: w })
      await until('a tarefa lenta rodando', async () =>
        runsOf(first.id).some((r) => r.status === 'rodando')
      )

      const naFila = await newProject()
      const esperando = await newTask(naFila.name, 'Esperava a vez')
      const second = await start(naFila.id, { kind: 'workflow', id: w })
      expect(runsOf(second.id).map((r) => r.status)).toEqual(['fila'])

      await app.restart('SIGKILL')

      const paused = await waitStatus(parada.id, 'pausada')
      expect(paused).toMatchObject({ id: first.id, pause_kind: 'falha' })
      expect(results(paused)).toEqual([[lenta, 'falhou']])
      expect(paused.reason).toContain('O app fechou com a execução em andamento.')

      const done = await waitStatus(naFila.id, 'concluida')
      expect(results(done)).toEqual([[esperando, 'ok']])

      await resume(first.id, 'pular')
      const finished = await waitStatus(parada.id, 'concluida')
      expect(results(finished)).toEqual([
        [lenta, 'pulada'],
        [depois, 'ok']
      ])
    },
    RESTART_WAIT * 3
  )
})
