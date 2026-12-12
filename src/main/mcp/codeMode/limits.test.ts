import { describe, expect, it } from 'vitest'
import {
  LIMITS,
  TRUNCATION_MARK,
  clampTimeout,
  newLogBuffer,
  pushLog,
  truncateResult
} from './limits'

describe('clampTimeout', () => {
  it('usa o padrão sem valor ou com valor inválido', () => {
    expect(clampTimeout()).toBe(LIMITS.defaultTimeoutMs)
    expect(clampTimeout(0)).toBe(LIMITS.defaultTimeoutMs)
    expect(clampTimeout(Number.NaN)).toBe(LIMITS.defaultTimeoutMs)
  })
  it('limita ao máximo', () => {
    expect(clampTimeout(5_000)).toBe(5_000)
    expect(clampTimeout(10_000_000)).toBe(LIMITS.maxTimeoutMs)
  })
})

describe('truncateResult', () => {
  it('não mexe no que cabe', () => {
    expect(truncateResult('{"a":1}')).toEqual({ text: '{"a":1}', truncated: false })
  })
  it('corta e marca o que passa', () => {
    const r = truncateResult('x'.repeat(LIMITS.maxResultChars + 1))
    expect(r.truncated).toBe(true)
    expect(r.text.startsWith('x'.repeat(LIMITS.maxResultChars) + '\n' + TRUNCATION_MARK)).toBe(true)
    expect(r.text).toContain('filtre no script')
  })
})

describe('pushLog', () => {
  it('corta por caracteres, com a marca uma vez', () => {
    const b = newLogBuffer()
    pushLog(b, 'a'.repeat(LIMITS.maxLogChars - 2))
    pushLog(b, 'bbbb')
    pushLog(b, 'c')
    expect(b.lines).toEqual(['a'.repeat(LIMITS.maxLogChars - 2), 'bb', TRUNCATION_MARK])
    expect(b.truncated).toBe(true)
  })
  it('corta por linhas', () => {
    const b = newLogBuffer()
    for (let i = 0; i < LIMITS.maxLogLines + 5; i++) pushLog(b, 'x')
    expect(b.lines).toHaveLength(LIMITS.maxLogLines + 1)
    expect(b.lines.at(-1)).toBe(TRUNCATION_MARK)
  })
})
