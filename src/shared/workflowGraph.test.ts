import { describe, expect, it } from 'vitest'
import type {
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowOutputField,
  WorkflowOutputFieldType
} from './types'
import {
  canConnect,
  commandFeedsCondition,
  findLoopExit,
  graphForTeam,
  graphMemberIds,
  hasBlockingIssues,
  jsonOutputFields,
  linkProblem,
  nextStep,
  outputField,
  outputJsonSchema,
  referencedNodeFields,
  outputKey,
  referencedNodeIds,
  effectiveRunSettings,
  resolveMaxTurns,
  resolveModel,
  resolveSessionMode,
  substituteVariables,
  suggestMemberMap,
  validateWorkflowGraph,
  visibleAgentIds,
  type WorkflowGraphContext,
  type WorkflowIssue,
  type WorkflowIssueCode
} from './workflowGraph'

const at = { x: 0, y: 0 }
const inicio: WorkflowNode = { id: 'ini', type: 'inicio', position: at }
const agente = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  type: 'agente',
  position: at,
  agent_id: 1,
  prompt: 'faça',
  ...extra
})
const instrucao = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  type: 'instrucao',
  position: at,
  prompt: 'faça',
  ...extra
})
const membro = (
  id: string,
  member_id: number,
  extra: Partial<WorkflowNode> = {}
): WorkflowNode => ({
  id,
  type: 'membro',
  position: at,
  member_id,
  prompt: 'faça',
  ...extra
})
const condicao = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  type: 'condicao',
  position: at,
  condition: { type: 'regra', rule: 'contem', value: 'APROVADO' },
  ...extra
})
const fim = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id,
  type: 'fim',
  position: at,
  ...extra
})
const edge = (source: string, target: string, extra: Partial<WorkflowEdge> = {}): WorkflowEdge => ({
  id: `${source}-${extra.output ?? ''}-${target}`,
  source,
  target,
  ...extra
})

const GLOBAL: WorkflowGraphContext = { teamId: null, agentIds: [1, 2], memberIds: [] }
const TEAM: WorkflowGraphContext = { teamId: 7, agentIds: [1, 2], memberIds: [10, 11] }

// ini → exec → rev → cond(sim → fim, nao → exec, até 3×)
const REVIEW_LOOP: WorkflowGraph = {
  nodes: [inicio, agente('exec'), agente('rev'), condicao('cond'), fim('fim')],
  edges: [
    edge('ini', 'exec'),
    edge('exec', 'rev'),
    edge('rev', 'cond'),
    edge('cond', 'fim', { output: 'sim' }),
    edge('cond', 'exec', { output: 'nao', max_loops: 3 })
  ]
}

function codes(graph: WorkflowGraph, ctx = GLOBAL): WorkflowIssueCode[] {
  return validateWorkflowGraph(graph, ctx).map((i) => i.code)
}

