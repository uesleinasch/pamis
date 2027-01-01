import { describe, expect, it } from 'vitest'
import type {
  TeamMember,
  WorkflowGraph,
  WorkflowRunStepNode,
  WorkflowRunSummary
} from '@shared/types'
import {
  failureCommand,
  runResumeDir,
  conditionBranch,
  formatSeconds,
  loopLabels,
  miniRunColor,
  miniRunShape,
  nodeRuns,
  parseStepLog,
  pausedLoop,
  queueWait,
  runCounters,
  runMembers,
  stepBranch,
  stepTitle,
  sumUsage,
  supportAgentCall,
  takenEdges
} from './runView'

const graph: WorkflowGraph = {
  nodes: [
    { id: 'i', type: 'inicio', position: { x: 0, y: 0 } },
    { id: 'a', type: 'agente', position: { x: 0, y: 0 }, title: 'Implementar' },
    { id: 'c', type: 'condicao', position: { x: 0, y: 0 }, title: 'Testes passam?' },
    { id: 'f', type: 'fim', position: { x: 0, y: 0 }, title: 'Pronto' },
    { id: 'x', type: 'fim', position: { x: 0, y: 0 }, result: 'falhou' }
  ],
  edges: [
    { id: 'e1', source: 'i', target: 'a' },
    { id: 'e2', source: 'a', target: 'c' },
    { id: 'e3', source: 'c', target: 'f', output: 'sim' },
    { id: 'loop', source: 'c', target: 'a', output: 'nao', max_loops: 2 }
  ]
}

let nextId = 1
function step(p: Partial<WorkflowRunStepNode>): WorkflowRunStepNode {
  return {
    id: nextId++,
    run_id: 1,
    node_id: null,
    node_type: 'agente',
    member_id: null,
    parent_step_id: null,
    delegated_by_member_id: null,
    depth: 0,
    instruction: null,
    iteration: 0,
    status: 'ok',
    model: null,
    claude_session_id: null,
    session_mode: null,
    output: null,
    error: null,
    cost_usd: 0,
    started_at: '2026-12-05 10:00:00',
    ended_at: '2026-12-05 10:00:30',
    children: [],
    ...p
  }
}

const now = new Date('2026-12-05T10:05:00Z')

describe('nodeRuns', () => {
  it('marca o último passo de cada nó, soma voltas e custo, e o que não chegou', () => {
    const steps = [
      step({ node_id: 'a', cost_usd: 0.1 }),
      step({ node_id: 'c', node_type: 'condicao', output: 'nao' }),
      step({
        node_id: 'a',
        iteration: 1,
        status: 'rodando',
        ended_at: null,
        cost_usd: 0.2,
        children: [step({ node_type: 'delegacao', node_id: 'a', cost_usd: 0.05 })]
      })
    ]
    const runs = nodeRuns(graph, { status: 'rodando', steps, started_at: 'x' }, now)
    expect(runs.get('i')?.state).toBe('ok')
    expect(runs.get('a')).toMatchObject({ state: 'rodando', iteration: 1, seconds: 330 })
    expect(runs.get('a')?.costUsd).toBeCloseTo(0.35)
    expect(runs.get('c')?.state).toBe('ok')
    expect(runs.get('f')?.state).toBe('nao_chegou')
  })

  it('chega ao Fim pelo ramo que a Condição escolheu', () => {
    const steps = [
      step({ node_id: 'a' }),
      step({ node_id: 'c', node_type: 'condicao', output: 'sim' })
    ]
    const runs = nodeRuns(graph, { status: 'ok', steps, started_at: 'x' }, now)
    expect(runs.get('f')?.state).toBe('ok')
    expect(runs.get('x')?.state).toBe('nao_chegou')
  })

  it('na fila nada rodou, nem o Início', () => {
    const runs = nodeRuns(graph, { status: 'fila', steps: [], started_at: null }, now)
    expect([...runs.values()].every((r) => r.state === 'nao_chegou')).toBe(true)
  })

  it('pausada marca a Condição do laço', () => {
    const steps = [
      step({ node_id: 'a' }),
      step({ node_id: 'c', node_type: 'condicao', output: 'nao' }),
      step({ node_id: 'a', iteration: 1 }),
      step({ node_id: 'c', node_type: 'condicao', output: 'nao', iteration: 1 }),
      step({ node_id: 'a', iteration: 2 }),
      step({ node_id: 'c', node_type: 'condicao', output: 'nao', iteration: 2 })
    ]
    const runs = nodeRuns(graph, { status: 'pausada', steps, started_at: 'x' }, now)
    expect(runs.get('c')?.state).toBe('pausada')
    expect(loopLabels(graph, steps)).toEqual({ loop: 'volta 2 de 2' })
  })
})

