import {
  CircleCheck,
  CircleDashed,
  CirclePause,
  CirclePlay,
  Clock,
  type LucideIcon
} from 'lucide-react'
import type {
  TaskTeamBadge,
  TeamEntryWorkflow,
  TeamQueueCount,
  TeamQueueRun,
  WorkflowRunSummary
} from '@shared/types'
import { CHAIN_BROKEN } from '@shared/teamTree'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import type { RunChipState } from '@renderer/components/workflow/runStateMeta'

export const TASK_TEAM_ANCHOR = 'ct-task-team'

export type TaskQueueState = 'andando' | 'espera' | 'parada' | 'concluida' | 'marcada'

export const TASK_QUEUE: Record<
  TaskQueueState,
  { label: string; icon: LucideIcon; colors: (typeof STATUS_COLORS)['inbox'] }
> = {
  andando: { label: 'Trabalhando', icon: CirclePlay, colors: STATUS_COLORS.executando },
  espera: { label: 'Na fila', icon: Clock, colors: STATUS_COLORS.inbox },
  parada: { label: 'Fila parada', icon: CirclePause, colors: STATUS_COLORS.aguardando },
  concluida: { label: 'Concluída', icon: CircleCheck, colors: STATUS_COLORS.finalizada },
  marcada: { label: 'Só marcada', icon: CircleDashed, colors: STATUS_COLORS.inbox }
}

export type IntakeRun = WorkflowRunSummary &
  Partial<
    Pick<
      TeamQueueRun,
      | 'task_name'
      | 'delivery_project'
      | 'current_member_id'
      | 'current_delegated_by_member_id'
      | 'current_depth'
    >
  >

export interface Intake {
  id: number
  task_id: number
  runs: IntakeRun[]
  state: TaskQueueState
}

const ACTIVE = new Set(['fila', 'rodando', 'pausada', 'aguardando'])

const STOPPED_OR_RUNNING = new Set(['rodando', 'pausada', 'aguardando'])

export function intakeState(runs: readonly Pick<WorkflowRunSummary, 'status'>[]): TaskQueueState {
  if (runs.some((r) => r.status === 'pausada' || r.status === 'aguardando')) return 'parada'
  if (runs.some((r) => r.status === 'rodando')) return 'andando'
  if (runs.some((r) => r.status === 'fila'))
    return runs.some((r) => r.status !== 'fila') ? 'andando' : 'espera'
  return runs.every((r) => r.status === 'cancelada') ? 'marcada' : 'concluida'
}

/** Junta o histórico do time com a fila (que traz tarefa e membro atual); a fila vence. */
export function groupIntakes(
  history: readonly WorkflowRunSummary[],
  queue: readonly TeamQueueRun[]
): Intake[] {
  const byId = new Map<number, IntakeRun>()
  for (const run of history) byId.set(run.id, run)
  for (const run of queue) byId.set(run.id, run)
  const groups = new Map<number, IntakeRun[]>()
  for (const run of byId.values()) {
    if (run.intake_id === null || run.task_id === null || run.parent_step_id !== null) continue
    const list = groups.get(run.intake_id) ?? []
    list.push(run)
    groups.set(run.intake_id, list)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([id, runs]) => {
      runs.sort((a, b) => (a.intake_position ?? 0) - (b.intake_position ?? 0) || a.id - b.id)
      return { id, task_id: runs[0].task_id as number, runs, state: intakeState(runs) }
    })
}

export const isActiveIntake = (intake: Intake): boolean =>
  intake.runs.some((r) => ACTIVE.has(r.status))

export interface QueueView {
  current: Intake | null
  waiting: Intake[]
  recent: Intake[]
}

export function queueView(intakes: readonly Intake[], recentLimit = 5): QueueView {
  const active = intakes.filter(isActiveIntake)
  const current =
    active.find((i) => i.state === 'andando' || i.state === 'parada') ?? active[0] ?? null
  return {
    current,
    waiting: active.filter((i) => i !== current),
    recent: intakes
      .filter((i) => !isActiveIntake(i))
      .reverse()
      .slice(0, recentLimit)
  }
}

export function latestIntakeByTask(intakes: readonly Intake[]): Map<number, Intake> {
  const latest = new Map<number, Intake>()
  for (const intake of intakes) latest.set(intake.task_id, intake)
  return latest
}

export function currentRun(intake: Intake): IntakeRun | null {
  return (
    intake.runs.find((r) => STOPPED_OR_RUNNING.has(r.status)) ??
    intake.runs.find((r) => r.status === 'fila') ??
    null
  )
}

