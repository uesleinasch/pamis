import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { tempDir } from './fixtures'
import { e2eApp, type Json } from './harness'

const { mcp, fail } = e2eApp()

const graph = (args: Json): Promise<Json> => mcp('task_graph', args)
const refused = (args: Json): Promise<Json> => fail('task_graph', args)
const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const ids = (answer: Json): number[] => answer.tasks.map((task: Json) => task.id)

function folder(): string {
  const dir = tempDir()
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/csv.ts'), 'um\n')
  return dir
}

describe('Grafo das tasks', () => {
  const main = folder()
  const tree = folder()
  const away = folder()
  let epic = 0
  let done = 0
  let now = 0
  let foreign = 0
  let loose = 0
  let proved = 0

  beforeAll(async () => {
    for (const [name, dir] of [
      ['Loja', main],
      ['Outro', away]
    ]) {
      await mcp('manage_structure', {
        entity: 'project',
        action: 'create',
        name,
        fields: { working_dir: dir }
      })
    }
    epic = await create('Exportações', { project: 'Loja' })
    done = await create('Exportar CSV', { project: 'Loja', parent_task_id: epic })
    now = await create('Importar CSV', { project: 'Loja', description: 'Ler o arquivo do cliente' })
    foreign = await create('CSV de outro repositório', { project: 'Outro' })
    loose = await create('Sem ligação')
    await mcp('update_task', { id: done, git_branch: 'feature/csv' })
    await mcp('update_task', { id: now, git_branch: 'feature/csv', worktree_dir: tree })
    await mcp('write_notes', { task_id: now, markdown: `Igual a @[Exportar CSV](task:${done}).` })
    for (const task_id of [done, foreign]) {
      await mcp('task_history', {
        action: 'add',
        task_id,
        summary: 'CSV sai com ponto e vírgula',
        files: [{ path: 'src/csv.ts', why: 'monta as linhas' }]
      })
    }
    const finding = async (task_id: number, text: string): Promise<number> =>
      (
        await mcp('task_findings', {
          action: 'add',
          task_id,
          agent: 'ana',
          text,
          files: ['src/csv.ts']
        })
      ).id
    proved = await finding(done, 'O separador vem do locale')
    await finding(now, 'O arquivo do cliente vem em latin1')
    await finding(foreign, 'Achado de outro repositório')
    const denied = await finding(done, 'O nome é fixo')
    for (const [id, kind] of [
      [proved, 'proved'],
      [denied, 'contradicted']
    ]) {
      await mcp('task_findings', {
        action: 'confirm',
        task_id: done,
        id,
        kind,
        agent: 'bia',
        proof: 'npx vitest run csv'
      })
    }
    await mcp('work_session', { action: 'finish', task_id: epic, summary: 'Exportação entregue' })
  })

  it('neighbors: cada task uma vez, com todas as ligações e o contexto', async () => {
    const answer = await graph({ action: 'neighbors', task_id: now })
    expect(answer).toMatchObject({ task: { id: now, name: 'Importar CSV' }, total: 2 })
    expect(answer.tasks[0]).toMatchObject({
      id: done,
      status: 'finalizada',
      links: ['citada', 'mesma_branch', 'mesmo_arquivo', 'mesmo_projeto'],
      files: ['src/csv.ts'],
      context: 'CSV sai com ponto e vírgula'
    })
    expect(answer.tasks[1]).toMatchObject({ id: epic, links: ['mesmo_projeto'] })
    expect(answer.by_link).toMatchObject({ citada: 1, mesmo_projeto: 2 })
    const cut = await graph({ action: 'neighbors', task_id: now, limit: 1 })
    expect([cut.total, ids(cut)]).toEqual([2, [done]])
  })

  it('path: a cadeia mais curta, e a falta dela', async () => {
    const answer = await graph({ action: 'path', from: epic, to: now })
    expect(answer).toMatchObject({ found: true, length: 2 })
    expect(ids(answer)).toEqual([epic, done, now])
    expect(answer.tasks[1].links).toContain('filha')
    expect(answer.tasks[2].links).toContain('cita')
    expect((await graph({ action: 'path', from: now, to: loose })).found).toBe(false)
  })

  it('file: quem mexeu e os achados da pai finalizada, só do mesmo projeto', async () => {
    const answer = await graph({ action: 'file', file: 'src/csv.ts', task_id: now })
    expect(ids(answer)).toEqual([done, now])
    expect(answer.scope).toEqual({ by: 'task', projects: ['Loja'], directory: tree })
    expect(answer.tasks[0]).toMatchObject({
      links: ['checkpoint', 'achado'],
      context: 'monta as linhas'
    })
    expect(answer.findings_total).toBe(2)
    expect(answer.findings[0]).toMatchObject({ id: proved, task_id: epic, status: 'comprovado' })
    for (const [args, by] of [
      [{ file: './src/csv.ts', project: 'loja' }, 'project'],
      [{ file: 'csv.ts', directory: join(main, 'src') }, 'directory'],
      [{ file: join(tree, 'src/csv.ts') }, 'directory'],
      [{ file: join(main, 'src/csv.ts'), task_id: now }, 'task']
    ] as const) {
      const same = await graph({ action: 'file', ...args })
      expect([same.scope.by, same.file, ids(same)]).toEqual([by, 'src/csv.ts', [done, now]])
    }
    const other = await graph({ action: 'file', file: 'src/csv.ts', project: 'Outro' })
    expect([ids(other), other.findings_total]).toEqual([[foreign], 1])
  })

  it('neighbors: páginas que citam e são citadas, por task, página e projeto', async () => {
    expect(await graph({ action: 'neighbors', task_id: now })).not.toHaveProperty('pages')
    const structure = (args: Json): Promise<Json> =>
      mcp('manage_notebooks', { action: 'create', ...args })
    const { created: notebook_id } = await structure({ entity: 'notebook', name: 'Squad' })
    const { created: section_id } = await structure({
      entity: 'section',
      notebook_id,
      name: 'Reuniões'
    })
    const page = async (title: string, markdown: string): Promise<number> =>
      (await mcp('create_page', { section_id, title, markdown })).page_id
    const guide = await page('Formato do CSV', `Ver @[Importar CSV](task:${now}).`)
    const index = await page('Índice', `@[Formato do CSV](page:${guide}) e @[Fim](task:${loose})`)
    const row = { id: guide, name: 'Formato do CSV', notebook: 'Squad', section: 'Reuniões' }

    const byTask = await graph({ action: 'neighbors', task_id: now })
    expect(byTask).toMatchObject({ total: 2, pages_total: 1 })
    expect(byTask.pages).toEqual([{ ...row, project: 'Loja', links: ['cita'] }])

    const byPage = await graph({ action: 'neighbors', page_id: guide })
    expect(byPage.page).toEqual({ ...row, project: 'Loja' })
    expect(byPage).toMatchObject({ total: 1, by_link: { citada: 1 }, pages_total: 1 })
    expect(byPage.tasks[0]).toMatchObject({ id: now, links: ['citada'] })
    expect(byPage.pages[0]).toMatchObject({ id: index, links: ['cita'] })

    await mcp('write_page', {
      page_id: index,
      mode: 'append',
      markdown: `@[Outro](project:${(await graph({ action: 'neighbors', project: 'Outro' })).project.id})`
    })
    const byProject = await graph({ action: 'neighbors', project: 'Outro' })
    expect(byProject).toMatchObject({ project: { name: 'Outro' }, total: 0, pages_total: 1 })
    expect(byProject.pages[0]).toMatchObject({ id: index, links: ['cita'] })
    expect(byProject.pages[0]).not.toHaveProperty('project')

    expect((await refused({ action: 'neighbors' })).message).toContain('page_id')
    expect((await refused({ action: 'neighbors', page_id: 999999 })).code).toBe('not_found')
    expect((await refused({ action: 'neighbors', project: 999999 })).code).toBe('not_found')
  })

  it('recusa sem parâmetro, sem escopo, fora da pasta e com task inexistente', async () => {
    expect((await refused({ action: 'path', from: now })).message).toContain('exige to')
    expect((await refused({ action: 'neighbors', task_id: 999999 })).code).toBe('not_found')
    expect((await refused({ action: 'path', from: now, to: 999999 })).code).toBe('not_found')
    const file = { action: 'file', file: 'src/csv.ts' }
    expect((await refused(file)).message).toContain('informe task_id')
    expect((await refused({ ...file, task_id: loose })).message).toContain('não tem projeto')
    expect((await refused({ ...file, directory: '/nenhuma/pasta' })).code).toBe('not_found')
    expect((await refused({ ...file, project: 'Nenhum' })).code).toBe('not_found')
    const outside = { action: 'file', file: '../x.ts', project: 'Loja' }
    expect((await refused(outside)).message).toContain('fora da pasta')
  })
})
