import {
  Button,
  Card,
  Dropdown,
  Flex,
  Grid,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
  type MenuProps
} from 'antd'
import {
  ArrowDownToLine,
  CalendarClock,
  Ellipsis,
  ListTodo,
  MousePointerClick,
  Play,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import type { TeamSummary, Workflow } from '@shared/types'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { entryOf } from '@renderer/components/teams/teamMeta'
import { RunStateChip } from './RunStateChip'
import { SharedMark } from './SharedMark'
import { sharesOf } from './sharedWorkflow'
import {
  NO_RUNS,
  formatUsd,
  runTimeLabel,
  workflowTriggers,
  type TriggerKind,
  type WorkflowRunStats
} from './workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const TRIGGER_ICONS: Record<TriggerKind, LucideIcon> = {
  entrada: ArrowDownToLine,
  agenda: CalendarClock,
  task: ListTodo,
  manual: MousePointerClick
}

const CARD_GRID: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
  gap: 16
}

export interface WorkflowListProps {
  workflows: Workflow[]
  teams: TeamSummary[]
  teamId: number | null
  stats: Map<number, WorkflowRunStats>
  runsFailed: boolean
  blocked: string | null
  menuFor: (workflow: Workflow) => MenuProps
  onOpen: (id: number) => void
  onOpenRun: (id: number) => void
  onRun: (workflow: Workflow) => void
}

function TriggerCell({
  workflow,
  teams,
  maxWidth
}: {
  workflow: Workflow
  teams: TeamSummary[]
  maxWidth?: number
}): React.JSX.Element {
  const { token } = theme.useToken()
  const triggers = workflowTriggers(workflow, entryOf(teams, workflow.id) !== null)
  const [first] = triggers
  const Icon = TRIGGER_ICONS[first.kind]
  return (
    <Tooltip title={triggers.map((t) => t.text).join(' · ')}>
      <Flex align="center" gap={6} style={{ minWidth: 0, maxWidth }}>
        <Icon {...ICON} style={{ flex: 'none', color: token.colorTextTertiary }} />
        <span
          className="ct-ellipsis"
          style={{ color: first.off ? token.colorTextTertiary : undefined }}
        >
          {first.text}
        </span>
        {triggers.length > 1 && (
          <Typography.Text
            type="secondary"
            style={{ fontSize: 12, flex: 'none', fontFamily: token.fontFamilyCode }}
          >
            +{triggers.length - 1}
          </Typography.Text>
        )}
      </Flex>
    </Tooltip>
  )
}

function LastRunCell({
  stats,
  failed,
  onOpenRun
}: {
  stats: WorkflowRunStats
  failed: boolean
  onOpenRun: (id: number) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const run = stats.last
  if (failed) return <Typography.Text type="secondary">—</Typography.Text>
  if (!run) return <Typography.Text type="secondary">Nunca rodou</Typography.Text>
  return (
    <Flex align="center" gap={8} style={{ minWidth: 0 }}>
      <a
        href={`#/workflows/runs/${run.id}`}
        aria-label={`Abrir execução #${run.id}`}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onOpenRun(run.id)
        }}
        style={{ display: 'inline-flex', flex: 'none' }}
      >
        <RunStateChip status={run.status} />
      </a>
      <Typography.Text type="secondary" ellipsis style={{ fontSize: 12, minWidth: 0 }}>
        <span style={{ fontFamily: token.fontFamilyCode }}>#{run.id}</span> ·{' '}
        {runTimeLabel(run, new Date())}
      </Typography.Text>
    </Flex>
  )
}

