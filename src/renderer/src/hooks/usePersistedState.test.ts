import { describe, expect, it } from 'vitest'
import { readPersisted } from './usePersistedState'

describe('[APP-26] preferência salva com formato antigo', () => {
  it('sem valor ou JSON quebrado usa o padrão', () => {
    expect(readPersisted(null, 'list')).toBe('list')
    expect(readPersisted('{quebrado', ['a'])).toEqual(['a'])
  })

  it('tipo diferente do padrão usa o padrão', () => {
    expect(readPersisted('"board"', ['status'])).toEqual(['status'])
    expect(readPersisted('[1]', { density: 'compact' })).toEqual({ density: 'compact' })
    expect(readPersisted('{"a":1}', 'list')).toBe('list')
    expect(readPersisted('null', 10)).toBe(10)
    expect(readPersisted('"10"', 10)).toBe(10)
  })

  it('objeto antigo ganha os campos novos do padrão', () => {
    expect(readPersisted('{"group":"status"}', { group: 'none', sort: 'due' })).toEqual({
      group: 'status',
      sort: 'due'
    })
  })

  it('valor do mesmo tipo vale; padrão nulo aceita o que veio', () => {
    expect(readPersisted('"board"', 'list')).toBe('board')
    expect(readPersisted('false', true)).toBe(false)
    expect(readPersisted('[3,4]', [1])).toEqual([3, 4])
    expect(readPersisted('{"x":1}', null)).toEqual({ x: 1 })
  })
})
