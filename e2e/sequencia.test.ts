import { describe, expect, it } from 'vitest'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, query } = app

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const newProject = (name: string): Promise<Json> =>
  mcp('manage_structure', { entity: 'project', action: 'create', name })
const ids = (list: unknown): number[] => (list as Json[]).map((item) => item.id as number)

describe('Ordem de execução pelo MCP (task_sequence)', () => {
  it('projeto: grava a ordem, a próxima ação anda sozinha e finish aponta a seguinte', async () => {
    await newProject('Reforma')
    const a = await create('Projeto elétrico', { project: 'Reforma' })
    const b = await create('Pintura', { project: 'Reforma', status: 'proximas' })
    const c = await create('Quebrar parede', { project: 'Reforma' })
    const d = await create('Ideia solta', { project: 'Reforma' })

    const set = await mcp('task_sequence', {
      action: 'set',
      project: 'Reforma',
      task_ids: [c, a, b]
    })
    expect(ids(set.sequence)).toEqual([c, a, b])
    expect((set.sequence as Json[]).map((t) => t.position)).toEqual([1, 2, 3])
    expect(ids(set.outside)).toEqual([d])
    expect(set.next_action).toMatchObject({ id: c })
    expect(
      ids((await mcp('search_tasks', { project: 'Reforma', sort: 'sequence' })).tasks)
    ).toEqual([c, a, b, d])

    await mcp('work_session', { action: 'start', task_id: c })
    const finished = await mcp('work_session', { action: 'finish', task_id: c, summary: 'Feito' })
    expect(finished.next_in_project).toMatchObject({ id: a })

    await mcp('task_dependencies', { action: 'add', task_id: a, depends_on_id: b })
    expect(
      (await mcp('task_sequence', { action: 'get', project: 'Reforma' })).next_action
    ).toMatchObject({ id: b })

    const placed = await mcp('task_sequence', { action: 'place', task_id: d, position: 1 })
    expect(ids(placed.sequence)).toEqual([d, a, b])
    const removed = await mcp('task_sequence', { action: 'remove', task_id: a })
    expect(ids(removed.sequence)).toEqual([d, b])

    await newProject('Outro')
    await mcp('update_task', { id: d, project: 'Outro' })
    expect(query('SELECT sequence FROM tasks WHERE id = ?', [d])[0].sequence).toBeNull()
    expect(
      (await fail('task_sequence', { action: 'set', project: 'Reforma', task_ids: [b, d] })).code
    ).toBe('validation')
  })

  it('épico: subtarefas nascem na ordem enviada, reordenam e mostram o passo da vez', async () => {
    const created = await mcp('create_task', {
      name: 'Épico',
      subtasks: [{ name: 'Três' }, { name: 'Um' }, { name: 'Dois' }]
    })
    const epic = created.created as number
    const [tres, um, dois] = ids(created.subtasks)
    expect((created.subtasks as Json[]).map((s) => s.name)).toEqual(['Três', 'Um', 'Dois'])

    await mcp('task_sequence', {
      action: 'set',
      parent_task_id: epic,
      task_ids: [um, dois, tres]
    })
    await mcp('update_task', { id: um, status: 'finalizada' })
    const detail = await mcp('get_task', { id: epic })
    expect((detail.subtasks as Json[]).map((s) => [s.step, s.id])).toEqual([
      [1, um],
      [2, dois],
      [3, tres]
    ])
    expect(
      (await mcp('task_sequence', { action: 'get', parent_task_id: epic })).next_step
    ).toMatchObject({ step: '2/3', id: dois })

    expect((await fail('task_sequence', { action: 'remove', task_id: dois })).code).toBe(
      'validation'
    )
    expect((await fail('task_sequence', { action: 'get' })).code).toBe('validation')
  })
})
