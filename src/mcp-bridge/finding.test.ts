import { describe, expect, it } from 'vitest'
import { findingArguments, findingReply } from './finding'

const OK = ['--task', '12', '--agent', 'ana', '--file', 'src/a.ts']

describe('findingArguments', () => {
  it('vira os argumentos de task_findings, com o texto intacto', () => {
    const text = '$(rm -rf /) "aspas" `x`; fim'
    expect(
      findingArguments([...OK, '--file=b.ts', '--symbol', 'f', '--session', 's1', text])
    ).toEqual({
      action: 'add',
      task_id: 12,
      agent: 'ana',
      text,
      files: ['src/a.ts', 'b.ts'],
      symbols: ['f'],
      snippet: undefined,
      session_id: 's1'
    })
  })

  it.each([
    [[], '--task'],
    [['--task', '0', 'x'], '--task'],
    [['--task', '1e3', 'x'], '--task'],
    [['--task', '12', 'x'], '--agent'],
    [['--task', '12', '--agent', 'ana', 'x'], '--file'],
    [OK, 'frase'],
    [[...OK, 'b.ts', 'frase'], 'frase'],
    [[...OK, '--porta', '1', 'frase'], '--porta']
  ])('%j falha dizendo o que falta', (argv, reason) => {
    expect(() => findingArguments(argv)).toThrow(reason)
  })
})

describe('findingReply', () => {
  const reply = (frame: unknown, status = 200): string =>
    findingReply(status, 'text/event-stream', `event: message\ndata: ${JSON.stringify(frame)}\n\n`)
  const tool = (text: string, isError = false): unknown => ({
    result: { isError, content: [{ type: 'text', text }] }
  })

  it('diz o que foi gravado ou que já existia', () => {
    expect(reply(tool('{"id":5,"task_id":3,"created":true}'))).toBe('Achado #5 gravado na task #3.')
    expect(reply(tool('{"id":5,"created":false,"status":"conferido"}'))).toContain(
      'igual: #5 (conferido)'
    )
  })

  it('toda recusa vira erro com a mensagem', () => {
    expect(() => reply(tool('{"code":"not_found","message":"Task 9 não existe."}', true))).toThrow(
      'Task 9 não existe.'
    )
    expect(() => reply(tool('MCP error -32602: texto longo', true))).toThrow('texto longo')
    expect(() => reply({ error: { message: 'interno' } })).toThrow('interno')
    expect(() => reply({}, 401)).toThrow('token')
    expect(() => findingReply(500, '', '')).toThrow('HTTP 500')
  })
})
