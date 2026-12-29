import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeServer, type FakeServer, type Recorded, type Reply } from './fakeHttp'
import { box, drawingWindowReady, e2eApp, until, type Json } from './harness'

interface FakePage {
  id: string
  parent: string | null
  title: string
  archived: boolean
  blocks: { id: string; type: string; text: string }[]
}

const pages = new Map<string, FakePage>()
let nextId = 1
let notion: FakeServer

const textOf = (block: Json): string =>
  ((block[block.type]?.rich_text ?? []) as Json[]).map((t) => t.text?.content ?? '').join('')

function addPage(id: string, parent: string | null, title: string): FakePage {
  const page: FakePage = { id, parent, title, archived: false, blocks: [] }
  pages.set(id, page)
  if (parent) pages.get(parent)?.blocks.push({ id, type: 'child_page', text: title })
  return page
}

const pageJson = (p: FakePage): Json => ({
  object: 'page',
  id: p.id,
  archived: p.archived,
  in_trash: p.archived,
  parent: p.parent
    ? { type: 'page_id', page_id: p.parent }
    : { type: 'workspace', workspace: true },
  properties: {
    title: {
      id: 'title',
      type: 'title',
      title: [{ plain_text: p.title, text: { content: p.title } }]
    }
  }
})
const list = (results: Json[]): Json => ({
  object: 'list',
  results,
  has_more: false,
  next_cursor: null
})

function handleNotion(req: Recorded): Reply {
  const path = req.path.split('?')[0]
  if (req.method === 'POST' && path === '/v1/search') {
    const query = String(req.body?.query ?? '')
    return {
      body: list(
        [...pages.values()].filter((p) => !p.archived && p.title.includes(query)).map(pageJson)
      )
    }
  }
  if (req.method === 'POST' && path === '/v1/pages') {
    const title = req.body?.properties?.title?.title?.[0]?.text?.content ?? ''
    return { body: pageJson(addPage(`pg-${nextId++}`, req.body?.parent?.page_id ?? null, title)) }
  }
  const page = /^\/v1\/pages\/([^/]+)$/.exec(path)
  if (page) {
    const found = pages.get(page[1])
    if (!found) return { status: 404, body: { object: 'error', code: 'object_not_found' } }
    if (req.method === 'PATCH') {
      if (req.body?.archived === true) found.archived = true
      const title = req.body?.properties?.title?.title?.[0]?.text?.content
      if (title) found.title = title
    }
    return { body: pageJson(found) }
  }
  const children = /^\/v1\/blocks\/([^/]+)\/children$/.exec(path)
  if (children) {
    const owner = pages.get(children[1])
    if (req.method === 'PATCH') {
      const added = ((req.body?.children ?? []) as Json[]).map((block) => ({
        id: `bl-${nextId++}`,
        type: String(block.type),
        text: block.type === 'image' ? String(block.image?.file_upload?.id) : textOf(block)
      }))
      owner?.blocks.push(...added)
      return { body: list(added.map((b) => ({ object: 'block', id: b.id, type: b.type }))) }
    }
    return {
      body: list((owner?.blocks ?? []).map((b) => ({ object: 'block', id: b.id, type: b.type })))
    }
  }
  const block = /^\/v1\/blocks\/([^/]+)$/.exec(path)
  if (block && req.method === 'DELETE') {
    for (const p of pages.values()) p.blocks = p.blocks.filter((b) => b.id !== block[1])
    return { body: { object: 'block', id: block[1], archived: true } }
  }
  if (req.method === 'POST' && path === '/v1/file_uploads') {
    return { body: { object: 'file_upload', id: `up-${nextId++}`, status: 'pending' } }
  }
  const sent = /^\/v1\/file_uploads\/([^/]+)\/send$/.exec(path)
  if (sent) return { body: { object: 'file_upload', id: sent[1], status: 'uploaded' } }
  return { body: list([]) }
}

beforeAll(async () => {
  addPage('raiz-app', null, 'Pamis')
  addPage('raiz-legada', 'raiz-app', 'Cadernos TickTask')
  notion = await fakeServer(handleNotion)
})
afterAll(() => notion.close())

const app = e2eApp({
  env: () => ({ PAMIS_E2E_NOTION_URL: notion.url }),
  files: {
    'notion-config.json': {
      apiKey: 'secret_e2e',
      databaseId: 'db-e2e',
      pageId: 'raiz-app',
      autoSync: true
    }
  }
})
const { mcp, call, query, userData } = app

let seen = 0
beforeAll(() => {
  seen = notion.requests.length
})
// O sync dos cadernos espera 3 s de debounce: espera a primeira requisição nova e depois o silêncio.
async function settle(): Promise<void> {
  await until('o sync dos cadernos no Notion', async () => notion.requests.length > seen)
  await notion.idle(1_000)
  seen = notion.requests.length
}
const created = (title: string): FakePage[] =>
  [...pages.values()].filter((p) => p.title === title && p.parent !== null)
