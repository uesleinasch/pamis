import { directReports, type OrgMember } from '@shared/teamTree'

export const DELIVER_WHAT_YOU_HAVE = 'Entregue o resultado com o que você tem.'
export const BUDGET_WARNING_RATIO = 0.8

export interface DelegationLimits {
  max_delegation_depth: number
  max_delegations_per_run: number
}

export interface DelegationUsage {
  /** Profundidade do passo que pede: 0 = nó do grafo. */
  depth: number
  delegations: number
  remainingUsd: number | null
  busy?: boolean
  /** O passo rodou sem a tool (pode delegar desligado ou último nível). */
  blocked?: boolean
}

export interface ReportMember extends OrgMember {
  role: string
}

const refuse = (reason: string): string => `${reason} ${DELIVER_WHAT_YOU_HAVE}`

/** No último nível permitido o passo roda sem a tool de delegação. */
export function canDelegateBelow(depth: number, limits: DelegationLimits): boolean {
  return depth < limits.max_delegation_depth
}

export function findReport<T extends ReportMember>(
  members: T[],
  fromId: number,
  ref: number | string
): T | undefined {
  const reports = directReports(members, fromId)
  if (typeof ref === 'number') return reports.find((m) => m.id === ref)
  const wanted = ref.trim().toLowerCase()
  if (/^\d+$/.test(wanted)) return reports.find((m) => m.id === Number(wanted))
  return reports.find((m) => m.role.trim().toLowerCase() === wanted)
}

function limitRefusal(limits: DelegationLimits, usage: DelegationUsage): string | null {
  if (usage.busy) return refuse('Uma delegação por vez: espere a resposta da anterior.')
  if (!canDelegateBelow(usage.depth, limits)) {
    return refuse(`O time permite no máximo ${limits.max_delegation_depth} saltos de delegação.`)
  }
  if (usage.delegations >= limits.max_delegations_per_run) {
    return refuse(`A execução chegou ao limite de delegações (${limits.max_delegations_per_run}).`)
  }
  if (usage.remainingUsd !== null && usage.remainingUsd <= 0) {
    return refuse('O teto de gasto da execução acabou.')
  }
  return null
}

/** Motivo da recusa de `delegate_to_member`, ou null quando pode. */
export function delegationRefusal(
  members: ReportMember[],
  fromId: number | null,
  ref: number | string,
  limits: DelegationLimits,
  usage: DelegationUsage
): string | null {
  if (fromId === null) return refuse('Só um membro de time pode delegar.')
  if (usage.blocked) return refuse('Este passo roda sem delegação.')
  if (!findReport(members, fromId, ref)) {
    const names = directReports(members, fromId).map((m) => `${m.role} (membro ${m.id})`)
    return refuse(
      names.length
        ? `"${ref}" não é subordinado direto seu. Você pode delegar a: ${names.join(', ')}.`
        : 'Você não tem subordinados diretos.'
    )
  }
  return limitRefusal(limits, usage)
}

/** Motivo da recusa de `run_workflow` com o token do passo, ou null quando pode. */
export function subRunRefusal(
  memberWorkflowIds: number[] | null,
  workflowId: number,
  limits: DelegationLimits,
  usage: DelegationUsage
): string | null {
  if (memberWorkflowIds === null) return refuse('Só um membro de time pode rodar um workflow.')
  if (!memberWorkflowIds.includes(workflowId)) {
    return refuse(
      memberWorkflowIds.length
        ? `O workflow ${workflowId} não está na sua lista. Seus workflows: ${memberWorkflowIds.join(', ')}.`
        : 'Você não tem workflows na sua lista.'
    )
  }
  return limitRefusal(limits, usage)
}

/** true quando o gasto acaba de passar de 80% do teto da execução. */
export function crossedBudgetWarning(
  budgetUsd: number | null,
  before: number,
  after: number
): boolean {
  if (budgetUsd === null || budgetUsd <= 0) return false
  const mark = budgetUsd * BUDGET_WARNING_RATIO
  return before < mark && after >= mark
}
