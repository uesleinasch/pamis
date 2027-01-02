import type {
  ProjectDelivery,
  ProjectDeliveryFilters,
  ProjectDeliveryPauseKind,
  ProjectDeliveryPreview,
  ProjectDeliveryResumeAction,
  ProjectDeliveryStatus,
  ProjectDeliveryTarget,
  ProjectDeliveryTask,
  ProjectDeliveryTaskResult,
  PublishFeedInput,
  ResumeProjectDeliveryOptions,
  StartProjectDeliveryInput,
  Team,
  Workflow,
  WorkflowRunStatus
} from '@shared/types'
import { effectiveRunSettings } from '@shared/workflowGraph'
import { BLOCKED_FOR_TEAM } from '@shared/teamTree'
import type { SqliteLike } from './tagQueries'
import { insertId } from './notebookQueries'
import * as it from './teamIntake'
import { getTeam, listEntryWorkflows } from './teamQueries'
import {
  ACTIVE_RUN_STATUSES,
  createRun,
  getWorkflow,
  placeholders,
  runTreeIds
} from './workflowQueries'
import { readRunDirs, runWorkingDir } from './workflowRunPlan'
import {
  DELIVERY_OPEN,
  NOTHING_TO_DELIVER,
  NOT_ACTIVE_PROJECT,
  TASK_GONE,
  attemptOutcome,
  classifyTasks,
  currentRunId,
  missingDirs,
  nextStep,
  projectContextPrompt,
  resumeRefusal,
  type Classified,
  type DeliveryTask
} from './projectDeliveryRules'

export const DELIVERY_STOPPED = 'A entrega do projeto foi encerrada.'
export const PROJECT_DELETED = 'O projeto foi apagado.'
const OTHER_TEAM = 'A tarefa está com outro time.'

