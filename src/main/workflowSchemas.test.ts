import { describe, expect, it } from 'vitest'
import {
  CREATE_AGENT,
  CREATE_MEMBER,
  CREATE_TEAM,
  CREATE_WORKFLOW,
  DELIVERY_RESUME,
  DELIVERY_RESUME_OPTIONS,
  RESUME_ACTION,
  RUN_FILTERS,
  START_DELIVERY,
  TEAM_ORG,
  UPDATE_TEAM,
  UPDATE_WORKFLOW,
  WORKFLOW_GRAPH,
  parseInput
} from './workflowSchemas'

const graph = {
  nodes: [
    { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } },
    { id: 'a', type: 'agente', position: { x: 1, y: 0 }, agent_id: 2, session: 'nova' },
    {
      id: 'c',
      type: 'condicao',
      position: { x: 2, y: 0 },
      condition: { type: 'regra', rule: 'contem', value: 'ok' }
    },
    { id: 'f', type: 'fim', position: { x: 3, y: 0 }, result: 'ok' }
  ],
  edges: [
    { id: 'e1', source: 'inicio', target: 'a' },
    { id: 'e2', source: 'c', target: 'a', output: 'nao', max_loops: 3 }
  ]
}

describe('workflowSchemas', () => {
  it('aceita um grafo bem formado', () => {
    expect(parseInput(WORKFLOW_GRAPH, graph)).toEqual(graph)
  })

  it('recusa nó de tipo desconhecido e diz onde', () => {
    const bad = { ...graph, nodes: [{ id: 'x', type: 'robo', position: { x: 0, y: 0 } }] }
    expect(() => parseInput(WORKFLOW_GRAPH, bad)).toThrow(/em nodes\.0\.type/)
  })

  it('aceita o nó Pergunta com tipo de resposta e prazo, e recusa prazo fora da faixa', () => {
    const q = { id: 'q', type: 'pergunta', position: { x: 0, y: 0 }, prompt: 'Ok?' }
    const ok = { nodes: [{ ...q, ask: 'texto', deadline_minutes: 60 }], edges: [] }
    expect(parseInput(WORKFLOW_GRAPH, ok)).toEqual(ok)
    const bad = { nodes: [{ ...q, deadline_minutes: 0 }], edges: [] }
    expect(() => parseInput(WORKFLOW_GRAPH, bad)).toThrow(/deadline_minutes/)
  })

  it('guarda o max_turns do nó ao salvar, e recusa o que não é inteiro positivo', () => {
    const a = { id: 'a', type: 'agente', position: { x: 0, y: 0 }, prompt: 'faça', max_turns: 8 }
    const ok = { nodes: [a, { ...a, id: 'b', max_turns: null }], edges: [] }
    expect(parseInput(WORKFLOW_GRAPH, ok)).toEqual(ok)
    for (const max_turns of [0, 1.5, '8']) {
      const bad = { nodes: [{ ...a, max_turns }], edges: [] }
      expect(() => parseInput(WORKFLOW_GRAPH, bad)).toThrow(/nodes\.0\.max_turns/)
    }
  })

  it('guarda o esforço do nó ao salvar, e recusa valor fora de baixo, médio e alto', () => {
    const a = { id: 'a', type: 'agente', position: { x: 0, y: 0 }, prompt: 'faça', effort: 'baixo' }
    const ok = {
      nodes: [
        a,
        { ...a, id: 'b', effort: 'medio' },
        { ...a, id: 'c', effort: 'alto' },
        { ...a, id: 'd', effort: null }
      ],
      edges: []
    }
    expect(parseInput(WORKFLOW_GRAPH, ok)).toEqual(ok)
    for (const effort of ['low', 'padrao', 'max', 1]) {
      const bad = { nodes: [{ ...a, effort }], edges: [] }
      expect(() => parseInput(WORKFLOW_GRAPH, bad)).toThrow(/nodes\.0\.effort/)
    }
  })

  it('guarda o formato da saída e o campo da condição; recusa tipo desconhecido e campos demais', () => {
    const a = {
      id: 'a',
      type: 'agente',
      position: { x: 0, y: 0 },
      prompt: 'faça',
      output: { kind: 'json', fields: [{ name: 'veredito', type: 'texto' }] }
    }
    const c = {
      id: 'c',
      type: 'condicao',
      position: { x: 0, y: 0 },
      condition: { type: 'regra', rule: 'contem', value: 'OK', field: 'veredito' }
    }
    const ok = { nodes: [a, { ...a, id: 'b', output: { kind: 'texto' } }, c], edges: [] }
    expect(parseInput(WORKFLOW_GRAPH, ok)).toEqual(ok)
    const bad = (output: unknown): unknown => ({ nodes: [{ ...a, output }], edges: [] })
    expect(() => parseInput(WORKFLOW_GRAPH, bad({ kind: 'xml' }))).toThrow(/nodes\.0\.output/)
    expect(() =>
      parseInput(WORKFLOW_GRAPH, bad({ kind: 'json', fields: [{ name: 'a', type: 'data' }] }))
    ).toThrow(/nodes\.0\.output/)
    const many = Array.from({ length: 21 }, (_, i) => ({ name: `c${i}`, type: 'texto' }))
    expect(() => parseInput(WORKFLOW_GRAPH, bad({ kind: 'json', fields: many }))).toThrow(
      /nodes\.0\.output/
    )
  })

  it('recusa laço acima do limite', () => {
    const bad = { ...graph, edges: [{ id: 'e', source: 'c', target: 'a', max_loops: 99 }] }
    expect(() => parseInput(WORKFLOW_GRAPH, bad)).toThrow(/edges\.0\.max_loops/)
  })

  it('recusa id de nó ou de ligação repetido', () => {
    const twin = {
      ...graph,
      nodes: [...graph.nodes, { ...graph.nodes[1], position: { x: 9, y: 9 } }]
    }
    expect(() => parseInput(WORKFLOW_GRAPH, twin)).toThrow(/nodes.*"a"/)
    const twinEdge = { ...graph, edges: [...graph.edges, { ...graph.edges[0], target: 'c' }] }
    expect(() => parseInput(WORKFLOW_GRAPH, twinEdge)).toThrow(/edges.*"e1"/)
  })

  it('recusa grafo grande demais', () => {
    const nodes = Array.from({ length: 501 }, (_, i) => ({
      id: `n${i}`,
      type: 'instrucao',
      position: { x: i, y: 0 }
    }))
    expect(() => parseInput(WORKFLOW_GRAPH, { nodes, edges: [] })).toThrow(/nodes/)
    const edges = Array.from({ length: 2001 }, (_, i) => ({
      id: `e${i}`,
      source: 'a',
      target: 'c'
    }))
    expect(() => parseInput(WORKFLOW_GRAPH, { nodes: graph.nodes, edges })).toThrow(/edges/)
  })

  it('pasta de trabalho só absoluta', () => {
    expect(parseInput(UPDATE_WORKFLOW, { working_dir: '/home/x' })).toEqual({
      working_dir: '/home/x'
    })
    expect(parseInput(UPDATE_TEAM, { working_dir: null })).toEqual({ working_dir: null })
    for (const dir of ['src', './src', '~/Code']) {
      expect(() => parseInput(UPDATE_WORKFLOW, { working_dir: dir })).toThrow(/working_dir/)
      expect(() => parseInput(CREATE_TEAM, { name: 'T', working_dir: dir })).toThrow(/working_dir/)
    }
  })

  it('limite de turnos do time: inteiro de 1 a 500, ou vazio', () => {
    for (const max_step_turns of [60, null]) {
      expect(parseInput(UPDATE_TEAM, { max_step_turns })).toEqual({ max_step_turns })
    }
    for (const max_step_turns of [0, 1.5, 501, '60']) {
      expect(() => parseInput(UPDATE_TEAM, { max_step_turns })).toThrow(/max_step_turns/)
    }
  })

  it('recusa ferramenta permitida que começa com "-"', () => {
    expect(parseInput(CREATE_AGENT, { name: 'A', allowed_tools: ['Read'] })).toMatchObject({
      allowed_tools: ['Read']
    })
    for (const tool of ['--dangerously-skip-permissions', ' -p']) {
      expect(() => parseInput(CREATE_AGENT, { name: 'A', allowed_tools: [tool] })).toThrow(
        /allowed_tools/
      )
    }
  })

  it('ferramentas permitidas do workflow: regra com origem, string antiga, "-" e repetida', () => {
    const origin = { run_id: 57, feed_item_id: 18, at: '2026-12-10 14:10:00' }
    expect(
      parseInput(UPDATE_WORKFLOW, {
        allowed_tools: [{ rule: 'Bash(npm test:*)', origin }, ' WebSearch ']
      })
    ).toEqual({ allowed_tools: [{ rule: 'Bash(npm test:*)', origin }, { rule: 'WebSearch' }] })
    for (const allowed_tools of [
      [{ rule: '-p' }],
      ['--dangerously-skip-permissions'],
      ['WebSearch', { rule: 'WebSearch ' }],
      [{ rule: 'Read', origin: { run_id: 0, feed_item_id: 1, at: 'x' } }]
    ]) {
      expect(() => parseInput(UPDATE_WORKFLOW, { allowed_tools })).toThrow(/allowed_tools/)
    }
  })

  it('valida permission_mode e session_mode do workflow', () => {
    expect(parseInput(CREATE_WORKFLOW, { name: ' W ', permission_mode: 'total' })).toMatchObject({
      name: 'W',
      permission_mode: 'total'
    })
    expect(parseInput(UPDATE_WORKFLOW, { permission_mode: null })).toEqual({
      permission_mode: null
    })
    expect(() => parseInput(UPDATE_WORKFLOW, { permission_mode: 'bypass' })).toThrow(
      /permission_mode/
    )
    expect(() => parseInput(CREATE_WORKFLOW, { name: 'W', session_mode: 'x' })).toThrow(
      /session_mode/
    )
    expect(() => parseInput(CREATE_WORKFLOW, { name: '  ' })).toThrow(/name/)
  })

  it('lean_steps do workflow: booleano opcional', () => {
    expect(parseInput(CREATE_WORKFLOW, { name: 'W', lean_steps: false })).toMatchObject({
      lean_steps: false
    })
    expect(parseInput(CREATE_WORKFLOW, { name: 'W' })).not.toHaveProperty('lean_steps')
    expect(parseInput(UPDATE_WORKFLOW, { lean_steps: true })).toEqual({ lean_steps: true })
    expect(() => parseInput(CREATE_WORKFLOW, { name: 'W', lean_steps: 'sim' })).toThrow(
      /lean_steps/
    )
  })

  it.each(['helper_agents', 'step_toolset', 'short_output'])(
    '%s do workflow: booleano opcional',
    (key) => {
      expect(parseInput(CREATE_WORKFLOW, { name: 'W', [key]: false })).toMatchObject({
        [key]: false
      })
      expect(parseInput(CREATE_WORKFLOW, { name: 'W' })).not.toHaveProperty(key)
      expect(parseInput(UPDATE_WORKFLOW, { [key]: true })).toEqual({ [key]: true })
      expect(() => parseInput(CREATE_WORKFLOW, { name: 'W', [key]: 'sim' })).toThrow(key)
    }
  )

  it('member_session_mode do workflow: nova ou continuar', () => {
    expect(
      parseInput(CREATE_WORKFLOW, { name: 'W', member_session_mode: 'continuar' })
    ).toMatchObject({ member_session_mode: 'continuar' })
    expect(parseInput(CREATE_WORKFLOW, { name: 'W' })).not.toHaveProperty('member_session_mode')
    expect(parseInput(UPDATE_WORKFLOW, { member_session_mode: 'nova' })).toEqual({
      member_session_mode: 'nova'
    })
    expect(() =>
      parseInput(CREATE_WORKFLOW, { name: 'W', member_session_mode: 'bifurcar' })
    ).toThrow(/member_session_mode/)
  })

  it('valida estados no filtro e a ação do laço', () => {
    expect(parseInput(RUN_FILTERS, { status: ['fila', 'ok'] })).toEqual({ status: ['fila', 'ok'] })
    expect(() => parseInput(RUN_FILTERS, { status: ['parada'] })).toThrow(/status\.0/)
    expect(parseInput(RUN_FILTERS, { ids: [3, 4] })).toEqual({ ids: [3, 4] })
    expect(parseInput(RESUME_ACTION, { type: 'continuar', loops: 2 })).toEqual({
      type: 'continuar',
      loops: 2
    })
    expect(() => parseInput(RESUME_ACTION, { type: 'continuar', loops: 0 })).toThrow(/loops/)
    expect(() => parseInput(RESUME_ACTION, { type: 'pular' })).toThrow()
  })

  it('valida os agentes de apoio do membro: até 8 e quando usar até 300 caracteres', () => {
    const support = (n: number, text = ''): { agent_id: number; when_to_use: string }[] =>
      Array.from({ length: n }, (_, i) => ({ agent_id: i + 1, when_to_use: text }))
    const member = {
      id: -1,
      role: 'Dev',
      responsibility: '',
      agent_id: null,
      reports_to_member_id: null,
      can_delegate: false,
      iterative: false,
      pos_x: 0,
      pos_y: 0,
      workflow_ids: []
    }
    expect(CREATE_MEMBER.safeParse({ team_id: 1, role: 'Dev' }).success).toBe(true)
    expect(
      CREATE_MEMBER.safeParse({ team_id: 1, role: 'Dev', support_agents: support(8) }).success
    ).toBe(true)
    expect(
      CREATE_MEMBER.safeParse({ team_id: 1, role: 'Dev', support_agents: support(9) }).success
    ).toBe(false)
    expect(
      CREATE_MEMBER.safeParse({
        team_id: 1,
        role: 'Dev',
        support_agents: support(1, 'x'.repeat(301))
      }).success
    ).toBe(false)
    expect(TEAM_ORG.safeParse([{ ...member, support_agents: support(2, 'revisar') }]).success).toBe(
      true
    )
    expect(TEAM_ORG.safeParse([{ ...member, support_agents: support(9) }]).success).toBe(false)
  })

  it('valida a entrada da entrega de projeto', () => {
    const start = {
      project_id: 1,
      target: { kind: 'team', id: 2 },
      plan_first: false,
      budget_usd: null,
      confirmed_dirs: []
    }
    expect(START_DELIVERY.safeParse(start).success).toBe(true)
    expect(START_DELIVERY.safeParse({ ...start, budget_usd: 0 }).success).toBe(false)
    expect(START_DELIVERY.safeParse({ ...start, target: { kind: 'agente', id: 2 } }).success).toBe(
      false
    )
    expect(START_DELIVERY.safeParse({ ...start, confirmed_dirs: [''] }).success).toBe(false)
    expect(START_DELIVERY.safeParse({ ...start, confirmed_dirs: undefined }).success).toBe(false)
    expect(DELIVERY_RESUME.safeParse('pular').success).toBe(true)
    expect(DELIVERY_RESUME.safeParse('refazer').success).toBe(false)
    expect(DELIVERY_RESUME_OPTIONS.safeParse({}).success).toBe(true)
    expect(DELIVERY_RESUME_OPTIONS.safeParse({ budget_usd: -1 }).success).toBe(false)
  })
})
