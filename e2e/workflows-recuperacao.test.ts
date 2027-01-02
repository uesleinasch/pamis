import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, asking, linear, loop, ofMember, tempDir } from './fixtures'
import { e2eApp, isAlive, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { dir, mcp, fail, calls, getRun, waitRun, question, answer, stop, start, restart, sql } = app
const wf = api(mcp, fail)
const userData = join(dir, 'user-data')
const RESTART_WAIT = 40_000

let teamId = 0
let agentId = 0

const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)
const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => callsOf(runId)[0])
const runsOf = async (workflowId: number): Promise<Json[]> =>
  (await mcp('workflow_runs', { action: 'list', workflow_id: workflowId, limit: 100 })).runs

beforeAll(async () => {
  agentId = await wf.agent('Agente recuperação')
  teamId = await wf.team('Time recuperação')
})

afterEach(() => wf.cancelAll())

describe('reinício do app', () => {
  it('pausada vira falhou (SIGKILL) ou cancelada (SIGTERM); a fila sobrevive e anda sozinha', async () => {
    const w = await wf.write('Laço reinício', loop(1))
    const p = await wf.run(w)
    await waitRun(p, 'pausada')
    const q = await wf.run(w)
    expect((await getRun(q)).status).toBe('fila')

    await restart('SIGKILL')

    expect((await waitRun(p, 'falhou')).error).toBe('O app fechou com a execução em andamento.')
    expect((await mcp('feed', { action: 'list', state: 'aguardando', run_id: p })).items).toEqual(
      []
    )
    await waitRun(q, 'pausada', undefined, RESTART_WAIT)

    const r = await wf.run(w)
    await restart()

    await waitRun(q, 'cancelada')
    await waitRun(r, 'pausada', undefined, RESTART_WAIT)
    const refused = await fail('workflow_runs', { action: 'resume', run_id: p, resume: 'sair' })
    expect(refused.message).toBe('A execução não está pausada.')
  })

  it('sair do app cancela o que roda, mata o processo e a fila entra na abertura', async () => {
    const w = await wf.write('Dormir saída', linear('DORMIR'))
    const r1 = await wf.run(w)
    const r2 = await wf.run(w)
    const { pid } = await callOf(r1)

    await stop()
    expect(isAlive(pid)).toBe(false)
    await start()

    await waitRun(r1, 'cancelada')
    await waitRun(r2, 'rodando', undefined, RESTART_WAIT)
    await callOf(r2)
  })

  it('[WF-12] depois de um crash, a pasta da run não guarda o token nem o plugin do passo', async () => {
    const w = await wf.write('Crash arquivos', linear('DORMIR'))
    const id = await wf.run(w)
    await callOf(id)
    expect(app.runFiles(id).some((f) => f.endsWith('.mcp.json'))).toBe(true)

    await restart('SIGKILL')
    await waitRun(id, 'falhou')

    expect(app.runFiles(id).filter((f) => !f.endsWith('.jsonl'))).toEqual(['passos'])
  })

  it('[WF-14] fechar o app no instante em que o passo inicia sai limpo', async () => {
    const w = await wf.write('Fecha no início', linear('DORMIR'))
    const ids: number[] = []
    for (let i = 0; i < 10; i++) {
      ids.push(await wf.run(w))
      const began = Date.now()
      await stop()
      expect(Date.now() - began).toBeLessThan(10_000)
      expect(app.exitInfo()).toEqual({ code: 0, signal: null })
      await start()
      expect((await getRun(ids[i])).status).not.toBe('falhou')
      await wf.cancelAll()
    }
    const log = app.appLog()
    expect(log).not.toContain('Uncaught')
    expect(log).not.toContain('database connection is not open')
    expect(log).not.toContain('falha ao encerrar a run')
    for (const call of calls()) expect(isAlive(call.pid), `pid ${call.pid}`).toBe(false)
  }, 300_000)
})

