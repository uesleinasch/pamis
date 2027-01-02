import type { StepNoteKind } from '@shared/claudeStream'
import type { FeedItem } from '@shared/types'
import { turns } from '@shared/workflowGraph'
import { isPermissionGranted } from './permissionPrompt'

export interface StepNote {
  note: StepNoteKind
  text: string
}

const QUOTE_LIMIT = 160

const clock = (at: Date): string =>
  `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`

function quote(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return `“${line.length > QUOTE_LIMIT ? `${line.slice(0, QUOTE_LIMIT - 1)}…` : line}”`
}

export function askedNote(
  question: { kind: FeedItem['kind']; title: string; permission_tool?: string | null },
  who: string | null,
  at: Date,
  timeoutSeconds: number
): StepNote {
  const wait = `O tempo esperando não conta no limite de ${Math.round(timeoutSeconds / 60)} min do passo.`
  return question.kind === 'permissao'
    ? {
        note: 'permission',
        text: `${question.permission_tool ?? 'A ferramenta'} está fora da lista do workflow: pediu sua permissão às ${clock(at)}. ${wait}`
      }
    : {
        note: 'asked',
        text: `${who ?? 'O passo'} perguntou às ${clock(at)}: ${quote(question.title)}. ${wait}`
      }
}

/** Com `resumed`, o motor só relança havendo sessão e resposta (`answerRun` em workflowEngine). */
export function replyNote(
  item: Pick<FeedItem, 'kind' | 'answer' | 'ask_state' | 'expired_reason'>,
  resumed?: { session: string | null }
): StepNote {
  const expired = item.ask_state === 'expirada'
  const next = !resumed
    ? 'O passo seguiu'
    : resumed.session && !expired
      ? `O passo retomou pela sessão ${resumed.session} (--resume)`
      : 'O passo não retomou'
  const answer = item.answer ?? ''
  if (expired) {
    return { note: 'expired', text: `${item.expired_reason ?? 'A pergunta expirou.'} ${next}.` }
  }
  if (item.kind === 'permissao') {
    return isPermissionGranted(answer)
      ? {
          note: 'answered',
          text: `Você permitiu${answer === 'sempre' ? ' (sempre neste workflow)' : ''}. ${next}.`
        }
      : { note: 'denied', text: `Você negou. ${next} sem a ferramenta.` }
  }
  const said =
    item.kind === 'confirmar' ? ` ${answer === 'sim' ? 'Sim' : 'Não'}` : `: ${quote(answer)}`
  return { note: 'answered', text: `Você respondeu${said}. ${next}.` }
}

export const resumedNote = (maxTurns: number): StepNote => ({
  note: 'resumed',
  text: `Você retomou o passo. Ele continua a mesma conversa, com mais ${turns(maxTurns)}.`
})

/** A quebra antes protege a nota de uma linha do Claude Code ainda sem fim no arquivo. */
export const stepNoteLine = (note: StepNote, at = new Date()): string =>
  `\n${JSON.stringify({ type: 'pamis', ...note, timestamp: at.toISOString() })}\n`
