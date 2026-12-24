import { describe, expect, it } from 'vitest'
import type { FeedItem } from '@shared/types'
import { holdWait, parksAtEnd, QUESTION_EXPIRED, releaseWait, replyOf } from './stepWaiting'

const item = (patch: Partial<FeedItem>): FeedItem =>
  ({
    kind: 'texto',
    title: 'Qual cor?',
    body: null,
    ask_state: 'respondida',
    answer: null,
    expired_reason: null,
    ...patch
  }) as FeedItem

describe('esperas do passo', () => {
  it('duas perguntas abertas: a primeira resposta não solta o passo, a segunda solta', () => {
    const waits = new Map<number, Set<string>>()
    expect(holdWait(waits, 7, 'feed:1')).toBe(true)
    expect(holdWait(waits, 7, 'feed:2')).toBe(false)

    expect(releaseWait(waits, 7, 'feed:1')).toBe(false)
    expect(releaseWait(waits, 7, 'feed:2')).toBe(true)
    expect(waits.has(7)).toBe(false)
  })

  it('soltar uma espera que não é deste passo (ou já solta) não mexe nas outras', () => {
    const waits = new Map<number, Set<string>>()
    holdWait(waits, 7, 'feed:3')
    expect(releaseWait(waits, 7, 'feed:1')).toBe(false)
    expect(releaseWait(waits, 8, 'feed:3')).toBe(false)
    expect(releaseWait(waits, 7, 'feed:3')).toBe(true)
    expect(releaseWait(waits, 7, 'feed:3')).toBe(false)
  })

  it('passos diferentes contam separado; sub-execução e pergunta somam no mesmo passo', () => {
    const waits = new Map<number, Set<string>>()
    expect(holdWait(waits, 1, 'run:9')).toBe(true)
    expect(holdWait(waits, 2, 'feed:4')).toBe(true)
    expect(holdWait(waits, 1, 'feed:5')).toBe(false)
    expect(releaseWait(waits, 1, 'run:9')).toBe(false)
    expect(releaseWait(waits, 2, 'feed:4')).toBe(true)
    expect(releaseWait(waits, 1, 'feed:5')).toBe(true)
  })
})

describe('replyOf', () => {
  it('pergunta de texto respondida leva a resposta e o prompt com a pergunta', () => {
    const reply = replyOf(item({ answer: 'azul', body: 'Para o botão' }))
    expect(reply).toMatchObject({ answer: 'azul' })
    expect('prompt' in reply && reply.prompt).toContain('Qual cor?\nPara o botão')
    expect('prompt' in reply && reply.prompt).toContain('azul')
  })

  it('permissão respondida leva o prompt da permissão', () => {
    const reply = replyOf(
      item({
        kind: 'permissao',
        answer: 'negar',
        permission_tool: 'Bash',
        permission_input: 'npm test'
      })
    )
    expect(reply).toMatchObject({ answer: 'negar' })
    expect('prompt' in reply && reply.prompt).toContain('Entrada: npm test')
    expect('prompt' in reply && reply.prompt).toContain('O usuário negou')
  })

  it('pergunta expirada leva o motivo, ou o do prazo vencido', () => {
    expect(replyOf(item({ ask_state: 'expirada', expired_reason: 'Outro motivo.' }))).toEqual({
      expired: 'Outro motivo.'
    })
    expect(replyOf(item({ ask_state: 'expirada' }))).toEqual({ expired: QUESTION_EXPIRED })
  })
})

describe('parksAtEnd', () => {
  it('passo que ainda espera para em aguardando', () => {
    expect(parksAtEnd({ cancelled: false, stepStatus: 'aguardando', queuedReply: false })).toBe(
      true
    )
  })

  it('resposta guardada de chamada caída para o passo mesmo já rodando', () => {
    expect(parksAtEnd({ cancelled: false, stepStatus: 'rodando', queuedReply: true })).toBe(true)
  })

  it('sem espera nem resposta guardada, ou cancelado, o passo encerra', () => {
    expect(parksAtEnd({ cancelled: false, stepStatus: 'rodando', queuedReply: false })).toBe(false)
    expect(parksAtEnd({ cancelled: true, stepStatus: 'aguardando', queuedReply: true })).toBe(false)
    expect(parksAtEnd({ cancelled: false, stepStatus: undefined, queuedReply: false })).toBe(false)
  })
})
