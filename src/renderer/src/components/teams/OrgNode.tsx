import { Tooltip, Typography } from 'antd'
import { Handle } from '@xyflow/react'
import {
  Bot,
  BotMessageSquare,
  CircleSlash,
  CircleX,
  Cpu,
  Crown,
  Forward,
  Lock,
  MessageCircleQuestion,
  TriangleAlert,
  UserRound,
  Waypoints
} from 'lucide-react'
import { modelLabel, modelText } from '@shared/workMode'
import type { Agent, Team } from '@shared/types'
import type { HandleSides } from '@renderer/components/workflow/WfCanvas'
import { Row } from '@renderer/components/workflow/WfNode'
import { nodeLabelId } from '@renderer/components/workflow/workflowEditor'
import { reportsOf, type OrgDraft, type OrgIssue } from './orgChart'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export interface OrgView {
  team: Team
  members: OrgDraft[]
  agents: Agent[]
  issues: OrgIssue[]
  leaderIds: number[]
}

export function OrgNodeCard({
  member,
  selected,
  sides,
  view
}: {
  member: OrgDraft
  selected: boolean
  sides: HandleSides
  view: OrgView
}): React.JSX.Element {
  const leader = view.leaderIds.includes(member.id)
  const issues = view.issues.filter((i) => i.node_id === String(member.id))
  const error = issues.some((i) => i.level === 'erro')
  const agent = view.agents.find((a) => a.id === member.agent_id)
  const subs = reportsOf(view.members, member.id).length
  const title = member.role.trim() || 'Sem cargo'
  const model =
    modelText(agent?.model) ??
    (view.team.default_model ? `${modelLabel(view.team.default_model)} · do time` : null)
  const state = error ? ' · com erro' : issues.length ? ' · com aviso' : ''
  const support = member.support_agents.length
  const supportNames = member.support_agents
    .map((s) => view.agents.find((a) => a.id === s.agent_id)?.name)
    .filter(Boolean)
    .join(', ')
  return (
    <div
      className={`ct-wf-node${selected ? ' sel' : ''}${error ? ' error' : ''}`}
      id={nodeLabelId(String(member.id))}
      aria-label={`${leader ? 'Líder' : 'Membro'}: ${title}${support ? ` · ${plural(support, 'agente de apoio', 'agentes de apoio')}` : ''}${state}`}
    >
      {!(leader && view.leaderIds.length === 1) && <Handle type="target" position={sides.target} />}
      <div className="ct-wf-node-head">
        <span className="ct-wf-ico">{leader ? <Crown {...ICON} /> : <UserRound {...ICON} />}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ct-wf-eyebrow">{leader ? 'Líder' : 'Membro'}</div>
          <Typography.Text strong ellipsis={{ tooltip: title }} style={{ display: 'block' }}>
            {title}
          </Typography.Text>
        </div>
        {issues.length > 0 && (
          <Tooltip title={issues.map((i) => i.message).join(' ')}>
            <span
              className={error ? 'ct-wf-issue error' : 'ct-wf-issue'}
              role="img"
              aria-label={error ? 'Erro' : 'Aviso'}
            >
              {error ? <CircleX {...ICON} /> : <TriangleAlert {...ICON} />}
            </span>
          </Tooltip>
        )}
      </div>
      <div className="ct-wf-node-body">
        {agent ? (
          <Row icon={agent.source === 'claude' ? Lock : Bot} text={agent.name} />
        ) : (
          <Row icon={CircleX} text="Sem agente" tone="error" />
        )}
        {support > 0 && (
          <Row
            icon={BotMessageSquare}
            text={`+${support} de apoio`}
            tip={`Apoio: ${supportNames}`}
          />
        )}
        <Row icon={Cpu} text={model ?? 'modelo herdado'} />
        {member.can_delegate && subs > 0 ? (
          <Row icon={Forward} text={`Delega a ${plural(subs, 'subordinado', 'subordinados')}`} />
        ) : (
          <Row icon={CircleSlash} text={subs > 0 ? 'Não delega' : 'Ninguém abaixo'} />
        )}
        <Row
          icon={Waypoints}
          text={
            member.workflow_ids.length
              ? `${plural(member.workflow_ids.length, 'workflow', 'workflows')} que dispara`
              : 'Não dispara workflow'
          }
        />
        {member.iterative && (
          <Row icon={MessageCircleQuestion} text="Modo iterativo: pergunta a você" />
        )}
      </div>
      <Handle type="source" position={sides.source} className="ct-wf-main-out" />
    </div>
  )
}
