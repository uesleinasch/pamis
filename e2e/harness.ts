import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import electronPath from 'electron'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { callTool, rpc } from './mcp.mjs'

const ROOT = resolve(__dirname, '..')
const ELECTRON = electronPath as unknown as string
const WAIT_MS = 20_000

export type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface FakeCall {
  run: number
  step: number
  pid: number
  resumed: string | null
  args: string[]
  prompt: string
}

export async function until<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false>
): Promise<T> {
  const deadline = Date.now() + WAIT_MS
  let last: unknown = null
  while (Date.now() < deadline) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      last = error
    }
    await sleep(150)
  }
  throw new Error(`Tempo esgotado esperando ${what}. ${last ?? ''}`)
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

export const at = (x: number, y = 0): Json => ({ x, y })
export const edge = (source: string, target: string, output?: string): Json => ({
  id: `${source}-${target}-${output ?? ''}`,
  source,
  target,
  ...(output ? { output } : {})
})
export const stepOf = (run: Json, nodeId: string): Json =>
  (run.steps as Json[]).find((step) => step.node_id === nodeId) as Json

export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** App Pamis isolado numa pasta temporária, com o Claude Code falso; sobe no beforeAll do arquivo. */
export function e2eApp(): {
  dir: string
  mcp: (name: string, args: Json) => Promise<Json>
  codeMode: (method: string, params: Json) => Promise<Json>
  classic: (method: string, params: Json) => Promise<Json>
  listTools: () => Promise<string[]>
  start: () => Promise<void>
  stop: (signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>
  restart: (signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>
  sql: (statement: string) => void
  calls: () => FakeCall[]
  getRun: (id: number) => Promise<Json>
  waitRun: (id: number, status: string, extra?: (run: Json) => boolean) => Promise<Json>
  question: (runId: number) => Promise<Json>
  answer: (id: number, reply: string) => Promise<Json>
} {
  const dir = mkdtempSync(join(tmpdir(), 'pamis-e2e-'))
  const home = join(dir, 'home')
  const userData = join(dir, 'user-data')
  const token = randomBytes(16).toString('hex')
  let port = 0
  let app: ChildProcess | null = null
  let appLog = ''

  const url = (): string => `http://127.0.0.1:${port}/mcp`
  const mcp = (name: string, args: Json): Promise<Json> =>
    callTool(url(), `Bearer ${token}`, name, args)

  async function start(): Promise<void> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_CACHE_HOME: join(home, '.cache'),
      XDG_DATA_HOME: join(home, '.local', 'share'),
      TICKTASK_USER_DATA: userData,
      PAMIS_E2E_DIR: dir,
      ELECTRON_DISABLE_SANDBOX: '1',
      // Sem o D-Bus da sessão: nada de notificação nem ícone na bandeja de quem roda o teste.
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent'
    }
    // Fora do GNOME Wayland o app não mexe nos atalhos do sistema (gsettings).
    delete env.XDG_SESSION_TYPE
    delete env.XDG_CURRENT_DESKTOP
    delete env.ELECTRON_RUN_AS_NODE
    app = spawn(ELECTRON, [ROOT, '--hidden', '--no-sandbox'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const keep = (chunk: Buffer): void => {
      appLog = (appLog + chunk.toString()).slice(-20_000)
    }
    app.stdout?.on('data', keep)
    app.stderr?.on('data', keep)
    await until('o MCP do app', () => mcp('list_workflows', {}))
  }

  async function stop(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    const proc = app
    app = null
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
    const exited = new Promise((done) => proc.once('exit', done))
    proc.kill(signal)
    const force = setTimeout(() => proc.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(force)
  }

  const getRun = (id: number): Promise<Json> => mcp('workflow_runs', { action: 'get', run_id: id })

  beforeAll(async () => {
    port = await freePort()
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    mkdirSync(userData, { recursive: true })
    writeFileSync(
      join(userData, 'mcp-config.json'),
      JSON.stringify({ enabled: true, port, token, bulkThreshold: 5 })
    )
    // O runner acha o Claude Code em ~/.local/bin antes do PATH; com o HOME isolado, é o falso.
    const fake = join(home, '.local', 'bin', 'claude')
    writeFileSync(
      fake,
      `#!/bin/sh\nexec "${process.execPath}" "${join(__dirname, 'fake-claude.mjs')}" "$@"\n`
    )
    chmodSync(fake, 0o755)
    await start()
  })

  afterEach((ctx) => {
    if (ctx.task.result?.state === 'fail') console.error(`Log do app:\n${appLog}`)
  })

  afterAll(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })

  return {
    dir,
    mcp,
    codeMode: (method, params) => rpc(`${url()}/code`, `Bearer ${token}`, method, params),
    classic: (method, params) => rpc(url(), `Bearer ${token}`, method, params),
    async listTools() {
      const { tools } = await rpc(url(), `Bearer ${token}`, 'tools/list', {})
      return (tools as Json[]).map((t) => t.name as string)
    },
    start,
    stop,
    async restart(signal) {
      await stop(signal)
      await start()
    },
    // Com o app parado; o better-sqlite3 do repo é compilado para o Electron, daí o ELECTRON_RUN_AS_NODE.
    sql(statement) {
      execFileSync(
        ELECTRON,
        [
          '-e',
          'const db = require("better-sqlite3")(process.argv[1]); db.prepare(process.argv[2]).run(); db.close()',
          join(userData, 'ticktask.db'),
          statement
        ],
        { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
      )
    },
    calls() {
      const file = join(dir, 'calls.jsonl')
      if (!existsSync(file)) return []
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as FakeCall)
    },
    getRun,
    async waitRun(id, status, extra) {
      let last: Json = {}
      try {
        return await until(`a execução #${id} em ${status}`, async () => {
          last = await getRun(id)
          return last.status === status && (!extra || extra(last)) && last
        })
      } catch (error) {
        throw new Error(`${(error as Error).message} Última: ${JSON.stringify(last)}`)
      }
    },
    question: (runId) =>
      until(`a pergunta da execução #${runId}`, async () => {
        const { items } = await mcp('feed', { action: 'list', state: 'aguardando' })
        return (items as Json[]).find((item) => item.run_id === runId)
      }),
    answer: (id, reply) => mcp('feed', { action: 'answer', id, answer: reply })
  }
}
