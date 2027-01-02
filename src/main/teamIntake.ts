import type {
  TaskStatus,
  TaskTeamBadge,
  TaskTeamState,
  TeamQueueCount,
  TeamQueueRun,
  WorkflowRunStatus,
  WorkflowRunSummary
} from '@shared/types'
import type { SqliteLike } from './tagQueries'
import { effectiveRunSettings } from '@shared/workflowGraph'
import { getTeam, listEntryWorkflows } from './teamQueries'
import {
  ACTIVE_RUN_STATUSES,
  DELIVERY_PROJECT_COLUMNS,
  DELIVERY_PROJECT_JOIN,
  RUN_SUMMARY_COLUMNS,
  closeRunIds,
  closeRuns,
  createRun,
  getRun,
  getWorkflow,
  listRuns,
  orphanWaitingSubRuns,
  placeholders,
  updateRun,
  withDeliveryProject
} from './workflowQueries'
import { BLOCKED_FOR_TEAM, CHAIN_BROKEN } from '@shared/teamTree'

export { BLOCKED_FOR_TEAM, CHAIN_BROKEN } from '@shared/teamTree'
export const LEFT_TEAM = 'A tarefa saiu do time.'
export const QUEUE_CANCELLED = 'Fila cancelada.'
export const NO_ENTRY_WORKFLOWS = 'O time não tem workflow de entrada ligado.'
export const INTAKE_IN_PROGRESS =
  'A tarefa ainda está na fila do time: espere o recebimento terminar ou cancele a fila antes de enviar de novo.'
export const APP_CLOSED = 'O app fechou com a execução em andamento.'
export const PARENT_GONE = 'O passo que rodou a sub-execução parou e não vai receber o resultado.'

export const runRoute = (runId: number): string => `/workflows/runs/${runId}`

const ENDED: WorkflowRunStatus[] = ['ok', 'falhou', 'cancelada']
const ended = (status: WorkflowRunStatus): boolean => ENDED.includes(status)

type IntakeRun = Pick<
  WorkflowRunSummary,
  'id' | 'status' | 'intake_position' | 'intake_mode' | 'output' | 'team_id'
>

type IntakeTask = { status: TaskStatus; team_id?: number | null }

export function teamAssignmentRefusal(
  task: { is_blocked?: boolean },
  teamId: number | null
): string | null {
  return teamId !== null && task.is_blocked ? BLOCKED_FOR_TEAM : null
}

const position = (run: IntakeRun): number => run.intake_position ?? 0

/** A run em cadeia anterior do mesmo recebimento: a saída dela vira {{entrada}}; se não deu certo, a cadeia parou. */
export function chainPrevious<T extends IntakeRun>(runs: T[], run: IntakeRun): T | undefined {
  if (run.intake_mode !== 'cadeia') return undefined
  return runs
    .filter((r) => r.intake_mode === 'cadeia' && position(r) < position(run))
    .sort((a, b) => position(b) - position(a))[0]
}

export function chainBroken(runs: IntakeRun[], run: IntakeRun): number[] {
  if (run.intake_mode !== 'cadeia' || (run.status !== 'falhou' && run.status !== 'cancelada')) {
    return []
  }
  return runs
    .filter((r) => r.intake_mode === 'cadeia' && r.status === 'fila' && position(r) > position(run))
    .map((r) => r.id)
}

/** Retomada a execução que parou a cadeia, as que ela cancelou voltam para a fila. */
export function restoreChain(db: SqliteLike, runId: number): number[] {
  const rows = db
    .prepare(
      `UPDATE workflow_runs SET status = 'fila', error = NULL, ended_at = NULL
       WHERE id IN (
         SELECT n.id FROM workflow_runs n
         JOIN workflow_runs r ON r.intake_id = n.intake_id AND r.intake_mode = n.intake_mode
           AND r.intake_position < n.intake_position
         JOIN tasks t ON t.id = r.task_id AND t.team_id = r.team_id
         WHERE r.id = ? AND r.intake_mode = 'cadeia' AND n.status = 'cancelada' AND n.error = ?)
       RETURNING id`
    )
    .all(runId, CHAIN_BROKEN) as { id: number }[]
  return rows.map((r) => r.id)
}

