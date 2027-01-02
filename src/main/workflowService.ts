import { settleModel } from '@shared/workMode'
import { execFile } from 'node:child_process'
import { accessSync, constants, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { BrowserWindow } from 'electron'
import { tellFeed } from './feedService'
import type {
  Agent,
  AgentUsage,
  AgentSkill,
  ClaudeDiscovery,
  ClaudeTool,
  ClaudeStatus,
  Team,
  TeamMember,
  TeamOrgSaved,
  TeamEntryWorkflow,
  TeamQueueCount,
  TeamQueueRun,
  TeamSummary,
  TeamWorkflowProblem,
  TaskDirChange,
  TaskDirPatch,
  TaskHistoryOrigin,
  TaskTeamState,
  Workflow,
  WorkflowEditorContext,
  WorkflowGraph,
  WorkflowMemberMap,
  WorkflowMergePreview,
  WorkflowRun,
  WorkflowRunDetail,
  WorkflowRunOrigin,
  WorkflowRunSummary,
  WorkflowRunTimes,
  WorkflowSharePlan,
  WorkflowUsage
} from '@shared/types'
import { newMemberPosition, TEAM_NEEDS_MODEL, teamLeader, teamModelRefusal } from '@shared/teamTree'
import { effectiveRunSettings } from '@shared/workflowGraph'
import {
  discoverInstalledClaude,
  discoverInstalledTools,
  isDiscoveredFile
} from './claudeDiscovery'
import { addTaskHistory, afterCommit, atomically, getTask, workflowDb } from './database'
import { isMcpRunning, mcpAddress } from './mcp/transport'
import {
  cancelRun,
  enqueueRun,
  queueCancelled,
  queueChanged,
  resolveClaudeBinary,
  prepareRetry,
  resumeLoop,
  runsDir,
  setAutoMode,
  sweepQuestionDeadlines,
  workflowGraphError
} from './workflowRunner'
import { scheduleRestarts, scheduleSkipNotice, scheduleTick } from './workflowSchedule'
import { readStepLogTail } from './stepLog'
import { stepTime } from '@shared/stepTime'
import {
  fullAccessDirChanges,
  isClaudeVersionOutput,
  pausedInLane,
  queuedTaskDirChanges,
  readRunDirs,
  rolledBack,
  runWorkingDir
} from './workflowRunPlan'
import { writeClaudeBinaryPref } from './workflowPrefsStore'
import * as wq from './workflowQueries'
import * as tq from './teamQueries'
import * as it from './teamIntake'
import * as share from './workflowShare'
import {
  AUTO_MODE,
  CREATE_AGENT,
  CREATE_MEMBER,
  CREATE_SKILL,
  CREATE_TEAM,
  CREATE_WORKFLOW,
  ID,
  MEMBER_MAP,
  MERGE_WORKFLOW,
  parseInput,
  RESUME_ACTION,
  RUN_FILTERS,
  RUN_INPUT,
  TEAM_ENTRY,
  TEAM_ORG,
  UPDATE_AGENT,
  UPDATE_MEMBER,
  UPDATE_SKILL,
  UPDATE_TEAM,
  UPDATE_WORKFLOW
} from './workflowSchemas'
import { assertWorkingDir } from './protectedPaths'
import {
  projectDeliveryRefusal,
  reopenDeliveryAttempt,
  sweepProjectDeliveries
} from './projectDeliveryService'

const CLI_TIMEOUT_MS = 15_000
const run = promisify(execFile)

function send(channel: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel)
  }
}

