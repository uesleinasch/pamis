import type {
  TeamMember,
  WorkflowBranch,
  WorkflowEdge,
  WorkflowEndResult,
  WorkflowGraph,
  WorkflowNode,
  WorkflowMemberMap,
  WorkflowNodeType,
  WorkflowOutputField,
  WorkflowOutputFieldType,
  WorkflowSessionMode,
  WorkflowMemberSessionMode,
  WorkflowStepSessionMode
} from './types'
import { dangerousCommand } from './dangerousCommand'

export const DEFAULT_MAX_LOOPS = 3
export const MAX_LOOPS_LIMIT = 10
export const RUN_RETENTION_DAYS = 7
export const MAX_CONCURRENT_RUNS = 2
export const MAX_QUESTION_DEADLINE_MINUTES = 30 * 24 * 60
export const MAX_OUTPUT_FIELDS = 20
export const OUTPUT_FIELD_NAME = /^[a-z_][a-z0-9_]*$/
export const COMMAND_TIMEOUT_DEFAULT_MINUTES = 10
export const COMMAND_TIMEOUT_MAX_MINUTES = 120
export const OUTPUT_VAR_PATTERN = /^[a-z0-9-]+$/

const STEP_TYPES: WorkflowNodeType[] = ['membro', 'agente', 'instrucao']

export type WorkflowIssueCode =
  | 'inicio_ausente'
  | 'inicio_repetido'
  | 'ligacao_invalida'
  | 'no_inalcancavel'
  | 'sem_agente'
  | 'membro_em_workflow_global'
  | 'membro_fora_do_time'
  | 'prompt_vazio'
  | 'condicao_sem_regra'
  | 'condicao_saida_solta'
  | 'pergunta_vazia'
  | 'pergunta_saida_solta'
  | 'prazo_invalido'
  | 'max_turns_invalido'
  | 'saida_json_invalida'
  | 'variavel_campo_inexistente'
  | 'condicao_campo_inexistente'
  | 'condicao_sem_campo'
  | 'comando_vazio'
  | 'comando_destrutivo'
  | 'tempo_limite_invalido'
  | 'saida_invalida'
  | 'saida_repetida'
  | 'ciclo_sem_condicao'
  | 'laco_sem_limite'
  | 'variavel_no_inexistente'
  | 'saida_solta'
  | 'sem_fim'
  | 'sessao_sem_anterior'
  | 'agente_de_projeto'

export interface WorkflowIssue {
  level: 'erro' | 'aviso'
  code: WorkflowIssueCode
  message: string
  node_id?: string
  edge_id?: string
}

export interface WorkflowGraphContext {
  teamId: number | null
  agentIds: number[]
  memberIds: number[]
}

/** Workflow global só usa agentes globais; o de time, os globais e os do próprio time. */
export const visibleAgentIds = (
  agents: readonly { id: number; team_id: number | null }[],
  teamId: number | null
): number[] => agents.filter((a) => a.team_id === null || a.team_id === teamId).map((a) => a.id)

export const graphMemberIds = (graph: WorkflowGraph): number[] => [
  ...new Set(
    graph.nodes.flatMap((n) => (n.type === 'membro' && n.member_id != null ? [n.member_id] : []))
  )
]

/** O grafo com cada nó Membro apontando para o membro equivalente do outro time. */
export const graphForTeam = (graph: WorkflowGraph, map: WorkflowMemberMap): WorkflowGraph => ({
  ...graph,
  nodes: graph.nodes.map((n) =>
    n.type === 'membro' && n.member_id != null ? { ...n, member_id: map[n.member_id] ?? null } : n
  )
})

/** `roles` são os cargos dos membros do time dono, para o texto. */
export function linkProblem(
  graph: WorkflowGraph,
  map: WorkflowMemberMap,
  teamMemberIds: number[],
  roles: ReadonlyMap<number, string> = new Map()
): string | null {
  const names = (ids: number[]): string =>
    ids.map((id) => `«${roles.get(id) ?? `membro ${id}`}»`).join(', ')
  const used = graphMemberIds(graph)
  const missing = used.filter((id) => map[id] === undefined)
  if (missing.length > 0) return `falta ligar ${names(missing)}`
  const outside = used.filter((id) => !teamMemberIds.includes(map[id]))
  return outside.length > 0 ? `${names(outside)} está ligado a quem não é membro do time` : null
}

