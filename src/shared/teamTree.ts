import type { MemberSupportAgent, TeamMember } from './types'

export const CHAIN_BROKEN = 'Cadeia interrompida: uma execução anterior da cadeia não terminou bem.'
export const BLOCKED_FOR_TEAM =
  'Tarefa bloqueada por dependências não concluídas: foi recusada e não entrou na fila do time.'

export const TEAM_NEEDS_MODEL =
  'O time precisa de um modelo padrão, com a versão (ex.: Sonnet 5.6).'

export function teamModelRefusal(
  team: { name: string; default_model: string | null } | null | undefined
): string | null {
  if (!team || team.default_model?.trim()) return null
  return `O time ${team.name} está sem modelo. Escolha o modelo padrão na Configuração do time.`
}

export const TEAM_DEFAULT_LIMITS = {
  max_delegation_depth: 3,
  max_delegations_per_run: 10,
  run_budget_usd: 5,
  max_step_turns: null as number | null
}

export interface OrgMember {
  id: number
  team_id: number
  reports_to_member_id: number | null
}

export function teamLeader<T extends OrgMember>(members: T[], teamId: number): T | undefined {
  return members.find((m) => m.team_id === teamId && m.reports_to_member_id === null)
}

export function directReports<T extends OrgMember>(members: T[], id: number): T[] {
  return members.filter((m) => m.reports_to_member_id === id)
}

function bossChain(members: OrgMember[], id: number): number[] {
  const byId = new Map(members.map((m) => [m.id, m]))
  const chain: number[] = []
  let current = byId.get(id)?.reports_to_member_id ?? null
  while (current !== null && !chain.includes(current)) {
    chain.push(current)
    current = byId.get(current)?.reports_to_member_id ?? null
  }
  return chain
}

/** 0 = líder. */
export function memberDepth(members: OrgMember[], id: number): number {
  return bossChain(members, id).length
}

export function canDelegateTo(members: OrgMember[], fromId: number, toId: number): boolean {
  return members.some((m) => m.id === toId && m.reports_to_member_id === fromId)
}

/** Devolve o motivo da recusa, ou null. `member.id` é null para membro novo. */
export function checkReportsTo(
  members: OrgMember[],
  member: { id: number | null; team_id: number },
  reportsTo: number | null
): string | null {
  if (reportsTo === null) return null
  const boss = members.find((m) => m.id === reportsTo)
  if (!boss) return 'Chefe não encontrado.'
  if (boss.team_id !== member.team_id) return 'O chefe precisa ser do mesmo time.'
  if (
    member.id !== null &&
    (reportsTo === member.id || bossChain(members, reportsTo).includes(member.id))
  ) {
    return 'Ligação recusada: fecharia um ciclo no organograma.'
  }
  return null
}

/** Ao apagar, os subordinados passam ao chefe do membro; o líder com subordinados não sai. */
export function checkMemberRemoval(members: OrgMember[], id: number): string | null {
  const member = members.find((m) => m.id === id)
  if (!member) return 'Membro não encontrado.'
  if (member.reports_to_member_id === null && directReports(members, id).length > 0) {
    return 'O líder tem subordinados: promova outro membro a líder antes de apagar.'
  }
  return null
}

/** Quem não responde a ninguém é líder do próprio ramo: pode haver mais de um. */
export function teamLeaders<T extends OrgMember>(members: T[]): T[] {
  return members.filter((m) => m.reports_to_member_id === null)
}

type PlacedMember = OrgMember & { pos_x: number; pos_y: number }

const ORG_STEP = { x: 280, y: 200 }

/** Membro criado sem posição: abaixo do chefe, à direita dos irmãos; sem chefe, ao lado dos líderes. */
export function newMemberPosition(
  members: PlacedMember[],
  bossId: number | null
): { pos_x: number; pos_y: number } {
  const boss = members.find((m) => m.id === bossId)
  const row = boss ? directReports(members, boss.id) : teamLeaders(members)
  const y = boss ? boss.pos_y + ORG_STEP.y : (row[0]?.pos_y ?? 0)
  if (row.length === 0) return { pos_x: boss?.pos_x ?? 0, pos_y: y }
  return { pos_x: Math.max(...row.map((m) => m.pos_x)) + ORG_STEP.x, pos_y: y }
}

/** O organograma inteiro: ao menos um líder, todo chefe no mesmo time e nenhum ciclo. */
export function checkOrg(members: OrgMember[]): string | null {
  if (members.length === 0) return null
  const roots = new Set(teamLeaders(members).map((m) => m.id))
  if (roots.size === 0) return 'O time não tem líder: use Tornar líder em um membro.'
  const ids = new Set(members.map((m) => m.id))
  if (members.some((m) => m.reports_to_member_id !== null && !ids.has(m.reports_to_member_id)))
    return 'Chefe não encontrado.'
  for (const m of members) {
    const chain = bossChain(members, m.id)
    if (!roots.has(m.id) && !roots.has(chain[chain.length - 1]))
      return 'Ligação recusada: fecharia um ciclo no organograma.'
  }
  return null
}

export const MAX_SUPPORT_AGENTS = 8
export const MAX_WHEN_TO_USE = 300

