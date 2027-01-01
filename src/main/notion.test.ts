import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { APIErrorCode, APIResponseError } from '@notionhq/client'
import type { Task } from '@shared/types'

const h = vi.hoisted(() => ({
  dir: '',
  client: null as unknown,
  publishFeed: vi.fn(),
  machine: 'm1',
  keychain: true
}))

vi.mock('electron', () => ({
  app: { getPath: () => h.dir, isPackaged: true },
  safeStorage: {
    isEncryptionAvailable: () => h.keychain,
    encryptString: (plain: string) => Buffer.from(`${h.machine}:${plain}`),
    decryptString: (sealed: Buffer) => {
      const [machine, plain] = sealed.toString().split(':')
      if (machine !== h.machine) throw new Error('Error while decrypting the ciphertext')
      return plain
    }
  }
}))
vi.mock('@notionhq/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@notionhq/client')>()),
  Client: function Client() {
    return h.client
  }
}))
vi.mock('./database', () => ({ getNoteAsset: () => undefined, setNoteAssetUpload: () => {} }))
vi.mock('./notesAssets', () => ({ getAssetFilePath: () => null }))
vi.mock('./drawingAssets', () => ({ drawingPreviewPath: () => '/nao/existe.png' }))
vi.mock('./notionFileUpload', () => ({ uploadImageToNotion: vi.fn() }))
vi.mock('./mcp/effects', () => ({ publishFeed: h.publishFeed }))

const notion = await import('./notion')

const apiError = (code: APIErrorCode, status: number, message: string): APIResponseError =>
  new APIResponseError({ code, status, message, headers: {}, rawBodyText: '' })

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

type Props = Record<string, { number?: number; select?: { name: string } }>
type Block = { id: string; type: string }

class FakeNotion {
  store = new Map<string, { localId: number; status: string }>()
  state = { blocks: [] as Block[], seq: 0 }
  client = {
    databases: {
      retrieve: vi.fn(async () => {
        await tick()
        return { object: 'database', properties: {} }
      }),
      update: vi.fn(),
      create: vi.fn(),
      query: vi.fn(async (args: { filter: { number: { equals: number } } }) => {
        await tick()
        const results = [...this.store.entries()]
          .filter(([, p]) => p.localId === args.filter.number.equals)
          .map(([id]) => ({ id }))
        return { results }
      })
    },
    pages: {
      retrieve: vi.fn(),
      create: vi.fn(async ({ properties }: { properties: Props }) => {
        await tick()
        const id = `page-${this.store.size + 1}`
        this.store.set(id, {
          localId: properties['ID Local'].number!,
          status: properties.Status.select!.name
        })
        return { id }
      }),
      update: vi.fn(async ({ page_id, properties }: { page_id: string; properties?: Props }) => {
        await tick()
        if (properties) this.store.get(page_id)!.status = properties.Status.select!.name
        return { id: page_id }
      })
    },
    blocks: {
      children: {
        list: vi.fn(async () => ({
          results: [...this.state.blocks],
          has_more: false,
          next_cursor: null
        })),
        append: vi.fn(async ({ children }: { children: unknown[] }) => {
          const results = children.map(() => ({ id: `new-${++this.state.seq}`, type: 'paragraph' }))
          this.state.blocks.push(...results)
          return { results }
        })
      },
      delete: vi.fn(async ({ block_id }: { block_id: string }) => {
        this.state.blocks = this.state.blocks.filter((b) => b.id !== block_id)
      })
    },
    search: vi.fn(async (): Promise<{ results: unknown[] }> => ({ results: [] }))
  }
}

let fake: FakeNotion

function task(id: number, status: Task['status'] = 'inbox', name = `Task ${id}`): Task {
  return {
    id,
    name,
    description: '',
    status,
    category: 'normal',
    tags: [],
    contexts: [],
    total_seconds: 0,
    is_running: false,
    is_archived: false,
    created_at: '2026-12-12T10:00:00.000Z',
    updated_at: '2026-12-12T10:00:00.000Z'
  } as unknown as Task
}

const savedConfig = (): { databaseId?: string } =>
  JSON.parse(readFileSync(join(h.dir, 'notion-config.json'), 'utf8'))

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'pamis-notion-'))
  fake = new FakeNotion()
  h.client = fake.client
  h.publishFeed.mockClear()
  h.machine = 'm1'
  h.keychain = true
  notion.saveNotionConfig({ apiKey: 'secret', databaseId: 'db-1', autoSync: true })
})

