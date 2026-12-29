import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { tempDir } from './fixtures'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp } = app

const memory = (args: Json): Promise<Json> => mcp('project_memory', args)
const refused = (args: Json): Promise<Json> => app.fail('project_memory', args)
const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const project = (name: string, dir?: string): Promise<Json> =>
  mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name,
    ...(dir && { fields: { working_dir: dir } })
  })
const texts = async (args: Json): Promise<string[]> =>
  (await memory({ action: 'search', ...args })).facts.map((fact: Json) => fact.text)
const markdownOf = async (page_id: number): Promise<string> =>
  (await mcp('read_page', { page_id })).markdown
const capsule = async (task_id: number): Promise<string> =>
  (await mcp('task_capsule', { task_id })).capsule

describe('Memória do projeto', () => {
  const dir = tempDir()
  let origin = 0
  let pageId = 0

  beforeAll(async () => {
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/csv.ts'), 'um\n')
    await project('Loja', dir)
    origin = await create('Publicar versão', { project: 'Loja' })
  })

  it('o primeiro fato cria o caderno e a página; o igual não repete', async () => {
    expect(await memory({ action: 'search', task_id: origin })).toMatchObject({
      page_id: null,
      total: 0
    })
    const text = 'O deploy sai só por tag em production'
    const added = await memory({ action: 'add', task_id: origin, text })
    pageId = added.page_id
    expect(added).toMatchObject({ created: true, project: { name: 'Loja' } })
    expect(await mcp('read_page', { page_id: pageId })).toMatchObject({
      title: 'Loja',
      notebook: { name: 'Memória dos projetos' }
    })
    expect(await markdownOf(pageId)).toMatch(
      new RegExp(`- ${text} \\(@\\[Publicar versão\\]\\(task:${origin}\\), \\d{4}-\\d\\d-\\d\\d\\)`)
    )
    const again = await memory({ action: 'add', project: 'Loja', text: `${text}.` })
    expect(again).toMatchObject({ created: false, id: added.id })
    const { facts } = await memory({ action: 'search', directory: join(dir, 'src') })
    expect(facts).toEqual([{ id: added.id, text, task_id: origin, date: facts[0].date }])
    const { results } = await mcp('search_pages', { query: 'só por tag' })
    expect(results.map((page: Json) => page.id)).toContain(pageId)
  })

  it('parecido não grava: pede para trocar ou dizer que é outro', async () => {
    const text = 'O deploy sai só por merge em production'
    const asked = await memory({ action: 'add', task_id: origin, text })
    expect(asked).toMatchObject({ created: false })
    expect(asked.similar).toHaveLength(1)
    const swapped = await memory({
      action: 'add',
      task_id: origin,
      text,
      replaces: asked.similar[0].id
    })
    expect(swapped).toMatchObject({ created: true, replaced: asked.similar[0].id })
    expect(await texts({ project: 'Loja' })).toEqual([text])
    const other = 'O deploy sai só por merge em homologação'
    expect(await memory({ action: 'add', project: 'Loja', text: other })).toMatchObject({
      created: false
    })
    await memory({ action: 'add', project: 'Loja', text: other, distinct: true })
    expect(await texts({ project: 'Loja' })).toEqual([other, text])
    const gone = await refused({ action: 'add', project: 'Loja', text, replaces: 'deadbeef' })
    expect(gone.code).toBe('not_found')
  })

  it('dois add ao mesmo tempo: nenhum se perde, nem criando a página', async () => {
    await project('Paralelo')
    const facts = [
      'Datas gravadas em UTC',
      'Preço usa centavos inteiros',
      'Fila roda no Redis',
      'Senhas ficam no cofre'
    ]
    const added = await Promise.all(
      facts.map((text) => memory({ action: 'add', project: 'Paralelo', text }))
    )
    expect(new Set(added.map((item) => item.page_id)).size).toBe(1)
    expect((await texts({ project: 'Paralelo' })).sort()).toEqual([...facts].sort())
    const { notebooks } = await mcp('list_notebooks', {})
    const names = notebooks.map((item: Json) => item.name)
    expect(names.filter((name: string) => name === 'Memória dos projetos')).toHaveLength(1)
  })

  it('o que entra por write_page no meio fica: texto solto e item sem origem', async () => {
    await mcp('write_page', {
      page_id: pageId,
      markdown: '## Combinado\n\nTexto **meu**, fora da lista.\n\n- Reunião toda terça'
    })
    const before = await markdownOf(pageId)
    const { facts } = await memory({ action: 'search', task_id: origin, query: 'reunião' })
    expect(facts).toEqual([{ id: facts[0].id, text: 'Reunião toda terça' }])
    const { id } = await memory({ action: 'add', task_id: origin, text: 'Logs vão para o Loki' })
    expect((await markdownOf(pageId)).startsWith(before.trimEnd())).toBe(true)
    const { removed } = await memory({ action: 'remove', task_id: origin, id })
    expect(removed).toMatchObject({ text: 'Logs vão para o Loki', task_id: origin })
    expect(await markdownOf(pageId)).toBe(before)
    expect((await refused({ action: 'remove', task_id: origin, id })).code).toBe('not_found')
  })

  it('projeto renomeado e página movida: a mesma página', async () => {
    await mcp('manage_structure', {
      entity: 'project',
      action: 'update',
      target: 'Loja',
      name: 'Loja nova'
    })
    await mcp('manage_notebooks', { entity: 'page', action: 'update', id: pageId, name: 'Fatos' })
    const added = await memory({
      action: 'add',
      task_id: origin,
      text: 'Frete grátis acima de 200'
    })
    expect(added).toMatchObject({ page_id: pageId, project: { name: 'Loja nova' } })
  })

  it('só achado comprovado é promovido, e finish da pai oferece os que faltam', async () => {
    const parent = await create('Importações', { project: 'Loja nova' })
    const child = await create('Ler o arquivo', { project: 'Loja nova', parent_task_id: parent })
    const finding = async (text: string): Promise<number> =>
      (
        await mcp('task_findings', {
          action: 'add',
          task_id: child,
          agent: 'ana',
          text,
          files: ['src/csv.ts']
        })
      ).id
    const proved = await finding('O arquivo do cliente vem em latin1')
    const loose = await finding('Talvez exista cabeçalho duplicado')
    const no = await refused({ action: 'add', finding_id: loose })
    expect(no.message).toContain('Só achado comprovado')
    await mcp('task_findings', {
      action: 'confirm',
      task_id: child,
      id: proved,
      agent: 'ana',
      kind: 'proved',
      proof: 'file csv: ISO-8859-1'
    })
    const partial = await mcp('work_session', {
      action: 'finish',
      task_id: child,
      summary: 'Lido'
    })
    expect(partial.proved_findings).toBeUndefined()
    const done = await mcp('work_session', { action: 'finish', task_id: parent, summary: 'Pronto' })
    expect(done.proved_findings.items).toEqual([
      { id: proved, text: 'O arquivo do cliente vem em latin1' }
    ])
    const added = await memory({ action: 'add', task_id: parent, finding_id: proved })
    expect(added).toMatchObject({ created: true, page_id: pageId })
    const { facts } = await memory({ action: 'search', task_id: parent, query: 'latin1' })
    expect(facts[0]).toMatchObject({ text: 'O arquivo do cliente vem em latin1', task_id: child })
    const again = await mcp('work_session', {
      action: 'finish',
      task_id: parent,
      summary: 'De novo'
    })
    expect(again.proved_findings).toBeUndefined()

    const away = await create('De outro projeto', { project: 'Paralelo' })
    const mixed = await refused({ action: 'add', task_id: away, finding_id: proved })
    expect(mixed.message).toContain('Loja nova')
  })

  it('cápsula: só os fatos ligados à task', async () => {
    const linked = await create('Arquivo latin1 do cliente', { project: 'Loja nova' })
    const text = await capsule(linked)
    expect(text).toContain('## Memória do projeto\n- O arquivo do cliente vem em latin1 (#')
    expect(text).not.toContain('Frete grátis')
    const unlinked = await create('Trocar o logotipo', { project: 'Loja nova' })
    expect(await capsule(unlinked)).not.toContain('Memória do projeto')
    expect(await capsule(origin)).toContain('- Frete grátis acima de 200')
  })

  it('página apagada: a memória fica vazia e o próximo fato cria outra', async () => {
    const { confirm_token } = await app.fail('delete_page', { page_id: pageId })
    await mcp('delete_page', { page_id: pageId, confirm_token })
    expect(await memory({ action: 'search', task_id: origin })).toMatchObject({
      page_id: null,
      facts: []
    })
    const added = await memory({ action: 'add', task_id: origin, text: 'Recomeço da memória' })
    expect(added.page_id).not.toBe(pageId)
    expect((await mcp('read_page', { page_id: added.page_id })).title).toBe('Loja nova')
  })

  it('recusa sem projeto, projeto trocado, frase longa e ação incompleta', async () => {
    const loose = await create('Sem projeto')
    const text = 'Qualquer coisa'
    expect((await refused({ action: 'add', text })).message).toContain('Informe task_id')
    expect((await refused({ action: 'add', task_id: loose, text })).message).toContain(
      'não tem projeto'
    )
    expect(
      (await refused({ action: 'add', task_id: origin, project: 'Paralelo', text })).message
    ).toContain('é do projeto')
    expect((await refused({ action: 'search', directory: '/nenhuma' })).code).toBe('not_found')
    expect((await refused({ action: 'add', task_id: origin })).message).toContain('exige text')
    const long = await refused({ action: 'add', task_id: origin, text: 'x'.repeat(241) })
    expect(long.code).toBe('invalid_params')
  })
})
