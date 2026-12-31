import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import electronPath from 'electron'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { callTool, rpc } from './mcp.mjs'
import { freePort } from './freePort'
import { bridgeClient, type Bridge } from './bridge'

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
  cwd: string
  env: Record<string, string>
  mcp: { url: string; authorization: string } | null
}

export async function until<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false>,
  ms = WAIT_MS
): Promise<T> {
  const deadline = Date.now() + ms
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

export interface HookRun {
  code: number | null
  stdout: string
  stderr: string
  ms: number
}

export interface RawApp {
  pid: number
  exited: Promise<number | null>
  log: () => string
  kill: (signal?: NodeJS.Signals) => void
}

export interface E2eOptions {
  /** Arquivos de userData gravados antes do primeiro start; objeto vira JSON. */
  files?: Record<string, unknown>
  /** Chaves somadas ao mcp-config.json (ex.: codeMode, codeModePermission). */
  mcpConfig?: Json
  /** Variáveis de ambiente extras do app; função é lida a cada start (ex.: URL de servidor falso). */
  env?: Record<string, string> | (() => Record<string, string>)
}

/** App Pamis isolado numa pasta temporária, com o Claude Code falso; sobe no beforeAll do arquivo. */
export function e2eApp(options: E2eOptions = {}): {
  dir: string
  home: string
  userData: string
  token: string
  port: () => number
  pid: () => number
  mcp: (name: string, args: Json) => Promise<Json>
  call: (name: string, args: Json) => Promise<{ isError: boolean; body: Json }>
  query: (statement: string, params?: unknown[], db?: string) => Json[]
  spawnRaw: (args?: string[]) => RawApp
  secondInstance: (args: string[], timeoutMs?: number) => Promise<number | null>
  bridge: (env?: Record<string, string>) => Bridge
  /** `mcp-bridge.js hook` com o JSON no stdin, como o Claude Code chama. */
  hook: (input: unknown, env?: Record<string, string>) => HookRun
  /** `mcp-bridge.js finding`, como um agente sem o MCP chama no shell. */
  finding: (args: string[], env?: Record<string, string>) => HookRun
  backupScript: (args: string[], input?: string) => { status: number; output: string }
  codeMode: (method: string, params: Json) => Promise<Json>
  classic: (method: string, params: Json) => Promise<Json>
  listTools: () => Promise<string[]>
  start: () => Promise<void>
  stop: (signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>
  restart: (signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>
  sql: (statement: string, db?: string) => void
  calls: () => FakeCall[]
  getRun: (id: number) => Promise<Json>
  waitRun: (
    id: number,
    status: string,
    extra?: (run: Json) => boolean,
    ms?: number
  ) => Promise<Json>
  question: (runId: number) => Promise<Json>
  answer: (id: number, reply: string) => Promise<Json>
  fail: (name: string, args: Json) => Promise<Json>
  appLog: () => string
  exitInfo: () => { code: number | null; signal: NodeJS.Signals | null } | null
  runFiles: (runId: number) => string[]
  waitTask: (id: number, status: string) => Promise<Json>
} {
  const dir = mkdtempSync(join(tmpdir(), 'pamis-e2e-'))
  const home = join(dir, 'home')
  const userData = join(dir, 'user-data')
  const token = randomBytes(16).toString('hex')
  let port = 0
  let app: ChildProcess | null = null
  let appLog = ''
  const extraProcs = new Set<ChildProcess>()
  let exitInfo: { code: number | null; signal: NodeJS.Signals | null } | null = null

  const url = (): string => `http://127.0.0.1:${port}/mcp`
  const mcp = (name: string, args: Json): Promise<Json> =>
    callTool(url(), `Bearer ${token}`, name, args)

  function appEnv(): NodeJS.ProcessEnv {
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
    // Quem roda os testes de dentro do Claude Code tem esta variável, e o app a repassaria ao passo.
    delete env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS
    if (process.env.PAMIS_COVERAGE) env.NODE_V8_COVERAGE = join(process.env.PAMIS_COVERAGE, 'raw')
    return { ...env, ...(typeof options.env === 'function' ? options.env() : options.env) }
  }

  function spawnRaw(args: string[] = ['--hidden']): RawApp {
    const proc = spawn(ELECTRON, [ROOT, ...args, '--no-sandbox'], {
      env: appEnv(),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    extraProcs.add(proc)
    let log = ''
    const keep = (chunk: Buffer): void => {
      log = (log + chunk.toString()).slice(-20_000)
    }
    proc.stdout?.on('data', keep)
    proc.stderr?.on('data', keep)
    const exited = new Promise<number | null>((done) =>
      proc.once('exit', (code) => {
        extraProcs.delete(proc)
        done(code)
      })
    )
    return {
      pid: proc.pid ?? 0,
      exited,
      log: () => log,
      kill: (signal = 'SIGKILL') => proc.kill(signal)
    }
  }

  async function start(): Promise<void> {
    exitInfo = null
    app = spawn(ELECTRON, [ROOT, '--hidden', '--no-sandbox'], {
      env: appEnv(),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const keep = (chunk: Buffer): void => {
      appLog = (appLog + chunk.toString()).slice(-20_000)
    }
    app.once('exit', (code, signal) => (exitInfo = { code, signal }))
    app.stdout?.on('data', keep)
    app.stderr?.on('data', keep)
    await until(`o MCP do app na porta ${port}`, () => mcp('list_workflows', {}))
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
      JSON.stringify({ enabled: true, port, token, bulkThreshold: 5, ...options.mcpConfig })
    )
    for (const [name, content] of Object.entries(options.files ?? {})) {
      const file = join(userData, name)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
    }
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
    for (const proc of extraProcs) proc.kill('SIGKILL')
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })

  const dbFile = join(userData, 'ticktask.db')

  function runBridge(
    args: string[],
    input: string,
    extraEnv: Record<string, string> = {}
  ): HookRun {
    const startedAt = performance.now()
    const run = spawnSync(ELECTRON, [join(userData, 'mcp-bridge.js'), ...args], {
      env: { ...appEnv(), ...extraEnv, ELECTRON_RUN_AS_NODE: '1' },
      input,
      encoding: 'utf8',
      timeout: 15_000
    })
    const ms = Math.round(performance.now() - startedAt)
    return { code: run.status, stdout: run.stdout, stderr: run.stderr, ms }
  }

  return {
    dir,
    home,
    userData,
    token,
    port: () => port,
    pid: () => app?.pid ?? 0,
    mcp,
    async call(name, args) {
      const result = await rpc(url(), `Bearer ${token}`, 'tools/call', { name, arguments: args })
      const text: string = result.content?.find((c: Json) => c.type === 'text')?.text ?? '{}'
      let body: Json
      try {
        body = JSON.parse(text)
      } catch {
        body = { message: text }
      }
      return { isError: result.isError === true, body }
    },
    // Leitura com o app no ar (WAL); o better-sqlite3 do repo é compilado para o Electron.
    query(statement, params = [], db = dbFile) {
      const out = execFileSync(
        ELECTRON,
        [
          '-e',
          'const db = require("better-sqlite3")(process.argv[1], { readonly: true }); process.stdout.write(JSON.stringify(db.prepare(process.argv[2]).all(...JSON.parse(process.argv[3])))); db.close()',
          db,
          statement,
          JSON.stringify(params)
        ],
        { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }
      )
      return JSON.parse(out) as Json[]
    },
    spawnRaw,
    async secondInstance(args, timeoutMs = 10_000) {
      const raw = spawnRaw(args)
      const timer = setTimeout(() => raw.kill(), timeoutMs)
      const code = await raw.exited
      clearTimeout(timer)
      return code
    },
    bridge(extraEnv = {}) {
      const env = { ...appEnv(), ...extraEnv, ELECTRON_RUN_AS_NODE: '1' }
      const proc = spawn(ELECTRON, [join(userData, 'mcp-bridge.js')], {
        env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      extraProcs.add(proc)
      proc.once('exit', () => extraProcs.delete(proc))
      return bridgeClient(proc)
    },
    hook: (input, env) =>
      runBridge(['hook'], typeof input === 'string' ? input : JSON.stringify(input), env),
    finding: (args, env) => runBridge(['finding', ...args], '', env),
    backupScript(args, input = 's\n') {
      try {
        const output = execFileSync(
          'bash',
          [join(ROOT, 'scripts', 'ticktask-backup.sh'), ...args],
          {
            env: {
              ...process.env,
              HOME: home,
              TICKTASK_DATA_DIR: userData,
              TICKTASK_BACKUP_ROOT: join(dir, 'backups')
            },
            input,
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe']
          }
        )
        return { status: 0, output }
      } catch (error) {
        const e = error as { status?: number; stdout?: string; stderr?: string }
        return { status: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` }
      }
    },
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
    sql(statement, db = dbFile) {
      execFileSync(
        ELECTRON,
        [
          '-e',
          'const db = require("better-sqlite3")(process.argv[1]); db.prepare(process.argv[2]).run(); db.close()',
          db,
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
    async waitRun(id, status, extra, ms) {
      let last: Json = {}
      try {
        return await until(
          `a execução #${id} em ${status}`,
          async () => {
            last = await getRun(id)
            return last.status === status && (!extra || extra(last)) && last
          },
          ms
        )
      } catch (error) {
        throw new Error(`${(error as Error).message} Última: ${JSON.stringify(last)}`, {
          cause: error
        })
      }
    },
    question: (runId) =>
      until(`a pergunta da execução #${runId}`, async () => {
        const { items } = await mcp('feed', { action: 'list', state: 'aguardando' })
        return (items as Json[]).find((item) => item.run_id === runId)
      }),
    answer: (id, reply) => mcp('feed', { action: 'answer', id, answer: reply }),
    // Resposta isError da tool como objeto ({ code, message, ...payload }); sucesso é erro do teste.
    async fail(name, args) {
      const result = await rpc(url(), `Bearer ${token}`, 'tools/call', { name, arguments: args })
      const text = result.content?.[0]?.text ?? ''
      if (!result.isError) throw new Error(`MCP ${name} devia recusar e respondeu: ${text}`)
      try {
        return JSON.parse(text)
      } catch {
        // Recusa do esquema (zod) pelo SDK: texto puro "MCP error -32602: …".
        return { code: 'invalid_params', message: text }
      }
    },
    appLog: () => appLog,
    exitInfo: () => exitInfo,
    runFiles(runId) {
      const runDir = join(userData, 'workflow-runs', String(runId))
      return existsSync(runDir) ? readdirSync(runDir).sort() : []
    },
    waitTask: (id, status) =>
      until(`a task #${id} em ${status}`, async () => {
        const { task } = await mcp('get_task', { id })
        return task.status === status && task
      })
  }
}

/** I1–I4 dos cenários de Tarefas, só nas tasks informadas; lista vazia = tudo certo. */
export function timeInvariantViolations(
  query: (statement: string, params?: unknown[]) => Json[],
  ids: number[]
): Json[] {
  const list = ids.join(',')
  return query(`
    WITH t AS (
      SELECT id, status, is_running, total_seconds, parent_task_id,
        (SELECT COUNT(*) FROM time_entries e WHERE e.task_id = tasks.id AND e.end_time IS NULL) AS open,
        (SELECT COALESCE(SUM(duration_seconds), 0) FROM time_entries e
          WHERE e.task_id = tasks.id AND e.end_time IS NOT NULL) AS closed
      FROM tasks WHERE id IN (${list})
    )
    SELECT 'I1' AS rule, id, is_running, open FROM t WHERE (is_running = 1) != (open = 1) OR open > 1
    UNION ALL SELECT 'I2', id, total_seconds, closed FROM t WHERE total_seconds != closed
    UNION ALL SELECT 'I3', id, is_running, status FROM t WHERE is_running = 1 AND status != 'executando'
    UNION ALL SELECT 'I4', id, parent_task_id, NULL FROM t
      WHERE parent_task_id IS NOT NULL AND parent_task_id NOT IN (SELECT id FROM tasks)
  `)
}

export const box = (id: string, x: number, text: string): Json => ({
  type: 'rectangle',
  id,
  x,
  y: 0,
  width: 160,
  height: 70,
  label: { text }
})

/**
 * Logo depois de abrir, a janela principal ainda carrega e write_drawing recusa com app_state
 * ("janela não disponível"); espera ela atender numa task de rascunho.
 */
export async function drawingWindowReady(
  call: (name: string, args: Json) => Promise<{ isError: boolean; body: Json }>,
  scratchTaskId: number
): Promise<void> {
  await until('a janela principal atender write_drawing', async () => {
    const result = await call('write_drawing', {
      task_id: scratchTaskId,
      mode: 'append',
      elements: [box('pronto', 0, 'pronto')]
    })
    return !result.isError
  })
}