describe('nó Membro', () => {
  it('lista quem recebeu a delegação e conta as recusadas', () => {
    const steps = [
      step({
        node_id: 'a',
        model: 'haiku',
        claude_session_id: 'abcd1234',
        session_mode: 'nova',
        children: [
          step({ node_type: 'delegacao', node_id: 'a', member_id: 7 }),
          step({ node_type: 'delegacao', node_id: 'a', member_id: 7 }),
          step({ node_type: 'delegacao', node_id: 'a', member_id: 8, status: 'recusada' })
        ]
      })
    ]
    expect(
      nodeRuns(graph, { status: 'rodando', steps, started_at: 'x' }, now).get('a')
    ).toMatchObject({
      model: 'haiku',
      session: { id: 'abcd1234', mode: 'nova' },
      delegatedTo: [7],
      refused: 1
    })
  })
})

describe('takenEdges', () => {
  it('marca o caminho que a run fez, pelo ramo da Condição', () => {
    const steps = [
      step({ node_id: 'a' }),
      step({ node_id: 'c', node_type: 'condicao', output: 'sim' })
    ]
    const runs = nodeRuns(graph, { status: 'ok', steps, started_at: 'x' }, now)
    expect(takenEdges(graph, runs, steps)).toEqual({
      e1: true,
      e2: true,
      e3: true,
      loop: false
    })
  })
})

describe('pausedLoop', () => {
  it('acha o laço, o destino e a outra saída', () => {
    const steps = [step({ node_id: 'c', node_type: 'condicao', output: 'Não.' })]
    const paused = pausedLoop(graph, { status: 'pausada', steps })
    expect(paused?.edge.id).toBe('loop')
    expect(paused?.to.id).toBe('a')
    expect(paused?.exit).toMatchObject({ branch: 'sim', target: { id: 'f' } })
    expect(pausedLoop(graph, { status: 'rodando', steps })).toBeNull()
  })
})

describe('runCounters', () => {
  it('conta delegações, nível e sessões distintas', () => {
    const child = step({
      node_type: 'delegacao',
      depth: 1,
      claude_session_id: 's2',
      children: [step({ node_type: 'delegacao', depth: 2, claude_session_id: 's3' })]
    })
    const steps = [
      step({ claude_session_id: 's1', children: [child] }),
      step({ claude_session_id: 's1' })
    ]
    expect(runCounters(steps)).toEqual({ delegations: 2, depth: 2, sessions: 3 })
    const refused = step({ node_type: 'delegacao', depth: 3, status: 'recusada' })
    expect(runCounters([step({ children: [refused] })])).toEqual({
      delegations: 0,
      depth: 0,
      sessions: 0
    })
  })
})

describe('sumUsage', () => {
  const measured = (p: Partial<WorkflowRunStepNode>): WorkflowRunStepNode =>
    step({
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      num_turns: 0,
      tool_calls: {},
      bash_seconds: 0,
      other_tool_seconds: 0,
      actual_model: null,
      ...p
    })

  it('passo sem telemetria não conta; nenhum com telemetria dá null', () => {
    expect(sumUsage([step({}), step({ input_tokens: null })])).toBeNull()
    expect(sumUsage([])).toBeNull()
  })

  it('soma tokens, turnos e tempos, junta ferramentas e modelos sem repetir', () => {
    const total = sumUsage([
      measured({
        input_tokens: 1200,
        output_tokens: 300,
        cache_read_tokens: 50000,
        cache_creation_tokens: 4000,
        num_turns: 12,
        tool_calls: { Bash: 5, Read: 9 },
        bash_seconds: 40,
        other_tool_seconds: 7,
        actual_model: 'claude-opus-5-5'
      }),
      step({ input_tokens: null, output_tokens: 999 }),
      measured({
        input_tokens: 800,
        output_tokens: 100,
        num_turns: 3,
        tool_calls: { Bash: 4, Edit: 2, mcp__pamis__delegate_to_member: 2 },
        bash_seconds: 5,
        actual_model: 'claude-haiku-5-5'
      }),
      measured({ input_tokens: 10, actual_model: 'claude-opus-5-5' })
    ])
    expect(total).toEqual({
      input: 2010,
      output: 400,
      cacheRead: 50000,
      cacheWrite: 4000,
      turns: 15,
      bashSeconds: 45,
      otherSeconds: 7,
      models: ['claude-opus-5-5', 'claude-haiku-5-5'],
      tools: [
        ['Bash', 9],
        ['Read', 9],
        ['Edit', 2],
        ['mcp__pamis__delegate_to_member', 2]
      ]
    })
  })
})

