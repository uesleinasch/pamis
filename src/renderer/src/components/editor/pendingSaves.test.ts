import { describe, expect, it } from 'vitest'
import { flushPendingSaves, registerPendingSave } from './pendingSaves'

describe('flushPendingSaves', () => {
  it('grava todos os editores registrados, mesmo com um falhando, e esquece os desmontados', async () => {
    const saved: string[] = []
    const offA = registerPendingSave(async () => void saved.push('a'))
    const offB = registerPendingSave(async () => {
      throw new Error('falhou')
    })
    const offC = registerPendingSave(async () => void saved.push('c'))
    offC()
    await flushPendingSaves()
    expect(saved).toEqual(['a'])
    offA()
    offB()
    await flushPendingSaves()
    expect(saved).toEqual(['a'])
  })
})
