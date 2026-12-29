import { describe, expect, it, vi } from 'vitest'
import { bootNotices, databaseFailureText, runGuarded } from './bootGuard'

describe('runGuarded', () => {
  it('uma etapa que lança não impede as seguintes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const ran: string[] = []
    const failures = runGuarded([
      ['a', () => ran.push('a')],
      [
        'b',
        () => {
          throw new Error('quebrou')
        }
      ],
      ['c', () => ran.push('c')]
    ])
    expect(ran).toEqual(['a', 'c'])
    expect(failures).toEqual([{ step: 'b', error: 'quebrou' }])
  })
})

describe('bootNotices', () => {
  it('sem falhas não publica nada', () => {
    expect(bootNotices([], [])).toEqual([])
  })

  it('falha de etapa e problema de migração viram avisos de erro do sistema', () => {
    const notices = bootNotices([{ step: 'Jira', error: 'x' }], ['ALTER … → disk I/O error'])
    expect(notices).toHaveLength(2)
    expect(notices.every((n) => n.origin === 'sistema' && n.tone === 'erro')).toBe(true)
    expect(notices[0].body).toContain('Jira: x')
    expect(notices[1].body).toContain('disk I/O error')
  })
})

describe('databaseFailureText', () => {
  const failure = (code: string): Error => Object.assign(new Error(code.toLowerCase()), { code })

  it.each([
    ['SQLITE_NOTADB', /corrompido/],
    ['SQLITE_CORRUPT', /corrompido/],
    ['SQLITE_FULL', /disco está cheio/],
    ['SQLITE_BUSY', /travado/],
    ['SQLITE_CANTOPEN', /permissão/],
    ['OUTRO', /Restaure um backup/]
  ])('%s explica o motivo e mostra o arquivo', (code, hint) => {
    const text = databaseFailureText(failure(code), '/dados/ticktask.db')
    expect(text.message).toMatch(/banco de dados/)
    expect(text.detail).toMatch(hint)
    expect(text.detail).toContain('/dados/ticktask.db')
    expect(text.detail).toContain(code.toLowerCase())
  })
})
