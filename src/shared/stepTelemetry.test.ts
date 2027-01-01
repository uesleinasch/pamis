import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { stepTelemetry } from './stepTelemetry'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'claude-stream', `${name}.jsonl`), 'utf8')

const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()

describe('stepTelemetry', () => {
  it('lê tokens, turnos, chamadas de ferramenta e o modelo do init de um passo real', () => {
    expect(stepTelemetry(fixture('tool-use'))).toEqual({
      input_tokens: 6,
      output_tokens: 182,
      cache_read_tokens: 80978,
      cache_creation_tokens: 22211,
      num_turns: 3,
      tool_calls: { ToolSearch: 1, mcp__crafytask__server_info: 1 },
      bash_seconds: 0,
      other_tool_seconds: 0.284,
      actual_model: 'claude-haiku-5-5'
    })
  })

  it('passo relançado com --resume soma as rodadas do mesmo log', () => {
    const t = stepTelemetry(fixture('sucesso') + '\n' + fixture('resume'))
    expect(t).toMatchObject({
      input_tokens: 2 + 2,
      output_tokens: 4 + 143,
      cache_read_tokens: 12328 + 34539,
      cache_creation_tokens: 7790 + 331,
      num_turns: 1 + 1,
      tool_calls: {}
    })
  })

  it('separa o tempo do Bash do das outras ferramentas e ignora as chamadas de subagente', () => {
    const raw = [
      { type: 'system', subtype: 'init', model: 'claude-opus-5-6', written_at: at(0) },
      {
        type: 'assistant',
        timestamp: at(2),
        message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: {} }] }
      },
      {
        type: 'user',
        timestamp: at(12),
        message: { content: [{ type: 'tool_result', tool_use_id: 'a' }] }
      },
      {
        type: 'assistant',
        timestamp: at(13),
        message: { content: [{ type: 'tool_use', id: 'b', name: 'Read', input: {} }] }
      },
      {
        type: 'assistant',
        parent_tool_use_id: 'b',
        timestamp: at(14),
        message: { content: [{ type: 'tool_use', id: 'c', name: 'Bash', input: {} }] }
      },
      {
        type: 'user',
        timestamp: at(17),
        message: { content: [{ type: 'tool_result', tool_use_id: 'b' }] }
      },
      '{"type":"result"',
      { type: 'result', num_turns: 2, usage: { input_tokens: 'x', output_tokens: 7 } }
    ]
      .map((e) => (typeof e === 'string' ? e : JSON.stringify(e)))
      .join('\n')
    expect(stepTelemetry(raw)).toEqual({
      input_tokens: 0,
      output_tokens: 7,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      num_turns: 2,
      tool_calls: { Bash: 1, Read: 1 },
      bash_seconds: 10,
      other_tool_seconds: 4,
      actual_model: 'claude-opus-5-6'
    })
  })

  it('log sem nada aproveitável zera os números', () => {
    expect(stepTelemetry('')).toMatchObject({ input_tokens: 0, num_turns: 0, actual_model: null })
  })
})
