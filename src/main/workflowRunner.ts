import { execFile, spawn, type ChildProcess } from 'node:child_process'
import {
  accessSync,
  appendFileSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  type WriteStream
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { finished } from 'node:stream/promises'
import { app, BrowserWindow } from 'electron'
import type {
  Agent,
  CreateWorkflowRunInput,
  FeedItem,
  FeedKind,
  PublishFeedInput,
  Team,
  TeamMember,
  Workflow,
  WorkflowGraph,
  WorkflowNode,
  WorkflowRun,
  WorkflowRunEvent,
  WorkflowRunStatus,
  WorkflowRunStep
} from '@shared/types'
import { claudeAgentRefusal } from '@shared/claudeAgents'
import { toolRules, withTool } from '@shared/allowedTools'
import { commandAllowed } from '@shared/commandRules'
import { directReports, teamModelRefusal } from '@shared/teamTree'
import {
  commandFeedsCondition,
  effectiveRunSettings,
  resolveMaxTurns,
  resolveModel,
  validateWorkflowGraph,
  visibleAgentIds
} from '@shared/workflowGraph'
import {
  buildClaudeArgs,
  canDelegate,
  closedAgentList,
  commandGuardCommand,
  oversizedAgentsJson,
  stepIdentity,
  stepMcpConfig,
  supportHandles,
  type ClaudeStepInput,
  ownCostUsd,
  type StepSession
} from './claudeArgs'
import commandGuardHookPath from './commandGuardHook?modulePath'
import stepToolsetCliPath from './stepToolsetCli?modulePath'
import { toolsetPluginFiles } from './stepToolset'
import { dangerousCommand } from '@shared/dangerousCommand'
import { staysInProject } from './projectScope'
import { resolveWorkMode } from '@shared/workMode'
import { stepToolsPrompt } from './mcp/recommendedToolsGuide'
import {
  createClaudeStreamParser,
  type ClaudeFailure,
  type ClaudeStreamEvent
} from '@shared/claudeStream'
import { createLoopDetector, type LoopSignal } from '@shared/stepLoop'
import { stepTelemetry } from '@shared/stepTelemetry'
import { claudeAgentDefinitions, discoverInstalledClaude, diskFs } from './claudeDiscovery'
import { addTaskHistory, getTask, setTaskGitLink, workflowDb } from './database'
import { runGit } from './git'
import { taskWorktree, worktreeFolder } from './runWorktree'
import {
  canDelegateBelow,
  crossedBudgetWarning,
  delegationRefusal,
  findReport,
  subRunRefusal,
  type DelegationLimits
} from './delegationRules'
import { stepTokens, type StepIdentity } from './mcp/auth'
import { readMcpConfig } from './mcp/store'
import { broadcastRefresh, changeTaskStatus } from './mcp/effects'
import {
  answerFeed,
  expireDueQuestions,
  expireQuestions,
  getFeedItem,
  listFeed,
  onFeedAnswered,
  publishFeed,
  tellFeed
} from './feedService'
import { FEED_MAX_LIMIT, sqlTime } from './feedQueries'
import { autoModeAnswer } from '@shared/feed'
import { waitForAnswer } from './mcp/tools/feed'
import { isMcpRunning } from './mcp/transport'
import {
  CHAIN_BROKEN,
  chainPrevious,
  closeInterruptedRuns,
  followIntake,
  followQueueCancel,
  restoreChain,
  runRoute,
  type IntakeEffects
} from './teamIntake'
import { getTeam, listMembers } from './teamQueries'
import {
  answerRun,
  createStepClock,
  driveRun,
  questionOutcome,
  resumeRun,
  startRun,
  subRunReplyPrompt,
  type EngineReply,
  type MemberSession,
  type EngineConditionRecord,
  type EngineOptions,
  type EngineState,
  type EngineStepOutcome,
  type EngineStepRequest,
  type ResumeAction
} from './workflowEngine'
import * as wq from './workflowQueries'
import { MEMBER_RECAP_MAX_STEPS, takesMemberRecap, withMemberRecap } from './memberRecap'
import { openStepLog, readStepLogTail } from './stepLog'
import { runCommand } from './stepCommand'
import { askedNote, replyNote, resumedNote, stepNoteLine, type StepNote } from './stepNotes'
import { askUserRefusal, askUserReply, type AskUserReply } from './askUser'
import {
  isPermissionGranted,
  permissionDecision,
  permissionInputText,
  permissionRule,
  type PermissionDecision,
  type ToolInput
} from './permissionPrompt'
import {
  closeFailedNotice,
  findClaudeBinary,
  guardLaunch,
  onAbort,
  loginShellPath,
  loginShellPathCommand,
  stepPath,
  toolsetPath,
  type PluginFile,
  COMMAND_STEP_ENV,
  commandStepMark,
  orphanStepGroups,
  questionFeedText,
  readRunDirs,
  runDirRefusal,
  runWorkingDir,
  resumeRefusal,
  retryRefusal,
  runsToStart,
  skillPluginDir,
  stepLeftovers,
  stepLoopNotice,
  turnsStopNotice,
  longOutputFile,
  runSettingsFor,
  skillPluginFiles,
  stepSkills,
  withSupportSkills
} from './workflowRunPlan'
import { readClaudeBinaryPref } from './workflowPrefsStore'
import { deliveryContext } from './projectDeliveryEngine'
import {
  DELEGATION_PARK_MS,
  delegationParkedMessage,
  delegationReplyPrompt,
  holdWait,
  parksAtEnd,
  QUESTION_EXPIRED,
  releaseWait,
  replyOf,
  resumesAfterDelegations,
  turnsResumePrompt
} from './stepWaiting'
import { e2eDelegationParkMs } from './e2eOverride'

const KILL_GRACE_MS = 5000
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
// Teto do "timeout" do MCP no passo: delegate_to_member, run_workflow e ask_permission esperam alguém.
const PEOPLE_TOOL_TIMEOUT_MS = 6 * 60 * 60 * 1000
const PROGRESS_INTERVAL_MS = 30_000
const LOGIN_SHELL_TIMEOUT_MS = 5000
const NO_DELEGATION: DelegationLimits = { max_delegation_depth: 0, max_delegations_per_run: 0 }
const SUB_STEP_WAITING =
  'O passo da sub-execução parou esperando resposta: só o passo de uma execução de topo retoma.'
const DELEGATION_STOPPED = 'O que ele já fez está na pasta; delegue o restante em parte menor.'
const STEP_ENDED = 'O passo que perguntou terminou.'
const RUN_ENDED: Record<'ok' | 'falhou' | 'cancelada', string> = {
  ok: 'A execução terminou.',
  falhou: 'A execução falhou.',
  cancelada: 'A execução foi cancelada.'
}

type StepOptions = Omit<EngineOptions, 'signal'>
type ResultEvent = Extract<ClaudeStreamEvent, { type: 'result' }>

/** O que vale durante um passo do grafo e todos os filhos dele (delegações e sub-runs). */
interface StepTree {
  budgetUsd: number | null
  runCostUsd: number
  childCostUsd: number
  touched: Record<number, MemberSession>
  holds: Map<number, () => () => void>
  /** Chamadas que cada passo espera: o membro delegado, ou null em sub-execução e pergunta. */
  waitingFor: Map<number, (number | null)[]>
  /** Esperas abertas por passo: o passo só sai de aguardando quando a última acaba. */
  waits: Map<number, Set<string>>
  /** Delegações cuja chamada já voltou (estacionadas): o passo retoma quando todas acabam. */
  parked: Map<number, ParkedDelegation[]>
  delegates: Set<number>
  signal: AbortSignal
  /** O passo do grafo e o estado do motor ao começá-lo: base para retomar por --resume. */
  root: { stepId: number; state: EngineState; nodeId: string; iteration: number }
}

interface ParkedDelegation {
  result: Promise<DelegationResult>
  cancel: () => void
}

interface LiveRun {
  controller: AbortController
  procs: Set<ChildProcess>
  paused: { state: EngineState; opts: StepOptions } | null
  ctx: RunContext
  tree: StepTree | null
  cancelReason?: string
}

interface SubRunOptions {
  baseDepth: number
  budgetUsd: number | null
}

/** O estado guardado de uma sub-execução leva a profundidade e o teto com que ela começou. */
type SavedState = EngineState & { sub?: SubRunOptions }

interface RunContext {
  run: WorkflowRun
  workflow: Workflow
  team: Team | null
  members: TeamMember[]
  binary: string
  cwd: string
  taskMode: wq.RunTaskMode | null
  projectContext: string | null
  baseDepth: number
  budgetUsd: number | null
  sub: boolean
}

type SupportAgent = NonNullable<ClaudeStepInput['supportAgents']>[number]

function supportOf(member: TeamMember | null): SupportAgent[] {
  return (member?.support_agents ?? []).flatMap((s) => {
    const agent = wq.getAgent(workflowDb(), s.agent_id)
    return agent ? [{ agent, whenToUse: s.when_to_use }] : []
  })
}

interface StepLaunch {
  step: WorkflowRunStep
  node: WorkflowNode
  member: TeamMember | null
  agent: Agent | null
  support: SupportAgent[]
  prompt: string
  session: StepSession
  budgetUsd: number | null
  depth: number
  timeoutSeconds: number
  signal: AbortSignal
}

export interface ChildCallOptions {
  signal: AbortSignal
  onProgress: (message: string) => void
}

interface SpawnResult {
  ok: boolean
  output: string | null
  error: string | null
  sessionId: string | null
  costUsd: number
  failure?: ClaudeFailure | null
}

const live = new Map<number, LiveRun>()
// Sub-execução → acorda o run_workflow que a espera.
const subCalls = new Map<number, () => void>()
// Passo pai → sub-execução que terminou antes de a run dele gravar o aguardando.
const pendingDelivery = new Map<number, number>()
// Passo do grafo → respostas que chegaram com o processo vivo e a chamada que as esperava já caída.
const queuedReplies = new Map<number, { item: FeedItem; reply: EngineReply }[]>()
// Pergunta com a chamada do passo aberta → se a resposta chegou enquanto ela esperava.
const openAsks = new Map<number, boolean>()
let stopping = false
const SHUTDOWN_WAIT_MS = 3_000
let released = false
let pruneTimer: ReturnType<typeof setInterval> | null = null
let deliveryListener: ((runIds: number[], closing: boolean) => void) | null = null

/** A entrega de projeto segue as execuções dela: encerradas, canceladas ou postas na fila. */
export function onDeliveryRuns(listener: (runIds: number[], closing: boolean) => void): void {
  deliveryListener = listener
}

function deliveryRuns(runIds: number[]): void {
  try {
    deliveryListener?.(runIds, stopping)
  } catch (err) {
    console.error('[workflows] falha ao seguir a entrega do projeto:', err)
  }
}

export const runsDir = (): string => join(app.getPath('userData'), 'workflow-runs')
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

// Com o processo vivo a nota passa pelo stream dele: duas escritas no arquivo se atropelariam.
const stepLogs = new Map<number, WriteStream>()

function writeStepNote(runId: number, stepId: number, note: StepNote): void {
  const line = stepNoteLine(note)
  const log = stepLogs.get(stepId)
  if (log) {
    log.write(line)
    return
  }
  try {
    appendFileSync(join(runsDir(), String(runId), `${stepId}.jsonl`), line)
  } catch (err) {
    console.error('[workflows] falha ao gravar a nota no log do passo:', message(err))
  }
}

function emit(event: WorkflowRunEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('workflow:runEvent', event)
  }
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

let loginShellPathEnv = ''
let loginShellProbe: Promise<void> | null = null

export function claudeBinary(): string | null {
  return findClaudeBinary({
    home: homedir(),
    pathEnv: `${process.env.PATH ?? ''}:${loginShellPathEnv}`,
    chosen: readClaudeBinaryPref(workflowDb()),
    isExecutable,
    listDir
  })
}

function probeLoginShell(): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      process.env.SHELL || '/bin/sh',
      ['-lic', loginShellPathCommand()],
      { timeout: LOGIN_SHELL_TIMEOUT_MS, cwd: homedir() },
      (_err, stdout) => {
        loginShellPathEnv = loginShellPath(String(stdout ?? ''))
        resolve()
      }
    )
  })
}

