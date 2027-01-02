import { describe, expect, it } from 'vitest'
import { parseClaudeEvent } from '@shared/claudeStream'
import { askedNote, replyNote, resumedNote, stepNoteLine } from './stepNotes'

const at = new Date(2026, 10, 17, 16, 5)

describe('askedNote', () => {
  it('permissão: ferramenta, hora e limite do passo', () => {
    expect(
      askedNote(
        { kind: 'permissao', title: 'x', permission_tool: 'WebFetch' },
        'Designer',
        at,
        1800
      )
    ).toEqual({
      note: 'permission',
      text: 'WebFetch está fora da lista do workflow: pediu sua permissão às 16:05. O tempo esperando não conta no limite de 30 min do passo.'
    })
  })

  it('pergunta: quem perguntou e o título numa linha, cortado', () => {
    const { text } = askedNote({ kind: 'texto', title: `Ícone\n${'a'.repeat(200)}` }, null, at, 600)
    expect(text).toMatch(/^O passo perguntou às 16:05: “Ícone a+…”\. O tempo esperando/)
    expect(text).toContain('limite de 10 min')
  })
})

describe('replyNote', () => {
  const answered = { ask_state: 'respondida' as const, expired_reason: null }

  it('permissão com o processo vivo e retomada por --resume', () => {
    expect(replyNote({ ...answered, kind: 'permissao', answer: 'permitir' }).text).toBe(
      'Você permitiu. O passo seguiu.'
    )
    expect(
      replyNote({ ...answered, kind: 'permissao', answer: 'sempre' }, { session: '9be0c4d1' })
    ).toEqual({
      note: 'answered',
      text: 'Você permitiu (sempre neste workflow). O passo retomou pela sessão 9be0c4d1 (--resume).'
    })
    expect(
      replyNote({ ...answered, kind: 'permissao', answer: 'negar' }, { session: '9be0c4d1' })
    ).toEqual({
      note: 'denied',
      text: 'Você negou. O passo retomou pela sessão 9be0c4d1 (--resume) sem a ferramenta.'
    })
  })

  it('confirmar, texto e prazo vencido', () => {
    expect(replyNote({ ...answered, kind: 'confirmar', answer: 'nao' }).text).toBe(
      'Você respondeu Não. O passo seguiu.'
    )
    expect(
      replyNote({ ...answered, kind: 'texto', answer: 'Etiqueta' }, { session: null }).text
    ).toBe('Você respondeu: “Etiqueta”. O passo não retomou.')
    const expired = {
      kind: 'texto' as const,
      answer: null,
      ask_state: 'expirada' as const,
      expired_reason: 'O prazo venceu.'
    }
    expect(replyNote(expired, { session: 'abc' })).toEqual({
      note: 'expired',
      text: 'O prazo venceu. O passo não retomou.'
    })
    expect(replyNote(expired).text).toBe('O prazo venceu. O passo seguiu.')
  })
})

it('resumedNote diz quantos turnos o passo ganhou', () => {
  expect(resumedNote(40).text).toBe(
    'Você retomou o passo. Ele continua a mesma conversa, com mais 40 turnos.'
  )
  expect(resumedNote(1).text).toMatch(/com mais 1 turno\.$/)
})

describe('stepNoteLine', () => {
  it('vira uma linha que o parser do log lê como nota', () => {
    const note = replyNote({
      kind: 'confirmar',
      answer: 'sim',
      ask_state: 'respondida',
      expired_reason: null
    })
    const lines = stepNoteLine(note).split('\n')
    expect(lines[0]).toBe('')
    expect(parseClaudeEvent(JSON.parse(lines[1]))).toEqual([{ type: 'note', ...note }])
  })
})