describe('sincronização de task com o Notion', () => {
  it('[APP-02] duas sincronizações seguidas da mesma task nova criam uma página só, com o último estado', async () => {
    await Promise.all([
      notion.syncTaskToNotion(task(7, 'inbox')),
      notion.syncTaskToNotion(task(7, 'executando'))
    ])

    expect(fake.client.pages.create).toHaveBeenCalledTimes(1)
    expect([...fake.store.values()]).toEqual([{ localId: 7, status: 'Executando' }])
  })

  it('[APP-02] tasks diferentes não esperam uma pela outra', async () => {
    await Promise.all([notion.syncTaskToNotion(task(1)), notion.syncTaskToNotion(task(2))])
    expect(fake.client.pages.create).toHaveBeenCalledTimes(2)
  })

  it('[APP-03] erro de validação falha só aquela task e mantém o banco', async () => {
    fake.client.pages.create.mockRejectedValueOnce(
      apiError(APIErrorCode.ValidationError, 400, 'Contextos is not a property that exists.')
    )
    await expect(notion.syncTaskToNotion(task(3))).rejects.toThrow('not a property')

    expect(savedConfig().databaseId).toBe('db-1')
    expect(notion.getNotionConfig()?.databaseId).toBe('db-1')
    await notion.syncTaskToNotion(task(4))
    expect([...fake.store.values()]).toEqual([{ localId: 4, status: 'Inbox' }])
  })

  it('[APP-03] banco apagado no Notion avisa no Feed e mantém o id salvo se não achar outro', async () => {
    fake.client.databases.retrieve.mockRejectedValue(
      apiError(APIErrorCode.ObjectNotFound, 404, 'Could not find database')
    )
    fake.client.search.mockResolvedValue({ results: [] })

    await expect(notion.syncTaskToNotion(task(5))).rejects.toThrow()

    expect(h.publishFeed).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'integracao', sub_origin: 'Notion', tone: 'aviso' })
    )
    expect(savedConfig().databaseId).toBe('db-1')
    expect(fake.client.pages.create).not.toHaveBeenCalled()
  })

  it('[APP-10] erro na busca da página falha a sincronização em vez de criar outra', async () => {
    fake.client.databases.query.mockRejectedValueOnce(
      apiError(APIErrorCode.RateLimited, 429, 'Rate limited')
    )
    await expect(notion.syncTaskToNotion(task(6))).rejects.toThrow('Rate limited')
    expect(fake.client.pages.create).not.toHaveBeenCalled()
  })

  it('[APP-10] erro na busca da página falha o arquivamento em vez de dizer que não existe', async () => {
    await notion.syncTaskToNotion(task(8))
    fake.client.databases.query.mockRejectedValueOnce(
      apiError(APIErrorCode.ServiceUnavailable, 503, 'Indisponível')
    )
    await expect(notion.deleteTaskFromNotion(8)).rejects.toThrow('Indisponível')
    await expect(notion.deleteTaskFromNotion(8)).resolves.toBe(true)
  })

  it('[APP-10] erro na busca do banco "GTD APP" não cria outro', async () => {
    fake.client.databases.retrieve.mockRejectedValue(
      apiError(APIErrorCode.ObjectNotFound, 404, 'x')
    )
    fake.client.search.mockRejectedValue(apiError(APIErrorCode.RateLimited, 429, 'Rate limited'))
    await expect(notion.syncTaskToNotion(task(9))).rejects.toThrow('Rate limited')
    expect(fake.client.databases.create).not.toHaveBeenCalled()
  })
})

