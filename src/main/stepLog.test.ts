import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openStepLog, readStepLogTail } from './stepLog'

describe('openStepLog', () => {
  it('erro de escrita (disco cheio) não vira exceção não tratada', async () => {
    const log = openStepLog('/dev/full')
    log.write('{"type":"text"}\n')
    await new Promise((resolve) => log.on('close', resolve))
    expect(log.destroyed).toBe(true)
  })

  it('passo retomado (--resume) acrescenta ao log em vez de apagá-lo', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'steplog-')), 'p.jsonl')
    writeFileSync(path, '{"a":1}\n')
    const log = openStepLog(path)
    log.end('{"b":2}\n')
    await new Promise((resolve) => log.on('close', resolve))
    expect(await readStepLogTail(path)).toBe('{"a":1}\n{"b":2}\n')
  })
})

describe('readStepLogTail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'steplog-'))

  it('arquivo pequeno vem inteiro; inexistente vem null', async () => {
    const path = join(dir, 'a.jsonl')
    writeFileSync(path, '{"a":1}\n{"b":2}\n')
    expect(await readStepLogTail(path)).toBe('{"a":1}\n{"b":2}\n')
    expect(await readStepLogTail(join(dir, 'nada.jsonl'))).toBeNull()
  })

  it('arquivo grande traz só o fim, sem a linha cortada', async () => {
    const path = join(dir, 'b.jsonl')
    writeFileSync(path, '{"primeira":"linha longa"}\n{"b":2}\n{"c":3}\n')
    expect(await readStepLogTail(path, 18)).toBe('{"b":2}\n{"c":3}\n')
  })
})