export const refreshWorkflows = (): void => send('workflows:refresh')

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} não encontrado.`)
  return value
}

export const runRoute = it.runRoute

// ===================== AGENTES E SKILLS =====================

export const listAgents = (): Agent[] => wq.listAgents(workflowDb())

export const getAgent = (id: unknown): Agent =>
  required(wq.getAgent(workflowDb(), parseInput(ID, id)), 'Agente')

export function createAgent(input: unknown): Agent {
  const data = parseInput(CREATE_AGENT, input)
  const agent = wq.createAgent(workflowDb(), {
    ...data,
    model: data.source === 'claude' ? data.model : settleModel(data.model)
  })
  refreshWorkflows()
  return agent
}

export function updateAgent(id: unknown, input: unknown): Agent {
  const agent = getAgent(id)
  const patch = parseInput(UPDATE_AGENT, input)
  wq.updateAgent(workflowDb(), agent.id, {
    ...patch,
    model: agent.source === 'claude' ? patch.model : settleModel(patch.model, [agent.model])
  })
  refreshWorkflows()
  return getAgent(agent.id)
}

export function duplicateAgent(id: unknown): Agent {
  const { name, description, instructions, model, allowed_tools, skill_ids, team_id } = getAgent(id)
  const copy = wq.createAgent(workflowDb(), {
    name: `${name} (cópia)`,
    description,
    instructions,
    model,
    allowed_tools,
    skill_ids,
    team_id
  })
  refreshWorkflows()
  return copy
}

export const listAgentUsage = (): AgentUsage[] => wq.listAgentUsage(workflowDb())

export function deleteAgent(id: unknown): void {
  wq.deleteAgent(workflowDb(), getAgent(id).id)
  refreshWorkflows()
}

export const listSkills = (): AgentSkill[] => wq.listSkills(workflowDb())

export const getSkill = (id: unknown): AgentSkill =>
  required(wq.getSkill(workflowDb(), parseInput(ID, id)), 'Skill')

export function createSkill(input: unknown): AgentSkill {
  const skill = wq.createSkill(workflowDb(), parseInput(CREATE_SKILL, input))
  refreshWorkflows()
  return skill
}

export function updateSkill(id: unknown, input: unknown): AgentSkill {
  const skill = getSkill(id)
  wq.updateSkill(workflowDb(), skill.id, parseInput(UPDATE_SKILL, input))
  refreshWorkflows()
  return getSkill(skill.id)
}

export function deleteSkill(id: unknown): void {
  wq.deleteSkill(workflowDb(), getSkill(id).id)
  refreshWorkflows()
}

// ===================== WORKFLOWS =====================

export const listWorkflows = (): Workflow[] => wq.listWorkflows(workflowDb())

export const getWorkflow = (id: unknown): Workflow =>
  required(wq.getWorkflow(workflowDb(), parseInput(ID, id)), 'Workflow')

export const workflowRunDir = (
  workflow: Pick<Workflow, 'working_dir' | 'project_id' | 'team_id'>,
  taskId: number | null = null
): string => runWorkingDir(readRunDirs(workflowDb(), workflow, taskId), homedir())

interface DirTarget {
  workflow: Workflow
  teamId: number | null
  taskId: number | null
}

const targetDir = (t: DirTarget): string =>
  workflowRunDir({ ...t.workflow, team_id: t.teamId }, t.taskId)

const targetFullAccess = (t: DirTarget): boolean =>
  effectiveRunSettings(t.workflow, t.teamId == null ? null : tq.getTeam(workflowDb(), t.teamId))
    .fullAccess

/** Pastas de workflow com permissão total que mudariam se `write` mudar a pasta do projeto. */
export function projectDirChanges(projectId: number, write: () => void): string[] {
  const db = workflowDb()
  const queued = db
    .prepare(
      `SELECT r.workflow_id, r.team_id, r.task_id FROM workflow_runs r
       JOIN tasks t ON t.id = r.task_id WHERE r.status = 'fila' AND t.project_id = ?`
    )
    .all(projectId) as { workflow_id: number; team_id: number | null; task_id: number }[]
  const targets: DirTarget[] = [
    ...wq
      .listWorkflows(db)
      .filter((w) => w.project_id === projectId)
      .map((workflow) => ({ workflow, teamId: workflow.team_id, taskId: null })),
    ...queued.map((r) => ({
      workflow: getWorkflow(r.workflow_id),
      teamId: r.team_id,
      taskId: r.task_id
    }))
  ].filter(targetFullAccess)
  if (targets.length === 0) return []
  const before = targets.map(targetDir)
  const after = rolledBack(db, () => {
    write()
    return targets.map(targetDir)
  })
  return fullAccessDirChanges(
    targets.map((t, i) => ({
      workflow: t.workflow.name,
      fullAccess: true,
      confirmed: before[i],
      dir: after[i]
    }))
  )
}

export function taskDirChanges(taskId: number, patch: TaskDirPatch): TaskDirChange[] {
  assertWorkingDir(patch.working_dir)
  const db = workflowDb()
  const queued = db
    .prepare(
      `SELECT id, workflow_id, team_id FROM workflow_runs WHERE status = 'fila' AND task_id = ?`
    )
    .all(taskId) as { id: number; workflow_id: number; team_id: number | null }[]
  const runs = queued
    .map((r) => ({
      run: r,
      target: { workflow: getWorkflow(r.workflow_id), teamId: r.team_id, taskId }
    }))
    .filter((r) => targetFullAccess(r.target))
    .map(({ run, target }) => ({
      run_id: run.id,
      workflow: target.workflow,
      team_id: run.team_id,
      team: run.team_id == null ? null : (tq.getTeam(db, run.team_id)?.name ?? null)
    }))
  return queuedTaskDirChanges(db, taskId, patch, runs, homedir())
}

export const TASK_DIR_UNCONFIRMED =
  'A pasta desta tarefa mudaria para uma execução com acesso total na fila. Faça a troca de novo para confirmar.'

export function assertTaskDirConfirmed(
  taskId: number,
  patch: TaskDirPatch,
  confirmed: boolean | undefined
): void {
  if (!confirmed && taskDirChanges(taskId, patch).length > 0) {
    throw new Error(TASK_DIR_UNCONFIRMED)
  }
}

/**
 * Pastas de workflow de entrada com permissão total diferentes da pasta do próprio workflow, se
 * a tarefa que `prepare` devolve (gravada e desfeita) for entregue ao time.
 */
export function teamIntakeDirChanges(teamId: number, prepare: () => number): string[] {
  return rolledBack(workflowDb(), () => {
    const task = getTask(prepare())
    if (!task || task.team_id === teamId || it.teamAssignmentRefusal(task, teamId)) return []
    return fullAccessDirChanges(
      intakePreview(teamId).map((e) => {
        const target = { workflow: getWorkflow(e.workflow_id), teamId, taskId: task.id }
        return {
          workflow: target.workflow.name,
          fullAccess: targetFullAccess(target),
          confirmed: targetDir({ ...target, taskId: null }),
          dir: targetDir(target)
        }
      })
    )
  })
}

// ===================== TIMES =====================

export const listTeams = (): TeamSummary[] => tq.listTeamSummaries(workflowDb())

export const getTeam = (id: unknown): Team =>
  required(tq.getTeam(workflowDb(), parseInput(ID, id)), 'Time')

export function createTeam(input: unknown): Team {
  const data = parseInput(CREATE_TEAM, input)
  assertWorkingDir(data.working_dir)
  const default_model = settleModel(data.default_model)
  if (!default_model) throw new Error(TEAM_NEEDS_MODEL)
  const team = tq.createTeam(workflowDb(), { ...data, default_model })
  refreshWorkflows()
  return team
}

export function updateTeam(id: unknown, input: unknown): Team {
  const team = getTeam(id)
  const patch = parseInput(UPDATE_TEAM, input)
  assertWorkingDir(patch.working_dir, team.working_dir)
  if (patch.default_model === null && team.default_model) throw new Error(TEAM_NEEDS_MODEL)
  tq.updateTeam(workflowDb(), team.id, {
    ...patch,
    default_model: settleModel(patch.default_model, [team.default_model])
  })
  refreshWorkflows()
  return getTeam(team.id)
}

export function deleteTeam(id: unknown): void {
  const team = getTeam(id)
  const refusal = projectDeliveryRefusal({ kind: 'team', id: team.id })
  if (refusal) throw new Error(refusal)
  tq.deleteTeam(workflowDb(), team.id)
  refreshWorkflows()
}

export const listMembers = (teamId: unknown): TeamMember[] =>
  tq.listMembers(workflowDb(), getTeam(teamId).id)

export function saveTeamOrg(teamId: unknown, input: unknown): TeamOrgSaved {
  const db = workflowDb()
  const team = getTeam(teamId)
  const org = parseInput(TEAM_ORG, input)
  const stored = new Map(tq.listMembers(db, team.id).map((m) => [m.id, m.workflow_ids]))
  for (const m of org) {
    share.assertTeamWorkflows(db, team.id, m.workflow_ids, stored.get(m.id) ?? [])
  }
  const saved = tq.saveOrg(db, team.id, org)
  refreshWorkflows()
  return saved
}

function assertMemberRefs(
  data: { agent_id?: number | null; workflow_ids?: number[] },
  teamId: number,
  stored: number[] = []
): void {
  if (data.agent_id != null) getAgent(data.agent_id)
  share.assertTeamWorkflows(workflowDb(), teamId, data.workflow_ids ?? [], stored)
}

export function createMember(input: unknown): TeamMember {
  const data = parseInput(CREATE_MEMBER, input)
  assertMemberRefs(data, data.team_id)
  const members = listMembers(data.team_id)
  const bossId =
    data.reports_to_member_id === undefined
      ? (teamLeader(members, data.team_id)?.id ?? null)
      : data.reports_to_member_id
  const position =
    data.pos_x === undefined || data.pos_y === undefined ? newMemberPosition(members, bossId) : {}
  const member = tq.createMember(workflowDb(), { ...data, ...position })
  refreshWorkflows()
  return member
}

export const getMember = (id: unknown): TeamMember =>
  required(tq.getMember(workflowDb(), parseInput(ID, id)), 'Membro')

export function updateMember(id: unknown, input: unknown): TeamMember {
  const member = getMember(id)
  const data = parseInput(UPDATE_MEMBER, input)
  assertMemberRefs(data, member.team_id, member.workflow_ids)
  tq.updateMember(workflowDb(), member.id, data)
  refreshWorkflows()
  return getMember(member.id)
}

export function deleteMember(id: unknown): void {
  tq.deleteMember(workflowDb(), getMember(id).id)
  refreshWorkflows()
}

export function makeTeamLeader(id: unknown): TeamMember {
  const member = getMember(id)
  tq.setTeamLeader(workflowDb(), member.id)
  refreshWorkflows()
  return getMember(member.id)
}

export const memberUsage = (id: unknown): WorkflowUsage[] =>
  tq.memberUsage(workflowDb(), parseInput(ID, id))

export function workflowEditorContext(): WorkflowEditorContext {
  const db = workflowDb()
  const teams = tq.listTeams(db)
  return { teams, members: teams.flatMap((t) => tq.listMembers(db, t.id)) }
}

function withExactModels<T extends { default_model?: string | null; graph?: WorkflowGraph }>(
  data: T,
  current?: Workflow
): T {
  const stored = current?.graph.nodes.map((n) => n.model) ?? []
  return {
    ...data,
    ...(data.default_model !== undefined && {
      default_model: settleModel(data.default_model, [current?.default_model])
    }),
    ...(data.graph && {
      graph: {
        ...data.graph,
        nodes: data.graph.nodes.map((n) =>
          n.model ? { ...n, model: settleModel(n.model, stored) } : n
        )
      }
    })
  }
}

export function createWorkflow(input: unknown): Workflow {
  const data = withExactModels(parseInput(CREATE_WORKFLOW, input))
  assertWorkingDir(data.working_dir)
  const workflow = wq.createWorkflow(workflowDb(), data)
  if (scheduleRestarts({ schedule: null, schedule_enabled: false }, data))
    wq.updateWorkflow(workflowDb(), workflow.id, { last_scheduled_at: new Date().toISOString() })
  refreshWorkflows()
  return getWorkflow(workflow.id)
}

export function updateWorkflow(id: unknown, input: unknown): Workflow {
  const workflow = getWorkflow(id)
  const patch = withExactModels(parseInput(UPDATE_WORKFLOW, input), workflow)
  assertWorkingDir(patch.working_dir, workflow.working_dir)
  wq.updateWorkflow(
    workflowDb(),
    workflow.id,
    scheduleRestarts(workflow, patch)
      ? { ...patch, last_scheduled_at: new Date().toISOString() }
      : patch
  )
  refreshWorkflows()
  return getWorkflow(workflow.id)
}

export function deleteWorkflow(id: unknown): void {
  const workflow = getWorkflow(id)
  const refusal = projectDeliveryRefusal({ kind: 'workflow', id: workflow.id })
  if (refusal) throw new Error(refusal)
  const runIds = wq.deleteWorkflow(workflowDb(), workflow.id)
  for (const runId of runIds)
    rmSync(join(runsDir(), String(runId)), { recursive: true, force: true })
  refreshWorkflows()
}

// ===================== WORKFLOW COMPARTILHADO =====================

export const planShare = (
  workflow: share.ShareDraft,
  teamId: unknown,
  map?: unknown
): WorkflowSharePlan =>
  share.planShare(
    workflowDb(),
    homedir(),
    workflow,
    parseInput(ID, teamId),
    parseInput(MEMBER_MAP.optional(), map)
  )

export const suggestWorkflowMembers = (workflowId: unknown, teamId: unknown): WorkflowSharePlan =>
  planShare(getWorkflow(workflowId), teamId)

export function linkWorkflowTeam(
  workflowId: unknown,
  teamId: unknown,
  map: unknown,
  confirmed: unknown
): Workflow {
  const workflow = getWorkflow(workflowId)
  share.linkWorkflowTeam(
    workflowDb(),
    homedir(),
    workflow.id,
    parseInput(ID, teamId),
    parseInput(MEMBER_MAP, map),
    confirmed === true
  )
  refreshWorkflows()
  return getWorkflow(workflow.id)
}

export function unlinkWorkflowTeam(workflowId: unknown, teamId: unknown): Workflow {
  const workflow = getWorkflow(workflowId)
  share.unlinkWorkflowTeam(workflowDb(), workflow.id, parseInput(ID, teamId))
  refreshWorkflows()
  return getWorkflow(workflow.id)
}

/** Grava o workflow e deixa a lista de times ligados igual a `shares`, tudo ou nada. */
export function saveSharedWorkflow(
  workflowId: number | null,
  input: unknown,
  shares: { team_id: number; member_map: WorkflowMemberMap }[]
): Workflow {
  return atomically(() => {
    const db = workflowDb()
    const saved = workflowId === null ? createWorkflow(input) : updateWorkflow(workflowId, input)
    for (const { team_id } of saved.shared_with) {
      if (!shares.some((s) => s.team_id === team_id)) {
        share.unlinkWorkflowTeam(db, saved.id, team_id)
      }
    }
    for (const { team_id, member_map } of shares) {
      share.linkWorkflowTeam(db, homedir(), saved.id, team_id, member_map, true)
    }
    return getWorkflow(saved.id)
  })
}

export function previewWorkflowMerge(input: unknown): WorkflowMergePreview {
  const { duplicate_id, kept_id, member_map } = parseInput(MERGE_WORKFLOW, input)
  return share.previewMerge(workflowDb(), homedir(), duplicate_id, kept_id, member_map)
}

/** Não apaga logs: as execuções da duplicata passam ao workflow mantido. */
export function mergeWorkflow(input: unknown): Workflow {
  const { duplicate_id, kept_id, member_map, confirmed } = parseInput(MERGE_WORKFLOW, input)
  share.mergeWorkflowInto(
    workflowDb(),
    homedir(),
    duplicate_id,
    kept_id,
    member_map,
    confirmed === true
  )
  refreshWorkflows()
  send('tasks:refresh')
  return getWorkflow(kept_id)
}

export const teamWorkflowProblems = (teamId: unknown): TeamWorkflowProblem[] =>
  share.teamWorkflowProblems(workflowDb(), getTeam(teamId).id)

/** A cópia nasce com a agenda desligada, para não disparar duas vezes. */
export function duplicateWorkflow(id: unknown): Workflow {
  const source = getWorkflow(id)
  const copy = wq.createWorkflow(workflowDb(), {
    name: `${source.name} (cópia)`,
    team_id: source.team_id,
    project_id: source.project_id,
    description: source.description,
    graph: source.graph,
    default_model: source.default_model,
    session_mode: source.session_mode,
    working_dir: source.working_dir,
    permission_mode: source.permission_mode,
    step_timeout_seconds: source.step_timeout_seconds,
    step_budget_usd: source.step_budget_usd,
    schedule: source.schedule,
    schedule_enabled: false,
    by_task: source.by_task,
    lean_steps: source.lean_steps,
    helper_agents: source.helper_agents,
    step_toolset: source.step_toolset,
    short_output: source.short_output,
    member_session_mode: source.member_session_mode,
    allowed_tools: source.allowed_tools
  })
  refreshWorkflows()
  return copy
}

// ===================== RUNS =====================

/** Põe a run na fila. Com task, grava no histórico dela o link da execução. */
export function runWorkflow(
  input: unknown,
  origin: WorkflowRunOrigin,
  historyOrigin: TaskHistoryOrigin
): WorkflowRun {
  const { workflow_id, team_id, task_id, input: text } = parseInput(RUN_INPUT, input)
  const workflow = getWorkflow(workflow_id)
  if (team_id != null) getTeam(team_id)
  if (task_id != null && !getTask(task_id)) throw new Error(`Task ${task_id} não existe.`)
  const created = enqueueRun({ workflow_id, origin, team_id, task_id, input: text })
  if (task_id != null) {
    addTaskHistory(
      {
        task_id,
        kind: 'operation',
        summary: `Workflow "${workflow.name}" disparado: execução #${created.id} (${runRoute(created.id)}).`
      },
      historyOrigin
    )
    send('tasks:refresh')
  }
  return created
}