export async function resolveClaudeBinary(retry = false): Promise<string | null> {
  const found = claudeBinary()
  if (found) return found
  if (retry || !loginShellProbe) loginShellProbe = probeLoginShell()
  await loginShellProbe
  return claudeBinary()
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return
  try {
    process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}

/** O que o passo deixou em segundo plano não sobrevive ao fim dele. */
function endGroup(child: ChildProcess): void {
  killGroup(child, 'SIGTERM')
  setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS).unref()
}

function writePlugin(runId: number, stepId: number, files: PluginFile[]): string {
  const dir = skillPluginDir(runsDir(), runId, stepId)
  rmSync(dir, { recursive: true, force: true })
  for (const file of files) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true })
    writeFileSync(join(dir, file.path), file.content, { mode: file.mode })
  }
  return dir
}

const toolsetFiles = (): PluginFile[] => toolsetPluginFiles(process.execPath, stepToolsetCliPath)

function writeSkillPlugin(ctx: RunContext, l: StepLaunch): string {
  const skills = stepSkills(
    wq.listSkills(workflowDb()),
    withSupportSkills(l.agent, l.support),
    l.node,
    ctx.team?.id ?? null
  )
  const toolset = ctx.workflow.step_toolset === false ? [] : toolsetFiles()
  return writePlugin(ctx.run.id, l.step.id, skillPluginFiles(skills, toolset))
}

export function workflowGraphError(
  graph: WorkflowGraph,
  teamId: number | null,
  memberIds?: number[]
): string | null {
  const db = workflowDb()
  const issue = validateWorkflowGraph(graph, {
    teamId,
    agentIds: visibleAgentIds(wq.listAgents(db), teamId),
    memberIds: memberIds ?? (teamId == null ? [] : listMembers(db, teamId).map((m) => m.id))
  }).find((i) => i.level === 'erro')
  return issue?.message ?? null
}

function taskModeOf(taskId: number | null): wq.RunTaskMode | null {
  const task = taskId == null ? undefined : getTask(taskId)
  if (!task) return null
  const mode = resolveWorkMode(task)
  const limited = mode.subagents.value || mode.max_subagents.source !== 'default'
  return {
    model: mode.model.value,
    max_subagents: limited ? mode.max_subagents.value : null,
    parallel: mode.parallel.value,
    tools: stepToolsPrompt(task)
  }
}

// Um de cada vez: duas execuções da mesma task pediriam o mesmo worktree ao mesmo tempo.
let worktreeTurn: Promise<unknown> = Promise.resolve()

function runTaskWorktree(taskId: number, cwd: string): Promise<string> {
  const turn = worktreeTurn.then(async () => {
    const task = getTask(taskId)
    if (!task) return cwd
    const found = await taskWorktree(cwd, { ...task, folder: worktreeFolder(task) }, runGit)
    if (!found) return cwd
    if (task.worktree_dir !== found.dir || task.git_branch !== found.branch) {
      setTaskGitLink(taskId, { worktree_dir: found.dir, git_branch: found.branch })
      broadcastRefresh()
    }
    return found.cwd
  })
  worktreeTurn = turn.catch(() => undefined)
  return turn
}

/** A sub-execução usa o texto que a execução raiz gravou ao começar. */
function projectContextOf(runId: number): string | null {
  const db = workflowDb()
  const [rootId] = wq.runTreeIds(db, runId)
  const kept =
    rootId !== undefined && rootId !== runId
      ? wq.readRunSettings(db, rootId)?.delivery_context
      : undefined
  return kept ?? deliveryContext(db, runId)
}

function prepare(run: WorkflowRun, sub?: SubRunOptions): RunContext {
  const db = workflowDb()
  const current = wq.getWorkflow(db, run.workflow_id)
  if (!current) throw new Error('Workflow não encontrado.')
  const saved = wq.readRunSettings(db, run.id)
  const liveTeam = run.team_id != null ? (getTeam(db, run.team_id) ?? null) : null
  const { workflow, team, members } = runSettingsFor(saved, {
    workflow: current,
    team: liveTeam,
    members: liveTeam ? listMembers(db, liveTeam.id) : []
  })
  const refusal = saved ? null : teamModelRefusal(team)
  if (refusal) throw new Error(refusal)
  const issue = workflowGraphError(
    run.graph_snapshot,
    team?.id ?? null,
    members.map((m) => m.id)
  )
  if (issue) throw new Error(`O workflow tem erro e não roda: ${issue}`)
  if (run.graph_snapshot.nodes.some((n) => n.type === 'membro') && !isMcpRunning()) {
    throw new Error('Workflow com nó Membro precisa do servidor MCP ligado (Configurações → MCP).')
  }
  const binary = claudeBinary()
  if (!binary) {
    throw new Error(
      'Não achei o Claude Code. Instale-o ou aponte o binário na central de Workflows.'
    )
  }
  let cwd = saved ? run.working_dir : null
  if (!cwd) {
    const dirs = readRunDirs(db, { ...workflow, team_id: team?.id ?? null }, run.task_id)
    const refusal = runDirRefusal(dirs, homedir(), effectiveRunSettings(workflow, team).fullAccess)
    if (refusal) throw new Error(refusal)
    cwd = runWorkingDir(dirs, homedir())
  }
  if (!existsSync(cwd)) throw new Error(`A pasta de trabalho não existe: ${cwd}`)
  return {
    run,
    workflow,
    team,
    members,
    binary,
    cwd,
    taskMode: saved ? (saved.task_mode ?? null) : taskModeOf(run.task_id),
    projectContext: saved ? (saved.delivery_context ?? null) : projectContextOf(run.id),
    baseDepth: sub?.baseDepth ?? 0,
    budgetUsd: sub ? sub.budgetUsd : team && team.run_budget_usd > 0 ? team.run_budget_usd : null,
    sub: !!sub
  }
}

function failureText(result: ResultEvent, loginError: string | null): string {
  if (result.failure === 'login') {
    return `Erro de login no Claude Code${loginError ? `: ${loginError}` : ''}. Rode claude num terminal e faça /login.`
  }
  if (result.failure === 'budget') return 'O passo parou no teto de gasto (do passo ou da run).'
  if (result.failure === 'turns') {
    return 'O passo parou no limite de turnos antes de terminar. Aumente o limite ou divida o trabalho.'
  }
  return (
    result.text ||
    `O Claude Code terminou com erro (${result.terminalReason ?? result.subtype ?? 'sem detalhe'}).`
  )
}

function spawnClaude(
  ctx: RunContext,
  entry: LiveRun,
  stepId: number,
  args: string[],
  prompt: string,
  logPath: string,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv,
  onText: (text: string) => void,
  onLoop: (signal: LoopSignal) => void
): Promise<SpawnResult> {
  return new Promise((resolve) => {
    const parser = createClaudeStreamParser()
    const loops = createLoopDetector()
    let sessionId: string | null = null
    let result: ResultEvent | null = null
    let loginError: string | null = null
    let stderr = ''
    let spawnError: Error | null = null
    let settled = false

    const child = spawn(ctx.binary, args, {
      cwd: ctx.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true
    })
    const log = openStepLog(logPath)
    stepLogs.set(stepId, log)
    entry.procs.add(child)
    if (child.pid) wq.setStepPid(workflowDb(), stepId, child.pid)

    const handle = (events: ClaudeStreamEvent[]): void => {
      for (const ev of events) {
        if (ev.type === 'init') {
          sessionId = ev.sessionId
          if (!stopping) wq.updateRunStep(workflowDb(), stepId, { claude_session_id: sessionId })
        } else if (ev.type === 'text') onText(ev.text)
        else if (ev.type === 'login_error') loginError = ev.message
        else if (ev.type === 'result') result = ev
        const loop = loops.push(ev)
        if (loop) onLoop(loop)
      }
    }
    const kill = (): void => {
      killGroup(child, 'SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) killGroup(child, 'SIGKILL')
      }, KILL_GRACE_MS).unref()
    }
    const stopListening = onAbort(signal, kill)
    // EPIPE quando o processo morre antes de ler o prompt: o desfecho vem pelo close.
    child.stdin?.on('error', () => {})
    child.stdin?.end(prompt)

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      log.write(chunk)
      handle(parser.push(chunk))
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000)
    })

    const finish = (code: number | null): void => {
      if (settled) return
      settled = true
      stopListening()
      endGroup(child)
      entry.procs.delete(child)
      handle(parser.end())
      if (stepLogs.get(stepId) === log) stepLogs.delete(stepId)
      log.end()
      const r = result as ResultEvent | null
      const failure = spawnError
        ? `Não consegui iniciar o Claude Code: ${spawnError.message}`
        : stderr.trim() || `O Claude Code saiu com código ${code ?? '?'} sem resultado.`
      const outcome: SpawnResult = r
        ? {
            ok: r.ok,
            output: r.text,
            error: r.ok ? null : failureText(r, loginError),
            sessionId: r.sessionId ?? sessionId,
            costUsd: r.costUsd,
            failure: r.failure
          }
        : { ok: false, output: null, error: failure, sessionId, costUsd: 0 }
      // A telemetria relê o log logo depois: só com o arquivo já gravado ela vê o último result.
      void finished(log)
        .catch(() => {})
        .then(() => resolve(outcome))
    }
    child.on('error', (err) => {
      spawnError = err
      if (!child.pid) finish(null)
    })
    child.on('close', finish)
  })
}

const launchStep = (
  ctx: RunContext,
  entry: LiveRun,
  l: StepLaunch
): Promise<SpawnResult & { identity: string }> => guardLaunch(() => startStep(ctx, entry, l))

/**
 * Lança o passo e, enquanto o processo termina bem com delegações estacionadas, espera todas e o
 * relança na mesma sessão (--resume) com o resultado delas. O custo devolvido soma as rodadas.
 */
