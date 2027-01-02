import { modelLabel } from '@shared/workMode'
import type {
  Agent,
  Team,
  TeamMember,
  Workflow,
  WorkflowAskKind,
  WorkflowCondition,
  WorkflowEdge,
  WorkflowEffort,
  WorkflowGraph,
  WorkflowOutputFieldType,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowSessionMode
} from '@shared/types'
import {
  DEFAULT_MAX_LOOPS,
  canConnect,
  resolveSessionMode,
  visibleAgentIds,
  type Connection,
  type ConnectionCheck,
  type ResolvedSession,
  type WorkflowGraphContext
} from '@shared/workflowGraph'
import { layoutPositions, type LayoutDirection } from './canvasLayout'

export const GRID = 16

export const PALETTE_DRAG_TYPE = 'application/x-crafytask-wf'
export const SKILL_DRAG_TYPE = 'application/x-crafytask-wf-skill'

export type AddableNodeType = Exclude<WorkflowNodeType, 'inicio'>

export type PaletteItem =
  | { kind: 'node'; type: AddableNodeType }
  | { kind: 'agent'; id: number }
  | { kind: 'member'; id: number }
  | { kind: 'skill'; id: number }
  | { kind: 'claude'; name: string }

export type Selection =
  | { kind: 'node'; id: string }
  | { kind: 'nodes'; ids: string[] }
  | { kind: 'edge'; id: string }
  | null

export const selectedNodeIds = (selection: Selection): string[] =>
  selection?.kind === 'node' ? [selection.id] : selection?.kind === 'nodes' ? selection.ids : []

export const selectNodes = (ids: readonly string[]): Selection =>
  ids.length === 0
    ? null
    : ids.length === 1
      ? { kind: 'node', id: ids[0] }
      : { kind: 'nodes', ids: [...ids] }

export const NODE_LABELS: Record<WorkflowNodeType, string> = {
  inicio: 'Início',
  membro: 'Membro',
  agente: 'Agente',
  instrucao: 'Instrução',
  condicao: 'Condição',
  pergunta: 'Pergunta',
  comando: 'Comando',
  fim: 'Fim'
}

export const NODE_HINTS: Record<AddableNodeType, string> = {
  agente: 'Roda um agente com um prompt, sem cargo; não delega',
  membro: 'Chama um membro do time: o agente dele, com cargo e chefe; pode delegar',
  instrucao: 'Claude Code sem agente: use uma skill, um subagente ou uma ferramenta',
  condicao: 'Escolhe Sim ou Não pela saída anterior',
  pergunta: 'Para e pergunta a você: confirmar ou negar, ou resposta em texto',
  comando: 'Roda um comando na pasta da execução, sem modelo',
  fim: 'Encerra a execução como ok ou falhou'
}

export const DEADLINE_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Sem prazo' },
  { value: 60, label: '1 hora' },
  { value: 240, label: '4 horas' },
  { value: 1440, label: '1 dia' }
]

export function deadlineText(minutes: number | null | undefined): string {
  if (!minutes) return 'Sem prazo: espera você'
  if (minutes % 1440 === 0)
    return `Expira em ${minutes / 1440} ${minutes === 1440 ? 'dia' : 'dias'}`
  if (minutes % 60 === 0) return `Expira em ${minutes / 60} h`
  return `Expira em ${minutes} min`
}

const STEPS: WorkflowNodeType[] = ['membro', 'agente', 'instrucao']
export const isStep = (node: WorkflowNode): boolean => STEPS.includes(node.type)

export const nodeLabelId = (id: string): string => `ct-wf-node-label-${id}`

interface Box {
  x: number
  y: number
  width: number
  height: number
}

export function freeSpot(
  at: { x: number; y: number },
  size: { width: number; height: number },
  taken: Box[]
): { x: number; y: number } {
  const spot = { ...at }
  const hits = (b: Box): boolean =>
    spot.x < b.x + b.width &&
    b.x < spot.x + size.width &&
    spot.y < b.y + b.height &&
    b.y < spot.y + size.height
  for (let i = 0; i <= taken.length && taken.some(hits); i++) spot.x += size.width + 3 * GRID
  return spot
}

