import { useState } from 'react'
import { App, Button, Dropdown, Flex, Select, Tooltip, Typography, theme } from 'antd'
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  FolderOpen,
  Plus,
  Puzzle,
  ShieldAlert,
  TriangleAlert,
  X
} from 'lucide-react'
import type {
  Agent,
  AgentSkill,
  Project,
  Team,
  TeamMember,
  Workflow,
  WorkflowMemberMap,
  WorkflowShare
} from '@shared/types'
import { effectiveRunSettings, graphMemberIds, suggestMemberMap } from '@shared/workflowGraph'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import {
  missingRoles,
  missingText,
  roleRows,
  sharesOf,
  skillsLeftOut,
  unseenAgents
} from './sharedWorkflow'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const INLINE = { ...ICON, size: 12, style: { display: 'inline', verticalAlign: -2 } } as const
const SMALL = { fontSize: 12 } as const

interface Link {
  team_id: number
  map: WorkflowMemberMap
}

export interface WfSharedTeamsProps {
  workflow: Workflow
  owner: Team
  teams: Team[]
  projects: Project[]
  members: TeamMember[]
  agents: Agent[]
  skills: AgentSkill[]
  onSave: () => Promise<boolean>
  onShared: (shares: WorkflowShare[]) => void
}

export function WfSharedTeams({
  workflow: wf,
  owner,
  teams,
  projects,
  members,
  agents,
  skills,
  onSave,
  onShared
}: WfSharedTeamsProps): React.JSX.Element {
  const { message, modal } = App.useApp()
  const { token } = theme.useToken()
  const [open, setOpen] = useState<Record<number, boolean>>({})
  const [edits, setEdits] = useState<Record<number, WorkflowMemberMap>>({})
  const [picked, setDraft] = useState<Link | null>(null)
  const [busy, setBusy] = useState(false)

  const shares = sharesOf(wf)
  const rows = roleRows(wf.graph, members)
  const free = teams.filter((t) => t.id !== owner.id && !shares.some((s) => s.team_id === t.id))
  const adding = free.find((t) => t.id === picked?.team_id)
  const draft = adding && picked
  const membersOf = (teamId: number): TeamMember[] => members.filter((m) => m.team_id === teamId)
  const missingIn = (link: Link): number =>
    missingRoles(rows, link.map, membersOf(link.team_id)).length
  const ownDir =
    wf.working_dir?.trim() || projects.find((p) => p.id === wf.project_id)?.working_dir || null

  const savedFirst = async (): Promise<boolean> => {
    const ok = await onSave()
    if (!ok) message.warning('Salve o workflow antes de mudar os times.')
    return ok
  }

  const startAdding = (teamId: number): void => {
    const used = graphMemberIds(wf.graph)
    const ownerMembers = membersOf(owner.id).filter((m) => used.includes(m.id))
    setDraft({ team_id: teamId, map: suggestMemberMap(ownerMembers, membersOf(teamId)) })
  }

  const edit = async (link: Link): Promise<void> => {
    const { team_id, map } = link
    setOpen((o) => ({ ...o, [team_id]: true }))
    setEdits((e) => ({ ...e, [team_id]: map }))
    if (missingIn(link) > 0) return
    try {
      if (await savedFirst())
        onShared((await window.api.linkWorkflowTeam(wf.id, team_id, map, true)).shared_with)
    } catch (error) {
      message.error(`Não consegui mudar quem faz cada passo: ${errorMessage(error)}`)
    }
    setEdits((e) => {
      if (e[team_id] !== map) return e
      const rest = { ...e }
      delete rest[team_id]
      return rest
    })
  }

  const confirmAccess = async (team: Team): Promise<boolean> => {
    const restricted = !effectiveRunSettings(null, team).fullAccess
    return await modal.confirm({
      title: restricted
        ? `Dar acesso total ao time ${team.name}?`
        : `Deixar o time ${team.name} agir na pasta deste workflow?`,
      icon: (
        <ShieldAlert
          size={22}
          strokeWidth={1.75}
          aria-hidden
          color={token.colorWarning}
          style={{ marginInlineEnd: 12 }}
        />
      ),
      content: (
        <span style={{ overflowWrap: 'anywhere' }}>
          {restricted
            ? 'O time é restrito, mas este workflow roda com acesso total: os membros dele podem alterar e apagar qualquer arquivo, sem perguntar.'
            : 'O time tem acesso total: os membros dele podem alterar e apagar qualquer arquivo, sem perguntar.'}
          {ownDir && ` Eles rodam em ${ownDir}.`}
        </span>
      ),
      okText: restricted ? 'Dar acesso total' : 'Adicionar time',
      cancelText: 'Voltar'
    })
  }

  const add = async (team: Team, map: WorkflowMemberMap): Promise<void> => {
    setBusy(true)
    try {
      if (!(await savedFirst())) return
      const { risks } = await window.api.suggestWorkflowMembers(wf.id, team.id)
      const confirmed = risks.length > 0
      if (confirmed && !(await confirmAccess(team))) return
      onShared((await window.api.linkWorkflowTeam(wf.id, team.id, map, confirmed)).shared_with)
      setDraft(null)
      message.success(`O time ${team.name} agora usa este workflow.`)
    } catch (error) {
      message.error(`Não consegui adicionar o time: ${errorMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const remove = (share: WorkflowShare): void => {
    void modal.confirm({
      title: `Tirar o time ${share.team_name} deste workflow?`,
      content:
        'Ele deixa de ver e de rodar este workflow. As execuções que já fez ficam no histórico.',
      okText: 'Tirar time',
      okButtonProps: { danger: true },
      cancelText: 'Manter',
      onOk: async () => {
        try {
          onShared((await window.api.unlinkWorkflowTeam(wf.id, share.team_id)).shared_with)
          message.success(`O time ${share.team_name} não usa mais este workflow.`)
        } catch (error) {
          modal.warning({
            title: `Não dá para tirar o time ${share.team_name}`,
            content: errorMessage(error),
            okText: 'Entendi'
          })
        }
      }
    })
  }

  const roles = (
    link: Link,
    name: string,
    onMap: (map: WorkflowMemberMap) => void
  ): React.JSX.Element => {
    const options = membersOf(link.team_id).map((m) => ({ value: m.id, label: m.role }))
    const leftOut = skillsLeftOut(wf.graph, skills, link.team_id)
    return (
      <div className="ct-wf-roles" role="group" aria-label={`Quem faz cada passo no time ${name}`}>
        {rows.length ? (
          rows.map((row) => {
            const ok = missingRoles([row], link.map, membersOf(link.team_id)).length === 0
            const id = `wf-role-${link.team_id}-${row.member_id}`
            return (
              <div key={row.member_id} className="ct-wf-role">
                <label htmlFor={id} style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
                  {row.label}
                </label>
                <Select<number>
                  id={id}
                  showSearch={{ optionFilterProp: 'label' }}
                  placeholder="Escolha quem faz"
                  status={ok ? undefined : 'warning'}
                  disabled={busy}
                  value={ok ? link.map[row.member_id] : undefined}
                  onChange={(v) => onMap({ ...link.map, [row.member_id]: v })}
                  style={{ width: '100%' }}
                  aria-label={`${row.label}: quem faz no time ${name}`}
                  options={options}
                />
              </div>
            )
          })
        ) : (
          <Typography.Text type="secondary" style={SMALL}>
            Este workflow não chama membros: não há o que escolher.
          </Typography.Text>
        )}
        {ownDir && (
          <div className="ct-wf-longout">
            <FolderOpen {...ICON} />
            <span>
              Roda em{' '}
              <span className="ct-wf-mono" style={{ fontSize: 'inherit' }}>
                {ownDir}
              </span>
              , não na pasta do time. Pela tarefa, vale a pasta dela.
            </span>
          </div>
        )}
        {leftOut.length > 0 && (
          <div className="ct-wf-longout">
            <Puzzle {...ICON} />
            <span>Skills de outro time não vão no passo: {leftOut.join(', ')}.</span>
          </div>
        )}
      </div>
    )
  }

  const draftMissing = draft ? missingIn(draft) : 0
  const unseen = draft ? unseenAgents(wf.graph, agents, draft.team_id) : []

  return (
    <div>
      <Typography.Text type="secondary" style={{ ...SMALL, display: 'block', marginBottom: 8 }}>
        O workflow é um só: mudar os passos ou as permissões muda para todos os times.
      </Typography.Text>
      <ul className="ct-wf-rules" aria-label="Times que usam este workflow">
        <li style={{ alignItems: 'center', paddingInlineEnd: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TeamLabel team={owner} />
          </div>
          <Typography.Text type="secondary" style={{ ...SMALL, flex: 'none' }}>
            Dono
          </Typography.Text>
        </li>
        {shares.map((share) => {
          const { team_id, team_name } = share
          const link = { team_id, map: edits[team_id] ?? share.member_map }
          const missing = missingIn(link)
          const problem = missing
            ? missingText(missing)
            : share.problem && !edits[team_id]
              ? `Não roda: ${share.problem}`
              : null
          const expanded = open[team_id] ?? missing > 0
          const Chevron = expanded ? ChevronUp : ChevronDown
          return (
            <li key={team_id} className="col">
              <Flex align="center" gap={4}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <TeamLabel
                    team={teams.find((t) => t.id === team_id) ?? { name: team_name, color: null }}
                  />
                  <div
                    style={{
                      ...SMALL,
                      overflowWrap: 'anywhere',
                      color: problem ? token.colorWarningText : token.colorTextSecondary
                    }}
                  >
                    {problem ? <TriangleAlert {...INLINE} /> : <CircleCheck {...INLINE} />}{' '}
                    {problem ?? 'Pronto para rodar'}
                  </div>
                </div>
                <Tooltip title={expanded ? 'Recolher' : 'Ver quem faz cada passo'}>
                  <Button
                    type="text"
                    size="small"
                    aria-expanded={expanded}
                    aria-label={
                      expanded
                        ? `Recolher os membros do time ${team_name}`
                        : `Ver quem faz cada passo no time ${team_name}`
                    }
                    icon={<Chevron {...ICON} />}
                    onClick={() => setOpen((o) => ({ ...o, [team_id]: !expanded }))}
                  />
                </Tooltip>
                <Tooltip title="Tirar time">
                  <Button
                    type="text"
                    size="small"
                    aria-label={`Tirar o time ${team_name}`}
                    icon={<X {...ICON} />}
                    onClick={() => remove(share)}
                  />
                </Tooltip>
              </Flex>
              {missing > 0 && expanded && (
                <Typography.Text type="secondary" style={SMALL}>
                  {missing > 1
                    ? 'Até você escolher todos, a mudança não é salva e este time não roda o workflow.'
                    : 'Até você escolher, este time não roda o workflow.'}
                </Typography.Text>
              )}
              {expanded && roles(link, team_name, (map) => void edit({ team_id, map }))}
            </li>
          )
        })}
        {adding && draft && (
          <li className="col">
            <Flex align="center" gap={8}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <TeamLabel team={adding} />
              </div>
              {draftMissing > 0 && (
                <span style={{ ...SMALL, color: token.colorWarningText, flex: 'none' }}>
                  <TriangleAlert {...INLINE} /> {missingText(draftMissing)}
                </span>
              )}
            </Flex>
            {rows.length > 0 && (
              <Typography.Text type="secondary" style={SMALL}>
                Confira quem faz cada passo neste time.
              </Typography.Text>
            )}
            {roles(draft, adding.name, (map) => setDraft({ ...draft, map }))}
            {unseen.length > 0 && (
              <div style={{ ...SMALL, color: token.colorWarningText, overflowWrap: 'anywhere' }}>
                <TriangleAlert {...INLINE} /> O time não enxerga {unseen.join(', ')}: deixe o agente
                sem time.
              </div>
            )}
            <Flex gap={8} justify="end" wrap="wrap">
              <Button size="small" disabled={busy} onClick={() => setDraft(null)}>
                Cancelar
              </Button>
              <Button
                size="small"
                type="primary"
                loading={busy}
                disabled={draftMissing > 0 || unseen.length > 0}
                onClick={() => void add(adding, draft.map)}
              >
                Adicionar time
              </Button>
            </Flex>
          </li>
        )}
      </ul>
      {!draft && (
        <Dropdown
          trigger={['click']}
          disabled={!free.length}
          menu={{
            items: free.map((t) => ({ key: String(t.id), label: <TeamLabel team={t} /> })),
            style: { maxHeight: 320, overflowY: 'auto' },
            onClick: ({ key }) => startAdding(Number(key))
          }}
        >
          <Button type="dashed" block icon={<Plus {...ICON} />} disabled={!free.length}>
            Adicionar time
          </Button>
        </Dropdown>
      )}
      {!draft && !free.length && (
        <Typography.Text type="secondary" style={{ ...SMALL, display: 'block', marginTop: 4 }}>
          {shares.length
            ? 'Todos os times já usam este workflow.'
            : 'Não há outro time para adicionar.'}
        </Typography.Text>
      )}
    </div>
  )
}