// ===================== AGENDA =====================

const SCHEDULE_CHECK_MS = 60_000
let scheduleTimer: NodeJS.Timeout | null = null

function checkSchedules(): void {
  const db = workflowDb()
  const now = new Date()
  const workflows = wq.listWorkflows(db)
  const active = wq.listRuns(db, { status: wq.ACTIVE_RUN_STATUSES })
  const busy = new Set(active.map((r) => r.workflow_id))
  const tick = scheduleTick(workflows, now, busy)
  for (const id of tick.stamp) wq.updateWorkflow(db, id, { last_scheduled_at: now.toISOString() })
  for (const id of tick.skipped) {
    const workflow = workflows.find((w) => w.id === id) as Workflow
    const paused = pausedInLane({ workflow_id: id, team_id: workflow.team_id }, active)
    if (!paused) continue
    tellFeed(
      scheduleSkipNotice(
        workflow,
        `Vez pulada: a execução #${paused.id} está ${paused.status === 'aguardando' ? 'aguardando sua resposta' : 'pausada esperando você'}. As próximas vezes também são puladas até ela seguir.`,
        paused
      )
    )
  }
  for (const id of tick.run) {
    const workflow = workflows.find((w) => w.id === id) as Workflow
    const error =
      teamModelRefusal(
        workflow.team_id == null ? null : tq.getTeam(workflowDb(), workflow.team_id)
      ) ?? workflowGraphError(workflow.graph, workflow.team_id)
    if (error) {
      tellFeed(scheduleSkipNotice(workflow, `Vez pulada: ${error}`))
      continue
    }
    enqueueRun({ workflow_id: id, origin: 'agenda' })
  }
  if (tick.stamp.length) refreshWorkflows()
}