describe('queueWait', () => {
  const run = (p: Partial<WorkflowRunSummary>): WorkflowRunSummary =>
    ({
      id: 1,
      workflow_id: 1,
      team_id: null,
      parent_step_id: null,
      status: 'fila',
      ...p
    }) as WorkflowRunSummary

  it('espera a vez do mesmo workflow ou do mesmo time', () => {
    expect(queueWait(run({ id: 9 }), [run({ id: 3, status: 'rodando' })])).toEqual({
      lane: true,
      ids: [3]
    })
    expect(
      queueWait(run({ id: 9, team_id: 2 }), [
        run({ id: 4, workflow_id: 7, team_id: 2, status: 'pausada' })
      ])
    ).toEqual({ lane: true, ids: [4] })
  })

  it('sem ninguém na vez, espera vaga entre as que rodam', () => {
    expect(
      queueWait(run({ id: 9 }), [
        run({ id: 3, workflow_id: 2, status: 'rodando' }),
        run({ id: 4, workflow_id: 3, status: 'rodando', parent_step_id: 8 })
      ])
    ).toEqual({ lane: false, ids: [3] })
  })
})

const line = (v: unknown): string => JSON.stringify(v)

const stepLog = (toolReply: unknown): string =>
  [
    line({ type: 'system', subtype: 'init', session_id: 's1', model: 'haiku' }),
    line({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'Vou delegar.' },
          {
            type: 'tool_use',
            id: 't1',
            name: 'mcp__crafytask__delegate_to_member',
            input: { member: 'Revisor', instruction: 'Revise o PR' }
          },
          { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'src/a.ts' } }
        ]
      }
    }),
    line({
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            is_error: true,
            content: [{ type: 'text', text: line(toolReply) }]
          }
        ]
      }
    }),
    'não é json',
    line({ type: 'result', is_error: false, result: 'feito', total_cost_usd: 0.5, num_turns: 2 })
  ].join('\n')

describe('log do passo', () => {
  const raw = stepLog({ code: 'app_state', message: 'Limite de 3.' })

  it('vira linhas legíveis', () => {
    expect(parseStepLog(raw)).toEqual([
      { kind: 'sys', text: 'Sessão s1 · haiku' },
      { kind: 'text', text: 'Vou delegar.' },
      { kind: 'tool', text: 'crafytask · delegate_to_member Revisor' },
      { kind: 'tool', text: 'Read src/a.ts' },
      { kind: 'error', text: 'Limite de 3.' },
      { kind: 'result', text: 'Resultado: ok · US$ 0,50 · 2 turnos' }
    ])
  })

  it('nota da Pamis vira linha de sistema com o tipo da nota', () => {
    const note = JSON.stringify({ type: 'pamis', note: 'denied', text: 'Você negou.' })
    expect(parseStepLog(`${raw}\n\n${note}\n`).at(-1)).toEqual({
      kind: 'sys',
      text: 'Você negou.',
      note: 'denied'
    })
  })
})

describe('formatação', () => {
  it('lê a resposta da Condição e formata a duração', () => {
    expect(conditionBranch('Não.')).toBe('nao')
    expect(conditionBranch(' sim')).toBe('sim')
    expect(conditionBranch('talvez')).toBeNull()
    expect(formatSeconds(42)).toBe('42s')
    expect(formatSeconds(125)).toBe('2m05s')
    expect(formatSeconds(3720)).toBe('1h02m')
    expect(formatSeconds(null)).toBe('—')
  })
})

describe('runResumeDir', () => {
  it('usa a pasta gravada na execução; sem ela, a do workflow e depois a do time', () => {
    expect(runResumeDir({ working_dir: '/task' }, '/w', '/time')).toBe('/task')
    expect(runResumeDir({ working_dir: null }, '/w', '/time')).toBe('/w')
    expect(runResumeDir({ working_dir: null }, null, '/time')).toBe('/time')
    expect(runResumeDir({ working_dir: null }, null, undefined)).toBeNull()
  })
})