async function launchSettled(
  ctx: RunContext,
  entry: LiveRun,
  tree: StepTree,
  l: StepLaunch
): Promise<SpawnResult & { identity: string }> {
  let result = await launchStep(ctx, entry, l)
  let costUsd = result.costUsd
  for (;;) {
    const open = tree.parked.get(l.step.id) ?? []
    tree.parked.delete(l.step.id)
    if (!open.length || stopping) break
    const resumes = resumesAfterDelegations({
      ok: result.ok,
      aborted: l.signal.aborted,
      parked: open.length
    })
    if (!resumes) for (const d of open) d.cancel()
    const replies = await Promise.all(open.map((d) => d.result))
    if (!resumes) break
    if (stopping || l.signal.aborted) {
      result = { ...result, ok: false, output: null, error: 'Execução cancelada.' }
      break
    }
    if (!result.sessionId) {
      result = {
        ...result,
        ok: false,
        error: 'O passo estacionou sem sessão do Claude Code para retomar.'
      }
      break
    }
    const left = remainingUsd(tree)
    result = await launchStep(ctx, entry, {
      ...l,
      prompt: delegationReplyPrompt(replies),
      session: { mode: 'continuar', id: result.sessionId, previousIdentity: result.identity },
      budgetUsd: left === null ? null : left - costUsd
    })
    costUsd += result.costUsd
  }
  return { ...result, costUsd }
}

