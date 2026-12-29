import { Button, Dropdown, Flex, Grid, Table, Tag, Tooltip, Typography, theme } from 'antd'
import { Bot, Ellipsis, Eye, Lock, Pencil, Puzzle, Trash2, type LucideIcon } from 'lucide-react'
import { modelLabel } from '@shared/workMode'
import type { Agent, AgentSkill, AgentSource, AgentUsage, Team } from '@shared/types'
import { NOT_REGISTERED, exportMenuItem } from '@renderer/components/packages/exportMenuItem'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import {
  catalogRoute,
  skillUsers,
  usagePlaces,
  usageSummary,
  type CatalogKind,
  type CatalogRow
} from './catalog'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function SourceTag({ source }: { source: AgentSource }): React.JSX.Element {
  if (source === 'local')
    return (
      <Tag variant="filled" style={{ margin: 0 }}>
        Pamis
      </Tag>
    )
  return (
    <Tooltip title="Instalado no Claude Code: só leitura aqui">
      <Tag
        variant="filled"
        icon={<Lock size={12} strokeWidth={1.75} aria-hidden />}
        style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        Claude Code
      </Tag>
    </Tooltip>
  )
}

export function ProjectOrigin({ project }: { project: string }): React.JSX.Element {
  return (
    <Typography.Text
      type="secondary"
      ellipsis={{ tooltip: `Da pasta do projeto ${project}` }}
      style={{ fontSize: 12, display: 'block', minWidth: 0 }}
    >
      Projeto {project}
    </Typography.Text>
  )
}

function OriginCell({ row }: { row: CatalogRow }): React.JSX.Element {
  return (
    <div style={{ minWidth: 0, maxWidth: 112 }}>
      <SourceTag source={row.source} />
      {row.project && <ProjectOrigin project={row.project} />}
    </div>
  )
}

export function ItemIcon({ icon: Icon }: { icon: LucideIcon }): React.JSX.Element {
  const { token } = theme.useToken()
  return (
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
      <Icon size={16} strokeWidth={1.75} />
    </span>
  )
}

