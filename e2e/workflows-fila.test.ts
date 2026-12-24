import { rmSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { asking, api, linear, loop, ofMember, tempDir } from './fixtures'
import { e2eApp, isAlive, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, calls, getRun, waitRun, question, answer } = app
const wf = api(mcp, fail)

let memberId = 0
let iterativeId = 0
let teamId = 0

const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => calls().find((c) => c.run === runId))
const running = async (filters: Json = {}): Promise<number[]> =>
  (await mcp('workflow_runs', { action: 'list', status: ['rodando'], limit: 100, ...filters })).runs
    .filter((r: Json) => r.parent_step_id == null)
    .map((r: Json) => r.id)

beforeAll(async () => {
  const agent = await wf.agent('Agente fila')
  teamId = await wf.team('Time fila')
  memberId = await wf.member(teamId, 'Executor', agent)
  iterativeId = await wf.member(teamId, 'Iterativo', agent, { iterative: true })
})

afterEach(() => wf.cancelAll())

describe('vagas e faixas', () => {
  it('no máximo 2 execuções rodam no app; a terceira entra quando abre vaga', async () => {
    const [a, b, c] = await Promise.all(
      ['A', 'B', 'C'].map((n) => wf.write(`Fila ${n}`, linear('DORMIR')))
    )
    let peak = 0
    let sampling = true
    const sampler = (async () => {
      while (sampling) {
        peak = Math.max(peak, (await running()).length)
        await new Promise((done) => setTimeout(done, 100))
      }
    })()

    const ra = await wf.run(a)
    const rb = await wf.run(b)
    const rc = await wf.run(c)
    const pa = await callOf(ra)
    await callOf(rb)
    expect((await running()).sort()).toEqual([ra, rb].sort())
    expect((await getRun(rc)).status).toBe('fila')
    expect(calls().some((x) => x.run === rc)).toBe(false)

    await wf.cancel(ra)
    await waitRun(ra, 'cancelada')
    await until(`o fim do processo ${pa.pid}`, async () => !isAlive(pa.pid))
    await waitRun(rc, 'rodando')
    await callOf(rc)

    sampling = false
    await sampler
    expect(peak).toBe(2)
  })

  it('um workflow fora de time roda uma execução por vez, por ordem de chegada', async () => {
    const a = await wf.write('Faixa A', linear('DORMIR'))
    const b = await wf.write('Faixa B', linear('eco'))
    const r1 = await wf.run(a)
    const r2 = await wf.run(a)
    await callOf(r1)

    const rb = await wf.run(b)
    await waitRun(rb, 'ok')
    expect((await getRun(r2)).status).toBe('fila')

    await wf.cancel(r1)
    await waitRun(r2, 'rodando')
    await callOf(r2)
  })

  it('um time roda uma execução por vez, mesmo com workflows diferentes', async () => {
    const t1 = await wf.write('Time T1', ofMember(memberId, 'DORMIR'), { team_id: teamId })
    const t2 = await wf.write('Time T2', ofMember(memberId, 'DORMIR'), { team_id: teamId })
    const g = await wf.write('Global G', linear('DORMIR'))
    const r1 = await wf.run(t1)
    const r2 = await wf.run(t2)
    const rg = await wf.run(g)
    await callOf(r1)
    await callOf(rg)

    expect((await getRun(r2)).status).toBe('fila')
    expect(await running({ team_id: teamId })).toEqual([r1])

    await wf.cancel(r1)
    await waitRun(r2, 'rodando')
  })

  it('aguardando segura a faixa, não a vaga; a resposta retoma com as vagas cheias', async () => {
    const p = await wf.write('Pergunta P', asking('DORMIR'))
    const x = await wf.write('Global X', linear('DORMIR'))
    const y = await wf.write('Global Y', linear('DORMIR'))
    const p1 = await wf.run(p)
    const item = await question(p1)
    const p2 = await wf.run(p)

    const rx = await wf.run(x)
    const ry = await wf.run(y)
    await callOf(rx)
    await callOf(ry)
    expect((await getRun(p2)).status).toBe('fila')
    expect((await getRun(p1)).status).toBe('aguardando')

    await answer(item.id, 'sim')
    await waitRun(p1, 'rodando')
    await callOf(p1)
    expect((await running()).sort()).toEqual([p1, rx, ry].sort())
    expect((await getRun(p2)).status).toBe('fila')
  })

  it('falha antes de lançar libera vaga e faixa, sem processo', async () => {
    const gone = tempDir()
    const a = await wf.write('Pasta some', linear('eco'), { working_dir: gone })
    rmSync(gone, { recursive: true })

    const r1 = await wf.run(a)
    const r2 = await wf.run(a)
    for (const id of [r1, r2]) {
      const run = await waitRun(id, 'falhou')
      expect(run.error).toBe(`A pasta de trabalho não existe: ${gone}`)
    }
    expect(calls().some((c) => c.run === r1 || c.run === r2)).toBe(false)
    const { items } = await mcp('feed', { action: 'list', run_id: r1 })
    expect(items).toContainEqual(expect.objectContaining({ origin: 'workflow', run_id: r1 }))
  })
})

