import { runInNewContext } from 'node:vm'
import type {
  WorkflowBranch,
  WorkflowCondition,
  WorkflowEndResult,
  WorkflowGraph,
  WorkflowNode,
  WorkflowRunStatus,
  WorkflowSessionMode,
  WorkflowMemberSessionMode,
  WorkflowStepSessionMode
} from '@shared/types'
import {
  COMMAND_TIMEOUT_DEFAULT_MINUTES,
  findLoopExit,
  hasBranches,
  nextStep,
  outputKey,
  resolveSessionMode,
  outputField,
  substituteVariables,
  type StepResult
} from '@shared/workflowGraph'

export const CONDITION_MODEL = 'claude-haiku-5-5'
const REGEX_TIMEOUT_MS = 200

export type EngineStatus = Exclude<WorkflowRunStatus, 'fila'>

export interface EngineStepRequest {
  kind: 'passo' | 'condicao' | 'comando'
  node: WorkflowNode
  iteration: number
  prompt: string
  session: { mode: WorkflowStepSessionMode; id: string | null; previousIdentity: string | null }
  budgetUsd: number | null
  runCostUsd: number
  memberSessions: Record<number, MemberSession>
  /** Estado do motor ao começar o nó: o runner o grava se o passo passar a esperar resposta. */
  state: EngineState
  /** Passo do banco que volta a rodar (retomada por --resume depois de uma resposta). */
  resumeStepId?: number | null
  timeoutSeconds: number
  signal: AbortSignal
  /** Para o relógio do tempo limite até chamar a função devolvida (o passo espera um filho). */
  hold: () => () => void
}

export interface MemberSession {
  id: string
  identity: string | null
}

export interface EngineStepOutcome {
  ok: boolean
  output?: string | null
  error?: string | null
  sessionId?: string | null
  identity?: string | null
  /** Custo da árvore: o passo mais os filhos da delegação. */
  costUsd?: number
  /** Sessões dos membros que trabalharam por delegação dentro do passo. */
  memberSessions?: Record<number, MemberSession>
  /** O processo acabou com o passo esperando resposta no Feed: a execução para em aguardando. */
  waitingStepId?: number | null
  /** O passo parou no limite de turnos: se a execução falhar nele, dá para retomá-lo. */
  stoppedStepId?: number | null
}

export interface EngineConditionRecord {
  node: WorkflowNode
  iteration: number
  branch: WorkflowBranch | null
}

export interface EngineOptions {
  // Deve encerrar o processo e resolver quando `signal` abortar (tempo limite ou cancelamento).
  runStep: (req: EngineStepRequest) => Promise<EngineStepOutcome>
  recordCondition?: (rec: EngineConditionRecord) => void
  sessionMode: WorkflowSessionMode
  memberSessionMode?: WorkflowMemberSessionMode
  stepTimeoutSeconds: number
  budgetUsd?: number | null
  variables?: Record<string, string>
  memberRoles?: Record<number, string>
  signal?: AbortSignal
}

/** Onde a execução parou esperando resposta: nó Pergunta ou passo do Claude Code sem processo. */
export interface EngineWaiting {
  kind: 'pergunta' | 'passo'
  node_id: string
  iteration: number
  step_id: number | null
  question: string | null
  session_id: string | null
}

export type EngineReply = { answer: string; prompt?: string } | { expired: string }

export type ResumeAction =
  | { type: 'continuar'; loops: number }
  | { type: 'sair' }
  | { type: 'encerrar' }

export interface EngineState {
  graph: WorkflowGraph
  status: EngineStatus
  at: { node_id: string; step: StepResult }
  loops: Record<string, number>
  visits: Record<string, number>
  outputs: Record<string, string>
  last: { ok: boolean; output: string } | null
  sessions: {
    last: string | null
    members: Record<number, string>
    identities: Record<string, string>
  }
  costUsd: number
  output: string | null
  error: string | null
  pause: { edge_id: string } | null
  pauseReason: string | null
  waiting: EngineWaiting | null
  /** Estado em aguardando que retoma o último passo, quando ele parou no limite de turnos. */
  stopped?: EngineState | null
}

export function startRun(graph: WorkflowGraph): EngineState {
  const start = graph.nodes.find((n) => n.type === 'inicio')
  const state: EngineState = {
    graph,
    status: 'rodando',
    at: { node_id: start?.id ?? '', step: { ok: true } },
    loops: {},
    visits: {},
    outputs: {},
    last: null,
    sessions: { last: null, members: {}, identities: {} },
    costUsd: 0,
    output: null,
    error: null,
    pause: null,
    pauseReason: null,
    waiting: null
  }
  return start ? state : finish(state, 'falhou', 'O workflow não tem Início.')
}