export const nodeTitle = (node: WorkflowNode): string =>
  node.title?.trim() || NODE_LABELS[node.type]

const snap = (v: number): number => Math.round(v / GRID) * GRID

function nextId(used: readonly string[], prefix: string): string {
  let i = used.length + 1
  while (used.includes(`${prefix}${i}`)) i += 1
  return `${prefix}${i}`
}

export function createNode(
  graph: WorkflowGraph,
  item: Exclude<PaletteItem, { kind: 'skill' | 'claude' }>,
  at: { x: number; y: number },
  name?: string
): WorkflowNode {
  const base = {
    id: nextId(
      graph.nodes.map((n) => n.id),
      'n'
    ),
    position: { x: snap(at.x), y: snap(at.y) }
  }
  if (item.kind === 'agent')
    return { ...base, type: 'agente', title: name, agent_id: item.id, prompt: '' }
  if (item.kind === 'member')
    return { ...base, type: 'membro', title: name, member_id: item.id, prompt: '' }
  switch (item.type) {
    case 'agente':
      return { ...base, type: 'agente', agent_id: null, prompt: '' }
    case 'membro':
      return { ...base, type: 'membro', member_id: null, prompt: '' }
    case 'instrucao':
      return { ...base, type: 'instrucao', prompt: '' }
    case 'condicao':
      return { ...base, type: 'condicao', condition: { type: 'regra', rule: 'deu_certo' } }
    case 'pergunta':
      return { ...base, type: 'pergunta', title: 'Pergunta', ask: 'confirmar', prompt: '' }
    case 'comando':
      return { ...base, type: 'comando', title: 'Comando', command: '' }
    case 'fim':
      return { ...base, type: 'fim', result: 'ok' }
  }
}

export type ConnectResult = { graph: WorkflowGraph; loop: boolean } | { error: string }

export function connect(graph: WorkflowGraph, conn: Connection): ConnectResult {
  const check = canConnect(graph, conn)
  if (!check.ok) return { error: check.reason }
  const edge: WorkflowEdge = {
    id: nextId(
      graph.edges.map((e) => e.id),
      'e'
    ),
    source: conn.source,
    target: conn.target,
    ...(conn.output ? { output: conn.output } : {}),
    ...(check.loop ? { max_loops: DEFAULT_MAX_LOOPS } : {})
  }
  const edges = graph.edges.filter((e) => e.id !== check.replaces)
  return { graph: { ...graph, edges: [...edges, edge] }, loop: check.loop }
}

const relinkCheck = (graph: WorkflowGraph, edge: WorkflowEdge, target: string): ConnectionCheck =>
  canConnect(graph, {
    source: edge.source,
    target,
    ...(edge.output ? { output: edge.output } : {})
  })

export function reconnectRefusal(
  graph: WorkflowGraph,
  edge: WorkflowEdge,
  target: string
): string | null {
  if (target === edge.target) return null
  const check = relinkCheck(graph, edge, target)
  return check.ok ? null : check.reason
}

export type ReconnectResult = { graph: WorkflowGraph; newLoop: boolean } | { error: string }

export function reconnect(graph: WorkflowGraph, edgeId: string, target: string): ReconnectResult {
  const edge = graph.edges.find((e) => e.id === edgeId)
  if (!edge) return { error: 'A ligação não existe mais.' }
  if (target === edge.target) return { graph, newLoop: false }
  const check = relinkCheck(graph, edge, target)
  if (!check.ok) return { error: check.reason }
  const { max_loops, ...rest } = edge
  const next: WorkflowEdge = {
    ...rest,
    target,
    ...(check.loop ? { max_loops: max_loops ?? DEFAULT_MAX_LOOPS } : {})
  }
  return {
    graph: { ...graph, edges: graph.edges.map((e) => (e.id === edgeId ? next : e)) },
    newLoop: check.loop && max_loops === undefined
  }
}