/** Só roda com o app aberto; a regra de quando vencer está em workflowSchedule.ts. */
export function startWorkflowScheduler(): void {
  const check = (): void => {
    try {
      checkSchedules()
    } catch (err) {
      console.error('[workflows] falha na agenda:', err)
    }
    try {
      sweepQuestionDeadlines()
    } catch (err) {
      console.error('[workflows] falha ao expirar as perguntas:', err)
    }
    try {
      sweepProjectDeliveries()
    } catch (err) {
      console.error('[workflows] falha na varredura das entregas de projeto:', err)
    }
  }
  check()
  scheduleTimer = setInterval(check, SCHEDULE_CHECK_MS)
}

export function stopWorkflowScheduler(): void {
  if (scheduleTimer) clearInterval(scheduleTimer)
  scheduleTimer = null
}

export const listRuns = (filters: unknown = {}): WorkflowRunSummary[] =>
  wq.listRuns(workflowDb(), parseInput(RUN_FILTERS, filters))

export function getRunDetail(id: unknown): WorkflowRunDetail {
  const db = workflowDb()
  const found = required(wq.getRun(db, parseInput(ID, id)), 'Execução')
  return {
    ...found,
    delivery_project: wq.runDeliveryProject(db, found.id),
    steps: wq.runStepTree(wq.listRunSteps(db, found.id)),
    parent_run_id:
      found.parent_step_id !== null
        ? (wq.getRunStep(db, found.parent_step_id)?.run_id ?? null)
        : null,
    sub_runs: wq.listRuns(db, { parent_run_id: found.id }),
    auto_mode: wq.runAutoMode(db, found.id)
  }
}

