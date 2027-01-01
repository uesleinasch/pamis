import type {
  Agent,
  MemberSupportAgent,
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowRunStatus,
  WorkflowRunStep,
  WorkflowRunStepNode,
  WorkflowRun,
  WorkflowRunSummary,
  TeamMember
} from '@shared/types'
import { parseClaudeEvent, type ClaudeStreamEvent, type StepNoteKind } from '@shared/claudeStream'
import { parseSqlTime } from '@shared/healthLimits'
import { RUN_RETENTION_DAYS, findLoopExit, hasBranches } from '@shared/workflowGraph'
import { formatUsd } from './workflowCentral'
import type { RunChipState } from './runStateMeta'
import { NODE_LABELS, nodeTitle } from './workflowEditor'

export interface NodeRun {
  state: RunChipState
  iteration: number
  seconds: number | null
  costUsd: number
  model?: string | null
  session?: { id: string; mode: WorkflowRunStepNode['session_mode'] }
  delegatedTo?: number[]
  refused?: number
  exitCode?: number | null
}

const DAY_MS = 24 * 60 * 60 * 1000

export function miniRunColor(selected: boolean, state: RunChipState | undefined): string {
  if (selected) return 'var(--ant-color-primary)'
  return state && state !== 'nao_chegou'
    ? 'var(--ant-color-text-secondary)'
    : 'var(--ant-color-border)'
}

export interface MiniRunShape {
  fill: string
  stroke: string
  strokeWidth: number
  dashed: boolean
  ring: boolean
}

export function miniRunShape(selected: boolean, state: RunChipState | undefined): MiniRunShape {
  const reached = !!state && state !== 'nao_chegou'
  if (reached)
    return {
      fill: selected ? 'var(--ant-color-primary)' : 'var(--ant-color-text-secondary)',
      stroke: 'none',
      strokeWidth: 0,
      dashed: false,
      ring: selected
    }
  return {
    fill: 'none',
    stroke: selected ? 'var(--ant-color-primary)' : 'var(--ant-color-border)',
    strokeWidth: selected ? 1.5 : 1,
    dashed: true,
    ring: selected
  }
}

export const ACTIVE_RUN: WorkflowRunStatus[] = ['fila', 'rodando', 'pausada', 'aguardando']

export function elapsedSeconds(from: string | null, to: string | null, now: Date): number | null {
  if (!from) return null
  const end = to ? parseSqlTime(to) : now
  return Math.max(0, Math.round((end.getTime() - parseSqlTime(from).getTime()) / 1000))
}

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

export const resumeCommand = (sessionId: string, dir: string | null | undefined): string =>
  `${dir ? `cd ${shellQuote(dir)}` : 'cd'} && claude --resume ${sessionId}`

export const runResumeDir = (
  run: Pick<WorkflowRunSummary, 'working_dir'>,
  workflowDir: string | null | undefined,
  teamDir: string | null | undefined
): string | null => run.working_dir || workflowDir || teamDir || null

export function failureCommand(
  errors: readonly (string | null | undefined)[],
  sessionId: string | null | undefined,
  dir: string | null | undefined
): string | null {
  if (errors.some((error) => /\/login/.test(error ?? ''))) return 'claude /login'
  return sessionId ? resumeCommand(sessionId, dir) : null
}

