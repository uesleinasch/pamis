import type { Json, Pamis } from './app'

/** Data local `days` dias atrás, na hora e minuto dados. */
export function daysAgo(days: number, hour: number, minute = 0): Date {
  const date = new Date()
  date.setHours(hour, minute, 0, 0)
  date.setDate(date.getDate() - days)
  return date
}

/** Sessão de tempo encerrada pela MCP: lança tempo manual e move a sessão para o horário dado. */
export async function addSession(
  pamis: Pamis,
  taskId: number,
  start: Date,
  minutes: number
): Promise<void> {
  await pamis.mcp('timer', { action: 'add_manual_time', task_id: taskId, minutes })
  const [entry] = pamis.sql(
    'SELECT id FROM time_entries WHERE task_id = ? ORDER BY id DESC LIMIT 1',
    taskId
  )
  await pamis.mcp('time_entries', {
    action: 'update',
    entry_id: entry.id,
    start: start.toISOString(),
    end: new Date(start.getTime() + minutes * 60_000).toISOString()
  })
}

/** Cria pela MCP e devolve o id (o formato de `created` muda por entidade). */
export async function createStructure(
  pamis: Pamis,
  entity: 'project' | 'context' | 'area' | 'goal',
  name: string,
  fields: Json = {}
): Promise<number> {
  const res = await pamis.mcp('manage_structure', { entity, action: 'create', name, fields })
  return (typeof res.created === 'number' ? res.created : res.created.id) as number
}
