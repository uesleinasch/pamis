import { execFileSync } from 'node:child_process'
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
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  _electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import electronPath from 'electron'
import { freePort } from '../e2e/freePort'
import { callTool } from '../e2e/mcp.mjs'
import { mainCoverageDir, saveCoverage, startCoverage } from './coverage'

export const ROOT = resolve(__dirname, '..')
const ELECTRON = electronPath as unknown as string

export type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface FakeCall {
  run: number
  step: number
  pid: number
  resumed: string | null
  args: string[]
  prompt: string
}

// Uma sonda que nunca responde (ex.: executeJavaScript numa janela recém-recarregada) não pode
// passar do prazo do until.
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`sem resposta: ${what}`)), Math.max(ms, 0))
  })
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer))
}

// O menu do antd entra deslizando: até a animação acabar, o item sob o mouse parado muda sozinho.
export const motionDone = (page: Page): Promise<unknown> =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined))
    )
  )

export async function until<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: unknown = null
  while (Date.now() < deadline) {
    try {
      const value = await withTimeout(probe(), deadline - Date.now(), what)
      if (value) return value
    } catch (error) {
      last = error
    }
    await sleep(150)
  }
  throw new Error(`Tempo esgotado esperando ${what}. ${last ?? ''}`)
}

/**
 * Escolhe uma opção de Select do antd. A lista aberta é virtual (só a janela visível existe no DOM)
 * e o mesmo título pode estar noutro Select da tela: com busca, filtra pelo texto, e o clique fica
 * dentro da lista aberta (o pai da lista oculta do leitor de tela).
 */
export async function choose(page: Page, combobox: Locator, label: string): Promise<void> {
  await combobox.click()
  if (await combobox.isEditable()) await combobox.fill(label)
  await page.getByRole('listbox').locator('..').getByTitle(label, { exact: true }).click()
}

export async function openedRunId(page: Page): Promise<number> {
  const runUrl = /#\/workflows\/runs\/(\d+)$/
  await expect(page).toHaveURL(runUrl)
  return Number(runUrl.exec(page.url())?.[1])
}