function NameCell({
  row,
  kind,
  icon: Icon,
  maxWidth,
  onOpen
}: {
  row: CatalogRow
  kind: CatalogKind
  icon: LucideIcon
  maxWidth: number
  onOpen: (route: string) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const route = catalogRoute(kind, row)
  const screens = Grid.useBreakpoint()
  return (
    <Flex align="center" gap={8} style={{ minWidth: 0, maxWidth }}>
      <ItemIcon icon={kind === 'agents' && row.source === 'claude' ? Lock : Icon} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <Typography.Text
          ellipsis={{ tooltip: row.name }}
          style={{ display: 'block', minWidth: 0, fontWeight: 500 }}
        >
          <a
            href={`#${route}`}
            onClick={(e) => {
              e.preventDefault()
              onOpen(route)
            }}
            style={{ color: token.colorText }}
          >
            {row.name}
          </a>
        </Typography.Text>
        {row.description && screens.md && (
          <Typography.Text
            type="secondary"
            ellipsis={{ tooltip: row.description }}
            style={{ fontSize: 12, display: 'block' }}
          >
            {row.description}
          </Typography.Text>
        )}
      </div>
    </Flex>
  )
}

function RowMenu({
  row,
  onOpen,
  onExport,
  onDelete
}: {
  row: CatalogRow
  onOpen: () => void
  onExport: (id: number) => void
  onDelete: () => void
}): React.JSX.Element {
  const readOnly = row.source === 'claude'
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      menu={{
        items: [
          {
            key: 'open',
            icon: readOnly ? <Eye {...ICON} /> : <Pencil {...ICON} />,
            label: readOnly ? 'Ver' : 'Editar'
          },
          exportMenuItem(
            () => row.id !== null && onExport(row.id),
            row.id === null ? NOT_REGISTERED : null
          ),
          ...(readOnly
            ? []
            : [
                { type: 'divider' as const },
                { key: 'del', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
              ])
        ],
        onClick: ({ key }) => {
          if (key === 'open') onOpen()
          if (key === 'del') onDelete()
        }
      }}
    >
      <Button
        size="small"
        type="text"
        aria-label={`Mais ações de ${row.name}`}
        icon={<Ellipsis {...ICON} />}
      />
    </Dropdown>
  )
}

const muted = <Typography.Text type="secondary">—</Typography.Text>

function TeamCell({
  teamId,
  teams
}: {
  teamId: number | null
  teams: Pick<Team, 'id' | 'name' | 'color'>[]
}): React.JSX.Element | null {
  const team = teams.find((t) => t.id === teamId)
  if (teamId !== null && !team) return null
  return (
    <div style={{ maxWidth: 124, display: 'flex' }}>
      <TeamLabel team={team ?? null} />
    </div>
  )
}

export interface AgentTableProps {
  rows: CatalogRow[]
  teams: Pick<Team, 'id' | 'name' | 'color'>[]
  agents: Agent[]
  skills: AgentSkill[]
  usage: Map<number, AgentUsage>
  onOpen: (route: string) => void
  onExport: (id: number) => void
  onDelete: (agent: Agent) => void
}

export function AgentTable({
  rows,
  teams,
  agents,
  skills,
  usage,
  onOpen,
  onExport,
  onDelete
}: AgentTableProps): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const { token } = theme.useToken()
  const skillName = new Map(skills.map((s) => [s.id, s.name]))
  const agentOf = new Map(agents.map((a) => [a.id, a]))

  const columns = [
    {
      title: 'Agente',
      key: 'name',
      render: (_: unknown, r: CatalogRow) => (
        <NameCell
          row={r}
          kind="agents"
          icon={Bot}
          maxWidth={screens.xl ? 360 : 240}
          onOpen={onOpen}
        />
      )
    },
    {
      title: 'Origem',
      key: 'source',
      width: 128,
      render: (_: unknown, r: CatalogRow) => <OriginCell row={r} />
    },
    ...(screens.xl
      ? [
          {
            title: 'Time',
            key: 'team',
            width: 140,
            render: (_: unknown, r: CatalogRow) => <TeamCell teamId={r.team_id} teams={teams} />
          }
        ]
      : []),
    {
      title: 'Modelo',
      key: 'model',
      width: 110,
      render: (_: unknown, r: CatalogRow) =>
        r.model ? (
          <Typography.Text
            ellipsis={{ tooltip: modelLabel(r.model) }}
            style={{ fontFamily: token.fontFamilyCode, maxWidth: 94 }}
          >
            {modelLabel(r.model)}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">herda</Typography.Text>
        )
    },
    ...(screens.xl
      ? [
          {
            title: 'Skills',
            key: 'skills',
            width: 220,
            render: (_: unknown, r: CatalogRow) =>
              r.skill_ids.length ? (
                <Tooltip title={r.skill_ids.map((id) => skillName.get(id) ?? '').join(', ')}>
                  <Flex gap={4} align="center" style={{ minWidth: 0, maxWidth: 204 }}>
                    {r.skill_ids.slice(0, 2).map((id) => (
                      <span
                        key={id}
                        style={{
                          height: 20,
                          minWidth: 0,
                          maxWidth: 92,
                          padding: '0 6px',
                          fontSize: 12,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          background: token.colorBgLayout,
                          border: `1px solid ${token.colorBorder}`,
                          borderRadius: token.borderRadiusXS
                        }}
                      >
                        <Puzzle size={12} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} />
                        <span className="ct-ellipsis">{skillName.get(id)}</span>
                      </span>
                    ))}
                    {r.skill_ids.length > 2 && (
                      <Typography.Text
                        type="secondary"
                        style={{ flex: 'none', fontSize: 12, fontFamily: token.fontFamilyCode }}
                      >
                        +{r.skill_ids.length - 2}
                      </Typography.Text>
                    )}
                  </Flex>
                </Tooltip>
              ) : (
                muted
              )
          }
        ]
      : []),
    ...(screens.md
      ? [
          {
            title: 'Usado em',
            key: 'used',
            width: 170,
            render: (_: unknown, r: CatalogRow) => {
              const used = r.id === null ? undefined : usage.get(r.id)
              const summary = usageSummary(used)
              return summary ? (
                <Tooltip title={usagePlaces(used).join(', ')}>
                  <span className="ct-ellipsis" style={{ display: 'block', maxWidth: 154 }}>
                    {summary}
                  </span>
                </Tooltip>
              ) : (
                muted
              )
            }
          }
        ]
      : []),
    {
      title: <span className="sr-only">Ações</span>,
      key: 'actions',
      width: 48,
      render: (_: unknown, r: CatalogRow) => {
        const agent = r.id === null ? undefined : agentOf.get(r.id)
        return (
          <RowMenu
            row={r}
            onOpen={() => onOpen(catalogRoute('agents', r))}
            onExport={onExport}
            onDelete={() => agent && onDelete(agent)}
          />
        )
      }
    }
  ]

  return (
    <Table<CatalogRow>
      rowKey="key"
      size={screens.xxl ? 'middle' : 'small'}
      columns={columns}
      dataSource={rows}
      pagination={false}
      scroll={{ x: 'max-content' }}
    />
  )
}

