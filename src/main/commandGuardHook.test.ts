import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import hookPath from './commandGuardHook?modulePath'

const runHook = (stdin: string): { status: number | null; stdout: string } =>
  spawnSync(process.execPath, [hookPath], { input: stdin, encoding: 'utf8' })

describe('commandGuardHook (script do hook)', () => {
  it('pede permissão para o comando destrutivo do Bash', () => {
    const { status, stdout } = runHook(
      JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cd x && git push -f' } })
    )
    expect(status).toBe(0)
    expect(JSON.parse(stdout).hookSpecificOutput.permissionDecision).toBe('ask')
  })

  it('não responde nada para comando comum', () => {
    const { status, stdout } = runHook(JSON.stringify({ tool_input: { command: 'git status' } }))
    expect(status).toBe(0)
    expect(stdout).toBe('')
  })

  it('sai com erro em entrada inválida, para o onFailure "block" recusar', () => {
    expect(runHook('não é json').status).not.toBe(0)
  })
})