function WeekCell({
  stats,
  failed
}: {
  stats: WorkflowRunStats
  failed: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  if (failed) return <span>—</span>
  return (
    <Tooltip
      title={`${stats.runs7} ${stats.runs7 === 1 ? 'execução' : 'execuções'} nos últimos 7 dias`}
    >
      <span style={{ fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' }}>
        {stats.runs7} · {formatUsd(stats.cost7)}
      </span>
    </Tooltip>
  )
}

const QUEUED = 'Já há uma execução em andamento: a nova entra na fila'

const queues = (workflow: Workflow, stats: WorkflowRunStats): boolean =>
  !!stats.active && !sharesOf(workflow).length

function TeamCell({
  workflow,
  teams
}: {
  workflow: Workflow
  teams: TeamSummary[]
}): React.JSX.Element | null {
  const team = teams.find((t) => t.id === workflow.team_id)
  if (workflow.team_id !== null && !team) return null
  return <TeamLabel team={team ?? null} />
}

function EntryTag({
  workflow,
  teams,
  teamId
}: {
  workflow: Workflow
  teams: TeamSummary[]
  teamId: number | null
}): React.JSX.Element | null {
  const ref = entryOf(teams, workflow.id, teamId ?? workflow.team_id)
  if (!ref) return null
  const mode = ref.mode === 'cadeia' ? 'em cadeia' : 'isolado'
  return (
    <Tooltip
      title={`${ref.position}º na entrada do time ${ref.team.name}, ${mode}. Roda quando o time recebe uma tarefa.`}
    >
      <Tag
        variant="filled"
        icon={<ArrowDownToLine {...ICON} />}
        style={{ margin: 0, flex: 'none' }}
      >
        Entrada do time
      </Tag>
    </Tooltip>
  )
}

function NameLink({
  workflow,
  onOpen,
  strong
}: {
  workflow: Workflow
  onOpen: (id: number) => void
  strong?: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <Tooltip title={workflow.name} trigger={['hover', 'focus']}>
      <Typography.Link
        href={`#/workflows/${workflow.id}`}
        ellipsis
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onOpen(workflow.id)
        }}
        style={{ minWidth: 0, color: token.colorText, fontWeight: strong ? 600 : 500 }}
      >
        {workflow.name}
      </Typography.Link>
    </Tooltip>
  )
}

function MoreButton({
  workflow,
  menu
}: {
  workflow: Workflow
  menu: MenuProps
}): React.JSX.Element {
  return (
    <Dropdown menu={menu} trigger={['click']} placement="bottomRight">
      <Button
        size="small"
        type="text"
        aria-label={`Mais ações de ${workflow.name}`}
        icon={<Ellipsis {...ICON} />}
        onClick={(e) => e.stopPropagation()}
      />
    </Dropdown>
  )
}

export function WorkflowTable({
  workflows,
  teams,
  teamId,
  stats,
  runsFailed,
  blocked,
  menuFor,
  onOpen,
  onOpenRun,
  onRun
}: WorkflowListProps): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const statsOf = (w: Workflow): WorkflowRunStats => stats.get(w.id) ?? NO_RUNS

  const columns = [
    {
      title: 'Workflow',
      key: 'name',
      render: (_: unknown, w: Workflow) => (
        <div style={{ minWidth: 0, maxWidth: screens.xl ? 340 : 240 }}>
          <Flex align="center" gap={8} style={{ minWidth: 0 }}>
            <div style={{ flex: '0 1 auto', minWidth: 0, display: 'flex' }}>
              <NameLink workflow={w} onOpen={onOpen} />
            </div>
            <EntryTag workflow={w} teams={teams} teamId={teamId} />
          </Flex>
          <SharedMark workflow={w} teams={teams} />
          {w.description && screens.md && (
            <Typography.Text
              type="secondary"
              ellipsis={{ tooltip: w.description }}
              style={{ fontSize: 12, display: 'block' }}
            >
              {w.description}
            </Typography.Text>
          )}
        </div>
      )
    },
    ...(screens.lg
      ? [
          {
            title: 'Gatilho',
            key: 'trigger',
            width: screens.xl ? 200 : 170,
            render: (_: unknown, w: Workflow) => (
              <TriggerCell workflow={w} teams={teams} maxWidth={screens.xl ? 184 : 154} />
            )
          }
        ]
      : []),
    ...(screens.xl
      ? [
          {
            title: 'Time',
            key: 'team',
            width: 140,
            render: (_: unknown, w: Workflow) => (
              <div style={{ maxWidth: 124, display: 'flex' }}>
                <TeamCell workflow={w} teams={teams} />
              </div>
            )
          }
        ]
      : []),
    {
      title: 'Última execução',
      key: 'last',
      width: 210,
      render: (_: unknown, w: Workflow) => (
        <LastRunCell stats={statsOf(w)} failed={runsFailed} onOpenRun={onOpenRun} />
      )
    },
    ...(screens.xl
      ? [
          {
            title: '7 dias',
            key: 'week',
            width: 120,
            align: 'right' as const,
            render: (_: unknown, w: Workflow) => <WeekCell stats={statsOf(w)} failed={runsFailed} />
          }
        ]
      : []),
    {
      title: <span className="sr-only">Ações</span>,
      key: 'actions',
      width: screens.xl ? 132 : 84,
      render: (_: unknown, w: Workflow) => (
        <Flex gap={4} justify="end">
          <Tooltip title={blocked ?? (queues(w, statsOf(w)) ? QUEUED : 'Rodar')}>
            <Button
              size="small"
              icon={<Play {...ICON} />}
              disabled={!!blocked}
              aria-label={`Rodar ${w.name}`}
              onClick={() => onRun(w)}
            >
              {screens.xl ? 'Rodar' : null}
            </Button>
          </Tooltip>
          <MoreButton workflow={w} menu={menuFor(w)} />
        </Flex>
      )
    }
  ]

  return (
    <Table<Workflow>
      rowKey="id"
      size={screens.xxl ? 'middle' : 'small'}
      columns={columns}
      dataSource={workflows}
      pagination={false}
      scroll={{ x: 'max-content' }}
    />
  )
}

