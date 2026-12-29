import type { ConfirmStore } from '../confirmGuard'

export const SAME_RUN_TOKEN_MESSAGE =
  'A confirmação é do usuário: termine o script, mostre o preview e confirme em outra chamada de execute.'

// Sem isto, um script pegaria o confirm_token do erro e confirmaria sozinho na linha seguinte.
export function scopeConfirmStore(store: ConfirmStore): ConfirmStore {
  const issued = new Set<string>()
  return {
    issue(op) {
      const token = store.issue(op)
      issued.add(token)
      return token
    },
    consume(token, op) {
      if (!issued.has(token)) return store.consume(token, op)
      store.consume(token, op)
      return { ok: false, code: 'invalid_token', message: SAME_RUN_TOKEN_MESSAGE }
    }
  }
}
