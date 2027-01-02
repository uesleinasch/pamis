import { describe, expect, it } from 'vitest'
import type { Agent, TeamMember, WorkflowGraph, WorkflowNode } from '@shared/types'
import {
  PASTE_OFFSET,
  addSkill,
  supportSkills,
  arrangeGraph,
  conditionText,
  connect,
  copySelection,
  createNode,
  markCopies,
  effectiveModel,
  pasteClip,
  reconnect,
  reconnectRefusal,
  removeSelection,
  selectNodes,
  splitExtras,
  stepSessions,
  setQuestionAsk,
  deadlineText,
  freeSpot,
  freeFieldName,
  suggestModel,
  tuningText
} from './workflowEditor'

const at = { x: 0, y: 0 }
const node = (
  id: string,
  type: WorkflowNode['type'],
  extra: Partial<WorkflowNode> = {}
): WorkflowNode => ({
  id,
  type,
  position: at,
  ...extra
})

const graph = (): WorkflowGraph => ({
  nodes: [
    node('inicio', 'inicio'),
    node('exec', 'agente', { agent_id: 1, prompt: 'faça', position: { x: 100, y: 0 } }),
    node('rev', 'agente', { agent_id: 2, prompt: 'revise', position: { x: 200, y: 0 } }),
    node('cond', 'condicao', { condition: { type: 'regra', rule: 'deu_certo' } }),
    node('fim', 'fim')
  ],
  edges: [
    { id: 'e1', source: 'inicio', target: 'exec' },
    { id: 'e2', source: 'exec', target: 'rev' },
    { id: 'e3', source: 'rev', target: 'cond' },
    { id: 'e4', source: 'cond', target: 'fim', output: 'sim' }
  ]
})

describe('createNode', () => {
  it('gera id livre e encaixa na grade', () => {
    const n = createNode(graph(), { kind: 'node', type: 'fim' }, { x: 21, y: 9 })
    expect(n).toMatchObject({ id: 'n6', type: 'fim', result: 'ok', position: { x: 16, y: 16 } })
  })

  it('nó de agente da paleta já vem com o agente e o nome', () => {
    const n = createNode(graph(), { kind: 'agent', id: 3 }, at, 'Revisor')
    expect(n).toMatchObject({ type: 'agente', agent_id: 3, title: 'Revisor', prompt: '' })
  })
})

describe('connect', () => {
  it('laço pela Condição ganha o limite padrão', () => {
    const r = connect(graph(), { source: 'cond', target: 'exec', output: 'nao' })
    expect('graph' in r && r.loop).toBe(true)
    if ('graph' in r) expect(r.graph.edges.at(-1)).toMatchObject({ output: 'nao', max_loops: 3 })
  })

  it('recusa ligar no Início e troca o destino de uma saída já ligada', () => {
    expect(connect(graph(), { source: 'exec', target: 'inicio' })).toEqual({
      error: 'Nada liga no Início.'
    })
    const r = connect(graph(), { source: 'exec', target: 'fim' })
    if (!('graph' in r)) throw new Error(r.error)
    expect(r.graph.edges.filter((e) => e.source === 'exec').map((e) => e.target)).toEqual(['fim'])
  })
})
describe('reconnect', () => {
  it('troca o destino e mantém o id e a saída', () => {
    const r = reconnect(graph(), 'e4', 'rev')
    expect(r).toMatchObject({ newLoop: true })
    if ('graph' in r)
      expect(r.graph.edges.find((e) => e.id === 'e4')).toEqual({
        id: 'e4',
        source: 'cond',
        target: 'rev',
        output: 'sim',
        max_loops: 3
      })
  })

  it('mantém o limite de um laço que continua laço e tira o de quem deixa de ser', () => {
    const looped = reconnect(graph(), 'e4', 'rev')
    if (!('graph' in looped)) throw new Error('esperava grafo')
    const g = {
      ...looped.graph,
      edges: looped.graph.edges.map((e) => (e.id === 'e4' ? { ...e, max_loops: 7 } : e))
    }
    const again = reconnect(g, 'e4', 'exec')
    expect(again).toMatchObject({ newLoop: false })
    if ('graph' in again) expect(again.graph.edges.find((e) => e.id === 'e4')?.max_loops).toBe(7)
    const out = reconnect(g, 'e4', 'fim')
    if ('graph' in out)
      expect(out.graph.edges.find((e) => e.id === 'e4')).not.toHaveProperty('max_loops')
  })

  it('recusa Início, o próprio nó e laço sem Condição', () => {
    expect(reconnect(graph(), 'e2', 'inicio')).toEqual({ error: 'Nada liga no Início.' })
    expect(reconnect(graph(), 'e2', 'exec')).toEqual({ error: 'Um nó não liga nele mesmo.' })
    expect(reconnect(graph(), 'e3', 'exec')).toEqual({
      error: 'Um laço precisa passar por uma Condição.'
    })
  })

  it('aceita o laço quando um dos caminhos passa por uma Condição', () => {
    const g = graph()
    g.edges.push({ id: 'e5', source: 'exec', target: 'cond' })
    g.edges.push({ id: 'e6', source: 'cond', target: 'rev', output: 'nao' })
    expect(reconnectRefusal(g, g.edges[2], 'exec')).toBeNull()
  })

  it('mesmo destino não muda nada nem dá erro', () => {
    const g = graph()
    expect(reconnect(g, 'e2', 'rev')).toEqual({ graph: g, newLoop: false })
    expect(reconnectRefusal(g, g.edges[1], 'rev')).toBeNull()
  })
})

