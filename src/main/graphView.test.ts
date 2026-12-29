import { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, it } from 'vitest'
import type { GraphView } from '@shared/graphView'
import { ensureFindingSchema } from './findingQueries'
import { FULL_GROUP, loadGraphView } from './graphView'
import { ensureMemoryFactSchema } from './memoryFactQueries'
import { createNotebook, createPage, createSection, ensureNotebookSchema } from './notebookQueries'
import type { SqliteLike } from './tagQueries'
import { addTaskHistoryEntry, ensureTaskHistorySchema } from './taskHistoryQueries'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, color TEXT, status TEXT, working_dir TEXT);
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY, name TEXT, status TEXT DEFAULT 'proximas', description TEXT,
      notes TEXT, updated_at TEXT DEFAULT '2026-01-01', is_archived INTEGER DEFAULT 0,
      parent_task_id INTEGER, project_id INTEGER, milestone_id INTEGER, git_branch TEXT,
      pr_url TEXT, working_dir TEXT, worktree_dir TEXT);
    CREATE TABLE task_dependencies (task_id INTEGER, depends_on_task_id INTEGER);
    INSERT INTO projects VALUES (1, 'Um', 'red', 'active', '/um'), (2, 'Dois', NULL, 'active', '/dois');
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureTaskHistorySchema(db)
  ensureFindingSchema(db)
  ensureNotebookSchema(db)
  ensureMemoryFactSchema(db)
})

type Fields = Record<string, string | number | null>
const insert = (table: string, row: Fields): void => {
  const columns = Object.keys(row)
  raw
    .prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`)
    .run(...Object.values(row))
}
const task = (id: number, fields: Fields = {}): void =>
  insert('tasks', { id, name: `T${id}`, project_id: 1, ...fields })
const fact = (id: number, fields: Fields = {}): void =>
  insert('memory_facts', {
    id,
    text: `F${id}`,
    kind: 'regra',
    source: 'usuario',
    scope: 'projeto',
    project_id: 1,
    ...fields
  })
const touch = (id: number, path: string): number =>
  addTaskHistoryEntry(db, { task_id: id, summary: 'fiz', files: [{ path }] }, 'mcp')
const mention = (...targets: [string, number][]): string =>
  JSON.stringify({
    type: 'doc',
    content: targets.map(([entityType, id]) => ({ type: 'mention', attrs: { entityType, id } }))
  })
const load = (): GraphView => loadGraphView(db, '/casa')
const links = (): string[] => load().edges.map(({ from, to, kind }) => `${from} ${kind} ${to}`)
const node = (id: string): GraphView['nodes'][number] | undefined =>
  load().nodes.find((item) => item.id === id)

it('pai, dependência, citação e PR viram ligação; marco, irmã e projeto não', () => {
  task(1)
  task(2, { parent_task_id: 1, milestone_id: 9 })
  task(3, { parent_task_id: 1, milestone_id: 9, notes: mention(['task', 2], ['project', 2]) })
  task(4, { pr_url: 'https://x/pr/1', git_branch: 'feature/a' })
  task(5, { pr_url: 'https://x/pr/1/', git_branch: 'feature/a' })
  raw.exec('INSERT INTO task_dependencies VALUES (3, 4)')
  expect(links().sort()).toEqual(['t2 pai t1', 't3 cita t2', 't3 dep t4', 't3 pai t1', 't4 pr t5'])
})

it('grupo grande de branch liga por uma tarefa aberta, não todos com todos', () => {
  for (let id = 1; id <= FULL_GROUP + 1; id++)
    task(id, { git_branch: 'epico', status: id === 1 ? 'finalizada' : 'proximas' })
  expect(load().edges.every(({ group }) => group === FULL_GROUP + 1)).toBe(true)
  const pr = links()
  expect(pr).toHaveLength(FULL_GROUP)
  expect(pr.every((text) => text.split(' ').includes('t2'))).toBe(true)
})

it('fato liga à tarefa de origem e aos arquivos, o mesmo nó que a tarefa mexeu', () => {
  task(1)
  touch(1, 'src/a.ts')
  touch(1, 'src/a.ts')
  fact(1, { task_id: 1, files: '[{"path":"src/a.ts"}]' })
  const view = load()
  const [file] = view.nodes.filter(({ kind }) => kind === 'arquivo')
  expect(file).toMatchObject({ name: 'src/a.ts', project_id: 1 })
  expect(links()).toEqual([`t1 arquivo ${file.id}`, 'f1 fato t1', `f1 fato ${file.id}`])
})

it('o mesmo caminho em projetos diferentes são dois arquivos', () => {
  task(1)
  task(2, { project_id: 2 })
  touch(1, 'src/a.ts')
  touch(2, 'src/a.ts')
  expect(
    load()
      .nodes.filter(({ kind }) => kind === 'arquivo')
      .map(({ project_id }) => project_id)
  ).toEqual([2, 1])
})

it('fato de todos e fato de projeto apagado ficam sem projeto, só o segundo marcado', () => {
  fact(1, { scope: 'todos', project_id: null })
  fact(2, { project_id: null })
  expect(node('f1')).toMatchObject({ project_id: null })
  expect(node('f1')).not.toHaveProperty('orphan')
  expect(node('f2')).toMatchObject({ project_id: null, orphan: true })
})

it('página mostra caderno e seção e fica no projeto que cita', () => {
  task(1)
  const notebook = createNotebook(db, { name: 'Guias' }).id
  const section = createSection(db, { notebook_id: notebook, name: 'Uso' }).id
  const page = createPage(db, { section_id: section, title: 'Publicar' }).id
  raw.prepare('UPDATE notebook_pages SET notes = ? WHERE id = ?').run(mention(['task', 1]), page)
  expect(node(`c${page}`)).toMatchObject({ name: 'Publicar', place: 'Guias · Uso', project_id: 1 })
  expect(links()).toEqual([`c${page} cita t1`])
})

it('tarefa arquivada fica fora, com as ligações dela', () => {
  task(1, { is_archived: 1 })
  task(2, { parent_task_id: 1 })
  fact(1, { task_id: 1 })
  expect(load().nodes.map(({ id }) => id)).toEqual(['t2', 'f1'])
  expect(links()).toEqual([])
})
