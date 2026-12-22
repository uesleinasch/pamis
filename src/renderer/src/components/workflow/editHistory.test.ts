import { describe, expect, it } from 'vitest'
import { COALESCE_MS, HISTORY_LIMIT, emptyHistory, record, redo, undo } from './editHistory'

describe('editHistory', () => {
  it('desfaz e refaz na ordem', () => {
    let h = record(emptyHistory<string>(), 'a', 0)
    h = record(h, 'b', 5000)
    const back = undo(h, 'c')
    expect(back?.value).toBe('b')
    const again = redo(back!.history, 'b')
    expect(again?.value).toBe('c')
    expect(undo(emptyHistory<string>(), 'x')).toBeNull()
    expect(redo(h, 'c')).toBeNull()
  })

  it('mudança nova apaga o refazer', () => {
    const h = record(emptyHistory<string>(), 'a', 0)
    const back = undo(h, 'b')!
    expect(record(back.history, 'a', 10).future).toEqual([])
  })

  it('junta mudanças seguidas da mesma chave e separa depois da pausa', () => {
    let h = record(emptyHistory<string>(), 'a', 0, 'move')
    h = record(h, 'a1', COALESCE_MS - 1, 'move')
    expect(h.past).toEqual(['a'])
    h = record(h, 'a2', 2 * COALESCE_MS, 'move')
    expect(h.past).toEqual(['a', 'a2'])
    h = record(h, 'b', 2 * COALESCE_MS + 1)
    h = record(h, 'c', 2 * COALESCE_MS + 2)
    expect(h.past).toHaveLength(4)
  })

  it(`guarda no máximo ${HISTORY_LIMIT} estados`, () => {
    let h = emptyHistory<number>()
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) h = record(h, i, i * 10_000)
    expect(h.past).toHaveLength(HISTORY_LIMIT)
    expect(h.past[0]).toBe(10)
  })
})
