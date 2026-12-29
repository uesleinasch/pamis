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
