import {
  GRAPH_LINKS,
  GRAPH_NODE_KINDS,
  type GraphLink,
  type GraphNodeKind,
  type GraphView,
  type GraphViewEdge,
  type GraphViewNode
} from '@shared/graphView'

export type GraphLevel = 'projetos' | 'tarefas'

export interface ProjectNode {
  id: string
  kind: 'projeto'
  ref: number
  name: string
  color: string | null
  open: number
  facts: number
}

export type ScreenNode = GraphViewNode | ProjectNode

export type ScreenEdge = Omit<GraphViewEdge, 'kind'> & {
  kind: GraphLink | 'projeto'
  /** No nível Projetos, quantas ligações há entre os dois. */
  count?: number
}

export interface GraphFilters {
  projects: number[]
  kinds: GraphNodeKind[]
  links: GraphLink[]
  open: boolean
}

export const NO_GRAPH_FILTERS: GraphFilters = {
  projects: [],
  kinds: [...GRAPH_NODE_KINDS],
  links: [...GRAPH_LINKS],
  open: true
}

/** Nós de cada tipo na tela: o cálculo de posição cresce com o quadrado deles. */
export const KIND_LIMIT = 150

export interface KindCount {
  kind: GraphNodeKind
  shown: number
  total: number
}

export interface VisibleGraph {
  nodes: ScreenNode[]
  edges: ScreenEdge[]
  /** O que passa pelos filtros, com o que ficou de fora pelo limite. */
  found: ScreenNode[]
  cut: KindCount[]
  hasContent: boolean
  onlyDone: boolean
}

export type Adjacency = Map<string, { to: string; edge: ScreenEdge }[]>

export function adjacency(edges: ScreenEdge[]): Adjacency {
  const map: Adjacency = new Map()
  const add = (from: string, to: string, edge: ScreenEdge): void => {
    const list = map.get(from)
    if (list) list.push({ to, edge })
    else map.set(from, [{ to, edge }])
  }
  for (const edge of edges) {
    add(edge.from, edge.to, edge)
    add(edge.to, edge.from, edge)
  }
  return map
}

export function reach(adj: Adjacency, id: string, depth: number): Set<string> {
  const seen = new Set([id])
  let border = [id]
  for (let step = 0; step < depth; step++) {
    const next: string[] = []
    for (const from of border) {
      for (const { to } of adj.get(from) ?? []) {
        if (seen.has(to)) continue
        seen.add(to)
        next.push(to)
      }
    }
    border = next
  }
  return seen
}

export interface PathStep {
  id: string
  /** A ligação que trouxe até aqui; `null` no primeiro. */
  edge: ScreenEdge | null
}

export function shortestPath(adj: Adjacency, from: string, to: string): PathStep[] | null {
  const came = new Map<string, { id: string; edge: ScreenEdge } | null>([[from, null]])
  const queue = [from]
  for (const id of queue) {
    if (id === to) break
    for (const next of adj.get(id) ?? []) {
      if (came.has(next.to)) continue
      came.set(next.to, { id, edge: next.edge })
      queue.push(next.to)
    }
  }
  if (!came.has(to)) return null
  const steps: PathStep[] = []
  for (let id: string | undefined = to; id; id = came.get(id)?.id)
    steps.unshift({ id, edge: came.get(id)?.edge ?? null })
  return steps
}

const between = (nodes: ScreenNode[], edges: ScreenEdge[]): ScreenEdge[] => {
  const ids = new Set(nodes.map((node) => node.id))
  return edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
}

export function onlyNear(
  graph: Pick<VisibleGraph, 'nodes' | 'edges'>,
  id: string,
  depth: number
): Pick<VisibleGraph, 'nodes' | 'edges'> {
  const near = reach(adjacency(graph.edges), id, depth)
  const nodes = graph.nodes.filter((node) => near.has(node.id))
  return { nodes, edges: between(nodes, graph.edges) }
}