export function formatSeconds(total: number | null): string {
  if (total === null) return '—'
  if (total < 60) return `${total}s`
  const m = Math.floor(total / 60)
  if (m < 60) return `${m}m${String(total % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

export function runMembers(
  run: Pick<WorkflowRun, 'team_id' | 'team_snapshot'>,
  live: TeamMember[]
): TeamMember[] {
  return run.team_snapshot?.members ?? live.filter((m) => m.team_id === run.team_id)
}

export function stepTitle(
  step: WorkflowRunStepNode,
  graph: WorkflowGraph,
  members: TeamMember[]
): string {
  if (step.node_type === 'delegacao')
    return members.find((m) => m.id === step.member_id)?.role ?? 'Membro não encontrado'
  const node = graph.nodes.find((n) => n.id === step.node_id)
  return node ? nodeTitle(node) : NODE_LABELS[step.node_type]
}
export function flattenSteps(steps: WorkflowRunStepNode[]): WorkflowRunStepNode[] {
  return steps.flatMap((s) => [s, ...flattenSteps(s.children)])
}

const treeCost = (s: WorkflowRunStepNode): number =>
  s.cost_usd + s.children.reduce((sum, c) => sum + treeCost(c), 0)

export function conditionBranch(output: string | null): 'sim' | 'nao' | null {
  const word = (output ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .match(/^\W*(sim|nao)\b/)
  return word ? (word[1] as 'sim' | 'nao') : null
}

/** Sim/Não de um passo de Condição ou de Pergunta de confirmar; null nos outros. */
export function stepBranch(
  step: Pick<WorkflowRunStepNode, 'node_type' | 'node_id' | 'output'> | undefined,
  graph: WorkflowGraph
): 'sim' | 'nao' | null {
  if (step?.node_type === 'condicao') return conditionBranch(step.output)
  const node = graph.nodes.find((n) => n.id === step?.node_id)
  return step?.node_type === 'pergunta' && node && hasBranches(node)
    ? conditionBranch(step.output)
    : null
}

export const clockOf = (sql: string): string =>
  parseSqlTime(sql).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

interface RunLike {
  status: WorkflowRunStatus
  steps: WorkflowRunStepNode[]
  started_at: string | null
}

function endNodes(graph: WorkflowGraph, run: RunLike): string[] {
  if (run.status !== 'ok' && run.status !== 'falhou') return []
  const last = run.steps.at(-1)
  const from = last?.node_id ?? graph.nodes.find((n) => n.type === 'inicio')?.id
  const branch = stepBranch(last, graph)
  return graph.edges
    .filter((e) => e.source === from && (!branch || !e.output || e.output === branch))
    .map((e) => graph.nodes.find((n) => n.id === e.target))
    .filter((n): n is WorkflowNode => n?.type === 'fim' && (n.result ?? 'ok') === run.status)
    .map((n) => n.id)
}

export function nodeRuns(graph: WorkflowGraph, run: RunLike, now: Date): Map<string, NodeRun> {
  const out = new Map<string, NodeRun>()
  const paused = pausedLoop(graph, run)
  for (const node of graph.nodes) {
    const steps = run.steps.filter((s) => s.node_id === node.id)
    const last = steps.at(-1)
    if (last) {
      const delegated = steps.flatMap((s) => flattenSteps(s.children))
      out.set(node.id, {
        state: paused?.from.id === node.id ? 'pausada' : last.status,
        model: last.model,
        exitCode: last.exit_code,
        session: last.claude_session_id
          ? { id: last.claude_session_id, mode: last.session_mode }
          : undefined,
        delegatedTo: [
          ...new Set(
            delegated
              .filter((s) => s.status !== 'recusada' && s.member_id !== null)
              .map((s) => s.member_id as number)
          )
        ],
        refused: delegated.filter((s) => s.status === 'recusada').length,
        iteration: last.iteration,
        seconds: steps.reduce(
          (sum, s) => sum + (elapsedSeconds(s.started_at, s.ended_at, now) ?? 0),
          0
        ),
        costUsd: steps.reduce((sum, s) => sum + treeCost(s), 0)
      })
    } else if (node.type === 'inicio' && run.started_at) {
      out.set(node.id, { state: 'ok', iteration: 0, seconds: null, costUsd: 0 })
    } else {
      out.set(node.id, { state: 'nao_chegou', iteration: 0, seconds: null, costUsd: 0 })
    }
  }
  for (const id of endNodes(graph, run))
    out.set(id, { state: run.status, iteration: 0, seconds: null, costUsd: 0 })
  return out
}

export function loopLabels(
  graph: WorkflowGraph,
  steps: WorkflowRunStepNode[]
): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const edge of graph.edges) {
    if (edge.max_loops === undefined) continue
    const taken = Math.max(
      0,
      ...steps.filter((s) => s.node_id === edge.target).map((s) => s.iteration)
    )
    if (taken > 0) labels[edge.id] = `volta ${taken} de ${Math.max(edge.max_loops, taken)}`
  }
  return labels
}

export function takenEdges(
  graph: WorkflowGraph,
  runs: Map<string, NodeRun>,
  steps: WorkflowRunStepNode[]
): Record<string, boolean> {
  const reached = (id: string): boolean => {
    const state = runs.get(id)?.state
    return state !== undefined && state !== 'nao_chegou'
  }
  const taken: Record<string, boolean> = {}
  for (const edge of graph.edges) {
    const branchOk =
      !edge.output ||
      steps.some((s) => s.node_id === edge.source && conditionBranch(s.output) === edge.output)
    taken[edge.id] = reached(edge.source) && reached(edge.target) && branchOk
  }
  return taken
}

export interface PausedLoop {
  edge: WorkflowEdge
  from: WorkflowNode
  to: WorkflowNode
  exit: { branch: 'sim' | 'nao'; target: WorkflowNode | null } | null
}

export function pausedLoop(
  graph: WorkflowGraph,
  run: Pick<RunLike, 'status' | 'steps'>
): PausedLoop | null {
  if (run.status !== 'pausada') return null
  const last = run.steps.at(-1)
  if (!last?.node_id) return null
  const loops = graph.edges.filter((e) => e.max_loops !== undefined && e.source === last.node_id)
  const branch = conditionBranch(last.output)
  const edge = loops.find((e) => e.output === branch) ?? loops[0]
  const from = graph.nodes.find((n) => n.id === edge?.source)
  const to = graph.nodes.find((n) => n.id === edge?.target)
  if (!edge || !from || !to) return null
  const exit = findLoopExit(graph, edge.id)
  const exitEdge = exit
    ? graph.edges.find((e) => e.source === exit.node_id && e.output === exit.branch)
    : undefined
  return {
    edge,
    from,
    to,
    exit: exit
      ? { branch: exit.branch, target: graph.nodes.find((n) => n.id === exitEdge?.target) ?? null }
      : null
  }
}

export interface RunCounters {
  delegations: number
  depth: number
  sessions: number
}

export function runCounters(steps: WorkflowRunStepNode[]): RunCounters {
  const all = flattenSteps(steps)
  const delegated = all.filter((s) => s.node_type === 'delegacao' && s.status !== 'recusada')
  return {
    delegations: delegated.length,
    depth: Math.max(0, ...delegated.map((s) => s.depth)),
    sessions: new Set(all.map((s) => s.claude_session_id).filter(Boolean)).size
  }
}

export interface StepUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  turns: number
  bashSeconds: number
  otherSeconds: number
  models: string[]
  tools: [string, number][]
}

/** Soma a telemetria dos passos que a têm; null quando nenhum tem (passo antigo ou sem Claude Code). */
export function sumUsage(steps: WorkflowRunStep[]): StepUsage | null {
  const measured = steps.filter((s) => s.input_tokens != null)
  if (!measured.length) return null
  const tools = new Map<string, number>()
  const models: string[] = []
  const total = (pick: (s: WorkflowRunStep) => number | null): number =>
    measured.reduce((sum, s) => sum + (pick(s) ?? 0), 0)
  for (const s of measured) {
    for (const [name, count] of Object.entries(s.tool_calls ?? {}))
      tools.set(name, (tools.get(name) ?? 0) + count)
    if (s.actual_model && !models.includes(s.actual_model)) models.push(s.actual_model)
  }
  return {
    input: total((s) => s.input_tokens),
    output: total((s) => s.output_tokens),
    cacheRead: total((s) => s.cache_read_tokens),
    cacheWrite: total((s) => s.cache_creation_tokens),
    turns: total((s) => s.num_turns),
    bashSeconds: total((s) => s.bash_seconds),
    otherSeconds: total((s) => s.other_tool_seconds),
    models,
    tools: [...tools].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }
}

export interface QueueWait {
  lane: boolean
  ids: number[]
}

export function queueWait(run: WorkflowRunSummary, others: WorkflowRunSummary[]): QueueWait {
  const top = others.filter((r) => r.id !== run.id && r.parent_step_id === null)
  const sameLane = (r: WorkflowRunSummary): boolean =>
    run.team_id !== null
      ? r.team_id === run.team_id
      : r.team_id === null && r.workflow_id === run.workflow_id
  const busy = top.filter(
    (r) =>
      (r.status === 'rodando' || r.status === 'pausada' || r.status === 'aguardando') && sameLane(r)
  )
  if (busy.length) return { lane: true, ids: busy.map((r) => r.id) }
  return { lane: false, ids: top.filter((r) => r.status === 'rodando').map((r) => r.id) }
}

export function keptUntil(endedAt: string | null): Date | null {
  return endedAt ? new Date(parseSqlTime(endedAt).getTime() + RUN_RETENTION_DAYS * DAY_MS) : null
}

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

export type LogKind = 'sys' | 'text' | 'tool' | 'error' | 'result' | 'agent' | 'refused'

export interface LogLine {
  kind: LogKind
  text: string
  instruction?: string
  note?: StepNoteKind
}

export interface SupportCall {
  handle: string
  name: string
  instruction: string
}

export type SupportMember = Pick<TeamMember, 'role'> & {
  support_agents?: (MemberSupportAgent & { agent_name?: string | null })[]
}

export function supportAgentCall(
  event: ClaudeStreamEvent,
  member: SupportMember | null | undefined,
  agents: readonly Pick<Agent, 'id' | 'name' | 'external_name'>[] = []
): SupportCall | null {
  if (event.type !== 'tool_use' || (event.name !== 'Agent' && event.name !== 'Task')) return null
  const input = isObject(event.input) ? event.input : {}
  const handle = typeof input.subagent_type === 'string' ? input.subagent_type : ''
  const instruction = typeof input.prompt === 'string' ? input.prompt : ''
  const localId = handle.match(/^crafytask-agent-(\d+)$/)?.[1]
  const support = (member?.support_agents ?? []).find((s) => {
    if (localId) return s.agent_id === Number(localId)
    const agent = agents.find((a) => a.id === s.agent_id)
    return agent?.external_name === handle || (s.agent_name ?? agent?.name) === handle
  })
  const name =
    (support && (support.agent_name ?? agents.find((a) => a.id === support.agent_id)?.name)) ||
    handle ||
    'sem nome'
  return { handle, name, instruction }
}

function supportCallError(
  error: string,
  call: SupportCall,
  member: SupportMember | null | undefined
): LogLine {
  if (/denied by permission rule/.test(error) && member && call.name === call.handle)
    return {
      kind: 'refused',
      text: `Recusado: ${call.name} não é agente de apoio de ${member.role}, que segue com os da lista.`
    }
  if (/denied by permission rule|not found/.test(error))
    return { kind: 'refused', text: `Recusado: ${error}` }
  return { kind: 'error', text: `O agente de apoio ${call.name} falhou: ${error}` }
}

function parseLine(line: string): Json | null {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

const SUMMARY_KEYS = ['file_path', 'command', 'pattern', 'path', 'url', 'member', 'description']

function toolSummary(input: unknown): string {
  if (!isObject(input)) return ''
  for (const key of SUMMARY_KEYS) {
    const v = input[key]
    if (typeof v === 'string' || typeof v === 'number') return String(v)
  }
  const text = JSON.stringify(input)
  return text === '{}' ? '' : text.length > 160 ? `${text.slice(0, 159)}…` : text
}

export const toolName = (name: string): string => name.replace(/^mcp__([^_]+)__/, '$1 · ')

function toolError(text: string): { message: string; stepId: unknown } {
  const json = parseLine(text)
  return json && typeof json.message === 'string'
    ? { message: json.message, stepId: json.step_id }
    : { message: text, stepId: undefined }
}

export function parseStepLog(
  raw: string,
  member?: SupportMember | null,
  agents?: readonly Pick<Agent, 'id' | 'name' | 'external_name'>[]
): LogLine[] {
  const lines: LogLine[] = []
  const calls = new Map<string, SupportCall>()
  let failed = false
  for (const row of raw.split('\n')) {
    const json = parseLine(row.trim())
    if (!json) continue
    for (const ev of parseClaudeEvent(json, failed)) {
      const call =
        member && member.support_agents?.length !== 0 ? supportAgentCall(ev, member, agents) : null
      const called = ev.type === 'tool_result' ? calls.get(ev.toolUseId) : undefined
      if (call && ev.type === 'tool_use') {
        calls.set(ev.id, call)
        lines.push({
          kind: 'agent',
          text: `Chamou o agente de apoio ${call.name}`,
          instruction: call.instruction
        })
      } else if (called && ev.type === 'tool_result') {
        if (ev.isError) lines.push(supportCallError(ev.text, called, member))
        else if (ev.text.trim()) lines.push({ kind: 'text', text: `← ${ev.text.trim()}` })
      } else if (ev.type === 'init')
        lines.push({
          kind: 'sys',
          text: `Sessão ${ev.sessionId}${ev.model ? ` · ${ev.model}` : ''}`
        })
      else if (ev.type === 'note') lines.push({ kind: 'sys', text: ev.text, note: ev.note })
      else if (ev.type === 'text') lines.push({ kind: 'text', text: ev.text })
      else if (ev.type === 'tool_use')
        lines.push({ kind: 'tool', text: `${toolName(ev.name)} ${toolSummary(ev.input)}`.trim() })
      else if (ev.type === 'tool_result' && ev.isError)
        lines.push({ kind: 'error', text: toolError(ev.text).message })
      else if (ev.type === 'login_error') {
        failed = true
        lines.push({ kind: 'error', text: ev.message || 'Erro de login no Claude Code.' })
      } else if (ev.type === 'result')
        lines.push({
          kind: 'result',
          text: `Resultado: ${ev.ok ? 'ok' : 'erro'} · ${formatUsd(ev.costUsd)} · ${ev.numTurns} ${ev.numTurns === 1 ? 'turno' : 'turnos'}`
        })
    }
  }
  return lines
}