export function setRunAutoMode(id: unknown, on: unknown): void {
  setAutoMode(parseInput(ID, id), parseInput(AUTO_MODE, on))
}

/** O stream-json do passo, como o Claude Code escreveu; null se o log não existe (ou foi podado). */
export function readStepLog(runId: unknown, stepId: unknown): Promise<string | null> {
  const step = wq.getRunStep(workflowDb(), parseInput(ID, stepId))
  if (!step || step.run_id !== parseInput(ID, runId)) throw new Error('Passo não encontrado.')
  return readStepLogTail(join(runsDir(), String(step.run_id), `${step.id}.jsonl`))
}

/** Lê o log inteiro, não só o fim: cortar o começo tiraria tempo da conta. */
export async function getRunTimes(runId: unknown): Promise<WorkflowRunTimes> {
  const run = parseInput(ID, runId)
  const times: WorkflowRunTimes = {}
  for (const step of wq.listRunSteps(workflowDb(), run)) {
    const raw = await readStepLogTail(join(runsDir(), String(run), `${step.id}.jsonl`), Infinity)
    if (!raw) continue
    const live = step.status === 'rodando' || step.status === 'aguardando'
    const time = stepTime(raw, live ? Date.now() : undefined)
    times[step.id] = live ? time : { ...time, now: null }
  }
  return times
}

