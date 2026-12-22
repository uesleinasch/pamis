import { describe, expect, it } from 'vitest'
import {
  findLegacyRegistrations,
  migrateRegistration,
  registrationArgs,
  registrationCommand,
  type ClaudeRunner
} from './mcpRegistration'

const ADD = registrationArgs('/opt/app/exe', '/home/u/.config/ticktask/mcp-bridge.js')

function fakeClaude(
  registered: string[],
  fail: Partial<Record<'add' | 'remove', string>> = {}
): { run: ClaudeRunner; calls: string[][]; registered: Set<string> } {
  const names = new Set(registered)
  const calls: string[][] = []
  const run: ClaudeRunner = async (args) => {
    calls.push(args)
    const [, action, name] = args
    if (action === 'get') return { code: names.has(name) ? 0 : 1, output: '' }
    if (action === 'add') {
      if (fail.add) return { code: 1, output: fail.add }
      names.add(name)
      return { code: 0, output: '' }
    }
    if (fail.remove) return { code: 1, output: fail.remove }
    names.delete(name)
    return { code: 0, output: '' }
  }
  return { run, calls, registered: names }
}

describe('registro do MCP no Claude Code', () => {
  it('o comando exibido e os argumentos executados são o mesmo registro', () => {
    expect(registrationCommand('/opt/app/exe', '/b.js')).toBe(
      `claude ${registrationArgs('/opt/app/exe', '/b.js').slice(0, -2).join(' ')} "/opt/app/exe" "/b.js"`
    )
  })

  it('acha crafytask e ticktask registrados', async () => {
    expect(await findLegacyRegistrations(fakeClaude(['crafytask', 'ticktask']).run)).toEqual([
      'crafytask',
      'ticktask'
    ])
    expect(await findLegacyRegistrations(fakeClaude(['pamis']).run)).toEqual([])
  })

  it('adiciona pamis antes de remover o antigo', async () => {
    const claude = fakeClaude(['crafytask'])
    expect(await migrateRegistration(claude.run, ADD)).toEqual({ ok: true })
    expect([...claude.registered]).toEqual(['pamis'])
    const mutations = claude.calls.filter((c) => c[1] !== 'get').map((c) => c[1])
    expect(mutations).toEqual(['add', 'remove'])
    expect(claude.calls).toContainEqual(['mcp', 'remove', 'crafytask', '--scope', 'user'])
  })

  it('pamis já registrado: só remove o antigo', async () => {
    const claude = fakeClaude(['pamis', 'ticktask'])
    expect(await migrateRegistration(claude.run, ADD)).toEqual({ ok: true })
    expect(claude.calls.some((c) => c[1] === 'add')).toBe(false)
    expect([...claude.registered]).toEqual(['pamis'])
  })

  it('falha ao adicionar mantém o registro antigo', async () => {
    const claude = fakeClaude(['crafytask'], { add: 'erro\nPermission denied' })
    expect(await migrateRegistration(claude.run, ADD)).toEqual({
      ok: false,
      error: 'Falha ao adicionar pamis: Permission denied'
    })
    expect([...claude.registered]).toEqual(['crafytask'])
  })

  it('falha ao remover devolve o erro', async () => {
    const claude = fakeClaude(['crafytask'], { remove: 'not found' })
    expect(await migrateRegistration(claude.run, ADD)).toEqual({
      ok: false,
      error: 'Falha ao remover crafytask: not found'
    })
  })
})
