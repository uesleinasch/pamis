import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeServer, type FakeServer, type Recorded, type Reply } from './fakeHttp'
import { e2eApp, until, type Json } from './harness'

const pages = new Map<string, Json>()
let failName: string | null = null
let notion: FakeServer

const localId = (body: Json | null): number | undefined => body?.properties?.['ID Local']?.number
const titleOf = (body: Json | null): string | undefined =>
  body?.properties?.Nome?.title?.map((t: Json) => t.text?.content ?? t.plain_text).join('')

function handleNotion(req: Recorded): Reply {
  const delayMs = 300
  const page = (id: string): Json => ({ object: 'page', id, properties: pages.get(id) ?? {} })
  if (req.path.startsWith('/v1/databases/') && req.path.endsWith('/query')) {
    const wanted = req.body?.filter?.number?.equals
    const results = [...pages.entries()]
      .filter(([, props]) => props['ID Local']?.number === wanted)
      .map(([id]) => page(id))
    return { delayMs, body: { object: 'list', results, has_more: false, next_cursor: null } }
  }
  if (req.path.startsWith('/v1/databases/')) {
    return { delayMs, body: { object: 'database', id: 'db-e2e', properties: {} } }
  }
  if (req.method === 'POST' && req.path === '/v1/pages') {
    if (failName && titleOf(req.body) === failName) {
      return {
        delayMs,
        status: 400,
        body: {
          object: 'error',
          status: 400,
          code: 'validation_error',
          message: 'body.properties.Contextos.multi_select[0].name should not contain commas.'
        }
      }
    }
    const id = `page-${pages.size + 1}`
    pages.set(id, req.body?.properties ?? {})
    return { delayMs, body: page(id) }
  }
  const pageMatch = /^\/v1\/pages\/([^/?]+)/.exec(req.path)
  if (pageMatch) {
    if (req.method === 'PATCH') pages.set(pageMatch[1], req.body?.properties ?? {})
    return { delayMs, body: page(pageMatch[1]) }
  }
  if (req.path.startsWith('/v1/blocks/')) {
    return { delayMs, body: { object: 'list', results: [], has_more: false, next_cursor: null } }
  }
  return { delayMs, body: { object: 'list', results: [], has_more: false, next_cursor: null } }
}

beforeAll(async () => {
  notion = await fakeServer(handleNotion)
})
afterAll(() => notion.close())

const app = e2eApp({
  env: () => ({ PAMIS_E2E_NOTION_URL: notion.url }),
  files: {
    'notion-config.json': { apiKey: 'secret_e2e', databaseId: 'db-e2e', autoSync: true }
  }
})
const { mcp, call, query, userData } = app

const create = async (name: string): Promise<number> =>
  (await mcp('create_task', { name })).created as number
const pageCreations = (taskId: number): Recorded[] =>
  notion.requests.filter(
    (r) => r.method === 'POST' && r.path === '/v1/pages' && localId(r.body) === taskId
  )

