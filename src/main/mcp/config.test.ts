import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BULK_THRESHOLD,
  DEFAULT_PORT,
  DEV_DEFAULT_PORT,
  generateToken,
  normalizeConfig
} from './config'

describe('normalizeConfig', () => {
  it('devolve os defaults quando o arquivo não existe', () => {
    const config = normalizeConfig(undefined, () => 'tok')
    expect(config).toEqual({
      enabled: false,
      port: DEFAULT_PORT,
      token: 'tok',
      bulkThreshold: DEFAULT_BULK_THRESHOLD,
      codeMode: false,
      codeModePermission: 'perguntar'
    })
  })

  it('preserva valores válidos já gravados', () => {
    const config = normalizeConfig(
      {
        enabled: true,
        port: 40000,
        token: 'abc',
        bulkThreshold: 10,
        codeMode: true,
        codeModePermission: 'automatico'
      },
      () => 'tok'
    )
    expect(config).toEqual({
      enabled: true,
      port: 40000,
      token: 'abc',
      bulkThreshold: 10,
      codeMode: true,
      codeModePermission: 'automatico'
    })
  })

  it('gera token quando o gravado está vazio', () => {
    expect(normalizeConfig({ token: '' }, () => 'novo').token).toBe('novo')
  })

  it('descarta porta fora da faixa utilizável', () => {
    expect(normalizeConfig({ port: 80 }, () => 'tok').port).toBe(DEFAULT_PORT)
    expect(normalizeConfig({ port: 70000 }, () => 'tok').port).toBe(DEFAULT_PORT)
  })

  it('usa a porta padrão do dev quando ela é a pedida', () => {
    expect(DEV_DEFAULT_PORT).not.toBe(DEFAULT_PORT)
    expect(normalizeConfig(undefined, () => 'tok', DEV_DEFAULT_PORT).port).toBe(DEV_DEFAULT_PORT)
    expect(normalizeConfig({ port: 40000 }, () => 'tok', DEV_DEFAULT_PORT).port).toBe(40000)
  })

  it('liga o modo código só com true', () => {
    expect(normalizeConfig({}, () => 'tok').codeMode).toBe(false)
    expect(normalizeConfig({ codeMode: 'true' }, () => 'tok').codeMode).toBe(false)
    expect(normalizeConfig({ codeMode: true }, () => 'tok').codeMode).toBe(true)
  })

  it('a permissão do modo código só é automatico quando gravada assim', () => {
    const permission = (raw: unknown): string =>
      normalizeConfig(raw, () => 'tok').codeModePermission
    expect(permission({})).toBe('perguntar')
    expect(permission({ codeModePermission: 'AUTOMATICO' })).toBe('perguntar')
    expect(permission({ codeModePermission: true })).toBe('perguntar')
    expect(permission({ codeModePermission: 'automatico' })).toBe('automatico')
  })

  it('exige bulkThreshold inteiro maior que zero', () => {
    expect(normalizeConfig({ bulkThreshold: 0 }, () => 'tok').bulkThreshold).toBe(
      DEFAULT_BULK_THRESHOLD
    )
    expect(normalizeConfig({ bulkThreshold: 2.5 }, () => 'tok').bulkThreshold).toBe(
      DEFAULT_BULK_THRESHOLD
    )
  })
})

describe('generateToken', () => {
  it('produz hex de 64 caracteres', () => {
    expect(generateToken()).toMatch(/^[0-9a-f]{64}$/)
  })

  it('não repete entre chamadas', () => {
    expect(generateToken()).not.toBe(generateToken())
  })
})
