import type { ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import http from 'http'
import type { AddressInfo } from 'net'
import { afterEach, describe, expect, it } from 'vitest'
import { launchApp, post, type PostTarget } from './connection'

let server: http.Server | null = null

afterEach(async () => {
  const current = server
  server = null
  if (!current) return
  current.closeAllConnections()
  await new Promise<void>((resolve) => current.close(() => resolve()))
})

async function listen(handler: http.RequestListener): Promise<number> {
  const instance = http.createServer(handler)
  server = instance
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve))
  return (instance.address() as AddressInfo).port
}

function target(port: number): PostTarget {
  return { port, token: 't', clientName: null, route: '/mcp' }
}

describe('post', () => {
  it('devolve status, tipo e corpo da resposta', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":1}')
    })
    await expect(post(target(port), '{}')).resolves.toEqual({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":1}'
    })
  })

  it('posta na rota do alvo', async () => {
    const port = await listen((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(req.url))
    })
    const reply = await post({ ...target(port), route: '/mcp/code' }, '{}')
    expect(reply.body).toBe('"/mcp/code"')
  })

  it('rejeita sem código de erro quando a conexão cai depois dos cabeçalhos', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('event: message\n')
      setTimeout(() => res.socket?.destroy(), 20)
    })
    const error = await post(target(port), '{}').catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/fechou a conexão/)
    expect((error as NodeJS.ErrnoException).code).toBeUndefined()
  })

  it('espera uma chamada longa enquanto o app responde à sonda', async () => {
    const port = await listen((req, res) => {
      if (req.url === '/ping') return void res.writeHead(404).end()
      setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}'), 120)
    })
    const reply = await post(target(port), '{}', { intervalMs: 20, timeoutMs: 50 })
    expect(reply.status).toBe(200)
  })

  it('rejeita sem código de erro quando o app aceita a conexão e não responde mais', async () => {
    const port = await listen(() => undefined)
    const began = Date.now()
    const error = await post(target(port), '{}', { intervalMs: 20, timeoutMs: 50 }).catch(
      (reason: unknown) => reason
    )
    expect((error as Error).message).toMatch(/não responde/)
    expect((error as NodeJS.ErrnoException).code).toBeUndefined()
    expect(Date.now() - began).toBeLessThan(1_000)
  })

  it('rejeita com ECONNREFUSED quando ninguém escuta a porta', async () => {
    const port = await listen(() => undefined)
    const current = server
    server = null
    await new Promise<void>((resolve) => current?.close(() => resolve()))
    const error = await post(target(port), '{}').catch((reason: unknown) => reason)
    expect((error as NodeJS.ErrnoException).code).toBe('ECONNREFUSED')
  })
})

describe('launchApp', () => {
  function fakeChild(event: 'spawn' | 'error'): ChildProcess {
    const child = Object.assign(new EventEmitter(), { unref: () => undefined })
    setTimeout(() => {
      if (event === 'spawn') child.emit('spawn')
      else child.emit('error', Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' }))
    }, 0)
    return child as unknown as ChildProcess
  }

  it('resolve quando o app abre', async () => {
    await expect(launchApp(() => fakeChild('spawn'))).resolves.toBeUndefined()
  })

  it('rejeita com mensagem clara quando o spawn falha, sem derrubar o processo', async () => {
    await expect(launchApp(() => fakeChild('error'))).rejects.toThrow(
      'não consegui abrir a Pamis: spawn x ENOENT'
    )
  })

  it('não repassa ELECTRON_RUN_AS_NODE ao app', async () => {
    process.env.ELECTRON_RUN_AS_NODE = '1'
    let env: NodeJS.ProcessEnv | undefined
    await launchApp((_command, args, options) => {
      expect(args).toEqual(['--hidden'])
      env = options.env
      return fakeChild('spawn')
    })
    delete process.env.ELECTRON_RUN_AS_NODE
    expect(env?.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('no AppImage abre o arquivo .AppImage, não o volume montado', async () => {
    process.env.APPIMAGE = '/home/u/Apps/Pamis.AppImage'
    let command = ''
    await launchApp((cmd) => {
      command = cmd
      return fakeChild('spawn')
    })
    delete process.env.APPIMAGE
    expect(command).toBe('/home/u/Apps/Pamis.AppImage')
  })

  it('fora do AppImage abre o próprio executável', async () => {
    let command = ''
    await launchApp((cmd) => {
      command = cmd
      return fakeChild('spawn')
    })
    expect(command).toBe(process.execPath)
  })
})