type MapMember = Pick<TeamMember, 'id' | 'role' | 'agent_id'>

const sameAgent = (a: MapMember, b: MapMember): boolean =>
  a.agent_id !== null && a.agent_id === b.agent_id
const roleKey = (m: MapMember): string => m.role.trim().replace(/\s+/g, ' ').toLowerCase()
const sameRole = (a: MapMember, b: MapMember): boolean => roleKey(a) === roleKey(b)

/** Por agente, depois por cargo; só repete um membro do outro time quando não há mais ninguém. */
export function suggestMemberMap(
  ownerMembers: readonly MapMember[],
  teamMembers: readonly MapMember[]
): WorkflowMemberMap {
  const map: WorkflowMemberMap = {}
  const used = new Set<number>()
  const rules = [
    (a: MapMember, b: MapMember) => sameAgent(a, b) && sameRole(a, b),
    sameAgent,
    sameRole
  ]
  for (const repeat of [false, true]) {
    for (const matches of rules) {
      for (const owner of ownerMembers) {
        if (map[owner.id] !== undefined) continue
        const found = teamMembers.find((m) => matches(owner, m) && (repeat || !used.has(m.id)))
        if (!found) continue
        map[owner.id] = found.id
        used.add(found.id)
      }
    }
  }
  return map
}

export interface Connection {
  source: string
  target: string
  output?: WorkflowBranch
}

export type ConnectionCheck =
  | { ok: true; loop: boolean; replaces?: string }
  | { ok: false; reason: string }

function nodeMap(graph: WorkflowGraph): Map<string, WorkflowNode> {
  return new Map(graph.nodes.map((n) => [n.id, n]))
}

function outgoing(edges: WorkflowEdge[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const e of edges) map.set(e.source, [...(map.get(e.source) ?? []), e.target])
  return map
}

function reachable(adj: Map<string, string[]>, from: string): Set<string> {
  const seen = new Set<string>([from])
  const stack = [from]
  while (stack.length > 0) {
    for (const next of adj.get(stack.pop() as string) ?? []) {
      if (!seen.has(next)) {
        seen.add(next)
        stack.push(next)
      }
    }
  }
  return seen
}

function hasCycle(nodeIds: string[], adj: Map<string, string[]>): boolean {
  const state = new Map<string, 1 | 2>()
  const visit = (id: string): boolean => {
    state.set(id, 1)
    for (const next of adj.get(id) ?? []) {
      const s = state.get(next)
      if (s === 1 || (s === undefined && visit(next))) return true
    }
    state.set(id, 2)
    return false
  }
  return nodeIds.some((id) => !state.has(id) && visit(id))
}

/** Condição e Pergunta de confirmar saem por sim ou não; os outros nós, por uma saída só. */
export const hasBranches = (node: Pick<WorkflowNode, 'type' | 'ask'>): boolean =>
  node.type === 'condicao' || (node.type === 'pergunta' && node.ask !== 'texto')

function structuralProblem(nodes: Map<string, WorkflowNode>, conn: Connection): string | null {
  const source = nodes.get(conn.source)
  const target = nodes.get(conn.target)
  if (!source || !target) return 'A ligação aponta para um nó que não existe.'
  if (source.id === target.id) return 'Um nó não liga nele mesmo.'
  if (target.type === 'inicio') return 'Nada liga no Início.'
  if (source.type === 'fim') return 'O Fim não tem saída.'
  if (hasBranches(source) && !conn.output)
    return `Escolha a saída sim ou não da ${NODE_NAMES[source.type]}.`
  if (!hasBranches(source) && conn.output) {
    return 'Só a Condição e a Pergunta de confirmar têm saídas sim e não.'
  }
  return null
}

function sameOutput(e: WorkflowEdge, conn: Connection): boolean {
  return e.source === conn.source && (e.output ?? null) === (conn.output ?? null)
}