describe('failureCommand', () => {
  it('erro de login copia o login; outra falha, a sessão do passo', () => {
    expect(failureCommand(['Falhou', 'Rode claude /login.'], 'abc', '/w')).toBe('claude /login')
    expect(failureCommand(['Tempo limite'], 'abc', "/w/it's")).toBe(
      "cd '/w/it'\\''s' && claude --resume abc"
    )
    expect(failureCommand(['Tempo limite'], 'abc', null)).toBe('cd && claude --resume abc')
    expect(failureCommand(['Tempo limite'], null, '/w')).toBeNull()
  })
})

describe('runMembers', () => {
  const member = (id: number, role: string, team_id = 1): TeamMember => ({
    id,
    team_id,
    role,
    responsibility: '',
    agent_id: null,
    reports_to_member_id: null,
    can_delegate: true,
    iterative: false,
    pos_x: 0,
    pos_y: 0,
    workflow_ids: [],
    created_at: '',
    updated_at: ''
  })
  const delegation = { node_type: 'delegacao', member_id: 4 } as WorkflowRunStepNode
  const graph: WorkflowGraph = { nodes: [], edges: [] }

  it('acha o membro apagado pelo organograma guardado na run', () => {
    const snapshot = {
      members: [{ ...member(4, 'Arquiteto'), agent_name: null, agent_instructions: null }]
    }
    const members = runMembers({ team_id: null, team_snapshot: snapshot }, [member(5, 'Novo')])
    expect(stepTitle(delegation, graph, members)).toBe('Arquiteto')
  })

  it('run sem cópia usa os membros de hoje do time dela', () => {
    const live = [member(4, 'Dev'), member(6, 'Outro', 2)]
    expect(runMembers({ team_id: 1, team_snapshot: null }, live)).toEqual([member(4, 'Dev')])
  })
})

describe('miniRunColor', () => {
  it('selecionado fica na cor primária, mesmo já rodado', () => {
    expect(miniRunColor(true, 'ok')).toBe('var(--ant-color-primary)')
    expect(miniRunColor(true, undefined)).toBe('var(--ant-color-primary)')
  })

  it('passo que já rodou fica em textSecondary, em qualquer estado', () => {
    for (const state of ['ok', 'falhou', 'rodando', 'pausada', 'cancelada'] as const)
      expect(miniRunColor(false, state)).toBe('var(--ant-color-text-secondary)')
  })

  it('passo que não chegou e canvas sem execução ficam na borda', () => {
    expect(miniRunColor(false, 'nao_chegou')).toBe('var(--ant-color-border)')
    expect(miniRunColor(false, undefined)).toBe('var(--ant-color-border)')
  })
})

describe('miniRunShape', () => {
  it('passo que chegou fica cheio em textSecondary, sem contorno', () => {
    for (const state of ['ok', 'falhou', 'rodando', 'pausada', 'cancelada', 'recusada'] as const)
      expect(miniRunShape(false, state)).toEqual({
        fill: 'var(--ant-color-text-secondary)',
        stroke: 'none',
        strokeWidth: 0,
        dashed: false,
        ring: false
      })
  })

  it('passo que não chegou fica sem preenchimento, com contorno tracejado na borda', () => {
    for (const state of ['nao_chegou', undefined] as const)
      expect(miniRunShape(false, state)).toEqual({
        fill: 'none',
        stroke: 'var(--ant-color-border)',
        strokeWidth: 1,
        dashed: true,
        ring: false
      })
  })

  it('selecionado mantém a forma do estado na cor primária e ganha o anel', () => {
    expect(miniRunShape(true, 'ok')).toMatchObject({
      fill: 'var(--ant-color-primary)',
      dashed: false,
      ring: true
    })
    expect(miniRunShape(true, 'nao_chegou')).toMatchObject({
      fill: 'none',
      stroke: 'var(--ant-color-primary)',
      strokeWidth: 1.5,
      dashed: true,
      ring: true
    })
  })
})

