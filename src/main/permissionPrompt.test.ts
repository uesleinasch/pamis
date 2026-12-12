import { describe, expect, it } from 'vitest'
import type { FeedItem } from '@shared/types'
import {
  permissionDecision,
  permissionInputText,
  permissionReplyPrompt,
  permissionRule
} from './permissionPrompt'

const item = (patch: Partial<FeedItem>): FeedItem =>
  ({ ask_state: 'respondida', answer: null, expired_reason: null, ...patch }) as FeedItem

describe('permissionRule', () => {
  it.each([
    ['npm test', 'Bash(npm test)'],
    ['python3 tool.py', 'Bash(python3 tool.py)'],
    ['node scripts/x.js --flag', 'Bash(node scripts/x.js --flag)'],
    ['bash build.sh', 'Bash(bash build.sh)'],
    ['sh deploy.sh', 'Bash(sh deploy.sh)'],
    ['npx cowsay oi', 'Bash(npx cowsay oi)'],
    ['rm notas.txt', 'Bash(rm notas.txt)'],
    ['cat x.md', 'Bash(cat x.md)'],
    ['  git status --short ', 'Bash(git status --short)'],
    ['git push && rm -rf x', 'Bash(git push && rm -rf x)'],
    ['echo $(id)', 'Bash(echo $(id))']
  ])('Bash vira a regra do comando exato: %s', (command, rule) => {
    expect(permissionRule('Bash', { command })).toBe(rule)
  })

  it('comando com * grava a regra com o curinga do Claude Code', () => {
    expect(permissionRule('Bash', { command: 'rm *.log' })).toBe('Bash(rm *.log)')
    expect(permissionRule('Bash', { command: 'ls src/*' })).toBe('Bash(ls src/*)')
  })

  it('WebFetch vira o domínio; o resto, o nome da ferramenta', () => {
    expect(permissionRule('WebFetch', { url: 'https://www.electronjs.org/docs/x' })).toBe(
      'WebFetch(domain:www.electronjs.org)'
    )
    expect(permissionRule('WebFetch', { url: 'não é url' })).toBe('WebFetch')
    expect(permissionRule('WebSearch', { query: 'gtd' })).toBe('WebSearch')
    expect(permissionRule('Bash', {})).toBe('Bash')
  })
})

describe('permissionInputText', () => {
  it('mostra o campo legível ou o JSON cortado', () => {
    expect(permissionInputText({ command: 'npm test', description: 'x' })).toBe('npm test')
    expect(permissionInputText({ file_path: '/a/b.ts', content: 'longo' })).toBe('/a/b.ts')
    expect(permissionInputText({ a: 1 })).toBe('{"a":1}')
    expect(permissionInputText({ a: 'x'.repeat(2000) })).toHaveLength(1001)
  })
})

describe('permissionDecision', () => {
  const input = { command: 'npm test' }

  it('permitir e sempre liberam com a entrada original', () => {
    for (const answer of ['permitir', 'sempre']) {
      expect(permissionDecision(item({ answer }), input)).toEqual({
        behavior: 'allow',
        updatedInput: input
      })
    }
  })

  it('negar, expirar ou parar recusam com mensagem', () => {
    expect(permissionDecision(item({ answer: 'negar' }), input).behavior).toBe('deny')
    const expired = permissionDecision(
      item({ ask_state: 'expirada', expired_reason: 'A execução foi cancelada.' }),
      input
    )
    expect(expired).toEqual({
      behavior: 'deny',
      message: 'O pedido expirou sem resposta: A execução foi cancelada.'
    })
    expect(permissionDecision(null, input).behavior).toBe('deny')
  })
})

describe('permissionReplyPrompt', () => {
  it('diz a ferramenta e se foi permitida', () => {
    const base = { permission_tool: 'Bash', permission_input: 'npm test' }
    const allowed = permissionReplyPrompt({ ...base, answer: 'sempre' })
    expect(allowed).toContain('Ferramenta: Bash')
    expect(allowed).toContain('Entrada: npm test')
    expect(allowed).toContain('O usuário permitiu')
    expect(permissionReplyPrompt({ ...base, answer: 'negar' })).toContain('O usuário negou')
  })
})