export function canConnect(graph: WorkflowGraph, conn: Connection): ConnectionCheck {
  const nodes = nodeMap(graph)
  const problem = structuralProblem(nodes, conn)
  if (problem) return { ok: false, reason: problem }
  const current = graph.edges.find((e) => sameOutput(e, conn))
  if (current?.target === conn.target) return { ok: false, reason: 'Essa ligação já existe.' }

  const adj = outgoing(graph.edges.filter((e) => e !== current))
  const fromTarget = reachable(adj, conn.target)
  const loop = fromTarget.has(conn.source)
  if (loop) {
    const throughCondition = graph.nodes.some(
      (n) => n.type === 'condicao' && fromTarget.has(n.id) && reachable(adj, n.id).has(conn.source)
    )
    if (!throughCondition) {
      return { ok: false, reason: 'Um laço precisa passar por uma Condição.' }
    }
  }
  return current ? { ok: true, loop, replaces: current.id } : { ok: true, loop }
}

const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g
const NODE_OUTPUT = /^no\.([\w-]+)\.saida(?:\.([a-z_][a-z0-9_]*))?$/
const FIXED_VARIABLES = [
  'anterior',
  'entrada',
  'task.nome',
  'task.notas',
  'time.nome',
  'membro.cargo'
]

export function referencedNodeIds(text: string): string[] {
  return [...text.matchAll(VARIABLE)]
    .map((m) => NODE_OUTPUT.exec(m[1])?.[1])
    .filter((id): id is string => id !== undefined)
}

export function referencedNodeFields(text: string): { id: string; field: string }[] {
  return [...text.matchAll(VARIABLE)].flatMap((m) => {
    const ref = NODE_OUTPUT.exec(m[1])
    return ref?.[2] ? [{ id: ref[1], field: ref[2] }] : []
  })
}

/** Campo do JSON que um passo com saída JSON devolveu; lista vira uma linha por item. */
export function outputField(output: string, field: string): string {
  let data: unknown
  try {
    data = JSON.parse(output)
  } catch {
    return ''
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, field))
    return ''
  const value = (data as Record<string, unknown>)[field]
  if (value === null || value === undefined) return ''
  if (Array.isArray(value))
    return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function substituteVariables(text: string, values: Record<string, string>): string {
  return text.replace(VARIABLE, (whole, name: string) => {
    if (FIXED_VARIABLES.includes(name)) return values[name] ?? ''
    const ref = NODE_OUTPUT.exec(name)
    if (!ref) return whole
    const output = values[`no.${ref[1]}.saida`] ?? ''
    return ref[2] ? outputField(output, ref[2]) : output
  })
}

export function jsonOutputFields(
  node: WorkflowNode | null | undefined
): WorkflowOutputField[] | null {
  if (!node || !STEP_TYPES.includes(node.type) || node.output?.kind !== 'json') return null
  return node.output.fields?.length ? node.output.fields : null
}

const JSON_TYPES: Record<WorkflowOutputFieldType, object> = {
  texto: { type: 'string' },
  numero: { type: 'number' },
  booleano: { type: 'boolean' },
  lista: { type: 'array', items: { type: 'string' } }
}

export function outputJsonSchema(fields: WorkflowOutputField[]): object {
  return {
    type: 'object',
    properties: Object.fromEntries(fields.map((f) => [f.name, JSON_TYPES[f.type]])),
    required: fields.map((f) => f.name),
    additionalProperties: false
  }
}

function outputProblem(node: WorkflowNode): string | null {
  if (node.output?.kind !== 'json') return null
  const fields = node.output.fields ?? []
  if (!fields.length) return 'o JSON da saída precisa de pelo menos um campo.'
  if (fields.some((f) => !OUTPUT_FIELD_NAME.test(f.name)))
    return 'um campo do JSON da saída tem nome inválido (letras minúsculas, números e _, sem começar por número).'
  const twin = fields.find((f, i) => fields.findIndex((g) => g.name === f.name) !== i)
  return twin ? `o campo "${twin.name}" do JSON da saída está repetido.` : null
}

const NODE_NAMES: Record<WorkflowNodeType, string> = {
  inicio: 'Início',
  membro: 'Membro',
  agente: 'Agente',
  instrucao: 'Instrução',
  condicao: 'Condição',
  pergunta: 'Pergunta',
  comando: 'Comando',
  fim: 'Fim'
}

