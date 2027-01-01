import type {
  ProjectDelivery,
  ProjectDeliveryPreview,
  ProjectDeliveryTask,
  ProjectStatus,
  ResumeProjectDeliveryOptions,
  WorkflowRunStatus
} from '@shared/types'
import { formatUsd } from '@renderer/components/workflow/workflowCentral'

export const DELIVERY_ANCHOR = 'ct-project-delivery'
export const DELIVERY_STUCK_ID = 'ct-delivery-stuck'
export const DELIVERY_MAX_TASKS = 50
export const DELIVERY_RECENT_ROWS = 5
const NEAR_BUDGET = 0.8

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export const isDeliveryOpen = (delivery: Pick<ProjectDelivery, 'status'> | null): boolean =>
  !!delivery && ['ativa', 'aguardando', 'pausada'].includes(delivery.status)

export function deliveryBlock(status: ProjectStatus, hasOpenDelivery: boolean): string | null {
  if (status !== 'active') return 'Só dá para entregar projeto ativo. Mude o status para Ativo.'
  return hasOpenDelivery
    ? 'Este projeto já tem uma entrega aberta. Encerre-a para entregar de novo.'
    : null
}

export const openDeliveryProjects = (deliveries: readonly ProjectDelivery[]): Set<number> =>
  new Set(deliveries.filter(isDeliveryOpen).map((d) => d.project_id))

export const deliveryRoute = (projectId: number): string => `/project/${projectId}?entrega=1`

export const deliveredMessage = (target: { kind: 'team' | 'workflow'; name: string }): string =>
  `Projeto entregue ${target.kind === 'team' ? 'ao time' : 'ao workflow'} ${target.name}.`

export interface DeliverModalView {
  refusal: string | null
  summary: string
  planOn: boolean
  nothing: boolean
  fullAccess: boolean
  overLimit: boolean
  button: string
  canSend: boolean
}

/** `plan` é a escolha do usuário; null segue o padrão: ligado quando nenhuma tarefa entra. */
export function modalView(
  preview: ProjectDeliveryPreview | null,
  plan: boolean | null,
  ack: boolean
): DeliverModalView {
  const ready = preview && !preview.refusal ? preview : null
  const n = ready?.tasks.length ?? 0
  const waiting = ready?.waiting.length ?? 0
  const skipped = ready?.skipped.length ?? 0
  const planOn = ready ? (plan ?? n === 0) : false
  const nothing = !!ready && !planOn && n === 0 && waiting === 0
  const fullAccess = !!ready && ready.full_access_dirs.length > 0
  return {
    refusal: preview?.refusal ?? null,
    summary: ready
      ? [
          n === 1 ? '1 tarefa entra' : `${n} tarefas entram`,
          waiting > 0 &&
            (waiting === 1 ? '1 espera ser liberada' : `${waiting} esperam ser liberadas`),
          skipped > 0 && (skipped === 1 ? '1 fica de fora' : `${skipped} ficam de fora`)
        ]
          .filter(Boolean)
          .join(' · ')
      : '',
    planOn,
    nothing,
    fullAccess,
    overLimit: n > DELIVERY_MAX_TASKS,
    button: planOn
      ? 'Planejar e entregar'
      : n > 0 && n <= DELIVERY_MAX_TASKS
        ? `Entregar ${plural(n, 'tarefa', 'tarefas')}`
        : 'Entregar projeto',
    canSend: !!ready && !nothing && (!fullAccess || ack)
  }
}

export type DeliveryAction = 'pausar' | 'continuar' | 'repetir' | 'pular' | 'encerrar' | 'entregar'

export type DeliveryAlert =
  | { kind: 'aguardando' | 'pausada'; title: string; text: string | null }
  | {
      kind: 'pasta' | 'falha'
      title: string
      text: string | null
      dirsLabel: string
      dirs: string[]
    }
  | { kind: 'execucao'; title: string; action: 'Responder' | 'Resolver'; runId: number }

export interface DeliveryCardView {
  open: boolean
  current: ProjectDeliveryTask | null
  currentLabel: 'Na vez' | 'Terminando'
  runState: WorkflowRunStatus
  tried: ProjectDeliveryTask[]
  done: number
  percent: number
  alert: DeliveryAlert | null
  actions: DeliveryAction[]
  stuck: string | null
  showBudget: boolean
  note: string | null
  endedLabel: 'Concluída em' | 'Encerrada em' | null
}

