import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addFinding,
  addFindingCheck,
  ensureFindingSchema,
  listFileFindings
} from './findingQueries'
import { rankFindings } from './findingRules'
import type { SqliteLike } from './tagQueries'
import {
  findingsInScope,
  linkedTasks,
  loadTaskGraph,
  pathBetween,
  scopesOfDirectory,
  taskScopes,
  tasksOfFile,
  withoutFlood,
  type TaskGraph
} from './taskGraphQueries'
import { addTaskHistoryEntry, ensureTaskHistorySchema } from './taskHistoryQueries'

let raw: DatabaseSync
let db: SqliteLike
let clock = 0

beforeEach(() => {
  clock = 0
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, working_dir TEXT);
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY, name TEXT, status TEXT DEFAULT 'finalizada', description TEXT,
      notes TEXT, updated_at TEXT, is_archived INTEGER DEFAULT 0, parent_task_id INTEGER,
      project_id INTEGER, milestone_id INTEGER, git_branch TEXT, pr_url TEXT, working_dir TEXT,
      worktree_dir TEXT);
    CREATE TABLE task_dependencies (task_id INTEGER, depends_on_task_id INTEGER);
    INSERT INTO projects VALUES (1, 'Um', '/repo/um'), (2, 'Dois', '~/dois/');
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureTaskHistorySchema(db)
  ensureFindingSchema(db)
})

const task = (id: number, fields: Record<string, string | number> = {}): void => {
  const row = {
    id,
    name: `T${id}`,
    updated_at: `2026-01-01 00:00:${String(++clock).padStart(2, '0')}`,
    ...fields
  }
  const columns = Object.keys(row)
  raw
    .prepare(`INSERT INTO tasks (${columns}) VALUES (${columns.map(() => '?')})`)
    .run(...Object.values(row))
}
const touch = (task_id: number, path: string, why?: string): number =>
  addTaskHistoryEntry(db, { task_id, summary: 'fiz', files: [{ path, why }] }, 'mcp')
const find = (task_id: number, source_task_id: number, text: string, path = 'src/a.ts'): number =>
  addFinding(db, { task_id, source_task_id, agent: 'ana', text, files: [{ path }] }).id
const depends = (id: number, on: number): void => {
  raw.prepare('INSERT INTO task_dependencies VALUES (?, ?)').run(id, on)
}
const citing = (id: number, entityType = 'task'): string =>
  JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'mention', attrs: { id, label: 'x', entityType } }] }
    ]
  })
const graph = (options: { include?: number[]; archived?: boolean } = {}): TaskGraph =>
  loadTaskGraph(db, { home: '/casa', ...options })
const linksOf = (id: number, options = {}): Record<number, string[]> =>
  Object.fromEntries(linkedTasks(graph(options), id).map((item) => [item.task.id, item.links]))
const pathIds = (from: number, to: number, limits?: { depth: number; visited: number }): number[] =>
  pathBetween(graph(), from, to, limits).tasks.map((item) => item.task.id)