/** Nome que o nó Comando dá à saída em {{no.<nome>.saida}}; sem nome, o id do nó. */
export const outputKey = (node: Pick<WorkflowNode, 'id' | 'type' | 'output_var'>): string =>
  (node.type === 'comando' && node.output_var?.trim()) || node.id

/** Comando que sai com erro e segue para uma Condição deixa a Condição decidir o caminho. */
export function commandFeedsCondition(graph: WorkflowGraph, nodeId: string): boolean {
  const nodes = nodeMap(graph)
  if (nodes.get(nodeId)?.type !== 'comando') return false
  const edge = graph.edges.find((e) => e.source === nodeId && !e.output)
  return edge !== undefined && nodes.get(edge.target)?.type === 'condicao'
}

function label(node: WorkflowNode): string {
  return node.title?.trim() || NODE_NAMES[node.type]
}

function conditionProblem(node: WorkflowNode): string | null {
  const c = node.condition
  if (!c) return 'Condição sem regra.'
  if (c.type === 'ia') return c.criterion.trim() ? null : 'Escreva o critério da Condição por IA.'
  if (!c.rule) return 'Condição sem regra.'
  if (c.field && !OUTPUT_FIELD_NAME.test(c.field))
    return 'O campo que a Condição lê tem nome inválido (letras minúsculas, números e _).'
  if (c.rule === 'contem' && !c.value?.trim()) return 'Diga o texto que a saída deve conter.'
  if (c.rule === 'regex') {
    if (!c.value) return 'Escreva a expressão regular.'
    try {
      new RegExp(c.value)
    } catch {
      return 'Expressão regular inválida.'
    }
  }
  return null
}

/** Passos cuja saída a Condição pode ler: os mais próximos antes dela, atravessando outras Condições. */
function conditionSources(
  nodes: Map<string, WorkflowNode>,
  edges: WorkflowEdge[],
  id: string
): WorkflowNode[] {
  const seen = new Set<string>()
  const stack = [id]
  const sources: WorkflowNode[] = []
  while (stack.length > 0) {
    const target = stack.pop() as string
    for (const edge of edges.filter((e) => e.target === target)) {
      const source = nodes.get(edge.source)
      if (!source || seen.has(source.id)) continue
      seen.add(source.id)
      if (source.type === 'condicao') stack.push(source.id)
      else if (STEP_TYPES.includes(source.type)) sources.push(source)
    }
  }
  return sources
}

function hasSessionBefore(graph: WorkflowGraph, node: WorkflowNode): boolean {
  const reverse = new Map<string, string[]>()
  for (const e of graph.edges) reverse.set(e.target, [...(reverse.get(e.target) ?? []), e.source])
  const ancestors = new Set<string>()
  const stack = [...(reverse.get(node.id) ?? [])]
  while (stack.length > 0) {
    const id = stack.pop() as string
    if (ancestors.has(id)) continue
    ancestors.add(id)
    stack.push(...(reverse.get(id) ?? []))
  }
  return graph.nodes.some(
    (n) =>
      ancestors.has(n.id) &&
      STEP_TYPES.includes(n.type) &&
      (node.type !== 'membro' || (n.type === 'membro' && n.member_id === node.member_id))
  )
}

