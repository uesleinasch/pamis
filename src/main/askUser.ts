import type { FeedItem, TeamMember } from '@shared/types'

export const ASK_USER_TOOL = 'ask_user'

export interface AskUserReply {
  state: 'respondida' | 'expirada' | 'sem_resposta'
  answer: string | null
  message: string
}

export function askUserRefusal(member: Pick<TeamMember, 'iterative'> | undefined): string | null {
  if (!member) return 'ask_user é só para membro de time.'
  if (!member.iterative)
    return 'O modo iterativo deste membro está desligado: decida sozinho e siga.'
  return null
}

export function askUserReply(item: FeedItem | null): AskUserReply {
  if (item?.ask_state === 'respondida') {
    return {
      state: 'respondida',
      answer: item.answer,
      message:
        item.kind === 'confirmar'
          ? `O usuário respondeu ${item.answer === 'sim' ? 'sim' : 'não'}.`
          : 'O usuário respondeu.'
    }
  }
  if (item?.ask_state === 'expirada') {
    return {
      state: 'expirada',
      answer: null,
      message: `A pergunta expirou sem resposta${item.expired_reason ? `: ${item.expired_reason}.` : '.'} Decida sozinho e siga.`
    }
  }
  return {
    state: 'sem_resposta',
    answer: null,
    message: 'A pergunta ficou sem resposta. Decida sozinho e siga.'
  }
}