describe('ligações', () => {
  it('pai e filha, com as irmãs por último', () => {
    task(1)
    task(2, { parent_task_id: 1 })
    task(3, { parent_task_id: 1 })
    expect(linksOf(1)).toEqual({ 2: ['filha'], 3: ['filha'] })
    expect(linksOf(2)).toEqual({ 1: ['pai'], 3: ['irma'] })
  })

  it('dependência nos dois sentidos', () => {
    task(1)
    task(2)
    depends(2, 1)
    expect(linksOf(2)).toEqual({ 1: ['requisito'] })
    expect(linksOf(1)).toEqual({ 2: ['dependente'] })
  })

  it('menção nos dois sentidos; página, a própria task e nota quebrada não contam', () => {
    task(1)
    task(2, { notes: citing(1) })
    task(3, { notes: citing(1, 'page') })
    task(4, { notes: citing(4) })
    task(5, { notes: '{"mention" quebrada' })
    expect(linksOf(2)).toEqual({ 1: ['citada'] })
    expect(linksOf(1)).toEqual({ 2: ['cita'] })
    expect(linksOf(4)).toEqual({})
  })

  it('mesmo marco, PR e branch; vazia e fixa não ligam', () => {
    task(1, { milestone_id: 7, git_branch: 'feature/x', pr_url: 'https://g/pull/1' })
    task(2, { milestone_id: 7 })
    task(3, { git_branch: 'feature/x' })
    task(4, { pr_url: 'https://g/pull/1/' })
    expect(linksOf(1)).toEqual({ 2: ['mesmo_marco'], 3: ['mesma_branch'], 4: ['mesmo_pr'] })
    for (const branch of ['', 'production', 'main', 'master', 'develop']) {
      raw.prepare('UPDATE tasks SET git_branch = ?').run(branch)
      expect(linksOf(3)).toEqual({})
    }
  })

  it('branch de mesmo nome em outro projeto não liga', () => {
    task(1, { project_id: 1, git_branch: 'feature/x' })
    task(2, { project_id: 2, git_branch: 'feature/x' })
    task(3, { working_dir: '/repo/um', git_branch: 'feature/x' })
    expect(linksOf(1)).toEqual({ 3: ['mesma_branch'] })
    expect(linksOf(2)).toEqual({})
  })

  it('mesmo arquivo por checkpoint e por achado, só no mesmo projeto ou pasta', () => {
    task(1, { project_id: 1 })
    task(2, { project_id: 1, worktree_dir: '/arvores/um' })
    task(3, { project_id: 2 })
    task(4, { working_dir: '/repo/um/' })
    task(5)
    for (const id of [1, 3, 4, 5]) touch(id, 'src/a.ts')
    find(2, 2, 'x')
    const [first, second] = linkedTasks(graph(), 1)
    expect([first.task.id, second.task.id]).toEqual([4, 2])
    expect(second).toMatchObject({ links: ['mesmo_arquivo', 'mesmo_projeto'], files: ['src/a.ts'] })
    expect(linksOf(3)).toEqual({})
    expect(linksOf(5)).toEqual({})
  })

  it('subtarefa sem projeto usa o da pai no escopo do arquivo', () => {
    task(1, { project_id: 1 })
    task(2, { parent_task_id: 1 })
    task(3, { project_id: 1 })
    touch(2, 'src/a.ts')
    touch(3, 'src/a.ts')
    expect(linksOf(3)[2]).toEqual(['mesmo_arquivo', 'mesmo_projeto'])
  })

  it('várias razões numa linha só, em ordem de força e depois da mais recente', () => {
    task(1, { project_id: 1, git_branch: 'feature/x' })
    task(2, { project_id: 1, parent_task_id: 1, git_branch: 'feature/x', notes: citing(1) })
    task(3, { project_id: 1 })
    task(4, { project_id: 1 })
    task(5)
    depends(1, 5)
    const found = linkedTasks(graph(), 1)
    expect(found.map((item) => item.task.id)).toEqual([2, 5, 4, 3])
    expect(found[0].links).toEqual(['filha', 'cita', 'mesma_branch', 'mesmo_projeto'])
  })

  it('o teto só corta quem está ligado apenas por ser irmã ou do mesmo projeto', () => {
    task(1, { project_id: 1, parent_task_id: 100 })
    for (let id = 2; id < 12; id++) task(id, { project_id: 1 })
    for (let id = 12; id < 22; id++) task(id, { parent_task_id: 100 })
    task(30, { project_id: 1 })
    depends(1, 30)
    const found = linkedTasks(graph(), 1)
    expect(found).toHaveLength(21)
    expect(withoutFlood(found, 3).map((item) => item.task.id)).toEqual([30, 21, 20, 19, 11, 10, 9])
  })

  it('arquivada fica de fora, salvo a consultada e a pedido', () => {
    task(1, { is_archived: 1 })
    task(2, { parent_task_id: 1 })
    expect(linksOf(2)).toEqual({})
    expect(linksOf(1, { include: [1] })).toEqual({ 2: ['filha'] })
    expect(linksOf(2, { archived: true })).toEqual({ 1: ['pai'] })
  })
})

