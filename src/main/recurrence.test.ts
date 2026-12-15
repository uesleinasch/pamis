import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { nextOccurrenceInput, nextRecurrence } from './recurrence'

const anyDay = new Date(2026, 5, 15, 12)

describe('nextRecurrence', () => {
  let previousTz: string | undefined

  beforeAll(() => {
    previousTz = process.env.TZ
    process.env.TZ = 'America/Sao_Paulo'
  })

  afterAll(() => {
    if (previousTz === undefined) delete process.env.TZ
    else process.env.TZ = previousTz
  })

  it('sem data agendada conta de hoje no fuso local, mesmo às 22 h', () => {
    const now = new Date(2026, 11, 12, 22, 30)
    expect(now.toISOString().slice(0, 10)).toBe('2026-12-13')
    expect(nextRecurrence({ type: 'daily' }, null, now).date).toBe('2026-12-13')
  })

  it('diária, semanal e mensal contam da data agendada mesmo atrasada', () => {
    const late = new Date(2026, 0, 10, 9)
    expect(nextRecurrence({ type: 'daily' }, '2026-01-01', late).date).toBe('2026-01-02')
    expect(nextRecurrence({ type: 'weekly' }, '2026-01-01', late).date).toBe('2026-01-08')
    expect(nextRecurrence({ type: 'monthly' }, '2026-01-01', late).date).toBe('2026-02-01')
  })

  it('atravessa o fim do ano', () => {
    expect(nextRecurrence({ type: 'daily' }, '2026-12-31', anyDay).date).toBe('2027-01-01')
    expect(nextRecurrence({ type: 'monthly' }, '2026-12-15', anyDay).date).toBe('2027-01-15')
  })

  it('mensal no dia 31 para no último dia do mês curto e volta ao 31', () => {
    const feb = nextRecurrence({ type: 'monthly' }, '2026-01-31', anyDay)
    expect(feb).toEqual({ date: '2026-02-28', rule: { type: 'monthly', dayOfMonth: 31 } })
    const mar = nextRecurrence(feb.rule, feb.date, anyDay)
    expect(mar.date).toBe('2026-03-31')
    expect(nextRecurrence(mar.rule, mar.date, anyDay).date).toBe('2026-04-30')
  })

  it('mensal em ano bissexto', () => {
    expect(nextRecurrence({ type: 'monthly' }, '2028-01-31', anyDay).date).toBe('2028-02-29')
    const leap = nextRecurrence({ type: 'monthly' }, '2028-02-29', anyDay)
    expect(leap).toEqual({ date: '2028-03-29', rule: { type: 'monthly', dayOfMonth: 29 } })
    expect(nextRecurrence({ type: 'monthly', dayOfMonth: 29 }, '2027-01-29', anyDay).date).toBe(
      '2027-02-28'
    )
  })

  it('mensal com dayOfMonth vai ao próximo dia do mês depois da data agendada', () => {
    expect(nextRecurrence({ type: 'monthly', dayOfMonth: 15 }, '2026-01-10', anyDay).date).toBe(
      '2026-01-15'
    )
    expect(nextRecurrence({ type: 'monthly', dayOfMonth: 15 }, '2026-01-15', anyDay).date).toBe(
      '2026-02-15'
    )
    expect(nextRecurrence({ type: 'monthly', dayOfMonth: 5 }, '2026-01-20', anyDay).date).toBe(
      '2026-02-05'
    )
  })

  it('semanal com dayOfWeek vai ao próximo dia da semana depois da data agendada', () => {
    expect(nextRecurrence({ type: 'weekly', dayOfWeek: 3 }, '2026-12-07', anyDay).date).toBe(
      '2026-12-09'
    )
    expect(nextRecurrence({ type: 'weekly', dayOfWeek: 1 }, '2026-12-07', anyDay).date).toBe(
      '2026-12-14'
    )
    expect(nextRecurrence({ type: 'weekly', dayOfWeek: 0 }, '2026-12-07', anyDay).date).toBe(
      '2026-12-13'
    )
  })

  it('não erra na troca de horário de verão', () => {
    process.env.TZ = 'America/New_York'
    try {
      expect(nextRecurrence({ type: 'daily' }, '2026-03-07', anyDay).date).toBe('2026-03-08')
      expect(nextRecurrence({ type: 'daily' }, '2026-03-08', anyDay).date).toBe('2026-03-09')
      expect(nextRecurrence({ type: 'weekly' }, '2026-10-29', anyDay).date).toBe('2026-11-05')
      const night = new Date(2026, 2, 8, 23, 30)
      expect(nextRecurrence({ type: 'daily' }, null, night).date).toBe('2026-03-09')
    } finally {
      process.env.TZ = 'America/Sao_Paulo'
    }
  })
})

describe('nextOccurrenceInput', () => {
  const source = {
    id: 7,
    name: 'Pagar o aluguel',
    description: 'Transferência para a imobiliária',
    time_limit_seconds: 1800,
    category: 'prioridade' as const,
    project_id: 3,
    scheduled_date: '2027-01-05',
    scheduled_time: '09:00',
    scheduled_end_time: '09:30',
    due_date: '2027-01-10',
    due_time: '18:00',
    recurrence_rule: '{"type":"monthly"}',
    energy_level: 'baixo' as const,
    gcal_sync: true,
    external_url: 'https://banco.example/boleto',
    workflow_id: 4
  }

  it('leva os campos da origem e anda prazo e agenda pelo mesmo intervalo', () => {
    expect(nextOccurrenceInput(source, anyDay)).toEqual({
      name: 'Pagar o aluguel',
      description: 'Transferência para a imobiliária',
      time_limit_seconds: 1800,
      category: 'prioridade',
      project_id: 3,
      scheduled_date: '2027-02-05',
      scheduled_time: '09:00',
      scheduled_end_time: '09:30',
      due_date: '2027-02-10',
      due_time: '18:00',
      recurrence_rule: '{"type":"monthly","dayOfMonth":5}',
      recurrence_source_id: 7,
      energy_level: 'baixo',
      gcal_sync: true,
      external_url: 'https://banco.example/boleto',
      workflow_id: 4
    })
  })

  it('sem agenda, o prazo anda a partir de hoje', () => {
    const next = nextOccurrenceInput(
      {
        ...source,
        scheduled_date: undefined,
        due_date: '2026-06-15',
        recurrence_rule: '{"type":"daily"}'
      },
      anyDay
    )
    expect(next).toMatchObject({ scheduled_date: '2026-06-16', due_date: '2026-06-16' })
  })

  it('sem prazo não inventa prazo nem hora', () => {
    const next = nextOccurrenceInput({ ...source, due_date: undefined }, anyDay)
    expect(next?.due_date).toBeUndefined()
    expect(next?.due_time).toBeUndefined()
  })

  it('sem regra ou com regra ilegível não cria nada', () => {
    expect(nextOccurrenceInput({ ...source, recurrence_rule: undefined }, anyDay)).toBeNull()
    expect(nextOccurrenceInput({ ...source, recurrence_rule: '{' }, anyDay)).toBeNull()
  })
})