export function removeSelection(graph: WorkflowGraph, selection: Selection): WorkflowGraph {
  if (selection?.kind === 'edge')
    return { ...graph, edges: graph.edges.filter((e) => e.id !== selection.id) }
  const picked = new Set(selectedNodeIds(selection))
  const gone = new Set(
    graph.nodes.filter((n) => picked.has(n.id) && n.type !== 'inicio').map((n) => n.id)
  )
  if (gone.size === 0) return graph
  return {
    nodes: graph.nodes.filter((n) => !gone.has(n.id)),
    edges: graph.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target))
  }
}

export interface Clip {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

export const PASTE_OFFSET = GRID * 3
export const DUPLICATE_OFFSET = GRID * 2

export function copySelection(graph: WorkflowGraph, selection: Selection): Clip | null {
  const picked = new Set(selectedNodeIds(selection))
  const nodes = graph.nodes.filter((n) => picked.has(n.id) && n.type !== 'inicio')
  if (nodes.length === 0) return null
  const kept = new Set(nodes.map((n) => n.id))
  return { nodes, edges: graph.edges.filter((e) => kept.has(e.source) && kept.has(e.target)) }
}

export const markCopies = (clip: Clip): Clip => ({
  ...clip,
  nodes: clip.nodes.map((n) => (n.title?.trim() ? { ...n, title: `${n.title} (cópia)` } : n))
})

export function pasteClip(
  graph: WorkflowGraph,
  clip: Clip,
  offset: number
): { graph: WorkflowGraph; ids: string[] } {
  const taken = new Set(graph.nodes.map((n) => `${n.position.x},${n.position.y}`))
  let shift = offset
  while (clip.nodes.some((n) => taken.has(`${n.position.x + shift},${n.position.y + shift}`)))
    shift += offset
  const nodeIds = graph.nodes.map((n) => n.id)
  const renamed = new Map<string, string>()
  const nodes = clip.nodes.map((n) => {
    const id = nextId(nodeIds, 'n')
    nodeIds.push(id)
    renamed.set(n.id, id)
    return { ...n, id, position: { x: n.position.x + shift, y: n.position.y + shift } }
  })
  const edgeIds = graph.edges.map((e) => e.id)
  const edges = clip.edges.map((e) => {
    const id = nextId(edgeIds, 'e')
    edgeIds.push(id)
    return {
      ...e,
      id,
      source: renamed.get(e.source) ?? e.source,
      target: renamed.get(e.target) ?? e.target
    }
  })
  return {
    graph: { nodes: [...graph.nodes, ...nodes], edges: [...graph.edges, ...edges] },
    ids: nodes.map((n) => n.id)
  }
}

export function arrangeGraph(
  graph: WorkflowGraph,
  direction: LayoutDirection,
  sizeOf: (id: string) => { width: number; height: number }
): WorkflowGraph {
  const positions = layoutPositions(
    graph.nodes.map((n) => ({ id: n.id, ...sizeOf(n.id) })),
    graph.edges.filter((e) => e.max_loops === undefined),
    direction,
    GRID
  )
  return {
    ...graph,
    nodes: graph.nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position }))
  }
}

export function updateNode(
  graph: WorkflowGraph,
  id: string,
  patch: Partial<WorkflowNode>
): WorkflowGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }
}

/** Texto tem uma saída só: a Sim vira a saída única e a Não sai; confirmar faz o caminho inverso. */
export function setQuestionAsk(
  graph: WorkflowGraph,
  id: string,
  ask: WorkflowAskKind
): WorkflowGraph {
  const nodes = graph.nodes.map((n) => (n.id === id ? { ...n, ask } : n))
  if (ask !== 'texto')
    return {
      nodes,
      edges: graph.edges.map((e) => (e.source === id ? { ...e, output: 'sim' as const } : e))
    }
  const single = (e: WorkflowEdge): WorkflowEdge => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.max_loops !== undefined ? { max_loops: e.max_loops } : {})
  })
  return {
    nodes,
    edges: graph.edges
      .filter((e) => !(e.source === id && e.output === 'nao'))
      .map((e) => (e.source === id ? single(e) : e))
  }
}

