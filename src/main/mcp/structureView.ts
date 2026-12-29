import type { Area, Context, Goal, Project } from '@shared/types'
import type { TagUsageRow } from '../tagQueries'
import { capList } from './listCap'
import { withoutEmpty } from './taskView'

const MAX_TEXT = 160
const HIDDEN = [
  'color',
  'icon',
  'created_at',
  'updated_at',
  'last_activity_at',
  'total_seconds',
  'completed_task_count'
]

export interface StructureLists {
  projects: Project[]
  contexts: Context[]
  tags: TagUsageRow[]
  areas: Area[]
  goals: Goal[]
}

const cutText = (value: unknown): unknown =>
  typeof value === 'string' && value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value

function compactRow(row: object): object {
  const closed = 'status' in row && (row.status === 'done' || row.status === 'archived')
  if (closed) {
    const { id, name, status } = row as Project
    return { id, name, status }
  }
  const view = withoutEmpty(row as Record<string, unknown>, HIDDEN)
  for (const key of ['description', 'outcome']) if (key in view) view[key] = cutText(view[key])
  return view
}

export function structureReply(lists: StructureLists, maxChars?: number): Record<string, unknown> {
  const reply: Record<string, object[]> = {}
  const cut: string[] = []
  for (const [name, rows] of Object.entries(lists) as [string, object[]][]) {
    reply[name] = capList(rows.map(compactRow), maxChars)
    if (reply[name].length < rows.length) {
      cut.push(`${name}: ${reply[name].length} de ${rows.length}`)
    }
  }
  if (cut.length === 0) return reply
  return {
    hint: `Lista cortada pelo tamanho (${cut.join('; ')}). detail=full traz tudo.`,
    ...reply
  }
}
