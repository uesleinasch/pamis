import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Recorded {
  method: string
  path: string
  body: Json | null
  at: number
}

export interface Reply {
  status?: number
  body?: unknown
  delayMs?: number
  /** Aceita a conexão e nunca responde. */
  hang?: boolean
}

export interface FakeServer {
  url: string
  requests: Recorded[]
  /** Espera `quietMs` sem requisição nova (e sem resposta pendente). */
  idle: (quietMs: number, timeoutMs?: number) => Promise<void>
  close: () => Promise<void>
}

/** Servidor HTTP falso que grava cada requisição e responde por `handle`. */
export async function fakeServer(
  handle: (req: Recorded) => Reply | Promise<Reply>
): Promise<FakeServer> {
  const requests: Recorded[] = []
  let pending = 0
  let last = Date.now()
  const read = (req: IncomingMessage): Promise<string> =>
    new Promise((done) => {
      let data = ''
      req.on('data', (chunk) => (data += chunk))
      req.on('end', () => done(data))
    })

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    pending++
    last = Date.now()
    try {
      const text = await read(req)
      let body: Json | null = null
      try {
        body = text ? (JSON.parse(text) as Json) : null
      } catch {
        body = { raw: text }
      }
      const recorded = { method: req.method ?? 'GET', path: req.url ?? '/', body, at: Date.now() }
      requests.push(recorded)
      const reply = await handle(recorded)
      if (reply.hang) return
      if (reply.delayMs) await sleep(reply.delayMs)
      const payload = reply.body === undefined ? '' : JSON.stringify(reply.body)
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' })
      res.end(payload)
    } finally {
      pending--
      last = Date.now()
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    async idle(quietMs, timeoutMs = 30_000) {
      const called = Date.now()
      const deadline = called + timeoutMs
      while (Date.now() < deadline) {
        // o silêncio conta da chamada: o envio que a ação recém-feita dispara ainda pode não ter saído
        if (pending === 0 && Date.now() - Math.max(last, called) >= quietMs) return
        await sleep(100)
      }
      throw new Error(`o servidor falso não ficou ocioso por ${quietMs} ms`)
    },
    close: () =>
      new Promise((done) => {
        server.closeAllConnections()
        server.close(() => done())
      })
  }
}
