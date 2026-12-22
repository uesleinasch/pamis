import { describe, expect, it } from 'vitest'
import { BRAND_NOTICE_KEY, hasStoredPrefs } from './brandNotice'

function storage(keys: string[]): Pick<Storage, 'length' | 'key'> {
  return { length: keys.length, key: (i) => keys[i] ?? null }
}

describe('hasStoredPrefs', () => {
  it('instalação nova não tem preferência guardada', () => {
    expect(hasStoredPrefs(storage([]))).toBe(false)
    expect(hasStoredPrefs(storage([BRAND_NOTICE_KEY]))).toBe(false)
  })

  it('qualquer preferência da versão anterior conta como uso', () => {
    expect(hasStoredPrefs(storage(['ticktask:theme']))).toBe(true)
  })
})
