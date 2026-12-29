import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeServer, type FakeServer, type Recorded, type Reply } from './fakeHttp'
import { e2eApp, type Json } from './harness'

interface DriveNode {
  id: string
  name: string
  parent: string
  content: string
  trashed: boolean
}

const nodes = new Map<string, DriveNode>()
let down = false
let google: FakeServer

function addNode(meta: Json, content: string): Reply {
  const id = `f${nodes.size + 1}`
  nodes.set(id, { id, name: meta.name, parent: meta.parents[0], content, trashed: false })
  return { body: { id, name: meta.name, trashed: false } }
}

function handleGoogle(req: Recorded): Reply {
  const [path] = req.path.split('?')
  if (path === '/token') {
    return { body: { access_token: 'tok', expires_in: 3600, token_type: 'Bearer' } }
  }
  if (down) return { status: 503, body: { error: { message: 'Drive fora do ar' } } }
  if (req.method === 'POST' && path === '/drive/v3/files') return addNode(req.body!, '')
  if (req.method === 'POST' && path === '/upload/drive/v3/files') {
    const [, meta, content] = String(req.body!.raw).split(/\r\n\r\n/)
    return addNode(JSON.parse(meta.split('\r\n')[0]), content)
  }
  const node = nodes.get(path.split('/').pop()!)
  if (!node) return { status: 404, body: { error: { message: `rota falsa: ${path}` } } }
  if (req.method === 'PATCH') {
    if (path.startsWith('/upload/')) node.content = String(req.body!.raw)
    else Object.assign(node, req.body)
  }
  return { body: { id: node.id, name: node.name, trashed: node.trashed } }
}

const pathOf = (node: DriveNode): string =>
  node.parent === 'root' ? node.name : `${pathOf(nodes.get(node.parent)!)}/${node.name}`
const at = (path: string): DriveNode[] =>
  [...nodes.values()].filter((node) => !node.trashed && pathOf(node) === path)

beforeAll(async () => {
  google = await fakeServer(handleGoogle)
})
afterAll(() => google.close())

const app = e2eApp({
  env: () => ({ PAMIS_E2E_GOOGLE_URL: google.url }),
  files: {
    'gcal-config.json': {
      mode: 'custom',
      clientId: 'cliente-e2e',
      clientSecret: 'segredo-e2e',
      refreshToken: 'refresh-e2e',
      tokenEncrypted: false,
      scopes: ['https://www.googleapis.com/auth/drive.file']
    }
  }
})
const { mcp, call } = app

const writeNotes = (id: number, markdown: string): Promise<Json> =>
  mcp('write_notes', { task_id: id, mode: 'append', markdown })

describe('Integrações: Google Drive (servidor falso)', () => {
  let task: number
  let file: string

  it('envia a tarefa para a pasta Pamis e reenvia o mesmo arquivo a cada salvamento', async () => {
    task = (await mcp('create_task', { name: 'Planejar viagem' })).created as number
    await writeNotes(task, 'Reservar hotel')
    file = `Pamis/Tarefas/#${task} Planejar viagem/Planejar viagem.md`

    const sent = await mcp('integrations', {
      action: 'export_task',
      task_id: task,
      destination: 'drive'
    })
    expect(sent.drive.path).toBe(`Pamis/Tarefas/#${task} Planejar viagem/`)
    expect(at(file)).toHaveLength(1)
    expect(at(file)[0].content).toContain('Reservar hotel')

    await writeNotes(task, 'Comprar passagem')
    await google.idle(4_500)
    expect(at(file)).toHaveLength(1)
    expect(at(file)[0].content).toContain('Comprar passagem')
  })

  it('sair logo depois de salvar não perde o reenvio', async () => {
    await writeNotes(task, 'Levar o passaporte')
    await app.restart('SIGTERM')
    expect(at(file)[0].content).toContain('Levar o passaporte')
  })

  it('envia a página e o caderno inteiro na mesma árvore', async () => {
    const notebook = (
      await mcp('manage_notebooks', { entity: 'notebook', action: 'create', name: 'Viagens' })
    ).created as number
    const section = (
      await mcp('manage_notebooks', {
        entity: 'section',
        action: 'create',
        name: 'Europa',
        notebook_id: notebook
      })
    ).created as number
    const page = (
      await mcp('create_page', { section_id: section, title: 'Lisboa', markdown: 'Pastel de nata' })
    ).page_id as number
    await mcp('create_page', { section_id: section, title: 'Porto', markdown: 'Ribeira' })

    const sent = await mcp('integrations', { action: 'export_page', page_id: page })
    expect(at(sent.drive.path)[0].content).toContain('Pastel de nata')
    const whole = await mcp('integrations', { action: 'export_notebook', notebook_id: notebook })
    expect(whole.drive).toMatchObject({ pages: 2, path: 'Pamis/Cadernos/Viagens' })
    expect(at(sent.drive.path)).toHaveLength(1)
    expect(at('Pamis')).toHaveLength(1)
  })

  it('reenvio que falha vai para o Feed; tarefa apagada não é mais enviada e o arquivo fica', async () => {
    down = true
    await writeNotes(task, 'Sem conexão')
    await google.idle(5_000)
    const { items } = await mcp('feed', { action: 'list' })
    expect((items as Json[]).map((item) => [item.title, item.body])).toContainEqual([
      'Erro ao sincronizar com o Google',
      'Drive fora do ar'
    ])

    down = false
    const token = (await call('delete_tasks', { ids: [task] })).body.confirm_token
    await mcp('delete_tasks', { ids: [task], confirm_token: token })
    const before = google.requests.length
    await google.idle(4_500)
    expect(google.requests).toHaveLength(before)
    expect(at(file)).toHaveLength(1)
  })

  it('sem a permissão do Drive, o MCP recusa sem chamar o Google', async () => {
    await app.stop()
    const config = join(app.userData, 'gcal-config.json')
    writeFileSync(
      config,
      JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), scopes: [] })
    )
    await app.restart()
    const other = (await mcp('create_task', { name: 'Sem permissão' })).created as number
    const before = google.requests.length
    const refused = await call('integrations', {
      action: 'export_task',
      task_id: other,
      destination: 'drive'
    })
    expect(JSON.stringify(refused.body)).toContain('O Google Drive não está permitido')
    expect(google.requests).toHaveLength(before)
  })
})