const OPEN_STATUSES: ProjectDeliveryStatus[] = ['ativa', 'aguardando', 'pausada']
const OPEN_SQL = OPEN_STATUSES.map((s) => `'${s}'`).join(', ')

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS project_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    target_kind TEXT NOT NULL,
    target_id INTEGER NOT NULL,
    target_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativa',
    pause_kind TEXT,
    reason TEXT,
    plan_first INTEGER NOT NULL DEFAULT 0,
    budget_usd REAL,
    cost_usd REAL NOT NULL DEFAULT 0,
    confirmed_dirs TEXT NOT NULL DEFAULT '[]',
    pending_dirs TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_project_deliveries_open
     ON project_deliveries(project_id) WHERE status IN (${OPEN_SQL})`,
  `CREATE INDEX IF NOT EXISTS idx_project_deliveries_project
     ON project_deliveries(project_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_project_deliveries_target
     ON project_deliveries(target_kind, target_id, status)`,
  `CREATE TABLE IF NOT EXISTS project_delivery_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    delivery_id INTEGER NOT NULL,
    task_id INTEGER,
    task_name TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT 'andando',
    first_run_id INTEGER,
    run_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (delivery_id) REFERENCES project_deliveries(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_delivery_tasks_delivery
     ON project_delivery_tasks(delivery_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_project_delivery_tasks_task
     ON project_delivery_tasks(task_id)`
]

/** Roda depois de ensureWorkflowSchema, que cria workflow_runs.delivery_id. */
export function ensureProjectDeliverySchema(db: SqliteLike): void {
  for (const sql of SCHEMA) db.prepare(sql).run()
}

export interface DeliveryEffects {
  home: string
  resolveDir: (dir: string) => string
  createPlanTask: (project: { id: number; name: string }) => number
  addHistory: (taskId: number, summary: string) => void
  notify: (input: PublishFeedInput) => void
  /** Execuções criadas ou canceladas direto no banco: avisa a tela e anda a fila. */
  runsChanged: (runIds: number[]) => void
  queueCancelled: (runIds: number[]) => void
  /** App fechando: fecha a tentativa, mas não avisa nem inicia tarefa. */
  quiet?: boolean
}

interface DeliveryRow {
  id: number
  project_id: number
  project_name: string
  project_status: string
  target_kind: ProjectDeliveryTarget['kind']
  target_id: number
  target_name: string
  status: ProjectDeliveryStatus
  pause_kind: ProjectDeliveryPauseKind | null
  reason: string | null
  budget_usd: number | null
  cost_usd: number
  confirmed_dirs: string
  pending_dirs: string
  created_at: string
  ended_at: string | null
}

interface AttemptRow {
  id: number
  task_id: number | null
  task_name: string
  result: ProjectDeliveryTaskResult
  first_run_id: number | null
  run_id: number | null
}

interface Target {
  kind: ProjectDeliveryTarget['kind']
  id: number
  name: string
  team: Team | null
  workflows: Workflow[]
}

const DELIVERY_SELECT = `SELECT d.*, p.name AS project_name, p.status AS project_status
  FROM project_deliveries d
  JOIN projects p ON p.id = d.project_id`

const isOpen = (status: ProjectDeliveryStatus): boolean => OPEN_STATUSES.includes(status)
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const dirList = (json: string): string[] => JSON.parse(json) as string[]
const unique = <T>(values: T[]): T[] => [...new Set(values)]

function readRow(db: SqliteLike, id: number): DeliveryRow | undefined {
  return db.prepare(`${DELIVERY_SELECT} WHERE d.id = ?`).get(id) as DeliveryRow | undefined
}

function requireRow(db: SqliteLike, id: number): DeliveryRow {
  const row = readRow(db, id)
  if (!row) throw new Error('Entrega não encontrada.')
  return row
}

function resolveTarget(db: SqliteLike, target: ProjectDeliveryTarget): Target | null {
  if (target.kind === 'team') {
    const team = getTeam(db, target.id)
    if (!team) return null
    const workflows = listEntryWorkflows(db, team.id)
      .filter((e) => e.enabled)
      .flatMap((e) => getWorkflow(db, e.workflow_id) ?? [])
    return { kind: 'team', id: team.id, name: team.name, team, workflows }
  }
  const workflow = getWorkflow(db, target.id)
  if (!workflow) return null
  const team = workflow.team_id == null ? null : (getTeam(db, workflow.team_id) ?? null)
  return { kind: 'workflow', id: workflow.id, name: workflow.name, team, workflows: [workflow] }
}

const targetOf = (row: DeliveryRow): ProjectDeliveryTarget => ({
  kind: row.target_kind,
  id: row.target_id
})

function projectTasks(db: SqliteLike, projectId: number, onlyId?: number): DeliveryTask[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.status, t.sequence, t.created_at, t.team_id,
         (t.recurrence_rule IS NOT NULL AND t.recurrence_rule != '') AS recurring,
         EXISTS (SELECT 1 FROM task_dependencies d JOIN tasks dep ON dep.id = d.depends_on_task_id
                 WHERE d.task_id = t.id AND dep.status != 'finalizada') AS blocked,
         EXISTS (SELECT 1 FROM workflow_runs r WHERE r.task_id = t.id
                 AND r.status IN (${placeholders(ACTIVE_RUN_STATUSES)})) AS active_run
       FROM tasks t
       WHERE t.project_id = ? AND t.parent_task_id IS NULL AND COALESCE(t.is_archived, 0) = 0
         AND (? IS NULL OR t.id = ?)
       ORDER BY t.id`
    )
    .all(...ACTIVE_RUN_STATUSES, projectId, onlyId ?? null, onlyId ?? null) as (Omit<
    DeliveryTask,
    'recurring' | 'blocked' | 'active_run'
  > & { recurring: number; blocked: number; active_run: number })[]
  return rows.map((r) => ({
    ...r,
    recurring: !!r.recurring,
    blocked: !!r.blocked,
    active_run: !!r.active_run
  }))
}

function attemptRows(db: SqliteLike, deliveryId: number): AttemptRow[] {
  return db
    .prepare('SELECT * FROM project_delivery_tasks WHERE delivery_id = ? ORDER BY id')
    .all(deliveryId) as AttemptRow[]
}

/** Tarefas que terminaram ok em entregas anteriores do projeto: não se repetem. */
function deliveredBefore(db: SqliteLike, projectId: number, deliveryId: number | null): number[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT a.task_id FROM project_delivery_tasks a
       JOIN project_deliveries d ON d.id = a.delivery_id
       WHERE d.project_id = ? AND a.result = 'ok' AND a.task_id IS NOT NULL
         AND (? IS NULL OR d.id != ?)`
    )
    .all(projectId, deliveryId, deliveryId) as { task_id: number }[]
  return rows.map((r) => r.task_id)
}

function classify(
  db: SqliteLike,
  projectId: number,
  target: Target,
  deliveryId: number | null
): Classified {
  const tried = deliveryId === null ? [] : attemptRows(db, deliveryId).map((a) => a.task_id)
  return classifyTasks(projectTasks(db, projectId), {
    teamId: target.team?.id ?? null,
    tried: new Set(tried.filter((id): id is number => id !== null)),
    delivered: new Set(deliveredBefore(db, projectId, deliveryId))
  })
}

const fullAccess = (target: Target, workflow: Workflow): boolean =>
  effectiveRunSettings(workflow, target.team).fullAccess

/** Pastas em que a tarefa roda com acesso total; sem tarefa, as de uma tarefa nova do projeto. */
function fullAccessDirs(
  db: SqliteLike,
  target: Target,
  home: string,
  projectId: number,
  taskId: number | null
): string[] {
  const projectDir =
    taskId === null
      ? ((
          db.prepare('SELECT working_dir FROM projects WHERE id = ?').get(projectId) as
            | { working_dir: string | null }
            | undefined
        )?.working_dir ?? null)
      : null
  return unique(
    target.workflows
      .filter((w) => fullAccess(target, w))
      .map((w) => {
        const dirs = readRunDirs(db, { ...w, team_id: target.team?.id ?? null }, taskId)
        return runWorkingDir(taskId === null ? { ...dirs, task: projectDir } : dirs, home)
      })
  )
}

function refreshCost(db: SqliteLike, id: number): void {
  // shortcut: o gasto guardado só sobe; se a poda de 7 dias levar execuções de uma entrega ainda
  // aberta, o que rodar depois deixa de somar. Trocar por soma a cada execução encerrada se
  // entregas de mais de 7 dias virarem caso real.
  db.prepare(
    `UPDATE project_deliveries SET cost_usd = MAX(cost_usd, COALESCE((
       SELECT SUM(cost_usd) FROM workflow_runs
       WHERE delivery_id = project_deliveries.id AND parent_step_id IS NULL), 0))
     WHERE id = ?`
  ).run(id)
}

function toDelivery(db: SqliteLike, row: DeliveryRow): ProjectDelivery {
  const target = resolveTarget(db, targetOf(row))
  const tasks = db
    .prepare(
      `SELECT a.task_id, COALESCE(t.name, a.task_name) AS task_name, a.result,
         (SELECT r.id FROM workflow_runs r WHERE r.id = a.run_id) AS run_id
       FROM project_delivery_tasks a LEFT JOIN tasks t ON t.id = a.task_id
       WHERE a.delivery_id = ? ORDER BY a.id`
    )
    .all(row.id) as ProjectDeliveryTask[]
  const left = target ? classify(db, row.project_id, target, row.id) : null
  return {
    id: row.id,
    project_id: row.project_id,
    project_name: row.project_name,
    target: { kind: row.target_kind, id: row.target_id, name: target?.name ?? row.target_name },
    status: row.status,
    pause_kind: row.status === 'pausada' ? row.pause_kind : null,
    reason: row.reason,
    pending_dirs:
      row.pause_kind === 'pasta' || row.pause_kind === 'falha' ? dirList(row.pending_dirs) : [],
    budget_usd: row.budget_usd,
    cost_usd: row.cost_usd,
    remaining: left ? left.enter.length + left.waiting.length : 0,
    tasks,
    created_at: row.created_at,
    ended_at: row.ended_at
  }
}

export function getDelivery(db: SqliteLike, id: number): ProjectDelivery {
  refreshCost(db, id)
  return toDelivery(db, requireRow(db, id))
}

export function latestDelivery(db: SqliteLike, projectId: number): ProjectDelivery | null {
  const row = db
    .prepare('SELECT id FROM project_deliveries WHERE project_id = ? ORDER BY id DESC LIMIT 1')
    .get(projectId) as { id: number } | undefined
  return row ? getDelivery(db, row.id) : null
}

function deliveryFilter(filters: ProjectDeliveryFilters): { where: string; params: number[] } {
  const where: string[] = []
  const params: number[] = []
  if (filters.team_id !== undefined) {
    where.push("target_kind = 'team' AND target_id = ?")
    params.push(filters.team_id)
  }
  if (filters.workflow_id !== undefined) {
    where.push("target_kind = 'workflow' AND target_id = ?")
    params.push(filters.workflow_id)
  }
  if (filters.open !== undefined) {
    where.push(`status ${filters.open ? '' : 'NOT '}IN (${OPEN_SQL})`)
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params }
}

export function listDeliveries(
  db: SqliteLike,
  filters: ProjectDeliveryFilters = {}
): ProjectDelivery[] {
  const { where, params } = deliveryFilter(filters)
  const rows = db
    .prepare(`SELECT id FROM project_deliveries ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, filters.limit ?? -1, filters.offset ?? 0) as { id: number }[]
  return rows.map((r) => getDelivery(db, r.id))
}

