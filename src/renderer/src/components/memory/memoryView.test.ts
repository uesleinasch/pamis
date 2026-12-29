import { describe, expect, it } from 'vitest'
import type { MemoryFactView } from '@shared/memory'
import {
  NO_FILTERS,
  changesOf,
  daysLeft,
  factFields,
  filterFacts,
  groupFacts,
  isChanged,
  isDoubtful,
  isOrphan,
  isRewritten,
  newFields,
  problemsOf,
  type MemoryFilters
} from './memoryView'

const fact = (patch: Partial<MemoryFactView> = {}): MemoryFactView => ({
  id: 1,
  text: 'Status muda só por applyStatusChange',
  words: ['situação'],
  kind: 'regra',
  source: 'usuario',
  scope: 'projeto',
  project_id: 13,
  folder: 'src/main',
  files: [],
  task_id: null,
  pinned: false,
  created_at: '2026-11-08 10:00:00',
  updated_at: '2026-11-08 10:00:00',
  history: [],
  delivered: 0,
  last_delivered_at: null,
  last_useful_at: null,
  ratings: { util: 0, velha: 0, errada: 0 },
  ...patch
})

const NOW = new Date('2026-11-18T12:00:00Z')
const OLD = '2026-08-01 10:00:00'

const file = (state: MemoryFactView['files'][number]['state']): MemoryFactView['files'] => [
  { path: 'src/main/taskStatusService.ts', state }
]

const ids = (facts: MemoryFactView[], patch: Partial<MemoryFilters>): number[] =>
  filterFacts(facts, { ...NO_FILTERS, ...patch }, NOW).map(({ id }) => id)

describe('situação do fato', () => {
  it('só arquivo que mudou ou sumiu conta como mudança', () => {
    const states = ['igual', 'mudou', 'sumiu', 'existe', 'desconhecido'] as const
    expect(states.filter((state) => isChanged(fact({ files: file(state) })))).toEqual([
      'mudou',
      'sumiu'
    ])
  })

  it('esquecido também é a conferir, sem dizer que o arquivo mudou', () => {
    const idle = fact({ updated_at: OLD })
    expect([isDoubtful(idle, NOW), isChanged(idle)]).toEqual([true, false])
    expect(isDoubtful(fact(), NOW)).toBe(false)
    expect(isDoubtful(fact({ files: file('mudou') }), NOW)).toBe(true)
    expect(isDoubtful(fact({ updated_at: OLD, last_useful_at: '2026-11-01 10:00:00' }), NOW)).toBe(
      false
    )
    expect(ids([fact(), { ...idle, id: 2 }], { situation: 'conferir' })).toEqual([2])
  })

  it('fato de projeto apagado não é um fato para todos', () => {
    expect(isOrphan(fact({ project_id: null }))).toBe(true)
    expect(isOrphan(fact({ project_id: null, scope: 'todos' }))).toBe(false)
  })
})

describe('filtros', () => {
  const facts = [
    fact({ id: 1, files: file('mudou') }),
    fact({ id: 2, project_id: null, scope: 'todos', kind: 'decisao', delivered: 4 }),
    fact({ id: 3, project_id: null, source: 'agente' }),
    fact({
      id: 4,
      project_id: 4,
      delivered: 2,
      ratings: { util: 1, velha: 0, errada: 0 },
      pinned: true
    })
  ]

  it('por projeto, sem contar o apagado entre os que valem para todos', () => {
    expect(ids(facts, { project: 13 })).toEqual([1])
    expect(ids(facts, { project: null })).toEqual([2])
    expect(ids(facts, {})).toEqual([1, 2, 3, 4])
  })

  it('por tipo e situação', () => {
    expect(ids(facts, { kind: 'decisao' })).toEqual([2])
    expect(ids(facts, { situation: 'conferir' })).toEqual([1])
    expect(ids(facts, { situation: 'semprova' })).toEqual([3])
    expect(ids(facts, { situation: 'inutil' })).toEqual([2])
  })

  it('por texto, sinônimo sem acento, pasta e arquivo', () => {
    expect(ids([fact()], { query: 'APPLYSTATUS' })).toEqual([1])
    expect(ids([fact()], { query: 'situacao' })).toEqual([1])
    expect(ids([fact()], { query: 'src/main' })).toEqual([1])
    expect(ids(facts, { query: 'taskStatusService' })).toEqual([1])
    expect(ids(facts, { query: 'nada disso' })).toEqual([])
  })

  it('agrupa fixados antes e esconde grupo vazio', () => {
    expect(groupFacts(facts).map((group) => [group.name, group.facts.length])).toEqual([
      ['Fixados', 1],
      ['Outros fatos', 3]
    ])
    expect(groupFacts([fact()]).map((group) => group.name)).toEqual(['Outros fatos'])
  })
})

describe('daysLeft', () => {
  it('lê o banco em UTC, arredonda para cima e nunca mostra zero', () => {
    const now = new Date('2026-11-18T12:00:00Z')
    expect(daysLeft('2026-11-22 12:00:00', now)).toBe(4)
    expect(daysLeft('2026-11-19 13:00:00', now)).toBe(2)
    expect(daysLeft('2026-11-18 12:00:01', now)).toBe(1)
  })
})

describe('formulário', () => {
  it('manda só o que mudou', () => {
    const before = factFields(fact({ files: file('mudou') }))
    expect(changesOf(before, { ...before, why: 'motivo' })).toEqual({})
    expect(changesOf(before, { ...before, kind: 'decisao', files: [] })).toEqual({
      kind: 'decisao',
      files: []
    })
    expect(changesOf(before, { ...before, text: ' Outro texto ' })).toEqual({ text: 'Outro texto' })
    expect(isRewritten(before, { ...before, text: `${before.text} ` })).toBe(false)
  })

  it('projeto apagado só sai do lugar quando a pessoa escolhe outro', () => {
    const before = factFields(fact({ project_id: null }))
    expect(before.project_id).toBeUndefined()
    expect(changesOf(before, { ...before, pinned: true })).toEqual({ pinned: true })
    expect(changesOf(before, { ...before, project_id: null, folder: '' })).toEqual({
      project_id: null,
      folder: ''
    })
    expect(changesOf(before, { ...before, project_id: 4 })).toEqual({ project_id: 4 })
  })

  it('aponta campo vazio só depois de tentar, e senha na hora', () => {
    const empty = { tried: false, orphan: false, rewritten: false }
    expect(problemsOf(newFields(undefined), empty)).toEqual({})
    expect(problemsOf(newFields(undefined), { ...empty, tried: true })).toEqual({
      text: 'vazio',
      project: 'vazio'
    })
    expect(
      problemsOf(newFields(undefined), { tried: true, orphan: true, rewritten: false })
    ).toEqual({ text: 'vazio' })
    const secret = 'use o token: ghp_exemplo00000000'
    const fields = { ...newFields(null), text: secret, words: [secret], why: secret }
    expect(problemsOf(fields, empty)).toEqual({ text: 'senha', words: 'senha' })
    expect(problemsOf(fields, { ...empty, rewritten: true })).toEqual({
      text: 'senha',
      words: 'senha',
      why: 'senha'
    })
  })
})
