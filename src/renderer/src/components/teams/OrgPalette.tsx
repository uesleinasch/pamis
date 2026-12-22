import { useState } from 'react'
import { Empty, Input, Typography } from 'antd'
import { Bot, Lock, Search, UserPlus, type LucideIcon } from 'lucide-react'
import type { Agent, ClaudeItem, Team } from '@shared/types'
import { SectionHeader } from '@renderer/components/shell/SectionHeader'
import { PALETTE_DRAG_TYPE, visibleTo } from '@renderer/components/workflow/workflowEditor'
import type { OrgDraft } from './orgChart'

export type OrgPaletteItem =
  | { kind: 'new' }
  | { kind: 'agent'; id: number }
  | { kind: 'claude'; name: string }

interface Entry {
  key: string
  item: OrgPaletteItem
  icon: LucideIcon
  title: string
  sub: string
  muted?: boolean
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function OrgPalette({
  team,
  agents,
  pending,
  members,
  onAdd
}: {
  team: Team
  agents: Agent[]
  pending: ClaudeItem[]
  members: OrgDraft[]
  onAdd: (item: OrgPaletteItem) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const found = agents
    .filter((a) => visibleTo(a, team.id) && (!needle || a.name.toLowerCase().includes(needle)))
    .map<Entry>((a) => ({
      key: `a${a.id}`,
      item: { kind: 'agent', id: a.id },
      icon: a.source === 'claude' ? Lock : Bot,
      title: a.name,
      sub: `${a.source === 'claude' ? 'Claude Code' : a.team_id === null ? 'Global' : team.name} · ${plural(
        members.filter((m) => m.agent_id === a.id).length,
        'cargo',
        'cargos'
      )}`,
      muted: a.source === 'claude'
    }))
    .concat(
      pending
        .filter((c) => !needle || c.name.toLowerCase().includes(needle))
        .map<Entry>((c) => ({
          key: `c${c.name}`,
          item: { kind: 'claude', name: c.name },
          icon: Lock,
          title: c.name,
          sub: 'Claude Code · 0 cargos',
          muted: true
        }))
    )
    .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }))

  const item = (e: Entry): React.JSX.Element => (
    <button
      key={e.key}
      type="button"
      className="ct-wf-pal-item"
      draggable
      title={`${e.title} · ${e.sub}. Arraste para o canvas ou dê duplo clique.`}
      onDragStart={(ev) => {
        ev.dataTransfer.setData(PALETTE_DRAG_TYPE, JSON.stringify(e.item))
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
      <span className={`ct-wf-ico${e.muted ? ' muted' : ''}`}>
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
          placeholder="Buscar agente"
          prefix={<Search size={16} strokeWidth={1.75} aria-hidden />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar agente"
          style={{ marginBottom: 12 }}
        />
        <div style={{ marginBottom: 12 }}>
          {item({
            key: 'new',
            item: { kind: 'new' },
            icon: UserPlus,
            title: 'Novo membro',
            sub: 'Cargo vazio: escolha o agente depois'
          })}
        </div>
        <div className="ct-wf-pal-group">
          <SectionHeader title="Agentes" extra={found.length} />
          {found.map(item)}
          {found.length === 0 && (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={needle ? 'Nenhum agente com esse nome' : 'Nenhum agente ainda'}
            />
          )}
        </div>
        <Typography.Text
          type="secondary"
          style={{ fontSize: 12, display: 'block', padding: '0 4px' }}
        >
          Arrastar um agente cria um membro com ele; escreva o cargo no painel. O mesmo agente pode
          servir a vários cargos. Ligue a base do chefe ao topo do subordinado.
        </Typography.Text>
      </div>
    </>
  )
}
