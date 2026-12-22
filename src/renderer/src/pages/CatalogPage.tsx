import { useState } from 'react'
import {
  Alert,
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
  theme
} from 'antd'
import {
  Bot,
  Lock,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  UsersRound,
  type LucideIcon
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { useAgents } from '@renderer/hooks/useAgents'
import { usePackages } from '@renderer/hooks/usePackages'
import { useSkillsLoad } from '@renderer/hooks/useSkills'
import { useTeams } from '@renderer/hooks/useTeams'
import { useClaudeDiscovery } from '@renderer/hooks/useWorkflows'
import { ImportPackageButton, PackageModals } from '@renderer/components/packages/PackageModals'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { AgentTable, SkillTable } from '@renderer/components/workflow/CatalogTables'
import { CountTag } from '@renderer/components/workflow/CountTag'
import {
  NEW_ITEM,
  catalogRows,
  filterCatalog,
  type CatalogKind,
  type SourceFilter
} from '@renderer/components/workflow/catalog'
import { useCatalogDelete } from '@renderer/components/workflow/catalogDelete'
import { teamFilterFromParam, type TeamFilter } from '@renderer/components/workflow/workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const TABS: { key: CatalogKind; label: string; icon: LucideIcon }[] = [
  { key: 'agents', label: 'Agentes', icon: Bot },
  { key: 'skills', label: 'Skills', icon: Puzzle }
]

const isTab = (value: string | null): value is CatalogKind => TABS.some((t) => t.key === value)