export function countDeliveries(db: SqliteLike, filters: ProjectDeliveryFilters = {}): number {
  const { where, params } = deliveryFilter(filters)
  const row = db.prepare(`SELECT COUNT(*) AS n FROM project_deliveries ${where}`).get(...params)
  return (row as { n: number }).n
}

export function openDeliveryCount(db: SqliteLike, target: ProjectDeliveryTarget): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM project_deliveries
       WHERE target_kind = ? AND target_id = ? AND status IN (${OPEN_SQL})`
    )
    .get(target.kind, target.id) as { n: number }
  return row.n
}

/** Recusa de apagar o time ou o workflow enquanto ele tem entrega aberta. */
export function openDeliveryRefusal(db: SqliteLike, target: ProjectDeliveryTarget): string | null {
  const n = openDeliveryCount(db, target)
  if (n === 0) return null
  return `Não dá para excluir: ${n === 1 ? '1 entrega de projeto está aberta' : `${n} entregas de projeto estão abertas`} (encerre no projeto).`
}

interface ProjectRow {
  id: number
  name: string
  status: string
}

function requireProject(db: SqliteLike, id: number): ProjectRow {
  const project = db.prepare('SELECT id, name, status FROM projects WHERE id = ?').get(id) as
    | ProjectRow
    | undefined
  if (!project) throw new Error('Projeto não encontrado.')
  return project
}

function requireTarget(db: SqliteLike, target: ProjectDeliveryTarget): Target {
  const found = resolveTarget(db, target)
  if (!found) throw new Error(`${target.kind === 'team' ? 'Time' : 'Workflow'} não encontrado.`)
  return found
}

function startRefusal(db: SqliteLike, project: ProjectRow, target: Target): string | null {
  if (project.status !== 'active') return NOT_ACTIVE_PROJECT
  const open = db
    .prepare(`SELECT 1 FROM project_deliveries WHERE project_id = ? AND status IN (${OPEN_SQL})`)
    .get(project.id)
  if (open) return DELIVERY_OPEN
  return target.kind === 'team' && target.workflows.length === 0 ? it.NO_ENTRY_WORKFLOWS : null
}

export function previewDelivery(
  db: SqliteLike,
  fx: Pick<DeliveryEffects, 'home'>,
  projectId: number,
  targetInput: ProjectDeliveryTarget
): ProjectDeliveryPreview {
  const project = requireProject(db, projectId)
  const target = requireTarget(db, targetInput)
  const refusal = startRefusal(db, project, target)
  if (refusal) {
    return { refusal, tasks: [], waiting: [], skipped: [], workflows: [], full_access_dirs: [] }
  }
  const { enter, waiting, skipped } = classify(db, projectId, target, null)
  const taskIds = [...enter, ...waiting].map((t) => t.id)
  return {
    refusal: null,
    tasks: enter.map((t) => ({ id: t.id, name: t.name })),
    waiting,
    skipped,
    workflows: target.workflows.map((w) => ({ id: w.id, name: w.name })),
    full_access_dirs: unique(
      [...taskIds, null].flatMap((id) => fullAccessDirs(db, target, fx.home, projectId, id))
    )
  }
}

function feedOf(row: DeliveryRow): Pick<PublishFeedInput, 'origin' | 'team_id' | 'workflow_id'> {
  return row.target_kind === 'team'
    ? { origin: 'time', team_id: row.target_id }
    : { origin: 'workflow', workflow_id: row.target_id }
}

const projectRoute = (projectId: number): string => `/project/${projectId}`

function pause(
  db: SqliteLike,
  fx: DeliveryEffects,
  row: DeliveryRow,
  kind: ProjectDeliveryPauseKind,
  reason: string | null,
  extra: { pending_dirs?: string[]; task_id?: number | null } = {}
): void {
  db.prepare(
    `UPDATE project_deliveries SET status = 'pausada', pause_kind = ?, reason = ?, pending_dirs = ?
     WHERE id = ?`
  ).run(kind, reason, JSON.stringify(extra.pending_dirs ?? []), row.id)
  if (kind === 'usuario' || fx.quiet) return
  fx.notify({
    ...feedOf(row),
    tone: kind === 'falha' ? 'erro' : 'aviso',
    title: `Entrega do projeto ${row.project_name} pausada`,
    body: reason,
    task_id: extra.task_id ?? null,
    route: projectRoute(row.project_id)
  })
}

function attemptRuns(
  db: SqliteLike,
  deliveryId: number,
  firstRunId: number | null
): { id: number; status: WorkflowRunStatus; error: string | null }[] {
  if (firstRunId === null) return []
  return db
    .prepare(
      `SELECT id, status, error FROM workflow_runs
       WHERE delivery_id = ? AND parent_step_id IS NULL AND id >= ? ORDER BY id`
    )
    .all(deliveryId, firstRunId) as {
    id: number
    status: WorkflowRunStatus
    error: string | null
  }[]
}

/** Fecha a tentativa em curso quando o recebimento inteiro dela acabou. Devolve se ela segue. */
function settleAttempt(db: SqliteLike, fx: DeliveryEffects, row: DeliveryRow): boolean {
  const attempt = db
    .prepare(
      `SELECT * FROM project_delivery_tasks WHERE delivery_id = ? AND result = 'andando'
       ORDER BY id DESC LIMIT 1`
    )
    .get(row.id) as AttemptRow | undefined
  if (!attempt) return false
  const runs = attemptRuns(db, row.id, attempt.first_run_id)
  const task =
    attempt.task_id === null
      ? undefined
      : (db.prepare('SELECT team_id FROM tasks WHERE id = ?').get(attempt.task_id) as
          | { team_id: number | null }
          | undefined)
  const outcome = attemptOutcome(runs, {
    taskGone: !task,
    leftTeam: row.target_kind === 'team' && !!task && task.team_id !== row.target_id
  })
  db.prepare('UPDATE project_delivery_tasks SET run_id = ?, result = ? WHERE id = ?').run(
    currentRunId(runs) ?? attempt.run_id,
    outcome?.result ?? 'andando',
    attempt.id
  )
  if (!outcome) return true
  if (outcome.pause && isOpen(row.status)) {
    pause(db, fx, row, 'falha', outcome.pause, { task_id: attempt.task_id })
  }
  return false
}

function failedAttempt(
  db: SqliteLike,
  attemptId: number | undefined,
  row: DeliveryRow,
  task: { id: number; name: string }
): void {
  if (attemptId !== undefined) {
    db.prepare("UPDATE project_delivery_tasks SET result = 'falhou' WHERE id = ?").run(attemptId)
    return
  }
  db.prepare(
    `INSERT INTO project_delivery_tasks (delivery_id, task_id, task_name, result)
     VALUES (?, ?, ?, 'falhou')`
  ).run(row.id, task.id, task.name)
}

/** Linha da tentativa, recebimento (ou execução) e delivery_id numa transação só, antes de a fila andar. */
function launch(
  db: SqliteLike,
  fx: DeliveryEffects,
  row: DeliveryRow,
  target: Target,
  task: Pick<DeliveryTask, 'id' | 'name' | 'blocked'>,
  attemptId?: number
): void {
  const delivery = { delivery_id: row.id }
  let runIds: number[] = []
  try {
    db.transaction(() => {
      const current = db.prepare('SELECT team_id FROM tasks WHERE id = ?').get(task.id) as
        | { team_id: number | null }
        | undefined
      if (!current) throw new Error(TASK_GONE)
      const id =
        attemptId ??
        insertId(
          db
            .prepare(
              `INSERT INTO project_delivery_tasks (delivery_id, task_id, task_name)
               VALUES (?, ?, ?)`
            )
            .run(row.id, task.id, task.name)
        )
      if (target.kind === 'team') {
        if (task.blocked) throw new Error(BLOCKED_FOR_TEAM)
        if (current.team_id !== null && current.team_id !== target.id) throw new Error(OTHER_TEAM)
        const runs =
          current.team_id === target.id
            ? it.resendIntake(db, task.id, target.id, delivery)
            : it.assignTeam(db, task.id, null, target.id, delivery).runs
        if (runs.length === 0) throw new Error(it.NO_ENTRY_WORKFLOWS)
        runIds = runs.map((r) => r.id)
      } else {
        const [workflow] = target.workflows
        runIds = [
          createRun(db, {
            workflow_id: workflow.id,
            origin: 'task',
            task_id: task.id,
            auto_mode: fullAccess(target, workflow),
            ...delivery
          }).id
        ]
      }
      db.prepare(
        `UPDATE project_delivery_tasks SET result = 'andando', first_run_id = ?, run_id = ?
         WHERE id = ?`
      ).run(runIds[0], runIds[0], id)
      db.prepare(
        `UPDATE project_deliveries SET status = 'ativa', pause_kind = NULL, reason = NULL,
           pending_dirs = '[]' WHERE id = ?`
      ).run(row.id)
    })()
  } catch (err) {
    failedAttempt(db, attemptId, row, task)
    pause(db, fx, row, 'falha', `Não deu para iniciar a tarefa #${task.id}: ${message(err)}`, {
      task_id: task.id
    })
    return
  }
  try {
    fx.addHistory(
      task.id,
      target.kind === 'team'
        ? it.receivedSummary(target.name, runIds.length)
        : `Workflow "${target.name}" disparado pela entrega do projeto: execução #${runIds[0]} (${it.runRoute(runIds[0])}).`
    )
  } catch (err) {
    console.warn(`[entrega] o histórico da tarefa ${task.id} não foi gravado:`, err)
  }
  fx.runsChanged(runIds)
}

