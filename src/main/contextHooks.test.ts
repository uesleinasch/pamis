import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  InvalidClaudeSettings,
  areContextHooksOn,
  claudeSettingsFile,
  contextHooksState,
  repairContextHooks,
  setContextHooks,
  toggleContextHooks,
  type HookInstall
} from './contextHooks'
import { shellQuote } from './gnomeKeybinding'

const install = (folder: string, exe = '/opt/TickTask App/ticktask'): HookInstall => {
  const bridge = `/home/u/.config/${folder}/mcp-bridge.js`
  return {
    bridge,
    command: `ELECTRON_RUN_AS_NODE=1 ${shellQuote(exe)} ${shellQuote(bridge)} hook`
  }
}
const APP = install('pamis')
const DEV = install('ticktask-dev', '/repo/node_modules/electron/dist/electron')

const run = (command: string, extra: object = {}): object => ({
  type: 'command',
  command,
  ...extra
})
const pretty = (value: unknown, indent: string | number = 2): string =>
  `${JSON.stringify(value, null, indent)}\n`

const USER = {
  permissions: { allow: ['mcp__pamis__execute', 'Bash(npm test:*)'], defaultMode: 'auto' },
  model: 'opus',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [run('rtk hook claude')] }],
    SessionStart: [
      { hooks: [run('bash ~/.claude/hooks/graphify.sh')] },
      { hooks: [run('node "/home/u/x.js" hook', { timeout: 5, statusMessage: 'Carregando…' })] }
    ],
    UserPromptSubmit: [{ hooks: [run('node "/home/u/mode.js"')] }],
    PostToolUse: [
      { matcher: 'Edit|Write', hooks: [run('node "/home/u/lint.js"', { timeout: 5 })] }
    ],
    Stop: [{ hooks: [run('node "/home/u/stop.js"', { timeout: 5 })] }]
  },
  statusLine: { type: 'command', command: 'bash ~/.claude/status.sh' },
  description: 'Ação "única" on Stop.'
}
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const on = (text: string | null, target = APP): string => toggleContextHooks(text, target, true)!
const off = (text: string | null, target = APP): string | null =>
  toggleContextHooks(text, target, false)

describe('toggleContextHooks', () => {
  it('sem arquivo, cria só os três eventos; desligar sem arquivo não cria', () => {
    const { command } = APP
    expect(on(null)).toBe(
      pretty({
        hooks: {
          SessionStart: [{ hooks: [run(command, { timeout: 5 })] }],
          SubagentStart: [{ hooks: [run(command, { timeout: 5 })] }],
          PostToolUse: [
            { matcher: 'Read|Edit|Write|NotebookEdit', hooks: [run(command, { timeout: 2 })] }
          ]
        }
      })
    )
    expect(off(null)).toBeNull()
  })

  it('ligar soma ao que o usuário tem, sem mudar valor nem ordem', () => {
    const next = JSON.parse(on(pretty(USER))) as Any
    expect(Object.keys(next)).toEqual(Object.keys(USER))
    expect(Object.keys(next.hooks)).toEqual([...Object.keys(USER.hooks), 'SubagentStart'])
    for (const [event, groups] of Object.entries(USER.hooks)) {
      expect(next.hooks[event].slice(0, groups.length)).toEqual(groups)
    }
    expect({ ...next, hooks: null }).toEqual({ ...USER, hooks: null })
  })

  it.each([
    ['2 espaços', pretty(USER)],
    ['4 espaços', pretty(USER, 4)],
    ['tab', pretty(USER, '\t')],
    ['sem quebra no fim', pretty(USER).trimEnd()],
    ['numa linha só', JSON.stringify(USER)],
    ['sem hooks', pretty({ model: 'opus' })],
    ['objeto vazio', '{}\n']
  ])('ligar e desligar devolve o texto byte a byte: %s', (_, text) => {
    const active = on(text)
    expect(contextHooksState(active, APP)).toEqual({ on: true, outdated: false })
    expect(off(active)).toBe(text)
  })

  it('sem nada a mudar, devolve o texto como está, mesmo com formatação própria', () => {
    const text = '{ "permissions": { "allow": ["a", "b"] },\n  "hooks": {} }'
    expect(off(text)).toBe(text)
    const active = on(pretty(USER))
    expect(on(active)).toBe(active)
  })

  it('ligar de novo troca o comando de um executável antigo, sem duplicar', () => {
    const old = on(pretty(USER), install('pamis', '/home/u/Downloads/pamis-3.1.AppImage'))
    expect(contextHooksState(old, APP)).toEqual({ on: true, outdated: true })
    expect(on(old)).toBe(on(pretty(USER)))
  })

  it.each([
    ['aspas duplas', '"/home/u/.config/pamis/mcp-bridge.js" hook'],
    ['aspas simples', "'/home/u/.config/pamis/mcp-bridge.js' hook"],
    ['algo depois', '/home/u/.config/pamis/mcp-bridge.js hook 2>/dev/null']
  ])('reconhece o que foi ligado à mão: %s', (_, tail) => {
    const manual = pretty({ hooks: { SessionStart: [{ hooks: [run(`X=1 "/a b/exe" ${tail}`)] }] } })
    expect(on(manual)).toBe(on(null))
    expect(off(manual)).toBe('{}\n')
  })

  it('caminho com aspas e cifrão volta igual do shell', () => {
    const bridge = '/home/u/a "b" $c/mcp-bridge.js'
    const odd = { bridge, command: `ELECTRON_RUN_AS_NODE=1 /exe ${shellQuote(bridge)} hook` }
    expect(contextHooksState(on(null, odd), odd).on).toBe(true)
  })

  it('dev e app instalado não mexem um no outro', () => {
    const app = on(pretty(USER))
    expect(contextHooksState(app, DEV).on).toBe(false)
    const both = on(app, DEV)
    expect(contextHooksState(both, APP)).toEqual({ on: true, outdated: false })
    expect(off(both, DEV)).toBe(app)
    expect(off(both, APP)).toBe(on(pretty(USER), DEV))
  })

  it('no mesmo grupo, tira só o da Pamis', () => {
    const mixed = (hooks: object[]): string =>
      pretty({ hooks: { SessionStart: [{ matcher: 'resume', hooks }] } })
    const mine = run('echo oi')
    expect(off(mixed([run(APP.command), mine]))).toBe(mixed([mine]))
  })

  it('outro subcomando da ponte não é hook da Pamis', () => {
    const text = pretty({ hooks: { Stop: [{ hooks: [run(`/exe ${APP.bridge} finding`)] }] } })
    expect(off(text)).toBe(text)
  })

  it('o que o usuário já tinha vazio fica', () => {
    const text = pretty({ hooks: { Stop: [], PreToolUse: [{ matcher: 'Bash', hooks: [] }] } })
    expect(off(on(text))).toBe(text)
  })

  it('hook de outro tipo, sem command, é preservado', () => {
    const text = pretty({ hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'ok?' }] }] } })
    expect(off(on(text))).toBe(text)
  })

  it('faltando um evento, está desligado', () => {
    const partial = JSON.parse(on(null))
    delete partial.hooks.SubagentStart
    expect(contextHooksState(pretty(partial), APP)).toEqual({ on: false, outdated: false })
    expect(contextHooksState(on(pretty(partial)), APP).on).toBe(true)
  })

  it.each([
    '',
    '{ "model": "opus", }',
    '[]',
    'null',
    '{"hooks":null}',
    '{"hooks":[]}',
    '{"hooks":{"SessionStart":{}}}',
    '{"hooks":{"Stop":[{"matcher":"x"}]}}',
    '{"hooks":{"Stop":[{"hooks":["echo"]}]}}'
  ])('recusa formato inesperado: %s', (text) => {
    expect(() => on(text)).toThrow(InvalidClaudeSettings)
    expect(() => off(text)).toThrow(InvalidClaudeSettings)
  })
})

