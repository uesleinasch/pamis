import fs from 'fs'
import { connect } from 'net'
import { join } from 'path'
import { HOST, launchApp, post, type HttpReply } from './connection'
import { runFinding } from './finding'
import { runHook } from './hook'
import {
  CLASSIC_ROUTE,
  frameId,
  initializeClientName,
  isInitialize,
  jsonRpcError,
  replyFrame,
  routeFor,
  splitFrames
} from './protocol'

interface BridgeConfig {
  enabled: boolean
  port: number
  token: string
  codeMode: boolean
}

const CONFIG_FILE = 'mcp-config.json'
const LAUNCH_TIMEOUT_MS = 20_000
const POLL_INTERVAL_MS = 250

let launching: Promise<void> | null = null
let clientName: string | null = null
let route = CLASSIC_ROUTE

// Lida a cada frame de propósito: regenerar o token em Settings passa a valer na chamada
// seguinte, sem reiniciar o cliente MCP. O app copia a ponte para a pasta de dados
// (ensureBridgeScript), então o __dirname dela é o userData, seja ticktask, pamis ou dev.
function readConfig(): BridgeConfig | null {
  try {
    const raw = fs.readFileSync(join(__dirname, CONFIG_FILE), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<BridgeConfig>
    if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string') return null
    return {
      enabled: parsed.enabled === true,
      port: parsed.port,
      token: parsed.token,
      codeMode: parsed.codeMode === true
    }
  } catch {
    return null
  }
}

// Só porta fechada quer dizer app fechado: ECONNRESET e EPIPE vêm de um servidor que aceitou a
// conexão, e relançar o app não muda nada.
function isConnectionRefused(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ECONNREFUSED'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Probe TCP em vez de uma requisição MCP: só interessa saber se a porta já aceita conexão, e
// um POST inválido apenas para sondar sujaria o log do app com erro de parse.
function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: HOST, port })
    const finish = (open: boolean): void => {
      socket.destroy()
      resolve(open)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(POLL_INTERVAL_MS, () => finish(false))
  })
}

async function waitForServer(config: BridgeConfig): Promise<void> {
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS

  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS)
    if (await isPortOpen(config.port)) return
  }

  throw new Error('tempo esgotado ao aguardar a Pamis abrir')
}

async function ensureApp(config: BridgeConfig): Promise<void> {
  if (!launching) {
    launching = (async () => {
      await launchApp()
      await waitForServer(config)
    })().finally(() => {
      launching = null
    })
  }

  await launching
}

async function send(config: BridgeConfig, frame: string): Promise<HttpReply> {
  const target = { port: config.port, token: config.token, clientName, route }
  try {
    return await post(target, frame)
  } catch (error) {
    if (!isConnectionRefused(error)) throw error
    await ensureApp(config)
    return await post(target, frame)
  }
}

function write(payload: string): void {
  process.stdout.write(`${payload}\n`)
}

async function handleFrame(frame: string): Promise<void> {
  const id = frameId(frame)
  clientName = initializeClientName(frame) ?? clientName
  const config = readConfig()

  if (!config) {
    if (id !== null) write(jsonRpcError(id, 'Configuração do MCP da Pamis não encontrada.'))
    return
  }

  if (!config.enabled) {
    if (id !== null) {
      write(jsonRpcError(id, 'Servidor MCP desligado — ative-o em Configurações na Pamis.'))
    }
    return
  }

  if (isInitialize(frame)) route = routeFor(config)

  try {
    const reply = await send(config, frame)

    if (reply.status === 401) {
      if (id !== null) {
        write(
          jsonRpcError(id, 'Token do MCP recusado — copie o comando atualizado em Configurações.')
        )
      }
      return
    }

    const payload = replyFrame(id, reply.status, reply.contentType, reply.body)
    if (payload) write(payload)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'erro desconhecido'
    if (id !== null) {
      write(jsonRpcError(id, `Não foi possível falar com a Pamis (${detail}).`))
    }
  }
}

let buffer = ''
let inputEnded = false
const pending = new Set<Promise<void>>()

// Sair no 'end' do stdin sem esperar o que está em voo descartaria a resposta da última
// chamada — o cliente ficaria sem retorno para uma requisição que o servidor já atendeu.
function exitWhenDrained(): void {
  if (inputEnded && pending.size === 0) process.exit(0)
}

function track(work: Promise<void>): void {
  pending.add(work)
  void work.finally(() => {
    pending.delete(work)
    exitWhenDrained()
  })
}

function serve(): void {
  process.stdin.setEncoding('utf-8')
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk
    const { frames, rest } = splitFrames(buffer)
    buffer = rest
    for (const frame of frames) {
      track(handleFrame(frame))
    }
  })

  process.stdin.on('end', () => {
    inputEnded = true
    exitWhenDrained()
  })
}

if (process.argv[2] === 'hook') void runHook(readConfig)
else if (process.argv[2] === 'finding') void runFinding(process.argv.slice(3), readConfig)
else serve()