export interface SkillTableProps {
  rows: CatalogRow[]
  teams: Pick<Team, 'id' | 'name' | 'color'>[]
  skills: AgentSkill[]
  agents: Agent[]
  onOpen: (route: string) => void
  onExport: (id: number) => void
  onDelete: (skill: AgentSkill) => void
}

export function SkillTable({
  rows,
  teams,
  skills,
  agents,
  onOpen,
  onExport,
  onDelete
}: SkillTableProps): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const skillOf = new Map(skills.map((s) => [s.id, s]))

  const columns = [
    {
      title: 'Skill',
      key: 'name',
      render: (_: unknown, r: CatalogRow) => (
        <NameCell
          row={r}
          kind="skills"
          icon={Puzzle}
          maxWidth={screens.xl ? 420 : 260}
          onOpen={onOpen}
        />
      )
    },
    {
      title: 'Origem',
      key: 'source',
      width: 128,
      render: (_: unknown, r: CatalogRow) => <OriginCell row={r} />
    },
    ...(screens.xl
      ? [
          {
            title: 'Time',
            key: 'team',
            width: 140,
            render: (_: unknown, r: CatalogRow) => <TeamCell teamId={r.team_id} teams={teams} />
          }
        ]
      : []),
    ...(screens.md
      ? [
          {
            title: 'Agentes que usam',
            key: 'users',
            width: 220,
            render: (_: unknown, r: CatalogRow) => {
              const names = r.id === null ? [] : skillUsers(r.id, agents).map((a) => a.name)
              return names.length ? (
                <Typography.Text
                  ellipsis={{ tooltip: names.join(', ') }}
                  style={{ display: 'block', maxWidth: 204 }}
                >
                  {names.join(', ')}
                </Typography.Text>
              ) : (
                muted
              )
            }
          }
        ]
      : []),
    {
      title: <span className="sr-only">Ações</span>,
      key: 'actions',
      width: 48,
      render: (_: unknown, r: CatalogRow) => {
        const skill = r.id === null ? undefined : skillOf.get(r.id)
        return (
          <RowMenu
            row={r}
            onOpen={() => onOpen(catalogRoute('skills', r))}
            onExport={onExport}
            onDelete={() => skill && onDelete(skill)}
          />
        )
      }
    }
  ]

  return (
    <Table<CatalogRow>
      rowKey="key"
      size={screens.xxl ? 'middle' : 'small'}
      columns={columns}
      dataSource={rows}
      pagination={false}
      scroll={{ x: 'max-content' }}
    />
  )
}
