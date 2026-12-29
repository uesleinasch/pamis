import type { FeedItem, FeedKind, FeedOrigin, FeedState } from './types'

export const FEED_ORIGINS: readonly FeedOrigin[] = [
  'workflow',
  'time',
  'prazo',
  'integracao',
  'mcp',
  'sistema'
]

export const FEED_STATES: readonly FeedState[] = [
  'nao_lido',
  'lido',
  'aguardando',
  'respondida',
  'expirada'
]

export const FEED_RETENTION_DAYS = 30
export const FEED_ANSWER_LIMIT = 4000

export const FEED_CHOICES: Partial<Record<FeedKind, readonly string[]>> = {
  confirmar: ['sim', 'nao'],
  permissao: ['permitir', 'negar', 'sempre']
}

export const isFeedQuestion = (kind: FeedKind): boolean => kind !== 'informativo'

/** Resposta que o auto mode da execução dá sozinho; null espera o usuário. */
export function autoModeAnswer(item: Pick<FeedItem, 'kind' | 'permission_rule'>): string | null {
  if (item.kind === 'confirmar') return 'sim'
  // Permissão sem regra é o comando destrutivo (askPermission): pede toda vez, também no auto mode.
  if (item.kind === 'permissao' && item.permission_rule) return 'permitir'
  return null
}

export const isFeedDeletable = (item: Pick<FeedItem, 'ask_state' | 'run_id'>): boolean =>
  !(item.ask_state === 'aguardando' && item.run_id !== null)

export function feedAnswerError(kind: FeedKind, answer: string): string | null {
  if (!isFeedQuestion(kind)) return 'Este item do Feed não é uma pergunta.'
  const choices = FEED_CHOICES[kind]
  if (choices) {
    return choices.includes(answer) ? null : `Resposta inválida; use ${choices.join(', ')}.`
  }
  const text = answer.trim()
  if (!text) return 'A resposta não pode ser vazia.'
  return text.length > FEED_ANSWER_LIMIT
    ? `A resposta passa de ${FEED_ANSWER_LIMIT} caracteres.`
    : null
}
