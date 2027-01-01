import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import electronPath from 'electron'
import { beforeAll, describe, expect, it } from 'vitest'
import { api, linear, tempDir } from './fixtures'
import { e2eApp, isAlive, until, type HookRun } from './harness'

const ROOT = resolve(__dirname, '..')
const shell = join(tempDir(), 'shell-de-login')
writeFileSync(shell, '#!/bin/sh\nPATH=/pasta/do/shell:$PATH\neval "$2"\n')
chmodSync(shell, 0o755)
const app = e2eApp({ env: { SHELL: shell } })
const configFile = (): string => join(app.userData, 'mcp-config.json')
const serverInfo = { name: 'server_info', arguments: {} }
const initialize = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'claude-code', version: '1.0.0' }
}

describe('Comando hook da ponte', () => {
  const dir = tempDir()
  const session = { hook_event_name: 'SessionStart', session_id: 'sessao-hook', cwd: dir }
  const subagent = { ...session, hook_event_name: 'SubagentStart', agent_id: 'a1' }
  const SILENT = { code: 0, stdout: '', stderr: '' }
  const silent = ({ code, stdout, stderr }: HookRun): Omit<HookRun, 'ms'> => ({
    code,
    stdout,
    stderr
  })

  function textOf(input: Record<string, unknown>): string {
    const { code, stdout, stderr } = app.hook(input)
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
    const { hookSpecificOutput } = JSON.parse(stdout)
    expect(hookSpecificOutput.hookEventName).toBe(input.hook_event_name)
    return hookSpecificOutput.additionalContext
  }

  let first = 0
  let second = 0

  beforeAll(async () => {
    await app.mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Projeto do hook',
      fields: { working_dir: dir }
    })
    const create = async (name: string): Promise<number> =>
      (await app.mcp('create_task', { name, project: 'Projeto do hook' })).created
    first = await create('Exportar CSV')
    second = await create('Importar CSV')
    await app.mcp('write_notes', {
      task_id: first,
      markdown: '## Objetivo\n\nBaixar a lista.\n\n## Decisões\n\nUsar `src/main/csv.ts`.'
    })
  })

  it('startup: só o id da sessão, depois o índice do que está em executando; nada muda na task', async () => {
    const startup = { ...session, source: 'startup' }
    expect(textOf(startup)).toMatch(/^Id desta sessão: sessao-hook\. .*$/)

    await app.mcp('work_session', {
      action: 'start',
      task_id: first,
      session_id: 'sessao-hook',
      timer: false
    })
    const before = await app.mcp('get_task', { id: first })
    const text = textOf(startup)
    expect(text).toContain(`- #${first} Exportar CSV (executando)`)
    expect(text).not.toContain('Importar CSV')
    expect(text).not.toContain('Usar')
    expect(await app.mcp('get_task', { id: first })).toEqual(before)
  })

  it('compact traz a cápsula da task aberta pela sessão, mesmo em outra pasta', async () => {
    const text = textOf({ ...session, source: 'compact', cwd: tempDir() })
    expect(text).toContain(`# Cápsula da task #${first}: Exportar CSV`)
    const ids = { task_id: first, session_id: 'sessao-hook' }
    expect(text).toContain((await app.mcp('task_capsule', ids)).capsule)
    expect(text).toContain('Usar `src/main/csv.ts`.')
    expect(text).toContain('Id desta sessão: sessao-hook.')
  })

  it('SubagentStart traz a versão mínima, sem o que ler antes', () => {
    const text = textOf(subagent)
    expect(text).toMatch(/## Objetivo\nBaixar a lista\.[^]*## Decisões[^]*## Arquivos citados/)
    expect(text).toContain(`task_capsule task_id=${first}, sem session_id`)
    expect(text).not.toMatch(/sessao-hook|read_first|Leia antes de agir/)
    expect(text.length).toBeLessThanOrEqual(2500)
  })

  it('duas candidatas viram lista, sem escolher', async () => {
    await app.mcp('work_session', {
      action: 'start',
      task_id: second,
      session_id: 'sessao-hook',
      timer: false
    })
    for (const input of [{ ...session, source: 'resume' }, subagent]) {
      const text = textOf(input)
      expect(text).toContain(`- #${first} Exportar CSV (executando)`)
      expect(text).toContain(`- #${second} Importar CSV (executando)`)
      expect(text).toContain('task_capsule')
      expect(text).not.toContain('Usar')
    }
  })

  it('cala em pasta desconhecida, evento desconhecido, stdin inválido e MCP desligado', () => {
    const elsewhere = { ...session, source: 'startup', session_id: 'outra', cwd: tempDir() }
    expect(silent(app.hook(elsewhere))).toEqual(SILENT)
    expect(silent(app.hook({ ...session, hook_event_name: 'Stop' }))).toEqual(SILENT)
    expect(silent(app.hook('{'))).toEqual(SILENT)
    expect(silent(app.hook(''))).toEqual(SILENT)

    const original = readFileSync(configFile(), 'utf8')
    try {
      for (const patch of [{ enabled: false }, { token: 'f'.repeat(64) }]) {
        writeFileSync(configFile(), JSON.stringify({ ...JSON.parse(original), ...patch }))
        expect(silent(app.hook(subagent))).toEqual(SILENT)
      }
      writeFileSync(configFile(), '{')
      expect(silent(app.hook(subagent))).toEqual(SILENT)
    } finally {
      writeFileSync(configFile(), original)
    }
  })

  it('passo de workflow leva PAMIS_STEP e o hook dele cala', async () => {
    const wf = api(app.mcp, app.fail)
    const run = await wf.run(await wf.write('Passo sem cápsula', linear('eco')))
    await app.waitRun(run, 'ok')
    const { env } = app.calls().find((call) => call.run === run)!
    expect(env.PAMIS_STEP).toBe('1')
    expect(silent(app.hook(subagent, { PAMIS_STEP: env.PAMIS_STEP }))).toEqual(SILENT)
  })

  it('passo recebe o toolset e o PATH do shell de login na frente do PATH do app', async () => {
    const wf = api(app.mcp, app.fail)
    const run = await wf.run(await wf.write('Passo com PATH', linear('eco')))
    await app.waitRun(run, 'ok')
    const { env, args } = app.calls().find((call) => call.run === run)!
    const plugin = args[args.indexOf('--plugin-dir') + 1]
    expect(env.PATH.split(':').slice(0, 2)).toEqual([join(plugin, 'bin'), '/pasta/do/shell'])
    expect(env.PATH).toContain('/usr/bin')
  })

  it('app travado: cala em tempo limitado', async () => {
    const pid = app.pid()
    try {
      process.kill(pid, 'SIGSTOP')
      const run = app.hook(subagent)
      expect(silent(run)).toEqual(SILENT)
      expect(run.ms).toBeLessThan(5_000)
    } finally {
      process.kill(pid, 'SIGCONT')
    }
    await until('o MCP depois do SIGCONT', () => app.mcp('server_info', {}))
  })

  it('app fechado: cala rápido e não abre a Pamis', async () => {
    await app.stop()
    const opened = join(app.dir, 'aberta-pelo-hook')
    const launcher = join(app.dir, 'NaoAbrir.AppImage')
    writeFileSync(launcher, `#!/bin/sh\ntouch "${opened}"\n`)
    chmodSync(launcher, 0o755)
    try {
      const run = app.hook(subagent, { APPIMAGE: launcher })
      expect(silent(run)).toEqual(SILENT)
      expect(run.ms).toBeLessThan(1_700)
      await sleep(500)
      expect(existsSync(opened)).toBe(false)
    } finally {
      await app.start()
    }
  })
})

