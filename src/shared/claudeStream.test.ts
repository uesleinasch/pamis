import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { createClaudeStreamParser, type ClaudeStreamEvent } from './claudeStream'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'claude-stream', `${name}.jsonl`), 'utf8')

const parse = (text: string): ClaudeStreamEvent[] => {
  const parser = createClaudeStreamParser()
  return [...parser.push(text), ...parser.end()]
}

const ofType = <T extends ClaudeStreamEvent['type']>(
  events: ClaudeStreamEvent[],
  type: T
): Extract<ClaudeStreamEvent, { type: T }>[] =>
  events.filter((e): e is Extract<ClaudeStreamEvent, { type: T }> => e.type === type)

describe('createClaudeStreamParser', () => {
  it('sucesso: init com session_id, texto e resultado com custo e validade do login', () => {
    const events = parse(fixture('sucesso'))
    expect(events.map((e) => e.type)).toEqual(['init', 'text', 'result'])
    expect(events[0]).toEqual({
      type: 'init',
      sessionId: 'a56d970f-b6d2-4a21-a023-7280b0045acf',
      model: 'claude-haiku-5-5'
    })
    expect(events[2]).toMatchObject({
      type: 'result',
      ok: true,
      failure: null,
      text: 'OK',
      costUsd: 0.0016834800000000002,
      numTurns: 1,
      terminalReason: 'completed',
      credentialExpiresAt: '2026-12-08T06:37:38.098Z'
    })
  })

  it('descarta linhas que não são JSON', () => {
    expect(parse(fixture('linha-nao-json'))).toEqual(parse(fixture('sucesso')))
  })

  it('uso de ferramenta: tool_use e tool_result em ordem, hooks e eventos desconhecidos ignorados', () => {
    const events = parse(fixture('tool-use'))
    expect(events.map((e) => e.type)).toEqual([
      'init',
      'tool_use',
      'tool_result',
      'tool_use',
      'tool_result',
      'text',
      'result'
    ])
    expect(ofType(events, 'tool_use')[1]).toMatchObject({
      name: 'mcp__crafytask__server_info',
      input: {}
    })
    expect(ofType(events, 'tool_result')[1]).toMatchObject({
      isError: false,
      text: '{"app":"CrafyTask","status":"ok"}'
    })
  })

  it('erro de login: evento próprio e resultado com falha de login, mesmo com subtype success', () => {
    const events = parse(fixture('erro-login'))
    expect(ofType(events, 'text')).toEqual([])
    expect(ofType(events, 'login_error')).toEqual([
      {
        type: 'login_error',
        message: 'Failed to authenticate: OAuth session expired and could not be refreshed'
      }
    ])
    expect(ofType(events, 'result')[0]).toMatchObject({
      ok: false,
      failure: 'login',
      subtype: 'success',
      costUsd: 0
    })
  })

  it('teto de gasto: resultado com falha de orçamento', () => {
    expect(ofType(parse(fixture('erro-orcamento')), 'result')[0]).toMatchObject({
      ok: false,
      failure: 'budget',
      text: null,
      terminalReason: 'budget_exhausted'
    })
  })

  it('limite de turnos: resultado com falha de turnos, sem texto', () => {
    expect(ofType(parse(fixture('erro-max-turns')), 'result')[0]).toMatchObject({
      ok: false,
      failure: 'turns',
      subtype: 'error_max_turns',
      text: null,
      terminalReason: 'max_turns',
      numTurns: 2
    })
  })

  it('saída JSON (--json-schema): o texto do resultado é o JSON validado', () => {
    const result = ofType(parse(fixture('saida-json')), 'result')[0]
    expect(result).toMatchObject({ ok: true, failure: null })
    expect(JSON.parse(result.text!)).toEqual({ resumo: 'O céu é azul.', n: 1 })
  })

  it('fork traz o session_id novo no init e no resultado', () => {
    const events = parse(fixture('fork'))
    const init = ofType(events, 'init')[0]
    expect(ofType(events, 'result')[0].sessionId).toBe(init.sessionId)
    expect(ofType(events, 'result')[0].ok).toBe(true)
  })

  it.each(['resume', 'resume-troca-agente'])('%s termina com sucesso', (name) => {
    const events = parse(fixture(name))
    expect(ofType(events, 'init')).toHaveLength(1)
    expect(ofType(events, 'result')[0]).toMatchObject({ ok: true, failure: null })
  })

  it('junta linhas partidas entre pedaços e lê a última sem quebra de linha', () => {
    const text = fixture('tool-use').trimEnd()
    const parser = createClaudeStreamParser()
    const events: ClaudeStreamEvent[] = []
    for (let i = 0; i < text.length; i += 97) events.push(...parser.push(text.slice(i, i + 97)))
    events.push(...parser.end())
    expect(events).toEqual(parse(fixture('tool-use')))
  })

  it('falha genérica quando is_error sem login nem orçamento', () => {
    const line = JSON.stringify({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true
    })
    expect(parse(line)[0]).toMatchObject({ ok: false, failure: 'error', costUsd: 0 })
  })

  it('linha de sistema da Pamis vira nota; nota desconhecida ou sem texto é ignorada', () => {
    const lines = [
      JSON.stringify({ type: 'pamis', note: 'asked', text: 'Perguntou.' }),
      JSON.stringify({ type: 'pamis', note: 'outra', text: 'x' }),
      JSON.stringify({ type: 'pamis', note: 'denied' })
    ].join('\n')
    expect(parse(`\n${lines}\n`)).toEqual([{ type: 'note', note: 'asked', text: 'Perguntou.' }])
  })
})
