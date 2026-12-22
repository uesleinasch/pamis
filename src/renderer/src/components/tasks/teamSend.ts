import type { Task } from '@shared/types'
import { plural } from './bulkActionText'

type SendTask = Pick<Task, 'id' | 'team_id' | 'is_blocked'>

export interface TeamSendPlan<T extends SendTask> {
  same: T[]
  moving: T[]
  blocked: T[]
  fresh: T[]
}

export function planTeamSend<T extends SendTask>(
  tasks: readonly T[],
  teamId: number | null
): TeamSendPlan<T> {
  if (teamId === null) return { same: [], moving: [], blocked: [], fresh: [] }
  const same = tasks.filter((t) => t.team_id === teamId)
  const others = tasks.filter((t) => t.team_id !== teamId)
  const fresh = others.filter((t) => !t.is_blocked)
  return {
    same,
    moving: fresh.filter((t) => t.team_id != null),
    blocked: others.filter((t) => t.is_blocked),
    fresh
  }
}

export function teamSendSummary(
  teamName: string,
  sent: number,
  refused: readonly number[],
  hasEntries: boolean
): { success: string | null; warning: string | null } {
  const success = sent
    ? `${plural(sent, 'tarefa enviada', 'tarefas enviadas')} ao time ${teamName}. ${
        hasEntries
          ? 'Cada uma entra na fila, uma depois da outra.'
          : 'O time não tem workflow de entrada: ficam só marcadas.'
      }`
    : refused.length
      ? null
      : `Nada mudou: as tarefas já estavam no time ${teamName}.`
  const warning = refused.length
    ? `${plural(refused.length, 'tarefa bloqueada ficou', 'tarefas bloqueadas ficaram')} de fora (${refused
        .map((id) => `#${id}`)
        .join(', ')}): conclua as dependências antes de enviar ao time.`
    : null
  return { success, warning }
}
