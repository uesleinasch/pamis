import { UNTITLED_PAGE } from '@shared/notebookTree'
import type { SqliteLike } from './tagQueries'

export interface GraphNode {
  kind: 'task' | 'project' | 'page'
  id: number
}

export interface Citation {
  from: GraphNode
  to: GraphNode
}

export interface GraphPage {
  id: number
  name: string
  notebook: string
  section: string
  /** O único projeto que a página cita; `null` com nenhum ou vários. */
  project_id: number | null
  updated_at: string
}

function mentionsIn(notes: string): GraphNode[] {
  const found = new Map<string, GraphNode>()
  const walk = (node: {
    type?: string
    attrs?: Record<string, unknown>
    content?: unknown
  }): void => {
    const kind = node?.type === 'mention' && node.attrs?.entityType
    if (kind === 'task' || kind === 'project' || kind === 'page') {
      const id = Number(node.attrs!.id)
      found.set(`${kind}:${id}`, { kind, id })
    }
    if (Array.isArray(node?.content)) node.content.forEach(walk)
  }
  try {
    walk(JSON.parse(notes))
  } catch {
    return []
  }
  return [...found.values()]
}

/** Quem cita quem nas notas de tasks e páginas, só entre itens que existem, e todas as páginas. */
export function loadCitations(db: SqliteLike): {
  citations: Citation[]
  pages: Map<number, GraphPage>
} {
  const pages = new Map(
    (
      db
        .prepare(
          `SELECT pg.id, pg.title AS name, n.name AS notebook, s.name AS section, pg.updated_at
           FROM notebook_pages pg
           JOIN notebook_sections s ON s.id = pg.section_id
           JOIN notebooks n ON n.id = s.notebook_id`
        )
        .all() as Omit<GraphPage, 'project_id'>[]
    ).map((page): [number, GraphPage] => [
      page.id,
      { ...page, name: page.name || UNTITLED_PAGE, project_id: null }
    ])
  )
  const notes = db
    .prepare(
      `SELECT 'task' AS kind, id, notes FROM tasks WHERE notes LIKE '%"mention"%'
       UNION ALL
       SELECT 'page', id, notes FROM notebook_pages WHERE notes LIKE '%"mention"%'`
    )
    .all() as { kind: 'task' | 'page'; id: number; notes: string }[]
  const written = notes.flatMap(({ kind, id, notes }) =>
    mentionsIn(notes).map((to): Citation => ({ from: { kind, id }, to }))
  )
  const idsOf = (kind: GraphNode['kind']): string =>
    JSON.stringify(written.filter(({ to }) => to.kind === kind).map(({ to }) => to.id))
  const taskProjects = new Map(
    (
      db
        .prepare(
          `SELECT t.id, p.id AS project_id
           FROM tasks t
           LEFT JOIN tasks parent ON parent.id = t.parent_task_id
           LEFT JOIN projects p ON p.id = COALESCE(t.project_id, parent.project_id)
           WHERE t.id IN (SELECT value FROM json_each(?))`
        )
        .all(idsOf('task')) as { id: number; project_id: number | null }[]
    ).map((task) => [task.id, task.project_id])
  )
  const projects = new Set(
    (
      db
        .prepare('SELECT id FROM projects WHERE id IN (SELECT value FROM json_each(?))')
        .all(idsOf('project')) as { id: number }[]
    ).map(({ id }) => id)
  )
  const known = { task: taskProjects, project: projects, page: pages }
  const citations = written.filter(
    ({ from, to }) =>
      known[to.kind].has(to.id) &&
      (from.kind !== 'page' || pages.has(from.id)) &&
      (from.kind !== to.kind || from.id !== to.id)
  )

  const byPage = new Map<number, GraphNode[]>()
  for (const { from, to } of citations) {
    if (from.kind === 'page') byPage.set(from.id, [...(byPage.get(from.id) ?? []), to])
  }
  const projectsOf = (id: number): number[] =>
    (byPage.get(id) ?? []).flatMap((to) => {
      const project = to.kind === 'project' ? to.id : to.kind === 'task' && taskProjects.get(to.id)
      return project ? [project] : []
    })
  for (const [id, cited] of byPage) {
    const near = cited.flatMap((to) => (to.kind === 'page' ? projectsOf(to.id) : []))
    const all = new Set([...projectsOf(id), ...near])
    if (all.size === 1) pages.get(id)!.project_id = [...all][0]
  }
  return { citations, pages }
}
