import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAtomicWriter, type AtomicWriter } from './atomicWrite'

let raw: DatabaseSync
let writer: AtomicWriter
let effects: string[]
let effectErrors: unknown[]

const names = (): string[] =>
  (raw.prepare('SELECT name FROM t ORDER BY id').all() as { name: string }[]).map((r) => r.name)
const insert = (name: string): void => {
  raw.prepare('INSERT INTO t (name) VALUES (?)').run(name)
}

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)')
  effects = []
  effectErrors = []
  writer = createAtomicWriter(
    (fn) => {
      raw.exec('BEGIN')
      try {
        fn()
        raw.exec('COMMIT')
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    },
    (error) => effectErrors.push(error)
  )
})

describe('createAtomicWriter', () => {
  it('grava tudo e roda os efeitos depois do commit, em ordem', () => {
    const result = writer.atomically(() => {
      insert('time')
      writer.afterCommit(() => effects.push(`fila:${names().join(',')}`))
      insert('status')
      writer.afterCommit(() => effects.push('sync'))
      return 42
    })
    expect(result).toBe(42)
    expect(names()).toEqual(['time', 'status'])
    expect(effects).toEqual(['fila:time,status', 'sync'])
  })

  it('recusa no meio desfaz o que já foi gravado e descarta os efeitos', () => {
    expect(() =>
      writer.atomically(() => {
        insert('time')
        writer.afterCommit(() => effects.push('fila'))
        throw new Error('bloqueada')
      })
    ).toThrow('bloqueada')
    expect(names()).toEqual([])
    expect(effects).toEqual([])
  })

  it('aninhado entra na transação de fora', () => {
    expect(() =>
      writer.atomically(() => {
        writer.atomically(() => {
          insert('filha')
          writer.afterCommit(() => effects.push('filha'))
        })
        throw new Error('pai recusado')
      })
    ).toThrow('pai recusado')
    expect(names()).toEqual([])
    expect(effects).toEqual([])
  })

  it('fora de transação o efeito roda na hora', () => {
    writer.afterCommit(() => effects.push('agora'))
    expect(effects).toEqual(['agora'])
  })

  it('efeito que falha não impede os outros nem desfaz a gravação', () => {
    writer.atomically(() => {
      insert('a')
      writer.afterCommit(() => {
        throw new Error('janela fechada')
      })
      writer.afterCommit(() => effects.push('depois'))
    })
    expect(names()).toEqual(['a'])
    expect(effects).toEqual(['depois'])
    expect(effectErrors).toHaveLength(1)
  })

  it('depois de uma recusa a próxima gravação volta a valer', () => {
    expect(() =>
      writer.atomically(() => {
        throw new Error('x')
      })
    ).toThrow()
    writer.atomically(() => insert('b'))
    writer.afterCommit(() => effects.push('livre'))
    expect(names()).toEqual(['b'])
    expect(effects).toEqual(['livre'])
  })
})
