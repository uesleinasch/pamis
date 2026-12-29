import { describe, expect, it } from 'vitest'
import { hasSecret, type MemoryFactInput } from '@shared/memory'
import { FACT_LIMITS, cleanFact } from './memoryRules'

const input = (patch: Partial<MemoryFactInput> = {}): MemoryFactInput => ({
  text: 'Release só sai quando o usuário pedir',
  source: 'usuario',
  project_id: 1,
  ...patch
})

describe('hasSecret', () => {
  it.each([
    'use ghp_abcdef1234567890',
    'chave sk-ant-api03-abcdefghij',
    'AKIAIOSFODNN7EXAMPLE',
    'Authorization: Bearer abc123def456ghi',
    'postgres://app:s3nha@localhost/db',
    'senha: abacate123',
    'API_KEY="a1b2c3d4"',
    '-----BEGIN RSA PRIVATE KEY-----'
  ])('recusa %s', (text) => expect(hasSecret(text)).toBe(true))

  it.each([
    'O token de passo recebe 403 na rota /mcp/code',
    'A senha: nunca gravar em arquivo',
    'O token vence em 10 minutos',
    'Veja https://exemplo.com:8080/pagina@v2',
    'O módulo sk-utils ficou de fora',
    null
  ])('aceita %s', (text) => expect(hasSecret(text)).toBe(false))
})

describe('cleanFact', () => {
  it('arruma espaços, sinônimos repetidos e a pasta', () => {
    const fact = cleanFact(
      input({
        text: '  Release  só\nquando pedir ',
        words: [' Tag ', 'tag', ''],
        folder: './src/main/'
      })
    )
    expect(fact).toMatchObject({
      text: 'Release só quando pedir',
      words: ['tag'],
      folder: 'src/main',
      kind: 'regra',
      pinned: false
    })
    expect(cleanFact(input({ folder: './' })).folder).toBe('')
  })

  it.each<[string, Partial<MemoryFactInput>, RegExp]>([
    ['sem letra', { text: ' ... ' }, /frase/],
    ['texto longo', { text: 'a'.repeat(FACT_LIMITS.text + 1) }, /passa de/],
    ['sinônimos demais', { words: Array.from({ length: 13 }, (_, i) => `p${i}`) }, /sinônimos/],
    ['senha no sinônimo', { words: ['ghp_abcdef1234567890'] }, /senha/],
    ['senha no motivo do arquivo', { files: [{ path: 'a.ts', why: 'senha=abc12345' }] }, /senha/],
    ['pasta fora do projeto', { folder: '../outro' }, /fora/],
    ['pasta absoluta', { folder: '/etc' }, /relativo/],
    ['pasta num fato de todos', { project_id: null, folder: 'src' }, /só valem/],
    ['arquivo num fato de todos', { project_id: null, files: [{ path: 'a.ts' }] }, /só valem/]
  ])('recusa %s', (_, patch, message) => {
    expect(() => cleanFact(input(patch))).toThrow(message)
  })
})