describe('chamada de agente de apoio', () => {
  const member = {
    role: 'Engenheiro de backend',
    support_agents: [
      { agent_id: 7, when_to_use: 'planos', agent_name: 'Arquiteto' },
      { agent_id: 9, when_to_use: 'issues', agent_name: 'Analista de issues' }
    ]
  }
  const agents = [
    { id: 7, name: 'Arquiteto', external_name: null },
    { id: 9, name: 'Analista de issues', external_name: 'issue-analyst' }
  ]
  const use = (name: string, subagent_type: string) =>
    ({
      type: 'tool_use',
      id: 'u1',
      name,
      input: { subagent_type, description: 'planejar', prompt: 'Planeje a fila.' }
    }) as const

  it('casa pelo id local', () => {
    expect(supportAgentCall(use('Agent', 'crafytask-agent-7'), member, agents)).toEqual({
      handle: 'crafytask-agent-7',
      name: 'Arquiteto',
      instruction: 'Planeje a fila.'
    })
  })

  it('casa pelo nome do Claude Code', () => {
    expect(supportAgentCall(use('Agent', 'issue-analyst'), member, agents)?.name).toBe(
      'Analista de issues'
    )
  })

  it('sem casar, fica o nome técnico', () => {
    expect(supportAgentCall(use('Agent', 'design-reviewer'), member, agents)?.name).toBe(
      'design-reviewer'
    )
  })

  it('aceita o nome antigo Task e ignora outras tools', () => {
    expect(supportAgentCall(use('Task', 'crafytask-agent-9'), member, agents)?.name).toBe(
      'Analista de issues'
    )
    expect(supportAgentCall(use('Read', 'x'), member, agents)).toBeNull()
  })

  it('snapshot antigo sem a lista cai no nome técnico', () => {
    expect(supportAgentCall(use('Agent', 'crafytask-agent-7'), { role: 'Dev' }, agents)?.name).toBe(
      'crafytask-agent-7'
    )
  })

  const callLog = (isError: boolean, text: string, handle = 'crafytask-agent-7'): string =>
    [
      line({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'u1',
              name: 'Agent',
              input: { subagent_type: handle, prompt: 'Planeje a fila.' }
            }
          ]
        }
      }),
      line({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'u1',
              is_error: isError,
              content: [{ type: 'text', text }]
            }
          ]
        }
      })
    ].join('\n')

  it('no log, a chamada leva instrução e resposta', () => {
    expect(parseStepLog(callLog(false, 'Plano pronto.'), member, agents)).toEqual([
      {
        kind: 'agent',
        text: 'Chamou o agente de apoio Arquiteto',
        instruction: 'Planeje a fila.'
      },
      { kind: 'text', text: '← Plano pronto.' }
    ])
  })

  it('no log, a recusa vira linha própria', () => {
    const denied =
      "Agent type 'design-reviewer' has been denied by permission rule 'Agent(design-reviewer)' from cliArg."
    expect(parseStepLog(callLog(true, denied, 'design-reviewer'), member, agents)).toEqual([
      {
        kind: 'agent',
        text: 'Chamou o agente de apoio design-reviewer',
        instruction: 'Planeje a fila.'
      },
      {
        kind: 'refused',
        text: 'Recusado: design-reviewer não é agente de apoio de Engenheiro de backend, que segue com os da lista.'
      }
    ])
    expect(parseStepLog(callLog(true, "Agent type 'x' not found"), member, agents)[1].text).toBe(
      "Recusado: Agent type 'x' not found"
    )
  })

  it('falha do apoio não vira recusa', () => {
    expect(parseStepLog(callLog(true, 'Aborted'), member, agents)[1]).toEqual({
      kind: 'error',
      text: 'O agente de apoio Arquiteto falhou: Aborted'
    })
  })

  it('membro sem apoio e passo sem membro mostram a tool como antes', () => {
    expect(parseStepLog(callLog(false, 'ok'), { role: 'Dev', support_agents: [] })[0].kind).toBe(
      'tool'
    )
    expect(parseStepLog(callLog(false, 'ok'))[0].kind).toBe('tool')
  })
})

describe('stepBranch', () => {
  const at = { x: 0, y: 0 }
  const g: WorkflowGraph = {
    nodes: [
      { id: 'c', type: 'pergunta', position: at, ask: 'confirmar', prompt: 'Ok?' },
      { id: 't', type: 'pergunta', position: at, ask: 'texto', prompt: 'Qual?' }
    ],
    edges: []
  }
  it('Pergunta de confirmar segue Sim ou Não; a de texto não tem ramo', () => {
    expect(stepBranch({ node_type: 'pergunta', node_id: 'c', output: 'Não' }, g)).toBe('nao')
    expect(stepBranch({ node_type: 'pergunta', node_id: 't', output: 'sim, pode' }, g)).toBeNull()
    expect(stepBranch({ node_type: 'condicao', node_id: 'x', output: 'SIM' }, g)).toBe('sim')
  })
})
