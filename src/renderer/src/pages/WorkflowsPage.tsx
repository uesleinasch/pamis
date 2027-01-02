import { useMemo, useState } from 'react'
import {
  App,
  Button,
  Empty,
  Flex,
  Grid,
  Input,
  Segmented,
  Select,
  Spin,
  Tabs,
  Tooltip,
  Typography,
  theme,
  type MenuProps
} from 'antd'
import {
  Bot,
  CalendarClock,
  CirclePause,
  CopyPlus,
  History,
  LayoutGrid,
  Play,
  Plus,
  Search,
  Table2,
  Trash2,
  UsersRound,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Workflow, WorkflowRunInput } from '@shared/types'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { usePackages } from '@renderer/hooks/usePackages'
import { useProjects } from '@renderer/hooks/useProjects'
import { useTeams } from '@renderer/hooks/useTeams'
import { ImportPackageButton, PackageModals } from '@renderer/components/packages/PackageModals'
import { exportMenuItem } from '@renderer/components/packages/exportMenuItem'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { deliveriesNotice } from '@renderer/components/projects/projectDelivery'
import { useClaudeStatus, useWorkflows } from '@renderer/hooks/useWorkflows'
import { CountTag } from '@renderer/components/workflow/CountTag'
import {
  ClaudeStatusAlert,
  ClaudeStatusButton
} from '@renderer/components/workflow/ClaudeCodeStatus'
import { RunWorkflowModal } from '@renderer/components/workflow/RunWorkflowModal'
import { activeRunFor } from '@renderer/components/workflow/sharedWorkflow'
import { RunsTab } from '@renderer/components/workflow/RunsTab'
import { WorkflowCards, WorkflowTable } from '@renderer/components/workflow/WorkflowList'
import {
  claudeState,
  filterWorkflows,
  isActiveRun,
  ranInLastWeek,
  runBlockedReason,
  runStatsByWorkflow,
  scheduleLabel,
  teamFilterFromParam,
  teamFilterQuery,
  type TeamFilter
} from '@renderer/components/workflow/workflowCentral'

type WorkflowsTab = 'workflows' | 'runs'
type WorkflowsView = 'cards' | 'table'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const TABS: { key: WorkflowsTab; label: string; icon: LucideIcon }[] = [
  { key: 'workflows', label: 'Workflows', icon: Waypoints },
  { key: 'runs', label: 'Execuções', icon: History }
]

