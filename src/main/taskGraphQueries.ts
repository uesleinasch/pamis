import type { HistoryFile, TaskStatus } from '@shared/types'
import { effectiveWorkingDir } from '@shared/workingDir'
import { loadCitations, type Citation, type GraphNode, type GraphPage } from './citationQueries'
import type { Finding } from './findingRules'
import { normalizeDir } from './mcp/workDirMatch'
import type { SqliteLike } from './tagQueries'
import { listHistoryFiles } from './taskHistoryQueries'

/** O que a task listada é para a consultada, da ligação mais forte para a mais fraca. */
export const TASK_LINKS = [
  'pai',
  'filha',
  'requisito',
  'dependente',
  'citada',
  'cita',
  'mesmo_pr',
  'mesma_branch',
  'mesmo_arquivo',
  'mesmo_marco',
  'irma',
  'mesmo_projeto'
] as const
export type TaskLink = (typeof TASK_LINKS)[number]

export const GRAPH_LIMITS = { depth: 5, visited: 2000, weak: 5 }

const FIXED_BRANCHES = new Set(['production', 'main', 'master', 'develop'])

export interface GraphTask {
  id: number
  name: string
  status: TaskStatus
  description: string | null
  updated_at: string
  is_archived: number
  parent_task_id: number | null
  project_id: number | null
  milestone_id: number | null
  git_branch: string | null
  pr_url: string | null
  working_dir: string | null
  project_working_dir: string | null
  worktree_dir: string | null
}

interface GraphProject {
  id: number
  name: string
  working_dir: string | null
}

type FileSource = 'checkpoint' | 'achado'

interface FileRef {
  task_id: number
  path: string
  why?: string
  source: FileSource
  at: string
}

interface Edge {
  link: TaskLink
  to: number[]
  /** Grupo de que as duas fazem parte; o caminho abre cada grupo uma vez só. */
  group?: string
  file?: string
}

export interface TaskGraph {
  tasks: Map<number, GraphTask>
  projects: GraphProject[]
  files: FileRef[]
  edges: Map<number, Edge[]>
  pages: Map<number, GraphPage>
  citations: Citation[]
  home: string
}

export interface LinkedTask {
  task: GraphTask
  links: TaskLink[]
  files: string[]
}

export interface LinkedPage {
  page: GraphPage
  links: TaskLink[]
}

export interface GraphPath {
  tasks: LinkedTask[]
  /** A busca parou no teto de tasks visitadas: pode haver caminho que ela não viu. */
  cut: boolean
}

export interface FileTask {
  task: GraphTask
  links: FileSource[]
  why?: string
  at: string
}

function listFileRefs(db: SqliteLike, has: (taskId: number) => boolean): FileRef[] {
  const findings = db
    .prepare(
      `SELECT f.task_id, f.source_task_id, f.files, f.created_at AS at
       FROM task_findings f
       WHERE COALESCE((SELECT MAX(id) FROM task_finding_checks
                       WHERE finding_id = f.id AND kind = 'contradicted'), 0)
          <= COALESCE((SELECT MAX(id) FROM task_finding_checks
                       WHERE finding_id = f.id AND kind = 'proved'), 0)`
    )
    .all() as { task_id: number; source_task_id: number | null; files: string; at: string }[]
  return [
    ...listHistoryFiles(db).flatMap(({ task_id, files, at }) =>
      files.map(({ path, why }) => ({ task_id, path, why, source: 'checkpoint' as const, at }))
    ),
    ...findings.flatMap(({ task_id, source_task_id, files, at }) =>
      (JSON.parse(files) as HistoryFile[]).map(({ path }) => ({
        task_id: source_task_id && has(source_task_id) ? source_task_id : task_id,
        path,
        source: 'achado' as const,
        at
      }))
    )
  ].filter((ref) => has(ref.task_id))
}

/** Pasta de trabalho da task; o worktree só responde quando não há outra. */
function folderOf(task: GraphTask, home: string): string | null {
  const dir = effectiveWorkingDir(task).dir ?? task.worktree_dir
  return dir && normalizeDir(dir, home)
}