export async function driveRun(state: EngineState, opts: EngineOptions): Promise<EngineState> {
  let s = state
  while (s.status === 'rodando') {
    if (opts.signal?.aborted) return finish(s, 'cancelada')
    const next = nextStep(s.graph, s.at.node_id, s.at.step, s.loops)
    if (next.kind === 'fim') s = finish(s, next.result)
    else if (next.kind === 'pausa') s = pause(s, next.edge_id)
    else s = await runNode({ ...s, loops: next.loops, stopped: null }, next.node_id, opts)
  }
  return s
}

export async function resumeRun(
  state: EngineState,
  action: ResumeAction,
  opts: EngineOptions
): Promise<EngineState> {
  if (state.status !== 'pausada' || !state.pause) return state
  const edgeId = state.pause.edge_id
  const base: EngineState = { ...state, status: 'rodando', pause: null, pauseReason: null }
  if (action.type === 'encerrar') return finish(base, 'cancelada')
  if (action.type === 'continuar') {
    const more = Number.isInteger(action.loops) && action.loops > 0 ? action.loops : 1
    const edges = base.graph.edges.map((e) =>
      e.id === edgeId ? { ...e, max_loops: (e.max_loops ?? 0) + more } : e
    )
    return driveRun({ ...base, graph: { ...base.graph, edges } }, opts)
  }
  const exit = findLoopExit(base.graph, edgeId)
  if (!exit) return finish(base, 'falhou', 'O laço não tem saída.')
  return driveRun(
    { ...base, at: { node_id: exit.node_id, step: { ok: true, branch: exit.branch } } },
    opts
  )
}

const NO_ANSWER = 'A pergunta expirou sem resposta.'

/** Responde a execução em aguardando: a Pergunta vira a saída do nó; o passo retoma por --resume. */
export async function answerRun(
  state: EngineState,
  reply: EngineReply,
  opts: EngineOptions
): Promise<EngineState> {
  const w = state.waiting
  if (state.status !== 'aguardando' || !w) return state
  const base: EngineState = { ...state, status: 'rodando', waiting: null }
  const node = base.graph.nodes.find((n) => n.id === w.node_id)
  if (!node) return finish(base, 'falhou', 'A pergunta aponta para um nó que não existe.')
  const expired = 'expired' in reply ? reply.expired : null

  if (w.kind === 'passo') {
    if (expired !== null || !('answer' in reply))
      return finish(base, 'falhou', expired ?? NO_ANSWER)
    if (node.type === 'comando') {
      return finish(base, 'falhou', 'O comando esperava a sua permissão quando o app fechou.')
    }
    if (!w.session_id) {
      return finish(base, 'falhou', 'O passo parou antes de abrir a sessão do Claude Code.')
    }
    const session = {
      mode: 'continuar' as const,
      id: w.session_id,
      previousIdentity: base.sessions.identities[w.session_id] ?? null
    }
    const prompt = reply.prompt ?? reply.answer
    const s = await runStepNode(base, node, w.iteration, session, prompt, opts, w.step_id)
    return s.status === 'rodando' ? driveRun(s, opts) : s
  }

  const outcome = questionOutcome(node, reply)
  if ('error' in outcome) return finish(base, 'falhou', outcome.error)
  const { output, branch } = outcome
  return driveRun(
    {
      ...base,
      outputs: { ...base.outputs, [node.id]: output },
      last: branch ? base.last : { ok: true, output },
      at: { node_id: node.id, step: { ok: true, branch } }
    },
    opts
  )
}

/** Confirmar sai por Sim ou Não (sem resposta no prazo, por Não); texto sem resposta falha. */
export function questionOutcome(
  node: Pick<WorkflowNode, 'type' | 'ask'>,
  reply: EngineReply
): { output: string; branch?: WorkflowBranch } | { error: string } {
  if (!hasBranches(node)) {
    return 'answer' in reply ? { output: reply.answer } : { error: reply.expired }
  }
  return 'answer' in reply && reply.answer === 'sim'
    ? { output: 'Sim', branch: 'sim' }
    : { output: 'Não', branch: 'nao' }
}

const ANSWER_LABEL: Record<string, string> = {
  sim: 'Sim',
  nao: 'Não',
  permitir: 'Permitido',
  negar: 'Negado',
  sempre: 'Sempre permitido'
}