describe('removeSelection', () => {
  it('apaga o nó com as ligações e mantém o Início', () => {
    const g = removeSelection(graph(), { kind: 'node', id: 'rev' })
    expect(g.nodes.map((n) => n.id)).not.toContain('rev')
    expect(g.edges.map((e) => e.id)).toEqual(['e1', 'e4'])
    expect(removeSelection(graph(), { kind: 'node', id: 'inicio' }).nodes).toHaveLength(5)
  })

  it('apaga vários nós de uma vez sem levar o Início', () => {
    const g = graph()
    const all = selectNodes(g.nodes.map((n) => n.id))
    expect(all).toMatchObject({ kind: 'nodes' })
    const left = removeSelection(g, all)
    expect(left.nodes.map((n) => n.id)).toEqual(['inicio'])
    expect(left.edges).toEqual([])
  })
})

describe('copySelection e pasteClip', () => {
  it('copia os nós escolhidos com as ligações entre eles, sem o Início', () => {
    const clip = copySelection(graph(), { kind: 'nodes', ids: ['inicio', 'exec', 'rev'] })
    expect(clip?.nodes.map((n) => n.id)).toEqual(['exec', 'rev'])
    expect(clip?.edges.map((e) => e.id)).toEqual(['e2'])
    expect(copySelection(graph(), { kind: 'node', id: 'inicio' })).toBeNull()
    expect(copySelection(graph(), { kind: 'edge', id: 'e1' })).toBeNull()
  })

  it('cola com ids novos, ligações religadas e deslocamento', () => {
    const g = graph()
    const clip = copySelection(g, { kind: 'nodes', ids: ['exec', 'rev'] })
    if (!clip) throw new Error('sem cópia')
    const r = pasteClip(g, clip, PASTE_OFFSET)
    expect(r.ids).toEqual(['n6', 'n7'])
    const pasted = r.graph.nodes.slice(-2)
    expect(pasted.map((n) => n.position)).toEqual([
      { x: 100 + PASTE_OFFSET, y: PASTE_OFFSET },
      { x: 200 + PASTE_OFFSET, y: PASTE_OFFSET }
    ])
    expect(pasted[0]).toMatchObject({ type: 'agente', agent_id: 1, prompt: 'faça' })
    expect(r.graph.edges.at(-1)).toEqual({ id: 'e5', source: 'n6', target: 'n7' })
    expect(g.nodes).toHaveLength(5)
  })

  it('colar de novo não cai em cima da cópia anterior', () => {
    const clip = copySelection(graph(), { kind: 'node', id: 'exec' })
    if (!clip) throw new Error('sem cópia')
    const once = pasteClip(graph(), clip, PASTE_OFFSET).graph
    const twice = pasteClip(once, clip, PASTE_OFFSET)
    expect(twice.graph.nodes.at(-1)?.position).toEqual({
      x: 100 + 2 * PASTE_OFFSET,
      y: 2 * PASTE_OFFSET
    })
  })
})

describe('markCopies', () => {
  it('marca o título da cópia e deixa sem título quem não tinha', () => {
    const clip = copySelection(
      { nodes: [node('a', 'agente', { title: 'Revisor' }), node('b', 'fim')], edges: [] },
      { kind: 'nodes', ids: ['a', 'b'] }
    )
    if (!clip) throw new Error('sem cópia')
    expect(markCopies(clip).nodes.map((n) => n.title)).toEqual(['Revisor (cópia)', undefined])
  })
})

describe('arrangeGraph', () => {
  const size = (): { width: number; height: number } => ({ width: 232, height: 120 })

  it('organiza da esquerda para a direita, na grade, ignorando o laço', () => {
    const g = graph()
    g.edges.push({ id: 'e5', source: 'cond', target: 'exec', output: 'nao', max_loops: 3 })
    const pos = new Map(arrangeGraph(g, 'horizontal', size).nodes.map((n) => [n.id, n.position]))
    const xs = ['inicio', 'exec', 'rev', 'cond', 'fim'].map((id) => pos.get(id)?.x ?? NaN)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(new Set(xs).size).toBe(5)
    for (const p of pos.values()) expect([p.x % 16, p.y % 16]).toEqual([0, 0])
  })

  it('na vertical, cada nível desce', () => {
    const pos = new Map(
      arrangeGraph(graph(), 'vertical', size).nodes.map((n) => [n.id, n.position])
    )
    expect(pos.get('exec')!.y).toBeGreaterThan(pos.get('inicio')!.y)
    expect(pos.get('exec')!.x).toBe(pos.get('inicio')!.x)
  })
})