export function CatalogPage(): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const narrow = screens.md === false
  const navigate = useNavigate()
  const { message } = App.useApp()
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const tab: CatalogKind = isTab(tabParam) ? tabParam : 'agents'
  const setTab = (next: CatalogKind): void =>
    setParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev)
        if (next === 'agents') nextParams.delete('tab')
        else nextParams.set('tab', next)
        return nextParams
      },
      { replace: true }
    )

  const teams = useTeams(true) ?? []
  const [team, setTeam] = useState<TeamFilter>(() => teamFilterFromParam(params.get('team')))
  const [search, setSearch] = useState('')
  const [source, setSource] = useState<SourceFilter>('all')
  const { agents, usage } = useAgents()
  const skillsLoad = useSkillsLoad()
  const skills = skillsLoad.data ?? null
  const discovery = useClaudeDiscovery()
  const catalogDelete = useCatalogDelete()
  const packages = usePackages()

  const agentList = agents ?? []
  const skillList = skills ?? []
  const filter = { team, source, search }
  const filtered = team !== 'all' || source !== 'all' || search.trim() !== ''
  const agentRows = filterCatalog(catalogRows(agentList, discovery.found.agents), filter)
  const skillRows = filterCatalog(catalogRows(skillList, discovery.found.skills), filter)
  const counts: Record<CatalogKind, number | null> = {
    agents: agents ? agentRows.length : null,
    skills: skills ? skillRows.length : null
  }

  const openNew = (kind: CatalogKind): void => void navigate(`/catalog/${kind}/${NEW_ITEM}`)

  const clearFilters = (): void => {
    setSearch('')
    setSource('all')
    setTeam('all')
  }

  const searchClaude = async (kind: CatalogKind): Promise<void> => {
    const found = await discovery.search()
    if (!found) {
      message.error('Não consegui procurar no Claude Code.')
      return
    }
    const n = found[kind].length
    message.success(
      kind === 'agents'
        ? `${n} ${n === 1 ? 'agente do Claude Code encontrado' : 'agentes do Claude Code encontrados'}`
        : `${n} ${n === 1 ? 'skill do Claude Code encontrada' : 'skills do Claude Code encontradas'}`
    )
  }

  const tabItems = TABS.map(({ key, label, icon: Icon }) => ({
    key,
    label: (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <Icon size={16} strokeWidth={1.75} color={token.colorTextSecondary} aria-hidden />
        {label}
        {counts[key] !== null && <CountTag n={counts[key]} />}
      </span>
    )
  }))

  const agentsTab = tab === 'agents'
  const hasLocal = (agentsTab ? agentList : skillList).some((item) => item.source === 'local')
  const newLabel = agentsTab ? 'Novo agente' : 'Nova skill'

  const toolbar = (
    <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
      <Input
        allowClear
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={agentsTab ? 'Buscar agentes' : 'Buscar skills'}
        aria-label={agentsTab ? 'Buscar agentes' : 'Buscar skills'}
        prefix={<Search size={16} strokeWidth={1.75} aria-hidden />}
        style={{ flex: '1 1 220px', maxWidth: 340 }}
      />
      <Segmented<SourceFilter>
        value={source}
        onChange={setSource}
        aria-label="Origem"
        options={[
          { value: 'all', label: 'Todos' },
          { value: 'local', label: 'Pamis' },
          { value: 'claude', icon: <Lock {...ICON} />, label: 'Claude Code' }
        ]}
      />
      <Flex gap={8} style={{ marginInlineStart: 'auto' }}>
        <Tooltip
          title={`Procura ${agentsTab ? 'agentes' : 'skills'} em ~/.claude, nas pastas dos projetos e nos plugins`}
        >
          <Button
            icon={<RefreshCw {...ICON} />}
            loading={discovery.searching}
            aria-label="Procurar no Claude Code"
            onClick={() => void searchClaude(tab)}
          >
            {screens.lg ? 'Procurar no Claude Code' : null}
          </Button>
        </Tooltip>
        <ImportPackageButton packages={packages} compact={!screens.lg} />
        <Button
          type="primary"
          icon={<Plus {...ICON} />}
          aria-label={newLabel}
          onClick={() => openNew(tab)}
        >
          {screens.sm ? newLabel : null}
        </Button>
      </Flex>
    </Flex>
  )

  const empty = filtered && (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      style={{ padding: '32px 0' }}
      description={
        agentsTab ? 'Nenhum agente com esses filtros.' : 'Nenhuma skill com esses filtros.'
      }
    >
      <Button onClick={clearFilters}>Limpar filtros</Button>
    </Empty>
  )

  let table: React.ReactNode
  if (agentsTab)
    table = agentRows.length ? (
      <AgentTable
        rows={agentRows}
        teams={teams}
        agents={agentList}
        skills={skillList}
        usage={usage}
        onOpen={(route) => void navigate(route)}
        onExport={(id) => void packages.startExport({ kind: 'agent', id })}
        onDelete={(agent) => catalogDelete.deleteAgent(agent, usage.get(agent.id))}
      />
    ) : (
      empty
    )
  else
    table = skillRows.length ? (
      <SkillTable
        rows={skillRows}
        teams={teams}
        skills={skillList}
        agents={agentList}
        onOpen={(route) => void navigate(route)}
        onExport={(id) => void packages.startExport({ kind: 'skill', id })}
        onDelete={(skill) => catalogDelete.deleteSkill(skill, agentList)}
      />
    ) : (
      empty
    )

  const loaded = agentsTab ? !!agents : !!skills

  const skillsAlert = !!skillsLoad.error && (
    <LoadErrorAlert
      title="Não deu para carregar as skills"
      error={skillsLoad.error}
      onRetry={skillsLoad.reload}
      style={{ marginBottom: 12 }}
    />
  )

  const content = (
    <>
      {agentsTab && skillsAlert}
      {!agentsTab && skillsAlert ? (
        skillsAlert
      ) : loaded ? (
        <>
          {toolbar}
          {!hasLocal && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              title={agentsTab ? 'Nenhum agente da Pamis ainda' : 'Nenhuma skill da Pamis ainda'}
              description={
                agentsTab
                  ? 'Os agentes do Claude Code aparecem aqui sozinhos, só para leitura. Crie um agente para dar instruções, modelo e ferramentas próprias.'
                  : 'Skills instaladas no Claude Code aparecem aqui, só para leitura. Uma skill diz ao agente quando e como fazer algo.'
              }
              action={
                <Button size="small" type="primary" onClick={() => openNew(tab)}>
                  {newLabel}
                </Button>
              }
            />
          )}
          <RegionBoundary region={agentsTab ? 'Agentes' : 'Skills'}>{table}</RegionBoundary>
        </>
      ) : (
        <Flex justify="center" style={{ padding: 48 }}>
          <Spin />
        </Flex>
      )}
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
              { value: 'global', label: <TeamLabel team={null} /> },
              ...teams.map((t) => ({ value: t.id, label: <TeamLabel team={t} /> }))
            ]}
          />
        </Flex>
        {narrow ? (
          <Select<CatalogKind>
            value={tab}
            onChange={setTab}
            style={{ width: '100%', marginBottom: 12 }}
            aria-label="Aba"
            options={tabItems.map((item) => ({ value: item.key, label: item.label }))}
          />
        ) : (
          <Tabs
            activeKey={tab}
            onChange={(key) => setTab(key as CatalogKind)}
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
    </div>
  )
}