export function WorkflowCards({
  workflows,
  teams,
  teamId,
  stats,
  runsFailed,
  blocked,
  menuFor,
  onOpen,
  onOpenRun,
  onRun
}: WorkflowListProps): React.JSX.Element {
  const { token } = theme.useToken()
  const label = (text: string): React.ReactNode => (
    <Typography.Text type="secondary" style={{ fontSize: 13, width: 92, flex: 'none' }}>
      {text}
    </Typography.Text>
  )
  return (
    <div style={CARD_GRID}>
      {workflows.map((w) => {
        const s = stats.get(w.id) ?? NO_RUNS
        const menu = menuFor(w)
        return (
          <Dropdown key={w.id} menu={menu} trigger={['contextMenu']}>
            <div style={{ height: '100%' }}>
              <Card
                hoverable
                size="small"
                onClick={() => onOpen(w.id)}
                style={{ height: '100%' }}
                styles={{
                  body: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%' }
                }}
              >
                <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                  <span
                    aria-hidden
                    style={{
                      width: 28,
                      height: 28,
                      flex: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: token.borderRadius,
                      color: token.colorPrimary,
                      background: token.colorPrimaryBg
                    }}
                  >
                    <Waypoints {...ICON} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                    <NameLink workflow={w} onOpen={onOpen} strong />
                  </div>
                  <EntryTag workflow={w} teams={teams} teamId={teamId} />
                  <MoreButton workflow={w} menu={menu} />
                </Flex>
                {w.description && (
                  <Typography.Paragraph
                    type="secondary"
                    ellipsis={{ rows: 2, tooltip: w.description }}
                    style={{ fontSize: 13, margin: 0 }}
                  >
                    {w.description}
                  </Typography.Paragraph>
                )}
                <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                  {label('Gatilho')}
                  <TriggerCell workflow={w} teams={teams} />
                </Flex>
                <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                  {label('Time')}
                  <div style={{ minWidth: 0 }}>
                    <TeamCell workflow={w} teams={teams} />
                    <SharedMark workflow={w} teams={teams} />
                  </div>
                </Flex>
                <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                  {label('Última')}
                  <LastRunCell stats={s} failed={runsFailed} onOpenRun={onOpenRun} />
                </Flex>
                <Flex align="center" gap={8} style={{ marginTop: 'auto' }}>
                  <Typography.Text type="secondary" ellipsis style={{ fontSize: 12, minWidth: 0 }}>
                    7 dias: <WeekCell stats={s} failed={runsFailed} />
                  </Typography.Text>
                  <span style={{ flex: 1 }} />
                  <Tooltip title={blocked ?? (queues(w, s) ? QUEUED : null)}>
                    <Button
                      size="small"
                      icon={<Play {...ICON} />}
                      disabled={!!blocked}
                      onClick={(e) => {
                        e.stopPropagation()
                        onRun(w)
                      }}
                    >
                      Rodar
                    </Button>
                  </Tooltip>
                </Flex>
              </Card>
            </div>
          </Dropdown>
        )
      })}
    </div>
  )
}
