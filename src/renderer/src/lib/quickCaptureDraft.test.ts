import { describe, expect, it } from 'vitest'
import { QUICK_CAPTURE_DRAFT_KEY, readDraft, saveDraft } from './quickCaptureDraft'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k)
  }
}

describe('rascunho da captura rápida', () => {
  it('sem rascunho lê vazio', () => {
    expect(readDraft(memoryStorage())).toBe('')
  })

  it('guarda o texto como foi digitado e lê de volta', () => {
    const storage = memoryStorage()
    saveDraft(storage, '  Ligar para o contador ')
    expect(readDraft(storage)).toBe('  Ligar para o contador ')
  })

  it('texto vazio ou só espaços apaga o rascunho', () => {
    const storage = memoryStorage()
    saveDraft(storage, 'Revisar contrato')
    saveDraft(storage, '   ')
    expect(storage.getItem(QUICK_CAPTURE_DRAFT_KEY)).toBeNull()
    saveDraft(storage, 'Revisar contrato')
    saveDraft(storage, '')
    expect(readDraft(storage)).toBe('')
  })

  it('storage indisponível não derruba a captura', () => {
    const broken = {
      getItem: () => {
        throw new Error('negado')
      },
      setItem: () => {
        throw new Error('cheio')
      },
      removeItem: () => {
        throw new Error('negado')
      }
    }
    expect(readDraft(broken)).toBe('')
    expect(() => saveDraft(broken, 'x')).not.toThrow()
  })
})