async function startStep(
  ctx: RunContext,
  entry: LiveRun,
  l: StepLaunch
): Promise<SpawnResult & { identity: string }> {
  const { run, workflow, team, members } = ctx
  const installed = discoverInstalledClaude(wq.listClaudeProjectDirs(workflowDb())).agents
  const refusal = [l.agent, ...l.support.map((s) => s.agent)]
    .map((agent) => claudeAgentRefusal(agent, installed, ctx.cwd))
    .find(Boolean)
  if (refusal) {
    return { ok: false, output: null, error: refusal, sessionId: null, costUsd: 0, identity: '' }
  }
  const dir = join(runsDir(), String(run.id))
  const mcpConfigPath = join(dir, `${l.step.id}.mcp.json`)
  const agentsPath = join(dir, `${l.step.id}.agents.json`)
  const logPath = join(dir, `${l.step.id}.jsonl`)
  const timeoutMs = l.timeoutSeconds * 1000
  const toolTimeoutMs = Math.max(timeoutMs, PEOPLE_TOOL_TIMEOUT_MS)
  const grant = resumeGrants.get(l.step.id)
  resumeGrants.delete(l.step.id)
  const condition = l.node.type === 'condicao'
  const mcpUp = isMcpRunning() && !condition
  const sessionSpent =
    l.session.mode !== 'nova' && l.session.id ? wq.sessionCostUsd(workflowDb(), l.session.id) : 0
  const token = stepTokens.issue({
    runId: run.id,
    stepId: l.step.id,
    memberId: l.member?.id ?? null,
    teamId: team?.id ?? null,
    depth: l.depth,
    iterative: !!l.member?.iterative
  })
  const input: ClaudeStepInput = {
    mcpConfigPath,
    node: l.node,
    agent: l.agent,
    supportAgents: l.support,
    installedAgents: installed.map((a) => a.name),
    claudeAgents: workflow.lean_steps
      ? claudeAgentDefinitions([l.agent, ...l.support.map((s) => s.agent)], installed, diskFs)
      : undefined,
    member: l.member && {
      member: l.member,
      teamName: team?.name ?? '',
      boss: members.find((m) => m.id === l.member?.reports_to_member_id) ?? null,
      reports: directReports(members, l.member.id),
      delegationBlocked: !canDelegateBelow(l.depth, team ?? NO_DELEGATION),
      support: supportHandles(l.support)
    },
    workflow: {
      ...workflow,
      allowed_tools: [...toolRules(workflow.allowed_tools), ...(grant ? [grant] : [])]
    },
    team,
    taskModel: ctx.taskMode?.model,
    taskTools: ctx.taskMode?.tools,
    projectContext: ctx.projectContext,
    longOutputFile:
      condition || workflow.short_output === false
        ? null
        : longOutputFile(runsDir(), run.id, l.node.id, l.step.id),
    permissionPrompt: mcpUp,
    commandGuard: commandGuardCommand(process.execPath, commandGuardHookPath),
    session: l.session,
    budget: {
      stepUsd: workflow.step_budget_usd,
      runRemainingUsd: l.budgetUsd,
      sessionSpentUsd: sessionSpent
    }
  }
  if (canDelegate(input)) entry.tree?.delegates.add(l.step.id)
  const agentsJson = oversizedAgentsJson(input)

  try {
    mkdirSync(input.longOutputFile ? dirname(input.longOutputFile) : dir, { recursive: true })
    if (agentsJson) writeFileSync(agentsPath, agentsJson, { mode: 0o600 })
    writeFileSync(
      mcpConfigPath,
      mcpUp
        ? stepMcpConfig({
            url: `http://127.0.0.1:${readMcpConfig().port}/mcp`,
            token,
            timeoutMs: toolTimeoutMs
          })
        : JSON.stringify({ mcpServers: {} }),
      { mode: 0o600 }
    )
    await (loginShellProbe ??= probeLoginShell())
    const pluginDir = condition ? null : writeSkillPlugin(ctx, l)
    const path = stepPath(loginShellPathEnv, process.env.PATH ?? '')
    const result = await spawnClaude(
      ctx,
      entry,
      l.step.id,
      buildClaudeArgs({
        ...input,
        agentsFile: agentsJson ? agentsPath : null,
        pluginDir
      }),
      l.prompt,
      logPath,
      l.signal,
      {
        ...process.env,
        PATH: pluginDir && workflow.step_toolset !== false ? toolsetPath(pluginDir, path) : path,
        MCP_TOOL_TIMEOUT: String(toolTimeoutMs),
        PAMIS_STEP: '1',
        ...(ctx.taskMode?.max_subagents
          ? { CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(ctx.taskMode.max_subagents) }
          : {}),
        ...(closedAgentList(input) ? { CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1' } : {})
      },
      (text) => emit({ run_id: run.id, status: 'rodando', step_id: l.step.id, text }),
      (loop) => {
        if (stopping) return
        const label = l.member?.role ?? (l.node.title?.trim() || null)
        tellFeed(stepLoopNotice(ctx, { id: l.step.id, label }, loop))
      }
    )
    if (!stopping) wq.setStepSessionCost(workflowDb(), l.step.id, result.costUsd)
    const raw = await readStepLogTail(logPath, Infinity)
    const costUsd = ownCostUsd(result.costUsd, sessionSpent)
    if (raw && !stopping) {
      wq.setStepTelemetry(workflowDb(), l.step.id, stepTelemetry(raw))
      wq.recordStepTelemetry(workflowDb(), l.step.id, costUsd)
    }
    return {
      ...result,
      costUsd,
      identity: stepIdentity(input)
    }
  } finally {
    stepTokens.revoke(token)
    rmSync(mcpConfigPath, { force: true })
    rmSync(agentsPath, { force: true })
    rmSync(skillPluginDir(runsDir(), run.id, l.step.id), { recursive: true, force: true })
  }
}

function warnBudget(ctx: RunContext, before: number, after: number): void {
  if (ctx.sub || !crossedBudgetWarning(ctx.budgetUsd, before, after)) return
  tellFeed({
    origin: 'workflow',
    tone: 'aviso',
    title: `${ctx.workflow.name} passou de 80% do teto de gasto`,
    body: `US$ ${after.toFixed(2)} de US$ ${ctx.budgetUsd?.toFixed(2)} nesta execução.`,
    workflow_id: ctx.workflow.id,
    run_id: ctx.run.id,
    task_id: ctx.run.task_id ?? null,
    team_id: ctx.team?.id ?? null,
    route: runRoute(ctx.run.id)
  })
}

const timeoutText = (seconds: number): string =>
  `O passo passou do tempo limite de ${Math.round(seconds / 60)} min.`

async function runStep(
  ctx: RunContext,
  entry: LiveRun,
  req: EngineStepRequest
): Promise<EngineStepOutcome> {
  if (req.kind === 'comando') return runCommandStep(ctx, entry, req)
  const db = workflowDb()
  const { run, workflow, team, members } = ctx
  const { node } = req
  const member =
    node.type === 'membro' ? (members.find((m) => m.id === node.member_id) ?? null) : null
  const agentId = member ? member.agent_id : node.agent_id
  const agent = agentId != null ? (wq.getAgent(db, agentId) ?? null) : null
  const prompt =
    member && req.resumeStepId == null && takesMemberRecap(node, workflow.member_session_mode)
      ? withMemberRecap(
          req.prompt,
          wq.memberDeliveries(db, run.id, member.id, MEMBER_RECAP_MAX_STEPS)
        )
      : req.prompt
  const step =
    req.resumeStepId != null
      ? reopenStep(req.resumeStepId)
      : wq.createRunStep(db, {
          run_id: run.id,
          node_id: node.id,
          node_type: node.type,
          member_id: member?.id ?? null,
          depth: ctx.baseDepth,
          instruction: req.prompt,
          iteration: req.iteration,
          model: resolveModel({
            node: node.model,
            agent: agent?.model,
            task: ctx.taskMode?.model,
            workflow: workflow.default_model,
            team: team?.default_model
          }),
          session_mode: req.session.mode,
          claude_session_id: req.session.id,
          max_turns: resolveMaxTurns(node, team)
        })
  emit({ run_id: run.id, status: 'rodando', step_id: step.id })

  const tree: StepTree = {
    budgetUsd: req.budgetUsd,
    runCostUsd: req.runCostUsd,
    childCostUsd: 0,
    touched: {},
    holds: new Map([[step.id, req.hold]]),
    waitingFor: new Map(),
    waits: new Map(),
    parked: new Map(),
    delegates: new Set(),
    signal: req.signal,
    root: { stepId: step.id, state: req.state, nodeId: node.id, iteration: req.iteration }
  }
  entry.tree = tree
  try {
    const result = await launchSettled(ctx, entry, tree, {
      step,
      node,
      member,
      agent,
      support: supportOf(member),
      prompt,
      session: req.session,
      budgetUsd: req.budgetUsd,
      depth: ctx.baseDepth,
      timeoutSeconds: req.timeoutSeconds,
      signal: req.signal
    })
    if (stopping) return result
    const cancelled = entry.controller.signal.aborted
    if (
      parksAtEnd({
        cancelled,
        stepStatus: wq.getRunStep(db, step.id)?.status,
        queuedReply: queuedReplies.has(step.id)
      })
    ) {
      wq.updateRunStep(db, step.id, {
        status: 'aguardando',
        claude_session_id: result.sessionId,
        cost_usd: step.cost_usd + result.costUsd
      })
      return {
        ...result,
        ok: false,
        costUsd: result.costUsd + tree.childCostUsd,
        memberSessions: tree.touched,
        waitingStepId: step.id
      }
    }
    queuedReplies.delete(step.id)
    const error = result.ok
      ? null
      : cancelled
        ? 'Execução cancelada.'
        : req.signal.aborted
          ? timeoutText(req.timeoutSeconds)
          : result.error
    const stopped =
      req.kind === 'passo' && result.failure === 'turns' && !cancelled && !req.signal.aborted
    wq.updateRunStep(db, step.id, {
      status: result.ok ? 'ok' : cancelled ? 'cancelada' : 'falhou',
      claude_session_id: result.sessionId,
      output: result.output,
      error,
      cost_usd: step.cost_usd + result.costUsd,
      stop_reason: stopped ? 'turns' : null
    })
    emit({ run_id: run.id, status: 'rodando', step_id: step.id })
    const costUsd = result.costUsd + tree.childCostUsd
    warnBudget(ctx, req.runCostUsd + tree.childCostUsd, req.runCostUsd + costUsd)
    return {
      ...result,
      error,
      costUsd,
      memberSessions: tree.touched,
      stoppedStepId: stopped && !ctx.sub ? step.id : null
    }
  } finally {
    entry.tree = null
  }
}

/** Nó Comando: roda na pasta da execução sem o Claude Code; destrutivo pede permissão no Feed. */
async function runCommandStep(
  ctx: RunContext,
  entry: LiveRun,
  req: EngineStepRequest
): Promise<EngineStepOutcome> {
  const db = workflowDb()
  const { run } = ctx
  const command = req.prompt
  const step = wq.createRunStep(db, {
    run_id: run.id,
    node_id: req.node.id,
    node_type: 'comando',
    depth: ctx.baseDepth,
    instruction: command,
    iteration: req.iteration
  })
  emit({ run_id: run.id, status: 'rodando', step_id: step.id })
  const tree: StepTree = {
    budgetUsd: req.budgetUsd,
    runCostUsd: req.runCostUsd,
    childCostUsd: 0,
    touched: {},
    holds: new Map([[step.id, req.hold]]),
    waitingFor: new Map(),
    waits: new Map(),
    parked: new Map(),
    delegates: new Set(),
    signal: req.signal,
    root: { stepId: step.id, state: req.state, nodeId: req.node.id, iteration: req.iteration }
  }
  entry.tree = tree
  const end = (
    ok: boolean,
    output: string | null,
    error: string | null,
    exitCode: number | null
  ): EngineStepOutcome => {
    if (stopping) return { ok, output, error }
    const cancelled = entry.controller.signal.aborted
    const reason = cancelled ? 'Execução cancelada.' : error
    const decided = exitCode !== null && commandFeedsCondition(req.state.graph, req.node.id)
    wq.updateRunStep(db, step.id, {
      status: ok || decided ? 'ok' : cancelled ? 'cancelada' : 'falhou',
      output,
      error: ok ? null : reason,
      exit_code: exitCode
    })
    wq.recordStepTelemetry(db, step.id, 0)
    emit({ run_id: run.id, status: 'rodando', step_id: step.id })
    return { ok, output, error: ok ? null : reason, costUsd: 0 }
  }
  try {
    if (dangerousCommand(command)) {
      const caller: StepIdentity = {
        runId: run.id,
        stepId: step.id,
        memberId: null,
        teamId: ctx.team?.id ?? null,
        depth: ctx.baseDepth
      }
      const decision = await askPermission(
        caller,
        'Bash',
        { command },
        { signal: req.signal, onProgress: () => {} }
      )
      if (decision.behavior !== 'allow') {
        return end(false, null, 'Você negou o comando.', null)
      }
    }
    await (loginShellProbe ??= probeLoginShell())
    mkdirSync(join(runsDir(), String(run.id)), { recursive: true })
    const pluginDir = writePlugin(
      run.id,
      step.id,
      toolsetFiles().filter((f) => f.path.startsWith('bin/'))
    )
    const result = await runCommand({
      command,
      cwd: ctx.cwd,
      env: {
        ...process.env,
        PATH: toolsetPath(pluginDir, stepPath(loginShellPathEnv, process.env.PATH ?? '')),
        PAMIS_STEP: '1',
        [COMMAND_STEP_ENV]: commandStepMark(runsDir(), run.id, step.id)
      },
      signal: req.signal,
      onSpawn: (pid) => wq.setStepPid(db, step.id, pid)
    })
    const error = req.signal.aborted ? timeoutText(req.timeoutSeconds) : result.error
    return end(result.exitCode === 0, result.output, error, result.exitCode)
  } catch (err) {
    return end(false, null, message(err), null)
  } finally {
    entry.tree = null
    rmSync(skillPluginDir(runsDir(), run.id, step.id), { recursive: true, force: true })
  }
}

function reopenStep(stepId: number): WorkflowRunStep {
  const db = workflowDb()
  wq.updateRunStep(db, stepId, { status: 'rodando' })
  return wq.getRunStep(db, stepId) as WorkflowRunStep
}

function liveTree(caller: StepIdentity): { entry: LiveRun; tree: StepTree } {
  const entry = live.get(caller.runId)
  if (!entry?.tree) throw new Error('A execução deste passo não está rodando.')
  return { entry, tree: entry.tree }
}

const remainingUsd = (tree: StepTree): number | null =>
  tree.budgetUsd === null ? null : tree.budgetUsd - tree.childCostUsd

function addChildCost(ctx: RunContext, tree: StepTree, costUsd: number): void {
  const before = tree.runCostUsd + tree.childCostUsd
  tree.childCostUsd += costUsd
  warnBudget(ctx, before, before + costUsd)
}

/** Para o relógio do passo que espera, avisa o progresso e marca o passo como ocupado. */
function waitForChild(
  tree: StepTree,
  stepId: number,
  opts: ChildCallOptions,
  label: string,
  memberId: number | null = null
): () => void {
  const waiting = tree.waitingFor.get(stepId) ?? []
  tree.waitingFor.set(stepId, waiting)
  waiting.push(memberId)
  const release = tree.holds.get(stepId)?.()
  const progress = setInterval(() => opts.onProgress(label), PROGRESS_INTERVAL_MS)
  const stopProgress = onAbort(opts.signal, () => clearInterval(progress))
  return () => {
    clearInterval(progress)
    stopProgress()
    release?.()
    waiting.splice(waiting.indexOf(memberId), 1)
  }
}

export interface MyTeamView {
  team: { id: number; name: string } | null
  me: { member_id: number; role: string; responsibility: string } | null
  boss: { member_id: number; role: string } | null
  reports: { member_id: number; role: string; responsibility: string }[]
  can_delegate: boolean
  depth: number
  max_depth: number
  delegations: { used: number; limit: number }
  spend: { spent_usd: number; budget_usd: number | null; remaining_usd: number | null }
  workflows: { id: number; name: string }[]
  support_agents: { subagent_type: string; name: string; when_to_use: string }[]
}

export function teamOverview(caller: StepIdentity): MyTeamView {
  const { entry, tree } = liveTree(caller)
  const { ctx } = entry
  const limits = ctx.team ?? NO_DELEGATION
  const me = ctx.members.find((m) => m.id === caller.memberId) ?? null
  const boss = me ? ctx.members.find((m) => m.id === me.reports_to_member_id) : undefined
  const db = workflowDb()
  const remaining = remainingUsd(tree)
  const spent = tree.runCostUsd + tree.childCostUsd
  return {
    team: ctx.team && { id: ctx.team.id, name: ctx.team.name },
    me: me && { member_id: me.id, role: me.role, responsibility: me.responsibility },
    boss: boss ? { member_id: boss.id, role: boss.role } : null,
    reports: me
      ? directReports(ctx.members, me.id).map((m) => ({
          member_id: m.id,
          role: m.role,
          responsibility: m.responsibility
        }))
      : [],
    can_delegate: tree.delegates.has(caller.stepId),
    depth: caller.depth,
    max_depth: limits.max_delegation_depth,
    delegations: {
      used: wq.countDelegations(db, ctx.run.id),
      limit: limits.max_delegations_per_run
    },
    spend: {
      spent_usd: spent,
      budget_usd: remaining === null ? null : spent + remaining,
      remaining_usd: remaining
    },
    workflows: (me?.workflow_ids ?? []).map((id) => ({
      id,
      name: wq.getWorkflow(db, id)?.name ?? `Workflow ${id}`
    })),
    support_agents: supportHandles(supportOf(me)).map((s) => ({
      subagent_type: s.handle,
      name: s.name,
      when_to_use: s.whenToUse
    }))
  }
}

export interface DelegationResult {
  step_id: number
  member_id: number
  role: string
  ok: boolean
  output: string | null
  error: string | null
  cost_usd: number
  /** A chamada voltou antes do fim: o passo do delegador retoma com o resultado (launchSettled). */
  parked?: true
  message?: string
}

const parkDelayMs = (): number => e2eDelegationParkMs() ?? DELEGATION_PARK_MS

/**
 * Roda o subordinado direto como passo filho e devolve a saída final dele. Passado o limite de
 * espera, a chamada volta sem o resultado e o filho segue: o passo do delegador estaciona.
 */
export async function delegateToMember(
  caller: StepIdentity,
  ref: number | string,
  instruction: string,
  opts: ChildCallOptions
): Promise<DelegationResult> {
  const { entry, tree } = liveTree(caller)
  const { ctx } = entry
  const db = workflowDb()
  const refusal = delegationRefusal(ctx.members, caller.memberId, ref, ctx.team ?? NO_DELEGATION, {
    depth: caller.depth,
    delegations: wq.countDelegations(db, ctx.run.id),
    remainingUsd: remainingUsd(tree),
    waitingFor: tree.waitingFor.get(caller.stepId),
    blocked: !tree.delegates.has(caller.stepId)
  })
  const parent = wq.getRunStep(db, caller.stepId)
  if (refusal) {
    const refused = wq.recordRefusedDelegation(
      db,
      {
        run_id: ctx.run.id,
        node_id: parent?.node_id ?? null,
        member_id:
          caller.memberId !== null
            ? (findReport(ctx.members, caller.memberId, ref)?.id ?? null)
            : null,
        parent_step_id: caller.stepId,
        delegated_by_member_id: caller.memberId,
        depth: caller.depth + 1,
        instruction,
        iteration: parent?.iteration ?? 0
      },
      refusal
    )
    emit({ run_id: ctx.run.id, status: 'rodando', step_id: refused.id })
    throw new Error(refusal)
  }
  const target = findReport(ctx.members, caller.memberId as number, ref) as TeamMember
  const agent = target.agent_id != null ? (wq.getAgent(db, target.agent_id) ?? null) : null
  const session: StepSession = { mode: 'nova', id: null }
  const prompt = withMemberRecap(
    instruction,
    wq.memberDeliveries(db, ctx.run.id, target.id, MEMBER_RECAP_MAX_STEPS)
  )
  const node: WorkflowNode = {
    id: parent?.node_id ?? 'delegacao',
    type: 'membro',
    position: { x: 0, y: 0 },
    member_id: target.id
  }
  const step = wq.createRunStep(db, {
    run_id: ctx.run.id,
    node_id: parent?.node_id ?? null,
    node_type: 'delegacao',
    member_id: target.id,
    parent_step_id: caller.stepId,
    delegated_by_member_id: caller.memberId,
    depth: caller.depth + 1,
    instruction,
    iteration: parent?.iteration ?? 0,
    model: resolveModel({
      agent: agent?.model,
      task: ctx.taskMode?.model,
      workflow: ctx.workflow.default_model,
      team: ctx.team?.default_model
    }),
    session_mode: session.mode,
    claude_session_id: session.id,
    max_turns: resolveMaxTurns(node, ctx.team)
  })
  emit({ run_id: ctx.run.id, status: 'rodando', step_id: step.id })

  const timeoutSeconds = ctx.workflow.step_timeout_seconds
  const own = new AbortController()
  let timedOut = false
  const clock = createStepClock(timeoutSeconds * 1000, () => {
    timedOut = true
    own.abort()
  })
  tree.holds.set(step.id, clock.hold)
  let parked = false
  // Depois de estacionar, a chamada que cai não leva mais o filho junto.
  const dropped = new AbortController()
  const stopCall = onAbort(opts.signal, () => {
    if (!parked) dropped.abort()
  })
  const done = waitForChild(
    tree,
    caller.stepId,
    {
      signal: dropped.signal,
      onProgress: (text) => {
        if (!parked) opts.onProgress(text)
      }
    },
    `${target.role} está trabalhando.`,
    target.id
  )
  const work = (async (): Promise<DelegationResult> => {
    try {
      const result = await launchSettled(ctx, entry, tree, {
        step,
        node,
        member: target,
        agent,
        support: supportOf(target),
        prompt,
        session,
        budgetUsd: remainingUsd(tree),
        depth: caller.depth + 1,
        timeoutSeconds,
        signal: AbortSignal.any([own.signal, tree.signal, dropped.signal])
      })
      const cancelled = !result.ok && (tree.signal.aborted || dropped.signal.aborted)
      const stopped = result.failure === 'turns' && !cancelled && !timedOut
      const error = result.ok
        ? null
        : cancelled
          ? 'Delegação cancelada.'
          : timedOut
            ? timeoutText(timeoutSeconds)
            : stopped
              ? `${result.error} ${DELEGATION_STOPPED}`
              : result.error
      if (!stopping) {
        expireStepQuestion(step.id)
        wq.updateRunStep(db, step.id, {
          status: result.ok ? 'ok' : cancelled ? 'cancelada' : 'falhou',
          claude_session_id: result.sessionId,
          output: result.output,
          error,
          cost_usd: result.costUsd,
          stop_reason: stopped ? 'turns' : null
        })
      }
      addChildCost(ctx, tree, result.costUsd)
      if (result.sessionId) {
        tree.touched[target.id] = { id: result.sessionId, identity: result.identity }
      }
      emit({ run_id: ctx.run.id, status: 'rodando', step_id: step.id })
      return {
        step_id: step.id,
        member_id: target.id,
        role: target.role,
        ok: result.ok,
        output: result.output,
        error,
        cost_usd: result.costUsd
      }
    } finally {
      clock.stop()
      tree.holds.delete(step.id)
      stopCall()
      done()
    }
  })()
  let parkTimer: ReturnType<typeof setTimeout> | undefined
  const park = new Promise<null>((resolve) => {
    parkTimer = setTimeout(() => resolve(null), parkDelayMs())
  })
  const first = await Promise.race([work, park]).finally(() => clearTimeout(parkTimer))
  if (first) return first
  parked = true
  const failed = (err: unknown): DelegationResult => ({
    step_id: step.id,
    member_id: target.id,
    role: target.role,
    ok: false,
    output: null,
    error: message(err),
    cost_usd: 0
  })
  tree.parked.set(caller.stepId, [
    ...(tree.parked.get(caller.stepId) ?? []),
    { result: work.catch(failed), cancel: () => dropped.abort() }
  ])
  return {
    step_id: step.id,
    member_id: target.id,
    role: target.role,
    ok: true,
    output: null,
    error: null,
    cost_usd: 0,
    parked: true,
    message: delegationParkedMessage(target.role)
  }
}

export interface SubRunResult {
  run_id: number
  status: WorkflowRunStatus
  output: string | null
  error: string | null
  cost_usd: number
}

/** run_workflow com o token do passo: sub-run de um workflow do membro, esperada até o fim. */
export async function runMemberWorkflow(
  caller: StepIdentity,
  workflowId: number,
  input: string | null,
  opts: ChildCallOptions
): Promise<SubRunResult> {
  const { entry, tree } = liveTree(caller)
  const { ctx } = entry
  const db = workflowDb()
  const me = ctx.members.find((m) => m.id === caller.memberId) ?? null
  const refusal = subRunRefusal(me?.workflow_ids ?? null, workflowId, ctx.team ?? NO_DELEGATION, {
    depth: caller.depth,
    delegations: wq.countDelegations(db, ctx.run.id),
    remainingUsd: remainingUsd(tree),
    waitingFor: tree.waitingFor.get(caller.stepId)
  })
  if (refusal) throw new Error(refusal)
  const sub = wq.createRun(db, {
    workflow_id: workflowId,
    origin: 'membro',
    team_id: wq.linkedTeam(db, workflowId, ctx.team?.id ?? null),
    task_id: ctx.run.task_id,
    parent_step_id: caller.stepId,
    input
  })
  emit({ run_id: sub.id, status: 'fila' })

  // null enquanto a sub-execução não espera resposta; depois, se o passo retoma por --resume.
  let parked: boolean | null = null
  const cancel = (): void => {
    if (!stopping) cancelRun(sub.id)
  }
  const ended = new Promise<void>((resolve) => subCalls.set(sub.id, resolve))
  const stopTree = onAbort(tree.signal, () => {
    cancel()
    subCalls.get(sub.id)?.()
  })
  const stopCall = onAbort(opts.signal, () => {
    if (parked !== true) cancel()
  })
  const done = waitForChild(tree, caller.stepId, opts, `${sub.workflow_name} está rodando.`)
  try {
    await execute(sub.id, { baseDepth: caller.depth + 1, budgetUsd: remainingUsd(tree) })
    if (wq.getRun(db, sub.id)?.status === 'aguardando') {
      parked = holdStepWaiting(ctx, tree, caller.stepId, `run:${sub.id}`)
      await ended
    }
    if (stopping) throw new Error('O app está fechando.')
    const end = wq.getRun(db, sub.id) ?? sub
    const result = {
      run_id: end.id,
      status: end.status,
      output: end.output,
      error: end.error,
      cost_usd: end.cost_usd
    }
    if (parked !== null && !tree.signal.aborted) {
      const callOpen = live.get(ctx.run.id) === entry && entry.tree === tree && !opts.signal.aborted
      // O processo acabou ou a chamada caiu: o resultado (e o custo) vão pela retomada da run pai.
      if (parked && !callOpen) {
        deliverToParent(sub.id)
        return result
      }
      releaseStepWaiting(ctx, tree, caller.stepId, `run:${sub.id}`, parked)
    }
    addChildCost(ctx, tree, end.cost_usd)
    return result
  } finally {
    subCalls.delete(sub.id)
    stopTree()
    stopCall()
    done()
  }
}

/** Sub-execução encerrada: acorda o run_workflow que a espera ou entrega ao passo pai. */
function subRunEnded(run: WorkflowRun): void {
  const call = subCalls.get(run.id)
  if (call) return call()
  deliverToParent(run.id)
}

/**
 * Sem a chamada run_workflow aberta (o processo do passo pai acabou esperando): a run pai que ficou
 * em aguardando nesse passo é retomada por --resume com o resultado. Se ela ainda não gravou o
 * aguardando, a entrega fica para quando gravar.
 */
function deliverToParent(subId: number): void {
  const db = workflowDb()
  const sub = wq.getRun(db, subId)
  const stepId = sub?.parent_step_id
  const parentId = stepId == null ? undefined : wq.getRunStep(db, stepId)?.run_id
  if (!sub || stepId == null || parentId === undefined) return
  if (live.has(parentId)) {
    pendingDelivery.set(stepId, subId)
    return
  }
  const state = waitingState(parentId)
  if (state?.waiting?.kind !== 'passo' || state.waiting.step_id !== stepId) return
  continueRun(
    parentId,
    { ...state, costUsd: state.costUsd + sub.cost_usd },
    { answer: sub.status, prompt: subRunReplyPrompt(sub) }
  )
}

function deliverPending(stepId: number): void {
  const replies = queuedReplies.get(stepId)
  const next = replies?.shift()
  if (!replies?.length) queuedReplies.delete(stepId)
  if (next) return resumeWaiting(next.item, next.reply)
  const subId = pendingDelivery.get(stepId)
  if (subId === undefined) return
  pendingDelivery.delete(stepId)
  deliverToParent(subId)
}

function recordCondition(runId: number, rec: EngineConditionRecord): void {
  const db = workflowDb()
  const step = wq.createRunStep(db, {
    run_id: runId,
    node_id: rec.node.id,
    node_type: 'condicao',
    iteration: rec.iteration
  })
  wq.updateRunStep(
    db,
    step.id,
    rec.branch
      ? { status: 'ok', output: rec.branch }
      : { status: 'falhou', error: 'A Condição não tem uma regra válida.' }
  )
  emit({ run_id: runId, status: 'rodando', step_id: step.id })
}

function engineOptions(ctx: RunContext, entry: LiveRun): StepOptions {
  const { run, workflow, team } = ctx
  const task =
    run.task_id != null
      ? (workflowDb()
          .prepare('SELECT name, notes_text FROM tasks WHERE id = ?')
          .get(run.task_id) as { name: string; notes_text: string } | undefined)
      : undefined
  return {
    runStep: (req) => runStep(ctx, entry, req),
    recordCondition: (rec) => recordCondition(run.id, rec),
    sessionMode: workflow.session_mode,
    memberSessionMode: workflow.member_session_mode,
    stepTimeoutSeconds: workflow.step_timeout_seconds,
    budgetUsd: ctx.budgetUsd,
    variables: {
      entrada: run.input ?? '',
      'task.nome': task?.name ?? '',
      'task.notas': task?.notes_text ?? '',
      'time.nome': team?.name ?? ''
    },
    memberRoles: Object.fromEntries(ctx.members.map((m) => [m.id, m.role]))
  }
}

function intakeEffects(): IntakeEffects {
  return {
    task: getTask,
    setStatus: changeTaskStatus,
    addHistory: (taskId, summary) =>
      addTaskHistory({ task_id: taskId, kind: 'operation', summary }, 'app'),
    notify: stopping
      ? undefined
      : (title, body, taskId) => tellFeed({ origin: 'time', title, body, task_id: taskId })
  }
}

function intakeChanged(runId: number): void {
  try {
    const cancelled = followIntake(workflowDb(), runId, intakeEffects())
    if (cancelled === null) return
    for (const id of cancelled) emit({ run_id: id, status: 'cancelada' })
    broadcastRefresh()
  } catch (err) {
    console.error('[workflows] falha ao seguir o recebimento do time:', err)
  }
}

function afterChange(
  runId: number,
  status: WorkflowRunStatus,
  detail: string | null,
  notice?: PublishFeedInput
): void {
  const ended = status === 'ok' || status === 'falhou' || status === 'cancelada'
  if (ended) settleQuestions(runId, status)
  emit({ run_id: runId, status })
  const run = wq.getRun(workflowDb(), runId)
  if (ended) cancelSubRuns(runId)
  const finished = status === 'ok' && run?.parent_step_id == null && run?.intake_id == null
  if (notice) tellFeed(notice)
  else if (status === 'falhou' || status === 'pausada' || finished) {
    const name = run?.workflow_name ?? 'Workflow'
    tellFeed({
      origin: 'workflow',
      tone: status === 'falhou' ? 'erro' : status === 'pausada' ? 'aviso' : null,
      title: `${name} ${status === 'falhou' ? 'falhou' : status === 'pausada' ? 'pausou' : 'terminou'}`,
      body: detail ?? `Execução #${runId} concluída.`,
      workflow_id: run?.workflow_id ?? null,
      run_id: runId,
      task_id: run?.task_id ?? null,
      team_id: run?.team_id ?? null,
      route: runRoute(runId)
    })
  }
  intakeChanged(runId)
  if (ended) deliveryRuns([runId])
  if (run?.parent_step_id != null && ended) subRunEnded(run)
  pump()
}

/** Run encerrada: as sub-execuções ainda ativas dela (a que espera resposta inclusive) são canceladas. */
function cancelSubRuns(runId: number): void {
  try {
    for (const sub of wq.listRuns(workflowDb(), {
      parent_run_id: runId,
      status: wq.ACTIVE_RUN_STATUSES
    })) {
      cancelRun(sub.id)
    }
  } catch (err) {
    console.error('[workflows] falha ao cancelar as sub-execuções:', err)
  }
}

function close(runId: number, status: 'falhou' | 'cancelada', error: string | null): void {
  live.delete(runId)
  wq.updateRun(workflowDb(), runId, { status, error })
  afterChange(runId, status, error)
}

function advanceFailed(entry: LiveRun, err: unknown): void {
  console.error('[workflows] falha ao encerrar a run:', err)
  const runId = entry.ctx.run.id
  if (live.get(runId) === entry) live.delete(runId)
  if (stopping) return
  tellFeed(closeFailedNotice(entry.ctx, message(err)))
  pump()
}

async function advance(
  runId: number,
  entry: LiveRun,
  opts: StepOptions,
  work: (opts: EngineOptions) => Promise<EngineState>
): Promise<void> {
  let state: EngineState
  try {
    state = await work({ ...opts, signal: entry.controller.signal })
  } catch (err) {
    if (!stopping) close(runId, 'falhou', message(err))
    return
  }
  if (stopping) return
  if (state.status === 'cancelada' && entry.cancelReason) {
    state = { ...state, error: entry.cancelReason }
  }
  if (state.status === 'pausada' && entry.ctx.sub) {
    state = {
      ...state,
      status: 'cancelada',
      error: `A sub-execução parou: ${state.pauseReason ?? 'laço no limite'}`
    }
  }
  if (state.status === 'aguardando' && entry.ctx.sub && state.waiting?.kind !== 'pergunta') {
    close(runId, 'cancelada', SUB_STEP_WAITING)
    return
  }
  if (state.status === 'aguardando') {
    try {
      state = recordWaiting(entry.ctx, state)
    } catch (err) {
      close(runId, 'falhou', message(err))
      return
    }
  }
  wq.updateRun(workflowDb(), runId, {
    status: state.status,
    output: state.output,
    error: state.error,
    cost_usd: state.costUsd,
    pause_reason: state.pauseReason
  })
  const { ctx } = entry
  if (state.status === 'aguardando') {
    const saved: SavedState = ctx.sub
      ? { ...state, sub: { baseDepth: ctx.baseDepth, budgetUsd: ctx.budgetUsd } }
      : state
    wq.saveEngineState(workflowDb(), runId, JSON.stringify(saved))
  }
  const stopped = state.status === 'falhou' ? state.stopped : null
  if (stopped) wq.saveEngineState(workflowDb(), runId, JSON.stringify(stopped))
  if (state.status === 'pausada') entry.paused = { state, opts }
  else live.delete(runId)
  afterChange(
    runId,
    state.status,
    state.status === 'pausada' ? state.pauseReason : state.error,
    stopped ? stoppedNotice(ctx, stopped) : undefined
  )
  const waitingStep = state.status === 'aguardando' ? state.waiting?.step_id : null
  if (waitingStep != null) deliverPending(waitingStep)
  if (state.status === 'aguardando' && state.waiting?.kind === 'pergunta') autoAnswerOpen(runId)
}

function stoppedNotice(ctx: RunContext, state: EngineState): PublishFeedInput | undefined {
  const step = wq.getRunStep(workflowDb(), state.waiting?.step_id ?? 0)
  if (!step?.max_turns) return undefined
  const node = state.graph.nodes.find((n) => n.id === step.node_id)
  const role = ctx.members.find((m) => m.id === step.member_id)?.role
  return turnsStopNotice(
    ctx,
    { id: step.id, label: role ?? (node?.title?.trim() || null) },
    step.max_turns
  )
}

type AutoModeQuestion = Pick<
  FeedItem,
  'kind' | 'permission_tool' | 'permission_input' | 'permission_rule'
>

const autoReply = (runId: number, question: AutoModeQuestion): string | null =>
  autoModeAnswer(
    question.kind,
    question.kind === 'permissao' &&
      staysInProject(question, wq.getRun(workflowDb(), runId)?.working_dir)
  )

const answeredByAutoMode = (runId: number, question: AutoModeQuestion): boolean =>
  wq.runAutoMode(workflowDb(), runId) && autoReply(runId, question) !== null

/** Com o auto mode da árvore ligado, responde as perguntas abertas dela pelo mesmo caminho do Feed. */
function autoAnswerOpen(runId: number): void {
  const db = workflowDb()
  if (!wq.runAutoMode(db, runId)) return
  const open = listFeed({
    run_ids: wq.runTreeIds(db, runId),
    state: 'aguardando',
    limit: FEED_MAX_LIMIT
  })
  for (const item of open) {
    const answer = item.run_id === null ? null : autoReply(item.run_id, item)
    if (!answer) continue
    try {
      answerFeed(item.id, answer)
    } catch (err) {
      console.error('[workflows] auto mode não respondeu a pergunta:', err)
    }
  }
}

export function setAutoMode(runId: number, on: boolean): void {
  const db = workflowDb()
  const run = wq.getRun(db, runId)
  if (!run) throw new Error('Execução não encontrada.')
  wq.setRunAutoMode(db, runId, on)
  if (on) autoAnswerOpen(runId)
  emit({ run_id: runId, status: wq.getRun(db, runId)?.status ?? run.status })
}

/** Nó Pergunta: grava o passo em aguardando e publica a pergunta no Feed. */
function recordWaiting(ctx: RunContext, state: EngineState): EngineState {
  const w = state.waiting
  if (!w || w.kind !== 'pergunta') return state
  const db = workflowDb()
  const node = state.graph.nodes.find((n) => n.id === w.node_id)
  const step = wq.createRunStep(db, {
    run_id: ctx.run.id,
    node_id: w.node_id,
    node_type: 'pergunta',
    iteration: w.iteration,
    instruction: w.question
  })
  wq.updateRunStep(db, step.id, { status: 'aguardando' })
  const minutes = node?.deadline_minutes
  const kind = node?.ask === 'texto' ? 'texto' : 'confirmar'
  publishFeed(
    {
      origin: 'workflow',
      kind,
      ...questionFeedText(w.question ?? ''),
      expires_at: minutes ? sqlTime(new Date(Date.now() + minutes * 60_000)) : null,
      workflow_id: ctx.workflow.id,
      run_id: ctx.run.id,
      step_id: step.id,
      node_id: w.node_id,
      step_label: node?.title?.trim() || 'Pergunta',
      task_id: ctx.run.task_id ?? null,
      team_id: ctx.team?.id ?? null,
      route: runRoute(ctx.run.id)
    },
    {
      silent: answeredByAutoMode(ctx.run.id, {
        kind,
        permission_tool: null,
        permission_input: null,
        permission_rule: null
      })
    }
  )
  return { ...state, waiting: { ...w, step_id: step.id } }
}

function settleQuestions(runId: number, status: 'ok' | 'falhou' | 'cancelada'): void {
  try {
    wq.closeWaitingSteps(workflowDb(), runId, status === 'falhou' ? 'falhou' : 'cancelada')
    expireQuestions('run_id', runId, RUN_ENDED[status])
  } catch (err) {
    console.error('[workflows] falha ao expirar as perguntas da run:', err)
  }
}

function expireStepQuestion(stepId: number): void {
  try {
    expireQuestions('step_id', stepId, STEP_ENDED)
  } catch (err) {
    console.error('[workflows] falha ao expirar a pergunta do passo:', err)
  }
}

/** Estado guardado da run em aguardando sem processo vivo, ou null se ela não está assim. */
function waitingState(runId: number): SavedState | null {
  const db = workflowDb()
  if (live.has(runId) || wq.getRun(db, runId)?.status !== 'aguardando') return null
  const raw = wq.readEngineState(db, runId)
  const state = raw ? (JSON.parse(raw) as SavedState) : null
  if (!state?.waiting) {
    close(runId, 'falhou', 'O estado da execução que esperava resposta se perdeu.')
    return null
  }
  return state
}

/**
 * Run em aguardando sem processo vivo: a resposta (ou o prazo vencido) a faz seguir. Com o processo
 * vivo e a chamada que esperava a pergunta já caída, a resposta fica para o fim do processo.
 */
function resumeWaiting(item: FeedItem, reply: EngineReply): void {
  const db = workflowDb()
  const runId = item.run_id
  if (runId != null && live.has(runId)) return queueReply(item, reply)
  const state = runId == null ? null : waitingState(runId)
  if (runId == null || !state?.waiting || state.waiting.step_id !== item.step_id) return
  const stepId = state.waiting.step_id
  if (
    item.kind === 'permissao' &&
    stepId != null &&
    item.permission_rule &&
    item.answer !== null &&
    isPermissionGranted(item.answer)
  ) {
    resumeGrants.set(stepId, item.permission_rule)
  }
  const node = state.graph.nodes.find((n) => n.id === state.waiting?.node_id)
  if (state.waiting.kind === 'pergunta' && stepId != null && node) {
    const outcome = questionOutcome(node, reply)
    wq.updateRunStep(
      db,
      stepId,
      'error' in outcome
        ? { status: 'falhou', error: outcome.error }
        : { status: 'ok', output: outcome.output }
    )
    emit({ run_id: runId, status: 'rodando', step_id: stepId })
  }
  if (state.waiting.kind === 'passo' && stepId != null) {
    writeStepNote(runId, stepId, replyNote(item, { session: state.waiting.session_id }))
  }
  continueRun(runId, state, reply)
}

/** Guarda a resposta da pergunta cuja chamada caiu e solta a espera dela no passo vivo. */
function queueReply(item: FeedItem, reply: EngineReply): void {
  const entry = item.run_id == null ? undefined : live.get(item.run_id)
  const tree = entry?.tree
  const stepId = item.step_id
  if (openAsks.has(item.id)) {
    openAsks.set(item.id, true)
    return
  }
  if (!entry || !tree || entry.ctx.sub || stepId !== tree.root.stepId) return
  queuedReplies.set(stepId, [...(queuedReplies.get(stepId) ?? []), { item, reply }])
  releaseStepWaiting(entry.ctx, tree, stepId, `feed:${item.id}`, true)
}

function continueRun(runId: number, state: SavedState, reply: EngineReply): void {
  const db = workflowDb()
  let ctx: RunContext
  try {
    ctx = prepare(wq.getRun(db, runId) as WorkflowRun, state.sub)
  } catch (err) {
    close(runId, 'falhou', message(err))
    return
  }
  launchWaiting(ctx, state, reply)
}

function launchWaiting(ctx: RunContext, state: SavedState, reply: EngineReply): void {
  const runId = ctx.run.id
  const entry: LiveRun = {
    controller: new AbortController(),
    procs: new Set(),
    paused: null,
    ctx,
    tree: null
  }
  live.set(runId, entry)
  wq.updateRun(workflowDb(), runId, { status: 'rodando' })
  emit({ run_id: runId, status: 'rodando' })
  intakeChanged(runId)
  advance(runId, entry, engineOptions(ctx, entry), (o) => answerRun(state, reply, o)).catch((err) =>
    advanceFailed(entry, err)
  )
}

/**
 * Confere se a execução falhou num passo que parou no limite de turnos e pode voltar agora. Devolve
 * quem a relança: nada muda no banco antes, para a recusa não gastar a retomada.
 */
export function prepareRetry(runId: number): () => void {
  const db = workflowDb()
  const run = wq.getRun(db, runId)
  if (!run) throw new Error('Execução não encontrada.')
  const raw = run.status === 'falhou' ? wq.readEngineState(db, runId) : null
  const state = raw ? (JSON.parse(raw) as EngineState) : null
  const step = wq.getRunStep(db, state?.waiting?.step_id ?? 0)
  if (!state?.waiting?.session_id || step?.stop_reason !== 'turns') {
    throw new Error('Só dá para retomar a execução que falhou no limite de turnos de um passo.')
  }
  const refusal = retryRefusal(wq.listRuns(db, { status: wq.ACTIVE_RUN_STATUSES }), run)
  if (refusal) throw new Error(refusal)
  const ctx = prepare(run)
  if (ctx.budgetUsd !== null && state.costUsd >= ctx.budgetUsd) {
    throw new Error('O teto de gasto da execução acabou: não dá para retomar o passo.')
  }
  return () => {
    wq.reopenStoppedRun(db, runId, step.id)
    for (const id of restoreChain(db, runId)) emit({ run_id: id, status: 'fila' })
    if (step.max_turns) writeStepNote(runId, step.id, resumedNote(step.max_turns))
    launchWaiting(ctx, state, { answer: '', prompt: turnsResumePrompt() })
  }
}

// Sem a regra, o passo relançado por --resume pediria de novo a ferramenta que o usuário permitiu.
const resumeGrants = new Map<number, string>()

function refreshWorkflowList(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('workflows:refresh')
  }
}

function allowInWorkflow(item: FeedItem, rules: string[]): void {
  const { workflow_id, permission_rule, run_id } = item
  if (workflow_id == null || run_id == null || !permission_rule) return
  const db = workflowDb()
  const workflow = wq.getWorkflow(db, workflow_id)
  const at = item.answered_at ?? new Date().toISOString().slice(0, 19).replace('T', ' ')
  if (!workflow) return
  const origin = { run_id, feed_item_id: item.id, at }
  const tools = (rules.length ? rules : [permission_rule]).reduce(
    (list, rule) => withTool(list, rule, origin) ?? list,
    workflow.allowed_tools
  )
  if (tools === workflow.allowed_tools) return
  wq.updateWorkflow(db, workflow_id, { allowed_tools: tools })
  const ctx = item.run_id == null ? undefined : live.get(item.run_id)?.ctx
  if (ctx?.workflow.id === workflow_id) ctx.workflow.allowed_tools = tools
  refreshWorkflowList()
}

function questionAnswered(item: FeedItem, rules: string[]): void {
  if (item.run_id == null || item.answer === null) return
  const permission = item.kind === 'permissao'
  if (permission && item.answer === 'sempre') {
    try {
      allowInWorkflow(item, rules)
    } catch (err) {
      console.error('[workflows] falha ao gravar a regra no workflow:', err)
    }
  }
  resumeWaiting(item, replyOf(item))
}

/** Varredura de minuto: perguntas com prazo vencido expiram e as runs delas seguem (ou falham). */
export function sweepQuestionDeadlines(): void {
  if (!released) return
  for (const item of expireDueQuestions(QUESTION_EXPIRED)) {
    if (item.run_id != null) resumeWaiting(item, replyOf(item))
  }
}

export interface StepQuestion {
  kind: Exclude<FeedKind, 'informativo'>
  title: string
  body?: string | null
  expires_at?: string | null
  permission_tool?: string | null
  permission_input?: string | null
  permission_rule?: string | null
}

/**
 * Pergunta de um passo vivo (tool do MCP com o token do passo): publica no Feed, põe o passo (e,
 * no passo do grafo de uma run raiz, a run) em aguardando, para o relógio do passo e espera.
 * Devolve o item respondido ou expirado, ou null se o processo parou antes (o cliente desistiu ou
 * a run foi cancelada). Se o processo acabar com a pergunta aberta, a run fica em aguardando com o
 * estado no banco e a resposta posterior relança o passo com --resume.
 */
function stepLabel(ctx: RunContext, caller: StepIdentity): string | null {
  const member = ctx.members.find((m) => m.id === caller.memberId)
  const nodeId = wq.getRunStep(workflowDb(), caller.stepId)?.node_id
  const node = ctx.run.graph_snapshot.nodes.find((n) => n.id === nodeId)
  return member?.role ?? (node?.title?.trim() || null)
}

// O processo vivo só conhece as regras do lançamento: a gravada depois dele vale por aqui.
function allowedSinceLaunch(ctx: RunContext, tool: string, input: ToolInput): boolean {
  if (effectiveRunSettings(ctx.workflow, ctx.team).fullAccess) return false
  const now = wq.getWorkflow(workflowDb(), ctx.workflow.id)
  const rules = toolRules(now?.allowed_tools ?? [])
  return tool === 'Bash'
    ? commandAllowed(String(input.command ?? ''), rules)
    : rules.includes(tool) || rules.includes(permissionRule(tool, input))
}

export async function askPermission(
  caller: StepIdentity,
  tool: string,
  input: ToolInput,
  opts: ChildCallOptions
): Promise<PermissionDecision> {
  const { entry } = liveTree(caller)
  const destructive = tool === 'Bash' ? dangerousCommand(String(input.command ?? '')) : null
  if (!destructive && allowedSinceLaunch(entry.ctx, tool, input)) {
    return { behavior: 'allow', updatedInput: input }
  }
  const item = await askFromStep(
    caller,
    {
      kind: 'permissao',
      title: `${stepLabel(entry.ctx, caller) ?? 'O passo'} quer usar ${tool}`,
      body: destructive
        ? `O comando tem ${destructive}, que apaga ou reescreve dados: no workflow ${entry.ctx.workflow.name} ele só roda com a sua permissão, pedida a cada vez.`
        : effectiveRunSettings(entry.ctx.workflow, entry.ctx.team).fullAccess
          ? `O passo pediu uma ação que o Claude Code não libera nem com a permissão total do workflow ${entry.ctx.workflow.name}.`
          : `O passo pediu uma ferramenta fora da lista do workflow ${entry.ctx.workflow.name}, que roda com permissão restrita.`,
      permission_tool: tool,
      permission_input: permissionInputText(input),
      permission_rule: destructive ? null : permissionRule(tool, input)
    },
    opts
  )
  return permissionDecision(item, input)
}

export async function askUser(
  caller: StepIdentity,
  question: { kind: 'confirmar' | 'texto'; question: string; details?: string },
  opts: ChildCallOptions
): Promise<AskUserReply> {
  const { entry } = liveTree(caller)
  const refusal = askUserRefusal(entry.ctx.members.find((m) => m.id === caller.memberId))
  if (refusal) throw new Error(refusal)
  const item = await askFromStep(
    caller,
    { kind: question.kind, title: question.question, body: question.details },
    opts
  )
  return askUserReply(item)
}

export async function askFromStep(
  caller: StepIdentity,
  question: StepQuestion,
  opts: ChildCallOptions
): Promise<FeedItem | null> {
  const { entry, tree } = liveTree(caller)
  const { ctx } = entry
  const db = workflowDb()
  const step = wq.getRunStep(db, caller.stepId)
  const member = ctx.members.find((m) => m.id === caller.memberId)
  const label = stepLabel(ctx, caller)
  const silent = answeredByAutoMode(ctx.run.id, {
    kind: question.kind,
    permission_tool: question.permission_tool ?? null,
    permission_input: question.permission_input ?? null,
    permission_rule: question.permission_rule ?? null
  })
  const item = publishFeed(
    {
      origin: member ? 'time' : 'workflow',
      ...question,
      workflow_id: ctx.workflow.id,
      run_id: ctx.run.id,
      step_id: caller.stepId,
      node_id: step?.node_id ?? null,
      step_label: label,
      task_id: ctx.run.task_id ?? null,
      team_id: ctx.team?.id ?? null,
      member_id: caller.memberId,
      route: runRoute(ctx.run.id)
    },
    { silent }
  )
  if (!item) throw new Error('A pergunta não chegou ao Feed.')
  writeStepNote(
    ctx.run.id,
    caller.stepId,
    askedNote(question, label, new Date(), ctx.workflow.step_timeout_seconds)
  )
  const resumable = holdStepWaiting(ctx, tree, caller.stepId, `feed:${item.id}`)
  const done = waitForChild(tree, caller.stepId, opts, 'Aguardando a resposta no Feed.')
  openAsks.set(item.id, false)
  autoAnswerOpen(ctx.run.id)
  try {
    const stillLive = (): boolean => live.get(ctx.run.id) === entry && entry.tree === tree
    const answered = await waitForAnswer(
      () => (stillLive() ? getFeedItem(item.id) : null),
      Number.POSITIVE_INFINITY,
      { signal: AbortSignal.any([tree.signal, opts.signal]), onProgress: () => {} }
    )
    const missed = openAsks.get(item.id)
    openAsks.delete(item.id)
    if (!answered || answered.ask_state === 'aguardando' || !stillLive() || opts.signal.aborted) {
      const now = missed ? getFeedItem(item.id) : null
      if (now && now.ask_state !== 'aguardando') resumeWaiting(now, replyOf(now))
      return null
    }
    writeStepNote(ctx.run.id, caller.stepId, replyNote(answered))
    releaseStepWaiting(ctx, tree, caller.stepId, `feed:${item.id}`, resumable)
    return answered
  } finally {
    openAsks.delete(item.id)
    done()
  }
}

/**
 * Passo vivo que passa a esperar (pergunta no Feed ou sub-execução aguardando): o passo vai para
 * aguardando e, se for o passo do grafo de uma run de topo, a run também, com o estado do motor
 * para retomar por --resume caso o processo acabe antes. Devolve se o passo retoma assim.
 */
function holdStepWaiting(ctx: RunContext, tree: StepTree, stepId: number, key: string): boolean {
  const db = workflowDb()
  const resumable = !ctx.sub && stepId === tree.root.stepId
  if (!holdWait(tree.waits, stepId, key)) return resumable
  wq.updateRunStep(db, stepId, { status: 'aguardando' })
  if (resumable) {
    const session = wq.getRunStep(db, stepId)?.claude_session_id ?? null
    wq.updateRun(db, ctx.run.id, { status: 'aguardando' })
    wq.saveEngineState(
      db,
      ctx.run.id,
      JSON.stringify({
        ...tree.root.state,
        status: 'aguardando',
        waiting: {
          kind: 'passo',
          node_id: tree.root.nodeId,
          iteration: tree.root.iteration,
          step_id: stepId,
          question: null,
          session_id: session
        }
      } satisfies EngineState)
    )
    afterChange(ctx.run.id, 'aguardando', null)
  }
  emit({ run_id: ctx.run.id, status: resumable ? 'aguardando' : 'rodando', step_id: stepId })
  return resumable
}

function releaseStepWaiting(
  ctx: RunContext,
  tree: StepTree,
  stepId: number,
  key: string,
  resumable: boolean
): void {
  if (!releaseWait(tree.waits, stepId, key)) {
    emit({ run_id: ctx.run.id, status: resumable ? 'aguardando' : 'rodando', step_id: stepId })
    return
  }
  const db = workflowDb()
  // O processo pode ter acabado antes e o passo já ter o status final.
  if (wq.getRunStep(db, stepId)?.status !== 'aguardando') return
  wq.updateRunStep(db, stepId, { status: 'rodando' })
  if (resumable && wq.getRun(db, ctx.run.id)?.status === 'aguardando') {
    wq.updateRun(db, ctx.run.id, { status: 'rodando' })
    intakeChanged(ctx.run.id)
  }
  emit({ run_id: ctx.run.id, status: 'rodando', step_id: stepId })
}

async function execute(runId: number, sub?: SubRunOptions): Promise<void> {
  const run = wq.getRun(workflowDb(), runId)
  if (run?.status !== 'fila') return
  if (run.intake_mode === 'cadeia' && run.intake_id != null) {
    const previous = chainPrevious(wq.listRuns(workflowDb(), { intake_id: run.intake_id }), run)
    if (previous && previous.status !== 'ok') {
      close(runId, 'cancelada', CHAIN_BROKEN)
      return
    }
    run.input = previous?.output ?? null
    wq.updateRun(workflowDb(), runId, { input: run.input })
  }
  let ctx: RunContext
  try {
    ctx = prepare(run, sub)
  } catch (err) {
    close(runId, 'falhou', message(err))
    return
  }
  const entry: LiveRun = {
    controller: new AbortController(),
    procs: new Set(),
    paused: null,
    ctx,
    tree: null
  }
  live.set(runId, entry)
  wq.saveRunSettings(workflowDb(), runId, {
    workflow: ctx.workflow,
    team: ctx.team,
    members: ctx.members,
    task_mode: ctx.taskMode,
    delivery_context: ctx.projectContext
  })
  wq.updateRun(workflowDb(), runId, { status: 'rodando', working_dir: ctx.cwd })
  emit({ run_id: runId, status: 'rodando' })
  intakeChanged(runId)
  if (ctx.taskMode?.parallel && run.task_id != null) {
    try {
      ctx.cwd = await runTaskWorktree(run.task_id, ctx.cwd)
    } catch (err) {
      if (stopping) return
      if (entry.controller.signal.aborted) close(runId, 'cancelada', entry.cancelReason ?? null)
      else close(runId, 'falhou', message(err))
      return
    }
    if (stopping) return
    wq.updateRun(workflowDb(), runId, { working_dir: ctx.cwd })
  }
  await advance(runId, entry, engineOptions(ctx, entry), (opts) =>
    driveRun(startRun(run.graph_snapshot), opts)
  ).catch((err) => advanceFailed(entry, err))
}

function pump(): void {
  if (stopping || !released) return
  if (claudeBinary()) return startQueued()
  void resolveClaudeBinary().then(startQueued)
}

function startQueued(): void {
  if (stopping) return
  const runs = wq.listRuns(workflowDb(), { status: wq.ACTIVE_RUN_STATUSES })
  for (const id of runsToStart(runs)) void execute(id)
}

/** Token, --mcp-config, agentes e plugin de passos que não acabaram pelo caminho normal. */
function removeStepFiles(): void {
  try {
    const names = existsSync(runsDir()) ? readdirSync(runsDir()) : []
    for (const name of names.filter((n) => /^\d+$/.test(n))) {
      const dir = join(runsDir(), name)
      for (const file of stepLeftovers(readdirSync(dir))) {
        rmSync(join(dir, file), { recursive: true, force: true })
      }
    }
  } catch (err) {
    console.error('[workflows] falha ao limpar os arquivos dos passos:', err)
  }
}

function prune(): void {
  try {
    const db = workflowDb()
    const { run_ids } = wq.prunableRuns(db, runsDir())
    for (const id of run_ids) rmSync(join(runsDir(), String(id)), { recursive: true, force: true })
    wq.deleteRuns(db, run_ids)
    const names = existsSync(runsDir()) ? readdirSync(runsDir()) : []
    for (const name of wq.orphanRunDirs(db, names)) {
      rmSync(join(runsDir(), name), { recursive: true, force: true })
    }
  } catch (err) {
    console.error('[workflows] falha na poda das runs:', err)
  }
}

export function enqueueRun(input: CreateWorkflowRunInput): WorkflowRun {
  const run = wq.createRun(workflowDb(), input)
  emit({ run_id: run.id, status: 'fila' })
  pump()
  return wq.getRun(workflowDb(), run.id) ?? run
}

/** Fila cancelada pelo serviço: o recebimento reage como ao fim de uma run. */
export function queueCancelled(runIds: number[]): void {
  try {
    followQueueCancel(workflowDb(), runIds, intakeEffects())
  } catch (err) {
    console.error('[workflows] falha ao seguir o recebimento do time:', err)
  }
}

/** Runs que o serviço pôs na fila ou cancelou direto no banco. */
export function queueChanged(runIds: number[]): void {
  for (const id of runIds) {
    const run = wq.getRun(workflowDb(), id)
    if (run) emit({ run_id: id, status: run.status })
  }
  deliveryRuns(runIds)
  pump()
}

export function cancelRun(runId: number, reason: string | null = null): void {
  const run = wq.getRun(workflowDb(), runId)
  if (!run) throw new Error('Execução não encontrada.')
  const entry = live.get(runId)
  if ((run.status === 'rodando' || run.status === 'aguardando') && entry && !entry.paused) {
    if (reason) entry.cancelReason = reason
    entry.controller.abort()
    return
  }
  if (wq.ACTIVE_RUN_STATUSES.includes(run.status)) close(runId, 'cancelada', reason)
}

export function resumeLoop(runId: number, action: ResumeAction): void {
  const entry = live.get(runId)
  if (!entry?.paused) throw new Error('A execução não está pausada.')
  const refusal = resumeRefusal(
    wq.listRuns(workflowDb(), { status: ['rodando', 'pausada'] }),
    runId,
    action
  )
  if (refusal) throw new Error(refusal)
  const { state, opts } = entry.paused
  entry.paused = null
  entry.controller = new AbortController()
  wq.updateRun(workflowDb(), runId, { status: 'rodando' })
  emit({ run_id: runId, status: 'rodando' })
  intakeChanged(runId)
  advance(runId, entry, opts, (o) => resumeRun(state, action, o)).catch((err) =>
    advanceFailed(entry, err)
  )
}

function readProcess(pid: number): string | null {
  try {
    const environ = readFileSync(`/proc/${pid}/environ`, 'utf8')
    return `${readFileSync(`/proc/${pid}/cmdline`, 'utf8')}\0${environ}`
  } catch {
    return null
  }
}

function killOrphanSteps(): void {
  const groups = orphanStepGroups(wq.liveStepProcesses(workflowDb()), runsDir(), readProcess)
  for (const pgid of groups) {
    try {
      process.kill(-pgid, 'SIGKILL')
    } catch (err) {
      console.warn(`[workflows] não consegui encerrar o passo órfão ${pgid}:`, err)
    }
  }
}

/** Depois do MCP subir: o resultado que o app fechado não entregou retoma a run pai por --resume. */
function deliverUndelivered(): void {
  try {
    for (const id of wq.undeliveredSubRuns(workflowDb())) deliverToParent(id)
  } catch (err) {
    console.error('[workflows] falha ao entregar as sub-execuções encerradas:', err)
  }
}

function closeInterrupted(status: 'falhou' | 'cancelada'): void {
  try {
    const closed = closeInterruptedRuns(workflowDb(), status, intakeEffects())
    for (const id of closed) expireQuestions('run_id', id, RUN_ENDED[status])
    deliveryRuns(closed)
    if (closed.length) broadcastRefresh()
  } catch (err) {
    console.error('[workflows] falha ao fechar as runs interrompidas:', err)
  }
}

/**
 * O estado do motor de uma run pausada vive só na memória: depois de reiniciar, ela falha. O de uma
 * run aguardando resposta fica no banco, e ela segue quando a resposta chegar.
 */
export function initWorkflowRunner(mcpSettled: Promise<void>): void {
  onFeedAnswered(questionAnswered)
  killOrphanSteps()
  removeStepFiles()
  rmSync(join(app.getPath('userData'), 'workflow-plugin'), { recursive: true, force: true })
  closeInterrupted('falhou')
  prune()
  pruneTimer = setInterval(prune, PRUNE_INTERVAL_MS)
  void mcpSettled.then(() => {
    released = true
    deliverUndelivered()
    try {
      sweepQuestionDeadlines()
    } catch (err) {
      console.error('[workflows] falha ao expirar as perguntas na abertura:', err)
    }
    pump()
  })
}

/**
 * Na saída e antes de restaurar backup: a fila fica para a próxima abertura. Resolve quando os
 * processos mortos fecharam (o fim deles ainda grava no banco), com teto de SHUTDOWN_WAIT_MS.
 */
export function shutdownWorkflowRunner(): Promise<void> {
  stopping = true
  if (pruneTimer) clearInterval(pruneTimer)
  const closed: Promise<void>[] = []
  for (const entry of live.values()) {
    entry.controller.abort()
    for (const child of entry.procs) {
      closed.push(new Promise((done) => child.once('close', () => done())))
      killGroup(child, 'SIGKILL')
    }
  }
  live.clear()
  removeStepFiles()
  closeInterrupted('cancelada')
  return new Promise((done) => {
    const timer = setTimeout(done, SHUTDOWN_WAIT_MS)
    void Promise.all(closed).then(() =>
      setImmediate(() => {
        clearTimeout(timer)
        done()
      })
    )
  })
}
