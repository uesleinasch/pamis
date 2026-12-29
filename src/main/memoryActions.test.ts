import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MemoryFact, MemoryFactView } from '@shared/memory'
import {
  acceptSuggestion,
  confirmFact,
  countSuggestions,
  editFact,
  fillWords,
  importMemory,
  keepFact,
  listSuggestions,
  pinFact,
  refuseSuggestion,
  saveFact,
  suggestFacts,
  withFileStates,
  withoutWords,
  type FactDraft
} from './memoryActions'
import {
  ensureMemoryFactSchema,
  factsForProject,
  getMemoryFact,
  listMemoryFacts,
  recordMemoryUse
} from './memoryFactQueries'
import { FACT_LIMITS } from './memoryRules'
import { searchMemory } from './memorySearch'
import { createNotebook, createPage, ensureNotebookSchema, listSections } from './notebookQueries'
import { ensureProjectMemorySchema } from './projectMemoryQueries'
import type { SqliteLike } from './tagQueries'
import { blobHash } from './workFiles'
import { ensurePrefsSchema } from './workflowPrefsStore'

let raw: DatabaseSync
let db: SqliteLike
let dir: string
let root: string | null

const RELEASE = 'Release só sai quando o usuário pedir'
const NEAR = 'Release só sai quando o usuário pedir no chat'
const folderOf = (projectId: number | null): string | null => (projectId === 1 ? root : null)
const write = (path: string, text: string): void => writeFileSync(join(dir, path), text)
const hash = (text: string): string => blobHash(Buffer.from(text))
const draft = (patch: Partial<FactDraft> = {}): FactDraft => ({
  text: RELEASE,
  source: 'agente',
  project_id: 1,
  ...patch
})
const save = (
  patch: Partial<FactDraft> = {},
  options?: Parameters<typeof saveFact>[3]
): ReturnType<typeof saveFact> => saveFact(db, folderOf, draft(patch), options)
const add = (patch: Partial<FactDraft> = {}): number => {
  const result = save(patch, { distinct: true })
  if (result.kind !== 'add') throw new Error(result.kind)
  return result.id
}
const get = (id: number): MemoryFact => getMemoryFact(db, id)!
const states = async (id: number): Promise<string[]> => {
  const [fact]: MemoryFactView[] = await withFileStates([get(id)], folderOf, async () => undefined)
  return fact.files.map((file) => file.state)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pamis-memoria-'))
  root = dir
  mkdirSync(join(dir, 'src'))
  write('src/a.ts', 'um')
  write('src/b.ts', 'dois')
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT);
    INSERT INTO projects VALUES (1, 'Loja'), (2, 'Outro');
    INSERT INTO tasks VALUES (12, 'Publicar versão');`)
  let depth = 0
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => () => {
      const name = `s${++depth}`
      raw.exec(`SAVEPOINT ${name}`)
      try {
        fn()
      } catch (error) {
        raw.exec(`ROLLBACK TO ${name}`)
        throw error
      } finally {
        raw.exec(`RELEASE ${name}`)
        depth--
      }
    }
  }
  ensurePrefsSchema(db)
  ensureNotebookSchema(db)
  ensureProjectMemorySchema(db, [])
  ensureMemoryFactSchema(db)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('guardar e trocar', () => {
  it('grava a versão dos arquivos da pasta do projeto, e recusa os de fora', () => {
    const id = add({ files: [{ path: './src/a.ts' }, { path: join(dir, 'src/b.ts') }] })
    expect(get(id).files).toEqual([
      { path: 'src/a.ts', version: hash('um') },
      { path: 'src/b.ts', version: hash('dois') }
    ])
    expect(() => save({ files: [{ path: '../x.ts' }] })).toThrow(/fora/)
    const loose = add({ text: 'Lotes de cem', project_id: 2, files: [{ path: 'src/a.ts' }] })
    expect(get(loose).files).toEqual([{ path: 'src/a.ts' }])
  })

  it('trocar mantém o id, o que não foi dito e o fixado, e guarda o texto antigo', () => {
    const id = add({ words: ['tag'], folder: 'src', task_id: 12, files: [{ path: 'src/a.ts' }] })
    pinFact(db, id, true)
    write('src/a.ts', 'mudou')
    expect(save({ text: 'Release sai por tag' }, { replaces: id })).toEqual({ kind: 'replace', id })
    expect(get(id)).toMatchObject({
      text: 'Release sai por tag',
      words: ['tag'],
      folder: 'src',
      task_id: 12,
      pinned: true,
      files: [{ path: 'src/a.ts', version: hash('mudou') }],
      history: [{ text: RELEASE }]
    })
  })

  it('trocar por um texto que já existe junta os dois; pelo mesmo texto, nada muda', () => {
    const id = add()
    const other = add({ text: 'Datas em UTC' })
    expect(save({}, { replaces: id })).toMatchObject({ kind: 'same', fact: { id } })
    expect(save({ text: 'datas em UTC.' }, { replaces: id })).toEqual({ kind: 'merge', id: other })
    expect(listMemoryFacts(db).map((fact) => fact.id)).toEqual([other])
  })

  it('só troca o que vale no projeto; o agente não troca o que vale para todos', () => {
    const global = add({ project_id: null })
    const away = add({ text: 'Lotes de cem', project_id: 2 })
    expect(save({ text: 'x1' }, { replaces: away }).kind).toBe('missing')
    expect(save({ text: 'x1' }, { replaces: global, ownOnly: true }).kind).toBe('global')
    expect(get(global).text).toBe(RELEASE)
    expect(save({ text: 'x1' }, { replaces: global }).kind).toBe('replace')
  })

  it('campo vazio do formulário não apaga sinônimos, pasta nem arquivos do antigo', () => {
    const id = add({ words: ['tag'], folder: 'src', files: [{ path: 'src/a.ts' }] })
    save(
      { text: 'Release sai por tag', source: 'usuario', words: [], folder: '', files: [] },
      { replaces: id }
    )
    expect(get(id)).toMatchObject({
      text: 'Release sai por tag',
      words: ['tag'],
      folder: 'src',
      files: [{ path: 'src/a.ts', version: hash('um') }]
    })
  })

  it('juntar dois fatos leva o fixado e o histórico para o que fica', () => {
    const other = add({ text: 'Datas em UTC' })
    const id = add()
    save({ text: 'Release sai por tag' }, { replaces: id })
    pinFact(db, id, true)
    expect(save({ text: 'Datas em UTC' }, { replaces: id })).toEqual({ kind: 'merge', id: other })
    expect(listMemoryFacts(db)).toMatchObject([
      { id: other, pinned: true, history: [{ text: RELEASE }] }
    ])
  })

  it('trocar um fato que vale para todos continua valendo para todos', () => {
    const global = add({ project_id: null })
    const next = { text: 'Release sai por tag', folder: 'src', files: [{ path: 'src/a.ts' }] }
    expect(save(next, { replaces: global })).toEqual({ kind: 'replace', id: global })
    expect(get(global)).toMatchObject({ scope: 'todos', project_id: null, folder: '', files: [] })
    expect(factsForProject(db, 2).map((fact) => fact.text)).toEqual(['Release sai por tag'])

    const own = add({ text: 'Datas em UTC' })
    pinFact(db, own, true)
    expect(save({ text: 'Datas em UTC' }, { replaces: global }).kind).toBe('replace')
    expect(listMemoryFacts(db)).toMatchObject([
      { id: global, text: 'Datas em UTC', scope: 'todos', pinned: true }
    ])
  })

  it('no teto só entra trocando', () => {
    const ids = Array.from({ length: FACT_LIMITS.facts }, (_, i) => add({ text: `f${i} v${i}` }))
    expect(save().kind).toBe('full')
    expect(save({}, { replaces: ids[0] }).kind).toBe('replace')
  })
})

describe('editar pela tela', () => {
  it('texto novo vira do usuário, com histórico e versão de agora', () => {
    const id = add({ files: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] })
    write('src/a.ts', 'mudou')
    rmSync(join(dir, 'src/b.ts'))
    editFact(db, folderOf, id, {
      text: 'Release sai por tag',
      files: ['src/a.ts', 'src/b.ts'],
      why: 'mudou o fluxo'
    })
    expect(get(id)).toMatchObject({
      source: 'usuario',
      files: [{ path: 'src/a.ts', version: hash('mudou') }],
      history: [{ text: RELEASE, source: 'agente', why: 'mudou o fluxo' }]
    })
  })

  it('sem mudar o texto, a origem e as versões dos arquivos que ficaram são as mesmas', () => {
    const id = add({ files: [{ path: 'src/a.ts' }] })
    write('src/a.ts', 'mudou')
    editFact(db, folderOf, id, {
      text: ` ${RELEASE} `,
      kind: 'decisao',
      words: ['tag'],
      files: ['src/a.ts', 'src/b.ts']
    })
    expect(get(id)).toMatchObject({
      source: 'agente',
      kind: 'decisao',
      history: [],
      files: [
        { path: 'src/a.ts', version: hash('um') },
        { path: 'src/b.ts', version: hash('dois') }
      ]
    })
  })

  it('não cria fato repetido nem muda de projeto por engano', () => {
    const id = add()
    add({ text: 'Datas em UTC' })
    expect(() => editFact(db, folderOf, id, { text: 'datas em utc' })).toThrow(/igual/)
    add({ project_id: 2 })
    expect(() => editFact(db, folderOf, id, { project_id: 2 })).toThrow(/igual/)
    raw.exec('DELETE FROM projects WHERE id = 1')
    editFact(db, folderOf, id, { text: 'Outra frase' })
    expect(get(id)).toMatchObject({ scope: 'projeto', project_id: null })
    editFact(db, folderOf, id, { project_id: null })
    expect(get(id).scope).toBe('todos')
    expect(() => editFact(db, folderOf, 99, { text: 'x1' })).toThrow(/não existe mais/)
  })
})

describe('situação dos arquivos', () => {
  it('igual, mudou, sumiu, e só existe quando não há versão', async () => {
    const id = add({ files: ['a', 'b', 'c'].map((name) => ({ path: `src/${name}.ts` })) })
    expect(await states(id)).toEqual(['igual', 'igual', 'sumiu'])
    write('src/a.ts', 'mudou')
    write('src/c.ts', 'novo')
    expect(await states(id)).toEqual(['mudou', 'igual', 'existe'])
  })

  it('sem pasta de trabalho, ou com ela fora do disco, nunca é "sumiu"', async () => {
    const id = add({ files: [{ path: 'src/a.ts' }] })
    root = join(dir, 'nenhuma')
    expect(await states(id)).toEqual(['desconhecido'])
    keepFact(db, folderOf, id)
    expect(get(id).files).toEqual([{ path: 'src/a.ts', version: hash('um') }])
    root = null
    expect(await states(id)).toEqual(['desconhecido'])
  })

  it('lê cada arquivo uma vez, mesmo citado em vários fatos', async () => {
    add({ files: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] })
    add({ text: 'Datas em UTC', files: [{ path: 'src/a.ts' }] })
    let reads = 0
    await withFileStates(listMemoryFacts(db), folderOf, async () => reads++)
    expect(reads).toBe(2)
  })

  it('"ainda vale" regrava as versões, tira o que sumiu e confirma o fato sem prova', async () => {
    const files = [{ path: 'src/a.ts' }, { path: 'src/b.ts' }]
    const id = add({ files })
    const proved = add({ text: 'Datas em UTC', source: 'comprovado', files })
    write('src/a.ts', 'mudou')
    rmSync(join(dir, 'src/b.ts'))
    keepFact(db, folderOf, id)
    keepFact(db, folderOf, proved)
    expect(await states(id)).toEqual(['igual'])
    expect([get(id).source, get(proved).source]).toEqual(['usuario', 'comprovado'])
  })

  it('confirmar só muda o fato sem prova', () => {
    const id = add()
    const proved = add({ text: 'Datas em UTC', source: 'comprovado' })
    confirmFact(db, id)
    confirmFact(db, proved)
    expect([get(id).source, get(proved).source]).toEqual(['usuario', 'comprovado'])
  })
})

describe('fila para revisar', () => {
  const suggest = (
    text: string,
    days = 30,
    project: number | null = 1,
    origin = 'achado'
  ): number =>
    Number(
      raw
        .prepare(
          `INSERT INTO memory_suggestions (text, words, kind, origin, project_id, files, task_id, expires_at)
           VALUES (?, '["tag"]', 'decisao', ?, ?, ?, 12, datetime('now', ?))`
        )
        .run(
          text,
          origin,
          project,
          project ? '[{"path":"src/a.ts","version":"velha"}]' : '[]',
          `${days} days`
        ).lastInsertRowid
    )

  it('lista e conta as que não expiraram, com o fato parecido', () => {
    const near = add()
    suggest('Datas em UTC', -1)
    const loose = suggest('Lotes de cem pedidos')
    const close = suggest(NEAR)
    expect(listSuggestions(db)).toMatchObject([
      { id: close, words: ['tag'], similar: { id: near, text: RELEASE, scope: 'projeto' } },
      { id: loose, similar: null }
    ])
    expect(countSuggestions(db)).toBe(2)
  })

  it('aceitar guarda mesmo com parecido, com a versão de agora, e tira da fila', () => {
    add()
    const result = acceptSuggestion(db, folderOf, suggest(NEAR))
    if (result.kind !== 'add') throw new Error(result.kind)
    expect(get(result.id)).toMatchObject({
      text: NEAR,
      kind: 'decisao',
      source: 'comprovado',
      task_id: 12,
      files: [{ path: 'src/a.ts', version: hash('um') }]
    })
    expect(countSuggestions(db)).toBe(0)
  })

  it('trocar o antigo usa a sugestão no lugar dele', () => {
    const old = add()
    const id = suggest(NEAR)
    expect(acceptSuggestion(db, folderOf, id, { replaces: old })).toEqual({
      kind: 'replace',
      id: old
    })
    expect(get(old)).toMatchObject({
      text: NEAR,
      source: 'comprovado',
      history: [{ text: RELEASE }]
    })
    expect(countSuggestions(db)).toBe(0)
  })

  it('com edição, avisa do parecido antes de guardar, e o texto mudado é do usuário', () => {
    add()
    const id = suggest('Lotes de cem pedidos')
    expect(acceptSuggestion(db, folderOf, id, { edit: { text: NEAR } }).kind).toBe('similar')
    expect(countSuggestions(db)).toBe(1)
    const result = acceptSuggestion(db, folderOf, id, { edit: { text: NEAR }, distinct: true })
    if (result.kind !== 'add') throw new Error(result.kind)
    expect(get(result.id).source).toBe('usuario')
    const same = suggest('Datas em UTC')
    const kept = acceptSuggestion(db, folderOf, same, { edit: { kind: 'regra' } })
    if (kept.kind !== 'add') throw new Error(kept.kind)
    expect(get(kept.id)).toMatchObject({ source: 'comprovado', kind: 'regra' })
  })

  it('se o fato não entra, a sugestão fica', () => {
    const id = suggest('Lotes de cem pedidos')
    const edit = { text: 'senha: abacate123' }
    expect(() => acceptSuggestion(db, folderOf, id, { edit })).toThrow(/senha/)
    expect(acceptSuggestion(db, folderOf, id, { replaces: 99 }).kind).toBe('missing')
    expect(countSuggestions(db)).toBe(1)
    expect(listMemoryFacts(db)).toEqual([])
  })

  it('decisão e correção aceitas são do usuário', () => {
    for (const origin of ['decisao', 'correcao']) {
      const result = acceptSuggestion(db, folderOf, suggest(`Texto de ${origin}`, 30, 1, origin))
      if (result.kind !== 'add') throw new Error(result.kind)
      expect(get(result.id).source).toBe('usuario')
    }
  })

  it('sugere com os arquivos e a origem; aceita, recusada ou trocada não volta', () => {
    const conclude = (...texts: string[]): number =>
      suggestFacts(db, folderOf, {
        concluded: 12,
        closed: [12],
        candidates: texts.map((text) => ({ origin: 'decisao', text, project_id: 1, task_id: 12 }))
      })
    const text = 'Rode src/a.ts, não src/sumiu.ts'
    expect(conclude(text, 'Datas em UTC')).toBe(2)
    const [utc, run] = listSuggestions(db)
    expect(run).toMatchObject({
      text,
      origin: 'decisao',
      kind: 'decisao',
      project_id: 1,
      task_id: 12,
      files: [{ path: 'src/a.ts', version: hash('um') }]
    })
    const [{ days }] = raw
      .prepare("SELECT julianday(expires_at) - julianday('now') AS days FROM memory_suggestions")
      .all() as { days: number }[]
    expect(days).toBeCloseTo(30, 1)
    refuseSuggestion(db, utc.id)
    acceptSuggestion(db, folderOf, run.id, { edit: { text: 'Rode só o a' }, distinct: true })
    expect(conclude(text, 'Datas em UTC', 'Rode só o a')).toBe(0)
    expect(countSuggestions(db)).toBe(0)
  })

  it('não sugere o texto antigo de um fato', () => {
    const id = add()
    save({ text: 'Release sai por tag' }, { replaces: id })
    const candidates = [{ origin: 'correcao' as const, text: RELEASE, project_id: 1, task_id: 12 }]
    expect(suggestFacts(db, folderOf, { concluded: 12, closed: [12], candidates })).toBe(0)
  })

  it('recusar tira da fila; expirada ou recusada não é aceita', () => {
    const id = suggest('Lotes de cem pedidos')
    refuseSuggestion(db, id)
    expect(() => acceptSuggestion(db, folderOf, id)).toThrow(/não existe mais/)
    expect(() => acceptSuggestion(db, folderOf, suggest('Datas em UTC', -1))).toThrow(
      /não existe mais/
    )
  })

  it('projeto apagado leva as sugestões dele, e nenhuma passa a valer para todos', () => {
    suggest('Lotes de cem pedidos')
    suggest('Datas em UTC', 30, null)
    raw.exec('DELETE FROM projects WHERE id = 1')
    expect(listSuggestions(db).map((item) => item.text)).toEqual(['Datas em UTC'])
  })
})

describe('sinônimos que faltam', () => {
  const suggest = (text: string): number => {
    suggestFacts(db, folderOf, {
      concluded: 12,
      closed: [12],
      candidates: [{ origin: 'decisao', text, project_id: 1, task_id: 12 }]
    })
    return listSuggestions(db)[0].id
  }

  it('preenche uma vez só, sem mudar origem, datas nem o resto do fato', () => {
    const id = add({ files: [{ path: 'src/a.ts' }] })
    raw.exec("UPDATE memory_facts SET updated_at = '2026-01-01 10:00:00'")
    const before = get(id)
    expect(fillWords(db, { id }, ['tag', ' Publicar ', 'publicar'])).toEqual({
      kind: 'filled',
      words: ['tag', 'publicar']
    })
    expect(get(id)).toEqual({ ...before, words: ['tag', 'publicar'] })
    expect(fillWords(db, { id }, ['outra'])).toEqual({ kind: 'taken', words: ['tag', 'publicar'] })
    expect(get(id).words).toEqual(['tag', 'publicar'])
  })

  it('vale no fato de todos e no de texto longo importado; no de projeto apagado, não', () => {
    const global = add({ project_id: null })
    raw.prepare('UPDATE memory_facts SET text = ? WHERE id = ?').run('x'.repeat(400), global)
    expect(fillWords(db, { id: global }, ['tag']).kind).toBe('filled')
    const orphan = add({ text: 'Lotes de cem', project_id: 2 })
    raw.exec('DELETE FROM projects WHERE id = 2')
    expect(fillWords(db, { id: orphan }, ['lote'])).toEqual({ kind: 'missing' })
    expect(fillWords(db, { id: 99 }, ['lote'])).toEqual({ kind: 'missing' })
  })

  it('recusa senha, excesso e lista vazia, e nada é gravado', () => {
    const id = add()
    expect(() => fillWords(db, { id }, ['senha: abacate123'])).toThrow(/senha/)
    expect(() =>
      fillWords(
        db,
        { id },
        Array.from({ length: 13 }, (_, i) => `p${i}`)
      )
    ).toThrow(/sinônimos/)
    expect(() => fillWords(db, { id }, [' '])).toThrow(/ao menos um/)
    expect(get(id).words).toEqual([])
  })

  it('a sugestão aceita leva os sinônimos, e a busca acha por eles; fechada, recusa', () => {
    const id = suggest('Lotes de cem pedidos')
    expect(fillWords(db, { suggestion_id: id }, ['paginação']).kind).toBe('filled')
    acceptSuggestion(db, folderOf, id)
    expect(searchMemory(factsForProject(db, 1), 'paginação')).toMatchObject([
      { text: 'Lotes de cem pedidos', words: ['paginação'] }
    ])
    const refused = suggest('Datas em UTC')
    refuseSuggestion(db, refused)
    expect(fillWords(db, { suggestion_id: refused }, ['fuso'])).toEqual({ kind: 'missing' })
  })

  it('lista a sugestão da conclusão, o fixado, o mais entregue e só então os outros', () => {
    const recent = (text: string, patch: Partial<FactDraft> = {}): number => add({ text, ...patch })
    const pinned = recent('Fixado de todos', { project_id: null, pinned: true })
    const used = recent('Mais entregue')
    recordMemoryUse(db, [used], 'entrega')
    recent('Já tem', { words: ['tag'], pinned: true })
    recent('De outro projeto', { project_id: 2 })
    const last = recent('Sem uso nenhum')
    const list = (concluded: number, limit = 9): unknown[] =>
      withoutWords(db, { concluded, projectId: 1, limit })
    const facts = [
      { id: pinned, text: 'Fixado de todos' },
      { id: used, text: 'Mais entregue' },
      { id: last, text: 'Sem uso nenhum' }
    ]
    expect(list(99)).toEqual(facts)
    const suggestion_id = suggest('Lotes de cem pedidos')
    expect(list(12, 3)).toEqual([
      { suggestion_id, text: 'Lotes de cem pedidos' },
      ...facts.slice(0, 2)
    ])
  })
})

describe('importação das páginas', () => {
  const page = (projectId: number, notes: string | null): number => {
    const notebook = createNotebook(db, { name: 'Memória dos projetos' })
    const { id } = createPage(db, { section_id: listSections(db, notebook.id)[0].id })
    raw
      .prepare('UPDATE notebook_pages SET memory_project_id = ?, notes = ? WHERE id = ?')
      .run(projectId, notes, id)
    return id
  }
  const notesOf = (id: number): string =>
    (raw.prepare('SELECT notes FROM notebook_pages WHERE id = ?').get(id) as { notes: string })
      .notes
  const item = (text: string): object => ({
    type: 'listItem',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
  })

  it('copia, avisa no topo uma vez só e não mexe no resto; ilegível fica como está', () => {
    const list = {
      type: 'bulletList',
      content: [item('Rode src/a.ts, não src/sumiu.ts'), item('senha: abacate123')]
    }
    const read = page(1, JSON.stringify({ type: 'doc', content: [list] }))
    const broken = page(2, '{"type":"doc","content":[null]}')

    expect(importMemory(db, folderOf)).toEqual({
      imported: 1,
      done: [read],
      refused: [read],
      unread: [broken]
    })
    const [fact] = factsForProject(db, 1)
    expect(fact.files).toEqual([{ path: 'src/a.ts', version: hash('um') }])
    const after = notesOf(read)
    const { content } = JSON.parse(after)
    expect(content[0].content[0].text).toContain('não vale mais')
    expect(content.slice(1)).toEqual([list])

    expect(importMemory(db, folderOf)).toMatchObject({ imported: 0, done: [], unread: [broken] })
    expect(notesOf(read)).toBe(after)
    expect(notesOf(broken)).toBe('{"type":"doc","content":[null]}')
  })
})