describe('cancelar', () => {
  const expectExpired = async (itemId: number): Promise<void> => {
    const { item } = await mcp('feed', { action: 'get', id: itemId })
    expect(item).toMatchObject({
      ask_state: 'expirada',
      expired_reason: 'A execução foi cancelada.'
    })
    const refused = await fail('feed', { action: 'answer', id: itemId, answer: 'sim' })
    expect(refused.message).toBe(`A pergunta ${itemId} não espera resposta (expirada).`)
  }
  const laneIsFree = async (workflowId: number): Promise<void> => {
    const next = await wf.run(workflowId)
    await until(`a execução #${next} sair da fila`, async () => {
      const status = (await getRun(next)).status
      return status !== 'fila' && status
    })
    await wf.cancel(next)
  }

  it('na fila: cancelada sem lançar processo', async () => {
    const w = await wf.write('Cancela fila', linear('DORMIR'))
    const first = await wf.run(w)
    const queued = await wf.run(w)
    await callOf(first)

    await wf.cancel(queued)

    const run = await waitRun(queued, 'cancelada')
    expect(run.ended_at).toBeTruthy()
    expect(calls().some((c) => c.run === queued)).toBe(false)
  })

  it('rodando: o processo morre e o passo fica cancelado', async () => {
    const w = await wf.write('Cancela rodando', linear('DORMIR'))
    const id = await wf.run(w)
    const { pid } = await callOf(id)

    await wf.cancel(id)

    const run = await waitRun(id, 'cancelada')
    expect(run.ended_at).toBeTruthy()
    expect(stepOf(run, 'a').status).toBe('cancelada')
    await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
    await laneIsFree(w)
  })

  it('aguardando no nó Pergunta: a pergunta expira e não aceita resposta', async () => {
    const w = await wf.write('Cancela pergunta', asking('eco'))
    const id = await wf.run(w)
    const item = await question(id)

    await wf.cancel(id)

    expect((await waitRun(id, 'cancelada')).ended_at).toBeTruthy()
    await expectExpired(item.id)
    await laneIsFree(w)
  })

  it('aguardando com processo vivo: processo morto e pergunta expirada', async () => {
    const w = await wf.write('Cancela ask_user', ofMember(iterativeId), { team_id: teamId })
    const id = await wf.run(w, 'PERGUNTAR texto Qual?')
    const item = await question(id)
    const { pid } = await callOf(id)

    await wf.cancel(id)

    const run = await waitRun(id, 'cancelada')
    expect(stepOf(run, 'membro').status).toBe('cancelada')
    await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
    await expectExpired(item.id)
    await laneIsFree(w)
  })

  it('pausada: cancelada e a faixa liberada', async () => {
    const w = await wf.write('Cancela pausada', loop(1))
    const id = await wf.run(w)
    await waitRun(id, 'pausada')

    await wf.cancel(id)

    expect((await waitRun(id, 'cancelada')).ended_at).toBeTruthy()
    await laneIsFree(w)
  })

  it('já encerrada: continua ok, sem erro', async () => {
    const w = await wf.write('Cancela ok', linear('eco'))
    const id = await wf.run(w)
    const before = await waitRun(id, 'ok')

    await wf.cancel(id)

    expect(await getRun(id)).toMatchObject({ status: 'ok', ended_at: before.ended_at })
  })

  it('cancelar a run pai cancela a sub-execução e mata os dois processos', async () => {
    const sub = await wf.write('Sub dormir', linear('DORMIR'))
    const subMember = await wf.member(teamId, 'Chama sub', await wf.agent('Agente sub'), {
      workflow_ids: [sub]
    })
    const parent = await wf.write('Pai da sub', ofMember(subMember, `RODAR_WORKFLOW ${sub} x`), {
      team_id: teamId
    })
    const id = await wf.run(parent)
    const parentCall = await callOf(id)
    const subRun = await until('a sub-execução rodando', async () => {
      const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: sub })
      return (runs as Json[]).find((r) => r.status === 'rodando')
    })
    const subCall = await callOf(subRun.id)

    await wf.cancel(id)

    await waitRun(id, 'cancelada')
    await waitRun(subRun.id, 'cancelada')
    for (const pid of [parentCall.pid, subCall.pid]) {
      await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
    }
    expect(await wf.active()).toEqual([])
  })
})