describe('validateWorkflowGraph', () => {
  it('aceita o laço executor → revisor sem problemas', () => {
    expect(validateWorkflowGraph(REVIEW_LOOP, GLOBAL)).toEqual([])
  })

  it('exige exatamente um Início', () => {
    expect(codes({ nodes: [fim('f')], edges: [] })).toContain('inicio_ausente')
    const two = { nodes: [inicio, { ...inicio, id: 'ini2' }, fim('f')], edges: [edge('ini', 'f')] }
    expect(codes(two)).toContain('inicio_repetido')
  })

  it('erro: nó que o Início não alcança', () => {
    const g = { nodes: [inicio, agente('a'), fim('f')], edges: [edge('ini', 'f')] }
    const issues = validateWorkflowGraph(g, GLOBAL)
    expect(issues).toContainEqual(
      expect.objectContaining({ level: 'erro', code: 'no_inalcancavel', node_id: 'a' })
    )
  })

  it('erro: Agente sem agente ou com agente apagado', () => {
    const g = (a: WorkflowNode): WorkflowGraph => ({
      nodes: [inicio, a, fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'f')]
    })
    expect(codes(g(agente('a', { agent_id: null })))).toEqual(['sem_agente'])
    expect(codes(g(agente('a', { agent_id: 99 })))).toEqual(['sem_agente'])
  })

  it('erro: agente de time fora do próprio time', () => {
    const agents = [
      { id: 1, team_id: null },
      { id: 2, team_id: 7 },
      { id: 3, team_id: 8 }
    ]
    const g = (agent_id: number): WorkflowGraph => ({
      nodes: [inicio, agente('a', { agent_id }), fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'f')]
    })
    const ctx = (teamId: number | null): WorkflowGraphContext => ({
      teamId,
      agentIds: visibleAgentIds(agents, teamId),
      memberIds: []
    })
    expect(codes(g(1), ctx(null))).toEqual([])
    expect(codes(g(2), ctx(null))).toEqual(['sem_agente'])
    expect(codes(g(2), ctx(7))).toEqual([])
    expect(codes(g(3), ctx(7))).toEqual(['sem_agente'])
  })

  it('erro: Agente, Instrução ou Membro com prompt vazio', () => {
    for (const n of [agente('a', { prompt: '  ' }), instrucao('a', { prompt: '' })]) {
      const g = { nodes: [inicio, n, fim('f')], edges: [edge('ini', 'a'), edge('a', 'f')] }
      expect(codes(g)).toEqual(['prompt_vazio'])
    }
    const m = {
      nodes: [inicio, membro('a', 10, { prompt: '' }), fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'f')]
    }
    expect(codes(m, TEAM)).toEqual(['prompt_vazio'])
  })

  it('erro: max_turns que não é inteiro positivo; vazio ou positivo passa', () => {
    const g = (n: WorkflowNode, ctx = GLOBAL): string[] =>
      codes({ nodes: [inicio, n, fim('f')], edges: [edge('ini', 'a'), edge('a', 'f')] }, ctx)
    for (const bad of [0, -3, 2.5]) {
      expect(g(agente('a', { max_turns: bad }))).toEqual(['max_turns_invalido'])
      expect(g(instrucao('a', { max_turns: bad }))).toEqual(['max_turns_invalido'])
      expect(g(membro('a', 10, { max_turns: bad }), TEAM)).toEqual(['max_turns_invalido'])
    }
    expect(g(agente('a', { max_turns: 20 }))).toEqual([])
    expect(g(agente('a', { max_turns: null }))).toEqual([])
    expect(g(agente('a'))).toEqual([])
  })

  it('erro: Membro em workflow global ou de outro time', () => {
    const g = (m: WorkflowNode): WorkflowGraph => ({
      nodes: [inicio, m, fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'f')]
    })
    expect(codes(g(membro('a', 10)), GLOBAL)).toEqual(['membro_em_workflow_global'])
    expect(codes(g(membro('a', 99)), TEAM)).toEqual(['membro_fora_do_time'])
    expect(codes(g(membro('a', 10)), TEAM)).toEqual([])
  })

  it('erro: Condição sem regra, com regra incompleta ou regex inválida', () => {
    const g = (c: WorkflowNode): WorkflowGraph => ({
      nodes: [inicio, c, fim('s'), fim('n')],
      edges: [
        edge('ini', 'c'),
        edge('c', 's', { output: 'sim' }),
        edge('c', 'n', { output: 'nao' })
      ]
    })
    const bad: WorkflowNode['condition'][] = [
      undefined,
      { type: 'regra', rule: null },
      { type: 'regra', rule: 'contem', value: ' ' },
      { type: 'regra', rule: 'regex', value: '([' },
      { type: 'ia', criterion: '' }
    ]
    for (const condition of bad) {
      expect(codes(g(condicao('c', { condition })))).toEqual(['condicao_sem_regra'])
    }
    expect(codes(g(condicao('c', { condition: { type: 'ia', criterion: 'Aprovado?' } })))).toEqual(
      []
    )
    expect(codes(g(condicao('c', { condition: { type: 'regra', rule: 'falhou' } })))).toEqual([])
  })

  it('erro: Condição com saída sim ou não solta', () => {
    const g = {
      nodes: [inicio, condicao('c'), fim('s')],
      edges: [edge('ini', 'c'), edge('c', 's', { output: 'sim' })]
    }
    expect(validateWorkflowGraph(g, GLOBAL)).toEqual([
      expect.objectContaining({
        code: 'condicao_saida_solta',
        message: expect.stringContaining('não')
      })
    ])
  })

  it('erro: ciclo sem Condição (dados antigos ou MCP)', () => {
    const g = {
      nodes: [inicio, agente('a'), agente('b'), fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'b'), edge('b', 'a', { max_loops: 3 })]
    }
    expect(codes(g)).toContain('ciclo_sem_condicao')
  })

  it('erro: laço sem limite ou com limite fora de 1 a 10', () => {
    const noLimit = {
      ...REVIEW_LOOP,
      edges: REVIEW_LOOP.edges.map((e) => (e.max_loops ? { ...e, max_loops: undefined } : e))
    }
    expect(codes(noLimit)).toEqual(['laco_sem_limite'])
    for (const max_loops of [0, 11, 2.5]) {
      const g = {
        ...REVIEW_LOOP,
        edges: REVIEW_LOOP.edges.map((e) => (e.max_loops ? { ...e, max_loops } : e))
      }
      expect(codes(g)).toEqual(['laco_sem_limite'])
    }
  })

  it('erro: variável para nó inexistente', () => {
    const g = {
      nodes: [
        inicio,
        agente('a', { prompt: 'Revise {{no.ini.saida}} e {{ no.sumiu.saida }}' }),
        fim('f')
      ],
      edges: [edge('ini', 'a'), edge('a', 'f')]
    }
    expect(validateWorkflowGraph(g, GLOBAL)).toEqual([
      expect.objectContaining({ code: 'variavel_no_inexistente', node_id: 'a' })
    ])
  })

  it('erro: ligação inválida guardada (no Início, do Fim, saída repetida, nó sumido)', () => {
    const g = {
      nodes: [inicio, agente('a'), agente('b'), fim('f')],
      edges: [
        edge('ini', 'a'),
        edge('a', 'b'),
        edge('a', 'f'),
        edge('b', 'f'),
        edge('f', 'b'),
        edge('b', 'ini'),
        edge('b', 'x')
      ]
    }
    expect(codes(g).filter((c) => c === 'ligacao_invalida')).toHaveLength(4)
  })

  it('aviso: Agente ou Instrução com saída solta', () => {
    const g = { nodes: [inicio, instrucao('a'), fim('f')], edges: [edge('ini', 'a')] }
    const issues = validateWorkflowGraph(g, GLOBAL)
    expect(issues).toEqual([
      expect.objectContaining({ level: 'aviso', code: 'saida_solta', node_id: 'a' }),
      expect.objectContaining({ level: 'erro', code: 'no_inalcancavel', node_id: 'f' })
    ])
  })

  it('aviso: workflow sem Fim', () => {
    const g = { nodes: [inicio, agente('a')], edges: [edge('ini', 'a')] }
    expect(validateWorkflowGraph(g, GLOBAL)).toEqual([
      expect.objectContaining({ level: 'aviso', code: 'saida_solta' }),
      expect.objectContaining({ level: 'aviso', code: 'sem_fim' })
    ])
    expect(hasBlockingIssues(validateWorkflowGraph(g, GLOBAL))).toBe(false)
  })

  it('aviso: Continuar ou Bifurcar sem passo anterior com sessão', () => {
    const g = (a: WorkflowNode, b: WorkflowNode): WorkflowGraph => ({
      nodes: [inicio, a, b, fim('f')],
      edges: [edge('ini', 'a'), edge('a', 'b'), edge('b', 'f')]
    })
    expect(codes(g(agente('a', { session: 'continuar' }), agente('b')))).toEqual([
      'sessao_sem_anterior'
    ])
    expect(codes(g(agente('a'), instrucao('b', { session: 'bifurcar' })))).toEqual([])
    expect(codes(g(membro('a', 10, { session: 'continuar' }), membro('b', 11)), TEAM)).toEqual([])
    expect(codes(g(membro('a', 10), membro('b', 11, { session: 'bifurcar' })), TEAM)).toEqual([
      'sessao_sem_anterior'
    ])
    expect(codes(g(membro('a', 11), membro('b', 11, { session: 'bifurcar' })), TEAM)).toEqual([])
  })

  it('Continuar no nó que repete no laço não avisa', () => {
    const g = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) =>
        n.id === 'exec' ? { ...n, session: 'bifurcar' as const } : n
      )
    }
    expect(codes(g)).toEqual([])
  })
})