const projectScope = (id: number): string => `project:${id}`
const folderScope = (dir: string): string => `folder:${dir}`

/** Onde um caminho relativo quer dizer o mesmo arquivo: o projeto e a pasta de trabalho. */
export function taskScopes({ home }: { home: string }, task: GraphTask): string[] {
  const folder = folderOf(task, home)
  return [
    ...(task.project_id ? [projectScope(task.project_id)] : []),
    ...(folder ? [folderScope(folder)] : [])
  ]
}

export function projectScopes({ home }: { home: string }, project: GraphProject): string[] {
  return [
    projectScope(project.id),
    ...(project.working_dir ? [folderScope(normalizeDir(project.working_dir, home))] : [])
  ]
}

/** A pasta de trabalho ou o worktree mais específico que contém `directory`. */
export function scopesOfDirectory(
  graph: TaskGraph,
  directory: string
): { root: string; scopes: string[] } | null {
  const dir = normalizeDir(directory, graph.home)
  const owners = [
    ...graph.projects.map((project) => ({
      base: project.working_dir,
      scopes: projectScopes(graph, project)
    })),
    ...[...graph.tasks.values()].flatMap((task) => {
      const folder = folderOf(task, graph.home)
      return [
        { base: folder, scopes: folder ? [folderScope(folder)] : [] },
        { base: task.worktree_dir, scopes: taskScopes(graph, task) }
      ]
    })
  ]
    .map(({ base, scopes }) => ({ base: normalizeDir(base ?? '', graph.home), scopes }))
    .filter(({ base }) => base && `${dir}/`.startsWith(base === '/' ? base : `${base}/`))
  if (owners.length === 0) return null
  const root = owners.reduce((a, b) => (b.base.length > a.base.length ? b : a)).base
  const scopes = owners.filter(({ base }) => base === root).flatMap((owner) => owner.scopes)
  return { root, scopes: [...new Set(scopes)] }
}

