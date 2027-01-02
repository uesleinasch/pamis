import { describe, expect, it } from 'vitest'
import type { ClaudeStreamEvent } from './claudeStream'
import { createLoopDetector, LOOP_IGNORED, type LoopSignal } from './stepLoop'

let id = 0
const call = (name: string, input: unknown): ClaudeStreamEvent => ({
  type: 'tool_use',
  id: `t${++id}`,
  name,
  input
})
const times = (n: number, make: () => ClaudeStreamEvent): ClaudeStreamEvent[] =>
  Array.from({ length: n }, make)
const signals = (events: ClaudeStreamEvent[]): LoopSignal[] => {
  const detector = createLoopDetector()
  return events.map((e) => detector.push(e)).filter((s) => s !== null)
}

describe('mesma chamada repetida', () => {
  const test = (): ClaudeStreamEvent => call('Bash', { command: 'npm test' })

  it('5 iguais seguidas disparam, com a ferramenta e a entrada', () => {
    expect(signals(times(5, test))).toEqual([
      { kind: 'repeat', count: 5, tool: 'Bash', input: { command: 'npm test' } }
    ])
  })

  it('4 iguais não disparam', () => {
    expect(signals(times(4, test))).toEqual([])
  })

  it('o resultado e o texto entre as chamadas não zeram', () => {
    const events = times(5, test).flatMap((e): ClaudeStreamEvent[] => [
      { type: 'text', text: 'De novo.' },
      e,
      { type: 'tool_result', toolUseId: `t${id}`, isError: false, text: 'ok' }
    ])
    expect(signals(events)).toHaveLength(1)
  })

  it('chamada diferente no meio zera', () => {
    expect(
      signals([...times(4, test), call('Bash', { command: 'ls' }), ...times(4, test)])
    ).toEqual([])
  })

  it('as mesmas chaves em outra ordem contam como iguais, também em objeto aninhado', () => {
    const a = (): ClaudeStreamEvent => call('X', { a: 1, b: { c: [1, 2], d: 2 } })
    const b = (): ClaudeStreamEvent => call('X', { b: { d: 2, c: [1, 2] }, a: 1 })
    expect(signals([a(), b(), a(), b(), a()])).toHaveLength(1)
  })

  it('dispara uma vez só por passo', () => {
    expect(
      signals([...times(12, test), call('Read', { file_path: 'a' }), ...times(6, test)])
    ).toHaveLength(1)
  })

  it('Read do mesmo arquivo com offset diferente não conta', () => {
    let offset = 0
    expect(
      signals(times(8, () => call('Read', { file_path: 'a.ts', offset: (offset += 100) })))
    ).toEqual([])
  })

  it('as ferramentas de espera da Pamis ficam de fora', () => {
    for (const name of LOOP_IGNORED) {
      expect(signals(times(10, () => call(name, { action: 'wait', id: 1 })))).toEqual([])
    }
  })
})

describe('pedidos negados seguidos', () => {
  const result = (text: string, isError = true): ClaudeStreamEvent[] => {
    const sent = call('Bash', { command: `git push ${id}` })
    return [sent, { type: 'tool_result', toolUseId: `t${id}`, isError, text }]
  }
  const many = (n: number, text: string): ClaudeStreamEvent[] =>
    Array.from({ length: n }, () => result(text)).flat()

  it.each([
    "Claude requested permissions to use Bash, but you haven't granted it yet.",
    'Permission to use Bash with command git push has been denied.',
    'Permission for this tool use was denied. The tool use was rejected.',
    'This command requires approval',
    "The user doesn't want to proceed with this tool use. The tool use was rejected",
    'File is in a directory that is denied by your permission settings.',
    'O usuário negou esta ferramenta. Siga sem ela ou diga no resultado o que ficou faltando.',
    'O pedido expirou sem resposta.',
    'O pedido de permissão ficou sem resposta.'
  ])('4 recusas seguidas disparam uma vez: %s', (text) => {
    const found = signals(many(6, text))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kind: 'denials', count: 4, tool: 'Bash' })
  })

  it('o sinal traz a chamada que levou a última recusa', () => {
    const events = many(4, 'This command requires approval')
    const last = events[6]
    expect(last.type === 'tool_use' && last.input).toEqual(signals(events)[0].input)
  })

  it('3 recusas, um sucesso e mais 3 recusas não disparam', () => {
    const denied = many(3, 'This command requires approval')
    expect(
      signals([...denied, ...result('ok', false), ...many(3, 'This command requires approval')])
    ).toEqual([])
  })

  it('erro comum não conta, nem comando que falhou e imprimiu "permission"', () => {
    expect(signals(many(6, 'File does not exist.'))).toEqual([])
    expect(signals(many(6, 'Exit code 1\nsrc/a.ts: permission denied'))).toEqual([])
  })
})
