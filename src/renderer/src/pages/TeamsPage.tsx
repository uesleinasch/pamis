import { useState } from 'react'
import { Button, Card, Empty, Flex, Grid, Segmented, Spin, Typography, type MenuProps } from 'antd'
import {
  ArrowDownToLine,
  LayoutGrid,
  ListOrdered,
  ListTodo,
  Network,
  Plus,
  Table2,
  Trash2,
  Waypoints
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { TeamSummary } from '@shared/types'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { usePackages } from '@renderer/hooks/usePackages'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { useTeams } from '@renderer/hooks/useTeams'
import { ImportPackageButton, PackageModals } from '@renderer/components/packages/PackageModals'
import { exportMenuItem } from '@renderer/components/packages/exportMenuItem'
import { NewTeamModal } from '@renderer/components/teams/NewTeamModal'
import { TeamCards, TeamTable } from '@renderer/components/teams/TeamList'
import { useTeamDelete } from '@renderer/components/teams/useTeamDelete'
import type { TeamTab } from '@renderer/components/teams/teamMeta'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

type TeamsView = 'cards' | 'table'

export function TeamsPage(): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const narrow = screens.md === false
  const navigate = useNavigate()
  const teams = useTeams()
  const deleteTeam = useTeamDelete()
  const packages = usePackages()
  const [storedView, setView] = usePersistedState<TeamsView>('ticktask:teams-view', 'cards')
  const view: TeamsView = narrow ? 'cards' : storedView
  const [creating, setCreating] = useState(false)

  const open = (id: number, tab?: TeamTab): void =>
    void navigate(tab ? `/teams/${id}?tab=${tab}` : `/teams/${id}`)

  const menuFor = (team: TeamSummary): MenuProps => ({
    items: [
      { key: 'org', icon: <Network {...ICON} />, label: 'Abrir organograma' },
      { key: 'tarefas', icon: <ListTodo {...ICON} />, label: 'Tarefas' },
      { key: 'entrada', icon: <ArrowDownToLine {...ICON} />, label: 'Entrada' },
      { key: 'fila', icon: <ListOrdered {...ICON} />, label: 'Fila' },
      { key: 'wfs', icon: <Waypoints {...ICON} />, label: 'Ver workflows do time' },
      exportMenuItem(() => void packages.startExport({ kind: 'team', id: team.id })),
      { type: 'divider' },
      { key: 'del', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation()
      if (key === 'del') deleteTeam(team)
      else if (key === 'wfs') void navigate(`/workflows?team=${team.id}`)
      else if (key !== 'export') open(team.id, key === 'org' ? undefined : (key as TeamTab))
    }
  })

  const listProps = {
    teams: teams ?? [],
    menuFor,
    onOpen: open,
    onOpenTask: (id: number) => void navigate(`/task/${id}`)
  }

  let body: React.ReactNode
  if (teams === null)
    body = (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  else if (teams.length === 0)
    body = (
      <Card>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <span>
              Nenhum time ainda.
              <br />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Monte cargos como Tech Lead, Engenheiro e Revisor, cada um com um agente. Os agentes
                e skills que você já tem servem aos cargos.
              </Typography.Text>
            </span>
          }
        >
          <Flex gap={8} justify="center" wrap="wrap">
            <ImportPackageButton packages={packages} />
            <Button type="primary" icon={<Plus {...ICON} />} onClick={() => setCreating(true)}>
              Novo time
            </Button>
          </Flex>
        </Empty>
      </Card>
    )
  else body = view === 'cards' ? <TeamCards {...listProps} /> : <TeamTable {...listProps} />

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12, maxWidth: '72ch' }}>
          Um time é um organograma de cargos, cada um com um agente. Entregue uma tarefa ao time e
          os workflows de entrada dele rodam em fila.
        </Typography.Paragraph>
        <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
          <div style={{ flex: 1 }} />
          {!narrow && (
            <Segmented<TeamsView>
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
            aria-label="Novo time"
            onClick={() => setCreating(true)}
          >
            {screens.sm ? 'Novo time' : null}
          </Button>
        </Flex>
        {body}
      </PageContainer>
      <PackageModals packages={packages} />
      <NewTeamModal
        open={creating}
        onCancel={() => setCreating(false)}
        onCreated={(team) => {
          setCreating(false)
          open(team.id)
        }}
      />
    </div>
  )
}