describe('canConnect', () => {
  const base: WorkflowGraph = {
    nodes: [inicio, agente('a'), agente('b'), condicao('c'), fim('f')],
    edges: [edge('ini', 'a')]
  }

  it('Início: sem entrada, uma saída', () => {
    expect(canConnect(base, { source: 'a', target: 'ini' })).toEqual({
      ok: false,
      reason: 'Nada liga no Início.'
    })
    expect(canConnect(base, { source: 'ini', target: 'b' })).toEqual({
      ok: true,
      loop: false,
      replaces: 'ini--a'
    })
  })

  it('Agente / Instrução: entrada aceita várias arestas, saída uma só', () => {
    const g = { ...base, edges: [edge('ini', 'a'), edge('c', 'b', { output: 'sim' })] }
    expect(canConnect(g, { source: 'a', target: 'b' })).toEqual({ ok: true, loop: false })
    expect(canConnect(g, { source: 'a', target: 'b', output: 'sim' }).ok).toBe(false)
  })

  it('Condição: duas saídas, uma aresta em cada', () => {
    const g = { ...base, edges: [edge('c', 'a', { output: 'sim' })] }
    expect(canConnect(g, { source: 'c', target: 'b' }).ok).toBe(false)
    expect(canConnect(g, { source: 'c', target: 'b', output: 'nao' })).toEqual({
      ok: true,
      loop: false
    })
    expect(canConnect(g, { source: 'c', target: 'b', output: 'sim' })).toEqual({
      ok: true,
      loop: false,
      replaces: 'c-sim-a'
    })
  })

  it('Fim: entrada aceita várias arestas, sem saída', () => {
    const g = { ...base, edges: [edge('a', 'f')] }
    expect(canConnect(g, { source: 'b', target: 'f' })).toEqual({ ok: true, loop: false })
    expect(canConnect(g, { source: 'f', target: 'b' })).toEqual({
      ok: false,
      reason: 'O Fim não tem saída.'
    })
  })

  it('recusa auto-ligação, aresta repetida e nó inexistente', () => {
    expect(canConnect(base, { source: 'a', target: 'a' }).ok).toBe(false)
    expect(canConnect(base, { source: 'ini', target: 'a' })).toEqual({
      ok: false,
      reason: 'Essa ligação já existe.'
    })
    expect(canConnect(base, { source: 'a', target: 'x' }).ok).toBe(false)
  })

  it('laço que passa por Condição é aceito e marcado', () => {
    const g = { ...REVIEW_LOOP, edges: REVIEW_LOOP.edges.slice(0, 4) }
    expect(canConnect(g, { source: 'cond', target: 'exec', output: 'nao' })).toEqual({
      ok: true,
      loop: true
    })
  })

  it('laço sem Condição é recusado', () => {
    const g = { ...base, edges: [edge('ini', 'a'), edge('a', 'b')] }
    expect(canConnect(g, { source: 'b', target: 'a' })).toEqual({
      ok: false,
      reason: 'Um laço precisa passar por uma Condição.'
    })
  })
})