/** Antes de cada tarefa: pasta com acesso total que não foi confirmada pausa a entrega. */
function launchIfConfirmed(
  db: SqliteLike,
  fx: DeliveryEffects,
  row: DeliveryRow,
  target: Target,
  task: Pick<DeliveryTask, 'id' | 'name' | 'blocked'>
): void {
  const missing = missingDirs(
    fullAccessDirs(db, target, fx.home, row.project_id, task.id),
    dirList(row.confirmed_dirs),
    fx.resolveDir
  )
  if (missing.length === 0) return launch(db, fx, row, target, task)
  pause(
    db,
    fx,
    row,
    'pasta',
    `A tarefa #${task.id} ${task.name} roda com acesso total numa pasta que você ainda não confirmou.`,
    { pending_dirs: missing, task_id: task.id }
  )
}

function close(
  db: SqliteLike,
  id: number,
  status: 'concluida' | 'encerrada',
  reason: string | null
): void {
  db.prepare(
    `UPDATE project_deliveries SET status = ?, pause_kind = NULL, reason = ?, pending_dirs = '[]',
       ended_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(status, reason, id)
}

function startNext(db: SqliteLike, fx: DeliveryEffects, row: DeliveryRow): void {
  const target = resolveTarget(db, targetOf(row))
  if (!target) {
    close(db, row.id, 'encerrada', 'O destino da entrega não existe mais.')
    return
  }
  const { enter, waiting } = classify(db, row.project_id, target, row.id)
  const attempts = attemptRows(db, row.id)
  const step = nextStep({
    enter,
    waiting,
    attempts: attempts.length,
    budget_usd: row.budget_usd,
    cost_usd: row.cost_usd,
    project_active: row.project_status === 'active'
  })
  if (step.kind === 'iniciar') return launchIfConfirmed(db, fx, row, target, step.task)
  if (step.kind === 'pausar') return pause(db, fx, row, step.pause_kind, step.reason)
  if (step.kind === 'aguardar') {
    db.prepare("UPDATE project_deliveries SET status = 'aguardando', reason = ? WHERE id = ?").run(
      step.reason,
      row.id
    )
    return
  }
  close(db, row.id, 'concluida', null)
  const ok = attempts.filter((a) => a.result === 'ok').length
  fx.notify({
    ...feedOf(row),
    title: `Entrega do projeto ${row.project_name} concluída`,
    body: `${ok} de ${attempts.length} ${attempts.length === 1 ? 'tarefa deu' : 'tarefas deram'} certo · US$ ${row.cost_usd.toFixed(2)}. O status do projeto não mudou.`,
    route: projectRoute(row.project_id)
  })
}

const snapshot = (db: SqliteLike, id: number): string =>
  JSON.stringify([
    db.prepare('SELECT * FROM project_deliveries WHERE id = ?').get(id),
    attemptRows(db, id)
  ])

/**
 * Põe a entrega em dia com o banco: fecha a tentativa cujo recebimento acabou e, se a entrega está
 * livre, escolhe a próxima tarefa. Pode rodar quantas vezes for. Devolve se algo mudou.
 */
export function advanceDelivery(db: SqliteLike, fx: DeliveryEffects, id: number): boolean {
  if (!readRow(db, id)) return false
  const before = snapshot(db, id)
  refreshCost(db, id)
  const going = settleAttempt(db, fx, requireRow(db, id))
  const row = requireRow(db, id)
  if (!going && !fx.quiet && (row.status === 'ativa' || row.status === 'aguardando')) {
    startNext(db, fx, row)
  }
  return snapshot(db, id) !== before
}

function guarded(db: SqliteLike, fx: DeliveryEffects, id: number): boolean {
  try {
    return advanceDelivery(db, fx, id)
  } catch (err) {
    console.error(`[entrega] a entrega ${id} não avançou:`, err)
    if (!fx.quiet) {
      fx.notify({
        origin: 'sistema',
        tone: 'erro',
        title: 'Uma entrega de projeto não avançou',
        body: `${message(err)} A Pamis tenta de novo em até 1 minuto.`,
        dedupe_key: `entrega:${id}:erro`
      })
    }
    return false
  }
}

/** Gancho do runner: execuções que encerraram, foram canceladas ou entraram na fila. */
export function runsSettled(db: SqliteLike, fx: DeliveryEffects, runIds: number[]): boolean {
  if (runIds.length === 0) return false
  const rows = db
    .prepare(
      `SELECT DISTINCT delivery_id AS id FROM workflow_runs
       WHERE id IN (${placeholders(runIds)}) AND delivery_id IS NOT NULL`
    )
    .all(...runIds) as { id: number }[]
  return rows.map((r) => guarded(db, fx, r.id)).some(Boolean)
}

/** Varredura de minuto: retoma a que esperava tarefa e recupera a que um gancho deixou para trás. */
export function sweepDeliveries(db: SqliteLike, fx: DeliveryEffects): boolean {
  const rows = db
    .prepare(
      `SELECT id FROM project_deliveries d
       WHERE status IN ('ativa', 'aguardando') OR EXISTS (
         SELECT 1 FROM project_delivery_tasks a
         WHERE a.delivery_id = d.id AND a.result = 'andando')
       ORDER BY id`
    )
    .all() as { id: number }[]
  return rows.map((r) => guarded(db, fx, r.id)).some(Boolean)
}

export function startDelivery(
  db: SqliteLike,
  fx: DeliveryEffects,
  input: StartProjectDeliveryInput
): ProjectDelivery {
  const project = requireProject(db, input.project_id)
  const target = requireTarget(db, input.target)
  const refusal = startRefusal(db, project, target)
  if (refusal) throw new Error(refusal)
  const preview = previewDelivery(db, fx, project.id, input.target)
  if (!input.plan_first && preview.tasks.length === 0 && preview.waiting.length === 0) {
    throw new Error(NOTHING_TO_DELIVER)
  }
  const missing = missingDirs(preview.full_access_dirs, input.confirmed_dirs, fx.resolveDir)
  if (missing.length > 0) {
    throw new Error(`Confirme o acesso total antes de entregar: ${missing.join(', ')}.`)
  }
  const id = insertId(
    db
      .prepare(
        `INSERT INTO project_deliveries (project_id, target_kind, target_id, target_name,
           plan_first, budget_usd, confirmed_dirs) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        project.id,
        target.kind,
        target.id,
        target.name,
        input.plan_first ? 1 : 0,
        input.budget_usd,
        JSON.stringify(unique(input.confirmed_dirs))
      )
  )
  try {
    if (input.plan_first) {
      const taskId = fx.createPlanTask(project)
      const [task] = projectTasks(db, project.id, taskId)
      if (task) launchIfConfirmed(db, fx, requireRow(db, id), target, task)
    } else {
      advanceDelivery(db, fx, id)
    }
  } catch (err) {
    db.prepare('DELETE FROM project_deliveries WHERE id = ?').run(id)
    throw err
  }
  return getDelivery(db, id)
}

