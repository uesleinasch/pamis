import { describe, expect, it } from 'vitest'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, call, fail, query } = app

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const structure = (args: Json): Promise<Json> => mcp('manage_structure', args)
const row = (table: string, id: number): Json =>
  query(`SELECT * FROM ${table} WHERE id = ?`, [id])[0]

async function confirmed(tool: string, args: Json): Promise<{ preview: Json; result: Json }> {
  const preview = await call(tool, args)
  expect(preview.body.code, JSON.stringify(preview.body)).toBe('needs_confirmation')
  const result = await mcp(tool, { ...args, confirm_token: preview.body.confirm_token })
  return { preview: preview.body, result }
}

describe('Estrutura pelo MCP (manage_structure)', () => {
  it('área, meta e projeto se ligam pelo nome; remover pede confirmação e só desfaz o vínculo', async () => {
    const area = (await structure({ entity: 'area', action: 'create', name: 'Saúde' })).created
    expect(
      (await fail('manage_structure', { entity: 'goal', action: 'create', name: 'Correr' })).code
    ).toBe('validation')
    const goal = (
      await structure({
        entity: 'goal',
        action: 'create',
        name: 'Correr 10 km',
        fields: { horizon: 3, area_id: 'Saúde' }
      })
    ).created
    expect(goal).toMatchObject({ horizon: 3, area_id: area.id })

    const project = (
      await structure({
        entity: 'project',
        action: 'create',
        name: 'Treino de corrida',
        fields: { area_id: 'Saúde', goal_id: 'Correr 10 km', outcome: 'Prova em março' }
      })
    ).created
    expect(row('projects', project.id)).toMatchObject({ area_id: area.id, goal_id: goal.id })
    const task = await create('Comprar tênis', { project: 'Treino de corrida' })

    const { projects, goals, areas } = await mcp('list_structure', {})
    expect((projects as Json[]).find((p) => p.id === project.id)).toMatchObject({ task_count: 1 })
    expect((goals as Json[]).map((g) => g.name)).toContain('Correr 10 km')
    expect((areas as Json[]).map((a) => a.name)).toContain('Saúde')

    await structure({ entity: 'goal', action: 'update', target: goal.id, fields: { done: true } })
    expect(row('goals', goal.id).done_at).toBeTruthy()
    await structure({ entity: 'goal', action: 'update', target: goal.id, fields: { done: false } })
    expect(row('goals', goal.id).done_at).toBeNull()

    const goalDelete = await confirmed('manage_structure', {
      entity: 'goal',
      action: 'delete',
      target: 'Correr 10 km'
    })
    expect(goalDelete.preview.message).toContain('1 projeto(s) dela ficam sem meta')
    expect(row('goals', goal.id)).toBeUndefined()
    expect(row('projects', project.id)).toMatchObject({ goal_id: null, area_id: area.id })

    await confirmed('manage_structure', { entity: 'area', action: 'delete', target: area.id })
    expect(row('projects', project.id).area_id).toBeNull()

    const projectDelete = await confirmed('manage_structure', {
      entity: 'project',
      action: 'delete',
      target: 'Treino de corrida'
    })
    expect(projectDelete.preview.message).toContain('1 task(s) desse projeto ficam sem projeto')
    expect(row('projects', project.id)).toBeUndefined()
    expect(row('tasks', task)).toMatchObject({ name: 'Comprar tênis', project_id: null })
  })

  it('contexto: renomear aparece nas tasks, nome repetido é recusado e remover só desvincula', async () => {
    const ctxId = (await structure({ entity: 'context', action: 'create', name: '@rua' })).created
      .id as number
    const task = await create('Passar no correio', { contexts: ['@rua'] })

    expect(
      (await fail('manage_structure', { entity: 'context', action: 'create', name: '@rua' }))
        .message
    ).toContain('Já existe um contexto chamado "@rua"')

    await structure({ entity: 'context', action: 'update', target: '@rua', name: '@centro' })
    const { task: renamed } = await mcp('get_task', { id: task })
    expect((renamed.contexts as Json[]).map((c) => c.name)).toEqual(['@centro'])

    const { preview } = await confirmed('manage_structure', {
      entity: 'context',
      action: 'delete',
      target: '@centro'
    })
    expect(preview.message).toContain('desvincula 1 task(s)')
    expect(row('contexts', ctxId)).toBeUndefined()
    expect(row('tasks', task).name).toBe('Passar no correio')
    expect(query('SELECT * FROM task_contexts WHERE task_id = ?', [task])).toEqual([])
  })

  it('mesclar tag passa as tasks para a de destino e apaga a de origem, só com confirmação', async () => {
    const a = await create('Ler artigo', { tags: ['leitura'] })
    const b = await create('Ler livro', { tags: ['livros', 'leitura'] })
    const c = await create('Comprar livro', { tags: ['livros'] })
    const tagIds = (): Json =>
      Object.fromEntries(
        query('SELECT name, id FROM tags WHERE name IN (?, ?)', ['leitura', 'livros']).map((t) => [
          t.name,
          t.id
        ])
      )
    const before = tagIds()

    const { preview } = await confirmed('manage_structure', {
      entity: 'tag',
      action: 'merge_tag',
      target: 'leitura',
      into: 'livros'
    })
    expect(preview.preview).toMatchObject({ from: { name: 'leitura' }, into: { name: 'livros' } })
    expect(tagIds()).toEqual({ livros: before.livros })
    for (const id of [a, b, c]) {
      const { task } = await mcp('get_task', { id })
      expect((task.tags as Json[]).map((t) => t.name)).toEqual(['livros'])
    }
  })

  it('recusa campo desconhecido, pasta protegida, horizonte fora de 3–5 e update vazio', async () => {
    await structure({ entity: 'project', action: 'create', name: 'Casa' })
    const refused: Array<[Json, string]> = [
      [{ entity: 'project', action: 'create', name: 'X', fields: { cor: 'azul' } }, 'validation'],
      [{ entity: 'project', action: 'create' }, 'validation'],
      [
        { entity: 'project', action: 'update', target: 'Casa', fields: { working_dir: '/etc' } },
        'validation'
      ],
      [
        { entity: 'project', action: 'update', target: 'Casa', fields: { status: 'pausado' } },
        'validation'
      ],
      [
        { entity: 'project', action: 'update', target: 'Casa', fields: { area_id: 'Sem área' } },
        'not_found'
      ],
      [{ entity: 'project', action: 'update', target: 'Casa' }, 'validation'],
      [{ entity: 'goal', action: 'create', name: 'Y', fields: { horizon: 6 } }, 'validation'],
      [
        { entity: 'goal', action: 'create', name: 'Y', fields: { horizon: 3, done: 'sim' } },
        'validation'
      ],
      [{ entity: 'context', action: 'merge_tag', target: 'a', into: 'b' }, 'validation']
    ]
    for (const [args, code] of refused) {
      expect((await fail('manage_structure', args)).code, JSON.stringify(args)).toBe(code)
    }
    const missing = await fail('manage_structure', {
      entity: 'project',
      action: 'update',
      target: 'Projeto que não existe',
      name: 'Z'
    })
    expect(missing.code).toBe('not_found')
    expect(missing.candidates).toContain('Casa')
    expect(query("SELECT working_dir FROM projects WHERE name = 'Casa'")[0].working_dir).toBeNull()
  })
})