export function cancelWorkflowRun(id: unknown): void {
  cancelRun(parseInput(ID, id))
}

export function resumeWorkflowRun(id: unknown, action: unknown): void {
  resumeLoop(parseInput(ID, id), parseInput(RESUME_ACTION, action))
}

/** Retoma a execução que falhou porque o passo parou no limite de turnos, na mesma sessão. */
export function retryStoppedStep(id: unknown): void {
  const runId = parseInput(ID, id)
  const launch = prepareRetry(runId)
  reopenDeliveryAttempt(runId)
  launch()
  refreshWorkflows()
}

// ===================== RECEBIMENTO DO TIME =====================

export const listEntryWorkflows = (teamId: unknown): TeamEntryWorkflow[] =>
  tq.listEntryWorkflows(workflowDb(), getTeam(teamId).id)

export function setEntryWorkflows(teamId: unknown, entries: unknown): TeamEntryWorkflow[] {
  const team = getTeam(teamId)
  const parsed = parseInput(TEAM_ENTRY, entries)
  share.assertTeamWorkflows(
    workflowDb(),
    team.id,
    parsed.map((e) => e.workflow_id),
    tq.listEntryWorkflows(workflowDb(), team.id).map((e) => e.workflow_id)
  )
  tq.setEntryWorkflows(workflowDb(), team.id, parsed)
  refreshWorkflows()
  return tq.listEntryWorkflows(workflowDb(), team.id)
}

