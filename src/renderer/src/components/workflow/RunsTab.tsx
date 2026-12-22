import { useEffect, useMemo, useState } from 'react'
import { Button, Empty, Flex, Grid, Select, Spin, Table, Typography, theme } from 'antd'
import { History } from 'lucide-react'
import type {
  Team,
  Workflow,
  WorkflowRunFilters,
  WorkflowRunStatus,
  WorkflowRunSummary
} from '@shared/types'
import { RUN_RETENTION_DAYS } from '@shared/workflowGraph'
import { useWorkflowRuns } from '@renderer/hooks/useWorkflows'
import { useNow } from '@renderer/hooks/useNow'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { RunStateChip } from './RunStateChip'
import { RUN_ORIGINS, RUN_STATES } from './runStateMeta'
import { elapsedSeconds, formatSeconds } from './runView'
import { formatUsd, runOriginText, runTimeLabel } from './workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const STATUS_OPTIONS: WorkflowRunStatus[] = [
  'rodando',
  'aguardando',
  'pausada',
  'fila',
  'ok',
  'falhou',
  'cancelada'
]
const PAGE_SIZE = 50

interface RunsTabProps {
  workflows: readonly Workflow[]
  recentRuns: readonly WorkflowRunSummary[]
  scope: ReadonlySet<number> | null
  onOpenRun: (id: number) => void
}

