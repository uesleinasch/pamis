import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { tempDir } from './fixtures'
import { type Json } from './harness'
import { inspectedApp } from './inspector'

const app = inspectedApp()
const { api, mcp } = app
const SESSION = 'sessao-contexto'

describe('Contexto automático', () => {
  const file = join(app.home, '.claude', 'settings.json')
  const original = `${JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }, null, 2)}\n`
  const dir = tempDir()
  let task = 0

  const settings = (): Json => JSON.parse(readFileSync(file, 'utf8'))
  const runHook = (event: string, input: Json): Json => {
    const { command } = settings().hooks[event][0].hooks[0]
    const { status, stdout, stderr } = spawnSync('sh', ['-c', command], {
      // Só o PATH: o comando gravado não pode depender do ambiente do app.
      env: { PATH: process.env.PATH },
      input: JSON.stringify({ hook_event_name: event, session_id: SESSION, cwd: dir, ...input }),
      encoding: 'utf8',
      timeout: 15_000
    })
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' })
    return JSON.parse(stdout).hookSpecificOutput
  }

  beforeAll(async () => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, original)
    writeFileSync(join(dir, 'csv.ts'), 'x\n')
    task = (await mcp('create_task', { name: 'Exportar CSV', working_dir: dir })).created
    await mcp('work_session', { action: 'start', task_id: task, session_id: SESSION, timer: false })
    await mcp('task_findings', {
      action: 'add',
      task_id: task,
      agent: 'caio',
      text: 'O separador vem do locale',
      files: ['csv.ts']
    })
  })

  it('o comando gravado pelo app responde de verdade no sh', async () => {
    expect((await api('mcpGetStatus()')).contextHooks).toBe(false)
    expect((await api('mcpSetContextHooks(true)')).contextHooks).toBe(true)
    expect(settings().hooks.PostToolUse[0].matcher).toBe('Read|Edit|Write|NotebookEdit')

    const read = runHook('PostToolUse', {
      tool_name: 'Read',
      tool_input: { file_path: join(dir, 'csv.ts') }
    })
    expect(read.hookEventName).toBe('PostToolUse')
    expect(read.additionalContext).toContain('O separador vem do locale')

    const start = runHook('SessionStart', { source: 'compact' })
    expect(start.hookEventName).toBe('SessionStart')
    expect(start.additionalContext).toContain('Exportar CSV')
  })

  it('reabrir o app conserta o executável que mudou; desligar devolve o arquivo original', async () => {
    const current = readFileSync(file, 'utf8')
    const { command } = settings().hooks.SessionStart[0].hooks[0]
    const bridge = join(app.userData, 'mcp-bridge.js')
    writeFileSync(
      file,
      current.replaceAll(command, `ELECTRON_RUN_AS_NODE=1 /velho/pamis.AppImage ${bridge} hook`)
    )
    await app.restart()
    expect(readFileSync(file, 'utf8')).toBe(current)

    expect((await api('mcpSetContextHooks(false)')).contextHooks).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe(original)
  })
})
