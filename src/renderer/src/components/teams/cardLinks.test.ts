import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TeamSummary, Workflow } from '@shared/types'
import { ThemeSettingsContext, type ThemeSettings } from '@renderer/theme/themeSettings'
import { TeamCards } from './TeamList'
import { WorkflowCards } from '@renderer/components/workflow/WorkflowList'

const team: TeamSummary = {
  id: 7,
  name: 'Time Alfa',
  color: null,
  working_dir: null,
  default_model: null,
  permission_mode: null,
  max_delegation_depth: 3,
  max_delegations_per_run: 10,
  run_budget_usd: 5,
  created_at: '2026-12-01 00:00:00',
  updated_at: '2026-12-01 00:00:00',
  member_count: 0,
  leader_role: null,
  leader_agent: null,
  other_leaders: [],
  task_count: 0,
  entry: [],
  running_runs: 0,
  paused_runs: 0,
  running_task_id: null,
  cost_7d: 0
}

const workflow: Workflow = {
  id: 9,
  team_id: null,
  project_id: null,
  name: 'Revisar PR',
  description: '',
  graph: { nodes: [], edges: [] },
  default_model: null,
  session_mode: 'unica',
  working_dir: null,
  permission_mode: null,
  step_timeout_seconds: 600,
  step_budget_usd: null,
  schedule: null,
  schedule_enabled: false,
  last_scheduled_at: null,
  by_task: false,
  allowed_tools: [],
  created_at: '2026-12-01 00:00:00',
  updated_at: '2026-12-01 00:00:00'
}

const noop = (): void => {}

const settings: ThemeSettings = {
  preference: 'light',
  density: 'comfortable',
  mode: 'light',
  setPreference: noop,
  setDensity: noop
}

const render = (el: ReactElement): string =>
  renderToStaticMarkup(createElement(ThemeSettingsContext.Provider, { value: settings }, el))

function linkTo(html: string, href: string): string | undefined {
  return html.match(new RegExp(`<a[^>]*href="${href}"[^>]*>(.*?)</a>`))?.[0]
}

describe('nome dos cartões como link de teclado', () => {
  it('cartão de time', () => {
    const html = render(
      createElement(TeamCards, {
        teams: [team],
        menuFor: () => ({ items: [] }),
        onOpen: noop,
        onOpenTask: noop
      })
    )
    const link = linkTo(html, '#/teams/7')
    expect(link).toContain('ant-typography-link')
    expect(link).toContain('Time Alfa')
  })

  it('cartão de workflow', () => {
    const html = render(
      createElement(WorkflowCards, {
        workflows: [workflow],
        teams: [],
        stats: new Map(),
        runsFailed: false,
        blocked: null,
        menuFor: () => ({ items: [] }),
        onOpen: noop,
        onOpenRun: noop,
        onRun: noop
      })
    )
    const link = linkTo(html, '#/workflows/9')
    expect(link).toContain('ant-typography-link')
    expect(link).toContain('Revisar PR')
  })
})
