import { describe, expect, it } from 'vitest'
import {
  allowedToolError,
  keepOrigins,
  normalizeAllowedTools,
  toolRules,
  withTool
} from './allowedTools'

const origin = { run_id: 57, feed_item_id: 18, at: '2026-12-10 14:10:00' }

describe('normalizeAllowedTools', () => {
  it('lê o string[] antigo como regras sem origem', () => {
    expect(normalizeAllowedTools(['WebSearch', 'Bash(npm test:*)'])).toEqual([
      { rule: 'WebSearch' },
      { rule: 'Bash(npm test:*)' }
    ])
  })

  it('guarda a origem válida e descarta a inválida', () => {
    expect(
      normalizeAllowedTools([
        { rule: 'Bash(npm test:*)', origin },
        { rule: 'WebFetch', origin: { run_id: '57' } }
      ])
    ).toEqual([{ rule: 'Bash(npm test:*)', origin }, { rule: 'WebFetch' }])
  })

  it('não repete regra e ignora lixo', () => {
    expect(
      normalizeAllowedTools(['Read', { rule: ' Read ' }, null, 42, { rule: '' }, '  ', {}])
    ).toEqual([{ rule: 'Read' }])
    expect(normalizeAllowedTools(null)).toEqual([])
    expect(normalizeAllowedTools({ rule: 'Read' })).toEqual([])
  })
})

describe('allowedToolError', () => {
  const tools = [{ rule: 'WebSearch' }]
  it('recusa "-" e regra repetida', () => {
    expect(allowedToolError(tools, ' -p')).toMatch(/"-"/)
    expect(allowedToolError(tools, 'WebSearch ')).toMatch(/já está/)
    expect(allowedToolError(tools, 'Read')).toBeNull()
  })
})

describe('withTool', () => {
  it('acrescenta a regra com origem e ignora a repetida', () => {
    expect(withTool([{ rule: 'WebSearch' }], 'Bash(npm test:*)', origin)).toEqual([
      { rule: 'WebSearch' },
      { rule: 'Bash(npm test:*)', origin }
    ])
    expect(withTool([{ rule: 'WebSearch' }], 'Read')).toEqual([
      { rule: 'WebSearch' },
      { rule: 'Read' }
    ])
    expect(withTool([{ rule: 'WebSearch', origin }], 'WebSearch')).toBeNull()
  })

  it('toolRules devolve só as regras', () => {
    expect(toolRules([{ rule: 'Read' }, { rule: 'Grep', origin }])).toEqual(['Read', 'Grep'])
  })
})

describe('keepOrigins', () => {
  const other = { run_id: 60, feed_item_id: 21, at: '2026-12-11 09:00:00' }
  it('regra sem origem mantém a gravada, a enviada vence e a removida sai', () => {
    const prev = [
      { rule: 'Bash(npm test:*)', origin },
      { rule: 'WebSearch', origin },
      { rule: 'Read' }
    ]
    expect(
      keepOrigins(prev, [
        { rule: 'Bash(npm test:*)' },
        { rule: 'WebSearch', origin: other },
        { rule: 'Grep' }
      ])
    ).toEqual([
      { rule: 'Bash(npm test:*)', origin },
      { rule: 'WebSearch', origin: other },
      { rule: 'Grep' }
    ])
  })
})
