import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, App, Button, Drawer, Flex, Grid, Spin, type MenuProps } from 'antd'
import {
  AlignVerticalDistributeCenter,
  Bot,
  Crown,
  Maximize,
  PanelRightOpen,
  Trash2,
  Unplug,
  UserPlus
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Agent, Team, WorkflowNode } from '@shared/types'
import { teamLeaders } from '@shared/teamTree'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { catalogRoute } from '@renderer/components/workflow/catalog'
import {
  WfCanvas,
  type CanvasTarget,
  type HandleSides
} from '@renderer/components/workflow/WfCanvas'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import {
  addMember,
  linkMember,
  makeLeader,
  memberOfEdge,
  memberOfNode,
  orgGraph,
  removeMember,
  roleOf,
  unlinkMember,
  updateMember,
  withPositions,
  type OrgChange
} from './orgChart'
import { OrgNodeCard, type OrgView } from './OrgNode'
import { OrgPalette, type OrgPaletteItem } from './OrgPalette'
import { OrgProps } from './OrgProps'
import type { OrgEditor } from './useOrgEditor'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function TeamOrgTab({ team, org }: { team: Team; org: OrgEditor }): React.JSX.Element {
  const { message, modal } = App.useApp()
  const navigate = useNavigate()
  const screens = Grid.useBreakpoint()
  const wide = !!screens.xl
  const canEdit = !!screens.md
  const [paletteOpen, setPaletteOpen] = useState(false)
  const { members, agents, issues, selection, setSelection, canvas, change } = org
  const list = useMemo(() => members ?? [], [members])
  const graph = useMemo(() => orgGraph(list), [list])
  const view = useMemo<OrgView>(
    () => ({ team, members: list, agents, issues, leaderIds: teamLeaders(list).map((m) => m.id) }),
    [team, list, agents, issues]
  )

  const focused = useRef(false)
  useEffect(() => {
    if (focused.current || !members || selection?.kind !== 'node') return
    focused.current = true
    const id = selection.id
    setTimeout(() => canvas.current?.focus(id), 100)
  }, [members, selection, canvas])

  const renderNode = useCallback(
    (node: WorkflowNode, selected: boolean, sides: HandleSides) => {
      const member = memberOfNode(view.members, node.id)
      return member ? (
        <OrgNodeCard member={member} selected={selected} sides={sides} view={view} />
      ) : null
    },
    [view]
  )

  const apply = (result: OrgChange | null): void => {
    if (!result) return
    if ('error' in result) return void message.warning(result.error)
    change(() => result.members)
    message.success(result.message)
  }

  const add = (item: OrgPaletteItem, at?: { x: number; y: number }): void => {
    if (item.kind === 'claude') {
      void org.claude.adopt(item.name).then((picked) => picked && place(picked, at))
      return
    }
    place(item.kind === 'agent' ? agents.find((a) => a.id === item.id) : undefined, at)
  }

  const place = (agent: Agent | undefined, at?: { x: number; y: number }): void => {
    const spot = at ?? canvas.current?.center() ?? { x: 320, y: 160 }
    const first = list.length === 0
    const result = addMember(list, team.id, {
      role: agent?.name ?? '',
      agent_id: agent?.id ?? null,
      ...spot
    })
    change(() => result.members)
    setSelection({ kind: 'node', id: String(result.member.id) })
    setPaletteOpen(false)
    if (!wide) org.setPanelOpen(true)
    message.info(
      first
        ? 'Primeiro membro: ele é o líder. Escreva o cargo no painel.'
        : 'Escreva o cargo no painel. Ele responde ao líder; ligue outro chefe se precisar.'
    )
  }

  const link = (bossId: number, memberId: number): void => apply(linkMember(list, bossId, memberId))
  const lead = (id: number): void => apply(makeLeader(list, id))
  const unlink = (id: number): void => {
    apply(unlinkMember(list, id))
    setSelection({ kind: 'node', id: String(id) })
  }

  const remove = async (id: number): Promise<void> => {
    const member = list.find((m) => m.id === id)
    if (!member) return
    const saved = org.savedId(id)
    let usage: Awaited<ReturnType<typeof window.api.memberUsage>> = []
    try {
      usage = saved > 0 ? await window.api.memberUsage(saved) : []
    } catch (error) {
      return void message.error(`Não consegui conferir o uso do membro: ${errorMessage(error)}`)
    }
    if (usage.length)
      return void modal.warning({
        title: `Não dá para apagar ${roleOf(member)}`,
        content: (
          <div>
            <p style={{ margin: '0 0 8px' }}>
              Estes workflows chamam o membro num nó Membro. Troque o membro neles antes:
            </p>
            <ul style={{ margin: 0, paddingInlineStart: 20 }}>
              {[...new Set(usage.map((u) => u.workflow_name))].map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
        ),
        okText: 'Entendi'
      })
    const result = removeMember(list, id)
    if ('error' in result)
      return void modal.warning({
        title: 'Escolha outro líder antes',
        content: `${roleOf(member)} é o líder e tem subordinados. Use Tornar líder em outro membro e apague depois.`,
        okText: 'Entendi'
      })
    const agent = agents.find((a) => a.id === member.agent_id)
    modal.confirm({
      title: `Apagar o membro ${roleOf(member)}?`,
      content:
        result.message ||
        (agent ? `O agente ${agent.name} continua no catálogo.` : 'Ninguém responde a ele.'),
      okText: 'Apagar',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: () => {
        change((current) => {
          const latest = removeMember(current, id)
          return 'error' in latest ? current : latest.members
        })
        setSelection(null)
        message.success('Membro apagado')
      }
    })
  }

  const removeSelection = (): void => {
    if (selection?.kind === 'node') {
      const member = memberOfNode(list, selection.id)
      if (member) void remove(member.id)
    } else if (selection?.kind === 'edge') {
      const member = memberOfEdge(list, selection.id)
      if (member) unlink(member.id)
    }
  }

  const menuFor = (target: CanvasTarget): MenuProps | null => {
    if (target.kind === 'edge') {
      const member = memberOfEdge(list, target.id)
      if (!member) return null
      return {
        items: [
          {
            key: 'unlink',
            icon: <Unplug {...ICON} />,
            label: 'Desligar',
            extra: 'Delete',
            danger: true
          }
        ],
        onClick: () => unlink(member.id)
      }
    }
    if (target.kind === 'pane')
      return {
        items: [
          { key: 'new', icon: <UserPlus {...ICON} />, label: 'Novo membro aqui' },
          {
            key: 'arrange',
            icon: <AlignVerticalDistributeCenter {...ICON} />,
            label: 'Organizar em árvore'
          },
          { key: 'fit', icon: <Maximize {...ICON} />, label: 'Ajustar à tela', extra: 'Shift+1' }
        ],
        onClick: ({ key }) => {
          if (key === 'new') add({ kind: 'new' })
          else if (key === 'arrange') canvas.current?.arrange()
          else canvas.current?.fit()
        }
      }
    const member = memberOfNode(list, target.id)
    if (!member) return null
    const agent = agents.find((a) => a.id === member.agent_id)
    return {
      items: [
        ...(member.reports_to_member_id !== null || view.leaderIds.length > 1
          ? [{ key: 'lead', icon: <Crown {...ICON} />, label: 'Tornar líder' }]
          : []),
        { key: 'agent', icon: <Bot {...ICON} />, label: 'Abrir agente', disabled: !agent },
        ...(member.reports_to_member_id !== null
          ? [{ key: 'unlink', icon: <Unplug {...ICON} />, label: 'Desligar do chefe' }]
          : []),
        { type: 'divider' as const },
        { key: 'del', icon: <Trash2 {...ICON} />, label: 'Apagar', extra: 'Delete', danger: true }
      ],
      onClick: ({ key }) => {
        if (key === 'lead') lead(member.id)
        else if (key === 'unlink') unlink(member.id)
        else if (key === 'agent' && agent) void navigate(catalogRoute('agents', agent))
        else if (key === 'del') void remove(member.id)
      }
    }
  }

  const keys = useRef({ undo: org.undo, redo: org.redo, removeSelection, canEdit })
  keys.current = { undo: org.undo, redo: org.redo, removeSelection, canEdit }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable
      if (typing || el.closest('[role="dialog"]')) return
      const k = keys.current
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const edit = (run: () => void): void => {
        e.preventDefault()
        if (k.canEdit) run()
      }
      if (mod && key === 'z') edit(e.shiftKey ? k.redo : k.undo)
      else if (mod && key === 'y') edit(k.redo)
      else if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault()
        canvas.current?.fit()
      } else if (e.key === 'Delete' || e.key === 'Backspace') edit(k.removeSelection)
      else if (e.key === 'Escape') setSelection(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canvas, setSelection])

  if (org.loadError) throw org.loadError
  if (!members)
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )

  const palette = (
    <RegionBoundary region="paleta do organograma" resetKeys={[team.id]}>
      <OrgPalette
        team={team}
        agents={agents}
        pending={org.claude.pending}
        members={list}
        onAdd={(item) => add(item)}
      />
    </RegionBoundary>
  )
  const properties = (
    <RegionBoundary
      region="painel do membro"
      resetKeys={[selection?.kind === 'nodes' ? 'nodes' : selection?.id]}
    >
      <OrgProps
        view={view}
        claude={org.claude}
        workflows={org.workflows}
        selection={selection}
        savedId={org.savedId}
        onUpdate={(id, patch, key) => change((current) => updateMember(current, id, patch), key)}
        onLink={link}
        onLeader={lead}
        onUnlink={unlink}
        onRemove={(id) => void remove(id)}
      />
    </RegionBoundary>
  )
  const canvasRegion = (
    <RegionBoundary region="organograma" resetKeys={[team.id]}>
      <WfCanvas
        graph={graph}
        renderNode={renderNode}
        selection={selection}
        onSelect={setSelection}
        orientation="vertical"
        readOnly={!canEdit}
        label={canEdit ? 'Organograma do time' : 'Organograma do time, só leitura'}
        onGraph={(g, reason) =>
          change((current) => withPositions(current, g), reason === 'move' ? 'move' : undefined)
        }
        onConnect={(c) => {
          const boss = memberOfNode(list, c.source)
          const member = memberOfNode(list, c.target)
          if (boss && member) link(boss.id, member.id)
        }}
        isValidConnection={(c) => {
          const boss = memberOfNode(list, c.source)
          const member = memberOfNode(list, c.target)
          const result = boss && member ? linkMember(list, boss.id, member.id) : null
          return !!result && !('error' in result)
        }}
        onDropItem={(data, at) => {
          try {
            add(JSON.parse(data) as OrgPaletteItem, { x: at.x - 40, y: at.y - 24 })
          } catch {
            message.error('Não reconheci o item arrastado.')
          }
        }}
        menu={canEdit ? menuFor : undefined}
        apiRef={canvas}
        emptyHint={
          list.length === 0
            ? 'Arraste um agente da paleta ou use Novo membro. O primeiro vira o líder.'
            : undefined
        }
      />
    </RegionBoundary>
  )

  if (wide)
    return (
      <div className="ct-wf-body">
        <aside className="ct-wf-panel" aria-label="Paleta">
          {palette}
        </aside>
        {canvasRegion}
        <aside className="ct-wf-panel" aria-label="Propriedades">
          {properties}
        </aside>
      </div>
    )
  return (
    <Flex vertical gap={12} style={{ flex: 1, minHeight: 0 }}>
      {canEdit ? (
        <Flex gap={8}>
          <Button icon={<UserPlus {...ICON} />} onClick={() => setPaletteOpen(true)}>
            Adicionar membro
          </Button>
          <Button icon={<PanelRightOpen {...ICON} />} onClick={() => org.setPanelOpen(true)}>
            Propriedades
          </Button>
        </Flex>
      ) : (
        <Alert
          type="info"
          showIcon
          title="Para editar o organograma, use uma janela com pelo menos 768px. Aqui dá para ver."
        />
      )}
      <div className="ct-wf-body narrow">{canvasRegion}</div>
      <Drawer
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        placement="left"
        size={280}
        title={null}
        closable={false}
        styles={{ body: { padding: 0 } }}
      >
        {palette}
      </Drawer>
      <Drawer
        open={org.panelOpen}
        onClose={() => org.setPanelOpen(false)}
        size={Math.min(380, window.innerWidth)}
        title={null}
        closable={false}
        styles={{ body: { padding: 0 } }}
      >
        {properties}
      </Drawer>
    </Flex>
  )
}
