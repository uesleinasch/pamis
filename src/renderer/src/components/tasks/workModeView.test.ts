import { expect, it } from 'vitest'
import { resolveWorkMode, type WorkModePatch } from '@shared/workMode'
import { workModeSummary } from './workModeView'

const summary = (mode: WorkModePatch): string =>
  workModeSummary(resolveWorkMode({ work_mode: JSON.stringify(mode) }))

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