export function intakeProgress(intake: Intake): string | null {
  const run = currentRun(intake)
  return run ? `${run.intake_position ?? 0} de ${intake.runs.length} · ${run.workflow_name}` : null
}

export function badgeQueue(intake: TaskTeamBadge['intake']): {
  state: TaskQueueState
  detail: string
} {
  const state = intakeState(intake)
  const run =
    intake.find((r) => STOPPED_OR_RUNNING.has(r.status)) ?? intake.find((r) => r.status === 'fila')
  const detail =
    state === 'andando' && run
      ? `${run.intake_position ?? 0} de ${intake.length} · ${run.workflow_name}${run.member_role ? ` · ${run.member_role}` : ''}`
      : state === 'espera'
        ? `Esperando a vez: ${intake.length} ${intake.length === 1 ? 'workflow' : 'workflows'} quando chegar`
        : state === 'parada'
          ? run?.status === 'aguardando'
            ? 'A execução espera sua resposta e a fila parou'
            : 'A execução pausou e a fila parou'
          : state === 'concluida'
            ? 'Os workflows de entrada terminaram'
            : intake.length
              ? 'A fila foi cancelada'
              : 'O time não tem workflow de entrada'
  return { state, detail }
}

export function intakeOutcome(intake: Intake): RunChipState {
  if (intake.runs.some((r) => r.status === 'falhou')) return 'falhou'
  return intake.runs.some((r) => r.status === 'cancelada') ? 'cancelada' : 'ok'
}

export const intakeCost = (intake: Intake): number =>
  intake.runs.reduce((sum, r) => sum + r.cost_usd, 0)

const listJoin = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}` : items[0]

export function chainNote(intake: Intake): string | null {
  const position = (r: IntakeRun): number => r.intake_position ?? 0
  const broken = intake.runs.filter((r) => r.error === CHAIN_BROKEN)
  if (!broken.length) return null
  const first = position(broken[0])
  const breaker = intake.runs
    .filter((r) => position(r) < first && r.intake_mode !== 'isolado' && r.status !== 'ok')
    .pop()
  const cancelled = `${listJoin(broken.map((r) => `o ${position(r)}º`))} em cadeia ${broken.length === 1 ? 'foi cancelado' : 'foram cancelados'}`
  const after = breaker ? position(breaker) : 0
  const isolated = intake.runs.filter(
    (r) => r.intake_mode === 'isolado' && r.status !== 'cancelada' && position(r) > after
  )
  const ran = !isolated.length
    ? ''
    : isolated.length === 1
      ? ', o isolado rodou'
      : ', os isolados rodaram'
  return `Cadeia interrompida${breaker ? ` no ${position(breaker)}º` : ''}: ${cancelled}${ran}.`
}

export interface EntryStep {
  workflow_id: number
  name: string
  note: string
}

export function entrySummary(
  entries: readonly Pick<TeamEntryWorkflow, 'workflow_id' | 'workflow_name' | 'mode' | 'enabled'>[]
): EntryStep[] {
  const on = entries.filter((e) => e.enabled)
  return on.map((e, i) => {
    const previous = on
      .slice(0, i)
      .reverse()
      .find((x) => x.mode === 'cadeia')
    const note =
      e.mode === 'isolado'
        ? 'isolado: recebe só a tarefa'
        : previous
          ? `em cadeia: recebe a saída de ${previous.workflow_name} em {{entrada}}`
          : 'em cadeia: o primeiro recebe só a tarefa'
    return { workflow_id: e.workflow_id, name: e.workflow_name, note }
  })
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length)
    return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

const tasks = (n: number): string => `${n} ${n === 1 ? 'tarefa' : 'tarefas'}`

export function teamQueueIndicator(
  counts: readonly TeamQueueCount[]
): { count: number; hint: string } | null {
  const busy = counts.filter((c) => c.working_tasks + c.waiting_tasks > 0)
  if (!busy.length) return null
  const count = busy.reduce((sum, c) => sum + c.working_tasks + c.waiting_tasks, 0)
  const hint = busy
    .map((c) => {
      const parts = [
        c.working_tasks > 0 && `${tasks(c.working_tasks)} em andamento`,
        c.waiting_tasks > 0 &&
          (c.working_tasks > 0
            ? `${c.waiting_tasks} esperando`
            : `${tasks(c.waiting_tasks)} esperando`)
      ].filter(Boolean)
      return `${c.team_name}: ${parts.join(', ')}`
    })
    .join('; ')
  return { count, hint }
}
