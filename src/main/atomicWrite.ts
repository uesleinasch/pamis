export interface AtomicWriter {
  atomically: <T>(fn: () => T) => T
  afterCommit: (effect: () => void) => void
}

export function createAtomicWriter(
  transaction: (fn: () => void) => void,
  onEffectError: (error: unknown) => void = (error) =>
    console.error('Erro num efeito depois da gravação:', error)
): AtomicWriter {
  let pending: (() => void)[] | null = null

  return {
    atomically<T>(fn: () => T): T {
      if (pending) return fn()
      const effects: (() => void)[] = []
      pending = effects
      let result!: T
      try {
        transaction(() => {
          result = fn()
        })
      } finally {
        pending = null
      }
      for (const effect of effects) {
        try {
          effect()
        } catch (error) {
          onEffectError(error)
        }
      }
      return result
    },
    afterCommit(effect: () => void): void {
      if (pending) pending.push(effect)
      else effect()
    }
  }
}