const live = (title: string): FakePage => {
  const found = created(title).filter((p) => !p.archived)
  expect(found, title).toHaveLength(1)
  return found[0]
}
const notionIdOf = (table: string, id: number): string =>
  query(`SELECT notion_page_id AS n FROM ${table} WHERE id = ?`, [id])[0].n

async function notebookWithSection(notebook: string, section: string): Promise<number[]> {
  const nb = (
    await mcp('manage_notebooks', { entity: 'notebook', action: 'create', name: notebook })
  ).created as number
  const sec = (
    await mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: nb,
      name: section
    })
  ).created as number
  return [nb, sec]
}

describe('Cadernos no Notion (servidor falso)', () => {
  it('E2E-CAD-01 a raiz antiga "Cadernos TickTask" é renomeada no lugar e recebe os cadernos', async () => {
    const nb = (
      await mcp('manage_notebooks', { entity: 'notebook', action: 'create', name: 'Estudos' })
    ).created as number
    await settle()

    expect(created('Cadernos Pamis').map((p) => p.id)).toEqual(['raiz-legada'])
    expect(live('Estudos').parent).toBe('raiz-legada')
    expect(notionIdOf('notebooks', nb)).toBe(live('Estudos').id)
    const config = JSON.parse(readFileSync(join(userData, 'notion-config.json'), 'utf8'))
    expect(config.notebooksRootPageId).toBe('raiz-legada')

    await mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'update',
      id: nb,
      name: 'Leituras'
    })
    await settle()
    expect(created('Estudos')).toHaveLength(0)
    expect(live('Leituras').id).toBe(notionIdOf('notebooks', nb))
  })

  it('E2E-CAD-02 duas páginas novas numa seção nova criam a seção no Notion uma vez só', async () => {
    const [, sec] = await notebookWithSection('Linguagens', 'Rust')
    const a = (await mcp('create_page', { section_id: sec, title: 'Ownership' })).page_id as number
    const b = (await mcp('create_page', { section_id: sec, title: 'Lifetimes' })).page_id as number
    await settle()

    const section = live('Rust')
    expect(notionIdOf('notebook_sections', sec)).toBe(section.id)
    expect([live('Ownership').parent, live('Lifetimes').parent]).toEqual([section.id, section.id])
    expect([notionIdOf('notebook_pages', a), notionIdOf('notebook_pages', b)]).toEqual([
      live('Ownership').id,
      live('Lifetimes').id
    ])
  })

  it('E2E-CAD-03 reescrever o corpo da página mantém o bloco da subpágina', async () => {
    const [, sec] = await notebookWithSection('Arquitetura', 'Padrões')
    const parent = (
      await mcp('create_page', {
        section_id: sec,
        title: 'Hexagonal',
        markdown: '## Portas\nCada porta tem um adaptador.'
      })
    ).page_id as number
    await mcp('create_page', { section_id: sec, title: 'Adaptadores', parent_page_id: parent })
    await settle()
    const notionParent = live('Hexagonal')
    const child = live('Adaptadores')
    expect(child.parent).toBe(notionParent.id)
    const oldBody = notionParent.blocks.filter((b) => b.type !== 'child_page').map((b) => b.id)
    expect(notionParent.blocks.map((b) => b.text)).toEqual(
      expect.arrayContaining(['Portas', 'Cada porta tem um adaptador.', 'Adaptadores'])
    )

    await mcp('write_page', {
      page_id: parent,
      mode: 'append',
      markdown: 'O domínio fica no centro.'
    })
    await settle()

    const deleted = notion.requests
      .filter((r) => r.method === 'DELETE')
      .map((r) => r.path.split('/').at(-1))
    expect(deleted).toEqual(expect.arrayContaining(oldBody))
    expect(deleted).not.toContain(child.id)
    expect(live('Hexagonal').blocks.map((b) => b.text)).toEqual([
      'Adaptadores',
      'Portas',
      'Cada porta tem um adaptador.',
      'O domínio fica no centro.'
    ])
  })

  it('E2E-CAD-04 mover página para outra seção arquiva a antiga e recria com a subpágina', async () => {
    const [nb, from] = await notebookWithSection('Infra', 'Rede')
    const to = (
      await mcp('manage_notebooks', {
        entity: 'section',
        action: 'create',
        notebook_id: nb,
        name: 'DNS'
      })
    ).created as number
    const page = (
      await mcp('create_page', { section_id: from, title: 'Resolver', markdown: 'TTL curto.' })
    ).page_id as number
    const sub = (
      await mcp('create_page', { section_id: from, title: 'Cache negativo', parent_page_id: page })
    ).page_id as number
    await settle()
    const before = [live('Resolver').id, live('Cache negativo').id]

    await mcp('manage_notebooks', { entity: 'page', action: 'move', id: page, section_id: to })
    await settle()

    expect(before.map((id) => pages.get(id)?.archived)).toEqual([true, true])
    const moved = live('Resolver')
    expect(moved.parent).toBe(live('DNS').id)
    expect(live('Cache negativo').parent).toBe(moved.id)
    expect(moved.blocks.map((b) => b.text)).toContain('TTL curto.')
    expect([notionIdOf('notebook_pages', page), notionIdOf('notebook_pages', sub)]).toEqual([
      moved.id,
      live('Cache negativo').id
    ])
  })

  it('E2E-CAD-05 o desenho da página vai ao Notion como imagem enviada', async () => {
    const scratch = (await mcp('create_task', { name: 'Rascunho do desenho' })).created as number
    await drawingWindowReady(call, scratch)
    await settle()
    const [, sec] = await notebookWithSection('Diagramas', 'Fluxos')
    const page = (await mcp('create_page', { section_id: sec, title: 'Checkout' }))
      .page_id as number
    await mcp('write_drawing', { page_id: page, elements: [box('pag', 0, 'Pagamento')] })
    await settle()

    const uploads = notion.requests.filter(
      (r) => r.method === 'POST' && r.path === '/v1/file_uploads'
    )
    expect(uploads.at(-1)?.body?.filename).toBe(`desenho-page-${page}.png`)
    const image = live('Checkout').blocks.find((b) => b.type === 'image')
    expect(image?.text).toMatch(/^up-/)
  })

  it('E2E-CAD-06 apagar página ou seção pede confirmação e arquiva no Notion', async () => {
    const [, sec] = await notebookWithSection('Rascunhos', 'Velhos')
    const page = (await mcp('create_page', { section_id: sec, title: 'Ideia solta' }))
      .page_id as number
    await mcp('create_page', { section_id: sec, title: 'Outra ideia' })
    await settle()
    const notionPage = live('Ideia solta').id
    const notionSection = live('Velhos').id

    const ask = await call('delete_page', { page_id: page })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(ask.body.preview).toEqual([{ id: page, title: 'Ideia solta' }])
    expect(pages.get(notionPage)?.archived).toBe(false)
    await mcp('delete_page', { page_id: page, confirm_token: ask.body.confirm_token })
    await settle()
    expect(pages.get(notionPage)?.archived).toBe(true)

    const askSection = await call('manage_notebooks', {
      entity: 'section',
      action: 'delete',
      id: sec
    })
    expect(askSection.body.code).toBe('needs_confirmation')
    expect(askSection.body.pages).toBe(1)
    const wrong = await call('manage_notebooks', {
      entity: 'section',
      action: 'delete',
      id: sec,
      confirm_token: 'token-inventado'
    })
    expect(wrong.isError).toBe(true)
    expect(pages.get(notionSection)?.archived).toBe(false)
    await mcp('manage_notebooks', {
      entity: 'section',
      action: 'delete',
      id: sec,
      confirm_token: askSection.body.confirm_token
    })
    await settle()
    expect(pages.get(notionSection)?.archived).toBe(true)
    expect(query('SELECT id FROM notebook_sections WHERE id = ?', [sec])).toEqual([])
  })
  it('E2E-CAD-07 substituir as notas da página pede confirmação; trocar uma seção mexe só nela', async () => {
    const [, sec] = await notebookWithSection('Processos', 'Deploy')
    const page = (
      await mcp('create_page', {
        section_id: sec,
        title: 'Checklist',
        markdown: '## Antes\nRodar os testes.\n## Depois\nConferir o log.'
      })
    ).page_id as number
    const markdownOf = async (heading?: string): Promise<string> =>
      (await mcp('read_page', { page_id: page, ...(heading && { heading }) })).markdown as string

    const ask = await call('write_page', { page_id: page, mode: 'replace', markdown: 'Nada.' })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(ask.body.current_markdown).toContain('Rodar os testes.')
    expect(await markdownOf()).toContain('Conferir o log.')

    const section = await mcp('write_page', {
      page_id: page,
      mode: 'section',
      heading: 'Depois',
      markdown: 'Avisar o time.'
    })
    expect(section.previous_markdown).toContain('Conferir o log.')
    expect(await markdownOf('Depois')).toContain('Avisar o time.')
    expect(await markdownOf()).not.toContain('Conferir o log.')
    expect(await markdownOf('Antes')).toContain('Rodar os testes.')
    const stale = await call('write_page', {
      page_id: page,
      mode: 'replace',
      markdown: 'Nada.',
      confirm_token: 'token-inventado'
    })
    expect(stale.isError).toBe(true)

    await mcp('write_page', {
      page_id: page,
      mode: 'replace',
      markdown: 'Nada.',
      confirm_token: ask.body.confirm_token
    })
    expect((await markdownOf()).trim()).toBe('Nada.')
  })
})
