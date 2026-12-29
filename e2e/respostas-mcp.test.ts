import { beforeAll, describe, expect, it } from 'vitest'
import { api, linear, toolReplies } from './fixtures'
import { e2eApp, stepOf, type Json } from './harness'

const { mcp, fail, codeMode, query, waitRun } = e2eApp()
const wf = api(mcp, fail)

const script = async (code: string): Promise<{ isError: boolean; body: Json }> => {
  const result = await codeMode('tools/call', { name: 'execute_write', arguments: { code } })
  return { isError: result.isError === true, body: JSON.parse(result.content[0].text) }
}
const project = async (name: string): Promise<number> =>
  (await mcp('manage_structure', { entity: 'project', action: 'create', name })).created.id
const tasks = (): Json[] => query('SELECT * FROM tasks ORDER BY id')
const ids = (rows: Json[]): number[] => rows.map((row) => row.id as number)

const WRONG_PROJECT = 'Parâmetro desconhecido em search_tasks: project_id (quis dizer project?)'
let reforma = 0
let viagem = 0

beforeAll(async () => {
  reforma = await project('Reforma da casa')
  viagem = await project('Viagem')
  await mcp('create_task', { name: 'Pintar a sala', project: reforma })
  await mcp('create_task', { name: 'Comprar passagem', project: viagem })
})

describe('parâmetro desconhecido', () => {
  it('search_tasks com project_id é recusada nas duas rotas, e com project filtra', async () => {
    const plain = await fail('search_tasks', { project_id: reforma })
    expect(plain.code).toBe('validation')
    expect(plain.message).toContain(WRONG_PROJECT)
    const coded = await script(`return await pamis.search_tasks({ project_id: ${reforma} })`)
    expect(coded.isError).toBe(true)
    expect(coded.body.code).toBe('validation')
    expect(coded.body.message).toContain(WRONG_PROJECT)

    const right = await mcp('search_tasks', { project: reforma })
    expect((right.tasks as Json[]).map((task) => task.name)).toEqual(['Pintar a sala'])
  })

  it('escrita com parâmetro desconhecido não muda nada no banco', async () => {
    const before = tasks()
    const [{ id }] = before
    const update = { task_id: id, name: 'Nome trocado' }
    const nested = { name: 'Mãe', subtasks: [{ name: 'Filha', prazo: '2027-01-01' }] }

    expect((await fail('update_task', { id, ...update })).message).toContain(
      'Parâmetro desconhecido em update_task: task_id (quis dizer id?)'
    )
    expect((await fail('create_task', nested)).message).toContain('dentro de subtasks[0]: prazo')
    for (const code of [
      `await pamis.update_task(${JSON.stringify({ id, ...update })})`,
      `await pamis.create_task(${JSON.stringify(nested)})`
    ]) {
      expect(await script(code)).toMatchObject({ isError: true, body: { code: 'validation' } })
    }
    expect(tasks()).toEqual(before)
  })

  it('o passo de workflow segue chamando tools e recebe a recusa como resposta', async () => {
    const lines = [
      `CHAMAR search_tasks {"project":${reforma}}`,
      `CHAMAR search_tasks {"project_id":${reforma}}`
    ]
    const id = await wf.write('Passo que busca', linear(lines.join('\n')))
    const run = await waitRun(await wf.run(id), 'ok')
    const [right, wrong] = toolReplies(stepOf(run, 'a').output)
    expect(right).toMatchObject({ total: 1, tasks: [{ name: 'Pintar a sala' }] })
    expect(wrong).toMatchObject({ ok: false, code: 'validation' })
    expect(wrong.message).toContain(WRONG_PROJECT)
  })
})

describe('tamanho das respostas', () => {
  it('get_task não repete as notas nem traz campo vazio', async () => {
    const { created: id } = await mcp('create_task', { name: 'Escrever o roteiro' })
    await mcp('write_notes', { task_id: id, markdown: 'Levar o mapa', mode: 'replace' })
    const reply = await mcp('get_task', { id })
    expect(reply.notes_markdown).toContain('Levar o mapa')
    expect(JSON.stringify(reply.task)).not.toContain('Levar o mapa')
    expect(Object.values(reply.task as Json)).not.toContain(null)
    expect(reply.task).toMatchObject({ id, name: 'Escrever o roteiro', is_blocked: false })
  })

  it('search_tasks para no teto, diz o total e next_offset leva ao resto; o script recebe tudo', async () => {
    const lote = await project('Lote grande')
    const parents = [0, 1, 2]
    for (const batch of parents) {
      const rows = Array.from({ length: 40 }, (_, n) => `${batch}-${n} ${'nome longo '.repeat(20)}`)
      const { isError } = await script(
        `for (const name of ${JSON.stringify(rows)}) await pamis.create_task({ name, project: ${lote} })`
      )
      expect(isError).toBe(false)
    }

    const args = { project: lote, limit: 200 }
    const first = await mcp('search_tasks', args)
    expect(first.total).toBe(120)
    expect(first.tasks.length).toBeLessThan(120)
    expect(JSON.stringify(first).length).toBeLessThan(21_000)
    expect(first.next_offset).toBe(first.tasks.length)
    expect(first.hint).toContain(`offset=${first.next_offset}`)

    const seen = ids(first.tasks)
    let next = first.next_offset as number | undefined
    while (next) {
      const page = await mcp('search_tasks', { ...args, offset: next })
      seen.push(...ids(page.tasks))
      next = page.next_offset
    }
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(120)

    const whole = await script(
      `const r = await pamis.search_tasks(${JSON.stringify(args)}); return [r.total, r.tasks.length, r.hint ?? null]`
    )
    expect(whole.body.result).toEqual([120, 120, null])
  })

  it('list_structure resume e detail=full traz tudo', async () => {
    const description = 'Trocar o piso e a pintura. '.repeat(20)
    await mcp('manage_structure', {
      entity: 'project',
      action: 'update',
      target: viagem,
      fields: { description }
    })
    const find = async (args: Json): Promise<Json> =>
      ((await mcp('list_structure', args)).projects as Json[]).find((row) => row.id === viagem)!
    const short = await find({})
    expect(short).toMatchObject({ name: 'Viagem', status: 'active', task_count: 1 })
    expect(short.description).toBe(`${description.slice(0, 160)}…`)
    expect(short).not.toHaveProperty('created_at')
    expect((await find({ detail: 'full' })).description).toBe(description)
  })
})