describe('nextStep', () => {
  it('segue a aresta e conta as voltas do laço até pausar', () => {
    expect(nextStep(REVIEW_LOOP, 'ini', { ok: true }, {})).toEqual({
      kind: 'no',
      node_id: 'exec',
      edge_id: 'ini--exec',
      loops: {}
    })
    let loops: Record<string, number> = {}
    for (let i = 1; i <= 3; i++) {
      const step = nextStep(REVIEW_LOOP, 'cond', { ok: true, branch: 'nao' }, loops)
      expect(step).toMatchObject({ kind: 'no', node_id: 'exec' })
      if (step.kind === 'no') loops = step.loops
      expect(loops['cond-nao-exec']).toBe(i)
    }
    expect(nextStep(REVIEW_LOOP, 'cond', { ok: true, branch: 'nao' }, loops)).toEqual({
      kind: 'pausa',
      edge_id: 'cond-nao-exec'
    })
  })

  it('chega ao Fim com o resultado dele', () => {
    expect(nextStep(REVIEW_LOOP, 'cond', { ok: true, branch: 'sim' }, {})).toEqual({
      kind: 'fim',
      result: 'ok',
      node_id: 'fim'
    })
    const g = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) => (n.id === 'fim' ? fim('fim', { result: 'falhou' }) : n))
    }
    expect(nextStep(g, 'cond', { ok: true, branch: 'sim' }, {})).toMatchObject({ result: 'falhou' })
  })

  it('nó sem saída encerra com ok', () => {
    const g = { nodes: [inicio, agente('a')], edges: [edge('ini', 'a')] }
    expect(nextStep(g, 'a', { ok: true }, {})).toEqual({ kind: 'fim', result: 'ok' })
  })

  it('passo que falha encerra, a não ser que a Condição seguinte olhe o resultado', () => {
    expect(nextStep(REVIEW_LOOP, 'exec', { ok: false }, {})).toEqual({
      kind: 'fim',
      result: 'falhou'
    })
    const g = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) =>
        n.id === 'cond' ? condicao('cond', { condition: { type: 'regra', rule: 'falhou' } }) : n
      )
    }
    expect(nextStep(g, 'rev', { ok: false }, {})).toMatchObject({ kind: 'no', node_id: 'cond' })
  })

  it('Condição sem resposta sim/não falha', () => {
    expect(nextStep(REVIEW_LOOP, 'cond', { ok: false }, {})).toEqual({
      kind: 'fim',
      result: 'falhou'
    })
  })
})

describe('variáveis', () => {
  it('troca as variáveis conhecidas e deixa as desconhecidas', () => {
    const text =
      '{{entrada}} | {{anterior}} | {{task.nome}} | {{task.notas}} | {{ no.a.saida }} | {{time.nome}} | {{membro.cargo}} | {{outra}}'
    expect(
      substituteVariables(text, {
        entrada: 'E',
        anterior: 'A',
        'task.nome': 'T',
        'task.notas': 'N',
        'no.a.saida': 'S',
        'time.nome': 'Jacto',
        'membro.cargo': 'CEO'
      })
    ).toBe('E | A | T | N | S | Jacto | CEO | {{outra}}')
    expect(substituteVariables('{{task.nome}}!', {})).toBe('!')
  })

  it('lista os nós citados', () => {
    expect(referencedNodeIds('{{no.a.saida}} {{no.b-2.saida}} {{anterior}}')).toEqual(['a', 'b-2'])
  })
})

describe('resolução', () => {
  it('modelo: nó → agente → task → workflow → time → padrão', () => {
    expect(resolveModel({ node: 'opus', agent: 'sonnet', workflow: 'haiku', team: 'x' })).toBe(
      'opus'
    )
    expect(resolveModel({ node: ' ', agent: 'sonnet', workflow: 'haiku' })).toBe('sonnet')
    expect(resolveModel({ node: null, agent: null, workflow: 'haiku', team: 'x' })).toBe('haiku')
    expect(resolveModel({ team: 'claude-opus-5-5' })).toBe('claude-opus-5-5')
    expect(resolveModel({ agent: 'a', task: 't', workflow: 'w', team: 'x' })).toBe('a')
    expect(resolveModel({ agent: null, task: 't', workflow: 'w', team: 'x' })).toBe('t')
    expect(
      effectiveRunSettings({ default_model: 'w', permission_mode: null }, null, 't').model
    ).toBe('t')
    expect(resolveModel({})).toBeNull()
  })

  it('limite de turnos: o nó vence, o time cobre só o membro, e a Condição não tem', () => {
    const team = { max_step_turns: 60 }
    expect(resolveMaxTurns({ type: 'membro', max_turns: 12 }, team)).toBe(12)
    expect(resolveMaxTurns({ type: 'membro', max_turns: null }, team)).toBe(60)
    expect(resolveMaxTurns({ type: 'agente' }, team)).toBeNull()
    expect(resolveMaxTurns({ type: 'agente', max_turns: 5 }, null)).toBe(5)
    expect(resolveMaxTurns({ type: 'membro' }, { max_step_turns: null })).toBeNull()
    expect(resolveMaxTurns({ type: 'membro' }, {})).toBeNull()
    expect(resolveMaxTurns({ type: 'condicao', max_turns: 5 }, team)).toBeNull()
  })

  it('permissão e modelo efetivos: o workflow vence; vazio herda do time', () => {
    const team = { default_model: 'opus', permission_mode: 'total' }
    expect(effectiveRunSettings({ default_model: null, permission_mode: null }, team)).toEqual({
      model: 'opus',
      fullAccess: true
    })
    expect(
      effectiveRunSettings({ default_model: 'haiku', permission_mode: 'restrito' }, team)
    ).toEqual({ model: 'haiku', fullAccess: false })
    expect(effectiveRunSettings({ permission_mode: 'total' }, null)).toEqual({
      model: null,
      fullAccess: true
    })
    expect(effectiveRunSettings({}, { permission_mode: 'restrito' })).toEqual({
      model: null,
      fullAccess: false
    })
  })

  it('sessão: nó → padrão do workflow; Membro continua a própria; Condição sempre nova', () => {
    expect(resolveSessionMode(agente('a'), 'unica')).toBe('continuar')
    expect(resolveSessionMode(agente('a', { session: 'padrao' }), 'nova')).toBe('nova')
    expect(resolveSessionMode(instrucao('a', { session: 'bifurcar' }), 'unica')).toBe('bifurcar')
    expect(resolveSessionMode(membro('m', 10), 'unica')).toBe('nova')
    expect(resolveSessionMode(membro('m', 10, { session: 'continuar' }), 'nova')).toBe('continuar')
    expect(resolveSessionMode(membro('m', 10, { session: 'bifurcar' }), 'nova')).toBe('bifurcar')
    expect(resolveSessionMode(membro('m', 10, { session: 'nova' }), 'unica')).toBe('nova')
    expect(resolveSessionMode(condicao('c'), 'unica')).toBe('nova')
    expect(resolveSessionMode(membro('m', 10), 'nova', 'continuar')).toBe('continuar')
    expect(resolveSessionMode(membro('m', 10), 'unica', 'nova')).toBe('nova')
    expect(resolveSessionMode(membro('m', 10, { session: 'nova' }), 'nova', 'continuar')).toBe(
      'nova'
    )
    expect(resolveSessionMode(agente('a'), 'nova', 'continuar')).toBe('nova')
  })
})

