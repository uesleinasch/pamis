import {
  Button,
  Card,
  Dropdown,
  Flex,
  Grid,
  Table,
  Tooltip,
  Typography,
  theme,
  type MenuProps
} from 'antd'
import { Crown, Ellipsis } from 'lucide-react'
import type { TeamSummary } from '@shared/types'
import { MenuRow } from '@renderer/components/shell/MenuRow'
import { Field } from '@renderer/components/shell/SectionHeader'
import { RowMenuContext } from '@renderer/components/shell/rowMenuContext'
import { formatUsd } from '@renderer/components/workflow/workflowCentral'
import { TeamDot, TeamQueueChip } from './TeamLabel'
import { entryChain, teamQueueState, type TeamTab } from './teamMeta'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const CARD_GRID: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
  gap: 16
}

export interface TeamListProps {
  teams: TeamSummary[]
  menuFor: (team: TeamSummary) => MenuProps
  onOpen: (id: number, tab?: TeamTab) => void
  onOpenTask: (id: number) => void
}

function NameLink({
  team,
  onOpen,
  strong
}: {
  team: TeamSummary
  onOpen: (id: number) => void
  strong?: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <Tooltip title={team.name} trigger={['hover', 'focus']}>
      <Typography.Link
        href={`#/teams/${team.id}`}
        ellipsis
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onOpen(team.id)
        }}
        style={{
          minWidth: 0,
          color: token.colorText,
          fontWeight: strong ? 600 : 500,
          fontSize: strong ? 15 : undefined
        }}
      >
        {team.name}
      </Typography.Link>
    </Tooltip>
  )
}

function MoreButton({ team, menu }: { team: TeamSummary; menu: MenuProps }): React.JSX.Element {
  return (
    <Dropdown menu={menu} trigger={['click']} placement="bottomRight">
      <Button
        size="small"
        type="text"
        aria-label={`Mais ações de ${team.name}`}
        icon={<Ellipsis {...ICON} />}
        onClick={(e) => e.stopPropagation()}
      />
    </Dropdown>
  )
}

function LeaderCell({
  team,
  withAgent
}: {
  team: TeamSummary
  withAgent?: boolean
}): React.JSX.Element {
  const { token } = theme.useToken()
  if (!team.leader_role) return <Typography.Text type="secondary">Sem organograma</Typography.Text>
  const agent = withAgent && team.leader_agent ? ` · ${team.leader_agent}` : ''
  const others = team.other_leaders
  return (
    <Flex align="center" gap={6} style={{ minWidth: 0 }}>
      <Typography.Text
        ellipsis={{
          tooltip: `${team.leader_role}${team.leader_agent ? ` · ${team.leader_agent}` : ''}`
        }}
        style={{ display: 'block', minWidth: 0 }}
      >
        <Crown {...ICON} style={{ color: token.colorTextTertiary, verticalAlign: -2 }} />{' '}
        {team.leader_role}
        {agent && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {agent}
          </Typography.Text>
        )}
      </Typography.Text>
      {others.length > 0 && (
        <Tooltip title={`Outros líderes: ${others.join(', ')}`} trigger={['hover', 'focus']}>
          <span
            className="ct-wf-mono"
            role="img"
            tabIndex={0}
            aria-label={`Mais ${others.length} ${others.length === 1 ? 'líder' : 'líderes'}: ${others.join(', ')}`}
            style={{ fontSize: 12, color: token.colorTextTertiary, flex: 'none' }}
          >
            +{others.length}
          </span>
        </Tooltip>
      )}
    </Flex>
  )
}

function EntryChain({ team }: { team: TeamSummary }): React.JSX.Element {
  const names = entryChain(team)
  if (!names.length) return <Typography.Text type="secondary">Nenhum workflow</Typography.Text>
  return (
    <Typography.Text
      ellipsis={{ tooltip: names.map((n, i) => `${i + 1}. ${n}`).join('\n') }}
      style={{ display: 'block', minWidth: 0 }}
    >
      {names.join(' → ')}
    </Typography.Text>
  )
}

function EntryFirst({ team }: { team: TeamSummary }): React.JSX.Element {
  const names = entryChain(team)
  if (!names.length) return <Typography.Text type="secondary">—</Typography.Text>
  return (
    <Tooltip
      title={
        <ol style={{ margin: 0, paddingInlineStart: 18 }}>
          {names.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ol>
      }
    >
      <Flex align="center" gap={6} style={{ minWidth: 0 }}>
        <Typography.Text ellipsis style={{ minWidth: 0 }}>
          {names[0]}
        </Typography.Text>
        {names.length > 1 && (
          <Typography.Text type="secondary" className="ct-wf-mono" style={{ fontSize: 12 }}>
            +{names.length - 1}
          </Typography.Text>
        )}
      </Flex>
    </Tooltip>
  )
}

function QueueCell({
  team,
  onOpenTask
}: {
  team: TeamSummary
  onOpenTask: (id: number) => void
}): React.JSX.Element {
  const waiting = Math.max(0, team.running_runs - (team.running_task_id ? 1 : 0))
  if (!team.running_task_id)
    return (
      <Typography.Text type="secondary">
        {team.running_runs > 0 ? `${team.running_runs} na fila` : 'Vazia'}
      </Typography.Text>
    )
  return (
    <Typography.Text ellipsis style={{ display: 'block', minWidth: 0 }}>
      <a
        className="ct-wf-mono"
        href={`#/task/${team.running_task_id}`}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onOpenTask(team.running_task_id as number)
        }}
      >
        #{team.running_task_id}
      </a>{' '}
      em curso
      {waiting > 0 && <Typography.Text type="secondary"> · {waiting} esperando</Typography.Text>}
    </Typography.Text>
  )
}

