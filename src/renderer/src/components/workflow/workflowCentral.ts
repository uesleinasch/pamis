import type {
  Agent,
  AgentSkill,
  ClaudeStatus,
  Team,
  TeamMember,
  Workflow,
  WorkflowGraph,
  WorkflowRunFilters,
  WorkflowRunStatus,
  WorkflowRunSummary,
  WorkflowSchedule
} from '@shared/types'
import { parseSqlTime } from '@shared/healthLimits'
import { effectiveRunSettings } from '@shared/workflowGraph'
import { usesTeam } from './sharedWorkflow'
import { RUN_ORIGINS } from './runStateMeta'

const DAY_MS = 24 * 60 * 60 * 1000
const ACTIVE: WorkflowRunStatus[] = ['fila', 'rodando', 'pausada', 'aguardando']

export function fetchWorkflowRuns(
  filters: WorkflowRunFilters | null,
  list: (filters: WorkflowRunFilters) => Promise<WorkflowRunSummary[]>
): Promise<WorkflowRunSummary[]> {
  return filters ? list(filters) : Promise.resolve([])
}

export interface WorkflowRunStats {
  last: WorkflowRunSummary | null
  active: WorkflowRunSummary | null
  runs7: number
  cost7: number
}

export const NO_RUNS: WorkflowRunStats = { last: null, active: null, runs7: 0, cost7: 0 }

export const isActiveRun = (run: WorkflowRunSummary): boolean => ACTIVE.includes(run.status)

export const ranInLastWeek = (run: WorkflowRunSummary, now: Date): boolean =>
  now.getTime() - parseSqlTime(run.created_at).getTime() <= 7 * DAY_MS