describe('fim do passo', () => {
  // Decisão do usuário: ao fim normal do passo, o grupo de processos dele é morto, como no
  // cancelamento.
  it('[WF-13] processo em segundo plano do passo não sobrevive ao fim normal', async () => {
    const w = await wf.write('Fundo', linear('FUNDO'))
    const id = await wf.run(w)
    const done = await waitRun(id, 'ok')
    const { step } = callsOf(id)[0]
    const pid = Number(readFileSync(join(dir, `fundo-${id}-${step}`), 'utf8'))
    expect(done.output).toBe(`FUNDO ${pid}`)
    try {
      await until(`o fim do processo de fundo ${pid}`, async () => !isAlive(pid))
    } finally {
      if (isAlive(pid)) process.kill(pid, 'SIGKILL')
    }
  })
})

describe('poda de 7 dias', () => {
  it('apaga a execução encerrada há mais de 7 dias e a pasta dela, e só isso', async () => {
    const w = await wf.write('Poda', linear('eco'))
    const q = await wf.write('Poda aguardando', asking('eco'))
    const a = await wf.run(w)
    await waitRun(a, 'ok')
    const b = await wf.run(w)
    await waitRun(b, 'ok')
    const c = await wf.run(w)
    await waitRun(c, 'ok')
    const waiting = await wf.run(q)
    const item = await question(waiting)
    const published = await mcp('feed', {
      action: 'publish',
      kind: 'informativo',
      title: 'Ligado à run podada',
      run_id: a
    })

    await stop()
    sql(`UPDATE workflow_runs SET ended_at = datetime('now', '-8 days') WHERE id = ${a}`)
    sql(`UPDATE workflow_runs SET ended_at = datetime('now', '-6 days') WHERE id = ${b}`)
    sql(
      `UPDATE workflow_runs SET created_at = datetime('now', '-30 days'), started_at = datetime('now', '-30 days') WHERE id = ${waiting}`
    )
    await start()

    const pruned = await until('a poda', () => fail('workflow_runs', { action: 'get', run_id: a }))
    expect(pruned.code).toBe('not_found')
    expect(existsSync(join(userData, 'workflow-runs', String(a)))).toBe(false)
    for (const id of [b, c]) {
      expect((await getRun(id)).status).toBe('ok')
      expect(existsSync(join(userData, 'workflow-runs', String(id)))).toBe(true)
    }
    expect((await getRun(waiting)).status).toBe('aguardando')
    expect((await mcp('feed', { action: 'get', id: published.item.id })).item.run_id).toBeNull()
    await answer(item.id, 'sim')
    await waitRun(waiting, 'ok')
  })
})

