import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fakeServer, type FakeServer, type Recorded, type Reply } from '../e2e/fakeHttp'
import { setupPamis, until, type Json } from './app'
import { createTask, type PreloadApi } from './mcp-extra'

const env: Record<string, string> = {}
const pages = new Map<string, Json>()
let notion: FakeServer

function handleNotion(req: Recorded): Reply {
  const page = (id: string): Json => ({ object: 'page', id, properties: pages.get(id) ?? {} })
  const empty = { object: 'list', results: [] as Json[], has_more: false, next_cursor: null }
  if (req.path.endsWith('/query')) {
    const wanted = req.body?.filter?.number?.equals
    const results = [...pages.entries()]
      .filter(([, props]) => props['ID Local']?.number === wanted)
      .map(([id]) => page(id))
    return { body: { ...empty, results } }
  }
  if (req.path.startsWith('/v1/databases/')) {
    return { body: { object: 'database', id: 'db-ui', properties: {} } }
  }
  if (req.method === 'POST' && req.path === '/v1/pages') {
    const id = `page-${pages.size + 1}`
    pages.set(id, req.body?.properties ?? {})
    return { body: page(id) }
  }
  const pageMatch = /^\/v1\/pages\/([^/?]+)/.exec(req.path)
  if (pageMatch) {
    if (req.method === 'PATCH') pages.set(pageMatch[1], req.body?.properties ?? {})
    return { body: page(pageMatch[1]) }
  }
  return { body: empty }
}

test.beforeAll(async () => {
  notion = await fakeServer(handleNotion)
  env.PAMIS_E2E_NOTION_URL = notion.url
})
test.afterAll(() => notion.close())

const pamis = setupPamis({
  env,
  beforeStart: (dir) =>
    writeFileSync(
      join(dir, 'user-data', 'notion-config.json'),
      JSON.stringify({ apiKey: 'secret_ui', databaseId: 'db-ui', autoSync: true })
    )
})

type Api = { api: PreloadApi; __refreshes?: number }

async function countRefreshes(): Promise<() => Promise<number>> {
  await pamis.page.evaluate(() => {
    const w = window as unknown as Api
    if (w.__refreshes === undefined) w.api.onTasksRefresh(() => (w.__refreshes! += 1))
    w.__refreshes = 0
  })
  return () => pamis.page.evaluate(() => (window as unknown as Api).__refreshes ?? 0)
}

const writesOf = (taskId: number, since: number): Json[] =>
  notion.requests
    .slice(since)
    .filter((r) => r.method === 'PATCH' && r.body?.properties?.['ID Local']?.number === taskId)
    .map((r) => r.body!.properties)

test('[CORE-20] excluir pela tela a tarefa com timer ligado tira o timer do cabeçalho', async () => {
  const id = await createTask(pamis, 'Fechar a folha de pagamento', { status: 'proximas' })
  await pamis.mcp('work_session', { action: 'start', task_id: id })
  const pill = pamis.page.getByRole('button', { name: '1 timer em execução' })
  await expect(pill).toBeVisible()
  const refreshes = await countRefreshes()

  await pamis.page.evaluate((taskId) => (window as unknown as Api).api.deleteTask(taskId), id)

  await expect(pill).toBeHidden()
  await until('o tasks:refresh da exclusão', async () => (await refreshes()) > 0)
})

test('[CORE-20] excluir em massa pela tela atualiza a lista', async () => {
  const ids = [
    await createTask(pamis, 'Arquivar notas fiscais'),
    await createTask(pamis, 'Conferir extrato')
  ]
  const refreshes = await countRefreshes()

  await pamis.page.evaluate((all) => (window as unknown as Api).api.bulkDeleteTasks(all), ids)

  await until('o tasks:refresh da exclusão em massa', async () => (await refreshes()) > 0)
})

test('[CORE-20] excluir o projeto pela tela leva ao Notion a tarefa sem projeto', async () => {
  const project = await pamis.mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Mudança de escritório'
  })
  const id = await createTask(pamis, 'Contratar a transportadora', {
    project: 'Mudança de escritório'
  })
  await until('a tarefa no Notion com o projeto', async () =>
    [...pages.values()].some(
      (p) => p['ID Local']?.number === id && p.Projeto?.select?.name === 'Mudança de escritório'
    )
  )
  await notion.idle(500)
  const since = notion.requests.length
  const refreshes = await countRefreshes()

  await pamis.page.evaluate(
    (projectId) => (window as unknown as Api).api.deleteProject(projectId),
    project.created.id as number
  )

  await until('a tarefa reenviada sem projeto', async () =>
    writesOf(id, since).some((props) => props.Projeto?.select === null)
  )
  expect(await refreshes()).toBeGreaterThan(0)
})