export function RunsTab({
  workflows,
  recentRuns,
  scope,
  onOpenRun
}: RunsTabProps): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const [pickedWorkflow, setWorkflowId] = useState<number | null>(null)
  const [status, setStatus] = useState<WorkflowRunStatus | null>(null)
  const [teamId, setTeamId] = useState<number | null>(null)
  const [pickedTask, setTaskId] = useState<number | null>(null)
  const [teams, setTeams] = useState<Team[]>([])

  useEffect(() => {
    window.api
      .getWorkflowEditorContext()
      .then((context) => setTeams(context.teams))
      .catch((error) => console.error('Falha ao carregar os times:', error))
  }, [])

  const taskIds = [...new Set(recentRuns.flatMap((r) => (r.task_id === null ? [] : [r.task_id])))]
  const workflowId = workflows.some((w) => w.id === pickedWorkflow) ? pickedWorkflow : null
  const taskId = pickedTask !== null && taskIds.includes(pickedTask) ? pickedTask : null
  const intakeTotals = new Map<number, number>()
  for (const r of recentRuns)
    if (r.intake_id !== null)
      intakeTotals.set(r.intake_id, (intakeTotals.get(r.intake_id) ?? 0) + 1)
  const filters: WorkflowRunFilters = {
    ...(workflowId !== null && { workflow_id: workflowId }),
    ...(status !== null && { status: [status] }),
    ...(teamId !== null && { team_id: teamId }),
    ...(taskId !== null && { task_id: taskId })
  }
  const found = useWorkflowRuns(filters)
  const runs = useMemo(
    () => (found && scope ? found.filter((r) => scope.has(r.workflow_id)) : found),
    [found, scope]
  )
  const now = useNow(!!runs?.some((r) => r.status === 'rodando'))
  const teamName = (id: number | null): string | null =>
    teams.find((t) => t.id === id)?.name ?? null
  const filtered = workflowId !== null || status !== null || teamId !== null || taskId !== null
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' } as const

  const clear = (): void => {
    setWorkflowId(null)
    setStatus(null)
    setTeamId(null)
    setTaskId(null)
  }

  const link = (run: WorkflowRunSummary, children: React.ReactNode): React.ReactNode => (
    <a
      href={`#/workflows/runs/${run.id}`}
      onClick={(e) => {
        e.preventDefault()
        onOpenRun(run.id)
      }}
      style={{ color: token.colorText }}
    >
      {children}
    </a>
  )

  const columns = [
    {
      title: '#',
      key: 'id',
      width: 72,
      render: (_: unknown, r: WorkflowRunSummary) => <span style={mono}>{link(r, `#${r.id}`)}</span>
    },
    {
      title: 'Workflow',
      key: 'workflow',
      render: (_: unknown, r: WorkflowRunSummary) => (
        <Typography.Text
          ellipsis={{ tooltip: r.workflow_name }}
          style={{ display: 'block', fontWeight: 500, maxWidth: screens.xl ? 300 : 220 }}
        >
          {link(r, r.workflow_name)}
        </Typography.Text>
      )
    },
    {
      title: 'Estado',
      key: 'status',
      width: 140,
      render: (_: unknown, r: WorkflowRunSummary) => (
        <a
          href={`#/workflows/runs/${r.id}`}
          aria-label={`Abrir execução #${r.id}`}
          onClick={(e) => {
            e.preventDefault()
            onOpenRun(r.id)
          }}
          style={{ display: 'inline-flex' }}
        >
          <RunStateChip status={r.status} />
        </a>
      )
    },
    ...(screens.md
      ? [
          {
            title: 'Origem',
            key: 'origin',
            width: 170,
            render: (_: unknown, r: WorkflowRunSummary) => {
              const { icon: Icon } = RUN_ORIGINS[r.origin]
              const text = runOriginText(
                r,
                teamName(r.team_id),
                r.intake_id === null ? 0 : intakeTotals.get(r.intake_id)
              )
              return (
                <Flex align="center" gap={6} style={{ minWidth: 0, maxWidth: 154 }}>
                  <Icon {...ICON} style={{ flex: 'none', color: token.colorTextTertiary }} />
                  <Typography.Text ellipsis={{ tooltip: text }} style={{ minWidth: 0 }}>
                    {text}
                  </Typography.Text>
                </Flex>
              )
            }
          }
        ]
      : []),
    ...(screens.xl
      ? [
          {
            title: 'Início',
            key: 'start',
            width: 120,
            render: (_: unknown, r: WorkflowRunSummary) => (
              <span style={mono}>{runTimeLabel(r, now)}</span>
            )
          },
          {
            title: 'Duração',
            key: 'duration',
            width: 110,
            align: 'right' as const,
            render: (_: unknown, r: WorkflowRunSummary) => (
              <span style={mono}>
                {formatSeconds(elapsedSeconds(r.started_at, r.ended_at, now))}
              </span>
            )
          }
        ]
      : []),
    {
      title: 'Custo',
      key: 'cost',
      width: 96,
      align: 'right' as const,
      render: (_: unknown, r: WorkflowRunSummary) => (
        <span style={mono}>{r.cost_usd ? formatUsd(r.cost_usd) : '—'}</span>
      )
    }
  ]

  return (
    <>
      <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
        <Select<number>
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          value={workflowId ?? undefined}
          onChange={(value?: number) => setWorkflowId(value ?? null)}
          placeholder="Todos os workflows"
          aria-label="Filtrar por workflow"
          style={{ width: 220 }}
          options={workflows.map((w) => ({ value: w.id, label: w.name }))}
        />
        <Select<WorkflowRunStatus>
          allowClear
          value={status ?? undefined}
          onChange={(value?: WorkflowRunStatus) => setStatus(value ?? null)}
          placeholder="Todos os estados"
          aria-label="Filtrar por estado"
          style={{ width: 180 }}
          options={STATUS_OPTIONS.map((key) => {
            const { icon: Icon, label } = RUN_STATES[key]
            return {
              value: key,
              'aria-label': label,
              label: (
                <Flex component="span" align="center" gap={6}>
                  <Icon {...ICON} />
                  {label}
                </Flex>
              )
            }
          })}
        />
        {teams.length > 0 && (
          <Select<number>
            allowClear
            value={teamId ?? undefined}
            onChange={(value?: number) => setTeamId(value ?? null)}
            placeholder="Recebidas por time"
            aria-label="Filtrar por time"
            style={{ width: 180 }}
            options={teams.map((t) => ({
              value: t.id,
              title: t.name,
              'aria-label': t.name,
              label: <TeamLabel team={t} />
            }))}
          />
        )}
        {taskIds.length > 0 && (
          <Select<number>
            allowClear
            showSearch={{ optionFilterProp: 'title' }}
            value={taskId ?? undefined}
            onChange={(value?: number) => setTaskId(value ?? null)}
            placeholder="Todas as tasks"
            aria-label="Filtrar por task"
            style={{ width: 200 }}
            options={taskIds.map((id) => ({
              value: id,
              title: `#${id}`,
              label: <span style={mono}>#{id}</span>
            }))}
          />
        )}
        <div style={{ flex: 1 }} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          <Flex component="span" align="center" gap={6}>
            <History {...ICON} />
            Execuções e transcrições ficam {RUN_RETENTION_DAYS} dias
          </Flex>
        </Typography.Text>
      </Flex>
      {!runs ? (
        <Flex justify="center" style={{ padding: 48 }}>
          <Spin />
        </Flex>
      ) : runs.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          style={{ padding: '32px 0' }}
          description={
            filtered
              ? 'Nenhuma execução com esses filtros.'
              : `Nenhuma execução nos últimos ${RUN_RETENTION_DAYS} dias.`
          }
        >
          {filtered && <Button onClick={clear}>Limpar filtros</Button>}
        </Empty>
      ) : (
        <Table<WorkflowRunSummary>
          rowKey="id"
          size={screens.xxl ? 'middle' : 'small'}
          columns={columns}
          dataSource={runs}
          pagination={
            runs.length > PAGE_SIZE ? { pageSize: PAGE_SIZE, showSizeChanger: false } : false
          }
          scroll={{ x: 'max-content' }}
        />
      )}
    </>
  )
}
