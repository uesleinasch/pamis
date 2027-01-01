import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { MemoryFactInput } from '@shared/memory'
import { markdownToProsemirror } from '@shared/markdownToProsemirror'
import {
  addMemoryFact,
  deliverableFacts,
  ensureMemoryFactSchema,
  factsForProject,
  getMemoryFact,
  importMemoryPages,
  listMemoryFacts,
  rateMemoryFact,
  recordMemoryUse,
  removeMemoryFact,
  updateMemoryFact
} from './memoryFactQueries'
import { FACT_LIMITS } from './memoryRules'
import type { SqliteLike } from './tagQueries'
import { ensurePrefsSchema } from './workflowPrefsStore'

let raw: DatabaseSync
let db: SqliteLike

const RELEASE = 'Release só sai quando o usuário pedir'
const input = (patch: Partial<MemoryFactInput> = {}): MemoryFactInput => ({
  text: RELEASE,
  source: 'agente',
  project_id: 1,
  ...patch
})
const add = (patch: Partial<MemoryFactInput> = {}): number => {
  const result = addMemoryFact(db, input(patch))
  if (result.kind !== 'add') throw new Error(result.kind)
  return result.id
}
const texts = (projectId: number | null): string[] =>
  factsForProject(db, projectId).map((fact) => fact.text)