/** Prompt do passo retomado por --resume: o processo morreu antes de a resposta chegar. */
export function stepReplyPrompt(question: string, answer: string): string {
  return [
    'Você fez uma pergunta ao usuário e o processo parou antes de a resposta chegar.',
    `Pergunta: ${question}`,
    `Resposta do usuário: ${ANSWER_LABEL[answer] ?? answer}`,
    'Continue o trabalho a partir desta resposta.'
  ].join('\n')
}

/** Prompt do passo retomado por --resume: o processo morreu esperando a sub-execução (run_workflow). */
export function subRunReplyPrompt(run: {
  id: number
  workflow_name: string
  status: string
  output: string | null
  error: string | null
}): string {
  return [
    `Você rodou o workflow "${run.workflow_name}" com run_workflow e o processo parou antes de ele terminar.`,
    `A execução #${run.id} terminou como ${run.status}.`,
    run.output ? `Saída:\n${run.output}` : null,
    run.error ? `Erro: ${run.error}` : null,
    'Continue o trabalho a partir deste resultado.'
  ]
    .filter((line) => line !== null)
    .join('\n')
}

export function evaluateRule(
  condition: WorkflowCondition | undefined,
  previous: { ok: boolean; output: string }
): WorkflowBranch | null {
  if (condition?.type !== 'regra') return null
  const yes = (v: boolean): WorkflowBranch => (v ? 'sim' : 'nao')
  const value = condition.value ?? ''
  const text = condition.field ? outputField(previous.output, condition.field) : previous.output
  switch (condition.rule) {
    case 'deu_certo':
      return yes(previous.ok)
    case 'falhou':
      return yes(!previous.ok)
    case 'contem':
      return value.trim() ? yes(text.toLowerCase().includes(value.toLowerCase())) : null
    case 'regex':
      if (!value) return null
      try {
        const matched: unknown = runInNewContext(
          'new RegExp(pattern).test(text)',
          { pattern: value, text },
          { timeout: REGEX_TIMEOUT_MS }
        )
        return yes(matched === true)
      } catch {
        return null
      }
    default:
      return null
  }
}