describe('findLoopExit', () => {
  it('acha a saída da Condição que fecha o laço', () => {
    expect(findLoopExit(REVIEW_LOOP, 'cond-nao-exec')).toEqual({ node_id: 'cond', branch: 'sim' })
  })

  it('acha a Condição do laço mesmo quando a volta sai de outro nó', () => {
    // ini → exec → cond(nao → fim, sim → rev) ; rev → exec (até 2×)
    const g: WorkflowGraph = {
      nodes: [inicio, agente('exec'), condicao('cond'), agente('rev'), fim('fim')],
      edges: [
        edge('ini', 'exec'),
        edge('exec', 'cond'),
        edge('cond', 'fim', { output: 'nao' }),
        edge('cond', 'rev', { output: 'sim' }),
        edge('rev', 'exec', { max_loops: 2 })
      ]
    }
    expect(findLoopExit(g, 'rev--exec')).toEqual({ node_id: 'cond', branch: 'nao' })
  })

  it('sem saída ou aresta desconhecida devolve null', () => {
    const g: WorkflowGraph = {
      nodes: [inicio, agente('a'), condicao('cond')],
      edges: [
        edge('ini', 'a'),
        edge('a', 'cond'),
        edge('cond', 'a', { output: 'sim', max_loops: 2 }),
        edge('cond', 'a', { output: 'nao', max_loops: 2 })
      ]
    }
    expect(findLoopExit(g, 'cond-sim-a')).toBeNull()
    expect(findLoopExit(REVIEW_LOOP, 'nada')).toBeNull()
  })
})

describe('nó Pergunta', () => {
  const pergunta = (extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
    id: 'q',
    type: 'pergunta',
    position: at,
    prompt: 'Publicar {{no.a.saida}}?',
    ...extra
  })
  const confirmar = (q: WorkflowNode = pergunta()): WorkflowGraph => ({
    nodes: [inicio, agente('a'), q, fim('s'), fim('n')],
    edges: [
      edge('ini', 'a'),
      edge('a', 'q'),
      edge('q', 's', { output: 'sim' }),
      edge('q', 'n', { output: 'nao' })
    ]
  })

  it('confirmar com as duas saídas e texto com uma passam', () => {
    expect(codes(confirmar())).toEqual([])
    const texto: WorkflowGraph = {
      nodes: [inicio, pergunta({ ask: 'texto', prompt: 'Nome?' }), fim('f')],
      edges: [edge('ini', 'q'), edge('q', 'f')]
    }
    expect(codes(texto)).toEqual([])
  })

  it('pede a pergunta, as saídas Sim e Não e um prazo válido', () => {
    expect(codes(confirmar(pergunta({ prompt: '  ' })))).toEqual(['pergunta_vazia'])
    const semNao = confirmar()
    semNao.edges = semNao.edges.filter((e) => e.output !== 'nao')
    expect(codes(semNao)).toEqual(['pergunta_saida_solta', 'no_inalcancavel'])
    expect(codes(confirmar(pergunta({ deadline_minutes: 0 })))).toEqual(['prazo_invalido'])
    expect(codes(confirmar(pergunta({ deadline_minutes: 60 })))).toEqual([])
    expect(codes(confirmar(pergunta({ prompt: 'Ok {{no.x.saida}}?' })))).toEqual([
      'variavel_no_inexistente'
    ])
  })

  it('texto sem saída avisa que a execução termina depois da resposta', () => {
    const g: WorkflowGraph = {
      nodes: [inicio, pergunta({ ask: 'texto', prompt: 'Nome?' })],
      edges: [edge('ini', 'q')]
    }
    expect(validateWorkflowGraph(g, GLOBAL).map((i) => [i.code, i.level])).toEqual([
      ['saida_solta', 'aviso'],
      ['sem_fim', 'aviso']
    ])
  })

  it('canConnect: confirmar exige sim ou não; texto não aceita', () => {
    const g = confirmar()
    expect(canConnect(g, { source: 'q', target: 'a' })).toEqual({
      ok: false,
      reason: 'Escolha a saída sim ou não da Pergunta.'
    })
    const texto: WorkflowGraph = {
      ...g,
      nodes: g.nodes.map((n) => (n.id === 'q' ? { ...n, ask: 'texto' } : n))
    }
    expect(canConnect(texto, { source: 'q', target: 's', output: 'sim' }).ok).toBe(false)
  })

  it('nextStep segue o ramo da resposta', () => {
    expect(nextStep(confirmar(), 'q', { ok: true, branch: 'nao' }, {})).toEqual({
      kind: 'fim',
      result: 'ok',
      node_id: 'n'
    })
    expect(nextStep(confirmar(), 'q', { ok: true }, {})).toEqual({ kind: 'fim', result: 'falhou' })
  })
})