export function supportSkills(
  member: Pick<TeamMember, 'agent_id' | 'support_agents'> | undefined,
  agents: readonly Agent[]
): { id: number; from: string }[] {
  const main = agents.find((a) => a.id === member?.agent_id)?.skill_ids ?? []
  const out: { id: number; from: string }[] = []
  for (const s of member?.support_agents ?? []) {
    const agent = agents.find((a) => a.id === s.agent_id)
    if (!agent) continue
    for (const id of agent.skill_ids)
      if (!main.includes(id) && !out.some((x) => x.id === id)) out.push({ id, from: agent.name })
  }
  return out
}

export function addSkill(
  graph: WorkflowGraph,
  nodeId: string,
  skillId: number,
  agents: readonly Agent[],
  members: readonly TeamMember[]
): WorkflowGraph | null {
  const node = graph.nodes.find((n) => n.id === nodeId)
  if (node?.type !== 'agente' && node?.type !== 'membro') return null
  const member = node.type === 'membro' ? members.find((m) => m.id === node.member_id) : undefined
  const agentId = node.type === 'membro' ? member?.agent_id : node.agent_id
  const agent = agents.find((a) => a.id === agentId)
  const extras = node.skill_ids ?? []
  if (
    extras.includes(skillId) ||
    agent?.skill_ids.includes(skillId) ||
    supportSkills(member, agents).some((s) => s.id === skillId)
  )
    return null
  return updateNode(graph, nodeId, { skill_ids: [...extras, skillId] })
}

export function splitExtras(
  extras: readonly number[] | undefined,
  own: readonly number[] | undefined
): { kept: number[]; dropped: number[] } {
  const owned = new Set(own ?? [])
  const list = extras ?? []
  return {
    kept: list.filter((id) => !owned.has(id)),
    dropped: list.filter((id) => owned.has(id))
  }
}

function previousStep(graph: WorkflowGraph, id: string): WorkflowNode | null {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const seen = new Set<string>([id])
  let frontier = [id]
  while (frontier.length > 0) {
    const sources = graph.edges
      .filter((e) => e.max_loops === undefined && frontier.includes(e.target))
      .map((e) => e.source)
      .filter((s) => !seen.has(s))
    sources.forEach((s) => seen.add(s))
    const step = sources.map((s) => byId.get(s)).find((n) => n && isStep(n))
    if (step) return step
    frontier = sources
  }
  return null
}

export interface StepSession {
  mode: ResolvedSession
  opens: boolean
  inherited: boolean
  owner: WorkflowNode | null
  agentNote: boolean
}

export function stepSessions(
  graph: WorkflowGraph,
  workflowMode: WorkflowSessionMode
): Map<string, StepSession> {
  const sessions = new Map<string, StepSession>()
  const ordered = graph.nodes
    .filter((n) => isStep(n) && n.type !== 'membro')
    .sort((a, b) => a.position.x - b.position.x)
  for (const node of ordered) {
    const prev = previousStep(graph, node.id)
    const mode = resolveSessionMode(node, workflowMode)
    const owner = prev && mode !== 'nova' ? (sessions.get(prev.id)?.owner ?? prev) : null
    sessions.set(node.id, {
      mode: prev ? mode : 'nova',
      opens: !prev,
      inherited: !node.session || node.session === 'padrao',
      owner,
      agentNote:
        node.type === 'agente' &&
        owner?.type === 'agente' &&
        owner.id !== node.id &&
        owner.agent_id !== node.agent_id
    })
  }
  return sessions
}

export interface ModelSource {
  model: string
  from: string
}

export function effectiveModel(
  node: WorkflowNode,
  levels: { agent?: string | null; workflow?: string | null; team?: string | null },
  withNode = true
): ModelSource {
  const chain: [string | null | undefined, string][] = [
    [withNode ? node.model : null, 'do nó'],
    [levels.agent, 'do agente'],
    [levels.workflow, 'do workflow'],
    [levels.team, 'do time']
  ]
  const found = chain.find(([m]) => m?.trim())
  return found
    ? { model: modelLabel((found[0] as string).trim()), from: found[1] }
    : { model: 'padrão', from: 'do Claude Code' }
}