export function checkSupportAgents(
  agentId: number | null,
  support: MemberSupportAgent[],
  visibleAgentIds: number[]
): string | null {
  const ids = support.map((s) => s.agent_id)
  if (new Set(ids).size !== ids.length) return 'O agente já está na lista de apoio.'
  if (agentId !== null && ids.includes(agentId)) return 'O agente principal não entra como apoio.'
  if (ids.some((id) => !visibleAgentIds.includes(id)))
    return 'Agente de outro time não pode ser apoio.'
  if (ids.length > MAX_SUPPORT_AGENTS)
    return `No máximo ${MAX_SUPPORT_AGENTS} agentes de apoio por membro.`
  return null
}

export function normalizeWhenToUse(text: string): string {
  return text.trim().slice(0, MAX_WHEN_TO_USE)
}

type IdentityMember = Pick<TeamMember, 'id' | 'role' | 'responsibility'> &
  Partial<Pick<TeamMember, 'iterative'>>

export const ITERATIVE_INSTRUCTION =
  'Se faltar uma decisão que só o usuário pode tomar, pergunte com `ask_user` e espere a resposta; no resto, decida e siga.'

export const DELEGATION_RULE_INSTRUCTION =
  'Faça você mesmo o que cabe em poucos passos (ler, decidir, mudança pequena). Delegue parte grande e independente, uma entrega por delegação, que o membro feche em cerca de 40 turnos; trabalho maior vira duas ou mais delegações em sequência ao mesmo membro, que recebe o resumo do que já entregou. Na instrução, diga o objetivo, os arquivos ou a área, o que já foi decidido, o que não mexer, como provar que ficou pronto e o formato da resposta. Peça resposta curta: o que mudou, arquivos, checagem rodada e pendências. Não delegue de volta o que o membro acabou de devolver só para conferir: confira você.'

export const LEAD_CHECK_INSTRUCTION =
  'Checagem pesada (suíte inteira de testes, e2e, build completo) roda uma vez por rodada, depois que todos entregarem: faça você ou peça a um só membro, e não entregue sem ela quando houver código mudado. Ao delegar, peça a cada um só a checagem da parte dele.'

export const REPORT_CHECK_INSTRUCTION =
  'Quando o trabalho vier do seu chefe, rode só a checagem que prova a sua parte (os testes do que você mudou) e diga o que rodou e o que não rodou. A checagem pesada fica para o fim da rodada, a não ser que ele peça a você.'

export const TOOLSET_INSTRUCTION =
  'Rode checagens (typecheck, testes, lint, build) com `pamis-check <comando>` e resuma o diff com `pamis-diff`: voltam só os erros e os números.'

export const LONG_STEP_INSTRUCTION =
  'Quando o trabalho passar do que foi pedido ou ficar longo, entregue o que está pronto com a lista do que falta, em vez de seguir numa sessão só.'

export const HELPER_AGENTS_INSTRUCTION =
  'Agentes de apoio da Pamis, em Haiku e só de leitura: pamis-coletor para busca e leitura com alvo claro (achar arquivos, ler trechos, grep) e pamis-resumidor para resumir diff, log ou saída longa que você já tem em arquivo ou no texto. Chame pela tool Agent com run_in_background false quando isso poupar seu contexto. Decisão, código e revisão ficam com você: não os passe a eles.'

export function memberIdentity(
  ctx: {
    member: IdentityMember
    teamName: string
    boss: IdentityMember | null
    reports: IdentityMember[]
    support?: { handle: string; name: string; whenToUse: string }[]
  },
  delegate: boolean,
  { toolset = true, helpers = true }: { toolset?: boolean; helpers?: boolean } = {}
): string {
  const { member, teamName, boss, reports, support = [] } = ctx
  const lines = [`Você é ${member.role} do time ${teamName}.`]
  if (member.responsibility.trim())
    lines.push(`Sua responsabilidade: ${member.responsibility.trim()}`)
  lines.push(boss ? `Você responde a ${boss.role}.` : 'Você é o líder do time.')
  if (delegate) {
    lines.push('Abaixo de você:')
    for (const r of reports) {
      const resp = r.responsibility.trim()
      lines.push(`- ${r.role} (membro ${r.id})${resp ? `: ${resp}` : ''}`)
    }
    lines.push(
      'Para passar trabalho a um deles use `delegate_to_member`. Se não precisar, entregue a resposta.',
      DELEGATION_RULE_INSTRUCTION,
      LEAD_CHECK_INSTRUCTION
    )
  }
  if (boss) lines.push(REPORT_CHECK_INSTRUCTION)
  if (toolset) lines.push(TOOLSET_INSTRUCTION)
  lines.push(LONG_STEP_INSTRUCTION)
  if (helpers) lines.push(HELPER_AGENTS_INSTRUCTION)
  if (member.iterative) lines.push(ITERATIVE_INSTRUCTION)
  if (support.length > 0) {
    lines.push('Seus agentes de apoio:')
    for (const s of support) {
      const when = s.whenToUse.trim()
      lines.push(`- ${s.handle} (${s.name})${when ? `: ${when}` : ''}`)
    }
    lines.push(
      'Para usar um deles chame a tool Agent com subagent_type igual ao nome antes dos parênteses e run_in_background false. Escolha pelo que cada um faz; se nenhum servir, faça você mesmo.'
    )
  }
  return lines.join('\n')
}