describe('formato da saída', () => {
  const json = (
    ...fields: [string, WorkflowOutputFieldType][]
  ): { kind: 'json'; fields: WorkflowOutputField[] } => ({
    kind: 'json',
    fields: fields.map(([name, type]) => ({ name, type }))
  })
  const line = (...steps: WorkflowNode[]): WorkflowGraph => {
    const nodes = [inicio, ...steps, fim('f')]
    return { nodes, edges: nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id)) }
  }

  it('esquema JSON com os tipos de cada campo, todos obrigatórios e nada além deles', () => {
    expect(
      outputJsonSchema(
        json(['resumo', 'texto'], ['falhas', 'numero'], ['ok', 'booleano'], ['arquivos', 'lista'])
          .fields
      )
    ).toEqual({
      type: 'object',
      properties: {
        resumo: { type: 'string' },
        falhas: { type: 'number' },
        ok: { type: 'boolean' },
        arquivos: { type: 'array', items: { type: 'string' } }
      },
      required: ['resumo', 'falhas', 'ok', 'arquivos'],
      additionalProperties: false
    })
  })

  it('só passo de trabalho com JSON e campos tem esquema', () => {
    const fields = json(['resumo', 'texto'])
    expect(jsonOutputFields(agente('a', { output: fields }))).toEqual(fields.fields)
    expect(jsonOutputFields(agente('a', { output: { ...fields, kind: 'texto' } }))).toBeNull()
    expect(jsonOutputFields(agente('a', { output: { kind: 'json', fields: [] } }))).toBeNull()
    expect(jsonOutputFields(condicao('c', { output: fields }))).toBeNull()
    expect(jsonOutputFields(agente('a'))).toBeNull()
  })

  it('lê o campo do JSON da saída: texto, número, sim ou não e lista uma por linha', () => {
    const out =
      '{"resumo":"2 falhas","falhas":2,"ok":false,"arquivos":["a.ts","b.ts"],"vazio":null}'
    expect(outputField(out, 'resumo')).toBe('2 falhas')
    expect(outputField(out, 'falhas')).toBe('2')
    expect(outputField(out, 'ok')).toBe('false')
    expect(outputField(out, 'arquivos')).toBe('a.ts\nb.ts')
    expect(outputField(out, 'vazio')).toBe('')
    expect(outputField(out, 'outro')).toBe('')
    expect(outputField(out, 'constructor')).toBe('')
    expect(outputField('texto solto', 'resumo')).toBe('')
    expect(outputField('[1,2]', 'resumo')).toBe('')
  })

  it('{{no.<id>.saida.<campo>}} troca pelo campo; {{no.<id>.saida}} segue com a saída inteira', () => {
    const values = { 'no.rev.saida': '{"veredito":"APROVADO","notas":["ok"]}' }
    expect(
      substituteVariables(
        '{{no.rev.saida.veredito}} | {{no.rev.saida.notas}} | {{no.rev.saida}}',
        values
      )
    ).toBe('APROVADO | ok | {"veredito":"APROVADO","notas":["ok"]}')
    expect(substituteVariables('{{no.x.saida.campo}}', values)).toBe('')
    expect(referencedNodeIds('{{no.rev.saida.veredito}} {{no.a.saida}}')).toEqual(['rev', 'a'])
    expect(referencedNodeFields('{{no.rev.saida.veredito}} {{no.a.saida}}')).toEqual([
      { id: 'rev', field: 'veredito' }
    ])
  })

  it('erro: JSON sem campo, campo com nome inválido ou repetido', () => {
    const issue = (output: WorkflowNode['output']): WorkflowIssueCode[] =>
      codes(line(agente('a', { output })))
    expect(issue(json(['resumo', 'texto']))).toEqual([])
    expect(issue({ kind: 'json', fields: [] })).toEqual(['saida_json_invalida'])
    expect(issue({ kind: 'json' })).toEqual(['saida_json_invalida'])
    expect(issue(json(['Resumo', 'texto']))).toEqual(['saida_json_invalida'])
    expect(issue(json(['1a', 'texto']))).toEqual(['saida_json_invalida'])
    expect(issue(json(['a', 'texto'], ['a', 'numero']))).toEqual(['saida_json_invalida'])
    expect(issue({ kind: 'texto', fields: [{ name: 'X', type: 'texto' }] })).toEqual([])
  })

  it('aviso: variável de campo que o nó não devolve em JSON', () => {
    const rev = agente('rev', { output: json(['veredito', 'texto']) })
    expect(codes(line(rev, instrucao('b', { prompt: '{{no.rev.saida.veredito}}' })))).toEqual([])
    expect(codes(line(rev, instrucao('b', { prompt: '{{no.rev.saida.nota}}' })))).toEqual([
      'variavel_campo_inexistente'
    ])
    expect(
      codes(line(agente('rev'), instrucao('b', { prompt: '{{no.rev.saida.veredito}}' })))
    ).toEqual(['variavel_campo_inexistente'])
  })

  it('erro: Condição por regra que lê campo com nome inválido', () => {
    const g = (field: string): WorkflowGraph => ({
      nodes: [
        inicio,
        agente('a', { output: json(['veredito', 'texto']) }),
        condicao('c', { condition: { type: 'regra', rule: 'contem', value: 'x', field } }),
        fim('s'),
        fim('n')
      ],
      edges: [
        edge('ini', 'a'),
        edge('a', 'c'),
        edge('c', 's', { output: 'sim' }),
        edge('c', 'n', { output: 'nao' })
      ]
    })
    expect(codes(g('veredito'))).toEqual([])
    expect(codes(g('Veredito'))).toEqual(['condicao_sem_regra'])
  })

  describe('Condição por regra depois de passo com saída JSON', () => {
    const veredito = json(['veredito', 'texto'])
    const after = (
      source: WorkflowNode,
      condition: WorkflowNode['condition'],
      between: WorkflowNode[] = []
    ): WorkflowIssue[] => {
      const chain = [source, ...between, condicao('c', { condition })]
      return validateWorkflowGraph(
        {
          nodes: [inicio, ...chain, fim('s'), fim('n')],
          edges: [
            edge('ini', chain[0].id),
            ...chain
              .slice(1)
              .map((n, i) => edge(chain[i].id, n.id, { output: i ? 'nao' : undefined })),
            ...between.map((n) => edge(n.id, 's', { id: `${n.id}-s`, output: 'sim' })),
            edge('c', 's', { output: 'sim' }),
            edge('c', 'n', { output: 'nao' })
          ]
        },
        GLOBAL
      )
    }
    const rule = (rule: 'contem' | 'regex', field?: string): WorkflowNode['condition'] => ({
      type: 'regra',
      rule,
      value: '^APROVADO',
      field
    })

    it('campo que o passo declara passa, em contem e em regex', () => {
      const rev = agente('rev', { output: veredito })
      expect(after(rev, rule('contem', 'veredito'))).toEqual([])
      expect(after(rev, rule('regex', 'veredito'))).toEqual([])
    })

    it('erro: campo que o passo de origem não declara, ou passo sem saída JSON', () => {
      const issues = after(
        agente('rev', { title: 'Revisão', output: veredito }),
        rule('regex', 'nota')
      )
      expect(issues).toEqual([
        {
          level: 'erro',
          code: 'condicao_campo_inexistente',
          node_id: 'c',
          message:
            'Condição: lê o campo "nota", que Revisão não devolve em JSON. A saída "sim" nunca seria escolhida.'
        }
      ])
      expect(after(agente('rev'), rule('contem', 'veredito')).map((i) => i.code)).toEqual([
        'condicao_campo_inexistente'
      ])
    })

    it('aviso: regra sem campo lendo o JSON inteiro', () => {
      const issues = after(agente('rev', { title: 'Revisão', output: veredito }), rule('regex'))
      expect(issues).toEqual([
        {
          level: 'aviso',
          code: 'condicao_sem_campo',
          node_id: 'c',
          message:
            'Condição: Revisão devolve JSON e a regra lê o JSON inteiro. Escolha o campo que a Condição lê.'
        }
      ])
      expect(after(agente('rev', { output: veredito }), rule('contem')).map((i) => i.code)).toEqual(
        ['condicao_sem_campo']
      )
    })

    it('saída em texto sem campo e regras deu_certo/falhou não avisam', () => {
      expect(after(agente('rev'), rule('regex'))).toEqual([])
      const rev = agente('rev', { output: veredito })
      expect(after(rev, { type: 'regra', rule: 'deu_certo' })).toEqual([])
      expect(after(rev, { type: 'regra', rule: 'falhou' })).toEqual([])
    })

    it('atravessa outra Condição até o passo que gerou a saída', () => {
      const first = condicao('c0', { condition: { type: 'regra', rule: 'deu_certo' } })
      const rev = agente('rev', { output: veredito })
      expect(after(rev, rule('regex', 'veredito'), [first])).toEqual([])
      expect(after(rev, rule('regex', 'nota'), [first]).map((i) => i.code)).toEqual([
        'condicao_campo_inexistente'
      ])
      expect(after(rev, rule('regex'), [first]).map((i) => i.code)).toEqual(['condicao_sem_campo'])
    })
  })
})

