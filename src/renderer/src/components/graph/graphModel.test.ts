import { describe, expect, it } from 'vitest'
import type { GraphLink, GraphView, GraphViewNode } from '@shared/graphView'
import {
  NO_GRAPH_FILTERS,
  adjacency,
  hiddenDone,
  onlyNear,
  projectGraph,
  reach,
  shortestPath,
  taskGraph,
  type VisibleGraph
} from './graphModel'

const KINDS = { t: 'tarefa', f: 'fato', c: 'pagina', a: 'arquivo' } as const
const node = (id: string, fields: Partial<GraphViewNode> = {}): GraphViewNode => {
  const kind = KINDS[id[0] as keyof typeof KINDS]
  return {
    id,
    kind,
    ref: kind === 'arquivo' ? null : Number(id.slice(1)),
    name: id,
    project_id: 1,
    updated_at: `2026-01-${id.slice(1).padStart(2, '0')}`,
    ...(kind === 'tarefa' && { status: 'proximas' }),
    ...fields
  }
}
const edge = (from: string, to: string, kind: GraphLink = 'cita'): GraphView['edges'][number] => ({
  id: `${from}>${to}>${kind}`,
  from,
  to,
  kind
})
const view: GraphView = {
  nodes: [
    node('t1'),
    node('t2'),
    node('t3', { status: 'finalizada' }),
    node('t4', { project_id: 2 }),
    node('f1', { project_id: null }),
    node('c1'),
    node('a1'),
    node('a2')
  ],
  edges: [
    edge('t1', 't2', 'pai'),
    edge('t2', 't4'),
    edge('t3', 't4', 'dep'),
    edge('t1', 'a1', 'arquivo'),
    edge('t3', 'a2', 'arquivo'),
    edge('c1', 't1')
  ],
  projects: [
    { id: 1, name: 'Um', color: null, status: 'active' },
    { id: 2, name: 'Dois', color: null, status: 'active' },
    { id: 3, name: 'Três', color: null, status: 'done' }
  ]
}
const ids = ({ nodes }: Pick<VisibleGraph, 'nodes'>): string[] => nodes.map(({ id }) => id)

describe('filtros', () => {
  it('só abertas esconde a finalizada e o arquivo que só ela mexeu', () => {
    expect(ids(taskGraph(view, NO_GRAPH_FILTERS))).toEqual(['t1', 't2', 't4', 'f1', 'c1', 'a1'])
    expect(ids(taskGraph(view, { ...NO_GRAPH_FILTERS, open: false }))).toHaveLength(8)
  })

  it('conta as finalizadas ligadas ao nó que só o filtro de abertas esconde', () => {
    const count = (change = {}, id = 't4'): number =>
      hiddenDone(view, { ...NO_GRAPH_FILTERS, ...change }, id)
    expect(count()).toBe(1)
    expect(count({}, 't1')).toBe(0)
    expect(count({ open: false })).toBe(0)
    expect(count({ links: ['pai'] })).toBe(0)
    expect(count({ kinds: ['fato'] })).toBe(0)
    expect(count({ projects: [2] })).toBe(0)
  })

  it('projeto, tipo de nó e tipo de ligação', () => {
    const graph = taskGraph(view, {
      projects: [1],
      kinds: ['tarefa', 'arquivo'],
      links: ['pai'],
      open: true
    })
    expect(ids(graph)).toEqual(['t1', 't2', 'a1'])
    expect(graph.edges.map(({ kind }) => kind)).toEqual(['pai'])
  })

  it('diz se o vazio é por falta de conteúdo ou por só haver finalizadas', () => {
    expect(taskGraph(view, { ...NO_GRAPH_FILTERS, projects: [3] })).toMatchObject({
      hasContent: false,
      onlyDone: false
    })
    const done = { ...view, nodes: [node('t3', { status: 'finalizada' })] }
    expect(taskGraph(done, NO_GRAPH_FILTERS)).toMatchObject({ hasContent: true, onlyDone: true })
  })
})

describe('limite', () => {
  it('fica com as mexidas por último e conta as de fora; a busca ainda as acha', () => {
    const graph = taskGraph(view, NO_GRAPH_FILTERS, null, 2)
    expect(ids(graph)).toEqual(['t2', 't4', 'f1', 'c1'])
    expect(graph.cut).toEqual([{ kind: 'tarefa', shown: 2, total: 3 }])
    expect(ids({ nodes: graph.found })).toEqual(['t1', 't2', 't4', 'f1', 'c1', 'a1'])
  })

  it('o nó pedido e os vizinhos passam na frente', () => {
    expect(ids(taskGraph(view, NO_GRAPH_FILTERS, 't1', 2))).toEqual(['t1', 't2', 'f1', 'c1', 'a1'])
  })
})

it('nível Projetos soma as ligações entre projetos e conta só o que está aberto', () => {
  const graph = projectGraph(view, [])
  expect(graph.nodes).toMatchObject([
    { id: 'p1', open: 2, facts: 0 },
    { id: 'p2', open: 1, facts: 0 }
  ])
  expect(graph.edges).toMatchObject([{ from: 'p1', to: 'p2', count: 2 }])
  expect(ids(projectGraph(view, [3]))).toEqual(['p3'])
})

it('alcance em passos, nos dois sentidos da ligação', () => {
  const adj = adjacency(view.edges)
  expect([...reach(adj, 'c1', 1)]).toEqual(['c1', 't1'])
  expect(reach(adj, 'c1', 3)).toEqual(new Set(['c1', 't1', 't2', 'a1', 't4']))
  expect(ids(onlyNear(taskGraph(view, NO_GRAPH_FILTERS), 't4', 1))).toEqual(['t2', 't4'])
})

it('caminho mais curto com a ligação de cada passo; nulo quando não há', () => {
  const adj = adjacency(view.edges)
  const path = shortestPath(adj, 'c1', 't4')!
  expect(path.map(({ id }) => id)).toEqual(['c1', 't1', 't2', 't4'])
  expect(path.map(({ edge }) => edge?.kind)).toEqual([undefined, 'cita', 'pai', 'cita'])
  expect(shortestPath(adj, 'c1', 'f1')).toBeNull()
})