test('[CORE-20] subtarefa criada pela tela entra no histórico da pai e atualiza a lista', async () => {
  const parent = await createTask(pamis, 'Preparar a reunião de diretoria')
  const refreshes = await countRefreshes()

  const sub = await pamis.page.evaluate(
    (parentId) =>
      (window as unknown as Api).api.createSubtask({
        name: 'Imprimir a pauta',
        parent_task_id: parentId
      }),
    parent
  )

  const history = await pamis.mcp('task_history', { action: 'read', task_id: parent })
  expect(JSON.stringify(history)).toContain(`Subtarefa criada: #${sub.id} Imprimir a pauta`)
  expect(await refreshes()).toBeGreaterThan(0)
})

test('[CORE-20] dependência posta e tirada pela tela sincroniza a tarefa e atualiza a lista', async () => {
  const blocker = await createTask(pamis, 'Receber o orçamento')
  const task = await createTask(pamis, 'Aprovar a compra')
  await until('a tarefa no Notion', async () =>
    [...pages.values()].some((p) => p['ID Local']?.number === task)
  )
  await notion.idle(500)
  const refreshes = await countRefreshes()

  let since = notion.requests.length
  await pamis.page.evaluate(([a, b]) => (window as unknown as Api).api.addDependency(a, b), [
    task,
    blocker
  ] as const)
  await until('a tarefa reenviada após a dependência', async () => writesOf(task, since).length > 0)
  expect(await refreshes()).toBeGreaterThan(0)

  await notion.idle(500)
  since = notion.requests.length
  const before = await refreshes()
  await pamis.page.evaluate(([a, b]) => (window as unknown as Api).api.removeDependency(a, b), [
    task,
    blocker
  ] as const)
  await until(
    'a tarefa reenviada após tirar a dependência',
    async () => writesOf(task, since).length > 0
  )
  expect(await refreshes()).toBeGreaterThan(before)
})

const LABELS = [
  {
    entity: 'tag',
    kind: 'tags',
    prop: 'Fonte/Tags',
    calls: ['updateTag', 'mergeTags', 'deleteTag'],
    names: ['rascunho', 'blog'],
    renamed: 'rascunhos'
  },
  {
    entity: 'context',
    kind: 'contexts',
    prop: 'Contextos',
    calls: ['updateContext', 'mergeContexts', 'deleteContext'],
    names: ['@padaria', '@feira'],
    renamed: '@mercado'
  }
] as const

for (const label of LABELS) {
  test(`renomear, mesclar e excluir ${label.entity} pela tela reenvia a tarefa ao Notion`, async () => {
    if (label.entity === 'context')
      for (const name of label.names)
        await pamis.mcp('manage_structure', { entity: 'context', action: 'create', name })
    const id = await createTask(pamis, `Divulgar o evento (${label.entity})`, {
      [label.kind]: [...label.names]
    })
    await until('a tarefa no Notion', async () =>
      [...pages.values()].some((p) => p['ID Local']?.number === id)
    )
    const rows = (await pamis.mcp('list_structure', {}))[label.kind] as Json[]
    const [first, second] = label.names.map((name) => rows.find((r) => r.name === name)!.id)
    const [rename, merge, remove] = label.calls
    const call = (method: string, args: unknown[]): Promise<unknown> =>
      pamis.page.evaluate(
        ([m, a]) =>
          (
            (window as unknown as Api).api as unknown as Record<
              string,
              (...x: unknown[]) => unknown
            >
          )[m as string](...(a as unknown[])),
        [method, args] as const
      )
    const sent = async (
      expected: string[],
      what: string,
      act: () => Promise<unknown>
    ): Promise<unknown> => {
      await notion.idle(500)
      const since = notion.requests.length
      const result = await act()
      const want = JSON.stringify([...expected].sort())
      await until(what, async () =>
        writesOf(id, since).some(
          (props) =>
            JSON.stringify(
              ((props[label.prop]?.multi_select ?? []) as Json[]).map((o) => o.name).sort()
            ) === want
        )
      )
      return result
    }

    await sent([label.renamed, label.names[1]], 'o nome novo no Notion', () =>
      call(rename, [first, { name: label.renamed }])
    )
    expect(
      await sent([label.names[1]], 'a mescla no Notion', () => call(merge, [first, second]))
    ).toBe(1)
    await sent([], 'a exclusão no Notion', () => call(remove, [second]))
  })
}