export function pauseDelivery(db: SqliteLike, fx: DeliveryEffects, id: number): ProjectDelivery {
  const row = requireRow(db, id)
  if (!isOpen(row.status)) throw new Error('A entrega já terminou.')
  if (row.status === 'pausada') throw new Error('A entrega já está pausada.')
  pause(db, fx, row, 'usuario', null)
  return getDelivery(db, id)
}

function reopen(db: SqliteLike, id: number, budgetUsd: number | null, confirmed: string[]): void {
  db.prepare(
    `UPDATE project_deliveries SET status = 'ativa', pause_kind = NULL, reason = NULL,
       pending_dirs = '[]', budget_usd = ?, confirmed_dirs = ? WHERE id = ?`
  ).run(budgetUsd, JSON.stringify(confirmed), id)
}

/**
 * Retomar a execução que parou no limite de turnos reabre a tentativa dela, sem criar outra.
 * Recusa quando a entrega já seguiu (tentou de novo, pulou ou passou para outra tarefa).
 */
export function reopenAttempt(db: SqliteLike, runId: number): void {
  const run = db.prepare('SELECT delivery_id FROM workflow_runs WHERE id = ?').get(runId) as
    | { delivery_id: number | null }
    | undefined
  const row = run?.delivery_id == null ? undefined : readRow(db, run.delivery_id)
  if (!row || !isOpen(row.status)) return
  const attempt = attemptRows(db, row.id).at(-1)
  const current = attempt?.first_run_id != null && runId >= attempt.first_run_id
  if (current && attempt.result === 'andando') return
  if (!current || attempt.result !== 'falhou' || row.pause_kind !== 'falha') {
    throw new Error('A entrega do projeto já seguiu sem esta execução.')
  }
  db.transaction(() => {
    db.prepare("UPDATE project_delivery_tasks SET result = 'andando' WHERE id = ?").run(attempt.id)
    reopen(db, row.id, row.budget_usd, dirList(row.confirmed_dirs))
  })()
}