const taskRef = (task: ProjectDeliveryTask): string =>
  task.task_id !== null ? `#${task.task_id}` : `“${task.task_name}”`

export const budgetIsLow = (
  delivery: Pick<ProjectDelivery, 'status' | 'pause_kind' | 'cost_usd'>,
  budget: number | null
): boolean =>
  delivery.status === 'pausada' &&
  (delivery.pause_kind === 'teto' || delivery.pause_kind === 'falha') &&
  budget !== null &&
  budget <= delivery.cost_usd

/**
 * `runStatus` é o status da execução da tarefa da vez (null sem execução). `draft.budget` é o teto
 * no campo: undefined enquanto o usuário não mexeu, quando vale o teto atual da entrega.
 */
export function cardView(
  delivery: ProjectDelivery,
  runStatus: WorkflowRunStatus | null,
  draft: { budget?: number | null; ack?: boolean } = {},
  projectActive = true
): DeliveryCardView {
  const { tasks, status } = delivery
  const open = isDeliveryOpen(delivery)
  const current = tasks.find((t) => t.result === 'andando') ?? null
  const runState: WorkflowRunStatus = current?.run_id != null && runStatus ? runStatus : 'fila'
  const pause = status === 'pausada' ? delivery.pause_kind : null
  const last = tasks.at(-1) ?? null
  const budget = draft.budget === undefined ? delivery.budget_usd : draft.budget
  const settled = tasks.filter((t) => t !== current)
  const total = tasks.length + delivery.remaining
  const dirs = {
    dirsLabel:
      delivery.pending_dirs.length === 1
        ? 'A tarefa roda nesta pasta:'
        : 'As tarefas rodam nestas pastas:',
    dirs: delivery.pending_dirs
  }
  const needsAck = delivery.pending_dirs.length > 0 && !draft.ack

  let alert: DeliveryAlert | null = null
  if (status === 'aguardando')
    alert = { kind: 'aguardando', title: 'Esperando tarefas', text: delivery.reason }
  else if (pause === 'falha')
    alert = {
      kind: 'falha',
      title: last
        ? `A tarefa ${taskRef(last)} ${last.result === 'falhou' ? 'falhou' : 'foi cancelada'}`
        : 'Entrega pausada',
      text: delivery.reason,
      ...dirs
    }
  else if (pause === 'pasta')
    alert = {
      kind: 'pasta',
      title: 'Entrega pausada',
      text: delivery.reason,
      ...dirs
    }
  else if (status === 'pausada')
    alert = {
      kind: 'pausada',
      title: pause === 'usuario' ? 'Pausada por você' : 'Entrega pausada',
      text:
        pause !== 'usuario'
          ? delivery.reason
          : current
            ? 'A tarefa em curso termina. A próxima só começa quando você continuar.'
            : 'A próxima tarefa só começa quando você continuar.'
    }
  else if (
    status === 'ativa' &&
    current?.run_id != null &&
    (runState === 'aguardando' || runState === 'pausada')
  )
    alert =
      runState === 'aguardando'
        ? {
            kind: 'execucao',
            title: `A execução #${current.run_id} espera sua resposta`,
            action: 'Responder',
            runId: current.run_id
          }
        : {
            kind: 'execucao',
            title: `A execução #${current.run_id} pausou`,
            action: 'Resolver',
            runId: current.run_id
          }

  const stuck =
    pause !== null && pause !== 'limite' && !projectActive
      ? `Para ${pause === 'falha' ? 'tentar de novo' : 'continuar'}, mude o status do projeto para Ativo.`
      : budgetIsLow(delivery, budget)
        ? `Para ${pause === 'falha' ? 'tentar de novo' : 'continuar'}, informe um teto maior que ${formatUsd(delivery.cost_usd)} ou deixe vazio para seguir sem teto.`
        : pause === 'limite'
          ? 'Limite de 50 tarefas atingido. Para seguir, encerre e entregue de novo: as já entregues não rodam outra vez.'
          : pause === 'pasta' && !draft.ack
            ? 'Para continuar, confirme o acesso total.'
            : pause === 'falha' && needsAck
              ? 'Para tentar de novo, confirme o acesso total.'
              : null

  return {
    open,
    current,
    currentLabel: status === 'encerrada' ? 'Terminando' : 'Na vez',
    runState,
    tried: [...settled].reverse(),
    done: tasks.filter((t) => t.result === 'ok').length,
    percent: total ? Math.round((settled.length / total) * 100) : 0,
    alert,
    actions: !open
      ? ['entregar']
      : pause === 'falha'
        ? ['repetir', 'pular', 'encerrar']
        : status === 'pausada'
          ? ['continuar', 'encerrar']
          : ['pausar', 'encerrar'],
    stuck,
    showBudget: pause === 'teto' || budgetIsLow(delivery, delivery.budget_usd),
    note:
      status === 'concluida'
        ? 'O status do projeto não mudou. Confira o resultado e conclua o projeto quando quiser.'
        : null,
    endedLabel:
      status === 'concluida' ? 'Concluída em' : status === 'encerrada' ? 'Encerrada em' : null
  }
}