export function validateWorkflowGraph(
  graph: WorkflowGraph,
  ctx: WorkflowGraphContext
): WorkflowIssue[] {
  const issues: WorkflowIssue[] = []
  const erro = (
    code: WorkflowIssueCode,
    message: string,
    at: Partial<WorkflowIssue> = {}
  ): void => {
    issues.push({ level: 'erro', code, message, ...at })
  }
  const aviso = (
    code: WorkflowIssueCode,
    message: string,
    at: Partial<WorkflowIssue> = {}
  ): void => {
    issues.push({ level: 'aviso', code, message, ...at })
  }
  const nodes = nodeMap(graph)

  const starts = graph.nodes.filter((n) => n.type === 'inicio')
  if (starts.length === 0) erro('inicio_ausente', 'O workflow não tem Início.')
  for (const extra of starts.slice(1)) {
    erro('inicio_repetido', 'O workflow só pode ter um Início.', { node_id: extra.id })
  }

  const valid: WorkflowEdge[] = []
  for (const edge of graph.edges) {
    const problem = structuralProblem(nodes, edge)
    if (problem) erro('ligacao_invalida', problem, { edge_id: edge.id })
    else if (valid.some((e) => sameOutput(e, edge))) {
      erro('ligacao_invalida', 'Cada saída leva a um só destino.', { edge_id: edge.id })
    } else valid.push(edge)
  }
  const adj = outgoing(valid)

  const fromStart = starts[0] ? reachable(adj, starts[0].id) : new Set<string>()
  const ids = new Set([...graph.nodes.map((n) => n.id), ...graph.nodes.map(outputKey)])
  for (const node of graph.nodes) {
    const at = { node_id: node.id }
    const name = label(node)
    if (node.type !== 'inicio' && !fromStart.has(node.id)) {
      erro('no_inalcancavel', `${name}: o Início não chega até este nó.`, at)
    }
    if (
      node.type === 'agente' &&
      (node.agent_id == null || !ctx.agentIds.includes(node.agent_id))
    ) {
      erro(
        'sem_agente',
        `${name}: escolha um agente (o anterior foi apagado ou não está disponível).`,
        at
      )
    }
    if (node.type === 'membro') {
      if (ctx.teamId === null) {
        erro('membro_em_workflow_global', `${name}: nó Membro só existe em workflow de time.`, at)
      } else if (node.member_id == null || !ctx.memberIds.includes(node.member_id)) {
        erro('membro_fora_do_time', `${name}: escolha um membro deste time.`, at)
      }
    }
    if (STEP_TYPES.includes(node.type)) {
      if (!node.prompt?.trim()) erro('prompt_vazio', `${name}: o prompt está vazio.`, at)
      if (!adj.has(node.id))
        aviso('saida_solta', `${name}: saída solta, a execução termina aqui.`, at)
      const resumes =
        node.session === 'bifurcar' || (node.session === 'continuar' && node.type !== 'membro')
      if (resumes && !hasSessionBefore({ nodes: graph.nodes, edges: valid }, node)) {
        aviso('sessao_sem_anterior', `${name}: não há passo anterior com sessão para retomar.`, at)
      }
      const output = outputProblem(node)
      if (output) erro('saida_json_invalida', `${name}: ${output}`, at)
      if (node.max_turns != null && !(Number.isInteger(node.max_turns) && node.max_turns > 0)) {
        erro(
          'max_turns_invalido',
          `${name}: o limite de turnos é um número inteiro maior que zero.`,
          at
        )
      }
    }
    if (node.type === 'condicao') {
      const problem = conditionProblem(node)
      if (problem) erro('condicao_sem_regra', `${name}: ${problem}`, at)
      const c = node.condition
      if (!problem && c?.type === 'regra' && (c.rule === 'contem' || c.rule === 'regex')) {
        for (const source of conditionSources(nodes, valid, node.id)) {
          const fields = jsonOutputFields(source)
          if (c.field && !fields?.some((f) => f.name === c.field)) {
            erro(
              'condicao_campo_inexistente',
              `${name}: lê o campo "${c.field}", que ${label(source)} não devolve em JSON. A saída "sim" nunca seria escolhida.`,
              at
            )
          } else if (!c.field && fields) {
            aviso(
              'condicao_sem_campo',
              `${name}: ${label(source)} devolve JSON e a regra lê o JSON inteiro. Escolha o campo que a Condição lê.`,
              at
            )
          }
        }
      }
    }
    if (hasBranches(node)) {
      for (const branch of ['sim', 'nao'] as const) {
        if (!valid.some((e) => e.source === node.id && e.output === branch)) {
          erro(
            node.type === 'condicao' ? 'condicao_saida_solta' : 'pergunta_saida_solta',
            `${name}: a saída ${branch === 'sim' ? 'sim' : 'não'} está solta.`,
            at
          )
        }
      }
    }
    if (node.type === 'pergunta') {
      if (!node.prompt?.trim()) erro('pergunta_vazia', `${name}: escreva a pergunta.`, at)
      if (node.ask === 'texto' && !adj.has(node.id)) {
        aviso('saida_solta', `${name}: saída solta, a execução termina depois da resposta.`, at)
      }
      if (node.deadline_minutes != null && !isDeadline(node.deadline_minutes)) {
        erro(
          'prazo_invalido',
          `${name}: o prazo vai de 1 minuto a ${MAX_QUESTION_DEADLINE_MINUTES / 1440} dias.`,
          at
        )
      }
    }
    if (node.type === 'comando') {
      const command = node.command?.trim() ?? ''
      if (!command) erro('comando_vazio', `${name}: escreva o comando.`, at)
      else if (dangerousCommand(command)) {
        aviso(
          'comando_destrutivo',
          `${name}: comando que apaga ou reescreve, a execução para aqui e pede sua confirmação.`,
          at
        )
      }
      if (node.timeout_minutes != null && !isCommandTimeout(node.timeout_minutes)) {
        erro(
          'tempo_limite_invalido',
          `${name}: o tempo limite vai de 1 a ${COMMAND_TIMEOUT_MAX_MINUTES} minutos.`,
          at
        )
      }
      const key = outputKey(node)
      if (!OUTPUT_VAR_PATTERN.test(key)) {
        erro(
          'saida_invalida',
          `${name}: o nome da saída usa só letras minúsculas, números e hífen.`,
          at
        )
      } else if (
        graph.nodes.some((n) => n.id !== node.id && (n.id === key || outputKey(n) === key))
      ) {
        erro('saida_repetida', `${name}: outro nó já usa o nome de saída ${key}.`, at)
      }
      if (!adj.has(node.id))
        aviso('saida_solta', `${name}: saída solta, a execução termina aqui.`, at)
    }
    const texts = [node.prompt ?? '', node.condition?.type === 'ia' ? node.condition.criterion : '']
    for (const ref of new Set(texts.flatMap(referencedNodeIds))) {
      if (!ids.has(ref)) {
        erro(
          'variavel_no_inexistente',
          `${name}: a variável {{no.${ref}.saida}} aponta para um nó que não existe.`,
          at
        )
      }
    }
    for (const { id, field } of texts.flatMap(referencedNodeFields)) {
      const source = nodes.get(id)
      if (source && !jsonOutputFields(source)?.some((f) => f.name === field)) {
        aviso(
          'variavel_campo_inexistente',
          `${name}: {{no.${id}.saida.${field}}} lê um campo que ${label(source)} não devolve em JSON.`,
          at
        )
      }
    }
  }

  const nodeIds = graph.nodes.map((n) => n.id)
  const withoutConditions = valid.filter(
    (e) => nodes.get(e.source)?.type !== 'condicao' && nodes.get(e.target)?.type !== 'condicao'
  )
  if (hasCycle(nodeIds, outgoing(withoutConditions))) {
    erro('ciclo_sem_condicao', 'Há um ciclo que não passa por uma Condição.')
  }
  for (const edge of valid) {
    if (edge.max_loops !== undefined && !isLoopLimit(edge.max_loops)) {
      erro('laco_sem_limite', `O limite do laço vai de 1 a ${MAX_LOOPS_LIMIT}.`, {
        edge_id: edge.id
      })
    }
  }
  if (hasCycle(nodeIds, outgoing(valid.filter((e) => e.max_loops === undefined)))) {
    erro('laco_sem_limite', 'Há um laço sem limite de repetições.')
  }

  if (!graph.nodes.some((n) => n.type === 'fim')) aviso('sem_fim', 'O workflow não tem nó Fim.')
  return issues
}