describe('replacePageBody', () => {
  const notes = (n: number): string =>
    JSON.stringify({
      type: 'doc',
      content: Array.from({ length: n }, (_, i) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: `p${i}` }]
      }))
    })
  const owner = { kind: 'task' as const, id: 1 }

  beforeEach(() => {
    fake.state.blocks = [
      { id: 'old-1', type: 'paragraph' },
      { id: 'sub', type: 'child_page' },
      { id: 'old-2', type: 'paragraph' }
    ]
  })

  it('[APP-20] escreve o corpo novo antes de apagar o antigo e preserva subpáginas', async () => {
    const order: string[] = []
    fake.client.blocks.children.append.mockImplementationOnce(async ({ children }) => {
      order.push('append')
      const results = children.map((_, i) => ({ id: `new-${i}`, type: 'paragraph' }))
      fake.state.blocks.push(...results)
      return { results }
    })
    fake.client.blocks.delete.mockImplementation(async ({ block_id }) => {
      order.push(`delete:${block_id}`)
      fake.state.blocks = fake.state.blocks.filter((b) => b.id !== block_id)
    })

    await notion.replacePageBody(h.client as never, 'page-1', owner, notes(2), null)

    expect(order).toEqual(['append', 'delete:old-1', 'delete:old-2'])
    expect(fake.state.blocks.map((b) => b.id)).toEqual(['sub', 'new-0', 'new-1'])
  })

  it('[APP-20] falha no meio do envio desfaz o que foi escrito e mantém o corpo antigo', async () => {
    let calls = 0
    fake.client.blocks.children.append.mockImplementation(async ({ children }) => {
      if (++calls === 2) throw apiError(APIErrorCode.InternalServerError, 500, 'falhou')
      const results = children.map((_, i) => ({ id: `new-${calls}-${i}`, type: 'paragraph' }))
      fake.state.blocks.push(...results)
      return { results }
    })

    await expect(
      notion.replacePageBody(h.client as never, 'page-1', owner, notes(150), null)
    ).rejects.toThrow('falhou')

    expect(fake.state.blocks.map((b) => b.id)).toEqual(['old-1', 'sub', 'old-2'])
  })
})

describe('banco GTD APP e conexão', () => {
  const gtd = {
    object: 'database',
    id: 'db-achado',
    title: [{ plain_text: 'GTD APP' }],
    properties: { Nome: {}, 'ID Local': {} }
  }

  it('reaproveita o banco "GTD APP" achado pela busca', async () => {
    notion.saveNotionConfig({ apiKey: 'secret', autoSync: true })
    fake.client.search.mockResolvedValueOnce({ results: [gtd] })
    await expect(notion.findOrCreateDatabase()).resolves.toBe('db-achado')
    expect(savedConfig().databaseId).toBe('db-achado')
    expect(fake.client.databases.create).not.toHaveBeenCalled()
  })

  it('cria o banco na primeira página acessível quando não acha nenhum', async () => {
    notion.saveNotionConfig({ apiKey: 'secret', autoSync: true })
    fake.client.search
      .mockResolvedValueOnce({ results: [] })
      .mockResolvedValueOnce({ results: [{ id: 'pg-1', parent: { type: 'workspace' } }] })
    fake.client.databases.create.mockResolvedValueOnce({ id: 'db-novo' })

    await expect(notion.findOrCreateDatabase()).resolves.toBe('db-novo')
    expect(fake.client.databases.create).toHaveBeenCalledWith(
      expect.objectContaining({ parent: { type: 'page_id', page_id: 'pg-1' } })
    )
    expect(savedConfig()).toMatchObject({ databaseId: 'db-novo', pageId: 'pg-1' })
  })

  it('sincronizar todas conta sucessos e falhas e grava a última sincronização', async () => {
    fake.client.pages.create.mockRejectedValueOnce(new Error('falhou'))
    await expect(notion.syncAllTasks([task(20), task(21)])).resolves.toEqual({
      success: 1,
      failed: 1
    })
    expect(notion.getNotionConfig()?.lastSync).toBeTruthy()
  })

  it('testar conexão diz se a chave funciona', async () => {
    fake.client.search.mockResolvedValueOnce({ results: [{ id: 'pg-1' }] })
    await expect(notion.testNotionConnection()).resolves.toMatchObject({ success: true })
    fake.client.search.mockRejectedValueOnce(new Error('API token is invalid.'))
    await expect(notion.testNotionConnection()).resolves.toEqual({
      success: false,
      message: 'Falha na conexão: API token is invalid.'
    })
  })

  it('limpar a configuração apaga o arquivo e a sincronização passa a recusar', async () => {
    notion.clearNotionConfig()
    expect(notion.getNotionConfig()).toBeNull()
    expect(() => notion.getNotionClient()).toThrow('Notion não está configurado')
    await expect(notion.syncTaskToNotion(task(30))).rejects.toThrow('Notion não está configurado')
  })
})

