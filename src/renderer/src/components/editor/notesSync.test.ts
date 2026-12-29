import { describe, expect, it } from 'vitest'
import { SENT_MEMORY, rememberSent, remoteAction } from './notesSync'

describe('remoteAction', () => {
  it('ignora o conteúdo de que o editor partiu', () => {
    expect(remoteAction('a', 'a', [], true)).toBe('ignore')
  })

  it('ignora um envio do próprio editor que chega atrasado pela releitura', () => {
    expect(remoteAction('a', 'b', ['a', 'b'], false)).toBe('ignore')
  })

  it('recarrega a escrita de fora quando não há edição pendente', () => {
    expect(remoteAction('agente', 'a', ['a'], false)).toBe('reload')
    expect(remoteAction('agente', null, [], false)).toBe('reload')
  })

  it('não sobrescreve a edição pendente: vira conflito', () => {
    expect(remoteAction('agente', 'a', ['a'], true)).toBe('conflict')
  })
})

describe('rememberSent', () => {
  it('guarda só os últimos envios, sem repetir', () => {
    let sent: string[] = []
    for (let i = 0; i < SENT_MEMORY + 3; i++) sent = rememberSent(sent, `v${i}`)
    expect(sent).toHaveLength(SENT_MEMORY)
    expect(sent[0]).toBe('v3')
    expect(rememberSent(['x', 'y'], 'x')).toEqual(['y', 'x'])
  })
})
