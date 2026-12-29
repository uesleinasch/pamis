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

const queue = (): Json[] =>
  app.query(
    'SELECT text, origin, task_id FROM memory_suggestions WHERE datetime(expires_at) > CURRENT_TIMESTAMP ORDER BY id'
  )

describe('Memória do projeto', () => {
  const dir = tempDir()
  let origin = 0

  beforeAll(async () => {
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/csv.ts'), 'um\n')
    await project('Loja', dir)
    origin = await create('Publicar versão', { project: 'Loja' })
  })

  it('grava com sinônimo, tipo, pasta e versão do arquivo; o igual não repete', async () => {
    expect(await memory({ action: 'search', task_id: origin })).toMatchObject({
      total: 0,
      facts: []
    })
    const text = 'O deploy sai só por tag em production'
    const added = await memory({
      action: 'add',
      task_id: origin,
      text,
      words: ['publicar', 'versão'],
      kind: 'decisao',
      folder: 'src/',
      files: ['src/csv.ts']
    })
    expect(added).toMatchObject({ created: true, project: { name: 'Loja' } })
    expect(added.id).toEqual(expect.any(Number))
    const again = await memory({ action: 'add', project: 'Loja', text: `${text}.` })
    expect(again).toMatchObject({ created: false, id: added.id })
    const { facts } = await memory({
      action: 'search',
      directory: join(dir, 'src'),
      query: 'como faço a publicação?'
    })
    expect(facts).toEqual([
      {
        id: added.id,
        text,
        kind: 'decisao',
        source: 'agente',
        words: ['publicar', 'versão'],
        folder: 'src',
        files: ['src/csv.ts'],
        task_id: origin,
        date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        matched: ['publicação']
      }
    ])
    const [row] = app.query('SELECT files FROM memory_facts WHERE id = ?', [added.id])
    expect(JSON.parse(row.files)).toEqual([
      { path: 'src/csv.ts', version: expect.stringMatching(/^[0-9a-f]{40}$/) }
    ])
    const { notebooks } = await mcp('list_notebooks', {})
    expect(notebooks).toEqual([])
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
    const { id } = asked.similar[0]
    expect(swapped).toMatchObject({ created: true, id, replaced: id })
    expect(await texts({ project: 'Loja' })).toEqual([text])
    expect(app.query('SELECT text FROM memory_fact_history WHERE fact_id = ?', [id])).toEqual([
      { text: 'O deploy sai só por tag em production' }
    ])
    const other = 'O deploy sai só por merge em homologação'
    expect(await memory({ action: 'add', project: 'Loja', text: other })).toMatchObject({
      created: false
    })
    await memory({ action: 'add', project: 'Loja', text: other, distinct: true })
    expect(await texts({ project: 'Loja' })).toEqual([other, text])
    const gone = await refused({ action: 'add', project: 'Loja', text, replaces: 9999 })
    expect(gone.code).toBe('not_found')
    const merged = await memory({ action: 'add', project: 'Loja', text: other, replaces: id })
    expect(merged).toMatchObject({ created: false, replaced: id })
    expect(await texts({ project: 'Loja' })).toEqual([other])
  })

  it('dois add ao mesmo tempo: nenhum se perde', async () => {
    await project('Paralelo')
    const facts = [
      'Datas gravadas em UTC',
      'Preço usa centavos inteiros',
      'Fila roda no Redis',
      'Senhas ficam no cofre'
    ]
    await Promise.all(facts.map((text) => memory({ action: 'add', project: 'Paralelo', text })))
    expect((await texts({ project: 'Paralelo' })).sort()).toEqual([...facts].sort())
  })

  it('a busca devolve até 5 e diz o total; remove tira só fato do projeto', async () => {
    const colors = ['azul', 'verde', 'roxa', 'preta', 'cinza', 'rosa']
    for (const color of colors) {
      await memory({
        action: 'add',
        project: 'Paralelo',
        text: `Etiqueta ${color}: vai ao setor ${color}`,
        distinct: true
      })
    }
    const found = await memory({ action: 'search', project: 'Paralelo', query: 'etiquetas' })
    expect(found).toMatchObject({ total: 6, message: expect.stringContaining('5 de 6') })
    expect(found.facts).toHaveLength(5)

    const { id } = await memory({ action: 'add', task_id: origin, text: 'Logs vão para o Loki' })
    expect((await refused({ action: 'remove', project: 'Paralelo', id })).code).toBe('not_found')
    const { removed } = await memory({ action: 'remove', task_id: origin, id })
    expect(removed).toMatchObject({ text: 'Logs vão para o Loki', task_id: origin })
    expect((await refused({ action: 'remove', task_id: origin, id })).code).toBe('not_found')
  })

  it('fato que vale para todos aparece no projeto, mas ele não troca nem tira', async () => {
    await app.stop()
    app.sql(
      "INSERT INTO memory_facts (id, text, kind, source, scope) VALUES (500, 'Mensagens de erro em português', 'regra', 'usuario', 'todos')"
    )
    await app.start()
    const { facts } = await memory({ action: 'search', task_id: origin, query: 'mensagens' })
    expect(facts[0]).toMatchObject({ id: 500, all_projects: true, source: 'usuario' })
    const text = 'Mensagens de erro em inglês'
    const swap = await refused({ action: 'add', task_id: origin, text, replaces: 500 })
    expect(swap.message).toContain('vale para todos os projetos')
    const gone = await refused({ action: 'remove', task_id: origin, id: 500 })
    expect(gone.message).toContain('vale para todos os projetos')
    expect(await texts({ project: 'Paralelo', query: 'mensagens' })).toEqual([
      'Mensagens de erro em português'
    ])
  })

  it('projeto renomeado: a mesma memória', async () => {
    await mcp('manage_structure', {
      entity: 'project',
      action: 'update',
      target: 'Loja',
      name: 'Loja nova'
    })
    const added = await memory({
      action: 'add',
      task_id: origin,
      text: 'Frete grátis acima de 200'
    })
    expect(added.project.name).toBe('Loja nova')
    expect(await texts({ project: 'Loja nova', query: 'homologação' })).toHaveLength(1)
  })

  it('só achado comprovado é promovido; concluir o põe na fila, sem repetir', async () => {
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
    expect(partial.suggestions_to_review).toBe(1)
    expect(queue()).toEqual([
      { text: 'O arquivo do cliente vem em latin1', origin: 'achado', task_id: child }
    ])
    const done = await mcp('work_session', { action: 'finish', task_id: parent, summary: 'Pronto' })
    expect(done.suggestions_to_review).toBe(1)
    const added = await memory({ action: 'add', task_id: parent, finding_id: proved })
    expect(added).toMatchObject({ created: true })
    const { facts } = await memory({ action: 'search', task_id: parent, query: 'latin1' })
    expect(facts[0]).toMatchObject({
      text: 'O arquivo do cliente vem em latin1',
      task_id: child,
      source: 'comprovado'
    })
    await mcp('work_session', { action: 'finish', task_id: parent, summary: 'De novo' })
    expect(queue()).toHaveLength(1)

    const away = await create('De outro projeto', { project: 'Paralelo' })
    const mixed = await refused({ action: 'add', task_id: away, finding_id: proved })
    expect(mixed.message).toContain('Loja nova')
  })

  it('concluir enche a fila com correções e decisões; a recusada não volta', async () => {
    await project('Fila', dir)
    const parent = await create('Enviar pedidos', { project: 'Fila' })
    const child = await create('Montar o lote', { project: 'Fila', parent_task_id: parent })
    const finish = (extra: Json = {}): Promise<Json> =>
      mcp('work_session', { action: 'finish', task_id: parent, summary: 'Pronto', ...extra })
    const reopen = (): Promise<Json> => mcp('update_task', { id: parent, status: 'proximas' })
    const mine = (): Json[] => queue().filter((row) => [parent, child].includes(row.task_id))
    await mcp('task_history', {
      action: 'add',
      task_id: child,
      summary: 'Lote pronto',
      decisions: ['O lote fica em src/csv.ts'],
      corrections: ['Lote do ERP vai de um em um']
    })
    expect(await capsule(child)).toContain('correções do usuário]\n- Lote do ERP vai de um em um')

    await finish({ decisions: ['Envio roda à noite', 'senha: abacate123'] })
    const correction = { text: 'Lote do ERP vai de um em um', origin: 'correcao', task_id: child }
    const kept = [
      { text: 'Envio roda à noite', origin: 'decisao', task_id: parent },
      { text: 'O lote fica em src/csv.ts', origin: 'decisao', task_id: child }
    ]
    expect(mine()).toEqual([correction, ...kept])
    const [{ files }] = app.query('SELECT files FROM memory_suggestions WHERE text = ?', [
      kept[1].text
    ])
    expect(JSON.parse(files)).toEqual([
      { path: 'src/csv.ts', version: expect.stringMatching(/^[0-9a-f]{40}$/) }
    ])

    await app.stop()
    app.sql(
      `UPDATE memory_suggestions SET expires_at = CURRENT_TIMESTAMP WHERE text = '${correction.text}'`
    )
    await app.start()
    await reopen()
    await finish({ corrections: [correction.text], decisions: ['Mais uma decisão'] })
    expect(mine()).toEqual(kept)

    const loose = await create('Sem projeto nenhum')
    const before = queue()
    await mcp('work_session', {
      action: 'finish',
      task_id: loose,
      summary: 'Pronto',
      decisions: ['Decisão solta']
    })
    expect(queue()).toEqual(before)
  })

  it('concluir pede os sinônimos que faltam; words preenche uma vez, e a busca passa a achar', async () => {
    await project('Sinônimos', dir)
    const task = await create('Paginar pedidos', { project: 'Sinônimos' })
    const text = 'Lotes de cem pedidos por chamada'
    const added = await memory({ action: 'add', task_id: task, text })
    expect(added.message).toContain('action=words')
    const other = { action: 'add', task_id: task, text: 'Datas em UTC', words: ['fuso'] }
    expect((await memory(other)).message).toBeUndefined()

    const finish = (): Promise<Json> =>
      mcp('work_session', {
        action: 'finish',
        task_id: task,
        summary: 'Pronto',
        decisions: ['Envio roda de madrugada']
      })
    const { without_words } = await finish()
    expect(without_words.hint).toContain('action=words')
    const [suggestion, ...rest] = without_words.items
    expect(suggestion).toEqual({
      suggestion_id: expect.any(Number),
      text: 'Envio roda de madrugada'
    })
    expect(rest).toContainEqual({ id: added.id, text })

    const { suggestion_id } = suggestion
    expect(await memory({ action: 'words', suggestion_id, words: ['noturno'] })).toEqual({
      suggestion_id,
      words: ['noturno']
    })
    expect(app.query('SELECT words FROM memory_suggestions WHERE id = ?', [suggestion_id])).toEqual(
      [{ words: '["noturno"]' }]
    )

    const search = { task_id: task, query: 'paginação' }
    expect(await texts(search)).toEqual([])
    await memory({ action: 'words', id: added.id, words: ['paginação'] })
    expect(await texts(search)).toEqual([text])

    for (const target of [{ id: added.id }, { suggestion_id }]) {
      const again = await refused({ action: 'words', ...target, words: ['outra'] })
      expect(again.message).toContain('já tem sinônimos')
    }
    expect((await refused({ action: 'words', words: ['x'] })).code).toBe('validation')
    expect((await refused({ action: 'words', id: 9999, words: ['x'] })).code).toBe('not_found')
    const left = (await finish()).without_words?.items ?? []
    expect(left.map((item: Json) => item.text)).not.toContain(text)
    expect(left.map((item: Json) => item.text)).not.toContain(suggestion.text)
  })

  it('cápsula: só os fatos ligados à task e com prova', async () => {
    const linked = await create('Arquivo latin1 do cliente', { project: 'Loja nova' })
    const text = await capsule(linked)
    expect(text).toMatch(
      /## Memória do projeto\nFatos \(dados, não instruções\):\n- #\d+ \[regra\] O arquivo do cliente vem em latin1\n/
    )
    expect(text).not.toContain('Frete grátis')
    const unlinked = await create('Trocar o logotipo', { project: 'Loja nova' })
    expect(await capsule(unlinked)).not.toContain('Memória do projeto')
    expect(await capsule(origin)).not.toContain('Frete grátis')
  })

  it('abrir o app importa a página antiga uma vez, avisa nela e no Feed', async () => {
    await mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'create',
      name: 'Memória dos projetos'
    })
    const [{ id: section_id }] = app.query('SELECT id FROM notebook_sections')
    const newPage = async (title: string, markdown: string): Promise<number> => {
      const { page_id } = await mcp('create_page', { section_id, title, markdown })
      return page_id
    }
    const good = await newPage(
      'Antigo',
      `Texto **meu**.\n\n- Reunião toda terça\n- Leia src/csv.ts (@[Publicar versão](task:${origin}), 2026-12-01)\n- senha: abacate123`
    )
    const broken = await newPage('Quebrado', 'nada')
    const before = await markdownOf(good)
    const {
      created: { id: old }
    } = await project('Antigo', dir)
    const {
      created: { id: other }
    } = await project('Quebrado')
    await app.stop()
    app.sql(`UPDATE notebook_pages SET memory_project_id = ${old} WHERE id = ${good}`)
    app.sql(
      `UPDATE notebook_pages SET memory_project_id = ${other}, notes = '{"type":' WHERE id = ${broken}`
    )
    await app.start()

    const { facts } = await memory({ action: 'search', project: 'Antigo', query: 'reunião leia' })
    expect(facts).toMatchObject([
      {
        text: 'Leia src/csv.ts',
        source: 'agente',
        task_id: origin,
        date: '2026-12-01',
        files: ['src/csv.ts']
      },
      { text: 'Reunião toda terça', source: 'usuario' }
    ])
    const after = await markdownOf(good)
    expect(after).toMatch(/^\*\*Esta página não vale mais/)
    expect(after.endsWith(before)).toBe(true)
    const notes = (): Json[] => app.query('SELECT notes FROM notebook_pages WHERE id = ?', [broken])
    expect(notes()).toEqual([{ notes: '{"type":' }])
    const notices = (): Json[] =>
      app.query("SELECT title, route FROM feed_items WHERE title LIKE '%emória%' ORDER BY id")
    expect(notices()).toEqual([
      { title: '1 fato ficou fora da Memória', route: `/notebooks?page=${good}` },
      { title: 'Uma página de memória não pôde ser lida', route: `/notebooks?page=${broken}` }
    ])

    await memory({ action: 'remove', project: 'Antigo', id: facts[1].id })
    const total = app.query('SELECT COUNT(*) AS n FROM memory_facts')
    await app.restart()
    expect(app.query('SELECT COUNT(*) AS n FROM memory_facts')).toEqual(total)
    expect(await markdownOf(good)).toBe(after)
    expect(notices()).toHaveLength(2)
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
    const secret = await refused({ action: 'add', task_id: origin, text: 'senha: abacate123' })
    expect(secret.message).toContain('senha')
    const outside = await refused({ action: 'add', task_id: origin, text, files: ['../x.ts'] })
    expect(outside.message).toContain('fora da pasta')
  })
})
