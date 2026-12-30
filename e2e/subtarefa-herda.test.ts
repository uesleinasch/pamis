import { expect, it } from 'vitest'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, query } = app

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const structure = async (entity: string, name: string): Promise<number> => {
  await mcp('manage_structure', { entity, action: 'create', name })
  return query(`SELECT id FROM ${entity}s WHERE name = '${name}'`)[0].id as number
}
const state = (id: number): [unknown, unknown[]] => [
  query(`SELECT project_id FROM tasks WHERE id = ${id}`)[0].project_id,
  query(`SELECT context_id FROM task_contexts WHERE task_id = ${id} ORDER BY context_id`).map(
    (row) => row.context_id
  )
]

it('subtarefa herda projeto e contextos da pai e a acompanha', async () => {
  const shop = await structure('project', 'Loja')
  const other = await structure('project', 'Outro')
  const home = await structure('context', '@oficina')
  const work = await structure('context', '@estrada')

  const parent = await create('Pai', {
    project: shop,
    contexts: [home],
    subtasks: [{ name: 'Criada junto' }]
  })
  const together = query(`SELECT id FROM tasks WHERE parent_task_id = ${parent}`)[0].id as number
  const later = await create('Criada depois', { parent_task_id: parent })
  const own = await create('Própria', {
    parent_task_id: parent,
    project: other,
    contexts: [work]
  })
  const loose = await create('Avulsa')
  await mcp('update_task', { id: loose, parent_task_id: parent })

  for (const id of [together, later, loose]) expect(state(id)).toEqual([shop, [home]])
  expect(state(own)).toEqual([other, [work]])

  await mcp('update_task', { id: parent, project: other, contexts: [work] })
  for (const id of [together, later, loose]) expect(state(id)).toEqual([other, [work]])

  await app.stop()
  app.sql(`UPDATE tasks SET project_id = NULL WHERE id = ${later}`)
  app.sql(`DELETE FROM task_contexts WHERE task_id = ${later}`)
  app.sql('PRAGMA user_version = 16')
  await app.start()
  expect(state(later)).toEqual([other, [work]])
})
