import { useState, type ReactNode } from 'react'
import { Empty, Input, Typography } from 'antd'
import { Bot, Crown, Lock, Puzzle, Search, UserRound, type LucideIcon } from 'lucide-react'
import { modelText } from '@shared/workMode'
import type { Agent, AgentSkill, ClaudeItem, Team, TeamMember } from '@shared/types'
import { SectionHeader } from '@renderer/components/shell/SectionHeader'
import { NODE_ICONS } from './workflowIcons'
import {
  NODE_HINTS,
  NODE_LABELS,
  PALETTE_DRAG_TYPE,
  SKILL_DRAG_TYPE,
  visibleTo,
  type AddableNodeType,
  type PaletteItem
} from './workflowEditor'

interface Entry {
  key: string
  item: PaletteItem
  icon: LucideIcon
  title: string
  sub: string
  muted?: boolean
}

export interface WfPaletteProps {
  team: Team | null
  agents: Agent[]
  pending: ClaudeItem[]
  skills: AgentSkill[]
  members: TeamMember[]
  onAdd: (item: PaletteItem) => void
}

export function WfPalette({
  team,
  agents,
  pending,
  skills,
  members,
  onAdd
}: WfPaletteProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const match = (s: string): boolean => !needle || s.toLowerCase().includes(needle)
  const teamId = team?.id ?? null

  const nodeTypes: AddableNodeType[] = team
    ? ['agente', 'membro', 'instrucao', 'comando', 'condicao', 'pergunta', 'fim']
    : ['agente', 'instrucao', 'comando', 'condicao', 'pergunta', 'fim']
  const groups: [string, Entry[]][] = [
    [
      'Nós',
      nodeTypes.map((type) => ({
        key: type,
        item: { kind: 'node', type },
        icon: NODE_ICONS[type],
        title: NODE_LABELS[type],
        sub: NODE_HINTS[type]
      }))
    ],
    [
      `Membros · ${team?.name ?? ''}`,
      members
        .filter((m) => team && m.team_id === team.id)
        .map((m) => ({
          key: `m${m.id}`,
          item: { kind: 'member', id: m.id },
          icon: m.reports_to_member_id === null ? Crown : UserRound,
          title: m.role,
          sub:
            (agents.find((a) => a.id === m.agent_id)?.name ?? 'sem agente') +
            (m.can_delegate && members.some((x) => x.reports_to_member_id === m.id)
              ? ' · delega'
              : '')
        }))
    ],
    [
      'Agentes',
      agents
        .filter((a) => visibleTo(a, teamId))
        .map<Entry>((a) => ({
          key: `a${a.id}`,
          item: { kind: 'agent', id: a.id },
          icon: a.source === 'claude' ? Lock : Bot,
          title: a.name,
          sub:
            a.source === 'claude'
              ? 'Claude Code · só leitura'
              : `${a.team_id === null ? 'Global' : (team?.name ?? 'Time')} · ${modelText(a.model) ?? 'modelo herdado'}`,
          muted: a.source === 'claude'
        }))
        .concat(
          pending.map<Entry>((c) => ({
            key: `c${c.name}`,
            item: { kind: 'claude', name: c.name },
            icon: Lock,
            title: c.name,
            sub: 'Claude Code · só leitura',
            muted: true
          }))
        )
        .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }))
    ],
    [
      'Skills',
      skills
        .filter((s) => visibleTo(s, teamId))
        .map((s) => ({
          key: `s${s.id}`,
          item: { kind: 'skill', id: s.id },
          icon: Puzzle,
          title: s.name,
          sub: s.source === 'claude' ? 'Claude Code' : 'Solte sobre um agente',
          muted: true
        }))
    ]
  ]
  const visible = groups
    .map(([title, entries]) => [title, entries.filter((e) => match(e.title))] as const)
    .filter(([, entries]) => entries.length > 0)

  const item = (e: Entry): ReactNode => (
    <button
      key={e.key}
      type="button"
      className="ct-wf-pal-item"
      draggable
      title={
        e.item.kind === 'skill'
          ? `${e.title}: arraste para cima de um nó Agente ou Membro (Enter adiciona no nó selecionado)`
          : `${e.title}: arraste para o canvas ou dê duplo clique`
      }
      onDragStart={(ev) => {
        ev.dataTransfer.setData(PALETTE_DRAG_TYPE, JSON.stringify(e.item))
        if (e.item.kind === 'skill') ev.dataTransfer.setData(SKILL_DRAG_TYPE, '')
        ev.dataTransfer.effectAllowed = 'copy'
      }}
      onDoubleClick={() => onAdd(e.item)}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault()
          onAdd(e.item)
        }
      }}
    >
      <span
        className={`ct-wf-ico${e.muted ? ' muted' : ''}${e.item.kind === 'node' && e.item.type === 'comando' ? ' cmd' : ''}`}
      >
        <e.icon size={14} strokeWidth={1.75} aria-hidden />
      </span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="ct-wf-pal-title">{e.title}</span>
        <span className="ct-wf-pal-sub">{e.sub}</span>
      </span>
    </button>
  )

  return (
    <>
      <div className="ct-wf-panel-head">Adicionar</div>
      <div className="ct-wf-panel-body" style={{ paddingInline: 8 }}>
        <Input
          allowClear
          placeholder="Buscar nó, agente ou skill"
          prefix={<Search size={16} strokeWidth={1.75} aria-hidden />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar na paleta"
          style={{ marginBottom: 12 }}
        />
        {visible.map(([title, entries]) => (
          <div key={title} className="ct-wf-pal-group">
            <SectionHeader title={title} extra={entries.length} />
            {entries.map(item)}
          </div>
        ))}
        {visible.length === 0 && (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nada com esse nome" />
        )}
        <Typography.Text
          type="secondary"
          style={{ fontSize: 12, display: 'block', padding: '0 4px' }}
        >
          Arraste para o canvas. Duplo clique adiciona no centro. A skill vira etiqueta dentro do nó
          Agente.
          {team
            ? ' Membro roda o agente com o cargo do organograma e pode delegar; Agente roda só o agente.'
            : ''}
        </Typography.Text>
      </div>
    </>
  )
}
