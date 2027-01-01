import { beforeAll, describe, expect, it } from 'vitest'
import { at, edge, stepOf, until, e2eApp, type Json } from './harness'

const { mcp, getRun, waitRun, question, answer, restart } = e2eApp()

async function subRunOf(workflowId: number, runId: number): Promise<Json> {
  return until(`a sub-execução da execução #${runId}`, async () => {
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: workflowId })
    const parentStep = stepOf(await getRun(runId), 'membro')
    return (runs as Json[]).find((run) => parentStep && run.parent_step_id === parentStep.id)
  })
}

let topId = 0
let subId = 0
let parentId = 0

beforeAll(async () => {
  const top = await mcp('write_workflow', {
    name: 'E2E pergunta de topo',
    graph: {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        { id: 'p1', type: 'pergunta', position: at(280), prompt: 'Seguir?', ask: 'confirmar' },
        { id: 'p2', type: 'pergunta', position: at(560), prompt: 'Qual o nome?', ask: 'texto' },
        {
          id: 'eco',
          type: 'instrucao',
          position: at(840),
          prompt: 'Resposta: {{anterior}} / {{no.p1.saida}}'
        },
        { id: 'fim', type: 'fim', position: at(1120) }
      ],
      edges: [
        edge('inicio', 'p1'),
        edge('p1', 'p2', 'sim'),
        edge('p1', 'fim', 'nao'),
        edge('p2', 'eco'),
        edge('eco', 'fim')
      ]
    }
  })
  topId = top.workflow.id

  const sub = await mcp('write_workflow', {
    name: 'E2E sub-execução',
    graph: {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        {
          id: 'q',
          type: 'pergunta',
          position: at(280),
          prompt: 'Liberar a sub?',
          ask: 'confirmar'
        },
        { id: 'work', type: 'instrucao', position: at(560), prompt: 'sub {{entrada}}' },
        { id: 'fim', type: 'fim', position: at(840) }
      ],
      edges: [
        edge('inicio', 'q'),
        edge('q', 'work', 'sim'),
        edge('q', 'fim', 'nao'),
        edge('work', 'fim')
      ]
    }
  })
  subId = sub.workflow.id

  const agent = await mcp('manage_agents', {
    kind: 'agent',
    action: 'create',
    fields: { name: 'Agente E2E', instructions: 'Faça o que o prompt pede.' }
  })
  const team = await mcp('manage_teams', {
    entity: 'team',
    action: 'create',
    fields: { default_model: 'Haiku 5.5', name: 'Time E2E' }
  })
  const { member } = await mcp('manage_teams', {
    entity: 'member',
    action: 'create',
    team_id: team.id,
    fields: {
      role: 'Executor',
      responsibility: 'Roda a sub.',
      agent_id: agent.id,
      workflow_ids: [subId]
    }
  })
  const parent = await mcp('write_workflow', {
    name: 'E2E pai',
    team_id: team.id,
    graph: {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        {
          id: 'membro',
          type: 'membro',
          position: at(280),
          member_id: member.id,
          prompt: `RODAR_WORKFLOW ${subId} {{entrada}}`
        },
        { id: 'fim', type: 'fim', position: at(560) }
      ],
      edges: [edge('inicio', 'membro'), edge('membro', 'fim')]
    }
  })
  parentId = parent.workflow.id
})

describe('Pergunta de ponta a ponta', () => {
  it('a run de topo para em aguardando e segue com as respostas do Feed', async () => {
    const { run_id } = await mcp('run_workflow', { workflow_id: topId })
    await waitRun(run_id, 'aguardando')

    const confirm = await question(run_id)
    expect(confirm.kind).toBe('confirmar')
    await answer(confirm.id, 'sim')

    const text = await question(run_id)
    expect(text.kind).toBe('texto')
    await answer(text.id, 'Maria')

    const run = await waitRun(run_id, 'ok')
    expect(stepOf(run, 'p1').output).toBe('Sim')
    expect(stepOf(run, 'p2').output).toBe('Maria')
    expect(run.output).toBe('ECO: Resposta: Maria / Sim')
  })

  it('a sub-execução de um membro espera a resposta e devolve o resultado ao run_workflow', async () => {
    const { run_id } = await mcp('run_workflow', { workflow_id: parentId, input: 'rapido' })
    await waitRun(run_id, 'aguardando')
    const sub = await subRunOf(subId, run_id)
    expect(sub.status).toBe('aguardando')
    expect(stepOf(await getRun(run_id), 'membro').status).toBe('aguardando')

    await answer((await question(sub.id)).id, 'sim')

    const run = await waitRun(run_id, 'ok')
    expect(run.output).toBe('SUB ok: ECO: sub rapido')
    expect((await getRun(sub.id)).status).toBe('ok')
  })

  it('a run de topo continua aguardando com o app fechado e segue com a resposta', async () => {
    const { run_id } = await mcp('run_workflow', { workflow_id: topId })
    const confirm = await question(run_id)

    await restart()

    expect((await getRun(run_id)).status).toBe('aguardando')
    await answer(confirm.id, 'nao')
    const run = await waitRun(run_id, 'ok')
    expect(stepOf(run, 'p1').output).toBe('Não')
  })

  it('a sub-execução aguardando sobrevive ao app fechado e a run pai retoma', async () => {
    const { run_id } = await mcp('run_workflow', { workflow_id: parentId, input: 'rapido' })
    await waitRun(run_id, 'aguardando')
    const sub = await subRunOf(subId, run_id)
    const ask = await question(sub.id)

    await restart()

    expect((await getRun(run_id)).status).toBe('aguardando')
    expect((await getRun(sub.id)).status).toBe('aguardando')
    await answer(ask.id, 'sim')

    await waitRun(sub.id, 'ok')
    const run = await waitRun(run_id, 'ok')
    expect(run.output).toMatch(/^RETOMADA: /)
    expect(run.output).toContain(`A execução #${sub.id} terminou como ok.`)
    expect(run.output).toContain('ECO: sub rapido')
  })

  it('a sub-execução que fica rodando ao fechar o app é entregue à run pai na abertura', async () => {
    const { run_id } = await mcp('run_workflow', { workflow_id: parentId, input: 'DORMIR' })
    await waitRun(run_id, 'aguardando')
    const sub = await subRunOf(subId, run_id)
    await answer((await question(sub.id)).id, 'sim')
    await until('o passo da sub-execução rodando', async () => {
      return stepOf(await getRun(sub.id), 'work')?.status === 'rodando'
    })

    await restart()

    const run = await waitRun(run_id, 'ok')
    const ended = await getRun(sub.id)
    expect(['cancelada', 'falhou']).toContain(ended.status)
    expect(run.output).toMatch(/^RETOMADA: /)
    expect(run.output).toContain(`A execução #${sub.id} terminou como ${ended.status}.`)
  })
})