function isDeadline(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_QUESTION_DEADLINE_MINUTES
}

function isCommandTimeout(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= COMMAND_TIMEOUT_MAX_MINUTES
}

function isLoopLimit(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_LOOPS_LIMIT
}

export function hasBlockingIssues(issues: WorkflowIssue[]): boolean {
  return issues.some((i) => i.level === 'erro')
}

export interface StepResult {
  ok: boolean
  branch?: WorkflowBranch
}

export type NextStep =
  | { kind: 'no'; node_id: string; edge_id: string; loops: Record<string, number> }
  | { kind: 'fim'; result: WorkflowEndResult; node_id?: string }
  | { kind: 'pausa'; edge_id: string }

export function nextStep(
  graph: WorkflowGraph,
  nodeId: string,
  step: StepResult,
  loops: Record<string, number>
): NextStep {
  const nodes = nodeMap(graph)
  const node = nodes.get(nodeId)
  if (!node) return { kind: 'fim', result: 'falhou' }
  if (node.type === 'fim') return { kind: 'fim', result: node.result ?? 'ok', node_id: node.id }

  const isCondition = hasBranches(node)
  if (isCondition && !step.branch) return { kind: 'fim', result: 'falhou' }
  const edge = graph.edges.find(
    (e) => e.source === nodeId && (isCondition ? e.output === step.branch : !e.output)
  )
  const target = edge ? nodes.get(edge.target) : undefined
  const decided = acceptsFailure(target) || commandFeedsCondition(graph, nodeId)
  if (!step.ok && !isCondition && !decided) return { kind: 'fim', result: 'falhou' }
  if (!edge || !target) return { kind: 'fim', result: 'ok' }

  if (edge.max_loops !== undefined) {
    const done = loops[edge.id] ?? 0
    if (done >= edge.max_loops) return { kind: 'pausa', edge_id: edge.id }
    loops = { ...loops, [edge.id]: done + 1 }
  }
  if (target.type === 'fim')
    return { kind: 'fim', result: target.result ?? 'ok', node_id: target.id }
  return { kind: 'no', node_id: target.id, edge_id: edge.id, loops }
}