export function loadTaskGraph(
  db: SqliteLike,
  options: { home: string; include?: number[]; archived?: boolean }
): TaskGraph {
  const { home, include = [], archived = false } = options
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.status, substr(t.description, 1, 300) AS description, t.updated_at,
              t.is_archived, t.parent_task_id, p.id AS project_id, t.milestone_id, t.git_branch,
              t.pr_url, t.working_dir, p.working_dir AS project_working_dir, t.worktree_dir
       FROM tasks t
       LEFT JOIN tasks parent ON parent.id = t.parent_task_id
       LEFT JOIN projects p ON p.id = COALESCE(t.project_id, parent.project_id)
       WHERE ? OR t.is_archived = 0 OR t.id IN (SELECT value FROM json_each(?))`
    )
    .all(archived ? 1 : 0, JSON.stringify(include)) as GraphTask[]
  const tasks = new Map(rows.map((task) => [task.id, task]))
  const has = (id: number): boolean => tasks.has(id)
  const files = listFileRefs(db, has)
  const edges = new Map<number, Edge[]>(rows.map(({ id }) => [id, []]))
  const connect = (from: number, link: TaskLink, to: number, back: TaskLink): void => {
    if (from === to || !has(from) || !has(to)) return
    edges.get(from)!.push({ link, to: [to] })
    edges.get(to)!.push({ link: back, to: [from] })
  }
  const groups = new Map<string, { link: TaskLink; file?: string; members: Set<number> }>()
  const join = (id: number, link: TaskLink, key: string | number | null, file?: string): void => {
    if (!key) return
    const name = `${link}\0${key}\0${file ?? ''}`
    const group = groups.get(name) ?? { link, file, members: new Set() }
    groups.set(name, group)
    group.members.add(id)
  }

  const scopes = new Map(rows.map((task) => [task.id, taskScopes({ home }, task)]))

  for (const task of rows) {
    if (task.parent_task_id) connect(task.id, 'pai', task.parent_task_id, 'filha')
    const branch = task.git_branch?.trim()
    join(task.id, 'mesmo_pr', task.pr_url?.trim().replace(/\/+$/, '') ?? null)
    if (branch && !FIXED_BRANCHES.has(branch)) {
      const own = scopes.get(task.id)!
      for (const scope of own.length > 0 ? own : ['']) {
        join(task.id, 'mesma_branch', `${scope}\0${branch}`)
      }
    }
    join(task.id, 'mesmo_marco', task.milestone_id)
    join(task.id, 'irma', task.parent_task_id)
    join(task.id, 'mesmo_projeto', task.project_id)
  }
  for (const { task_id, path } of files) {
    for (const scope of scopes.get(task_id)!) {
      join(task_id, 'mesmo_arquivo', scope, path)
    }
  }
  const dependencies = db
    .prepare('SELECT task_id, depends_on_task_id FROM task_dependencies')
    .all() as { task_id: number; depends_on_task_id: number }[]
  for (const { task_id, depends_on_task_id } of dependencies) {
    connect(task_id, 'requisito', depends_on_task_id, 'dependente')
  }
  const cited = loadCitations(db)
  const citations = cited.citations.filter(({ from, to }) =>
    [from, to].every(({ kind, id }) => kind !== 'task' || has(id))
  )
  for (const { from, to } of citations) {
    if (from.kind === 'task' && to.kind === 'task') connect(from.id, 'citada', to.id, 'cita')
  }
  for (const [group, { link, file, members }] of groups) {
    if (members.size < 2) continue
    const to = [...members]
    for (const id of to) edges.get(id)!.push({ link, to, group, file })
  }
  for (const list of edges.values()) list.sort((a, b) => rank(a.link) - rank(b.link))

  const projects = db.prepare('SELECT id, name, working_dir FROM projects').all() as GraphProject[]
  return { tasks, projects, files, edges, pages: cited.pages, citations, home }
}

const rank = (link: TaskLink): number => TASK_LINKS.indexOf(link)

/** Da ligação mais forte para a mais fraca; na mesma força, a mais recente primeiro. */
export function linkedTasks(graph: TaskGraph, id: number): LinkedTask[] {
  const found = new Map<number, LinkedTask>()
  for (const { link, to, file } of graph.edges.get(id) ?? []) {
    for (const other of to) {
      if (other === id) continue
      const item = found.get(other) ?? { task: graph.tasks.get(other)!, links: [], files: [] }
      found.set(other, item)
      if (!item.links.includes(link)) item.links.push(link)
      if (file && !item.files.includes(file)) item.files.push(file)
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      rank(a.links[0]) - rank(b.links[0]) ||
      b.task.updated_at.localeCompare(a.task.updated_at) ||
      b.task.id - a.task.id
  )
}

/** Tasks e páginas que o nó cita (`citada`) ou que o citam (`cita`); as citadas e as recentes primeiro. */
export function citationsOf(
  graph: TaskGraph,
  node: GraphNode
): { tasks: LinkedTask[]; pages: LinkedPage[] } {
  const tasks = new Map<number, LinkedTask>()
  const pages = new Map<number, LinkedPage>()
  const add = (link: TaskLink, { kind, id }: GraphNode): void => {
    if (kind === 'project') return
    if (kind === 'task') {
      const item = tasks.get(id) ?? { task: graph.tasks.get(id)!, links: [], files: [] }
      tasks.set(id, { ...item, links: [...item.links, link] })
      return
    }
    const item = pages.get(id) ?? { page: graph.pages.get(id)!, links: [] }
    pages.set(id, { ...item, links: [...item.links, link] })
  }
  const isNode = ({ kind, id }: GraphNode): boolean => kind === node.kind && id === node.id
  for (const { from, to } of graph.citations) if (isNode(from)) add('citada', to)
  for (const { from, to } of graph.citations) if (isNode(to)) add('cita', from)
  return {
    tasks: [...tasks.values()].sort(
      (a, b) =>
        rank(a.links[0]) - rank(b.links[0]) || b.task.updated_at.localeCompare(a.task.updated_at)
    ),
    pages: [...pages.values()].sort(
      (a, b) =>
        rank(a.links[0]) - rank(b.links[0]) || b.page.updated_at.localeCompare(a.page.updated_at)
    )
  }
}

/** Irmã ou mesmo projeto, sem outra ligação, não passam do teto cada uma. */
export function withoutFlood(items: LinkedTask[], max = GRAPH_LIMITS.weak): LinkedTask[] {
  const seen = { irma: 0, mesmo_projeto: 0 }
  return items.filter(({ links: [link] }) =>
    link === 'irma' || link === 'mesmo_projeto' ? ++seen[link] <= max : true
  )
}

function search(
  graph: TaskGraph,
  from: number,
  to: number,
  skip: ReadonlySet<TaskLink>,
  limits: { depth: number; visited: number }
): { ids: number[] | null; cut: boolean } {
  const cameFrom = new Map<number, number | null>([[from, null]])
  const opened = new Set<string>()
  let level = [from]
  for (let depth = 0; level.length > 0 && !cameFrom.has(to); depth++) {
    if (depth === limits.depth) return { ids: null, cut: false }
    const next: number[] = []
    for (const id of level) {
      for (const edge of graph.edges.get(id) ?? []) {
        if (skip.has(edge.link) || (edge.group && opened.has(edge.group))) continue
        if (edge.group) opened.add(edge.group)
        for (const other of edge.to) {
          if (cameFrom.has(other)) continue
          if (cameFrom.size >= limits.visited) return { ids: null, cut: true }
          cameFrom.set(other, id)
          next.push(other)
        }
      }
    }
    level = next
  }
  if (!cameFrom.has(to)) return { ids: null, cut: false }
  const ids: number[] = []
  for (let id: number | null = to; id !== null; id = cameFrom.get(id)!) ids.unshift(id)
  return { ids, cut: false }
}

/**
 * A cadeia mais curta entre duas tasks; `tasks` vazio quando não há. Irmãs passam pela pai, e o mesmo
 * projeto só entra quando nada mais as liga.
 */
export function pathBetween(
  graph: TaskGraph,
  from: number,
  to: number,
  limits: { depth: number; visited: number } = GRAPH_LIMITS
): GraphPath {
  const strong = search(graph, from, to, new Set(['irma', 'mesmo_projeto']), limits)
  const { ids, cut } = strong.ids ? strong : search(graph, from, to, new Set(['irma']), limits)
  return {
    cut: !ids && (cut || strong.cut),
    tasks: (ids ?? []).map((id, index, all) => {
      const step = index > 0 && linkedTasks(graph, all[index - 1]).find((x) => x.task.id === id)
      return step || { task: graph.tasks.get(id)!, links: [], files: [] }
    })
  }
}

const inScope = (graph: TaskGraph, taskId: number, scopes: string[]): boolean => {
  const task = graph.tasks.get(taskId)
  return Boolean(task && taskScopes(graph, task).some((scope) => scopes.includes(scope)))
}

/** Quem gravou o arquivo num checkpoint vem antes de quem só tem achado sobre ele. */
export function tasksOfFile(graph: TaskGraph, path: string, scopes: string[]): FileTask[] {
  const found = new Map<number, FileTask>()
  const refs = graph.files
    .filter((ref) => ref.path === path && inScope(graph, ref.task_id, scopes))
    .sort((a, b) => a.source.localeCompare(b.source) * -1 || b.at.localeCompare(a.at))
  for (const { task_id, source, why, at } of refs) {
    const item = found.get(task_id)
    if (!item) {
      found.set(task_id, { task: graph.tasks.get(task_id)!, links: [source], why, at })
      continue
    }
    if (!item.links.includes(source)) item.links.push(source)
    item.why ??= why
  }
  return [...found.values()]
}

export function findingsInScope(
  graph: TaskGraph,
  findings: Finding[],
  scopes: string[]
): Finding[] {
  return findings.filter(({ source_task_id, task_id }) =>
    inScope(
      graph,
      source_task_id && graph.tasks.has(source_task_id) ? source_task_id : task_id,
      scopes
    )
  )
}
