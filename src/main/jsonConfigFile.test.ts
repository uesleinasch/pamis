import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readJsonConfig, writeJsonAtomic } from './jsonConfigFile'

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pamis-json-'))
  file = join(dir, 'jira-config.json')
})

describe('config JSON', () => {
  it('[APP-25] grava por troca atômica, sem sobrar arquivo temporário', () => {
    writeJsonAtomic(file, { site: 'a' })
    writeJsonAtomic(file, { site: 'b', boardIds: [1] })
    expect(readJsonConfig(file)).toEqual({ site: 'b', boardIds: [1] })
    expect(readdirSync(dir)).toEqual(['jira-config.json'])
  })

  it('arquivo ausente lê como vazio', () => {
    expect(readJsonConfig(file)).toEqual({})
  })

  it('[APP-25] leitura inválida guarda o original antes de ser sobrescrita', () => {
    for (const broken of ['{"site": "a", "boa', '[1,2]', 'null']) {
      writeFileSync(file, broken)
      expect(readJsonConfig(file)).toEqual({})
      const kept = readdirSync(dir).filter((name) => name.startsWith('jira-config.json.corrupt-'))
      expect(kept.map((name) => readFileSync(join(dir, name), 'utf8'))).toContain(broken)
      writeJsonAtomic(file, { site: 'novo' })
      expect(readJsonConfig(file)).toEqual({ site: 'novo' })
    }
  })
})