export interface LoopExit {
  node_id: string
  branch: WorkflowBranch
}

export function findLoopExit(graph: WorkflowGraph, edgeId: string): LoopExit | null {
  const loopEdge = graph.edges.find((e) => e.id === edgeId)
  if (!loopEdge) return null
  const nodes = nodeMap(graph)
  const back = outgoing(graph.edges.map((e) => ({ ...e, source: e.target, target: e.source })))
  const toSource = reachable(back, loopEdge.source)
  const inLoop = new Set(
    [...reachable(outgoing(graph.edges), loopEdge.target)].filter((id) => toSource.has(id))
  )
  for (const id of [loopEdge.source, ...inLoop]) {
    if (nodes.get(id)?.type !== 'condicao') continue
    const exit = graph.edges.find((e) => e.source === id && e.output && !inLoop.has(e.target))
    if (exit?.output) return { node_id: id, branch: exit.output }
  }
  return null
}

function acceptsFailure(node: WorkflowNode | undefined): boolean {
  const c = node?.type === 'condicao' ? node.condition : undefined
  return c?.type === 'regra' && (c.rule === 'falhou' || c.rule === 'deu_certo')
}

export function resolveModel(levels: {
  node?: string | null
  agent?: string | null
  task?: string | null
  workflow?: string | null
  team?: string | null
}): string | null {
  for (const m of [levels.node, levels.agent, levels.task, levels.workflow, levels.team]) {
    if (m?.trim()) return m.trim()
  }
  return null
}

export const turns = (n: number): string => `${n} ${n === 1 ? 'turno' : 'turnos'}`

/** O limite do nó vence o do time, que só vale para membro (a delegação é um nó membro). */
export function resolveMaxTurns(
  node: Pick<WorkflowNode, 'type' | 'max_turns'> | null | undefined,
  team: { max_step_turns?: number | null } | null | undefined
): number | null {
  if (!node || node.type === 'condicao') return null
  return node.max_turns || (node.type === 'membro' && team?.max_step_turns) || null
}

export const FULL_ACCESS = 'total'

interface RunDefaults {
  default_model?: string | null
  permission_mode?: string | null
}

export function effectiveRunSettings(
  workflow: RunDefaults | null | undefined,
  team?: RunDefaults | null,
  taskModel?: string | null
): { model: string | null; fullAccess: boolean } {
  return {
    model: resolveModel({
      task: taskModel,
      workflow: workflow?.default_model,
      team: team?.default_model
    }),
    fullAccess: (workflow?.permission_mode ?? team?.permission_mode) === FULL_ACCESS
  }
}

export type ResolvedSession = WorkflowStepSessionMode

export function resolveSessionMode(
  node: WorkflowNode,
  workflowMode: WorkflowSessionMode,
  memberMode?: WorkflowMemberSessionMode
): ResolvedSession {
  if (node.type === 'condicao') return 'nova'
  if (node.session && node.session !== 'padrao') return node.session
  if (node.type === 'membro') return memberMode === 'continuar' ? 'continuar' : 'nova'
  return workflowMode === 'unica' ? 'continuar' : 'nova'
}