const RULE_TEXT = {
  deu_certo: 'O passo anterior deu certo',
  falhou: 'O passo anterior falhou',
  contem: 'A saída contém o texto',
  regex: 'A saída casa com a regex'
} as const

export const CONDITION_RULES = Object.entries(RULE_TEXT).map(([value, label]) => ({
  value: value as keyof typeof RULE_TEXT,
  label
}))

export function conditionText(c: WorkflowCondition | undefined): string {
  if (!c) return 'Sem regra'
  if (c.type === 'ia') return `Por IA: ${c.criterion.trim() || 'sem critério'}`
  if (c.rule === 'contem') return `Saída contém “${c.value || '…'}”`
  if (c.rule === 'regex') return `Saída casa com /${c.value || '…'}/`
  return c.rule ? RULE_TEXT[c.rule] : 'Sem regra'
}

export function graphContext(
  workflow: Pick<Workflow, 'team_id'>,
  agents: readonly Agent[],
  members: readonly TeamMember[]
): WorkflowGraphContext {
  return {
    teamId: workflow.team_id,
    agentIds: visibleAgentIds(agents, workflow.team_id),
    memberIds: members.filter((m) => m.team_id === workflow.team_id).map((m) => m.id)
  }
}

export const visibleTo = (item: { team_id: number | null }, teamId: number | null): boolean =>
  item.team_id === null || item.team_id === teamId

export const teamOf = (teams: readonly Team[], id: number | null): Team | null =>
  teams.find((t) => t.id === id) ?? null

export const EFFORT_OPTIONS: { value: WorkflowEffort | 'padrao'; label: string }[] = [
  { value: 'baixo', label: 'Baixo' },
  { value: 'medio', label: 'Médio' },
  { value: 'alto', label: 'Alto' },
  { value: 'padrao', label: 'Padrão' }
]

export const OUTPUT_FIELD_TYPES: { value: WorkflowOutputFieldType; label: string }[] = [
  { value: 'texto', label: 'Texto' },
  { value: 'numero', label: 'Número' },
  { value: 'booleano', label: 'Sim ou não' },
  { value: 'lista', label: 'Lista de textos' }
]

export function freeFieldName(fields: { name: string }[]): string {
  let n = fields.length + 1
  while (fields.some((f) => f.name === `campo_${n}`)) n++
  return `campo_${n}`
}

export const EFFORT_HINT: Record<WorkflowEffort | 'padrao', string> = {
  baixo: 'Pensa pouco e responde rápido. Bom para coleta e resumo.',
  medio: 'Equilíbrio entre custo e cuidado.',
  alto: 'Pensa mais antes de agir e custa mais. Para plano, código e revisão.',
  padrao: 'Usa o esforço padrão do modelo.'
}

const MODEL_BY_WORK: { pattern: RegExp; model: string; kind: string }[] = [
  {
    pattern: /resum|colet|listar|liste|registr|inbox|triag/,
    model: 'claude-haiku-5-5',
    kind: 'coleta e resumo'
  },
  { pattern: /notas da release|document/, model: 'claude-sonnet-5-6', kind: 'documentação' },
  {
    pattern: /implement|corrij|corrig|revis|plano|diff/,
    model: 'claude-opus-5-6',
    kind: 'código, plano e revisão'
  }
]

export function suggestModel(node: WorkflowNode): { model: string; kind: string } | null {
  if (!isStep(node)) return null
  const text = `${node.title ?? ''} ${node.prompt ?? ''}`.toLowerCase()
  const hit = MODEL_BY_WORK.find((w) => w.pattern.test(text))
  return hit ? { model: hit.model, kind: hit.kind } : null
}

export function tuningText(node: WorkflowNode): string {
  if (!isStep(node)) return ''
  const effort = EFFORT_OPTIONS.find((o) => o.value === node.effort)
  const parts = [
    effort && `Esforço ${effort.label.toLowerCase()}`,
    node.max_turns && `até ${node.max_turns} turnos`,
    node.output?.kind === 'json' && 'saída JSON'
  ].filter(Boolean)
  const text = parts.join(' · ')
  return text && text[0].toUpperCase() + text.slice(1)
}
