import { spawn, type ChildProcess, type SpawnOptions } from 'child_process'
import http from 'http'
import { CLIENT_HEADER } from './protocol'

export interface HttpReply {
  status: number
  contentType: string
  body: string
}

export interface PostTarget {
  port: number
  token: string
  clientName: string | null
  route: string
}

export type SpawnApp = (command: string, args: string[], options: SpawnOptions) => ChildProcess

export const HOST = '127.0.0.1'

// Sem código de erro de propósito: ECONNRESET aqui faria o send() reabrir o app e repetir uma
// chamada que o servidor já pode ter executado.
function connectionDropped(): Error {
  return new Error('a Pamis fechou a conexão antes de responder')
}

export interface Liveness {
  intervalMs: number
  timeoutMs: number
}

// Uma chamada legítima pode esperar horas (feed wait); o que falha é a sonda de um app travado.
export const LIVENESS: Liveness = { intervalMs: 10_000, timeoutMs: 10_000 }

export function appResponds(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const request = http.get({ host: HOST, port, path: '/ping' }, (response) => {
      response.resume()
      resolve(true)
    })
    request.setTimeout(timeoutMs, () => {
      request.destroy()
      resolve(false)
    })
    request.on('error', () => resolve(false))
  })
}

export function post(
  target: PostTarget,
  payload: string,
  liveness: Liveness = LIVENESS
): Promise<HttpReply> {
  return new Promise((resolveReply, rejectReply) => {
    let responded = false
    let settled = false
    let probeTimer: NodeJS.Timeout | undefined
    const settle = (): boolean => {
      if (settled) return false
      settled = true
      clearTimeout(probeTimer)
      return true
    }
    const resolve = (reply: HttpReply): void => void (settle() && resolveReply(reply))
    const reject = (error: Error): void => void (settle() && rejectReply(error))
    const request = http.request(
      {
        host: HOST,
        port: target.port,
        path: target.route,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${target.token}`,
          'Content-Length': Buffer.byteLength(payload),
          ...(target.clientName
            ? { [CLIENT_HEADER]: encodeURIComponent(target.clientName.slice(0, 200)) }
            : {})
        }
      },
      (response) => {
        responded = true
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            contentType: response.headers['content-type'] ?? '',
            body: Buffer.concat(chunks).toString('utf-8')
          })
        )
        response.on('error', () => reject(connectionDropped()))
        response.on('close', () => {
          if (!response.complete) reject(connectionDropped())
        })
      }
    )

    request.on('error', (error) => reject(responded ? connectionDropped() : error))
    request.end(payload)

    const watch = (): void => {
      probeTimer = setTimeout(async () => {
        const alive = await appResponds(target.port, liveness.timeoutMs)
        if (settled) return
        if (alive) return watch()
        reject(new Error('a Pamis está aberta mas não responde; tente de novo ou reinicie o app'))
        request.destroy()
      }, liveness.intervalMs)
    }
    watch()
  })
}

export function launchApp(spawnApp: SpawnApp = spawn): Promise<void> {
  const env = { ...process.env }
  // A ponte roda sob ELECTRON_RUN_AS_NODE=1; herdada pelo filho, ela faria o Electron subir
  // como Node puro — sem janela, sem servidor MCP.
  delete env.ELECTRON_RUN_AS_NODE

  // No AppImage o execPath é o volume temporário montado, que some quando a ponte sai e
  // derrubaria o app aberto por ela; APPIMAGE é o arquivo distribuído.
  return new Promise((resolve, reject) => {
    const child = spawnApp(process.env.APPIMAGE || process.execPath, ['--hidden'], {
      detached: true,
      stdio: 'ignore',
      env
    })
    child.on('error', (error) => reject(new Error(`não consegui abrir a Pamis: ${error.message}`)))
    child.once('spawn', () => resolve())
    child.unref()
  })
}