export function parseConditionAnswer(text: string): WorkflowBranch | null {
  const answer = text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^["'`*]+|["'`*.!]+$/g, '')
  return answer === 'sim' || answer === 'nao' ? answer : null
}

function finish(
  s: EngineState,
  status: WorkflowEndResult | 'cancelada',
  error?: string
): EngineState {
  const failure =
    status === 'falhou'
      ? (error ?? s.error ?? 'A execução terminou num Fim marcado como falha.')
      : null
  return { ...s, status, output: s.last?.output ?? null, error: failure }
}

function pause(s: EngineState, edgeId: string): EngineState {
  const limit = s.graph.edges.find((e) => e.id === edgeId)?.max_loops ?? 0
  return {
    ...s,
    status: 'pausada',
    pause: { edge_id: edgeId },
    pauseReason: `O laço chegou ao limite de ${limit} ${limit === 1 ? 'volta' : 'voltas'}.`
  }
}

function previous(s: EngineState, opts: EngineOptions): { ok: boolean; output: string } {
  return s.last ?? { ok: true, output: opts.variables?.entrada ?? '' }
}

function fill(text: string, s: EngineState, node: WorkflowNode, opts: EngineOptions): string {
  const values: Record<string, string> = { ...opts.variables, anterior: previous(s, opts).output }
  for (const [id, out] of Object.entries(s.outputs)) values[`no.${id}.saida`] = out
  const role = node.member_id != null ? opts.memberRoles?.[node.member_id] : undefined
  if (role !== undefined) values['membro.cargo'] = role
  return substituteVariables(text, values)
}

function remainingBudget(s: EngineState, opts: EngineOptions): number | null {
  return opts.budgetUsd == null ? null : opts.budgetUsd - s.costUsd
}

async function runNode(s: EngineState, nodeId: string, opts: EngineOptions): Promise<EngineState> {
  const node = s.graph.nodes.find((n) => n.id === nodeId)
  if (!node) return finish(s, 'falhou', 'A ligação aponta para um nó que não existe.')
  const iteration = s.visits[nodeId] ?? 0
  s = { ...s, visits: { ...s.visits, [nodeId]: iteration + 1 } }

  if (node.type === 'pergunta') {
    return {
      ...s,
      status: 'aguardando',
      waiting: {
        kind: 'pergunta',
        node_id: nodeId,
        iteration,
        step_id: null,
        question: fill(node.prompt ?? '', s, node, opts),
        session_id: null
      }
    }
  }

  if (node.type === 'condicao' && node.condition?.type !== 'ia') {
    const branch = evaluateRule(node.condition, previous(s, opts))
    opts.recordCondition?.({ node, iteration, branch })
    return {
      ...s,
      at: { node_id: nodeId, step: { ok: branch !== null, branch: branch ?? undefined } },
      error: branch ? s.error : 'A Condição não tem uma regra válida.'
    }
  }

  if (node.type === 'comando') return runCommandNode(s, node, iteration, opts)

  const budget = remainingBudget(s, opts)
  if (budget !== null && budget <= 0) {
    return finish(s, 'falhou', 'O teto de gasto da run acabou.')
  }

  if (node.type === 'condicao' && node.condition?.type === 'ia') {
    const prompt = [
      'Responda só com "sim" ou "nao", sem mais nada.',
      `Critério: ${fill(node.condition.criterion, s, node, opts)}`,
      'Saída do passo anterior:',
      previous(s, opts).output
    ].join('\n')
    const outcome = await callStep(opts, {
      kind: 'condicao',
      node: { ...node, model: node.model?.trim() || CONDITION_MODEL },
      iteration,
      prompt,
      session: { mode: 'nova', id: null, previousIdentity: null },
      budgetUsd: budget,
      runCostUsd: s.costUsd,
      memberSessions: memberSessions(s),
      state: s
    })
    s = { ...s, costUsd: s.costUsd + (outcome.costUsd ?? 0) }
    if (opts.signal?.aborted) return finish(s, 'cancelada')
    const answer = outcome.output ?? ''
    const branch = outcome.ok ? parseConditionAnswer(answer) : null
    return {
      ...s,
      outputs: { ...s.outputs, [nodeId]: answer },
      at: { node_id: nodeId, step: { ok: branch !== null, branch: branch ?? undefined } },
      error: branch
        ? s.error
        : outcome.ok
          ? `A Condição por IA respondeu "${answer.trim().slice(0, 80)}"; esperava sim ou nao.`
          : (outcome.error ?? 'A Condição por IA falhou.')
    }
  }

  const session = sessionFor(s, node, opts.sessionMode, opts.memberSessionMode)
  return runStepNode(s, node, iteration, session, fill(node.prompt ?? '', s, node, opts), opts)
}

async function runStepNode(
  s: EngineState,
  node: WorkflowNode,
  iteration: number,
  session: EngineStepRequest['session'],
  prompt: string,
  opts: EngineOptions,
  resumeStepId: number | null = null
): Promise<EngineState> {
  const nodeId = node.id
  const outcome = await callStep(opts, {
    kind: 'passo',
    node,
    iteration,
    prompt,
    session,
    budgetUsd: remainingBudget(s, opts),
    runCostUsd: s.costUsd,
    memberSessions: memberSessions(s),
    state: s,
    resumeStepId
  })
  s = { ...s, costUsd: s.costUsd + (outcome.costUsd ?? 0) }
  if (opts.signal?.aborted) return finish(s, 'cancelada')
  const waitingAt = (stepId: number): EngineState => ({
    ...s,
    status: 'aguardando',
    waiting: {
      kind: 'passo',
      node_id: nodeId,
      iteration,
      step_id: stepId,
      question: null,
      session_id: outcome.sessionId ?? session.id
    },
    stopped: null
  })
  if (outcome.waitingStepId != null) return waitingAt(outcome.waitingStepId)
  const output = outcome.output ?? outcome.error ?? ''
  const sessions = withMemberSessions(
    nextSessions(s.sessions, node, outcome),
    outcome.memberSessions
  )
  return {
    ...s,
    stopped:
      outcome.stoppedStepId != null ? { ...waitingAt(outcome.stoppedStepId), sessions } : null,
    sessions,
    outputs: { ...s.outputs, [nodeId]: output },
    last: { ok: outcome.ok, output },
    at: { node_id: nodeId, step: { ok: outcome.ok } },
    error: outcome.ok ? null : (outcome.error ?? 'O passo falhou.')
  }
}

async function runCommandNode(
  s: EngineState,
  node: WorkflowNode,
  iteration: number,
  opts: EngineOptions
): Promise<EngineState> {
  const outcome = await callStep(
    opts,
    {
      kind: 'comando',
      node,
      iteration,
      prompt: node.command ?? '',
      session: { mode: 'nova', id: null, previousIdentity: null },
      budgetUsd: remainingBudget(s, opts),
      runCostUsd: s.costUsd,
      memberSessions: memberSessions(s),
      state: s
    },
    (node.timeout_minutes ?? COMMAND_TIMEOUT_DEFAULT_MINUTES) * 60
  )
  if (opts.signal?.aborted) return finish(s, 'cancelada')
  if (outcome.waitingStepId != null) {
    return {
      ...s,
      status: 'aguardando',
      waiting: {
        kind: 'passo',
        node_id: node.id,
        iteration,
        step_id: outcome.waitingStepId,
        question: null,
        session_id: null
      }
    }
  }
  const output = outcome.output ?? outcome.error ?? ''
  return {
    ...s,
    outputs: { ...s.outputs, [node.id]: output, [outputKey(node)]: output },
    last: { ok: outcome.ok, output },
    at: { node_id: node.id, step: { ok: outcome.ok } },
    error: outcome.ok ? null : (outcome.error ?? 'O comando falhou.')
  }
}

function sessionFor(
  s: EngineState,
  node: WorkflowNode,
  mode: WorkflowSessionMode,
  memberMode?: WorkflowMemberSessionMode
): EngineStepRequest['session'] {
  const wanted = resolveSessionMode(node, mode, memberMode)
  const source =
    node.type === 'membro'
      ? node.member_id != null
        ? s.sessions.members[node.member_id]
        : undefined
      : s.sessions.last
  const id = wanted === 'nova' ? null : (source ?? null)
  return {
    mode: id ? wanted : 'nova',
    id,
    previousIdentity: id ? (s.sessions.identities[id] ?? null) : null
  }
}

function nextSessions(
  sessions: EngineState['sessions'],
  node: WorkflowNode,
  outcome: EngineStepOutcome
): EngineState['sessions'] {
  const id = outcome.sessionId
  if (!id) return sessions
  return {
    last: id,
    members:
      node.type === 'membro' && node.member_id != null
        ? { ...sessions.members, [node.member_id]: id }
        : sessions.members,
    identities: outcome.identity
      ? { ...sessions.identities, [id]: outcome.identity }
      : sessions.identities
  }
}

function memberSessions(s: EngineState): Record<number, MemberSession> {
  return Object.fromEntries(
    Object.entries(s.sessions.members).map(([member, id]) => [
      member,
      { id, identity: s.sessions.identities[id] ?? null }
    ])
  )
}

function withMemberSessions(
  sessions: EngineState['sessions'],
  updates: Record<number, MemberSession> | undefined
): EngineState['sessions'] {
  if (!updates) return sessions
  const members = { ...sessions.members }
  const identities = { ...sessions.identities }
  for (const [member, session] of Object.entries(updates)) {
    members[Number(member)] = session.id
    if (session.identity) identities[session.id] = session.identity
  }
  return { ...sessions, members, identities }
}

export interface StepClock {
  hold: () => () => void
  stop: () => void
}

/** Tempo limite que pode ser parado enquanto o passo espera um filho. */
export function createStepClock(ms: number, onExpire: () => void): StepClock {
  let left = ms
  let started = Date.now()
  let holds = 0
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(onExpire, ms)
  return {
    hold() {
      if (holds++ === 0 && timer) {
        clearTimeout(timer)
        timer = null
        left -= Date.now() - started
      }
      let released = false
      return () => {
        if (released) return
        released = true
        if (--holds === 0 && !stopped) {
          started = Date.now()
          timer = setTimeout(onExpire, Math.max(0, left))
        }
      }
    },
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
}

async function callStep(
  opts: EngineOptions,
  req: Omit<EngineStepRequest, 'signal' | 'timeoutSeconds' | 'hold'>,
  timeoutSeconds = opts.stepTimeoutSeconds
): Promise<EngineStepOutcome> {
  const ctrl = new AbortController()
  let timedOut = false
  const clock = createStepClock(timeoutSeconds * 1000, () => {
    timedOut = true
    ctrl.abort()
  })
  const cancel = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', cancel, { once: true })
  let outcome: EngineStepOutcome
  try {
    outcome = await opts.runStep({
      ...req,
      timeoutSeconds,
      signal: ctrl.signal,
      hold: clock.hold
    })
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    clock.stop()
    opts.signal?.removeEventListener('abort', cancel)
  }
  if (!timedOut) return outcome
  const minutes = Math.round(timeoutSeconds / 60)
  return { ...outcome, ok: false, error: `O passo passou do tempo limite de ${minutes} min.` }
}
