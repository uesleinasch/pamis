import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { confirmed, tempDir } from './fixtures'
import { e2eApp, type Json } from './harness'

const { mcp, fail, query, sql, stop, start, userData } = e2eApp()

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const structure = (entity: string, action: string, args: Json = {}): Promise<Json> =>
  mcp('manage_structure', { entity, action, ...args })
const removeStructure = (entity: string, target: string | number): Promise<Json> =>
  confirmed(mcp, fail, 'manage_structure', { entity, action: 'delete', target })
const taskRow = (id: number): Json => query('SELECT * FROM tasks WHERE id = ?', [id])[0]
const ids = (result: Json): number[] => (result.tasks as Json[]).map((task) => task.id)
const tagsOf = (id: number): string[] =>
  query(
    'SELECT g.name FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id = ? ORDER BY g.name',
    [id]
  ).map((row) => row.name)
const contextsOf = (id: number): string[] =>
  query(
    'SELECT c.name FROM task_contexts tc JOIN contexts c ON c.id = tc.context_id WHERE tc.task_id = ? ORDER BY c.name',
    [id]
  ).map((row) => row.name)
const localDate = (offsetDays = 0): string => {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

describe('Regras de tarefa: listagens, estrutura, marcos e planejamento', () => {
  it('E2E-TAR-18 retrato GTD conta inbox, sem projeto, atrasadas, bloqueadas e someday', async () => {
    const empty = await mcp('organize_overview', { today: localDate() })
    expect(empty.inbox.total).toBe(0)

    const home = (await structure('project', 'create', { name: 'Casa nova' })).created.id
    await create('Ligar para o eletricista')
    await create('Separar caixas da mudança', { project: home })
    const late = await create('Pagar o condomínio', { due_date: localDate(-2), status: 'proximas' })
    await create('Pagar a luz', { due_date: localDate(-1), status: 'finalizada' })
    const blocker = await create('Receber as chaves', { project: home, status: 'proximas' })
    const blocked = await create('Montar os móveis', { project: home, status: 'proximas' })
    await mcp('task_dependencies', { action: 'add', task_id: blocked, depends_on_id: blocker })
    await create('Aprender marcenaria', { status: 'someday' })
    const parent = await create('Pintar a sala', { project: home, status: 'proximas' })
    await create('Comprar tinta', { parent_task_id: parent })

    const overview = await mcp('organize_overview', { today: localDate(), sample_size: 5 })

    expect(overview.inbox.total).toBe(2)
    expect(overview.without_project.total).toBe(4)
    expect(overview.overdue).toMatchObject({ total: 1, sample: [{ id: late }] })
    expect(overview.blocked).toMatchObject({ total: 1, sample: [{ id: blocked }] })
    expect(overview.someday.total).toBe(1)
    expect(overview.metrics).toBeTypeOf('object')
    expect((await mcp('organize_overview', { today: localDate(), sample_size: 0 })).inbox).toEqual({
      total: 2,
      sample: []
    })
  })

  it('E2E-TAR-19 search_tasks filtra, ordena e pagina no SQL, sem subtarefas nem arquivadas', async () => {
    const project = (await structure('project', 'create', { name: 'Reforma da cozinha' })).created
      .id
    const phone = (await structure('context', 'create', { name: '@fornecedor' })).created.id
    const sink = await create('Trocar a pia', {
      project,
      due_date: '2027-03-20',
      contexts: [phone],
      category: 'urgente'
    })
    const tiles = await create('Escolher o azulejo', { project, due_date: '2027-03-15' })
    const paint = await create('Orçar a pintura', { project, due_date: '2027-03-18' })
    const loose = await create('Doar o fogão velho', { due_date: '2027-03-17' })
    await create('Medir a bancada', { parent_task_id: sink })
    const archived = await create('Demolir a parede', { project })
    await mcp('bulk_update_tasks', { ids: [archived], archive: true })

    const byDue = await mcp('search_tasks', { project: 'Reforma da cozinha', sort: 'due_date' })
    expect(byDue.total).toBe(3)
    expect(ids(byDue)).toEqual([tiles, paint, sink])

    const page = await mcp('search_tasks', { project, sort: 'due_date', limit: 1, offset: 1 })
    expect(page.total).toBe(3)
    expect(ids(page)).toEqual([paint])

    const window = await mcp('search_tasks', {
      project,
      dueAfter: '2027-03-16',
      dueBefore: '2027-03-19'
    })
    expect(ids(window)).toEqual([paint])

    expect(ids(await mcp('search_tasks', { context: '@fornecedor' }))).toEqual([sink])
    expect(ids(await mcp('search_tasks', { project, category: 'urgente' }))).toEqual([sink])
    expect(ids(await mcp('search_tasks', { project, archived: true }))).toEqual([archived])

    const withoutProject = ids(await mcp('search_tasks', { withoutProject: true, limit: 200 }))
    expect(withoutProject).toContain(loose)
    expect(withoutProject).not.toContain(sink)

    expect(
      (await fail('search_tasks', { project, withoutProject: true })).code,
      'project e withoutProject juntos'
    ).toBe('validation')
    expect((await fail('search_tasks', { project: 'Reforma do banheiro' })).code).toBe('not_found')
    expect((await fail('search_tasks', { context: '@ninguém' })).code).toBe('not_found')

    await mcp('bulk_update_tasks', { ids: [archived], archive: false })
    expect((await mcp('search_tasks', { project })).total).toBe(4)
  })

  it('E2E-TAR-20 update_task grava cada campo, troca listas inteiras e limpa a hora com a data', async () => {
    const id = await create('Preparar a apresentação', { tags: ['trabalho', 'slides'] })

    await mcp('update_task', {
      id,
      name: 'Preparar a apresentação do trimestre',
      description: 'Números do Q4',
      category: 'prioridade',
      energy: 'alto',
      scheduled_date: '2027-01-11',
      scheduled_time: '09:00',
      scheduled_end_time: '10:30',
      due_date: '2027-01-12',
      due_time: '18:00',
      waiting_for: 'dados do financeiro',
      external_url: 'https://example.com/q4',
      time_limit_minutes: 90,
      recurrence: { type: 'weekly', day_of_week: 1 },
      tags: ['trimestre'],
      contexts: ['@computador']
    })
    expect(taskRow(id)).toMatchObject({
      name: 'Preparar a apresentação do trimestre',
      description: 'Números do Q4',
      category: 'prioridade',
      energy_level: 'alto',
      scheduled_date: '2027-01-11',
      scheduled_time: '09:00',
      scheduled_end_time: '10:30',
      due_date: '2027-01-12',
      due_time: '18:00',
      waiting_for: 'dados do financeiro',
      external_url: 'https://example.com/q4',
      time_limit_seconds: 5400
    })
    expect(JSON.parse(taskRow(id).recurrence_rule)).toMatchObject({ type: 'weekly', dayOfWeek: 1 })
    expect(tagsOf(id)).toEqual(['trimestre'])
    expect(contextsOf(id)).toEqual(['@computador'])

    await mcp('update_task', {
      id,
      due_date: null,
      scheduled_date: null,
      recurrence: null,
      external_url: null,
      waiting_for: null,
      tags: [],
      contexts: []
    })
    expect(taskRow(id)).toMatchObject({
      due_date: null,
      due_time: null,
      scheduled_date: null,
      scheduled_time: null,
      scheduled_end_time: null,
      recurrence_rule: null,
      external_url: null,
      waiting_for: null
    })
    expect(tagsOf(id)).toEqual([])
    expect(contextsOf(id)).toEqual([])

    expect((await fail('update_task', { id, contexts: ['@inexistente'] })).code).toBe('not_found')
    expect((await fail('update_task', { id, project: 'Projeto fantasma' })).code).toBe('not_found')
  })

  it('E2E-TAR-21 marcos: um início e um fim por projeto e o marco sai quando a task muda de projeto', async () => {
    const site = (await structure('project', 'create', { name: 'Site novo' })).created.id
    const app = (await structure('project', 'create', { name: 'App novo' })).created.id
    const milestone = (name: string, kind: string, project: number): Promise<Json> =>
      mcp('project_milestones', { action: 'create', project, name, kind })

    const kickoff = (await milestone('Kickoff', 'inicio', site)).created
    await milestone('Lançamento', 'fim', site)
    await milestone('Protótipo', 'desenvolvimento', site)
    await milestone('Testes', 'desenvolvimento', site)
    const second = await fail('project_milestones', {
      action: 'create',
      project: site,
      name: 'Outro começo',
      kind: 'inicio'
    })
    expect(second.message).toContain('já tem um marco de')
    await milestone('Início do app', 'inicio', app)

    expect(
      (await fail('create_task', { name: 'Sem projeto', milestone: 'Kickoff' })).message
    ).toContain('precisa estar num projeto')

    const task = await create('Briefing com o cliente', { project: site, milestone: 'Kickoff' })
    expect(taskRow(task).milestone_id).toBe(kickoff)
    const other = await create('Wireframes', { project: app })
    expect((await fail('update_task', { id: other, milestone: 'Kickoff' })).code).toBe('not_found')

    await mcp('update_task', { id: task, project: app })
    expect(taskRow(task)).toMatchObject({ project_id: app, milestone_id: null })

    await mcp('update_task', { id: task, project: site, milestone: kickoff })
    expect(taskRow(task).milestone_id).toBe(kickoff)
    await mcp('bulk_update_tasks', { ids: [task], project: 'App novo' })
    expect(taskRow(task)).toMatchObject({ project_id: app, milestone_id: null })

    await mcp('update_task', { id: task, project: site, milestone: 'Kickoff' })
    await mcp('update_task', { id: task, milestone: null })
    expect(taskRow(task).milestone_id).toBeNull()

    await mcp('update_task', { id: task, milestone: 'Kickoff' })
    await removeStructure('project', 'Site novo')
    expect(taskRow(task)).toMatchObject({ project_id: null, milestone_id: null })
    expect(query('SELECT id FROM project_milestones WHERE project_id = ?', [site])).toEqual([])
    expect(query('SELECT id FROM project_milestones WHERE project_id = ?', [app])).toHaveLength(1)
  })

  it('E2E-TAR-22 área, meta e projeto: editar, concluir a meta e excluir sem apagar o resto', async () => {
    const area = (
      await structure('area', 'create', { name: 'Saúde', fields: { description: 'Corpo' } })
    ).created.id
    const goal = (
      await structure('goal', 'create', {
        name: 'Correr 10 km',
        fields: { horizon: 3, area_id: 'Saúde' }
      })
    ).created.id
    const project = (
      await structure('project', 'create', {
        name: 'Treino de corrida',
        fields: { area_id: area, goal_id: 'Correr 10 km' }
      })
    ).created.id
    const run = await create('Treino intervalado', { project })

    const dir = tempDir()
    await structure('project', 'update', {
      target: project,
      name: 'Treino de corrida 2027',
      fields: {
        outcome: 'Prova de março',
        status: 'someday',
        color: '#10b981',
        due_date: '2027-03-28',
        working_dir: dir
      }
    })
    expect(query('SELECT * FROM projects WHERE id = ?', [project])[0]).toMatchObject({
      name: 'Treino de corrida 2027',
      outcome: 'Prova de março',
      status: 'someday',
      color: '#10b981',
      due_date: '2027-03-28',
      working_dir: dir,
      area_id: area,
      goal_id: goal
    })
    const protectedDir = await fail('manage_structure', {
      entity: 'project',
      action: 'update',
      target: project,
      fields: { working_dir: '/etc' }
    })
    expect(protectedDir.message).toContain('Pasta protegida')
    expect(query('SELECT working_dir FROM projects WHERE id = ?', [project])[0].working_dir).toBe(
      dir
    )

    await structure('area', 'update', {
      target: 'Saúde',
      name: 'Saúde e esporte',
      fields: { icon: '🏃', description: '' }
    })
    expect(query('SELECT name, icon, description FROM areas WHERE id = ?', [area])[0]).toEqual({
      name: 'Saúde e esporte',
      icon: '🏃',
      description: null
    })

    await structure('goal', 'update', { target: goal, fields: { done: true, horizon: 4 } })
    const doneAt = query('SELECT done_at, horizon FROM goals WHERE id = ?', [goal])[0]
    expect(doneAt.horizon).toBe(4)
    expect(doneAt.done_at).toMatch(/^\d{4}-\d{2}-\d{2} /)
    await structure('goal', 'update', {
      target: goal,
      name: 'Correr 21 km',
      fields: { done: true }
    })
    expect(query('SELECT done_at FROM goals WHERE id = ?', [goal])[0].done_at).toBe(doneAt.done_at)
    await structure('goal', 'update', { target: goal, fields: { done: false } })
    expect(query('SELECT done_at FROM goals WHERE id = ?', [goal])[0].done_at).toBeNull()

    await removeStructure('goal', goal)
    await removeStructure('area', area)
    expect(query('SELECT area_id, goal_id FROM projects WHERE id = ?', [project])[0]).toEqual({
      area_id: null,
      goal_id: null
    })
    expect(taskRow(run).project_id).toBe(project)
  })

  it('E2E-TAR-23 contextos e tags: renomear, mesclar e excluir mantêm as tasks', async () => {
    const id = await create('Revisar o contrato', { tags: ['jurídico', 'contrato'] })
    const other = await create('Assinar o aditivo', { tags: ['contrato'] })
    const context = (await structure('context', 'create', { name: '@cartório' })).created.id
    await mcp('update_task', { id, contexts: [context, '@telefone'] })

    await structure('context', 'update', { target: context, name: '@tabelião' })
    expect(contextsOf(id)).toEqual(['@tabelião', '@telefone'])
    const clash = await fail('manage_structure', {
      entity: 'context',
      action: 'update',
      target: '@tabelião',
      name: '@telefone'
    })
    expect(clash.message).toContain('Já existe um contexto')

    await structure('tag', 'update', { target: 'jurídico', name: 'legal' })
    await confirmed(mcp, fail, 'manage_structure', {
      entity: 'tag',
      action: 'merge_tag',
      target: 'contrato',
      into: 'legal'
    })
    expect(tagsOf(id)).toEqual(['legal'])
    expect(tagsOf(other)).toEqual(['legal'])
    expect(query("SELECT id FROM tags WHERE name = 'contrato'")).toEqual([])

    await removeStructure('context', '@tabelião')
    await removeStructure('tag', 'legal')
    expect(contextsOf(id)).toEqual(['@telefone'])
    expect(tagsOf(id)).toEqual([])
    expect(taskRow(id).name).toBe('Revisar o contrato')
  })

  it('E2E-TAR-24 planejar o dia: ordem do dia, horário e blocos de tempo na agenda', async () => {
    const day = '2027-02-08'
    const first = await create('Responder e-mails')
    const second = await create('Escrever o relatório')
    const third = await create('Reunião de alinhamento')

    await mcp('plan_day', {
      schedule: [
        { task_id: third, date: day, start_time: '15:00', end_time: '16:00', order: 2 },
        { task_id: first, date: day, order: 0 },
        { task_id: second, date: day, order: 1 }
      ]
    })
    const agenda = await mcp('agenda', { range: 'day', date: day })
    expect(ids(agenda), 'com horário primeiro, depois a ordem do dia').toEqual([
      third,
      first,
      second
    ])
    expect(taskRow(third)).toMatchObject({ scheduled_time: '15:00', scheduled_end_time: '16:00' })

    expect(
      (
        await fail('plan_day', {
          create_blocks: [{ task_id: second, date: day, start_time: '11:00', end_time: '10:00' }]
        })
      ).code
    ).toBe('validation')
    const blocks = await mcp('plan_day', {
      create_blocks: [{ task_id: second, date: day, start_time: '09:00', end_time: '11:00' }]
    })
    const block = blocks.created_blocks[0].id
    expect((await mcp('agenda', { range: 'day', date: day })).time_blocks).toMatchObject([
      { id: block, task_id: second, start_time: '09:00', end_time: '11:00' }
    ])
    const week = await mcp('agenda', { range: 'week', date: day })
    expect(week.schedule.find((d: Json) => d.date === day).tasks.map((t: Json) => t.id)).toEqual([
      third,
      first,
      second
    ])
    expect(week.time_blocks.map((b: Json) => b.id)).toContain(block)
    expect(
      (await mcp('agenda', { range: 'month', date: '2027-02' })).time_blocks.map((b: Json) => b.id)
    ).toContain(block)

    await mcp('plan_day', { delete_block_ids: [block], schedule: [{ task_id: first, date: null }] })
    expect(query('SELECT id FROM time_blocks WHERE id = ?', [block])).toEqual([])
    expect(ids(await mcp('agenda', { range: 'day', date: day }))).toEqual([third, second])
    expect((await fail('plan_day', { delete_block_ids: [block] })).code).toBe('not_found')
  })

  it('E2E-TAR-25 banco de uma versão sem someday migra sem perder tasks nem sessões', async () => {
    await stop()
    for (const suffix of ['', '-wal', '-shm'])
      rmSync(join(userData, `ticktask.db${suffix}`), { force: true })
    sql(`CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      total_seconds INTEGER DEFAULT 0,
      time_limit_seconds INTEGER,
      status TEXT DEFAULT 'inbox' CHECK(status IN ('inbox', 'aguardando', 'proximas', 'executando', 'finalizada')),
      is_running INTEGER DEFAULT 0,
      is_archived INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`)
    sql(`CREATE TABLE time_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      start_time DATETIME NOT NULL,
      end_time DATETIME,
      duration_seconds INTEGER,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )`)
    sql(`INSERT INTO tasks (id, name, description, total_seconds, status, created_at)
      VALUES (41, 'Fechar o balanço', 'Planilha de 2024', 3600, 'finalizada', '2024-03-01 10:00:00'),
             (42, 'Ler o livro de GTD', NULL, 0, 'proximas', '2024-03-02 10:00:00')`)
    sql(`INSERT INTO time_entries (task_id, start_time, end_time, duration_seconds)
      VALUES (41, '2024-03-01T10:00:00.000Z', '2024-03-01T11:00:00.000Z', 3600)`)

    await start()

    expect(
      query(
        'SELECT id, name, description, total_seconds, status, category, project_id, created_at FROM tasks ORDER BY id'
      )
    ).toEqual([
      {
        id: 41,
        name: 'Fechar o balanço',
        description: 'Planilha de 2024',
        total_seconds: 3600,
        status: 'finalizada',
        category: 'normal',
        project_id: null,
        created_at: '2024-03-01 10:00:00'
      },
      {
        id: 42,
        name: 'Ler o livro de GTD',
        description: null,
        total_seconds: 0,
        status: 'proximas',
        category: 'normal',
        project_id: null,
        created_at: '2024-03-02 10:00:00'
      }
    ])
    expect(query('SELECT task_id, duration_seconds FROM time_entries')).toEqual([
      { task_id: 41, duration_seconds: 3600 }
    ])
    await mcp('update_task', { id: 42, status: 'someday' })
    expect(taskRow(42).status).toBe('someday')
    expect(query('PRAGMA foreign_key_check')).toEqual([])
  })
})