describe('caminho', () => {
  it('direto, longo pela pai, inexistente e a mesma task', () => {
    task(1)
    task(2, { parent_task_id: 1 })
    task(3, { parent_task_id: 1, git_branch: 'b' })
    task(4, { git_branch: 'b' })
    task(5)
    expect(pathIds(1, 2)).toEqual([1, 2])
    expect(pathIds(2, 4)).toEqual([2, 1, 3, 4])
    expect(pathBetween(graph(), 2, 4).tasks.map((item) => item.links)).toEqual([
      [],
      ['pai'],
      ['filha'],
      ['mesma_branch']
    ])
    expect(pathBetween(graph(), 1, 5)).toEqual({ tasks: [], cut: false })
    expect(pathIds(1, 1)).toEqual([1])
  })

  it('termina num ciclo e escolhe a cadeia mais curta', () => {
    for (let id = 1; id <= 5; id++) task(id)
    depends(1, 2)
    depends(2, 3)
    depends(3, 1)
    depends(3, 4)
    expect(pathIds(1, 4)).toEqual([1, 3, 4])
    expect(pathIds(1, 5)).toEqual([])
  })

  it('para na profundidade e no teto de visitadas', () => {
    for (let id = 1; id <= 7; id++) task(id)
    for (let id = 1; id < 7; id++) depends(id, id + 1)
    expect(pathIds(1, 6)).toHaveLength(6)
    expect(pathBetween(graph(), 1, 7)).toEqual({ tasks: [], cut: false })
    expect(pathIds(1, 7, { depth: 6, visited: 7 })).toHaveLength(7)
    expect(pathBetween(graph(), 1, 6, { depth: 5, visited: 3 })).toEqual({ tasks: [], cut: true })
  })

  it('mesmo projeto só entra quando não há outra cadeia', () => {
    task(1, { project_id: 1 })
    task(2, { project_id: 1 })
    task(3, { project_id: 1 })
    depends(1, 3)
    depends(3, 2)
    expect(pathIds(1, 2)).toEqual([1, 3, 2])
    raw.exec('DELETE FROM task_dependencies')
    expect(pathBetween(graph(), 1, 2).tasks[1]).toMatchObject({ links: ['mesmo_projeto'] })
  })
})

describe('arquivo', () => {
  it('quem mexeu, com o motivo, e os achados por score, mesmo de pai finalizada', () => {
    task(1, { project_id: 1 })
    task(2, { parent_task_id: 1 })
    task(3, { project_id: 2 })
    task(4, { project_id: 1 })
    touch(2, 'src/a.ts', 'falta o teste')
    touch(2, 'src/a.ts')
    touch(3, 'src/a.ts')
    find(1, 2, 'sem conferência')
    const proved = find(1, 4, 'provado')
    const denied = find(1, 1, 'contestado')
    find(3, 3, 'de outro projeto')
    addFindingCheck(db, { finding_id: proved, kind: 'proved', agent: 'bia', files: [] })
    addFindingCheck(db, { finding_id: denied, kind: 'contradicted', agent: 'bia', files: [] })

    const g = graph()
    const scopes = taskScopes(g, g.tasks.get(4)!)
    expect(tasksOfFile(g, 'src/a.ts', scopes)).toMatchObject([
      { task: { id: 2 }, links: ['checkpoint', 'achado'], why: 'falta o teste' },
      { task: { id: 4 }, links: ['achado'] }
    ])
    const findings = findingsInScope(g, listFileFindings(db, 'src/a.ts'), scopes)
    expect(rankFindings(findings, () => true).map((item) => item.text)).toEqual([
      'provado',
      'sem conferência'
    ])
    expect(listFileFindings(db, 'src/b.ts')).toEqual([])
  })

  it('a pasta dá o escopo: raiz, subpasta, worktree e ~; a mais específica vence', () => {
    task(1, { project_id: 1, worktree_dir: '/repo/um/.arvores/x' })
    task(2, { working_dir: '/repo' })
    const g = graph()
    const um = ['project:1', 'folder:/repo/um']
    expect(scopesOfDirectory(g, '/repo/um/src')).toEqual({ root: '/repo/um', scopes: um })
    expect(scopesOfDirectory(g, '/repo/um/.arvores/x/src')).toEqual({
      root: '/repo/um/.arvores/x',
      scopes: um
    })
    expect(scopesOfDirectory(g, '/repo/umbigo')).toMatchObject({ root: '/repo' })
    expect(scopesOfDirectory(g, '/casa/dois')).toEqual({
      root: '/casa/dois',
      scopes: ['project:2', 'folder:/casa/dois']
    })
    expect(scopesOfDirectory(g, '/outra')).toBeNull()
  })
})