describe('addSkill', () => {
  const agents = [{ id: 1, skill_ids: [7] }] as Agent[]
  it('acrescenta skill só do passo e ignora a que o agente já tem', () => {
    expect(addSkill(graph(), 'exec', 7, agents, [])).toBeNull()
    expect(addSkill(graph(), 'exec', 8, agents, [])?.nodes[1].skill_ids).toEqual([8])
    expect(addSkill(graph(), 'cond', 8, agents, [])).toBeNull()
  })

  it('no nó Membro, ignora a skill que o agente do cargo já tem', () => {
    const members = [{ id: 5, agent_id: 1, support_agents: [] }] as unknown as TeamMember[]
    const g = graph()
    g.nodes.push(node('mb', 'membro', { member_id: 5 }))
    expect(addSkill(g, 'mb', 7, agents, members)).toBeNull()
    expect(addSkill(g, 'mb', 8, agents, members)?.nodes.at(-1)?.skill_ids).toEqual([8])
  })

  it('no nó Membro, ignora a skill que um agente de apoio já traz', () => {
    const withSupport = [...agents, { id: 2, name: 'Revisor', skill_ids: [7, 9] }] as Agent[]
    const members = [
      { id: 5, agent_id: 1, support_agents: [{ agent_id: 2, when_to_use: '' }] }
    ] as unknown as TeamMember[]
    const g = graph()
    g.nodes.push(node('mb', 'membro', { member_id: 5 }))
    expect(supportSkills(members[0], withSupport)).toEqual([{ id: 9, from: 'Revisor' }])
    expect(addSkill(g, 'mb', 9, withSupport, members)).toBeNull()
  })
})

describe('splitExtras', () => {
  it('tira só as extras que o agente novo já tem', () => {
    expect(splitExtras([3, 7, 8], [7, 9])).toEqual({ kept: [3, 8], dropped: [7] })
  })

  it('sem extras ou sem skills do agente, nada sai', () => {
    expect(splitExtras(undefined, [7])).toEqual({ kept: [], dropped: [] })
    expect(splitExtras([7], undefined)).toEqual({ kept: [7], dropped: [] })
  })
})

describe('stepSessions', () => {
  it('primeiro passo abre; o seguinte continua e avisa a troca de agente', () => {
    const s = stepSessions(graph(), 'unica')
    expect(s.get('exec')).toMatchObject({ opens: true, mode: 'nova', agentNote: false })
    expect(s.get('rev')).toMatchObject({ opens: false, mode: 'continuar', agentNote: true })
    expect(s.get('rev')?.owner?.id).toBe('exec')
  })

  it('nova sessão por passo não avisa troca de agente', () => {
    expect(stepSessions(graph(), 'nova').get('rev')).toMatchObject({
      mode: 'nova',
      agentNote: false
    })
  })
})

describe('effectiveModel e conditionText', () => {
  it('herda na ordem nó, agente, workflow, time', () => {
    const n = node('a', 'agente', { model: null })
    expect(effectiveModel(n, { agent: null, workflow: 'sonnet', team: 'opus' })).toEqual({
      model: 'sonnet',
      from: 'do workflow'
    })
    expect(effectiveModel(n, {})).toEqual({ model: 'padrão', from: 'do Claude Code' })
  })

  it('descreve a regra', () => {
    expect(conditionText({ type: 'regra', rule: 'contem', value: 'OK' })).toBe('Saída contém “OK”')
    expect(conditionText({ type: 'ia', criterion: '' })).toBe('Por IA: sem critério')
  })
})

describe('setQuestionAsk', () => {
  const at = { x: 0, y: 0 }
  const graph: WorkflowGraph = {
    nodes: [
      { id: 'q', type: 'pergunta', position: at, ask: 'confirmar', prompt: 'Ok?' },
      { id: 's', type: 'fim', position: at },
      { id: 'n', type: 'fim', position: at }
    ],
    edges: [
      { id: 'e1', source: 'q', target: 's', output: 'sim' },
      { id: 'e2', source: 'q', target: 'n', output: 'nao' }
    ]
  }

  it('texto fica com a saída Sim como saída única; confirmar volta com ela em Sim', () => {
    const texto = setQuestionAsk(graph, 'q', 'texto')
    expect(texto.nodes[0].ask).toBe('texto')
    expect(texto.edges).toEqual([{ id: 'e1', source: 'q', target: 's' }])
    expect(setQuestionAsk(texto, 'q', 'confirmar').edges).toEqual([
      { id: 'e1', source: 'q', target: 's', output: 'sim' }
    ])
  })
})