describe('nó Comando', () => {
  const comando = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode => ({
    id,
    type: 'comando',
    position: at,
    command: 'npm test',
    ...extra
  })
  const com = (node: WorkflowNode, extra: WorkflowNode[] = []): WorkflowGraph => ({
    nodes: [inicio, node, fim('f'), ...extra],
    edges: [edge('ini', node.id), edge(node.id, 'f')]
  })
  const issue = (g: WorkflowGraph, code: WorkflowIssueCode): string | undefined =>
    validateWorkflowGraph(g, GLOBAL).find((i) => i.code === code)?.message

  it('comando completo não tem problema', () => {
    expect(validateWorkflowGraph(com(comando('t', { timeout_minutes: 120 })), GLOBAL)).toEqual([])
  })

  it('erro: comando vazio', () => {
    expect(issue(com(comando('t', { command: '  ' })), 'comando_vazio')).toBe(
      'Comando: escreva o comando.'
    )
  })

  it('aviso: comando destrutivo para a execução e pede confirmação', () => {
    const g = com(comando('t', { title: 'Limpar', command: 'rm -rf dist && npm run build' }))
    expect(issue(g, 'comando_destrutivo')).toBe(
      'Limpar: comando que apaga ou reescreve, a execução para aqui e pede sua confirmação.'
    )
    expect(hasBlockingIssues(validateWorkflowGraph(g, GLOBAL))).toBe(false)
  })

  it.each([0, 121, 1.5])('erro: tempo limite %s fora de 1 a 120 minutos', (timeout_minutes) => {
    expect(codes(com(comando('t', { timeout_minutes })))).toContain('tempo_limite_invalido')
  })

  it('erro: nome da saída fora do padrão ou repetido', () => {
    expect(codes(com(comando('t', { output_var: 'Saída Testes' })))).toContain('saida_invalida')
    expect(codes(com(comando('t', { output_var: 'a' }), [agente('a')]))).toContain('saida_repetida')
    expect(
      codes(com(comando('t', { output_var: 'x' }), [comando('u', { output_var: 'x' })]))
    ).toContain('saida_repetida')
  })

  it('a variável aceita o nome da saída do Comando', () => {
    const g = com(comando('t', { output_var: 'suite' }), [
      agente('a', { prompt: '{{no.suite.saida}}' })
    ])
    g.edges = [edge('ini', 't'), edge('t', 'a'), edge('a', 'f')]
    expect(codes(g)).not.toContain('variavel_no_inexistente')
    expect(outputKey(g.nodes[1])).toBe('suite')
    expect(outputKey(comando('t'))).toBe('t')
    expect(outputKey(agente('a', { output_var: 'x' }))).toBe('a')
  })

  it('aviso: saída solta', () => {
    const g: WorkflowGraph = { nodes: [inicio, comando('t'), fim('f')], edges: [edge('ini', 't')] }
    expect(codes(g)).toContain('saida_solta')
  })

  it('falha seguida de Condição (de qualquer tipo) segue para ela; sem Condição, encerra', () => {
    const g: WorkflowGraph = {
      nodes: [
        inicio,
        comando('t'),
        condicao('c', { condition: { type: 'ia', criterion: 'ok?' } }),
        fim('f')
      ],
      edges: [
        edge('ini', 't'),
        edge('t', 'c'),
        edge('c', 'f', { output: 'sim' }),
        edge('c', 't', { output: 'nao', max_loops: 2 })
      ]
    }
    expect(commandFeedsCondition(g, 't')).toBe(true)
    expect(nextStep(g, 't', { ok: false }, {})).toMatchObject({ kind: 'no', node_id: 'c' })
    expect(commandFeedsCondition(com(comando('t')), 't')).toBe(false)
    expect(nextStep(com(comando('t')), 't', { ok: false }, {})).toEqual({
      kind: 'fim',
      result: 'falhou'
    })
    const agent: WorkflowGraph = {
      ...g,
      nodes: g.nodes.map((n) => (n.id === 't' ? agente('t') : n))
    }
    expect(commandFeedsCondition(agent, 't')).toBe(false)
  })
})

