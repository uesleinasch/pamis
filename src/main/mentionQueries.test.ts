import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { searchMentions } from './mentionQueries'
import type { SqliteLike } from './tagQueries'

const SCHEMA = `
  CREATE TABLE areas (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, status TEXT DEFAULT 'active',
    color TEXT, area_id INTEGER, updated_at TEXT DEFAULT '2026-01-01');
  CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, status TEXT DEFAULT 'inbox',
    project_id INTEGER, parent_task_id INTEGER, is_archived INTEGER DEFAULT 0,
    updated_at TEXT DEFAULT '2026-01-01');
  CREATE TABLE contexts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, icon TEXT);
  CREATE TABLE notebooks (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE notebook_sections (id INTEGER PRIMARY KEY, notebook_id INTEGER, name TEXT NOT NULL);
  CREATE TABLE notebook_pages (id INTEGER PRIMARY KEY, section_id INTEGER, title TEXT NOT NULL DEFAULT '',
    updated_at TEXT DEFAULT '2026-01-01');
`

let db: SqliteLike

beforeEach(() => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(SCHEMA)
  raw.exec(`
    INSERT INTO areas VALUES (1, 'Produtos pessoais');
    INSERT INTO projects (id, name, color, area_id) VALUES (13, 'Pamis', '#E5484D', 1);
    INSERT INTO projects (id, name, status) VALUES (2, 'Criação antiga', 'archived');
    INSERT INTO tasks (id, name, status, project_id) VALUES (1, 'Criação de terminal', 'executando', 13);
    INSERT INTO tasks (id, name, parent_task_id) VALUES (2, 'Criação do teste', 1);
    INSERT INTO tasks (id, name) VALUES (3, 'Criação solta');
    INSERT INTO tasks (id, name, is_archived) VALUES (4, 'Criação arquivada', 1);
    INSERT INTO contexts VALUES (1, '@dev', '💻');
    INSERT INTO notebooks VALUES (1, 'Pamis');
    INSERT INTO notebook_sections VALUES (1, 1, 'Design');
    INSERT INTO notebook_pages (id, section_id, title) VALUES (1, 1, 'Critérios da criação');
  `)
  db = { prepare: (sql) => raw.prepare(sql), transaction: (fn) => fn }
})

describe('searchMentions', () => {
  it('agrupa por tipo, com a origem de cada item e sem arquivados', () => {
    const groups = searchMentions(db, 'cria')
    expect(groups.map((g) => g.type)).toEqual(['task', 'page'])
    const [tasks, pages] = groups
    expect(tasks.total).toBe(3)
    const byId = Object.fromEntries(tasks.items.map((t) => [t.id, t]))
    expect(byId[1]).toMatchObject({ origin: 'Pamis', color: '#E5484D', status: 'executando' })
    expect(byId[2]).toMatchObject({ origin: 'Pamis / Criação de terminal', color: '#E5484D' })
    expect(byId[3]).toMatchObject({ origin: 'Sem projeto', color: null })
    expect(pages.items[0]).toMatchObject({
      label: 'Critérios da criação',
      origin: 'Pamis / Design'
    })
  })

  it('projeto traz a área e contexto o ícone', () => {
    const groups = searchMentions(db, 'pa')
    expect(groups.find((g) => g.type === 'project')?.items[0]).toMatchObject({
      label: 'Pamis',
      origin: 'Produtos pessoais'
    })
    expect(searchMentions(db, 'dev')[0].items[0]).toMatchObject({ type: 'context', icon: '💻' })
  })

  it('corta em 5 por grupo e conta o total; pedir o grupo traz mais', () => {
    for (let i = 0; i < 7; i++) db.prepare('INSERT INTO tasks (name) VALUES (?)').run(`Extra ${i}`)
    const [group] = searchMentions(db, 'extra')
    expect(group.items).toHaveLength(5)
    expect(group.total).toBe(7)
    const [all] = searchMentions(db, 'extra', { type: 'task', limit: 50 })
    expect(all.items).toHaveLength(7)
  })

  it('página sem título ganha o rótulo padrão', () => {
    db.prepare(`INSERT INTO notebook_pages (section_id, title) VALUES (1, '')`).run()
    const pages = searchMentions(db, '').find((g) => g.type === 'page')
    expect(pages?.items.map((p) => p.label)).toContain('Página sem título')
  })
})