export const intakePreview = (teamId: unknown): TeamEntryWorkflow[] =>
  listEntryWorkflows(teamId).filter((e) => e.enabled)

export const teamQueue = (teamId: unknown): TeamQueueRun[] =>
  it.teamQueue(workflowDb(), getTeam(teamId).id)

export const teamQueueCounts = (): TeamQueueCount[] => it.teamQueueCounts(workflowDb())

export const taskTeamState = (taskId: unknown): TaskTeamState | null =>
  it.taskTeamState(workflowDb(), parseInput(ID, taskId))

function afterQueueChange(runIds: number[]): void {
  queueChanged(runIds)
  send('tasks:refresh')
  refreshWorkflows()
}

function taskOf(taskId: unknown): NonNullable<ReturnType<typeof getTask>> {
  return required(getTask(parseInput(ID, taskId)), 'Tarefa')
}

/** Único caminho que troca tasks.team_id. Gravar o mesmo time não faz nada. */
export function assignTaskToTeam(
  taskId: unknown,
  teamId: unknown,
  origin: TaskHistoryOrigin
): TaskTeamState | null {
  const task = taskOf(taskId)
  const to = parseInput(ID.nullable(), teamId)
  const from = task.team_id ?? null
  if (to === from) return it.taskTeamState(workflowDb(), task.id)
  const team = to === null ? null : getTeam(to)
  const refusal = it.teamAssignmentRefusal(task, to)
  if (refusal) throw new Error(refusal)
  const db = workflowDb()
  const oldName = from === null ? null : (tq.getTeam(db, from)?.name ?? null)
  const { cancelled, runs } = it.assignTeam(db, task.id, from, to)
  if (oldName !== null) {
    addTaskHistory(
      {
        task_id: task.id,
        kind: 'operation',
        summary: it.leftTeamSummary(oldName, cancelled.length)
      },
      origin
    )
  }
  if (team) {
    addTaskHistory(
      { task_id: task.id, kind: 'operation', summary: it.receivedSummary(team.name, runs.length) },
      origin
    )
  }
  afterCommit(() => afterQueueChange([...cancelled, ...runs.map((r) => r.id)]))
  return it.taskTeamState(db, task.id)
}