export function resumeDelivery(
  db: SqliteLike,
  fx: DeliveryEffects,
  id: number,
  action: ProjectDeliveryResumeAction,
  opts: ResumeProjectDeliveryOptions = {}
): ProjectDelivery {
  refreshCost(db, id)
  const row = requireRow(db, id)
  if (row.status !== 'pausada') throw new Error('A entrega não está pausada.')
  const budget = opts.budget_usd !== undefined ? opts.budget_usd : row.budget_usd
  const confirmed = unique([...dirList(row.confirmed_dirs), ...(opts.confirmed_dirs ?? [])])
  const refusal = resumeRefusal(
    {
      pause_kind: row.pause_kind,
      cost_usd: row.cost_usd,
      budget_usd: budget,
      missing: missingDirs(dirList(row.pending_dirs), confirmed, fx.resolveDir),
      project_active: row.project_status === 'active'
    },
    action
  )
  if (refusal) throw new Error(refusal)
  if (action === 'continuar') {
    reopen(db, id, budget, confirmed)
    advanceDelivery(db, fx, id)
    return getDelivery(db, id)
  }
  const attempt = attemptRows(db, id).at(-1)
  if (!attempt || (attempt.result !== 'falhou' && attempt.result !== 'cancelada')) {
    throw new Error('Não há tarefa com falha nesta entrega.')
  }
  if (action === 'pular') {
    db.prepare("UPDATE project_delivery_tasks SET result = 'pulada' WHERE id = ?").run(attempt.id)
    reopen(db, id, budget, confirmed)
    advanceDelivery(db, fx, id)
    return getDelivery(db, id)
  }
  const target = requireTarget(db, targetOf(row))
  const [task] = attempt.task_id === null ? [] : projectTasks(db, row.project_id, attempt.task_id)
  if (!task) throw new Error('A tarefa não está mais no projeto: pule para seguir.')
  if (task.status === 'finalizada') {
    throw new Error('A tarefa já foi finalizada: pule para seguir.')
  }
  const missing = missingDirs(
    fullAccessDirs(db, target, fx.home, row.project_id, task.id),
    confirmed,
    fx.resolveDir
  )
  if (missing.length > 0) {
    db.prepare('UPDATE project_deliveries SET pending_dirs = ? WHERE id = ?').run(
      JSON.stringify(missing),
      id
    )
    return getDelivery(db, id)
  }
  reopen(db, id, budget, confirmed)
  launch(db, fx, requireRow(db, id), target, task, attempt.id)
  return getDelivery(db, id)
}