describe('Planejamento pelo MCP (agenda, plan_day, weekly_review, organize_overview)', () => {
  it('plan_day agenda com horário e cria e remove blocos; agenda mostra o dia, a semana e o mês', async () => {
    const report = await create('Relatório mensal')
    const call1 = await create('Ligar para o contador')

    const planned = await mcp('plan_day', {
      schedule: [
        { task_id: report, date: '2031-03-12', start_time: '09:00', end_time: '10:30' },
        { task_id: call1, date: '2031-03-12', order: 0 }
      ],
      create_blocks: [
        { task_id: report, date: '2031-03-12', start_time: '14:00', end_time: '15:00' }
      ]
    })
    expect(planned.scheduled).toEqual([report, call1].sort((x, y) => x - y))
    const blockId = planned.created_blocks[0].id as number
    expect(row('tasks', report)).toMatchObject({
      scheduled_date: '2031-03-12',
      scheduled_time: '09:00',
      scheduled_end_time: '10:30'
    })

    const day = await mcp('agenda', { range: 'day', date: '2031-03-12' })
    expect((day.tasks as Json[]).map((t) => t.id).sort()).toEqual([report, call1].sort())
    expect(day.time_blocks).toMatchObject([{ id: blockId, task_id: report, start_time: '14:00' }])

    const week = await mcp('agenda', { range: 'week', date: '2031-03-12' })
    const wednesday = (week.schedule as Json[]).find((d) => d.date === '2031-03-12')
    expect((wednesday?.tasks as Json[]).map((t) => t.id)).toContain(report)
    expect((week.time_blocks as Json[]).map((b) => b.id)).toContain(blockId)

    const month = await mcp('agenda', { range: 'month', date: '2031-03' })
    expect(month.date).toBe('2031-03')
    expect((month.time_blocks as Json[]).map((b) => b.id)).toContain(blockId)

    await mcp('plan_day', { delete_block_ids: [blockId] })
    expect(row('time_blocks', blockId)).toBeUndefined()
    expect((await mcp('agenda', { range: 'day', date: '2031-03-12' })).time_blocks).toEqual([])

    await mcp('plan_day', { schedule: [{ task_id: call1, date: null }] })
    expect(row('tasks', call1).scheduled_date).toBeNull()
  })

  it('plan_day recusa antes de gravar: task ou bloco inexistente, horário invertido, nada a fazer', async () => {
    const t = await create('Revisar contrato')
    const cases: Array<[Json, string]> = [
      [{}, 'validation'],
      [{ schedule: [{ task_id: 999_999, date: '2031-04-01' }] }, 'not_found'],
      [{ delete_block_ids: [999_999] }, 'not_found'],
      [
        { schedule: [{ task_id: t, date: '2031-04-01', start_time: '11:00', end_time: '10:00' }] },
        'validation'
      ],
      [
        {
          create_blocks: [
            { task_id: t, date: '2031-04-01', start_time: '15:00', end_time: '15:00' }
          ]
        },
        'validation'
      ],
      [
        {
          create_blocks: [
            { task_id: 999_999, date: '2031-04-01', start_time: '08:00', end_time: '09:00' }
          ]
        },
        'not_found'
      ]
    ]
    for (const [args, code] of cases) {
      expect((await fail('plan_day', args)).code, JSON.stringify(args)).toBe(code)
    }
    expect(row('tasks', t).scheduled_date).toBeNull()
    expect(query('SELECT id FROM time_blocks WHERE task_id = ?', [t])).toEqual([])
  })

  it('plan_day acima do limite pede confirm_token, aceito com o schedule em outra ordem', async () => {
    const ids: number[] = []
    for (const name of [
      'Pagar luz',
      'Pagar água',
      'Pagar gás',
      'Pagar internet',
      'Pagar aluguel',
      'Pagar IPTU'
    ]) {
      ids.push(await create(name))
    }
    const schedule = ids.map((task_id) => ({ task_id, date: '2031-05-05' }))
    const ask = await call('plan_day', { schedule })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(ask.body.preview.schedule).toHaveLength(6)
    expect(ids.map((id) => row('tasks', id).scheduled_date)).toEqual(Array(6).fill(null))

    await mcp('plan_day', {
      schedule: [...schedule].reverse(),
      confirm_token: ask.body.confirm_token
    })
    expect(ids.map((id) => row('tasks', id).scheduled_date)).toEqual(Array(6).fill('2031-05-05'))
  })

  it('revisão semanal: abrir, marcar passos, notas e concluir com os pendentes pulados', async () => {
    expect(
      (await fail('weekly_review', { action: 'step', step: 'inbox', step_status: 'done' })).code
    ).toBe('app_state')
    const { review } = await mcp('weekly_review', { action: 'start', notes: 'Semana corrida' })
    expect(review.notes).toBe('Semana corrida')
    const again = await mcp('weekly_review', { action: 'start', notes: 'outra' })
    expect(again).toMatchObject({
      already_open: true,
      review: { id: review.id, notes: 'Semana corrida' }
    })

    const stepped = await mcp('weekly_review', {
      action: 'step',
      step: 'inbox',
      step_status: 'done'
    })
    expect(stepped.review.steps.inbox).toBe('done')
    expect((await fail('weekly_review', { action: 'step', step: 'mind' })).code).toBe('validation')
    await mcp('weekly_review', { action: 'step', step: 'mind', step_status: 'skipped' })
    await mcp('weekly_review', { action: 'step', step: 'mind', step_status: 'pending' })
    expect((await fail('weekly_review', { action: 'notes' })).code).toBe('validation')
    await mcp('weekly_review', { action: 'notes', notes: 'Inbox zerada' })

    const status = await mcp('weekly_review', { action: 'status' })
    expect(status.open).toMatchObject({ id: review.id, notes: 'Inbox zerada' })
    expect(status.health).toBeTruthy()

    const { completed } = await mcp('weekly_review', { action: 'complete' })
    expect(completed.completed_at).toBeTruthy()
    expect(completed.steps.inbox).toBe('done')
    expect(completed.steps.mind).toBe('skipped')
    expect(completed.steps.creative).toBe('skipped')

    const after = await mcp('weekly_review', { action: 'status' })
    expect(after.open).toBeNull()
    expect(after.last.id).toBe(review.id)
    expect(
      (await mcp('weekly_review', { action: 'list' })).reviews.map((r: Json) => r.id)
    ).toContain(review.id)
    expect(await mcp('weekly_review', { action: 'past_week' })).toBeTruthy()
  })

  it('organize_overview separa inbox, sem projeto, atrasadas, bloqueadas e someday', async () => {
    await structure({ entity: 'project', action: 'create', name: 'Viagem' })
    const inbox = await create('Ideia solta')
    const late = await create('Renovar passaporte', {
      project: 'Viagem',
      status: 'proximas',
      due_date: '2032-01-09'
    })
    const todayLater = await create('Reservar hotel', {
      project: 'Viagem',
      status: 'proximas',
      due_date: '2032-01-10',
      due_time: '18:00'
    })
    const doneLate = await create('Tirar foto 3x4', { project: 'Viagem', due_date: '2032-01-01' })
    await mcp('update_task', { id: doneLate, status: 'finalizada' })
    const blocked = await create('Comprar passagem', { project: 'Viagem', status: 'proximas' })
    await mcp('task_dependencies', { action: 'add', task_id: blocked, depends_on_id: late })
    const someday = await create('Aprender a surfar', { status: 'someday' })

    const view = await mcp('organize_overview', { today: '2032-01-10', sample_size: 50 })
    const ids = (part: string): number[] => (view[part].sample as Json[]).map((t) => t.id)

    expect(ids('inbox')).toContain(inbox)
    expect(ids('inbox')).not.toContain(late)
    expect(ids('without_project')).toEqual(expect.arrayContaining([inbox, someday]))
    expect(ids('without_project')).not.toContain(late)
    expect(ids('overdue')).toContain(late)
    expect(ids('overdue')).not.toContain(todayLater)
    expect(ids('overdue')).not.toContain(doneLate)
    expect(ids('blocked')).toEqual([blocked])
    expect(ids('someday')).toContain(someday)
    expect(view.overdue.total).toBe(ids('overdue').length)
    expect(view.metrics).toBeTruthy()

    const empty = await mcp('organize_overview', { today: '2032-01-10', sample_size: 0 })
    expect(empty.inbox.sample).toEqual([])
    expect(empty.inbox.total).toBe(view.inbox.total)
  })
})
