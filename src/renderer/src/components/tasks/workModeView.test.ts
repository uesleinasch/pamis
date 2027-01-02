import { expect, it } from 'vitest'
import { resolveWorkMode, type WorkModePatch } from '@shared/workMode'
import { workModeSummary } from './workModeView'

const summary = (mode: WorkModePatch): string =>
  workModeSummary(resolveWorkMode({ work_mode: JSON.stringify(mode) }))

it('mostra os dois modelos só quando são diferentes', () => {
  const plan_model = 'claude-fable-5-2'
  expect(summary({ plan_model, model: 'claude-opus-5-6' })).toBe(
    'planeja em Fable 5.2 · implementa em Opus 5.6'
  )
  expect(summary({ plan_model })).toBe('planeja em Fable 5.2')
  expect(summary({ plan_model, model: plan_model })).toBe('Fable 5.2')
})

it('resume só o que foge do padrão', () => {
  expect(summary({})).toBe('')
  expect(summary({ max_subagents: 5 })).toBe('')
  expect(summary({ subagents: true, max_subagents: 1 })).toBe('1 subagente')
  expect(
    summary({
      method: 'tdd',
      portal: true,
      subagents: true,
      parallel: true,
      model: 'claude-opus-5-6'
    })
  ).toBe('TDD · Portal · 3 subagentes · paralelo · Opus 5.6')
})
