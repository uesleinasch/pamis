import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Dropdown,
  Flex,
  Grid,
  Input,
  Result,
  Space,
  Spin,
  Tabs,
  Tooltip,
  theme
} from 'antd'
import {
  ArrowDownToLine,
  ArrowLeft,
  CircleAlert,
  Ellipsis,
  ListOrdered,
  ListTodo,
  Network,
  Redo2,
  Save,
  Settings2,
  Trash2,
  Undo2,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { Team, UpdateTeamInput } from '@shared/types'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { ExternalChangeAlert, SaveIndicator } from '@renderer/components/workflow/CatalogEditor'
import { useLeaveGuard } from '@renderer/components/workflow/useLeaveGuard'
import { useSaveState } from '@renderer/components/workflow/useSaveState'
import { useRemoteChanges } from '@renderer/components/workflow/useRemoteChanges'
import { notFoundAsNull, sameData } from '@renderer/components/workflow/editorSync'
import { ProblemsButton } from '@renderer/components/workflow/WfOptions'
import { PackageModals } from '@renderer/components/packages/PackageModals'
import { CHANGED_ELSEWHERE, exportMenuItem } from '@renderer/components/packages/exportMenuItem'
import { TeamConfigTab } from '@renderer/components/teams/TeamConfigTab'
import { TeamEntryTab } from '@renderer/components/teams/TeamEntryTab'
import { TeamQueueTab, TeamTasksTab } from '@renderer/components/teams/TeamWorkTabs'
import { TeamOrgTab } from '@renderer/components/teams/TeamOrgTab'
import { useOrgEditor } from '@renderer/components/teams/useOrgEditor'
import { orgGraph } from '@renderer/components/teams/orgChart'
import { TeamDot, TeamQueueChip } from '@renderer/components/teams/TeamLabel'
import { useTeamDelete } from '@renderer/components/teams/useTeamDelete'
import { isTeamTab, teamQueueState, type TeamTab } from '@renderer/components/teams/teamMeta'
import { usePackages } from '@renderer/hooks/usePackages'
import { useTeams } from '@renderer/hooks/useTeams'
import { subscribeLive, useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { inlineEditStyle } from '@renderer/lib/inlineEdit'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const AUTOSAVE_MS = 1500

const TAB_META: Record<TeamTab, { label: string; icon: LucideIcon }> = {
  org: { label: 'Organograma', icon: Network },
  tarefas: { label: 'Tarefas', icon: ListTodo },
  entrada: { label: 'Entrada', icon: ArrowDownToLine },
  fila: { label: 'Fila', icon: ListOrdered },
  config: { label: 'Configuração', icon: Settings2 }
}

const toInput = (t: Team): UpdateTeamInput => ({
  name: t.name,
  color: t.color,
  working_dir: t.working_dir,
  default_model: t.default_model,
  permission_mode: t.permission_mode,
  max_delegation_depth: t.max_delegation_depth,
  max_delegations_per_run: t.max_delegations_per_run,
  run_budget_usd: t.run_budget_usd,
  max_step_turns: t.max_step_turns
})

export function TeamPage(): React.JSX.Element {
  const { id } = useParams()
  const navigate = useNavigate()
  const teamId = Number(id)
  const valid = Number.isInteger(teamId) && teamId > 0
  const teamLoad = useLiveLoad(
    valid ? String(teamId) : null,
    () => notFoundAsNull(window.api.getTeam(teamId)),
    { what: 'o time', on: {} }
  )
  const team = valid ? teamLoad.data : null

  if (team === undefined)
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  if (team === null)
    return (
      <Result
        status="404"
        title="Time não encontrado"
        subTitle="Ele pode ter sido excluído."
        extra={
          <Button type="primary" onClick={() => void navigate('/teams')}>
            Ir para Times
          </Button>
        }
      />
    )
  return <TeamView key={team.id} initial={team} onGone={() => teamLoad.mutate(null)} />
}

function TeamView({ initial, onGone }: { initial: Team; onGone: () => void }): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const wide = screens.xl === true
  const canEdit = screens.md === true
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const tab: TeamTab = isTeamTab(tabParam) ? tabParam : 'org'
  const setTab = (next: TeamTab): void =>
    setParams(next === 'org' ? {} : { tab: next }, { replace: true })

  const summary = useTeams(true)?.find((t) => t.id === initial.id)
  const deleteTeam = useTeamDelete()
  const save = useSaveState()
  const packages = usePackages()
  const [team, setTeam] = useState(initial)
  const latest = useRef(initial)
  const dirty = useRef(false)
  const memberParam = Number(params.get('member'))
  const org = useOrgEditor(
    initial.id,
    {
      ...save,
      markSaved: () => {
        if (!dirty.current) save.markSaved()
      }
    },
    Number.isInteger(memberParam) && memberParam > 0 ? memberParam : null,
    onGone,
    team.max_delegation_depth
  )
  const orgPersist = org.persist
  const sync = useRemoteChanges<Team>({
    initial,
    fetch: () => notFoundAsNull(window.api.getTeam(initial.id)),
    same: (a, b) => sameData(toInput(a), toInput(b)),
    pending: () => dirty.current,
    reload: (remote) => {
      latest.current = remote
      dirty.current = false
      if (!org.dirty()) save.markSaved()
      setTeam(remote)
    },
    gone: () => {
      dirty.current = false
      onGone()
    }
  })
  const { run: serial, saved, blocked: conflictOpen } = sync
  useLeaveGuard(sync.conflict || org.conflict, 'Este time')

  const change = (patch: UpdateTeamInput): void => {
    setTeam((t) => {
      const next = { ...t, ...patch } as Team
      latest.current = next
      return next
    })
    dirty.current = true
    save.markDirty()
  }

  const { track } = save
  const persistTeam = useCallback(
    () =>
      serial(async () => {
        if (!dirty.current) return true
        if (!latest.current.name.trim() || conflictOpen()) return false
        dirty.current = false
        const t = latest.current
        return track(
          window.api.updateTeam(t.id, toInput(t)).then(saved, (error: unknown) => {
            dirty.current = true
            throw error
          })
        )
      }),
    [serial, saved, conflictOpen, track]
  )
  const persist = useCallback(
    async () => (await Promise.all([persistTeam(), orgPersist()])).every(Boolean),
    [persistTeam, orgPersist]
  )

  useEffect(() => {
    if (!dirty.current) return
    const timer = setTimeout(() => void persistTeam(), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [team, persistTeam])

  useEffect(() => {
    const pending = dirty
    const current = latest
    return () => {
      if (pending.current && current.current.name.trim() && !conflictOpen())
        void window.api
          .updateTeam(current.current.id, toInput(current.current))
          .catch((error) => console.error('Falha ao salvar o time ao sair:', error))
    }
  }, [conflictOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void persist()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [persist])

  const [queuedTasks, setQueuedTasks] = useState<number>()
  useEffect(() => {
    const load = (): void =>
      void window.api
        .teamQueueCounts()
        .then((counts) => {
          const c = counts.find((x) => x.team_id === initial.id)
          setQueuedTasks(c ? c.working_tasks + c.waiting_tasks : 0)
        })
        .catch((error) => console.error('Falha ao contar a fila do time:', error))
    load()
    return subscribeLive({ workflows: true, runs: true }, load)
  }, [initial.id])

  const resolveConflict = (keep: boolean): void => {
    sync.resolve(keep)
    org.resolveConflict(keep)
    if (keep) void persist()
  }
  const conflictAlert = (sync.conflict || org.conflict) && (
    <ExternalChangeAlert
      subject="Este time"
      onReload={() => resolveConflict(false)}
      onKeep={() => resolveConflict(true)}
    />
  )

  const queue = summary ? teamQueueState(summary) : 'vazia'
  const modelAlert = !team.default_model && tab !== 'config' && (
    <Alert
      type="warning"
      showIcon
      icon={<CircleAlert size={16} strokeWidth={1.75} aria-hidden />}
      title="Este time está sem modelo"
      description="Nenhuma execução nova começa até você escolher."
      action={
        <Button size="small" onClick={() => setTab('config')}>
          Escolher modelo
        </Button>
      }
    />
  )
  const counts: Partial<Record<TeamTab, number>> = {
    org: org.members?.length ?? summary?.member_count,
    tarefas: summary?.task_count,
    entrada: summary?.entry.length,
    fila: queuedTasks
  }

  const remove = (): void =>
    deleteTeam(team, () => {
      dirty.current = false
      void navigate('/teams')
    })

  const tabs = (Object.keys(TAB_META) as TeamTab[]).map((key) => {
    const { label, icon: Icon } = TAB_META[key]
    const n = counts[key]
    return {
      key,
      label: (
        <Flex component="span" align="center" gap={6}>
          <Icon {...ICON} style={{ color: token.colorTextSecondary }} />
          {label}
          {key === 'fila' && queue === 'andando' && <LiveDot />}
          {n !== undefined && (
            <span
              className="ct-wf-mono"
              style={{
                fontSize: 12,
                color: token.colorTextTertiary,
                background: token.colorBgLayout,
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadiusSM,
                padding: '0 6px'
              }}
            >
              {n}
            </span>
          )}
        </Flex>
      )
    }
  })

  const head = (
    <div className="ct-wf-head" style={{ paddingBottom: 0 }}>
      <Flex align="center" gap={4}>
        <Button
          size="small"
          type="text"
          icon={<ArrowLeft {...ICON} />}
          onClick={() => void navigate('/teams')}
          style={{ marginInline: -7 }}
        >
          Times
        </Button>
      </Flex>
      <Flex align="center" gap={8} wrap="wrap" style={{ minWidth: 0 }}>
        <Flex align="center" gap={8} style={{ flex: '1 1 280px', minWidth: 0 }}>
          <TeamDot color={team.color} size={10} />
          <span className="ct-autow" data-value={team.name || 'Time sem nome'}>
            <Input
              variant="borderless"
              value={team.name}
              placeholder="Time sem nome"
              aria-label="Nome do time"
              title={team.name}
              status={team.name.trim() ? undefined : 'error'}
              onChange={(e) => change({ name: e.target.value })}
              onPressEnter={(e) => e.currentTarget.blur()}
              style={inlineEditStyle({ fontSize: 16, fontWeight: 600 })}
            />
          </span>
          <TeamQueueChip state={queue} />
        </Flex>
        <Flex align="center" gap={8} justify="end">
          <SaveIndicator state={save.state} />
          {tab === 'org' && canEdit && (
            <Space.Compact>
              <Tooltip title="Desfazer (Ctrl+Z)">
                <Button
                  aria-label="Desfazer"
                  icon={<Undo2 {...ICON} />}
                  disabled={!org.canUndo}
                  onClick={org.undo}
                />
              </Tooltip>
              <Tooltip title="Refazer (Ctrl+Shift+Z)">
                <Button
                  aria-label="Refazer"
                  icon={<Redo2 {...ICON} />}
                  disabled={!org.canRedo}
                  onClick={org.redo}
                />
              </Tooltip>
            </Space.Compact>
          )}
          {tab === 'org' && org.members && (
            <ProblemsButton
              issues={org.issues}
              graph={orgGraph(org.members)}
              compact={!wide}
              onPick={org.pick}
              hint="Erros impedem salvar ou delegar. Clique num item para ir ao membro."
              none="O organograma está completo."
            />
          )}
          <Tooltip title="Salvar agora (Ctrl+S)">
            <Button
              aria-label="Salvar"
              icon={<Save {...ICON} />}
              disabled={save.state === 'saved'}
              onClick={() => void persist()}
            >
              {wide ? 'Salvar' : null}
            </Button>
          </Tooltip>
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                { key: 'wfs', icon: <Waypoints {...ICON} />, label: 'Ver workflows do time' },
                exportMenuItem(
                  () => void packages.saveThenExport({ kind: 'team', id: team.id }, persist),
                  sync.conflict || org.conflict ? CHANGED_ELSEWHERE : null
                ),
                { type: 'divider' },
                {
                  key: 'del',
                  icon: <Trash2 {...ICON} />,
                  label: 'Excluir time…',
                  danger: true
                }
              ],
              onClick: ({ key }) => {
                if (key === 'del') remove()
                if (key === 'wfs') void navigate(`/workflows?team=${team.id}`)
              }
            }}
          >
            <Button aria-label="Mais ações" icon={<Ellipsis {...ICON} />} />
          </Dropdown>
        </Flex>
      </Flex>
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as TeamTab)}
        items={tabs}
        tabBarStyle={{ marginBottom: 0 }}
      />
    </div>
  )

  if (tab === 'org')
    return (
      <div className={`ct-wf-editor h-full${screens.md ? '' : ' narrow'}`}>
        {head}
        {modelAlert}
        {conflictAlert}
        <RegionBoundary region="aba Organograma" resetKeys={[team.id]}>
          <TeamOrgTab team={team} org={org} />
        </RegionBoundary>
        <PackageModals packages={packages} />
      </div>
    )

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        <Flex vertical gap={12}>
          {head}
          {modelAlert}
          {conflictAlert}
          <RegionBoundary region={`aba ${TAB_META[tab].label}`} resetKeys={[team.id, tab]}>
            {tab === 'tarefas' && <TeamTasksTab team={team} members={org.members} />}
            {tab === 'entrada' && <TeamEntryTab team={team} />}
            {tab === 'fila' && <TeamQueueTab team={team} members={org.members} />}
            {tab === 'config' && <TeamConfigTab team={team} onChange={change} onDelete={remove} />}
          </RegionBoundary>
        </Flex>
      </PageContainer>
      <PackageModals packages={packages} />
    </div>
  )
}
