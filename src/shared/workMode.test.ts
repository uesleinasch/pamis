import { describe, expect, it } from 'vitest'
import {
  KNOWN_MODELS,
  exactModelId,
  mergeWorkMode,
  modelLabel,
  parseWorkMode,
  resolveWorkMode,
  serializeWorkMode,
  settleModel
} from './workMode'

describe('resolveWorkMode', () => {
  it('sem nada gravado usa o padrão', () => {
    const mode = resolveWorkMode({})
    expect(mode.subagents).toEqual({ value: false, source: 'default' })
    expect(mode.model).toEqual({ value: null, source: 'default' })
  })

  it('cada opção herda sozinha: própria, da tarefa pai, do projeto', () => {
    const mode = resolveWorkMode({
      work_mode: '{"model":"claude-opus-5-5"}',
      parent_work_mode: '{"model":"claude-opus-5-6","method":"tdd"}',
      project_work_mode: '{"method":"sdd","subagents":true,"max_subagents":5}'
    })
    expect(mode.model).toEqual({ value: 'claude-opus-5-5', source: 'own' })
    expect(mode.method).toEqual({ value: 'tdd', source: 'parent' })
    expect(mode.max_subagents).toEqual({ value: 5, source: 'project' })
    expect(mode.parallel).toEqual({ value: false, source: 'default' })
  })

  it('o modelo de planejamento herda sozinho, e o modo antigo sem ele lê igual', () => {
    const mode = resolveWorkMode({
      work_mode: '{"model":"claude-opus-5-5"}',
      parent_work_mode: '{"model":"claude-opus-5-6"}',
      project_work_mode: '{"plan_model":"claude-fable-5-2"}'
    })
    expect(mode.plan_model).toEqual({ value: 'claude-fable-5-2', source: 'project' })
    expect(mode.model).toEqual({ value: 'claude-opus-5-5', source: 'own' })
    const fromParent = resolveWorkMode({
      parent_work_mode: '{"plan_model":"claude-opus-5-6"}',
      project_work_mode: '{"plan_model":"claude-fable-5-2"}'
    })
    expect(fromParent.plan_model).toEqual({ value: 'claude-opus-5-6', source: 'parent' })
    expect(parseWorkMode('{"model":"claude-opus-5-6"}')).toEqual({ model: 'claude-opus-5-6' })
  })

  it('desligado próprio vence o ligado do projeto', () => {
    const mode = resolveWorkMode({
      work_mode: '{"parallel":false,"portal":false}',
      project_work_mode: '{"parallel":true,"portal":true}'
    })
    expect(mode.parallel).toEqual({ value: false, source: 'own' })
    expect(mode.portal).toEqual({ value: false, source: 'own' })
  })

  it('valor gravado inválido volta a herdar', () => {
    const mode = resolveWorkMode({
      work_mode: '{"method":"xp","max_subagents":0,"model":"opus"}',
      project_work_mode: '{"method":"tdd"}'
    })
    expect(mode.method).toEqual({ value: 'tdd', source: 'project' })
    expect(mode.max_subagents.source).toBe('default')
    expect(mode.model.source).toBe('default')
  })
})

describe('parseWorkMode', () => {
  it.each([null, undefined, '', 'x{', 'null', '3'])('%s vira vazio', (raw) => {
    expect(parseWorkMode(raw)).toEqual({})
  })
})

describe('serializeWorkMode', () => {
  it('vazio e nulo limpam a coluna', () => {
    expect(serializeWorkMode(null)).toBeNull()
    expect(serializeWorkMode({})).toBeNull()
    expect(serializeWorkMode({ model: null })).toBeNull()
  })

  it('grava o id completo a partir do nome com a versão', () => {
    expect(serializeWorkMode({ model: 'Opus 5.6', parallel: false })).toBe(
      '{"parallel":false,"model":"claude-opus-5-6"}'
    )
  })

  it('recusa apelido e valor fora do limite', () => {
    expect(() => serializeWorkMode({ model: 'opus' })).toThrow(/sem versão/)
    expect(() => serializeWorkMode({ plan_model: 'fable' })).toThrow(/sem versão/)
    expect(() => serializeWorkMode({ max_subagents: 11 })).toThrow(/max_subagents/)
    expect(() => serializeWorkMode({ max_subagents: 1.5 })).toThrow(/max_subagents/)
  })
})

describe('mergeWorkMode', () => {
  it('muda só o que veio, e null volta a herdar', () => {
    const raw = '{"subagents":true,"method":"tdd"}'
    expect(mergeWorkMode(raw, { model: 'Opus 5.6' })).toEqual({
      subagents: true,
      method: 'tdd',
      model: 'claude-opus-5-6'
    })
    expect(mergeWorkMode(raw, { method: null })).toEqual({ subagents: true })
    expect(mergeWorkMode(raw, null)).toBeNull()
    const planned = mergeWorkMode(raw, { plan_model: 'Fable 5.2' })
    expect(planned).toMatchObject({ plan_model: 'claude-fable-5-2', method: 'tdd' })
    expect(mergeWorkMode(JSON.stringify(planned), { plan_model: null })).toEqual(JSON.parse(raw))
  })
})

describe('modelos', () => {
  it('nome e id vão e voltam em todas as versões conhecidas', () => {
    for (const id of KNOWN_MODELS) expect(exactModelId(modelLabel(id))).toBe(id)
  })

  it.each([
    ['claude-opus-5-5', 'claude-opus-5-5'],
    ['Claude Sonnet 5', 'claude-sonnet-5'],
    ['claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001'],
    ['opus', null],
    ['sonnet[1m]', null],
    ['', null]
  ])('%s → %s', (text, id) => {
    expect(exactModelId(text)).toBe(id)
  })

  it('grava só modelo com versão; apelido passa se já estava gravado', () => {
    expect(settleModel('Opus 5.6')).toBe('claude-opus-5-6')
    expect(settleModel('claude-opus-5-6')).toBe('claude-opus-5-6')
    expect(settleModel(undefined)).toBeUndefined()
    expect(settleModel(null, ['opus'])).toBeNull()
    expect(settleModel(' ')).toBeNull()
    expect(() => settleModel('opus')).toThrow('com a versão')
    expect(() => settleModel('sonnet', ['opus'])).toThrow('com a versão')
    expect(settleModel('opus', [null, 'opus'])).toBe('opus')
  })

  it('mostra a data quando o id tem uma', () => {
    expect(modelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5 (20251001)')
  })
})