export function resumeOptions(
  delivery: Pick<
    ProjectDelivery,
    'status' | 'pause_kind' | 'pending_dirs' | 'budget_usd' | 'cost_usd'
  >,
  budget: number | null,
  ack: boolean
): ResumeProjectDeliveryOptions | undefined {
  if (delivery.pause_kind === 'teto') return { budget_usd: budget }
  const failed = delivery.pause_kind === 'falha'
  const asksDirs = delivery.pause_kind === 'pasta' || (failed && delivery.pending_dirs.length > 0)
  const options: ResumeProjectDeliveryOptions = {
    ...(failed && budgetIsLow(delivery, delivery.budget_usd) && { budget_usd: budget }),
    ...(asksDirs && ack && { confirmed_dirs: delivery.pending_dirs })
  }
  return Object.keys(options).length > 0 ? options : undefined
}

export const retryStarted = (delivery: Pick<ProjectDelivery, 'status'>): boolean =>
  delivery.status !== 'pausada'

export function spendView(delivery: Pick<ProjectDelivery, 'cost_usd' | 'budget_usd'>): {
  text: string
  noBudget: boolean
  near: boolean
} {
  const { cost_usd, budget_usd } = delivery
  return budget_usd === null
    ? { text: formatUsd(cost_usd), noBudget: true, near: false }
    : {
        text: `${formatUsd(cost_usd)} de ${formatUsd(budget_usd)}`,
        noBudget: false,
        near: cost_usd >= budget_usd * NEAR_BUDGET
      }
}

export function stopWarning(
  delivery: ProjectDelivery,
  runStatus: WorkflowRunStatus | null
): string {
  const { current, runState } = cardView(delivery, runStatus)
  const now = !current
    ? ''
    : runState === 'fila' || current.run_id === null
      ? `A tarefa ${taskRef(current)} sai da fila. `
      : `A execução #${current.run_id}, em andamento, termina e fica no histórico. `
  return (
    now +
    (delivery.remaining
      ? `${plural(delivery.remaining, 'tarefa restante fica', 'tarefas restantes ficam')} no projeto, sem rodar.`
      : 'As tarefas ficam no projeto, como estão.')
  )
}

export function headerNotice(
  delivery: ProjectDelivery | null,
  runStatus: WorkflowRunStatus | null
): 'Entrega pausada' | 'A entrega espera você' | null {
  if (!delivery) return null
  if (delivery.status === 'pausada') return 'Entrega pausada'
  return cardView(delivery, runStatus).alert?.kind === 'execucao' ? 'A entrega espera você' : null
}

export function teamDeliveryLine(delivery: ProjectDelivery): {
  now: { id: number | null; name: string } | null
  text: string | null
  counts: string
} {
  const current = delivery.tasks.find((t) => t.result === 'andando')
  const done = delivery.tasks.filter((t) => t.result === 'ok').length
  return {
    now: current ? { id: current.task_id, name: current.task_name } : null,
    text: current ? null : (delivery.reason ?? 'Pausada por você.'),
    counts: `${plural(done, 'feita', 'feitas')} · ${plural(delivery.remaining, 'restante', 'restantes')}`
  }
}

export const deliveriesNotice = (open: number): string | null =>
  open > 0
    ? `${plural(open, 'entrega de projeto está aberta', 'entregas de projeto estão abertas')} (encerre no projeto)`
    : null