export function resendToTeam(taskId: unknown, origin: TaskHistoryOrigin): TaskTeamState {
  const task = taskOf(taskId)
  if (task.team_id == null) throw new Error('A tarefa não está com nenhum time.')
  const refusal = it.teamAssignmentRefusal(task, task.team_id)
  if (refusal) throw new Error(refusal)
  const team = getTeam(task.team_id)
  const db = workflowDb()
  const runs = it.resendIntake(db, task.id, team.id)
  if (runs.length === 0) throw new Error(it.NO_ENTRY_WORKFLOWS)
  addTaskHistory(
    { task_id: task.id, kind: 'operation', summary: it.receivedSummary(team.name, runs.length) },
    origin
  )
  afterQueueChange(runs.map((r) => r.id))
  return required(it.taskTeamState(db, task.id) ?? undefined, 'Time da tarefa')
}

/** Cancela o que espera a vez no time (só da task, se informada); a run em curso termina. */
export function cancelTeamQueue(teamId: unknown, taskId?: unknown): number {
  const team = getTeam(teamId)
  const db = workflowDb()
  const ids = it.queuedRunIds(db, {
    team_id: team.id,
    task_id: taskId == null ? undefined : parseInput(ID, taskId)
  })
  it.cancelQueuedRuns(db, ids, it.QUEUE_CANCELLED)
  queueCancelled(ids)
  afterQueueChange(ids)
  return ids.length
}

const TASK_DELETED = 'A tarefa foi apagada.'

/** Recebe as tarefas já com as subtarefas; chamar antes de apagar. */
export function cancelRunsOfTasks(taskIds: number[]): number {
  const runs = wq.activeTaskRuns(workflowDb(), taskIds)
  // A fila sai antes: cancelar uma run que segura a vez poria a seguinte da mesma task para rodar.
  const queuedFirst = [...runs].sort(
    (a, b) => Number(b.status === 'fila') - Number(a.status === 'fila')
  )
  for (const run of queuedFirst) cancelRun(run.id, TASK_DELETED)
  if (runs.length > 0) refreshWorkflows()
  return runs.length
}

export const countRunsOfTasks = (taskIds: number[]): number =>
  wq.activeTaskRuns(workflowDb(), taskIds).length

// ===================== CLAUDE CODE =====================

export async function claudeStatus(): Promise<ClaudeStatus> {
  const status: ClaudeStatus = {
    binary: await resolveClaudeBinary(true),
    version: null,
    logged_in: false,
    login_expires_at: null,
    mcp_running: isMcpRunning(),
    mcp_address: mcpAddress(),
    error: null
  }
  if (!status.binary) {
    status.error = 'Não achei o Claude Code nesta máquina.'
    return status
  }
  try {
    const opts = { timeout: CLI_TIMEOUT_MS, cwd: homedir() }
    const version = await run(status.binary, ['--version'], opts)
    status.version = version.stdout.trim().split(/\s/)[0] || null
    const auth = await run(status.binary, ['auth', 'status'], opts).catch(
      (err: { stdout?: string }) => {
        if (!err.stdout) throw err
        return { stdout: err.stdout }
      }
    )
    const parsed = JSON.parse(auth.stdout) as { loggedIn?: unknown; loginExpiresAt?: unknown }
    status.logged_in = parsed.loggedIn === true
    status.login_expires_at =
      typeof parsed.loginExpiresAt === 'string' ? parsed.loginExpiresAt : null
  } catch (err) {
    status.error = err instanceof Error ? err.message : String(err)
  }
  return status
}

export async function chooseClaudeBinary(path: string): Promise<ClaudeStatus> {
  const invalid = new Error('Esse arquivo não é o Claude Code. Escolha o executável claude.')
  try {
    accessSync(path, constants.X_OK)
    const { stdout } = await run(path, ['--version'], { timeout: CLI_TIMEOUT_MS, cwd: homedir() })
    if (!isClaudeVersionOutput(stdout)) throw invalid
  } catch {
    throw invalid
  }
  writeClaudeBinaryPref(workflowDb(), path)
  return claudeStatus()
}

export const discoverClaudeItems = (): ClaudeDiscovery =>
  discoverInstalledClaude(wq.listClaudeProjectDirs(workflowDb()))

export function discoverTools(projectId: unknown): ClaudeTool[] {
  const project =
    projectId == null ? undefined : wq.getClaudeProjectDir(workflowDb(), parseInput(ID, projectId))
  return discoverInstalledTools(project ? [project] : [])
}

export function claudeItemFile(path: unknown): string {
  if (!isDiscoveredFile(discoverClaudeItems(), path))
    throw new Error('Este arquivo não é um agente nem uma skill do Claude Code.')
  return path
}

export const readClaudeItem = (path: unknown): string => readFileSync(claudeItemFile(path), 'utf8')
