import type { FeedItem } from '@shared/types'
import { permissionReplyPrompt } from './permissionPrompt'
import { stepReplyPrompt, type EngineReply } from './workflowEngine'

export const QUESTION_EXPIRED = 'O prazo da pergunta venceu sem resposta.'

/** Abre a espera `key` do passo (pergunta no Feed, sub-execução aguardando); true se é a primeira. */
export function holdWait(waits: Map<number, Set<string>>, stepId: number, key: string): boolean {
  const open = waits.get(stepId) ?? new Set<string>()
  waits.set(stepId, open.add(key))
  return open.size === 1
}

/** Fecha a espera `key` do passo; true se ela estava aberta e era a última (o passo volta a rodar). */
export function releaseWait(waits: Map<number, Set<string>>, stepId: number, key: string): boolean {
  const open = waits.get(stepId)
  if (!open?.delete(key) || open.size > 0) return false
  waits.delete(stepId)
  return true
}

/** O que a pergunta respondida (ou expirada) leva ao passo que a fez. */
export function replyOf(item: FeedItem): EngineReply {
  if (item.answer === null) return { expired: item.expired_reason ?? QUESTION_EXPIRED }
  return {
    answer: item.answer,
    prompt:
      item.kind === 'permissao'
        ? permissionReplyPrompt(item)
        : stepReplyPrompt([item.title, item.body].filter(Boolean).join('\n'), item.answer)
  }
}

/**
 * Fim do processo do passo do grafo: ele para em aguardando (e retoma por --resume) se ainda espera
 * algo ou se uma resposta chegou depois de a chamada que a esperava cair.
 */
export function parksAtEnd(end: {
  cancelled: boolean
  stepStatus: string | undefined
  queuedReply: boolean
}): boolean {
  return !end.cancelled && (end.stepStatus === 'aguardando' || end.queuedReply)
}

/** Prompt do passo retomado por --resume depois de parar no limite de turnos. */
export const turnsResumePrompt = (): string =>
  'Você parou no limite de turnos. Continue de onde parou e entregue a resposta final.'

/**
 * Espera de uma delegação antes de a chamada voltar sem o resultado e o passo estacionar: abaixo da
 * janela de 1 h do cache do prompt, para o fim da vez do delegador ainda ler o cache.
 */
export const DELEGATION_PARK_MS = 50 * 60_000

export interface DelegationReply {
  step_id: number
  role: string
  ok: boolean
  output: string | null
  error: string | null
}

/** O que a chamada delegate_to_member diz ao delegador quando a delegação segue sem ela. */
export const delegationParkedMessage = (role: string): string =>
  `${role} ainda está trabalhando. Se não há mais nada a fazer sem o resultado, encerre a sua vez agora com uma frase curta: o processo termina e você volta nesta mesma sessão com o resultado de cada delegação quando todas acabarem.`

/**
 * Fim do processo de um passo com delegações estacionadas: ele volta por --resume com o resultado
 * só se terminou bem e nada o parou; senão as delegações são canceladas.
 */
export function resumesAfterDelegations(end: {
  ok: boolean
  aborted: boolean
  parked: number
}): boolean {
  return end.parked > 0 && end.ok && !end.aborted
}

/** Prompt do passo retomado por --resume depois de todas as delegações estacionadas terminarem. */
export function delegationReplyPrompt(replies: DelegationReply[]): string {
  return [
    'Você delegou, encerrou a sua vez enquanto esperava e as delegações terminaram.',
    ...replies.map((r) =>
      [
        `### ${r.role} (passo ${r.step_id}): ${r.ok ? 'concluiu' : 'não concluiu'}`,
        r.output ? `Saída:\n${r.output}` : null,
        r.error ? `Erro: ${r.error}` : null
      ]
        .filter((line) => line !== null)
        .join('\n')
    ),
    'Continue o trabalho a partir destes resultados.'
  ].join('\n\n')
}