export function TeamTable({
  teams,
  menuFor,
  onOpen,
  onOpenTask
}: TeamListProps): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const byId = new Map(teams.map((t) => [String(t.id), t]))
  const columns = [
    {
      title: 'Time',
      key: 'name',
      render: (_: unknown, t: TeamSummary) => (
        <Flex align="center" gap={8} style={{ minWidth: 0, maxWidth: screens.xl ? 260 : 180 }}>
          <TeamDot color={t.color} />
          <NameLink team={t} onOpen={onOpen} />
        </Flex>
      )
    },
    {
      title: 'Fila',
      key: 'queue',
      width: 132,
      render: (_: unknown, t: TeamSummary) => <TeamQueueChip state={teamQueueState(t)} />
    },
    ...(screens.lg
      ? [
          {
            title: 'Líder',
            key: 'leader',
            width: screens.xl ? 200 : 170,
            render: (_: unknown, t: TeamSummary) => (
              <div style={{ maxWidth: screens.xl ? 184 : 154 }}>
                <LeaderCell team={t} />
              </div>
            )
          }
        ]
      : []),
    ...(screens.xl
      ? [
          {
            title: 'Membros',
            key: 'members',
            width: 88,
            align: 'right' as const,
            render: (_: unknown, t: TeamSummary) => (
              <span className="ct-wf-mono">{t.member_count}</span>
            )
          }
        ]
      : []),
    ...(screens.md
      ? [
          {
            title: 'Entrada',
            key: 'entry',
            width: screens.xl ? 220 : 170,
            render: (_: unknown, t: TeamSummary) => (
              <div style={{ maxWidth: screens.xl ? 204 : 154 }}>
                <EntryFirst team={t} />
              </div>
            )
          }
        ]
      : []),
    ...(screens.xl
      ? [
          {
            title: 'Em curso',
            key: 'current',
            width: 150,
            render: (_: unknown, t: TeamSummary) => (
              <div style={{ maxWidth: 134 }}>
                <QueueCell team={t} onOpenTask={onOpenTask} />
              </div>
            )
          }
        ]
      : []),
    ...(screens.xxl
      ? [
          {
            title: '7 dias',
            key: 'cost',
            width: 96,
            align: 'right' as const,
            render: (_: unknown, t: TeamSummary) => (
              <span className="ct-wf-mono">{formatUsd(t.cost_7d)}</span>
            )
          }
        ]
      : []),
    {
      title: <span className="sr-only">Ações</span>,
      key: 'actions',
      width: 48,
      render: (_: unknown, t: TeamSummary) => <MoreButton team={t} menu={menuFor(t)} />
    }
  ]

  return (
    <RowMenuContext.Provider
      value={(key) => {
        const team = byId.get(key)
        return team ? menuFor(team) : null
      }}
    >
      <Table<TeamSummary>
        rowKey="id"
        size={screens.xxl ? 'middle' : 'small'}
        columns={columns}
        dataSource={teams}
        pagination={false}
        scroll={{ x: 'max-content' }}
        components={{ body: { row: MenuRow } }}
      />
    </RowMenuContext.Provider>
  )
}

export function TeamCards({
  teams,
  menuFor,
  onOpen,
  onOpenTask
}: TeamListProps): React.JSX.Element {
  const field = (label: string, value: React.ReactNode): React.ReactNode => (
    <Field label={label}>{value}</Field>
  )
  return (
    <div style={CARD_GRID}>
      {teams.map((t) => {
        const menu = menuFor(t)
        return (
          <Dropdown key={t.id} menu={menu} trigger={['contextMenu']}>
            <div style={{ height: '100%' }}>
              <Card
                hoverable
                size="small"
                onClick={() => onOpen(t.id)}
                style={{ height: '100%' }}
                styles={{
                  body: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%' }
                }}
              >
                <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                  <TeamDot color={t.color} size={10} />
                  <div style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                    <NameLink team={t} onOpen={onOpen} strong />
                  </div>
                  <TeamQueueChip state={teamQueueState(t)} />
                  <MoreButton team={t} menu={menu} />
                </Flex>
                {field('Líder', <LeaderCell team={t} withAgent />)}
                {field('Membros', <span className="ct-wf-mono">{t.member_count}</span>)}
                {field(
                  'Tarefas',
                  t.task_count > 0 ? (
                    <a
                      className="ct-wf-mono"
                      href={`#/teams/${t.id}?tab=tarefas`}
                      aria-label={
                        t.task_count === 1
                          ? 'Ver a 1 tarefa do time'
                          : `Ver as ${t.task_count} tarefas do time`
                      }
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        onOpen(t.id, 'tarefas')
                      }}
                    >
                      {t.task_count}
                    </a>
                  ) : (
                    <Typography.Text type="secondary">Nenhuma</Typography.Text>
                  )
                )}
                {field('Entrada', <EntryChain team={t} />)}
                {field('Fila', <QueueCell team={t} onOpenTask={onOpenTask} />)}
                <Typography.Text type="secondary" style={{ fontSize: 12, marginTop: 'auto' }}>
                  7 dias: <span className="ct-wf-mono">{formatUsd(t.cost_7d)}</span>
                </Typography.Text>
              </Card>
            </div>
          </Dropdown>
        )
      })}
    </div>
  )
}