describe('settings.json no disco', () => {
  let home = ''
  let file = ''
  const mode = (path: string): number => statSync(path).mode & 0o777
  const seed = (text: string, permission = 0o600): void => {
    mkdirSync(join(home, '.claude'))
    writeFileSync(file, text)
    chmodSync(file, permission)
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'pamis-hooks-'))
    file = claudeSettingsFile(home)
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('sem arquivo: desligar não cria nada, ligar cria 0600', () => {
    setContextHooks(file, APP, false)
    expect(existsSync(join(home, '.claude'))).toBe(false)
    setContextHooks(file, APP, true)
    expect(mode(file)).toBe(0o600)
    expect(areContextHooksOn(file, APP)).toBe(true)
  })

  it.each([0o600, 0o664])('mantém a permissão %o e não deixa temporário', (permission) => {
    seed(pretty(USER), permission)
    setContextHooks(file, APP, true)
    expect(mode(file)).toBe(permission)
    setContextHooks(file, APP, false)
    expect(mode(file)).toBe(permission)
    expect(readFileSync(file, 'utf8')).toBe(pretty(USER))
    expect(readdirSync(join(home, '.claude'))).toEqual(['settings.json'])
  })

  it('link simbólico: grava no alvo e o link continua', () => {
    mkdirSync(join(home, '.claude'))
    const target = join(home, 'dotfiles.json')
    writeFileSync(target, pretty(USER))
    symlinkSync('../dotfiles.json', file)
    setContextHooks(file, APP, true)
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe(on(pretty(USER)))
  })

  it('link quebrado: falha sem trocar o link', () => {
    mkdirSync(join(home, '.claude'))
    symlinkSync('../sumiu.json', file)
    expect(() => setContextHooks(file, APP, true)).toThrow(/ENOENT/)
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
  })

  it('arquivo inválido fica intacto e lê como desligado', () => {
    seed('{ "model": "opus", }')
    expect(() => setContextHooks(file, APP, true)).toThrow(InvalidClaudeSettings)
    repairContextHooks(file, APP)
    expect(areContextHooksOn(file, APP)).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('{ "model": "opus", }')
  })

  it('na abertura, conserta o comando antigo só de quem já estava ligado', () => {
    repairContextHooks(file, APP)
    expect(existsSync(file)).toBe(false)

    seed(on(pretty(USER), DEV))
    repairContextHooks(file, APP)
    expect(readFileSync(file, 'utf8')).toBe(on(pretty(USER), DEV))

    writeFileSync(file, on(pretty(USER), install('pamis', '/velho/pamis.AppImage')))
    repairContextHooks(file, APP)
    expect(readFileSync(file, 'utf8')).toBe(on(pretty(USER)))
  })
})