export interface Pamis {
  readonly dir: string
  readonly userData: string
  readonly app: ElectronApplication
  readonly page: Page
  mcp: (name: string, args: Json) => Promise<Json>
  goto: (route: string, title?: string) => Promise<void>
  setSize: (width: number, height: number) => Promise<void>
  failIpc: (channel: string, message?: string) => Promise<void>
  restoreIpc: (channel: string) => Promise<void>
  clipboard: () => Promise<string>
  stubOpenDialog: (paths: string[]) => Promise<void>
  start: () => Promise<void>
  stop: (signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>
  restart: () => Promise<void>
  sql: (statement: string, ...params: (string | number | null)[]) => Json[]
  calls: () => FakeCall[]
}

/**
 * App Pamis isolado (HOME, userData, MCP numa porta livre, Claude Code falso), com a janela visível.
 * Sobe no beforeAll do arquivo ou do describe em que é chamado; cada describe tem o seu.
 */
export function setupPamis(
  options: { beforeStart?: (dir: string) => void; env?: Record<string, string> } = {}
): Pamis {
  // O Playwright também carrega o spec só para listar os testes: a pasta nasce no beforeAll.
  let dir = ''
  let home = ''
  let userData = ''
  const token = randomBytes(16).toString('hex')
  let port = 0
  let app: ElectronApplication | null = null
  let page: Page | null = null
  let log = ''

  const mcp = (name: string, args: Json): Promise<Json> =>
    callTool(`http://127.0.0.1:${port}/mcp`, `Bearer ${token}`, name, args)

  async function start(): Promise<void> {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    Object.assign(
      env,
      {
        HOME: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_CACHE_HOME: join(home, '.cache'),
        XDG_DATA_HOME: join(home, '.local', 'share'),
        TICKTASK_USER_DATA: userData,
        PAMIS_E2E_DIR: dir,
        ELECTRON_DISABLE_SANDBOX: '1',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent'
      },
      options.env
    )
    delete env.XDG_SESSION_TYPE
    delete env.XDG_CURRENT_DESKTOP
    delete env.ELECTRON_RUN_AS_NODE
    delete env.WAYLAND_DISPLAY
    const coverage = mainCoverageDir()
    if (coverage) env.NODE_V8_COVERAGE = coverage
    app = await _electron.launch({
      executablePath: join(dir, 'electron.sh'),
      args: [ROOT, '--no-sandbox'],
      env,
      cwd: ROOT
    })
    const keep = (chunk: Buffer): void => {
      log = (log + chunk.toString()).slice(-20_000)
    }
    app.process().stdout?.on('data', keep)
    app.process().stderr?.on('data', keep)
    page = await mainWindow(app)
    await until(`o MCP do app na porta ${port}`, () => mcp('list_workflows', {}))
    if (await startCoverage(page)) await page.reload()
    await expect(page.getByRole('navigation', { name: 'Navegação principal' })).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(
        (w) => !/#\/(float|quick-capture)/.test(w.webContents.getURL())
      )
      win?.setContentSize(1440, 900)
    })
  }

  async function stop(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    const current = app
    if (!current) return
    if (page && signal === 'SIGTERM')
      await withTimeout(saveCoverage(page), 10_000, 'a cobertura').catch(() => undefined)
    app = null
    page = null
    const proc = current.process()
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
    if (signal === 'SIGKILL') {
      const exited = new Promise((done) => proc.once('exit', done))
      proc.kill('SIGKILL')
      await exited
      return
    }
    try {
      await withTimeout(current.close(), 15_000, 'o fechamento do app')
    } catch (error) {
      const exited = new Promise((done) => proc.once('exit', done))
      proc.kill('SIGKILL')
      await exited
      throw new Error(`O app não fechou sozinho em 15 s e foi morto: ${error}`, { cause: error })
    }
  }

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pamis-ui-'))
    home = join(dir, 'home')
    userData = join(dir, 'user-data')
    port = await freePort()
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    mkdirSync(userData, { recursive: true })
    writeFileSync(
      join(userData, 'mcp-config.json'),
      JSON.stringify({ enabled: true, port, token, bulkThreshold: 5 })
    )
    const fake = join(home, '.local', 'bin', 'claude')
    writeFileSync(
      fake,
      `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'e2e', 'fake-claude.mjs')}" "$@"\n`
    )
    chmodSync(fake, 0o755)
    // Sem core dump: com `ulimit -c` aberto (runner do CI), o renderer derrubado de propósito fica
    // preso em do_exit gravando o core e o main não recebe o render-process-gone.
    const launcher = join(dir, 'electron.sh')
    writeFileSync(launcher, `#!/bin/sh\nulimit -c 0\nexec "${ELECTRON}" "$@"\n`)
    chmodSync(launcher, 0o755)
    options.beforeStart?.(dir)
    await start()
  })

  // eslint-disable-next-line no-empty-pattern -- o Playwright exige desestruturar o 1º argumento
  test.afterEach(async ({}, info) => {
    if (info.status === info.expectedStatus) return
    await info.attach('log do app', { body: log })
    const path = info.outputPath('falha.png')
    if (
      page &&
      (await withTimeout(page.screenshot({ path }), 5_000, 'o print').then(Boolean, () => false))
    )
      await info.attach('tela', { path })
  })

  test.afterAll(async () => {
    await stop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  const need = <T>(value: T | null, what: string): T => {
    if (!value) throw new Error(`${what} não está aberto`)
    return value
  }

  return {
    get dir() {
      return dir
    },
    get userData() {
      return userData
    },
    get app() {
      return need(app, 'o app')
    },
    get page() {
      return need(page, 'a janela principal')
    },
    mcp,
    async goto(route, title) {
      const p = need(page, 'a janela principal')
      await p.evaluate((r) => {
        window.location.hash = r
      }, route)
      // o HashRouter troca de rota numa transição: até ela entrar, a tela anterior segue clicável
      await p.waitForFunction(
        () =>
          document.querySelector<HTMLElement>('main[data-route]')?.dataset.route ===
          window.location.hash.slice(1)
      )
      if (title)
        await expect(p.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    },
    async setSize(width, height) {
      await need(app, 'o app').evaluate(
        ({ BrowserWindow }, [w, h]) => {
          const win = BrowserWindow.getAllWindows().find(
            (x) => !/#\/(float|quick-capture)/.test(x.webContents.getURL())
          )
          win?.setContentSize(w, h)
        },
        [width, height]
      )
    },
    async failIpc(channel, message = 'falha e2e') {
      await need(app, 'o app').evaluate(
        ({ ipcMain }, [ch, msg]) => {
          const store = ((globalThis as Json).__pamisIpc ??= new Map()) as Map<string, unknown>
          const handlers = (ipcMain as unknown as Json)._invokeHandlers as Map<string, unknown>
          if (!store.has(ch)) store.set(ch, handlers.get(ch))
          ipcMain.removeHandler(ch)
          ipcMain.handle(ch, () => {
            throw new Error(msg)
          })
        },
        [channel, message]
      )
    },
    async restoreIpc(channel) {
      await need(app, 'o app').evaluate(({ ipcMain }, ch) => {
        const store = (globalThis as Json).__pamisIpc as Map<string, unknown>
        const original = store.get(ch)
        store.delete(ch)
        ipcMain.removeHandler(ch)
        ;((ipcMain as unknown as Json)._invokeHandlers as Map<string, unknown>).set(ch, original)
      }, channel)
    },
    clipboard: () => need(app, 'o app').evaluate(({ clipboard }) => clipboard.readText()),
    async stubOpenDialog(paths) {
      await need(app, 'o app').evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: chosen })) as never
      }, paths)
    },
    start,
    stop,
    async restart() {
      await stop()
      await start()
    },
    sql(statement, ...params) {
      const out = execFileSync(
        ELECTRON,
        [
          '-e',
          `const db = require("better-sqlite3")(process.argv[1]);
           const st = db.prepare(process.argv[2]);
           const params = JSON.parse(process.argv[3]);
           const rows = st.reader ? st.all(...params) : (st.run(...params), []);
           db.close(); process.stdout.write(JSON.stringify(rows))`,
          join(userData, 'ticktask.db'),
          statement,
          JSON.stringify(params)
        ],
        { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
      )
      return JSON.parse(out.toString() || '[]')
    },
    calls() {
      const file = join(dir, 'calls.jsonl')
      if (!existsSync(file)) return []
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as FakeCall)
    }
  }
}

async function mainWindow(app: ElectronApplication): Promise<Page> {
  const isMain = (p: Page): boolean => !/#\/(float|quick-capture)/.test(p.url())
  await app.firstWindow()
  return until('a janela principal', async () => app.windows().find(isMain))
}
