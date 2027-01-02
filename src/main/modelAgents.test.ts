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
const use = (...models: string[]): { model: string }[] => models.map((model) => ({ model }))

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'pamis-agents-'))
  mkdirSync(join(home, '.claude'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('cria um agente por modelo, com o id completo', () => {
  syncModelAgents(use(OPUS, 'claude-opus-5-5'), home)
  expect(readdirSync(agents()).sort()).toEqual(['pamis-opus-5-5.md', 'pamis-opus-5-6.md'])
  expect(readFileSync(join(agents(), 'pamis-opus-5-6.md'), 'utf8')).toMatch(
    /^---\nname: pamis-opus-5-6\n[\s\S]*\nmodel: claude-opus-5-6\n---/
  )
})

it('o modelo de planejamento também tem agente, e não é apagado na limpeza', () => {
  const mode = { plan_model: 'claude-fable-5-2', model: OPUS }
  syncModelAgents([mode], home)
  syncModelAgents([mode], home)
  expect(readdirSync(agents()).sort()).toEqual(['pamis-fable-5-2.md', 'pamis-opus-5-6.md'])
})

it('apaga só o que a Pamis criou e deixou de usar', () => {
  syncModelAgents(use(OPUS, 'claude-opus-5-5'), home)
  writeFileSync(join(agents(), 'pamis-meu.md'), 'do usuário')
  writeFileSync(join(agents(), 'outro.md'), 'do usuário')
  syncModelAgents(use(OPUS), home)
  expect(readdirSync(agents()).sort()).toEqual(['outro.md', 'pamis-meu.md', 'pamis-opus-5-6.md'])
})

it('não toca no arquivo do usuário com o mesmo nome', () => {
  mkdirSync(agents())
  const path = join(agents(), 'pamis-opus-5-6.md')
  writeFileSync(path, 'do usuário')
  syncModelAgents(use(OPUS), home)
  syncModelAgents([], home)
  expect(readFileSync(path, 'utf8')).toBe('do usuário')
})

it('não segue nem apaga link simbólico', () => {
  mkdirSync(agents())
  const target = join(home, 'alvo.md')
  writeFileSync(target, modelAgentFile('claude-opus-5-5'))
  symlinkSync(target, join(agents(), 'pamis-opus-5-6.md'))
  syncModelAgents(use(OPUS), home)
  syncModelAgents([], home)
  expect(readFileSync(target, 'utf8')).toBe(modelAgentFile('claude-opus-5-5'))
  expect(readdirSync(agents())).toEqual(['pamis-opus-5-6.md'])
})

it('sem Claude Code instalado ou sem modelo em uso, não cria pasta', () => {
  syncModelAgents([], home)
  expect(existsSync(agents())).toBe(false)
  rmSync(join(home, '.claude'), { recursive: true })
  syncModelAgents(use(OPUS), home)
  expect(existsSync(join(home, '.claude'))).toBe(false)
})

it('o Portal ligado em algum lugar cria os dois agentes, e desligado apaga só eles', () => {
  syncModelAgents([{ portal: true }, { model: OPUS }], home)
  expect(readdirSync(agents()).sort()).toEqual([
    'pamis-escritor.md',
    'pamis-leitor.md',
    'pamis-opus-5-6.md'
  ])
  const reader = readFileSync(join(agents(), 'pamis-leitor.md'), 'utf8')
  expect(reader).toContain('model: claude-haiku-5-5\ntools: Read, Grep, Glob\n---')
  syncModelAgents([{ portal: false }, { model: OPUS }], home)
  expect(readdirSync(agents())).toEqual(['pamis-opus-5-6.md'])
})

it('não toca no pamis-leitor.md do usuário', () => {
  mkdirSync(agents())
  const path = join(agents(), 'pamis-leitor.md')
  writeFileSync(path, 'do usuário')
  syncModelAgents([{ portal: true }], home)
  syncModelAgents([], home)
  expect(readdirSync(agents())).toEqual(['pamis-leitor.md'])
  expect(readFileSync(path, 'utf8')).toBe('do usuário')
})