/** Cancela o que está na fila; a execução em curso termina e fecha a tentativa quando acabar. */
export function stopDelivery(
  db: SqliteLike,
  fx: DeliveryEffects,
  id: number,
  reason: string | null = null
): ProjectDelivery {
  const row = requireRow(db, id)
  if (!isOpen(row.status)) throw new Error('A entrega já terminou.')
  close(db, id, 'encerrada', reason)
  const queued = (
    db
      .prepare(
        `SELECT id FROM workflow_runs
         WHERE delivery_id = ? AND status = 'fila' AND parent_step_id IS NULL ORDER BY id`
      )
      .all(id) as { id: number }[]
  ).map((r) => r.id)
  it.cancelQueuedRuns(db, queued, reason ?? DELIVERY_STOPPED)
  fx.queueCancelled(queued)
  fx.runsChanged(queued)
  settleAttempt(db, fx, requireRow(db, id))
  return getDelivery(db, id)
}

/** Antes de apagar o projeto: a linha da entrega some com ele, a fila não pode ficar. */
export function stopProjectDeliveries(
  db: SqliteLike,
  fx: DeliveryEffects,
  projectId: number
): void {
  const rows = db
    .prepare(`SELECT id FROM project_deliveries WHERE project_id = ? AND status IN (${OPEN_SQL})`)
    .all(projectId) as { id: number }[]
  for (const { id } of rows) stopDelivery(db, fx, id, PROJECT_DELETED)
}

/** Contexto do projeto para os passos da execução; null fora de uma entrega. */
export function deliveryContext(db: SqliteLike, runId: number): string | null {
  const [rootId] = runTreeIds(db, runId)
  const run = db
    .prepare(
      `SELECT r.task_id, p.id, p.name, p.outcome, p.description FROM workflow_runs r
       JOIN project_deliveries d ON d.id = r.delivery_id
       JOIN projects p ON p.id = d.project_id WHERE r.id = ?`
    )
    .get(rootId ?? runId) as
    | {
        task_id: number | null
        id: number
        name: string
        outcome: string | null
        description: string | null
      }
    | undefined
  if (!run) return null
  return projectContextPrompt({
    project: run,
    tasks: projectTasks(db, run.id),
    currentTaskId: run.task_id
  })
}