export function intakeTaskStatus(runs: IntakeRun[]): TaskStatus | null {
  if (runs.length === 0) return null
  if (runs.some((r) => r.status === 'rodando')) return 'executando'
  if (runs.some((r) => r.status === 'pausada' || r.status === 'aguardando')) return 'aguardando'
  if (runs.some((r) => r.status === 'fila')) return null
  return runs.some((r) => r.status === 'falhou') ? 'aguardando' : 'proximas'
}

export interface IntakeReaction {
  cancel: number[]
  status: TaskStatus | null
  finished: boolean
}

/**
 * O que fazer quando uma run do recebimento muda de estado. A task só se move enquanto ainda é do
 * time da run (quem trocou de time deixa a run em curso terminar sem mexer nela) e nunca sai de
 * finalizada.
 */
export function intakeReaction(
  task: IntakeTask | undefined,
  run: IntakeRun,
  runs: IntakeRun[]
): IntakeReaction {
  const cancel = chainBroken(runs, run)
  const after = runs.map((r) =>
    cancel.includes(r.id) ? { ...r, status: 'cancelada' as WorkflowRunStatus } : r
  )
  const current = !!task && (task.team_id ?? null) === run.team_id
  const target = current ? intakeTaskStatus(after) : null
  return {
    cancel,
    status: target && task!.status !== 'finalizada' && target !== task!.status ? target : null,
    finished: current && ended(run.status) && after.every((r) => ended(r.status))
  }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function receivedSummary(teamName: string, runs: number): string {
  return runs > 0
    ? `Recebida pelo time ${teamName}: ${plural(runs, 'workflow', 'workflows')} na fila.`
    : `Recebida pelo time ${teamName}: o time não tem workflow de entrada.`
}

export function leftTeamSummary(teamName: string, cancelled: number): string {
  return cancelled > 0
    ? `Saiu do time ${teamName}: ${plural(cancelled, 'execução da fila cancelada', 'execuções da fila canceladas')}.`
    : `Saiu do time ${teamName}.`
}

const RESULT: Record<WorkflowRunStatus, string> = {
  fila: 'na fila',
  rodando: 'rodando',
  pausada: 'pausada',
  aguardando: 'aguardando você',
  ok: 'concluída',
  falhou: 'falhou',
  cancelada: 'cancelada'
}

export function runEndSummary(
  run: Pick<
    WorkflowRunSummary,
    'id' | 'workflow_name' | 'status' | 'cost_usd' | 'error' | 'intake_position'
  >,
  teamName: string,
  total: number,
  chainCancelled = 0
): string {
  const where = run.intake_position !== null ? ` (${run.intake_position}/${total})` : ''
  const error = run.status === 'falhou' && run.error ? ` — ${run.error}` : ''
  const chain =
    chainCancelled > 0
      ? ` Cadeia interrompida: ${plural(chainCancelled, 'execução cancelada', 'execuções canceladas')}.`
      : ''
  return `Time ${teamName}, workflow "${run.workflow_name}"${where}: ${RESULT[run.status]}${error} · US$ ${run.cost_usd.toFixed(2)} · ${runRoute(run.id)}.${chain}`
}

// ===================== BANCO =====================

const QUEUE_SELECT = `SELECT ${RUN_SUMMARY_COLUMNS}, t.name AS task_name,
    cs.member_id AS current_member_id, cs.delegated_by_member_id AS current_delegated_by_member_id,
    cs.depth AS current_depth, ${DELIVERY_PROJECT_COLUMNS}
  FROM workflow_runs r
  JOIN workflows w ON w.id = r.workflow_id
  LEFT JOIN tasks t ON t.id = r.task_id
  ${DELIVERY_PROJECT_JOIN}
  LEFT JOIN workflow_run_steps cs ON cs.id = (SELECT s.id FROM workflow_run_steps s
      WHERE s.run_id = r.id AND s.status = 'rodando' AND s.member_id IS NOT NULL
      ORDER BY s.depth DESC, s.id DESC LIMIT 1)`

type QueueRow = Parameters<typeof withDeliveryProject>[0] & Omit<TeamQueueRun, 'delivery_project'>

const queueRuns = (rows: unknown[]): TeamQueueRun[] =>
  (rows as QueueRow[]).map((row) => withDeliveryProject(row))

function intakeRuns(db: SqliteLike, intakeId: number): TeamQueueRun[] {
  return queueRuns(
    db
      .prepare(`${QUEUE_SELECT} WHERE r.intake_id = ? ORDER BY r.intake_position, r.id`)
      .all(intakeId)
  )
}

/** Recebimento feito por uma entrega de projeto. */
export interface IntakeDelivery {
  delivery_id: number
}

/**
 * Uma run por workflow de entrada ligado, na ordem da lista; intake_id é o id da primeira. A de
 * uma entrega de projeto nasce com o auto mode ligado quando a permissão efetiva é total.
 */
function createIntake(
  db: SqliteLike,
  taskId: number,
  teamId: number,
  delivery?: IntakeDelivery
): TeamQueueRun[] {
  const entries = listEntryWorkflows(db, teamId).filter((e) => e.enabled)
  const team = delivery ? getTeam(db, teamId) : null
  const ids = entries.map(
    (e, i) =>
      createRun(db, {
        workflow_id: e.workflow_id,
        origin: 'time',
        task_id: taskId,
        team_id: teamId,
        intake_position: i + 1,
        intake_mode: e.mode,
        delivery_id: delivery?.delivery_id,
        auto_mode:
          !!delivery && effectiveRunSettings(getWorkflow(db, e.workflow_id), team).fullAccess
      }).id
  )
  if (ids.length === 0) return []
  db.prepare(`UPDATE workflow_runs SET intake_id = ? WHERE id IN (${placeholders(ids)})`).run(
    ids[0],
    ...ids
  )
  return intakeRuns(db, ids[0])
}

export interface QueuedFilter {
  team_id: number
  task_id?: number
  intakeOnly?: boolean
}

export function queuedRunIds(db: SqliteLike, filter: QueuedFilter): number[] {
  const where = ["status = 'fila'", 'parent_step_id IS NULL', 'team_id = ?']
  const params: number[] = [filter.team_id]
  if (filter.task_id !== undefined) {
    where.push('task_id = ?')
    params.push(filter.task_id)
  }
  if (filter.intakeOnly) where.push('intake_id IS NOT NULL')
  const rows = db
    .prepare(`SELECT id FROM workflow_runs WHERE ${where.join(' AND ')} ORDER BY id`)
    .all(...params) as { id: number }[]
  return rows.map((r) => r.id)
}

export function cancelQueuedRuns(db: SqliteLike, ids: number[], reason: string): number[] {
  for (const id of ids) updateRun(db, id, { status: 'cancelada', error: reason })
  return ids
}

export interface IntakeEffects {
  task: (id: number) => (IntakeTask & { id: number; name: string }) | undefined
  setStatus: (taskId: number, status: TaskStatus) => void
  addHistory: (taskId: number, summary: string) => void
  notify?: (title: string, body: string, taskId: number) => void
}

/** Segue o recebimento depois de uma run dele mudar de estado. Devolve as runs que a cadeia cancelou; null se a run não é de recebimento. */
export function followIntake(db: SqliteLike, runId: number, fx: IntakeEffects): number[] | null {
  const run = getRun(db, runId)
  if (run?.intake_id == null) return null
  const runs = listRuns(db, { intake_id: run.intake_id })
  const task = run.task_id != null ? fx.task(run.task_id) : undefined
  const reaction = intakeReaction(task, run, runs)
  cancelQueuedRuns(db, reaction.cancel, CHAIN_BROKEN)
  if (!task) return reaction.cancel
  const teamName = run.team_id != null ? (getTeam(db, run.team_id)?.name ?? '') : ''
  if (ended(run.status)) {
    fx.addHistory(task.id, runEndSummary(run, teamName, runs.length, reaction.cancel.length))
  }
  if (reaction.status) {
    try {
      fx.setStatus(task.id, reaction.status)
    } catch (err) {
      console.warn(`[workflows] a tarefa ${task.id} não mudou de status:`, err)
    }
  }
  if (reaction.finished && fx.notify) {
    const ok = runs.filter((r) => r.status === 'ok').length
    fx.notify(
      `${task.name}: recebimento concluído`,
      `Time ${teamName}: ${ok} de ${runs.length} execuções concluídas.`,
      task.id
    )
  }
  return reaction.cancel
}

/**
 * Depois de cancelar a fila: segue cada recebimento tocado uma vez, pela última run cancelada dele.
 * Uma tarefa com vários recebimentos fechados de uma vez recebe um aviso só, o do mais recente.
 */
export function followQueueCancel(db: SqliteLike, runIds: number[], fx: IntakeEffects): number[] {
  const last = new Map<number, number>()
  for (const id of runIds) {
    const intake = getRun(db, id)?.intake_id
    if (intake != null) last.set(intake, Math.max(id, last.get(intake) ?? 0))
  }
  const notices = new Map<number, [string, string]>()
  const quiet: IntakeEffects = {
    ...fx,
    notify: fx.notify && ((title, body, taskId) => notices.set(taskId, [title, body]))
  }
  const cancelled = [...last.values()]
    .sort((a, b) => a - b)
    .flatMap((id) => followIntake(db, id, quiet) ?? [])
  for (const [taskId, [title, body]] of notices) fx.notify?.(title, body, taskId)
  return cancelled
}

/**
 * Ao abrir (falhou) e ao sair (cancelada): fecha as runs rodando e pausadas e segue o recebimento de
 * cada uma, e as sub-execuções aguardando que ninguém vai receber. A fila e as runs aguardando
 * resposta (estado do motor no banco) sobrevivem. Devolve as runs fechadas.
 */
export function closeInterruptedRuns(
  db: SqliteLike,
  status: 'falhou' | 'cancelada',
  fx: IntakeEffects
): number[] {
  const closed = [
    ...closeRuns(db, ['rodando', 'pausada'], status, APP_CLOSED),
    ...closeRunIds(db, orphanWaitingSubRuns(db), status, PARENT_GONE)
  ]
  for (const id of closed) {
    try {
      followIntake(db, id, fx)
    } catch (err) {
      console.error('[workflows] falha ao seguir o recebimento do time:', err)
    }
  }
  return closed
}

export interface TeamAssignment {
  cancelled: number[]
  runs: TeamQueueRun[]
}

/** A run em curso no time antigo termina; a recusa por bloqueio e o "mesmo time" ficam com quem chama. */
export function assignTeam(
  db: SqliteLike,
  taskId: number,
  from: number | null,
  to: number | null,
  delivery?: IntakeDelivery
): TeamAssignment {
  const result: TeamAssignment = { cancelled: [], runs: [] }
  db.transaction(() => {
    if (from !== null) {
      result.cancelled = cancelQueuedRuns(
        db,
        queuedRunIds(db, { team_id: from, task_id: taskId, intakeOnly: true }),
        LEFT_TEAM
      )
    }
    db.prepare('UPDATE tasks SET team_id = ? WHERE id = ?').run(to, taskId)
    if (to !== null) result.runs = createIntake(db, taskId, to, delivery)
  })()
  return result
}

export function resendIntake(
  db: SqliteLike,
  taskId: number,
  teamId: number,
  delivery?: IntakeDelivery
): TeamQueueRun[] {
  let runs: TeamQueueRun[] = []
  db.transaction(() => {
    const open = db
      .prepare(
        `SELECT 1 FROM workflow_runs WHERE task_id = ? AND team_id = ? AND intake_id IS NOT NULL
           AND status IN (${placeholders(ACTIVE_RUN_STATUSES)})`
      )
      .get(taskId, teamId, ...ACTIVE_RUN_STATUSES)
    if (open) throw new Error(INTAKE_IN_PROGRESS)
    runs = createIntake(db, taskId, teamId, delivery)
  })()
  return runs
}

export function teamQueue(db: SqliteLike, teamId: number): TeamQueueRun[] {
  return queueRuns(
    db
      .prepare(
        `${QUEUE_SELECT} WHERE r.team_id = ? AND r.parent_step_id IS NULL
           AND r.status IN (${placeholders(ACTIVE_RUN_STATUSES)}) ORDER BY r.id`
      )
      .all(teamId, ...ACTIVE_RUN_STATUSES)
  )
}

/** Por time: tarefas com execução rodando, pausada ou aguardando, e as que só esperam a vez. */
export function teamQueueCounts(db: SqliteLike): TeamQueueCount[] {
  return db
    .prepare(
      `SELECT team_id, team_name, SUM(working) AS working_tasks, SUM(1 - working) AS waiting_tasks
       FROM (
         SELECT a.id AS team_id, a.name AS team_name, r.task_id,
           MAX(r.status IN ('rodando', 'pausada', 'aguardando')) AS working
         FROM workflow_runs r JOIN agent_teams a ON a.id = r.team_id
         WHERE r.intake_id IS NOT NULL AND r.task_id IS NOT NULL AND r.parent_step_id IS NULL
           AND r.status IN (${placeholders(ACTIVE_RUN_STATUSES)})
         GROUP BY a.id, r.task_id)
       GROUP BY team_id ORDER BY team_name, team_id`
    )
    .all(...ACTIVE_RUN_STATUSES) as TeamQueueCount[]
}

export function taskTeamState(db: SqliteLike, taskId: number): TaskTeamState | null {
  const row = db
    .prepare(
      `SELECT a.id AS team_id, a.name AS team_name, a.color AS team_color,
         (SELECT MAX(r.intake_id) FROM workflow_runs r
           WHERE r.task_id = t.id AND r.team_id = a.id) AS intake_id
       FROM tasks t JOIN agent_teams a ON a.id = t.team_id WHERE t.id = ?`
    )
    .get(taskId) as (Omit<TaskTeamState, 'intake'> & { intake_id: number | null }) | undefined
  if (!row) return null
  const { intake_id, ...team } = row
  return { ...team, intake: intake_id === null ? [] : intakeRuns(db, intake_id) }
}

/** Selo do time das tarefas listadas: time e runs do recebimento mais recente, numa consulta só. */
export function taskTeamBadges(db: SqliteLike, taskIds: number[]): Map<number, TaskTeamBadge> {
  const badges = new Map<number, TaskTeamBadge>()
  if (!taskIds.length) return badges
  const rows = db
    .prepare(
      `SELECT t.id AS task_id, a.name, a.color, r.status, r.intake_position, w.name AS workflow_name,
         (SELECT m.role FROM workflow_run_steps s JOIN team_members m ON m.id = s.member_id
           WHERE s.run_id = r.id AND s.status = 'rodando'
           ORDER BY s.depth DESC, s.id DESC LIMIT 1) AS member_role
       FROM tasks t
       JOIN agent_teams a ON a.id = t.team_id
       LEFT JOIN workflow_runs r ON r.task_id = t.id AND r.parent_step_id IS NULL
         AND r.intake_id = (SELECT MAX(r2.intake_id) FROM workflow_runs r2
           WHERE r2.task_id = t.id AND r2.team_id = a.id)
       LEFT JOIN workflows w ON w.id = r.workflow_id
       WHERE t.id IN (${placeholders(taskIds)})
       ORDER BY t.id, r.intake_position, r.id`
    )
    .all(...taskIds) as (Pick<TaskTeamBadge, 'name' | 'color'> &
    Partial<TaskTeamBadge['intake'][number]> & { task_id: number })[]
  for (const {
    task_id,
    name,
    color,
    status,
    intake_position,
    workflow_name,
    member_role
  } of rows) {
    const badge = badges.get(task_id) ?? { name, color, intake: [] }
    if (status)
      badge.intake.push({
        status,
        intake_position: intake_position ?? null,
        workflow_name: workflow_name ?? '',
        member_role: member_role ?? null
      })
    badges.set(task_id, badge)
  }
  return badges
}
