import type {
  GraphLink,
  GraphView,
  GraphViewEdge,
  GraphViewNode,
  GraphViewProject
} from '@shared/graphView'
import type { MemoryFact } from '@shared/memory'
import { listMemoryFacts } from './memoryFactQueries'
import type { SqliteLike } from './tagQueries'
import { loadTaskGraph, projectScopes, taskScopes, type TaskGraph } from './taskGraphQueries'

/** Até este tamanho, quem divide branch ou PR liga com todos; acima, só com uma tarefa do grupo. */
export const FULL_GROUP = 12

export function buildGraphView(
  graph: TaskGraph,
  facts: MemoryFact[],
  projects: GraphViewProject[]
): GraphView {
  const edges = new Map<string, GraphViewEdge>()
  const link = (from: string, to: string, kind: GraphLink, group?: number): void => {
    const id = `${from}>${to}>${kind}`
    if (group && edges.has(id)) return
    edges.set(id, { id, from, to, kind, ...(group && { group }) })
  }
  const tasks = [...graph.tasks.values()].sort((a, b) => a.id - b.id)
  const nodes: GraphViewNode[] = [
    ...tasks.map(
      ({ id, name, project_id, status, updated_at }): GraphViewNode => ({
        id: `t${id}`,
        kind: 'tarefa',
        ref: id,
        name,
        project_id,
        status,
        updated_at
      })
    ),
    ...facts
      .toSorted((a, b) => a.id - b.id)
      .map(
        ({ id, text, project_id, scope, updated_at }): GraphViewNode => ({
          id: `f${id}`,
          kind: 'fato',
          ref: id,
          name: text,
          project_id,
          updated_at,
          ...(scope === 'projeto' && project_id === null && { orphan: true })
        })
      ),
    ...[...graph.pages.values()]
      .sort((a, b) => a.id - b.id)
      .map(
        ({ id, name, notebook, section, project_id, updated_at }): GraphViewNode => ({
          id: `c${id}`,
          kind: 'pagina',
          ref: id,
          name,
          project_id,
          place: `${notebook} · ${section}`,
          updated_at
        })
      )
  ]

  const groups = new Map<string, number[]>()
  for (const { id } of tasks) {
    for (const edge of graph.edges.get(id) ?? []) {
      if (edge.link === 'pai') link(`t${id}`, `t${edge.to[0]}`, 'pai')
      if (edge.link === 'requisito') link(`t${id}`, `t${edge.to[0]}`, 'dep')
      if (edge.group && (edge.link === 'mesmo_pr' || edge.link === 'mesma_branch'))
        groups.set(edge.group, edge.to)
    }
  }
  for (const members of groups.values()) {
    const ids = members.toSorted((a, b) => a - b)
    const open = ids.find((id) => graph.tasks.get(id)!.status !== 'finalizada')
    const full = ids.length <= FULL_GROUP
    const hubs = full ? ids : [open ?? ids[0]]
    for (const a of hubs) {
      for (const b of ids) {
        if (a !== b)
          link(`t${Math.min(a, b)}`, `t${Math.max(a, b)}`, 'pr', full ? undefined : ids.length)
      }
    }
  }
  for (const { from, to } of graph.citations) {
    if (from.kind === 'project' || to.kind === 'project') continue
    const [a, b] = [from, to].map(({ kind, id }) => (kind === 'task' ? `t${id}` : `c${id}`))
    link(a, b, 'cita')
  }

  const rootOf = new Map(
    graph.projects.map((project) => [project.id, projectScopes(graph, project).at(-1)!])
  )
  const files = new Map<string, GraphViewNode & { owners: Set<number> }>()
  const touch = (
    from: string,
    kind: GraphLink,
    root: string,
    path: string,
    project_id: number | null,
    at: string
  ): void => {
    const id = `a:${root}:${path}`
    const file = files.get(id) ?? {
      id,
      kind: 'arquivo' as const,
      ref: null,
      name: path,
      project_id: null,
      updated_at: at,
      owners: new Set<number>()
    }
    files.set(id, file)
    if (project_id !== null) file.owners.add(project_id)
    if (at > file.updated_at) file.updated_at = at
    link(from, id, kind)
  }
  for (const { task_id, path, at } of graph.files) {
    const task = graph.tasks.get(task_id)!
    const root =
      (task.project_id && rootOf.get(task.project_id)) ||
      taskScopes(graph, task).at(-1) ||
      `task:${task_id}`
    touch(`t${task_id}`, 'arquivo', root, path, task.project_id, at)
  }
  for (const { id, project_id, task_id, files: cited, updated_at } of facts) {
    if (task_id && graph.tasks.has(task_id)) link(`f${id}`, `t${task_id}`, 'fato')
    const root = (project_id && rootOf.get(project_id)) || `fact:${id}`
    for (const { path } of cited) touch(`f${id}`, 'fato', root, path, project_id, updated_at)
  }
  for (const { owners, ...file } of [...files.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    nodes.push({ ...file, project_id: owners.size === 1 ? [...owners][0] : null })
  }

  return { nodes, edges: [...edges.values()], projects }
}

export function loadGraphView(db: SqliteLike, home: string): GraphView {
  const projects = db
    .prepare('SELECT id, name, color, status FROM projects ORDER BY name COLLATE NOCASE, id')
    .all() as GraphViewProject[]
  return buildGraphView(loadTaskGraph(db, { home }), listMemoryFacts(db), projects)
}
