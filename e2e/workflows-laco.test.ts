import { afterEach, describe, expect, it } from 'vitest'
import { api, linear } from './fixtures'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, waitRun } = app
const wf = api(mcp, fail)

afterEach(() => wf.cancelAll())

async function notices(times: number): Promise<{ runId: number; items: Json[] }> {
  const graph = linear(`REPETIR_TOOL ${times}`)
  graph.nodes[1].title = 'Executor'
  const runId = await wf.run(await wf.write(`Repete ${times}`, graph))
  const run = await waitRun(runId, 'ok')
  expect(run.steps.at(-1).output).toBe(`REPETIU ${times}`)
  // O fim da execução também publica no Feed ("… terminou"), sem tom.
  const { items } = await mcp('feed', { action: 'list', run_id: runId })
  return { runId, items: items.filter((i: Json) => i.tone === 'aviso') }
}

describe('laço do passo', () => {
  it('a mesma chamada 6 vezes avisa no Feed uma vez e a execução termina', async () => {
    const { runId, items } = await notices(6)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      origin: 'workflow',
      kind: 'informativo',
      tone: 'aviso',
      run_id: runId,
      title: 'Passo Executor repetiu a mesma chamada 5 vezes',
      body: 'Bash: npm test. A execução continua. Abra para ver o que o passo está fazendo ou cancelar.'
    })
  })

  it('3 vezes não avisa', async () => {
    expect((await notices(3)).items).toEqual([])
  })
})
