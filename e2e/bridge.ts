import type { ChildProcess } from 'node:child_process'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Bridge {
  /** Resposta JSON-RPC crua (com `result` ou `error`); rejeita se não vier em `timeoutMs`. */
  request: (method: string, params: Json, timeoutMs?: number) => Promise<Json>
  initialize: (clientName: string) => Promise<Json>
  toolNames: () => Promise<string[]>
  close: () => void
}

export function bridgeClient(proc: ChildProcess): Bridge {
  const waiting = new Map<number, (frame: Json) => void>()
  let buffer = ''
  let nextId = 1
  proc.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString()
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim()
      buffer = buffer.slice(end + 1)
      if (!line) continue
      const frame = JSON.parse(line) as Json
      waiting.get(frame.id)?.(frame)
      waiting.delete(frame.id)
    }
  })

  const request = (method: string, params: Json, timeoutMs = 20_000): Promise<Json> => {
    const id = nextId++
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        waiting.delete(id)
        fail(new Error(`a ponte não respondeu ${method} em ${timeoutMs} ms`))
      }, timeoutMs)
      waiting.set(id, (frame) => {
        clearTimeout(timer)
        done(frame)
      })
      proc.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  return {
    request,
    async initialize(clientName) {
      const frame = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: clientName, version: '1.0.0' }
      })
      proc.stdin?.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`
      )
      return frame
    },
    async toolNames() {
      const frame = await request('tools/list', {})
      return (frame.result.tools as Json[]).map((tool) => tool.name as string)
    },
    // Sai pelo fim do stdin, como o cliente MCP fecha: morta por sinal, a ponte não grava a
    // cobertura do NODE_V8_COVERAGE.
    close() {
      proc.stdin?.end()
      setTimeout(() => proc.kill('SIGKILL'), 5_000).unref()
    }
  }
}
