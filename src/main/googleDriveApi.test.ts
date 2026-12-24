import { describe, expect, it, vi } from 'vitest'
import { createDriveApi, FOLDER_MIME, multipartBody } from './googleDriveApi'

function respond(status: number, body?: unknown): Response {
  return new Response(body === undefined ? '' : JSON.stringify(body), { status })
}

function setup(responses: Response[]): {
  api: ReturnType<typeof createDriveApi>
  fetch: ReturnType<typeof vi.fn>
  getAccessToken: ReturnType<typeof vi.fn>
} {
  const fetch = vi.fn(async () => responses.shift()!)
  const getAccessToken = vi.fn(async (force: boolean) => (force ? 'novo' : 'velho'))
  const api = createDriveApi({ fetch, getAccessToken, sleep: async () => undefined })
  return { api, fetch, getAccessToken }
}

describe('multipartBody', () => {
  it('junta metadados e conteúdo com o boundary', () => {
    const body = Buffer.from(
      multipartBody({ name: 'a.md' }, 'text/markdown', Buffer.from('# Oi'), 'B')
    ).toString()
    expect(body).toBe(
      '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"a.md"}\r\n' +
        '--B\r\nContent-Type: text/markdown\r\n\r\n# Oi\r\n--B--'
    )
  })
})

describe('createDriveApi', () => {
  it('devolve null quando o arquivo não existe', async () => {
    const { api } = setup([respond(404, { error: { message: 'not found' } })])
    expect(await api.getFile('x')).toBeNull()
    const second = setup([respond(404)])
    expect(await second.api.uploadUpdate('x', 'text/plain', Buffer.from('a'))).toBeNull()
  })

  it('cria pasta com o mime de pasta e o pai', async () => {
    const { api, fetch } = setup([respond(200, { id: 'f1', name: 'Pamis' })])
    expect(await api.createFolder('Pamis', 'root')).toEqual({ id: 'f1', name: 'Pamis' })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toContain('/drive/v3/files?')
    expect(JSON.parse(init.body)).toEqual({
      name: 'Pamis',
      mimeType: FOLDER_MIME,
      parents: ['root']
    })
  })

  it('renova o token uma vez quando o Google responde 401', async () => {
    const { api, fetch, getAccessToken } = setup([respond(401), respond(200, { id: 'a' })])
    await api.getFile('a')
    expect(getAccessToken).toHaveBeenLastCalledWith(true)
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer novo')
  })

  it('envia arquivo novo em multipart', async () => {
    const { api, fetch } = setup([respond(200, { id: 'n1' })])
    await api.uploadNew('a.png', 'p1', 'image/png', Buffer.from('x'))
    const [url, init] = fetch.mock.calls[0]
    expect(url).toContain('/upload/drive/v3/files?uploadType=multipart')
    expect(init.headers['Content-Type']).toMatch(/^multipart\/related; boundary=pamis-/)
  })

  it('erro vira GoogleApiError com a mensagem do Google', async () => {
    const { api } = setup([respond(403, { error: { message: 'Sem permissão' } })])
    await expect(api.createFolder('a', 'root')).rejects.toThrow('Sem permissão')
  })
  it('servidor que aceita e não responde falha em vez de segurar a fila', async () => {
    const fetch = vi.fn(
      (_url: string, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    )
    const api = createDriveApi({
      fetch,
      getAccessToken: async () => 't',
      sleep: async () => undefined,
      timeoutMs: 20
    })
    await expect(api.getFile('x')).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