describe('deadlineText', () => {
  it('diz o prazo da Pergunta', () => {
    expect(deadlineText(null)).toBe('Sem prazo: espera você')
    expect(deadlineText(240)).toBe('Expira em 4 h')
    expect(deadlineText(1440)).toBe('Expira em 1 dia')
    expect(deadlineText(2880)).toBe('Expira em 2 dias')
    expect(deadlineText(90)).toBe('Expira em 90 min')
  })
})

describe('freeSpot', () => {
  const size = { width: 232, height: 120 }
  const box = (x: number, y: number): { x: number; y: number; width: number; height: number } => ({
    x,
    y,
    ...size
  })

  it('fica no ponto pedido quando está livre', () => {
    expect(freeSpot({ x: 0, y: 0 }, size, [box(400, 0)])).toEqual({ x: 0, y: 0 })
  })

  it('anda para a direita até sair de cima dos nós', () => {
    expect(freeSpot({ x: 0, y: 0 }, size, [box(0, 0), box(280, 40)])).toEqual({ x: 560, y: 0 })
  })

  it('ignora nó em outra altura', () => {
    expect(freeSpot({ x: 0, y: 0 }, size, [box(0, 200)])).toEqual({ x: 0, y: 0 })
  })
})

describe('sugestão de modelo pelo tipo de trabalho', () => {
  const step = (over: Partial<WorkflowNode>): WorkflowNode => ({
    id: 'n',
    type: 'instrucao',
    position: { x: 0, y: 0 },
    ...over
  })

  it('coleta e resumo sugerem Haiku 5.5', () => {
    for (const prompt of [
      'Resuma o diff',
      'Colete os erros do log',
      'Liste os PRs',
      'Triagem do Inbox'
    ])
      expect(suggestModel(step({ prompt }))).toEqual({
        model: 'claude-haiku-5-5',
        kind: 'coleta e resumo'
      })
  })

  it('documentação sugere Sonnet 5.6; código, plano e revisão sugerem Opus 5.6', () => {
    expect(suggestModel(step({ title: 'Notas da release' }))?.model).toBe('claude-sonnet-5-6')
    expect(suggestModel(step({ prompt: 'Atualize a documentação' }))?.kind).toBe('documentação')
    for (const prompt of ['Implemente a tela', 'Corrija o bug', 'Revise o PR', 'Monte o plano'])
      expect(suggestModel(step({ type: 'agente', prompt }))).toEqual({
        model: 'claude-opus-5-6',
        kind: 'código, plano e revisão'
      })
  })

  it('sem pista no título nem no prompt, ou fora de passo de trabalho, não sugere', () => {
    expect(suggestModel(step({ prompt: 'Rode npm run test' }))).toBeNull()
    expect(suggestModel(step({}))).toBeNull()
    expect(suggestModel(step({ type: 'condicao', title: 'Resumo aprovado?' }))).toBeNull()
    expect(suggestModel(step({ type: 'pergunta', prompt: 'Liste o que falta' }))).toBeNull()
  })
})

describe('tuningText', () => {
  const step = (over: Partial<WorkflowNode>): WorkflowNode => ({
    id: 'n',
    type: 'agente',
    position: { x: 0, y: 0 },
    ...over
  })

  it('junta esforço e limite de turnos; sem nenhum, fica vazio', () => {
    expect(tuningText(step({ effort: 'baixo', max_turns: 12 }))).toBe(
      'Esforço baixo · até 12 turnos'
    )
    expect(tuningText(step({ effort: 'alto' }))).toBe('Esforço alto')
    expect(tuningText(step({ max_turns: 30 }))).toBe('Até 30 turnos')
    expect(tuningText(step({ effort: null, max_turns: null }))).toBe('')
    expect(tuningText(step({ type: 'condicao', max_turns: 3 }))).toBe('')
    expect(
      tuningText(
        step({ effort: 'alto', output: { kind: 'json', fields: [{ name: 'a', type: 'texto' }] } })
      )
    ).toBe('Esforço alto · saída JSON')
    expect(tuningText(step({ output: { kind: 'texto' } }))).toBe('')
  })
})

describe('freeFieldName', () => {
  it('o próximo campo_N que ainda não existe', () => {
    expect(freeFieldName([{ name: 'resumo' }])).toBe('campo_2')
    expect(freeFieldName([{ name: 'campo_2' }, { name: 'campo_3' }])).toBe('campo_4')
    expect(freeFieldName([{ name: 'a' }, { name: 'campo_3' }])).toBe('campo_4')
  })
})