const count = (table: string): number =>
  (raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT);
    INSERT INTO projects VALUES (1, 'Loja'), (2, 'Outro');
    INSERT INTO tasks VALUES (12, 'Publicar versão');`)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => () => {
      raw.exec('BEGIN')
      try {
        fn()
        raw.exec('COMMIT')
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    }
  }
  ensurePrefsSchema(db)
  ensureMemoryFactSchema(db)
  ensureMemoryFactSchema(db)
})

it('a fila antiga, com source, é recriada; a nova fica como está', () => {
  raw.exec(`DROP TABLE memory_suggestions;
    CREATE TABLE memory_suggestions (id INTEGER PRIMARY KEY, text TEXT, source TEXT)`)
  ensureMemoryFactSchema(db)
  raw.exec(`INSERT INTO memory_suggestions (text, kind, origin, project_id, expires_at)
    VALUES ('x', 'regra', 'correcao', 1, CURRENT_TIMESTAMP)`)
  ensureMemoryFactSchema(db)
  expect(count('memory_suggestions')).toBe(1)
})

describe('gravar', () => {
  it('guarda e devolve todos os campos', () => {
    const id = add({
      words: ['tag', 'publicar'],
      kind: 'decisao',
      folder: 'src/main',
      files: [{ path: 'src/main/a.ts', version: 'abc' }],
      task_id: 12,
      pinned: true
    })
    expect(getMemoryFact(db, id)).toMatchObject({
      text: RELEASE,
      words: ['tag', 'publicar'],
      kind: 'decisao',
      source: 'agente',
      scope: 'projeto',
      project_id: 1,
      folder: 'src/main',
      files: [{ path: 'src/main/a.ts', version: 'abc' }],
      task_id: 12,
      pinned: true,
      history: [],
      delivered: 0,
      last_delivered_at: null,
      last_useful_at: null,
      ratings: { util: 0, velha: 0, errada: 0 }
    })
  })

  it('igual e parecido não entram, também contra um fato de todos', () => {
    const id = add({ project_id: null })
    expect(addMemoryFact(db, input({ text: `${RELEASE}.` }))).toMatchObject({
      kind: 'same',
      fact: { id }
    })
    const near = input({ text: 'Release só sai quando o usuário pedir no chat' })
    expect(addMemoryFact(db, near)).toMatchObject({ kind: 'similar', facts: [{ id }] })
    expect(addMemoryFact(db, near, { distinct: true }).kind).toBe('add')
  })

  it('o teto é por projeto', () => {
    const insert = raw.prepare(
      "INSERT INTO memory_facts (text, kind, source, scope, project_id) VALUES (?, 'regra', 'agente', 'projeto', 1)"
    )
    for (let i = 0; i < FACT_LIMITS.facts; i++) insert.run(`fato${i}`)
    expect(addMemoryFact(db, input()).kind).toBe('full')
    expect(addMemoryFact(db, input({ project_id: 2 })).kind).toBe('add')
  })
})

describe('alcance', () => {
  it('o projeto vê os dele e os de todos, fixados primeiro', () => {
    add({ text: 'Fila única no Notion', pinned: true })
    add({ text: 'Datas em UTC', project_id: null })
    add({ text: 'Lotes de cem pedidos', project_id: 2 })
    expect(texts(1)).toEqual(['Fila única no Notion', 'Datas em UTC'])
    expect(texts(null)).toEqual(['Datas em UTC'])
  })

  it('projeto apagado guarda os fatos, e eles não passam a valer para todos', () => {
    const id = add()
    raw.exec('DELETE FROM projects WHERE id = 1')
    expect(getMemoryFact(db, id)).toMatchObject({ scope: 'projeto', project_id: null })
    expect(texts(null)).toEqual([])
    expect(texts(2)).toEqual([])
    expect(listMemoryFacts(db)).toHaveLength(1)
  })

  it('task apagada solta o fato', () => {
    const id = add({ task_id: 12 })
    raw.exec('DELETE FROM tasks WHERE id = 12')
    expect(getMemoryFact(db, id)?.task_id).toBeNull()
  })
})

describe('trocar e apagar', () => {
  it('texto novo guarda o antigo com a origem e o motivo; o id não muda', () => {
    const id = add()
    const next = updateMemoryFact(
      db,
      id,
      input({ text: 'Release sai por tag', source: 'usuario' }),
      ' mudou  o fluxo '
    )
    expect(next).toMatchObject({
      id,
      text: 'Release sai por tag',
      source: 'usuario',
      history: [{ text: RELEASE, source: 'agente', why: 'mudou o fluxo' }]
    })
  })

  it('mudar só o resto não cria histórico', () => {
    const id = add()
    expect(updateMemoryFact(db, id, input({ folder: 'src', pinned: true }))).toMatchObject({
      folder: 'src',
      pinned: true,
      history: []
    })
  })

  it('motivo com senha é recusado e nada muda; fato que não existe devolve undefined', () => {
    const id = add()
    expect(() => updateMemoryFact(db, id, input({ text: 'Outro' }), 'senha=abc12345')).toThrow(
      /senha/
    )
    expect(getMemoryFact(db, id)?.text).toBe(RELEASE)
    expect(updateMemoryFact(db, 99, input())).toBeUndefined()
  })

  it('apagar leva o histórico e o uso', () => {
    const id = add()
    updateMemoryFact(db, id, input({ text: 'Release sai por tag' }))
    recordMemoryUse(db, [id], 'entrega')
    removeMemoryFact(db, id)
    expect(['memory_facts', 'memory_fact_history', 'memory_fact_uses'].map(count)).toEqual([
      0, 0, 0
    ])
  })
})

it('conta entregas e notas, uma por fato na mesma entrega, e ignora id que não existe', () => {
  const id = add()
  recordMemoryUse(db, [id, id, 99], 'entrega', { session_id: 's1', task_id: 12 })
  recordMemoryUse(db, [id], 'entrega')
  recordMemoryUse(db, [id], 'util')
  expect(getMemoryFact(db, id)).toMatchObject({
    delivered: 2,
    last_delivered_at: expect.any(String),
    ratings: { util: 1, velha: 0, errada: 0 }
  })
})

it('só entrega sozinho o que tem prova ou é do usuário, no projeto ou para todos', () => {
  add({ text: 'Palpite do agente', pinned: true })
  const proved = add({
    text: 'Datas em UTC',
    source: 'comprovado',
    folder: 'src',
    files: [{ path: 'src/a.ts', version: 'v1' }]
  })
  const all = add({ text: 'Erros em português', source: 'usuario', project_id: null, pinned: true })
  const other = add({ text: 'Cupom vence em 30 dias', source: 'usuario', project_id: 2 })
  expect(deliverableFacts(db, 1)).toEqual([
    expect.objectContaining({ id: all, pinned: true, files: [] }),
    {
      id: proved,
      text: 'Datas em UTC',
      kind: 'regra',
      folder: 'src',
      files: [{ path: 'src/a.ts', version: 'v1' }],
      task_id: null,
      pinned: false,
      last_useful_at: null,
      idle: false,
      disliked: false
    }
  ])
  raw.exec('DELETE FROM projects WHERE id = 2')
  expect(getMemoryFact(db, other)).toMatchObject({ scope: 'projeto', project_id: null })
  for (const project of [1, 2, null]) {
    expect(deliverableFacts(db, project).map(({ id }) => id)).not.toContain(other)
  }
})

it('a entrega guarda o canal; o banco antigo ganha a coluna sem perder as linhas', () => {
  const id = add()
  raw.exec('ALTER TABLE memory_fact_uses DROP COLUMN via')
  raw.exec('ALTER TABLE memory_fact_uses DROP COLUMN neighbor')
  raw.exec(`INSERT INTO memory_fact_uses (fact_id, kind) VALUES (${id}, 'entrega')`)
  ensureMemoryFactSchema(db)
  ensureMemoryFactSchema(db)
  recordMemoryUse(db, [id], 'entrega', { via: 'arquivo' })
  recordMemoryUse(db, [id], 'entrega', { via: 'capsula', neighbors: [id] })
  expect(raw.prepare('SELECT via, neighbor FROM memory_fact_uses ORDER BY id').all()).toEqual([
    { via: null, neighbor: 0 },
    { via: 'arquivo', neighbor: 0 },
    { via: 'capsula', neighbor: 1 }
  ])
  expect(() => recordMemoryUse(db, [id], 'entrega', { via: 'outro' as 'arquivo' })).toThrow()
})

it('uma nota por sessão: a nova troca a anterior, sem mexer nas entregas nem nas outras', () => {
  const id = add()
  recordMemoryUse(db, [id], 'entrega', { session_id: 's1', via: 'inicio' })
  rateMemoryFact(db, id, 'util', { session_id: 's1' })
  rateMemoryFact(db, id, 'errada', { session_id: 's1', task_id: 12 })
  rateMemoryFact(db, id, 'util', { session_id: 's2' })
  expect(getMemoryFact(db, id)).toMatchObject({
    delivered: 1,
    ratings: { util: 1, velha: 0, errada: 1 }
  })
})

describe('sinal de vida', () => {
  const NOW = new Date('2026-12-29T12:00:00Z')
  const OLD = '2026-09-01 12:00:00'
  const age = (id: number): void =>
    void raw.prepare('UPDATE memory_facts SET updated_at = ? WHERE id = ?').run(OLD, id)
  const updatedAt = (id: number): string => getMemoryFact(db, id)!.updated_at
  const one = (id: number): ReturnType<typeof deliverableFacts>[number] =>
    deliverableFacts(db, 1, NOW).find((fact) => fact.id === id)!
  const rated = (id: number, kind: string, at: string): void =>
    void raw
      .prepare('INSERT INTO memory_fact_uses (fact_id, kind, created_at) VALUES (?, ?, ?)')
      .run(id, kind, at)

  it('texto novo e confirmação contam; fixar e mudar o resto, não', () => {
    const id = add({ source: 'usuario' })
    age(id)
    updateMemoryFact(db, id, { pinned: true })
    updateMemoryFact(db, id, { pinned: false, words: ['tag'], kind: 'decisao', text: RELEASE })
    expect(updatedAt(id)).toBe(OLD)
    updateMemoryFact(db, id, { text: 'Release sai por tag' })
    expect(updatedAt(id)).not.toBe(OLD)
    age(id)
    updateMemoryFact(db, id, { renew: true })
    expect(updatedAt(id)).not.toBe(OLD)
  })

  it('entrega não renova e nota útil renova; só a última nota ruim pesa', () => {
    const id = add({ source: 'usuario' })
    age(id)
    rated(id, 'entrega', '2026-12-28 12:00:00')
    expect(one(id)).toMatchObject({ idle: true, disliked: false })
    rated(id, 'util', '2026-12-01 12:00:00')
    expect(one(id)).toMatchObject({ idle: false, last_useful_at: '2026-12-01 12:00:00' })
    rated(id, 'velha', '2026-12-02 12:00:00')
    expect(one(id).disliked).toBe(true)
    rated(id, 'util', '2026-12-03 12:00:00')
    expect(one(id).disliked).toBe(false)
    rated(id, 'errada', '2026-12-04 12:00:00')
    expect(one(id).disliked).toBe(true)
    raw.exec("UPDATE memory_facts SET updated_at = '2026-12-05 12:00:00'")
    expect(one(id).disliked).toBe(false)
  })

  it('fato importado com data antiga conta a partir da importação', () => {
    importMemoryPages(db, [
      {
        page_id: 1,
        project_id: 1,
        doc: markdownToProsemirror('- Reunião toda terça (2020-01-02)')
      }
    ])
    const [{ created_at, updated_at }] = listMemoryFacts(db)
    expect(created_at).toBe('2020-01-02 12:00:00')
    expect(updated_at > '2026').toBe(true)
  })
})

it('fixar um fato longo importado ou de projeto apagado não muda mais nada nele', () => {
  const long = 'a '.repeat(FACT_LIMITS.text).trim()
  raw
    .prepare(
      "INSERT INTO memory_facts (text, kind, source, scope, project_id, folder) VALUES (?, 'regra', 'agente', 'projeto', 1, 'src')"
    )
    .run(long)
  raw.exec('DELETE FROM projects WHERE id = 1')
  const [{ id }] = listMemoryFacts(db)
  expect(updateMemoryFact(db, id, { pinned: true })).toMatchObject({
    text: long,
    pinned: true,
    scope: 'projeto',
    project_id: null,
    folder: 'src',
    history: []
  })
  expect(texts(2)).toEqual([])
})

describe('importar a página', () => {
  const list = (...items: string[]): ReturnType<typeof markdownToProsemirror> =>
    markdownToProsemirror(items.map((item) => `- ${item}`).join('\n'))

  it('copia uma vez, com origem, task, data e arquivos; apagado não volta', () => {
    const doc = list(
      `${RELEASE} em src/main/a.ts, não em /etc/b.ts (@[Publicar versão](task:12), 2026-12-01)`,
      'Task que sumiu (@[Velha](task:77), 2026-12-02)',
      'Escrito à mão'
    )
    const before = JSON.stringify(doc)
    const pages = [{ page_id: 45, project_id: 1, doc }]
    expect(importMemoryPages(db, pages)).toEqual({
      imported: 3,
      done: [45],
      refused: [],
      unread: []
    })
    expect(JSON.stringify(doc)).toBe(before)

    const [hand, gone, release] = listMemoryFacts(db)
    expect(hand).toMatchObject({ text: 'Escrito à mão', source: 'usuario', task_id: null })
    expect(gone).toMatchObject({ source: 'agente', task_id: null })
    expect(release).toMatchObject({
      source: 'agente',
      task_id: 12,
      created_at: '2026-12-01 12:00:00',
      files: [{ path: 'src/main/a.ts' }]
    })

    removeMemoryFact(db, hand.id)
    expect(importMemoryPages(db, pages)).toMatchObject({ imported: 0, done: [] })
    expect(listMemoryFacts(db)).toHaveLength(2)
  })

  it('texto longo entra inteiro, senha fica de fora e o que já existe não se repete', () => {
    add()
    const long = 'a'.repeat(FACT_LIMITS.text + 50)
    const doc = list(RELEASE, long, 'senha: abacate123')
    expect(importMemoryPages(db, [{ page_id: 45, project_id: 1, doc }])).toEqual({
      imported: 1,
      done: [45],
      refused: [45],
      unread: []
    })
    expect(texts(1)).toContain(long)
  })

  it('página ilegível fica pendente e entra quando der para ler', () => {
    expect(importMemoryPages(db, [{ page_id: 45, project_id: 1, doc: null }])).toMatchObject({
      done: [],
      unread: [45]
    })
    const doc = list('Agora dá')
    expect(importMemoryPages(db, [{ page_id: 45, project_id: 1, doc }]).imported).toBe(1)
  })
})
