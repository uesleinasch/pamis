import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COMMAND_OUTPUT_MAX_CHARS, runCommand, type CommandResult } from './stepCommand'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'pamis-comando-'))
  dirs.push(d)
  return d
}
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const run = (
  command: string,
  signal = new AbortController().signal,
  cwd = tempDir()
): { done: Promise<CommandResult>; pid: () => number } => {
  let pid = 0
  const done = runCommand({
    command,
    cwd,
    env: { ...process.env, NOME: 'pamis' },
    signal,
    onSpawn: (p) => (pid = p)
  })
  return { done, pid: () => pid }
}

describe('runCommand', () => {
  it('roda na pasta pedida, com o ambiente dado, e junta stdout e stderr', async () => {
    const cwd = tempDir()
    const { done, pid } = run('pwd; echo "oi $NOME"; echo erro >&2', undefined, cwd)
    const result = await done

    expect(result).toEqual({ exitCode: 0, output: `${cwd}\noi pamis\nerro\n`, error: null })
    expect(pid()).toBeGreaterThan(0)
  })

  it('código diferente de zero vira erro com o código', async () => {
    const result = await run('echo "1 failed"; exit 3').done
    expect(result).toEqual({
      exitCode: 3,
      output: '1 failed\n',
      error: 'O comando saiu com o código 3.'
    })
  })

  it('guarda só o fim de uma saída grande', async () => {
    const result = await run(
      `node -e "process.stdout.write('a'.repeat(${COMMAND_OUTPUT_MAX_CHARS * 2}) + 'FIM')"`
    ).done
    expect(result.exitCode).toBe(0)
    expect(result.output).toHaveLength(COMMAND_OUTPUT_MAX_CHARS)
    expect(result.output.endsWith('aFIM')).toBe(true)
  })

  it('abortar mata o grupo inteiro, filhos em segundo plano inclusive', async () => {
    const ctrl = new AbortController()
    const cwd = tempDir()
    const { done } = run('sleep 30 & echo $! > filho; wait', ctrl.signal, cwd)
    const file = join(cwd, 'filho')
    await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8').trim()).toBeTruthy()
    const child = Number(readFileSync(file, 'utf8'))
    expect(alive(child)).toBe(true)
    ctrl.abort()
    const result = await done

    expect(result.exitCode).toBeNull()
    expect(result.error).toBe('O comando foi interrompido.')
    await expect.poll(() => alive(child)).toBe(false)
  })

  it('pasta que não existe falha sem lançar', async () => {
    const result = await run('true', undefined, join(tempDir(), 'sumiu')).done
    expect(result.exitCode).toBeNull()
    expect(result.error).toMatch(/^Não consegui rodar o comando: /)
  })
})
