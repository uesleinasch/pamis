import { afterEach, describe, expect, it } from 'vitest'
import { api, linear } from './fixtures'
import { e2eApp, stepOf, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, calls, getRun, waitRun, restart } = app
const wf = api(mcp, fail)

afterEach(() => wf.cancelAll())

const resume = { action: 'resume', resume: 'continuar' }
const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)

async function stoppedRun(name: string): Promise<{ id: number; run: Json }> {
  const graph = linear('CUSTO 0.4\nLIMITE_DE_TURNOS')
  Object.assign(graph.nodes[1], { title: 'Executor', max_turns: 40 })
  const id = await wf.run(await wf.write(name, graph))
  return { id, run: await waitRun(id, 'falhou') }
}

describe('limite de turnos', () => {
  it('a execução falha com o motivo e avisa uma vez no Feed; retomada, continua o mesmo passo', async () => {
    const { id, run } = await stoppedRun('Limite')
    const error =
      'O passo parou no limite de turnos antes de terminar. Aumente o limite ou divida o trabalho.'
    expect(run.error).toBe(error)
    expect(stepOf(run, 'a')).toMatchObject({
      status: 'falhou',
      error,
      stop_reason: 'turns',
      max_turns: 40
    })
    const { items } = await mcp('feed', { action: 'list', run_id: id })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'informativo',
      tone: 'aviso',
      title: 'Passo Executor parou no limite de 40 turnos',
      route: `/workflows/runs/${id}`
    })

    await mcp('workflow_runs', { ...resume, run_id: id })

    const done = await waitRun(id, 'ok')
    expect(done.steps).toHaveLength(run.steps.length)
    expect(done).toMatchObject({ error: null, output: expect.stringMatching(/^RETOMADA: /) })
    expect(stepOf(done, 'a')).toMatchObject({
      id: stepOf(run, 'a').id,
      status: 'ok',
      error: null,
      stop_reason: null
    })
    const [first, second] = callsOf(id)
    expect(second).toMatchObject({
      step: first.step,
      prompt: 'Você parou no limite de turnos. Continue de onde parou e entregue a resposta final.'
    })
    expect(second.resumed).toBeTruthy()
    expect(second.args[second.args.indexOf('--max-turns') + 1]).toBe('40')
    // A sessão retomada informa 0,41 acumulado: o passo soma só o que cada rodada gastou.
    expect(stepOf(done, 'a').cost_usd).toBeCloseTo(0.41)
    expect(done.cost_usd).toBeCloseTo(0.41)

    const again = await fail('workflow_runs', { ...resume, run_id: id })
    expect(again.message).toBe('A execução não está pausada.')
  })

  it('a retomada sobrevive a fechar e abrir o app', async () => {
    const { id } = await stoppedRun('Limite reinício')
    await restart()
    expect((await getRun(id)).status).toBe('falhou')
    await mcp('workflow_runs', { ...resume, run_id: id })
    await waitRun(id, 'ok')
    expect(callsOf(id)).toHaveLength(2)
  })

  it('execução que falhou por outro motivo não é retomada', async () => {
    const id = await wf.run(await wf.write('Falha comum', linear('FALHAR')))
    await waitRun(id, 'falhou')
    const refused = await fail('workflow_runs', { ...resume, run_id: id })
    expect(refused).toMatchObject({
      code: 'app_state',
      message: 'Só dá para retomar a execução que falhou no limite de turnos de um passo.'
    })
    expect((await getRun(id)).status).toBe('falhou')
  })

  it('com o workflow ocupado a retomada é recusada e continua disponível', async () => {
    const { id, run } = await stoppedRun('Limite ocupado')
    const other = linear('DORMIR')
    await mcp('write_workflow', { workflow_id: run.workflow_id, graph: other })
    const busy = await wf.run(run.workflow_id)
    await waitRun(busy, 'rodando')
    const refused = await fail('workflow_runs', { ...resume, run_id: id })
    expect(refused.message).toContain(`A execução #${busy} do mesmo workflow está em andamento`)
    await wf.cancel(busy)
    await waitRun(busy, 'cancelada')
    await mcp('workflow_runs', { ...resume, run_id: id })
    await waitRun(id, 'ok')
  })
})