describe('pausa de laço', () => {
  const launches = (runId: number): number => calls().filter((c) => c.run === runId).length

  it('o limite pausa; continuar dá mais voltas; sair segue pela saída do laço', async () => {
    const w = await wf.write('Laço', loop(1))
    const id = await wf.run(w)

    const paused = await waitRun(id, 'pausada')
    expect(paused.pause_reason).toBe('O laço chegou ao limite de 1 volta.')
    expect(launches(id)).toBe(2)
    expect(
      (paused.steps as Json[]).filter((s) => s.node_id === 'a').map((s) => s.iteration)
    ).toEqual([0, 1])
    const { items } = await mcp('feed', { action: 'list', run_id: id })
    expect(items).toContainEqual(expect.objectContaining({ origin: 'workflow', run_id: id }))

    await mcp('workflow_runs', { action: 'resume', run_id: id, resume: 'continuar', loops: 2 })
    const again = await waitRun(id, 'pausada', () => launches(id) === 4)
    // O limite soma as voltas dadas: 1 + 2.
    expect(again.pause_reason).toBe('O laço chegou ao limite de 3 voltas.')

    await mcp('workflow_runs', { action: 'resume', run_id: id, resume: 'sair' })
    const done = await waitRun(id, 'ok')
    expect(launches(id)).toBe(4)
    const last = (done.steps as Json[]).filter((s) => s.node_id === 'a').at(-1)
    expect(done.output).toBe(last?.output)
  })

  it('pausada segura a faixa; retomar com as vagas cheias é recusado; encerrar sempre pode', async () => {
    const w = await wf.write('Laço cheio', loop(1))
    const x = await wf.write('Cheio X', linear('DORMIR'))
    const y = await wf.write('Cheio Y', linear('DORMIR'))
    const l1 = await wf.run(w)
    await waitRun(l1, 'pausada')
    const l2 = await wf.run(w)
    const rx = await wf.run(x)
    const ry = await wf.run(y)
    await callOf(rx)
    await callOf(ry)
    expect((await getRun(l2)).status).toBe('fila')

    const refused = await fail('workflow_runs', {
      action: 'resume',
      run_id: l1,
      resume: 'continuar'
    })
    expect(refused.message).toBe('Já há 2 execuções rodando: retome quando uma terminar.')
    expect((await getRun(l1)).status).toBe('pausada')

    await mcp('workflow_runs', { action: 'resume', run_id: l1, resume: 'encerrar' })
    await waitRun(l1, 'cancelada')
    expect((await getRun(l2)).status).toBe('fila')

    await wf.cancel(rx)
    await until(`a execução #${l2} sair da fila`, async () => (await getRun(l2)).status !== 'fila')

    const notPaused = await fail('workflow_runs', {
      action: 'resume',
      run_id: ry,
      resume: 'continuar'
    })
    expect(notPaused.message).toBe('A execução não está pausada.')
  })
})

describe('sub-execução', () => {
  it('não passa pela fila nem ocupa vaga', async () => {
    const sub = await wf.write('Sub vaga', linear('DORMIR'))
    const caller = await wf.member(teamId, 'Chama sub vaga', await wf.agent('Agente vaga'), {
      workflow_ids: [sub]
    })
    const parent = await wf.write('Pai vaga', ofMember(caller, `RODAR_WORKFLOW ${sub} x`), {
      team_id: teamId
    })
    const g = await wf.write('Global vaga', linear('DORMIR'))
    const h = await wf.write('Global H', linear('DORMIR'))
    const rg = await wf.run(g)
    const rp = await wf.run(parent)
    await callOf(rg)
    const parentCall = await callOf(rp)
    const subRun = await until('a sub-execução rodando', async () => {
      const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: sub })
      return (runs as Json[]).find((r) => r.status === 'rodando')
    })
    await callOf(subRun.id)

    expect(subRun.origin).toBe('membro')
    expect(subRun.parent_step_id).toBe(stepOf(await getRun(rp), 'membro').id)
    expect(parentCall.run).toBe(rp)
    const rh = await wf.run(h)
    expect((await getRun(rh)).status).toBe('fila')
    expect((await running()).sort()).toEqual([rg, rp].sort())
  })
})
