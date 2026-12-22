import { UNTITLED_PAGE } from '@shared/notebookTree'
import {
  MENTION_GROUP_LIMIT,
  MENTION_TYPES,
  type MentionGroup,
  type MentionItem,
  type MentionType
} from '@shared/mentions'
import type { TaskStatus } from '@shared/types'
import type { SqliteLike } from './tagQueries'

interface Row {
  id: number
  label: string
  origin: string | null
  color: string | null
  status: TaskStatus | null
  icon: string | null
}

const SOURCES: Record<MentionType, { select: string; from: string; where: string; order: string }> =
  {
    task: {
      select: `t.id, t.name AS label, t.status, p.color, NULL AS icon,
        COALESCE(p.name, 'Sem projeto') || COALESCE(' / ' || parent.name, '') AS origin`,
      from: `tasks t
        LEFT JOIN tasks parent ON parent.id = t.parent_task_id
        LEFT JOIN projects p ON p.id = COALESCE(t.project_id, parent.project_id)`,
      where: 't.is_archived = 0 AND t.name LIKE ?',
      order: 't.updated_at DESC'
    },
    page: {
      select: `pg.id, pg.title AS label, NULL AS status, NULL AS color, NULL AS icon, n.name || ' / ' || s.name AS origin`,
      from: `notebook_pages pg
        JOIN notebook_sections s ON s.id = pg.section_id
        JOIN notebooks n ON n.id = s.notebook_id`,
      where: 'pg.title LIKE ?',
      order: 'pg.updated_at DESC'
    },
    project: {
      select: 'p.id, p.name AS label, NULL AS status, p.color, NULL AS icon, a.name AS origin',
      from: 'projects p LEFT JOIN areas a ON a.id = p.area_id',
      where: "p.status != 'archived' AND p.name LIKE ?",
      order: 'p.updated_at DESC'
    },
    context: {
      select: 'c.id, c.name AS label, NULL AS status, NULL AS color, c.icon, NULL AS origin',
      from: 'contexts c',
      where: 'c.name LIKE ?',
      order: 'c.name'
    }
  }

export function searchMentions(
  db: SqliteLike,
  query: string,
  only?: { type: MentionType; limit: number }
): MentionGroup[] {
  const like = `%${query}%`
  const groups: MentionGroup[] = []
  for (const type of only ? [only.type] : MENTION_TYPES) {
    const src = SOURCES[type]
    const { n } = db
      .prepare(`SELECT COUNT(*) AS n FROM ${src.from} WHERE ${src.where}`)
      .get(like) as { n: number }
    if (!n) continue
    const rows = db
      .prepare(
        `SELECT ${src.select} FROM ${src.from} WHERE ${src.where} ORDER BY ${src.order} LIMIT ?`
      )
      .all(like, only?.limit ?? MENTION_GROUP_LIMIT) as Row[]
    const items: MentionItem[] = rows.map((r) => ({
      ...r,
      label: r.label || UNTITLED_PAGE,
      type
    }))
    groups.push({ type, total: n, items })
  }
  return groups
}
