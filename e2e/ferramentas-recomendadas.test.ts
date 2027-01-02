import { afterEach, expect, it } from 'vitest'
import { api, linear } from './fixtures'
import { e2eApp, type Json } from './harness'
import { HELPER_AGENTS_INSTRUCTION } from '../src/shared/teamTree'

const app = e2eApp()
const { mcp, fail, calls, waitRun } = app
const wf = api(mcp, fail)
afterEach(() => wf.cancelAll())

const PAMIS = { kind: 'mcp', name: 'pamis', priority: 'alta', source: 'pamis' }
const names = (view: Json): string[] =>
  view.tools.map((tool: Json) => `${tool.name}:${tool.source}`)
const read = async (id: number): Promise<Json> =>
  (await mcp('get_task', { id })).reading.recommended_tools

const project = (action: string, target: Json, recommended_tools: Json[] | null): Promise<Json> =>
  mcp('manage_structure', { entity: 'project', action, ...target, fields: { recommended_tools } })

it('grava pelo MCP e entrega a lista efetiva, sempre com o MCP pamis', async () => {
  await project('create', { name: 'Ferramentas' }, [
    { id: 'plugin:base', priority: 'baixa', global: true },
    { id: 'skill:do-projeto' }
  ])
  const id = (
    await mcp('create_task', { name: 'Pai', project: 'Ferramentas', subtasks: [{ name: 'Filha' }] })
  ).created as number
  const started = await mcp('work_session', { action: 'start', task_id: id })
  const child = started.subtasks[0].id as number
  expect(names(started.recommended_tools)).toEqual([
    'pamis:pamis',
    'do-projeto:project',
    'base:global'
  ])

  await mcp('update_task', {
    id,
    recommended_tools: [
      { id: 'mcp:pamis', priority: 'baixa', off: true },
      { id: 'skill:tdd', priority: 'alta' },
      { id: 'agent:revisor', off: true }
    ]
  })
  expect((await read(id)).tools[0]).toEqual(PAMIS)
  expect(names(await read(id))).toEqual(['pamis:pamis', 'tdd:own', 'base:global'])
  expect(names(await read(child))).toEqual(['pamis:pamis', 'tdd:parent', 'base:global'])
  const { capsule } = await mcp('task_capsule', { task_id: child })
  expect(capsule).toContain('Ferramentas recomendadas: mcp:pamis (alta), skill:tdd (alta)')

  await mcp('update_task', { id, recommended_tools: null })
  expect(names(await read(id))).toContain('do-projeto:project')
  await project('update', { target: 'Ferramentas' }, null)
  expect(await read(id)).toEqual({ tools: [PAMIS] })

  const bad = { id, recommended_tools: [{ id: 'sem-tipo' }] }
  expect((await fail('update_task', bad)).code).toBeDefined()
})

it('o passo com tarefa recebe a lista no prompt de sistema; sem tarefa, nada muda', async () => {
  const created = await mcp('create_task', {
    name: 'Com passo',
    recommended_tools: [{ id: 'skill:tdd', priority: 'alta' }]
  })
  const system = async (args: Json): Promise<string | undefined> => {
    const { run_id } = await mcp('run_workflow', args)
    await waitRun(run_id, 'ok')
    const call = calls().find((item) => item.run === run_id)!
    const at = call.args.indexOf('--append-system-prompt')
    return at < 0 ? undefined : call.args[at + 1]
  }
  const workflow_id = await wf.write('Passo com ferramentas', linear('eco'))
  expect(await system({ workflow_id, task_id: created.created })).toContain(
    'mcp:pamis (alta), skill:tdd (alta)'
  )
  const plain = await system({ workflow_id, input: 'oi' })
  const [helpers, output, ...rest] = plain!.split('\n\n')
  expect(helpers).toBe(HELPER_AGENTS_INSTRUCTION)
  expect(output).toMatch(
    /^A sua resposta final[^]*\/workflow-runs\/\d+\/passos\/a-\d+\.md, e a resposta cita esse caminho\.$/
  )
  expect(rest).toEqual([])
})