describe('Ponte stdio do MCP', () => {
  it('lê a configuração a cada chamada: desligado, token trocado e arquivo ilegível viram erro claro', async () => {
    const original = readFileSync(configFile(), 'utf8')
    const config = JSON.parse(original)
    const bridge = app.bridge()
    const message = async (): Promise<string> =>
      (await bridge.request('tools/call', serverInfo)).error?.message ?? ''
    try {
      await bridge.initialize('claude-code')

      writeFileSync(configFile(), JSON.stringify({ ...config, enabled: false }))
      expect(await message()).toContain('Servidor MCP desligado')

      writeFileSync(configFile(), JSON.stringify({ ...config, token: 'f'.repeat(64) }))
      expect(await message()).toContain('Token do MCP recusado')

      writeFileSync(configFile(), '{')
      expect(await message()).toContain('Configuração do MCP da Pamis não encontrada')

      writeFileSync(configFile(), original)
      const answered = await bridge.request('tools/call', serverInfo)
      expect(answered.result?.isError).toBeFalsy()
    } finally {
      writeFileSync(configFile(), original)
      bridge.close()
    }
  })

  it('fechar o stdin com uma chamada em voo ainda entrega a resposta', async () => {
    const bridge = app.bridge()
    await bridge.initialize('claude-code')
    const pending = bridge.request('tools/call', serverInfo)
    bridge.close()
    expect((await pending).result?.isError).toBeFalsy()
  })

  it('com a Pamis fechada, a ponte abre o app na mesma pasta de dados e repete a chamada', async () => {
    const task = (await app.mcp('create_task', { name: 'Criada antes de fechar' })).created
    await app.stop()

    const pidFile = join(app.dir, 'aberta-pela-ponte.pid')
    const launcher = join(app.dir, 'Pamis.AppImage')
    writeFileSync(
      launcher,
      `#!/bin/sh\necho $$ > "${pidFile}"\nexec "${electronPath}" "${ROOT}" "$@" --no-sandbox\n`
    )
    chmodSync(launcher, 0o755)

    const bridge = app.bridge({ APPIMAGE: launcher })
    let pid = 0
    try {
      const init = await bridge.request('initialize', initialize, 45_000)
      expect(init.result?.serverInfo?.name).toBe('pamis')
      pid = Number(readFileSync(pidFile, 'utf8'))
      expect(isAlive(pid)).toBe(true)

      const read = await bridge.request('tools/call', { name: 'get_task', arguments: { id: task } })
      expect(JSON.parse(read.result.content[0].text).task.name).toBe('Criada antes de fechar')
    } finally {
      bridge.close()
      if (pid) {
        process.kill(pid, 'SIGTERM')
        await until('o app aberto pela ponte fechar', async () => !isAlive(pid), 20_000).catch(() =>
          process.kill(pid, 'SIGKILL')
        )
      }
    }
  }, 90_000)
})
