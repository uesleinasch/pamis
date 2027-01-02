import { CircleAlert, CircleDashed, CirclePause, CirclePlay, type LucideIcon } from 'lucide-react'
import type { Team, TeamSummary } from '@shared/types'
import { TEAM_DEFAULT_LIMITS } from '@shared/teamTree'
import { STATUS_COLORS, USER_COLORS } from '@renderer/theme/semantic'
import { deliveriesNotice } from '@renderer/components/projects/projectDelivery'

export type TeamQueueState = 'andando' | 'parada' | 'sem_modelo' | 'vazia'

export const TEAM_QUEUE: Record<
  TeamQueueState,
  { label: string; icon: LucideIcon; colors: (typeof STATUS_COLORS)['inbox'] }
> = {
  andando: { label: 'Trabalhando', icon: CirclePlay, colors: STATUS_COLORS.executando },
  parada: { label: 'Fila parada', icon: CirclePause, colors: STATUS_COLORS.aguardando },
  sem_modelo: { label: 'Sem modelo', icon: CircleAlert, colors: STATUS_COLORS.aguardando },
  vazia: { label: 'Sem fila', icon: CircleDashed, colors: STATUS_COLORS.inbox }
}

export const DEFAULT_TEAM_COLOR: string = USER_COLORS[6]

export type TeamTab = 'org' | 'tarefas' | 'entrada' | 'fila' | 'config'

export const TEAM_TABS: readonly TeamTab[] = ['org', 'tarefas', 'entrada', 'fila', 'config']

export const isTeamTab = (value: string | null): value is TeamTab =>
  TEAM_TABS.includes(value as TeamTab)

export function teamQueueState(
  team: Pick<TeamSummary, 'running_runs' | 'paused_runs' | 'default_model'>
): TeamQueueState {
  if (team.paused_runs > 0) return 'parada'
  if (team.running_runs > 0) return 'andando'
  return team.default_model ? 'vazia' : 'sem_modelo'
}

export function isFactoryLimits(team: Pick<Team, keyof typeof TEAM_DEFAULT_LIMITS>): boolean {
  return (Object.keys(TEAM_DEFAULT_LIMITS) as (keyof typeof TEAM_DEFAULT_LIMITS)[]).every(
    (key) => team[key] === TEAM_DEFAULT_LIMITS[key]
  )
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function teamDeleteBlockers(
  tasks: number,
  workflows: number,
  deliveries = 0,
  linked: readonly string[] = []
): string | null {
  const parts = [
    deliveriesNotice(deliveries),
    tasks > 0 &&
      `${count(tasks, 'tarefa está', 'tarefas estão')} com este time (tire o time delas)`,
    workflows > 0 &&
      `${count(workflows, 'workflow é', 'workflows são')} do time (mova para outro time ou para Global)`,
    linked.length > 0 &&
      `ele usa ${linked.join(', ')}, de outro time (tire o time nas opções do workflow)`
  ].filter(Boolean)
  return parts.length ? `${parts.join('; ')}.` : null
}

export function entryChain(team: Pick<TeamSummary, 'entry'>): string[] {
  return team.entry.filter((e) => e.enabled).map((e) => e.workflow_name)
}

export interface TeamEntryRef {
  team: TeamSummary
  position: number
  mode: TeamSummary['entry'][number]['mode']
}

export function entryOf(
  teams: readonly TeamSummary[],
  workflowId: number,
  prefer: number | null = null
): TeamEntryRef | null {
  const ordered = [...teams].sort((a, b) => Number(b.id === prefer) - Number(a.id === prefer))
  for (const team of ordered) {
    const active = team.entry.filter((e) => e.enabled)
    const index = active.findIndex((e) => e.workflow_id === workflowId)
    if (index >= 0) return { team, position: index + 1, mode: active[index].mode }
  }
  return null
}