const isTab = (value: string | null): value is WorkflowsTab => TABS.some((t) => t.key === value)

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function WorkflowsPage(): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const narrow = screens.md === false
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const tab: WorkflowsTab = isTab(tabParam) ? tabParam : 'workflows'
  const setTab = (next: WorkflowsTab): void =>
    setParams(next === 'workflows' ? {} : { tab: next }, { replace: true })

  const { workflows, runs, runsError, reloadRuns } = useWorkflows()
  const { projects } = useProjects()
  const claude = useClaudeStatus()
  const packages = usePackages()
  const [storedView, setView] = usePersistedState<WorkflowsView>('ticktask:workflows-view', 'table')
  const view: WorkflowsView = narrow ? 'cards' : storedView
  const teams = useTeams(true) ?? []
  const [team, setTeam] = useState<TeamFilter>(() => teamFilterFromParam(params.get('team')))
  const [projectId, setProjectId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [runTarget, setRunTarget] = useState<Workflow | null>(null)

  const now = new Date()
  const stats = useMemo(() => runStatsByWorkflow(runs, new Date()), [runs])
  const state = claude.status ? claudeState(claude.status, now) : null
  const blocked = runBlockedReason(state)
  const teamId = typeof team === 'number' ? team : null
  const activeRuns = runs.filter((r) => r.workflow_id === runTarget?.id && isActiveRun(r))

  const all = workflows ?? []
  const inTeam = filterWorkflows(all, { team, projectId: null, search: '' })
  const rows = filterWorkflows(all, { team, projectId, search })
  const teamIds = new Set(inTeam.map((w) => w.id))
  const teamRuns = runs.filter((r) => teamIds.has(r.workflow_id))
  const runs7 = teamRuns.filter((r) => ranInLastWeek(r, now)).length
  const actives = teamRuns.filter(isActiveRun).length
  const usedProjects = projects.filter((p) => all.some((w) => w.project_id === p.id))
  const filtered = projectId !== null || search.trim() !== ''

  const openWorkflow = (id: number): void => void navigate(`/workflows/${id}`)
  const openRun = (id: number): void => void navigate(`/workflows/runs/${id}`)

  const createWorkflow = async (): Promise<void> => {
    try {
      const created = await window.api.createWorkflow({ name: 'Novo workflow' })
      openWorkflow(created.id)
    } catch (error) {
      message.error(`Não consegui criar o workflow: ${errorText(error)}`)
    }
  }

  const startRun = async (input: WorkflowRunInput): Promise<void> => {
    const target = runTarget
    if (!target) return
    const queued = activeRunFor(activeRuns, target, input.team_id ?? null) !== null
    try {
      const created = await window.api.runWorkflow(input)
      setRunTarget(null)
      if (queued) {
        message.info(`Execução #${created.id} na fila: ${target.name} já tem uma em andamento.`)
        setTab('runs')
      } else openRun(created.id)
    } catch (error) {
      message.error(`Não consegui rodar: ${errorText(error)}`)
    }
  }

  const menuFor = (w: Workflow): MenuProps => ({
    items: [
      { key: 'open', icon: <Waypoints {...ICON} />, label: 'Abrir' },
      { key: 'run', icon: <Play {...ICON} />, label: 'Rodar…', disabled: !!blocked },
      { key: 'dup', icon: <CopyPlus {...ICON} />, label: 'Duplicar' },
      ...(w.schedule
        ? [
            {
              key: 'sched',
              icon: w.schedule_enabled ? <CirclePause {...ICON} /> : <CalendarClock {...ICON} />,
              label: w.schedule_enabled ? 'Pausar agenda' : 'Retomar agenda'
            }
          ]
        : []),
      exportMenuItem(() => void packages.startExport({ kind: 'workflow', id: w.id })),
      { type: 'divider' as const },
      { key: 'del', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation()
      if (key === 'open') openWorkflow(w.id)
      if (key === 'run') setRunTarget(w)
      if (key === 'dup')
        window.api
          .duplicateWorkflow(w.id)
          .then((copy) => message.success(`Cópia criada: ${copy.name}`))
          .catch((error) => message.error(`Não consegui duplicar: ${errorText(error)}`))
      if (key === 'sched')
        window.api
          .updateWorkflow(w.id, { schedule_enabled: !w.schedule_enabled })
          .then(() =>
            message.success(
              w.schedule_enabled
                ? 'Agenda pausada. O workflow ainda roda à mão.'
                : `Agenda retomada: ${w.schedule ? scheduleLabel(w.schedule) : ''}`
            )
          )
          .catch((error) => message.error(`Não consegui mudar a agenda: ${errorText(error)}`))
      if (key === 'del') void confirmDelete(w)
    }
  })

  const confirmDelete = async (w: Workflow): Promise<void> => {
    try {
      const open = await window.api.listProjectDeliveries({ workflow_id: w.id, open: true })
      const notice = deliveriesNotice(open.length)
      if (notice) {
        modal.warning({
          title: `Não dá para excluir o workflow ${w.name}`,
          content: `${notice}.`,
          okText: 'Entendi'
        })
        return
      }
    } catch (error) {
      message.error(`Não consegui conferir o workflow: ${errorText(error)}`)
      return
    }
    modal.confirm({
      title: `Excluir o workflow ${w.name}?`,
      content:
        'O histórico de execuções dele também sai. Tasks que usam este workflow ficam sem workflow.',
      okText: 'Excluir',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: async () => {
        try {
          await window.api.deleteWorkflow(w.id)
          message.success('Workflow excluído.')
        } catch (error) {
          message.error(`Não consegui excluir: ${errorText(error)}`)
        }
      }
    })
  }

  const tabItems = TABS.map(({ key, label, icon: Icon }) => ({
    key,
    label: (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <Icon size={16} strokeWidth={1.75} color={token.colorTextSecondary} aria-hidden />
        {label}
        {key === 'runs' && actives > 0 && (
          <Tooltip title={`${actives} em andamento`}>
            <span style={{ display: 'inline-flex' }}>
              <LiveDot label={`${actives} em andamento`} />
            </span>
          </Tooltip>
        )}
        {(key === 'workflows' || !runsError) && (
          <CountTag n={key === 'workflows' ? rows.length : runs7} />
        )}
      </span>
    )
  }))

  const listProps = {
    workflows: rows,
    teams,
    teamId,
    stats,
    runsFailed: !!runsError,
    blocked,
    menuFor,
    onOpen: openWorkflow,
    onOpenRun: openRun,
    onRun: setRunTarget
  }

  const loading = (
    <Flex justify="center" style={{ padding: 48 }}>
      <Spin />
    </Flex>
  )

  let body: React.ReactNode
  const runsAlert = !!runsError && (
    <LoadErrorAlert
      title="Não deu para carregar as execuções"
      error={runsError}
      onRetry={reloadRuns}
      style={{ marginBottom: 12 }}
    />
  )

  if (tab === 'runs' && runsAlert) {
    body = runsAlert
  } else if (tab === 'runs') {
    body = (
      <RegionBoundary region="Execuções">
        <RunsTab
          workflows={inTeam}
          recentRuns={teamRuns}
          scope={team === 'all' ? null : teamIds}
          onOpenRun={openRun}
        />
      </RegionBoundary>
    )
  } else if (!workflows) {
    body = loading
  } else if (rows.length === 0) {
    body = (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        style={{ padding: '32px 0' }}
        description={
          filtered ? (
            projectId === null ? (
              'Nenhum workflow com essa busca.'
            ) : (
              'Nenhum workflow com esses filtros.'
            )
          ) : (
            <span>
              Nenhum workflow ainda.
              <br />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Monte um no canvas ou peça ao Claude Code pelo MCP: “crie um workflow que revisa
                meus PRs”.
              </Typography.Text>
            </span>
          )
        }
      >
        {filtered ? (
          <Button
            onClick={() => {
              setSearch('')
              setProjectId(null)
            }}
          >
            {projectId === null ? 'Limpar busca' : 'Limpar filtros'}
          </Button>
        ) : (
          <Flex gap={8} justify="center" wrap="wrap">
            <ImportPackageButton packages={packages} />
            <Button type="primary" icon={<Plus {...ICON} />} onClick={() => void createWorkflow()}>
              Novo workflow
            </Button>
          </Flex>
        )}
      </Empty>
    )
  } else {
    body = view === 'cards' ? <WorkflowCards {...listProps} /> : <WorkflowTable {...listProps} />
  }

  const content = (
    <>
      {tab === 'workflows' && (
        <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
          <Input
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar workflows"
            aria-label="Buscar workflows"
            prefix={<Search size={16} strokeWidth={1.75} aria-hidden />}
            style={{ flex: '1 1 220px', maxWidth: 340 }}
          />
          <div style={{ flex: 1 }} />
          {!narrow && (
            <Segmented<WorkflowsView>
              value={view}
              onChange={setView}
              aria-label="Visualização"
              options={[
                {
                  value: 'cards',
                  icon: <LayoutGrid {...ICON} />,
                  label: screens.lg ? 'Cards' : undefined,
                  title: 'Cards'
                },
                {
                  value: 'table',
                  icon: <Table2 {...ICON} />,
                  label: screens.lg ? 'Tabela' : undefined,
                  title: 'Tabela'
                }
              ]}
            />
          )}
          <ImportPackageButton packages={packages} compact={!screens.sm} />
          <Button
            type="primary"
            icon={<Plus {...ICON} />}
            aria-label="Novo workflow"
            onClick={() => void createWorkflow()}
          >
            {screens.sm ? 'Novo workflow' : null}
          </Button>
        </Flex>
      )}
      {tab === 'workflows' && runsAlert}
      {body}
    </>
  )

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 8 }}>
          <UsersRound {...ICON} style={{ color: token.colorTextTertiary }} />
          <Select<TeamFilter>
            value={team}
            onChange={setTeam}
            style={{ width: 200 }}
            aria-label="Time"
            options={[
              { value: 'all', label: 'Todos os times' },
              { value: 'global', 'aria-label': 'Global', label: <TeamLabel team={null} /> },
              ...teams.map((t) => ({
                value: t.id,
                'aria-label': t.name,
                label: <TeamLabel team={t} />
              }))
            ]}
          />
          <Tooltip title="Criar e configurar times: organograma, entrada, fila e limites">
            <Button
              icon={<UsersRound {...ICON} />}
              aria-label="Times"
              onClick={() => void navigate('/teams')}
            >
              {screens.sm ? 'Times' : null}
            </Button>
          </Tooltip>
          <Tooltip title="Agentes e skills que os workflows e os cargos usam">
            <Button
              icon={<Bot {...ICON} />}
              aria-label="Agentes e Skills"
              onClick={() => void navigate(`/catalog${teamFilterQuery(team)}`)}
            >
              {screens.md ? 'Agentes e Skills' : null}
            </Button>
          </Tooltip>
          {usedProjects.length > 0 && (
            <Select<number>
              allowClear
              value={projectId ?? undefined}
              onChange={(value?: number) => setProjectId(value ?? null)}
              placeholder="Todos os projetos"
              style={{ width: 200 }}
              aria-label="Projeto"
              options={usedProjects.map((p) => ({ value: p.id, label: p.name }))}
            />
          )}
          <span style={{ flex: 1 }} />
          <ClaudeStatusButton
            status={claude.status}
            checking={claude.checking}
            compact={!screens.lg}
            onRecheck={claude.recheck}
          />
        </Flex>
        <ClaudeStatusAlert
          status={claude.status}
          checking={claude.checking}
          onRecheck={claude.recheck}
          onPickBinary={claude.pickBinary}
        />
        {narrow ? (
          <Select<WorkflowsTab>
            value={tab}
            onChange={setTab}
            style={{ width: '100%', marginBottom: 12 }}
            aria-label="Aba"
            options={tabItems.map((item) => ({ value: item.key, label: item.label }))}
          />
        ) : (
          <Tabs
            activeKey={tab}
            onChange={(key) => setTab(key as WorkflowsTab)}
            items={tabItems.map((item) => ({
              ...item,
              children: item.key === tab ? content : null
            }))}
            tabBarStyle={{ marginBottom: token.margin + token.marginXXS }}
          />
        )}
        {narrow && content}
      </PageContainer>
      <PackageModals packages={packages} />
      <RunWorkflowModal
        workflow={runTarget}
        active={activeRuns}
        teams={teams}
        defaultTeamId={teamId}
        blocked={blocked}
        onClose={() => setRunTarget(null)}
        onRun={startRun}
      />
    </div>
  )
}
