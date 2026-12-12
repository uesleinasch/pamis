import { describe, expect, it } from 'vitest'
import { secondInstanceAction } from './launchArgs'

describe('secondInstanceAction', () => {
  it('abre a captura rápida com --quick-capture', () => {
    expect(secondInstanceAction(['app', '--quick-capture'])).toBe('capture')
  })

  it('não mostra a janela com --hidden, como a ponte do MCP abre o app', () => {
    expect(secondInstanceAction(['app', '--hidden'])).toBe('none')
  })

  it('mostra a janela sem flag', () => {
    expect(secondInstanceAction(['app'])).toBe('reveal')
  })
})
