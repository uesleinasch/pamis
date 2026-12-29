import { describe, expect, it } from 'vitest'
import { createConfirmStore } from '../confirmGuard'
import { SAME_RUN_TOKEN_MESSAGE, scopeConfirmStore } from './confirmScope'

const op = { kind: 'delete_tasks', payload: { ids: [1, 2] } }

describe('scopeConfirmStore', () => {
  it('recusa e consome o token emitido na mesma execução', () => {
    const shared = createConfirmStore()
    const run = scopeConfirmStore(shared)
    const token = run.issue(op)

    expect(run.consume(token, op)).toEqual({
      ok: false,
      code: 'invalid_token',
      message: SAME_RUN_TOKEN_MESSAGE
    })
    expect(shared.consume(token, op).ok).toBe(false)
  })

  it('aceita o token emitido em outra execução', () => {
    const shared = createConfirmStore()
    const token = scopeConfirmStore(shared).issue(op)

    expect(scopeConfirmStore(shared).consume(token, op)).toEqual({ ok: true })
  })

  it('o token continua de uso único no store compartilhado', () => {
    const shared = createConfirmStore()
    const token = scopeConfirmStore(shared).issue(op)
    const next = scopeConfirmStore(shared)

    expect(next.consume(token, op)).toEqual({ ok: true })
    expect(next.consume(token, op).ok).toBe(false)
    expect(shared.consume(token, op).ok).toBe(false)
  })
})