describe('agenda', () => {
  /** Workflow de agenda já vencida: quando a run dele aparece, a varredura da abertura passou. */
  async function sentinel(name: string): Promise<number> {
    const id = await wf.write(name, linear('sentinela'), {
      schedule: { type: 'intervalo', minutes: 60 },
      schedule_enabled: true
    })
    return id
  }
  const overdue = (ids: number[], when = '2020-01-01T00:00:00.000Z'): void =>
    sql(`UPDATE workflows SET last_scheduled_at = '${when}' WHERE id IN (${ids.join(',')})`)
  const sweptBy = (sentinelId: number, count: number): Promise<true> =>
    until(
      'a varredura da agenda na abertura',
      async () => (await runsOf(sentinelId)).length === count,
      RESTART_WAIT
    )

  it('ligar não dispara nada atrasado; a vez perdida roda uma vez ao abrir', async () => {
    const ag = await wf.write('Ag', linear('agenda'), {
      schedule: { type: 'intervalo', minutes: 60 },
      schedule_enabled: true
    })
    const s = await sentinel('Sentinela 1')

    await stop()
    overdue([s])
    await start()
    await sweptBy(s, 1)
    expect(await runsOf(ag)).toEqual([])

    await stop()
    overdue([ag, s])
    await start()
    await sweptBy(s, 2)
    const [run] = await runsOf(ag)
    expect(run.origin).toBe('agenda')
    await waitRun(run.id, 'ok')

    await stop()
    overdue([s])
    await start()
    await sweptBy(s, 3)
    expect(await runsOf(ag)).toHaveLength(1)
  })

  it('[WF-20] execução aguardando pula a vez e avisa uma vez só, mesmo com o app reaberto', async () => {
    const w = await wf.write('Agenda pergunta', asking('eco'), {
      schedule: { type: 'intervalo', minutes: 60 },
      schedule_enabled: true
    })
    const s = await sentinel('Sentinela 2')
    const runId = await wf.run(w)
    await question(runId)
    const notices = async (): Promise<Json[]> =>
      ((await mcp('feed', { action: 'list', workflow_id: w, limit: 200 })).items as Json[]).filter(
        (i) => i.title === 'Workflow "Agenda pergunta" não rodou na agenda'
      )

    for (const count of [1, 2]) {
      await stop()
      overdue([w, s])
      await start()
      await sweptBy(s, count)
      expect(await runsOf(w)).toHaveLength(1)
    }
    const found = await notices()
    const lines = found.map((i) => `#${i.id} ${i.created_at}: ${i.body}`)
    expect(lines.join('\n')).toBe(lines[0])
    expect(found[0].body).toContain(`Vez pulada: a execução #${runId} está aguardando`)
  })

  it('grafo com erro pula a vez; marca no futuro recomeça a contagem', async () => {
    const member = await wf.member(teamId, 'Agenda', agentId)
    const broken = await wf.write('Agenda membro', ofMember(member, 'eco'), {
      team_id: teamId,
      schedule: { type: 'intervalo', minutes: 60 },
      schedule_enabled: true
    })
    const future = await wf.write('Agenda futura', linear('eco'), {
      schedule: { type: 'intervalo', minutes: 60 },
      schedule_enabled: true
    })
    const s = await sentinel('Sentinela 3')

    await stop()
    sql(`UPDATE workflows SET team_id = NULL WHERE id = ${broken}`)
    overdue([broken, s])
    overdue([future], '2099-01-01T00:00:00.000Z')
    await start()
    await sweptBy(s, 1)

    expect(await runsOf(broken)).toEqual([])
    expect(await runsOf(future)).toEqual([])
    const { items } = await mcp('feed', { action: 'list', workflow_id: broken })
    expect(JSON.stringify(items)).toContain('nó Membro só existe em workflow de time.')
    const { workflow } = await mcp('list_workflows', { workflow_id: future })
    const last = Date.parse(
      `${String(workflow.last_scheduled_at).replace(' ', 'T')}${/Z$/.test(workflow.last_scheduled_at) ? '' : 'Z'}`
    )
    expect(Math.abs(Date.now() - last)).toBeLessThan(5 * 60_000)
  })
})

describe('mudar o workflow com uma run aguardando', () => {
  it('[WF-07] a retomada não ganha a permissão total gravada depois', async () => {
    const w = await wf.write('Muda permissão', asking('eco'), { permission_mode: 'restrito' })
    const id = await wf.run(w)
    const item = await question(id)
    const dirB = tempDir()
    const preview = await fail('write_workflow', {
      workflow_id: w,
      permission_mode: 'total',
      working_dir: dirB
    })
    await mcp('write_workflow', {
      workflow_id: w,
      permission_mode: 'total',
      working_dir: dirB,
      confirm_token: preview.confirm_token
    })

    await answer(item.id, 'sim')

    await waitRun(id, 'ok')
    expect((await callOf(id)).args).not.toContain('--dangerously-skip-permissions')
  })

  it('[WF-07] apagar o membro da run aguardando termina de forma definida', async () => {
    const member = await wf.member(teamId, 'Some', agentId)
    const graph = asking('eco')
    graph.nodes[2] = { ...graph.nodes[2], type: 'membro', member_id: member }
    const w = await wf.write('Membro some', graph, { team_id: teamId })
    const id = await wf.run(w)
    const item = await question(id)
    await mcp('write_workflow', { workflow_id: w, graph: asking('eco') })
    const preview = await fail('manage_teams', { entity: 'member', action: 'delete', id: member })
    const removal = await mcp('manage_teams', {
      entity: 'member',
      action: 'delete',
      id: member,
      confirm_token: preview.confirm_token
    }).catch((error: Error) => error)

    await answer(item.id, 'sim')

    const run = await until('a execução encerrada', async () => {
      const current = await getRun(id)
      return ['ok', 'falhou', 'cancelada'].includes(current.status) && current
    })
    if (removal instanceof Error) {
      expect(run.status).toBe('ok')
    } else {
      expect(run.status).toBe('falhou')
      expect(run.error).not.toMatch(/tem erro e não roda/)
      expect(run.error).toContain('Some')
    }
    expect(stepOf(run, 'q').status).toBe('ok')
  })
})
