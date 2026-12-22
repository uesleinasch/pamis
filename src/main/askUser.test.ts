import { describe, expect, it } from 'vitest'
import type { FeedItem } from '@shared/types'
import { askUserRefusal, askUserReply } from './askUser'

const item = (over: Partial<FeedItem>): FeedItem =>
  ({
    kind: 'confirmar',
    ask_state: 'aguardando',
    answer: null,
    expired_reason: null,
    ...over
  }) as FeedItem

describe('askUserRefusal', () => {
  it('recusa fora de membro e com o modo desligado', () => {
    expect(askUserRefusal(undefined)).toMatch(/membro de time/)
    expect(askUserRefusal({ iterative: false })).toMatch(/desligado/)
    expect(askUserRefusal({ iterative: true })).toBeNull()
  })
})

describe('askUserReply', () => {
  it('devolve a resposta de confirmar e de texto', () => {
    expect(askUserReply(item({ ask_state: 'respondida', answer: 'nao' }))).toEqual({
      state: 'respondida',
      answer: 'nao',
      message: 'O usuário respondeu não.'
    })
    expect(
      askUserReply(item({ kind: 'texto', ask_state: 'respondida', answer: 'Azul' }))
    ).toMatchObject({ state: 'respondida', answer: 'Azul' })
  })

  it('expirada ou sem resposta manda decidir sozinho', () => {
    expect(
      askUserReply(item({ ask_state: 'expirada', expired_reason: 'prazo do passo' }))
    ).toMatchObject({
      state: 'expirada',
      answer: null,
      message: expect.stringMatching(/prazo do passo\. Decida sozinho/)
    })
    expect(askUserReply(null)).toMatchObject({ state: 'sem_resposta', answer: null })
  })
})