describe('[APP-24] chave do Notion no disco', () => {
  const stored = (): Record<string, unknown> =>
    JSON.parse(readFileSync(join(h.dir, 'notion-config.json'), 'utf8'))

  it('grava a chave cifrada pelo chaveiro do sistema', () => {
    expect(stored()).toMatchObject({ keyEncrypted: true, databaseId: 'db-1' })
    expect(JSON.stringify(stored())).not.toContain('secret')
    expect(notion.loadNotionConfig()).toMatchObject({ apiKey: 'secret', databaseId: 'db-1' })
  })

  it('migra a config antiga em texto puro sem perder a chave', () => {
    writeFileSync(
      join(h.dir, 'notion-config.json'),
      JSON.stringify({ apiKey: 'secret_antigo', databaseId: 'db-9', autoSync: true })
    )
    expect(notion.loadNotionConfig()).toMatchObject({ apiKey: 'secret_antigo', databaseId: 'db-9' })
    expect(stored().keyEncrypted).toBe(true)
    expect(JSON.stringify(stored())).not.toContain('secret_antigo')
    expect(notion.loadNotionConfig()?.apiKey).toBe('secret_antigo')
  })

  it('sem chaveiro a chave fica como estava, sem cifrar', () => {
    h.keychain = false
    notion.saveNotionConfig({ apiKey: 'secret_sem', autoSync: false })
    expect(stored()).toMatchObject({ apiKey: 'secret_sem', keyEncrypted: false })
    expect(notion.loadNotionConfig()?.apiKey).toBe('secret_sem')
  })

  it('chave de outra máquina avisa uma vez, guarda os ids e não apaga a chave cifrada', () => {
    const sealed = stored().apiKey
    h.machine = 'm2'
    const opened = notion.loadNotionConfig()
    expect(opened).toMatchObject({ apiKey: '', databaseId: 'db-1' })
    expect(() => notion.getNotionClient()).toThrow('Notion não está configurado')
    notion.loadNotionConfig()
    expect(h.publishFeed).toHaveBeenCalledTimes(1)
    expect(h.publishFeed.mock.calls[0][0]).toMatchObject({
      origin: 'integracao',
      title: 'A chave do Notion não abre nesta máquina'
    })

    notion.saveNotionConfig({ ...opened!, lastSync: 'agora' })
    expect(stored()).toMatchObject({ apiKey: sealed, keyEncrypted: true, lastSync: 'agora' })
    h.machine = 'm1'
    expect(notion.loadNotionConfig()?.apiKey).toBe('secret')
  })

  it('chaveiro fechado na primeira leitura não deixa a chave vazia para sempre', () => {
    h.keychain = false
    expect(notion.loadNotionConfig()?.apiKey).toBe('')
    h.keychain = true
    expect(notion.getNotionConfig()?.apiKey).toBe('secret')
    expect(() => notion.getNotionClient()).not.toThrow()
  })

  it('importar o módulo não lê a chave antes do ready do Electron', async () => {
    h.keychain = false
    vi.resetModules()
    const fresh = await import('./notion')
    expect(h.publishFeed).not.toHaveBeenCalled()
    h.keychain = true
    expect(fresh.getNotionConfig()?.apiKey).toBe('secret')
  })
})

describe('vínculos guardados na config', () => {
  it('salvar pela tela com uma cópia velha não apaga os ids que o main descobriu', () => {
    const ids = { pageId: 'pg-1', databaseId: 'db-1', notebooksRootPageId: 'raiz', lastSync: 'x' }
    notion.saveNotionConfig({ apiKey: 'secret', autoSync: false, ...ids })
    notion.saveNotionSettings({ apiKey: 'nova', autoSync: true, databaseId: 'db-velho' })
    expect(notion.getNotionConfig()).toEqual({ apiKey: 'nova', autoSync: true, ...ids })
  })

  it('achar o banco não apaga a raiz dos cadernos gravada no meio da busca', async () => {
    notion.saveNotionConfig({ apiKey: 'secret', autoSync: true })
    fake.client.search.mockImplementationOnce(async () => {
      notion.saveNotionConfig({ ...notion.getNotionConfig()!, notebooksRootPageId: 'raiz' })
      return {
        results: [
          {
            object: 'database',
            id: 'db-achado',
            title: [{ plain_text: 'GTD APP' }],
            properties: { Nome: {}, 'ID Local': {} }
          }
        ]
      }
    })
    await notion.findOrCreateDatabase()
    expect(notion.getNotionConfig()).toMatchObject({
      databaseId: 'db-achado',
      notebooksRootPageId: 'raiz'
    })
  })
})