describe('Integrações: Notion (servidor falso)', () => {
  it('[APP-02] E2E-INT-02 criar a task e iniciar a sessão em seguida gera uma página só', async () => {
    const created = mcp('create_task', { name: 'Comprar presente da Ana' })
    const t = (await created).created as number
    await mcp('work_session', { action: 'start', task_id: t })
    const lastWrite = (): Recorded | undefined =>
      notion.requests
        .filter((r) => (r.method === 'POST' || r.method === 'PATCH') && localId(r.body) === t)
        .at(-1)
    // o sync começa depois da resposta do MCP: ocioso antes do primeiro envio não quer dizer feito
    await until(
      'a task enviada como Executando',
      async () => lastWrite()?.body?.properties?.Status?.select?.name === 'Executando'
    )
    await notion.idle(2_000)

    expect(pageCreations(t)).toHaveLength(1)
    expect(lastWrite()?.body?.properties?.Status?.select?.name).toBe('Executando')
    await mcp('work_session', { action: 'pause', task_id: t, summary: 'e2e' })
    await notion.idle(1_000)
  })

  it('[APP-11] renomear o contexto ressincroniza a task e apagá-la pelo MCP arquiva a página', async () => {
    await mcp('manage_structure', { entity: 'context', action: 'create', name: '@rua' })
    const t = (await mcp('create_task', { name: 'Passar no banco', contexts: ['@rua'] }))
      .created as number
    await notion.idle(1_000)
    await mcp('manage_structure', {
      entity: 'context',
      action: 'update',
      target: '@rua',
      name: '@centro'
    })
    await notion.idle(1_000)

    const writes = notion.requests.filter(
      (r) => (r.method === 'POST' || r.method === 'PATCH') && localId(r.body) === t
    )
    const contexts = writes.at(-1)?.body?.properties?.Contextos?.multi_select
    expect(contexts?.map((c: Json) => c.name)).toEqual(['@centro'])
    const pageId = [...pages.entries()].find(([, props]) => props['ID Local']?.number === t)?.[0]

    const token = (await call('delete_tasks', { ids: [t] })).body.confirm_token
    await mcp('delete_tasks', { ids: [t], confirm_token: token })
    await notion.idle(1_000)

    const archived = notion.requests.filter(
      (r) => r.method === 'PATCH' && r.path === `/v1/pages/${pageId}` && r.body?.archived === true
    )
    expect(archived).toHaveLength(1)
  })

  it('E2E-INT-03 erro de validação de uma task não desliga a integração', async () => {
    failName = 'Contexto, com vírgula'
    const bad = await create(failName)
    await notion.idle(1_000)
    const healthy = await create('Task saudável')
    await notion.idle(1_000)
    failName = null

    const config = JSON.parse(readFileSync(join(userData, 'notion-config.json'), 'utf8'))
    expect(config.databaseId).toBe('db-e2e')
    expect(pageCreations(healthy)).toHaveLength(1)
    const warned = query("SELECT body FROM feed_items WHERE origin = 'integracao'")
    expect(warned.length, `task #${bad}`).toBeGreaterThan(0)
    writeFileSync(
      join(userData, 'notion-config.json'),
      JSON.stringify({ apiKey: 'secret_e2e', databaseId: 'db-e2e', autoSync: true })
    )
  })

  it('E2E-INT-01 Jira fora do ar: a importação falha com aviso único e o app segue inteiro', async () => {
    writeFileSync(
      join(userData, 'jira-config.json'),
      JSON.stringify({
        site: '127.0.0.1:9',
        email: 'e2e@example.com',
        apiToken: 'token-e2e',
        tokenEncrypted: false,
        jqlQueries: ['project = CONN']
      })
    )
    const local = await create('CONN-101 Ajustar telemetria')
    const before = query('SELECT name, status, updated_at FROM tasks WHERE id = ?', [local])
    const jiraWarnings = (): number =>
      query(
        "SELECT COUNT(*) AS n FROM feed_items WHERE origin = 'integracao' AND title LIKE '%Jira%'"
      )[0].n

    for (let i = 0; i < 3; i++) {
      const began = Date.now()
      const result = await call('integrations', { action: 'jira_import' })
      expect(Date.now() - began).toBeLessThan(10_000)
      expect(result.isError, JSON.stringify(result.body)).toBe(true)
    }
    expect(jiraWarnings()).toBe(1)
    expect(query('SELECT name, status, updated_at FROM tasks WHERE id = ?', [local])).toEqual(
      before
    )
    await mcp('update_task', { id: local, name: 'CONN-101 Ajustar telemetria (v2)' })
    const fourth = await call('integrations', { action: 'jira_import' })
    expect(fourth.isError).toBe(true)
    expect(fourth.body.message ?? '').not.toBe('')
  })

  it('[CORE-07] E2E-INT-05 delete_tasks do MCP arquiva no Notion a task e a subtarefa', async () => {
    const t = await create('Mudança de apartamento')
    const sub = (await mcp('create_task', { name: 'Contratar frete', parent_task_id: t }))
      .created as number
    await notion.idle(2_000)
    const pageOf = (task: number): string | undefined =>
      [...pages.entries()].find(([, props]) => props['ID Local']?.number === task)?.[0]
    const expected = [pageOf(t), pageOf(sub)]
    expect(expected.every(Boolean)).toBe(true)

    const token = (await call('delete_tasks', { ids: [t] })).body.confirm_token
    await mcp('delete_tasks', { ids: [t], confirm_token: token })
    await notion.idle(2_000)

    const archived = notion.requests
      .filter((r) => r.method === 'PATCH' && r.body?.archived === true)
      .map((r) => /^\/v1\/pages\/([^/?]+)/.exec(r.path)?.[1])
    expect(archived).toEqual(expect.arrayContaining(expected))
  })
})