describe('workflow usado por outro time', () => {
  const shared: WorkflowGraph = {
    nodes: [inicio, membro('a', 1), membro('b', 2), membro('c', 1), agente('d'), fim('fim')],
    edges: [edge('ini', 'a')]
  }

  it('graphForTeam troca só os nós Membro e não muda o grafo original', () => {
    const before = structuredClone(shared)
    const translated = graphForTeam(shared, { 1: 11, 2: 12 })
    expect(translated.nodes.map((n) => n.member_id)).toEqual([
      undefined,
      11,
      12,
      11,
      undefined,
      undefined
    ])
    expect(translated.edges).toEqual(before.edges)
    expect(shared).toEqual(before)
    expect(graphMemberIds(shared)).toEqual([1, 2])
  })

  it('membro sem par não fica apontando para o time dono', () => {
    expect(graphForTeam(shared, { 1: 11 }).nodes[2].member_id).toBeNull()
  })

  it('linkProblem aponta membro sem par e membro de outro time, pelo cargo', () => {
    const roles = new Map([
      [1, 'Dev'],
      [2, 'QA']
    ])
    expect(linkProblem(shared, { 1: 11 }, [11, 12], roles)).toBe('falta ligar «QA»')
    expect(linkProblem(shared, { 1: 11, 2: 99 }, [11, 12], roles)).toBe(
      '«QA» está ligado a quem não é membro do time'
    )
    expect(linkProblem(shared, { 1: 11, 2: 11, 7: 99 }, [11, 12], roles)).toBeNull()
  })

  const person = (
    id: number,
    role: string,
    agent_id: number | null = null
  ): { id: number; role: string; agent_id: number | null } => ({ id, role, agent_id })

  it('suggestMemberMap casa por agente, depois por cargo, e deixa o resto sem par', () => {
    const owner = [person(1, 'Dev', 5), person(2, 'QA', 6), person(3, 'Designer')]
    const team = [person(12, ' qa  '), person(11, 'Engenheiro', 5), person(13, 'Outro')]
    expect(suggestMemberMap(owner, team)).toEqual({ 1: 11, 2: 12 })
  })

  it('suggestMemberMap não repete membro com dois candidatos, e repete quando só há um', () => {
    const owner = [person(1, 'Dev', 5), person(2, 'Revisor', 5)]
    expect(suggestMemberMap(owner, [person(11, 'X', 5), person(12, 'Y', 5)])).toEqual({
      1: 11,
      2: 12
    })
    expect(suggestMemberMap(owner, [person(11, 'X', 5), person(12, 'Revisor')])).toEqual({
      1: 11,
      2: 12
    })
    expect(suggestMemberMap(owner, [person(11, 'X', 5)])).toEqual({ 1: 11, 2: 11 })
  })
})
