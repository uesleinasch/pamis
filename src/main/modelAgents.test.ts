import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { modelAgentFile, syncModelAgents } from './modelAgents'

let home: string
const agents = (): string => join(home, '.claude', 'agents')
const OPUS = 'claude-opus-5-6'

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'pamis-agents-'))
  mkdirSync(join(home, '.claude'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('cria um agente por modelo, com o id completo', () => {
  syncModelAgents([OPUS, 'claude-opus-5-5'], home)
  expect(readdirSync(agents()).sort()).toEqual(['pamis-opus-5-5.md', 'pamis-opus-5-6.md'])
  expect(readFileSync(join(agents(), 'pamis-opus-5-6.md'), 'utf8')).toMatch(
    /^---\nname: pamis-opus-5-6\n[\s\S]*\nmodel: claude-opus-5-6\n---/
  )
})

it('apaga só o que a Pamis criou e deixou de usar', () => {
  syncModelAgents([OPUS, 'claude-opus-5-5'], home)
  writeFileSync(join(agents(), 'pamis-meu.md'), 'do usuário')
  writeFileSync(join(agents(), 'outro.md'), 'do usuário')
  syncModelAgents([OPUS], home)
  expect(readdirSync(agents()).sort()).toEqual(['outro.md', 'pamis-meu.md', 'pamis-opus-5-6.md'])
})

it('não toca no arquivo do usuário com o mesmo nome', () => {
  mkdirSync(agents())
  const path = join(agents(), 'pamis-opus-5-6.md')
  writeFileSync(path, 'do usuário')
  syncModelAgents([OPUS], home)
  syncModelAgents([], home)
  expect(readFileSync(path, 'utf8')).toBe('do usuário')
})

it('não segue nem apaga link simbólico', () => {
  mkdirSync(agents())
  const target = join(home, 'alvo.md')
  writeFileSync(target, modelAgentFile('claude-opus-5-5'))
  symlinkSync(target, join(agents(), 'pamis-opus-5-6.md'))
  syncModelAgents([OPUS], home)
  syncModelAgents([], home)
  expect(readFileSync(target, 'utf8')).toBe(modelAgentFile('claude-opus-5-5'))
  expect(readdirSync(agents())).toEqual(['pamis-opus-5-6.md'])
})

it('sem Claude Code instalado ou sem modelo em uso, não cria pasta', () => {
  syncModelAgents([], home)
  expect(existsSync(agents())).toBe(false)
  rmSync(join(home, '.claude'), { recursive: true })
  syncModelAgents([OPUS], home)
  expect(existsSync(join(home, '.claude'))).toBe(false)
})