export function projectGraph(view: GraphView, projects: number[]): VisibleGraph {
  const count = new Map<number, { open: number; facts: number }>()
  const projectOf = new Map<string, number | null>()
  for (const node of view.nodes) {
    projectOf.set(node.id, node.project_id)
    if (node.project_id === null) continue
    const total = count.get(node.project_id) ?? { open: 0, facts: 0 }
    count.set(node.project_id, total)
    if (node.kind === 'fato') total.facts++
    if (node.kind === 'tarefa' && node.status !== 'finalizada') total.open++
  }
  const nodes = view.projects
    .filter(({ id, status }) => (projects.length > 0 ? projects.includes(id) : status === 'active'))
    .map(
      ({ id, name, color }): ProjectNode => ({
        id: `p${id}`,
        kind: 'projeto',
        ref: id,
        name,
        color,
        ...(count.get(id) ?? { open: 0, facts: 0 })
      })
    )
  const sums = new Map<string, ScreenEdge & { count: number }>()
  for (const { from, to } of view.edges) {
    const a = projectOf.get(from)
    const b = projectOf.get(to)
    if (!a || !b || a === b) continue
    const [low, high] = a < b ? [a, b] : [b, a]
    const id = `p${low}-p${high}`
    const sum = sums.get(id) ?? {
      id,
      from: `p${low}`,
      to: `p${high}`,
      kind: 'projeto' as const,
      count: 0
    }
    sum.count++
    sums.set(id, sum)
  }
  return {
    nodes,
    edges: between(nodes, [...sums.values()]),
    found: nodes,
    cut: [],
    hasContent: nodes.length > 0,
    onlyDone: false
  }
}

/** `keep` (o nó pedido por outra tela ou achado na busca) e os vizinhos dele passam na frente do limite. */
export function taskGraph(
  view: GraphView,
  { projects, kinds, links, open }: GraphFilters,
  keep: string | null = null,
  limit = KIND_LIMIT
): VisibleGraph {
  const scope = view.nodes.filter(
    ({ kind, project_id }) =>
      kind !== 'arquivo' &&
      (projects.length === 0 || (project_id !== null && projects.includes(project_id)))
  )
  const allowed = scope.filter((node) => !(open && node.status === 'finalizada'))
  const byId = new Map(view.nodes.map((node) => [node.id, node]))
  const filesOf = (owners: Set<string>): Map<string, number> => {
    const uses = new Map<string, number>()
    for (const { from, to } of view.edges) {
      if (owners.has(from) && byId.get(to)?.kind === 'arquivo')
        uses.set(to, (uses.get(to) ?? 0) + 1)
    }
    return uses
  }
  const first = keep ? reach(adjacency(view.edges), keep, 1) : new Set<string>()
  const rank = (id: string): number => (id === keep ? 0 : first.has(id) ? 1 : 2)
  const recent = (a: GraphViewNode, b: GraphViewNode): number =>
    rank(a.id) - rank(b.id) ||
    b.updated_at.localeCompare(a.updated_at) ||
    (b.ref ?? 0) - (a.ref ?? 0)

  const chosen = new Set<string>()
  const cut: KindCount[] = []
  const take = (kind: GraphNodeKind, sorted: string[]): void => {
    for (const id of sorted.slice(0, limit)) chosen.add(id)
    if (sorted.length > limit && kinds.includes(kind))
      cut.push({ kind, shown: limit, total: sorted.length })
  }
  for (const kind of ['tarefa', 'fato', 'pagina'] as const)
    take(
      kind,
      allowed
        .filter((node) => node.kind === kind)
        .sort(recent)
        .map(({ id }) => id)
    )
  const allFiles = filesOf(new Set(allowed.map(({ id }) => id)))
  const uses = filesOf(chosen)
  take(
    'arquivo',
    [...uses.keys()].sort(
      (a, b) => rank(a) - rank(b) || uses.get(b)! - uses.get(a)! || (a < b ? -1 : 1)
    )
  )

  const wanted = new Set(kinds)
  const nodes = view.nodes.filter(({ id, kind }) => chosen.has(id) && wanted.has(kind))
  const shownLinks = new Set(links)
  const ofKind = scope.filter(({ kind }) => wanted.has(kind))
  return {
    nodes,
    edges: between(
      nodes,
      view.edges.filter(({ kind }) => shownLinks.has(kind))
    ),
    found: [
      ...allowed.filter(({ kind }) => wanted.has(kind)),
      ...(wanted.has('arquivo') ? view.nodes.filter(({ id }) => allFiles.has(id)) : [])
    ],
    cut,
    hasContent: scope.length > 0,
    onlyDone: open && ofKind.some(({ status }) => status === 'finalizada')
  }
}

/** Tarefas finalizadas ligadas ao nó que só "Só tarefas abertas" tira da tela. */
export function hiddenDone(
  view: GraphView,
  { projects, kinds, links, open }: GraphFilters,
  id: string
): number {
  if (!open || !kinds.includes('tarefa')) return 0
  const near = new Set(
    view.edges
      .filter(({ from, to, kind }) => links.includes(kind) && (from === id || to === id))
      .map(({ from, to }) => (from === id ? to : from))
  )
  return view.nodes.filter(
    (node) =>
      node.status === 'finalizada' &&
      near.has(node.id) &&
      (projects.length === 0 || (node.project_id !== null && projects.includes(node.project_id)))
  ).length
}