/** `runs` vem do mais novo para o mais antigo, como `workflowRun:list` devolve. */
export function runStatsByWorkflow(
  runs: readonly WorkflowRunSummary[],
  now: Date
): Map<number, WorkflowRunStats> {
  const stats = new Map<number, WorkflowRunStats>()
  for (const run of runs) {
    const current = stats.get(run.workflow_id) ?? { ...NO_RUNS, last: run }
    if (!current.active && isActiveRun(run)) current.active = run
    if (ranInLastWeek(run, now)) {
      current.runs7 += 1
      current.cost7 += run.cost_usd
    }
    stats.set(run.workflow_id, current)
  }
  return stats
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function runTimeLabel(run: WorkflowRunSummary, now: Date): string {
  const at = parseSqlTime(run.started_at ?? run.created_at)
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  return at.toDateString() === now.toDateString()
    ? time
    : `${pad(at.getDate())}/${pad(at.getMonth() + 1)} ${time}`
}

export const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const DEFAULT_TIME = '09:00'
export const DEFAULT_SCHEDULE: WorkflowSchedule = { type: 'diario', time: DEFAULT_TIME }

export function withScheduleKind(
  schedule: WorkflowSchedule | null,
  type: WorkflowSchedule['type']
): WorkflowSchedule {
  const time = schedule && 'time' in schedule ? schedule.time : DEFAULT_TIME
  if (type === 'diario') return { type, time }
  if (type === 'semanal')
    return { type, time, days: schedule?.type === 'semanal' ? schedule.days : [1, 2, 3, 4, 5] }
  return { type, minutes: schedule?.type === 'intervalo' ? schedule.minutes : 120 }
}

export function toggleScheduleDay(days: readonly number[], day: number, on: boolean): number[] {
  const next = on ? [...new Set([...days, day])] : days.filter((d) => d !== day)
  return (next.length ? next : [...days]).sort((a, b) => a - b)
}

export function scheduleLabel(schedule: WorkflowSchedule): string {
  if (schedule.type === 'diario') return `Diário ${schedule.time}`
  if (schedule.type === 'intervalo')
    return schedule.minutes % 60 === 0
      ? `A cada ${schedule.minutes / 60} h`
      : `A cada ${schedule.minutes} min`
  const days = [...schedule.days].sort((a, b) => a - b)
  const label =
    days.join() === '1,2,3,4,5' ? 'Seg a sex' : days.map((day) => WEEKDAYS[day]).join(', ')
  return `${label} ${schedule.time}`
}

export const taskWorkflows = (workflows: Workflow[] | null, keepId?: number | null): Workflow[] =>
  (workflows ?? []).filter((w) => w.by_task || w.id === keepId)

export type TriggerKind = 'entrada' | 'agenda' | 'task' | 'manual'

export interface WorkflowTrigger {
  kind: TriggerKind
  text: string
  off: boolean
}

export function workflowTriggers(workflow: Workflow, teamEntry = false): WorkflowTrigger[] {
  const triggers: WorkflowTrigger[] = []
  if (teamEntry) triggers.push({ kind: 'entrada', text: 'Tarefa recebida', off: false })
  if (workflow.schedule)
    triggers.push({
      kind: 'agenda',
      text: scheduleLabel(workflow.schedule) + (workflow.schedule_enabled ? '' : ' · pausada'),
      off: !workflow.schedule_enabled
    })
  if (workflow.by_task) triggers.push({ kind: 'task', text: 'Pela task', off: false })
  return triggers.length ? triggers : [{ kind: 'manual', text: 'Manual', off: true }]
}

const agendaOn = (workflow: Workflow): WorkflowSchedule | null =>
  workflow.schedule_enabled ? workflow.schedule : null

export function startTrigger(workflow: Workflow, entryTeam: string | null): WorkflowTrigger {
  const schedule = agendaOn(workflow)
  if (entryTeam) return { kind: 'entrada', text: `Tarefa recebida · ${entryTeam}`, off: false }
  if (schedule) return { kind: 'agenda', text: scheduleLabel(schedule), off: false }
  if (workflow.by_task) return { kind: 'task', text: 'Manual ou pela task', off: false }
  return { kind: 'manual', text: 'Manual', off: false }
}

export function triggerSummary(workflow: Workflow): string {
  const schedule = agendaOn(workflow)
  return [schedule && scheduleLabel(schedule), workflow.by_task && 'Pela task', 'Manual']
    .filter(Boolean)
    .join(' · ')
}

export type TeamFilter = 'all' | 'global' | number

export function teamFilterFromParam(value: string | null): TeamFilter {
  if (value === 'global') return 'global'
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : 'all'
}

export const teamFilterQuery = (team: TeamFilter): string => (team === 'all' ? '' : `?team=${team}`)

export interface WorkflowListFilter {
  team: TeamFilter
  projectId: number | null
  search: string
}

export function filterWorkflows(
  workflows: readonly Workflow[],
  { team, projectId, search }: WorkflowListFilter
): Workflow[] {
  const needle = search.trim().toLowerCase()
  return workflows.filter(
    (w) =>
      (team === 'all' ||
        (team === 'global' ? w.team_id === null : usesTeam(w, team) || w.team_id === null)) &&
      (projectId === null || w.project_id === projectId) &&
      (!needle || `${w.name} ${w.description}`.toLowerCase().includes(needle))
  )
}

export const formatUsd = (value: number): string => `US$ ${value.toFixed(2).replace('.', ',')}`

export function stepLimitsText(
  wf: Pick<Workflow, 'step_timeout_seconds' | 'step_budget_usd'>,
  separator = ' e '
): string {
  const minutes = `${Math.round(wf.step_timeout_seconds / 60)} min por passo`
  return wf.step_budget_usd ? `${formatUsd(wf.step_budget_usd)}${separator}${minutes}` : minutes
}

export interface InheritedDirs {
  project: string | null
  team: string | null
}

export function inheritedDirText({ project, team }: InheritedDirs): string {
  if (project) return `${project} · do projeto`
  if (team) return `${team} · do time`
  return '~ · padrão'
}

export function runFolderText(
  wf: Pick<Workflow, 'working_dir' | 'project_id' | 'team_id'>,
  taskDir: string | null,
  inherited?: InheritedDirs
): string {
  if (taskDir) return `${taskDir} · da task`
  if (wf.working_dir) return wf.working_dir
  if (inherited) return inheritedDirText(inherited)
  if (wf.project_id != null) return wf.team_id != null ? 'a do projeto ou do time' : 'a do projeto'
  return wf.team_id != null ? 'a do time' : '~ · padrão'
}

export function runModalSettings(
  wf: Pick<Workflow, 'team_id' | 'default_model' | 'permission_mode'>,
  team: Pick<Team, 'default_model' | 'permission_mode'> | null | undefined,
  taskModel?: string | null
): { model: string | null; fullAccess: boolean; ready: boolean } {
  return {
    ...effectiveRunSettings(wf, team, taskModel),
    ready: wf.team_id == null || team !== undefined
  }
}

export type ClaudeState = 'missing' | 'logged-out' | 'expiring' | 'mcp-off' | 'ok'

export const LOGIN_WARNING_DAYS = 3

export function loginDaysLeft(status: ClaudeStatus, now: Date): number | null {
  if (!status.login_expires_at) return null
  const expires = new Date(status.login_expires_at).getTime()
  if (Number.isNaN(expires)) return null
  return Math.max(0, Math.ceil((expires - now.getTime()) / DAY_MS))
}

export function claudeState(status: ClaudeStatus, now: Date): ClaudeState {
  if (!status.binary) return 'missing'
  if (!status.logged_in) return 'logged-out'
  const days = loginDaysLeft(status, now)
  if (days !== null && days <= LOGIN_WARNING_DAYS) return 'expiring'
  if (!status.mcp_running) return 'mcp-off'
  return 'ok'
}

export function runBlockedReason(state: ClaudeState | null): string | null {
  if (state === 'missing') return 'Claude Code não encontrado: instale e faça login para rodar.'
  if (state === 'logged-out') return 'Claude Code sem login: faça login para rodar.'
  return null
}

export interface ActiveRunCounts {
  rodando: number
  pausada: number
  aguardando: number
  fila: number
}

export function activeRunCounts(runs: readonly WorkflowRunSummary[]): ActiveRunCounts {
  const counts: ActiveRunCounts = { rodando: 0, pausada: 0, aguardando: 0, fila: 0 }
  for (const r of runs) if (r.status in counts) counts[r.status as keyof ActiveRunCounts]++
  return counts
}

export function runOriginText(
  run: WorkflowRunSummary,
  teamName: string | null,
  intakeTotal = 0
): string {
  const task = run.task_id === null ? '' : `#${run.task_id}`
  if (run.origin === 'task') return task ? `Task ${task}` : 'Task'
  if (run.origin === 'time') {
    const position =
      run.intake_position !== null && intakeTotal > 1
        ? ` ${run.intake_position}/${intakeTotal}`
        : ''
    return [teamName ?? 'Time', task].filter(Boolean).join(' · ') + position
  }
  return [RUN_ORIGINS[run.origin].label, task].filter(Boolean).join(' · ')
}

export interface LeanItem {
  key: string
  kind: 'mcp' | 'agent' | 'skill'
  name: string
}

export function leanItems(
  graph: WorkflowGraph,
  members: Pick<TeamMember, 'id' | 'agent_id'>[],
  agents: Pick<Agent, 'id' | 'name' | 'skill_ids'>[],
  skills: Pick<AgentSkill, 'id' | 'name'>[]
): LeanItem[] {
  const agentIds = new Set<number>()
  const skillIds = new Set<number>()
  for (const node of graph.nodes) {
    const agentId =
      node.type === 'membro'
        ? members.find((m) => m.id === node.member_id)?.agent_id
        : node.type === 'agente'
          ? node.agent_id
          : null
    if (agentId != null) agentIds.add(agentId)
    node.skill_ids?.forEach((id) => skillIds.add(id))
  }
  const used = agents.filter((a) => agentIds.has(a.id))
  used.forEach((a) => a.skill_ids.forEach((id) => skillIds.add(id)))
  return [
    { key: 'mcp', kind: 'mcp' as const, name: 'MCP da Pamis' },
    ...used.map((a) => ({ key: `a${a.id}`, kind: 'agent' as const, name: a.name })),
    ...skills
      .filter((k) => skillIds.has(k.id))
      .map((k) => ({ key: `s${k.id}`, kind: 'skill' as const, name: k.name }))
  ]
}
